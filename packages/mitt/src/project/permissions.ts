import { readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { configRoot } from "../state/profile.js";
import { globalConfigPath, type Decision, type MittConfig, type RunConfig } from "./config.js";
import { exists, inside, realOfNearest, realOrSelf } from "./paths.js";
import { MAX_PATTERN, isCatchAll, literalLength, matchesPattern } from "./patterns.js";
import { parseShell, type Command, type Redirect, type Word } from "./shell-parse.js";

/*
 * How Mitt decides a tool call: run it, ask the person, or refuse.
 *
 * A shell line is decided by what it runs and touches, command by command:
 * every command in `a && b | c` must be allowed on its own, a redirect into a
 * file is an edit of that file, and a command counts as only reading when
 * every path it names stays inside the project and away from secrets. A line
 * this cannot follow (substitutions, subshells, loops) asks.
 */

const order: Record<Decision, number> = { allow: 0, ask: 1, deny: 2 };
const stricter = (a: Decision, b: Decision): Decision => (order[b] > order[a] ? b : a);

// ── Paths ──────────────────────────────────────────────────────────────────

/** File names that hold credentials wherever they are. */
export function isSecretName(name: string): boolean {
  if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template|defaults?|dist)$/.test(name);
  if (/\.(pem|key|p12|pfx|keystore|jks)$/i.test(name)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return true;
  return name === ".netrc" || name === ".git-credentials" || name === ".pgpass";
}

function secretRoots(): string[] {
  const home = homedir();
  const roots = [
    // Every profile's, whichever this is: each has its own keys.
    configRoot(),
    join(home, ".ssh"), join(home, ".aws"), join(home, ".gnupg"), join(home, ".kube"), join(home, ".docker"),
    join(home, ".config", "gh"), join(home, ".config", "gcloud"), join(home, ".azure"),
    join(home, ".netrc"), join(home, ".npmrc"), join(home, ".pypirc"), join(home, ".git-credentials"),
    // Mitt under its old name: scripts/from-leather.mjs copies that config, and leaves it there with its keys.
    join(dirname(configRoot()), "leather"),
  ];
  return [...new Set(roots.flatMap((root) => [root, realOrSelf(root)]))];
}

/**
 * Whether a path is, or is inside, a place that holds credentials, by the
 * file a link leads to as well as by its own name. `open` are folders the
 * agent may read though they are in such a place: its skills are kept beside
 * Mitt's config, where the keys are. What is in one is judged by its name.
 */
export function isSecretPath(path: string, open: ReadonlyArray<string> = []): boolean {
  const candidates = [resolve(path), realOfNearest(path)];
  if (candidates.some((candidate) => isSecretName(basename(candidate)))) return true;
  return candidates.some((candidate) =>
    secretRoots().some((root) => inside(candidate, root) && !open.some((folder) => folder !== root && inside(folder, root) && inside(candidate, folder))));
}

/** Paths whose edit always asks, though they are in the project. */
export const isProtectedPath = (path: string, root: string): boolean => whyProtected(path, root) !== undefined;

/** Why such a path's edit always asks, in words that follow its name; undefined for any other. */
function whyProtected(path: string, root: string): string | undefined {
  const candidates = [resolve(path), realOfNearest(path)].filter((candidate) => inside(candidate, root));
  if (candidates.some((candidate) => decidesWhatRuns(candidate, root))) return "which decides what Mitt, git or CI runs";
  if (candidates.some((candidate) => setsUpTheirs(candidate, root))) return "which sets up your programs, not a project";
  return undefined;
}

/** What Mitt, git, CI or an editor goes by when it runs something in the project. */
function decidesWhatRuns(path: string, root: string): boolean {
  // Many disks take `.GIT` for `.git`.
  const parts = relative(root, path).toLowerCase().split(sep);
  const rel = parts.join("/");
  return (
    rel === "mitt.json" ||
    parts.includes(".git") ||
    [".mitt", ".claude", ".vscode", ".circleci", ".husky"].includes(parts[0]!) ||
    rel.startsWith(".github/workflows/") ||
    rel === ".gitlab-ci.yml" ||
    rel === ".envrc"
  );
}

/**
 * What the person's shell, login and programs go by, where the project is
 * their home folder or holds it: all that is hidden there, and `~/Library`.
 * A project within one of these is one they chose for what is in it.
 */
function setsUpTheirs(path: string, root: string): boolean {
  const home = realOrSelf(homedir());
  if (!inside(home, root) || !inside(path, home)) return false;
  const [first] = relative(home, path).split(sep);
  return first!.startsWith(".") || first!.toLowerCase() === "library";
}

/** What Mitt's config decides for writing one file, wherever it is. */
export function editPathDecision(config: MittConfig, path: string, root: string): Decision {
  const base = config.permission?.edit ?? "allow";
  if (base === "deny") return "deny";
  const real = realOfNearest(path);
  if (!inside(resolve(path), root) || !inside(real, root)) return "ask";
  if (isProtectedPath(path, root) || isSecretPath(path)) return "ask";
  return base;
}

/** The default for edits when no path is involved. */
export function editDecision(config: MittConfig): Decision {
  return config.permission?.edit ?? "allow";
}

// ── Globs ──────────────────────────────────────────────────────────────────

const MAX_EXPANDED = 1_000;

function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{");
  if (open < 0) return [pattern];
  let depth = 0;
  let close = -1;
  const commas: number[] = [];
  for (let i = open; i < pattern.length; i++) {
    if (pattern[i] === "{") depth++;
    else if (pattern[i] === "}" && --depth === 0) { close = i; break; }
    else if (pattern[i] === "," && depth === 1) commas.push(i);
  }
  if (close < 0) return [pattern];
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  const inner = pattern.slice(open + 1, close);
  let options: string[];
  const range = /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])$/.exec(inner);
  if (commas.length) {
    const cuts = [open, ...commas, close];
    options = cuts.slice(0, -1).map((cut, k) => pattern.slice(cut + 1, cuts[k + 1]));
  } else if (range) {
    const numeric = /\d/.test(range[1]!);
    const from = numeric ? Number(range[1]) : range[1]!.charCodeAt(0);
    const to = numeric ? Number(range[2]) : range[2]!.charCodeAt(0);
    const step = from <= to ? 1 : -1;
    options = [];
    for (let v = from; options.length < 200; v += step) {
      options.push(numeric ? String(v) : String.fromCharCode(v));
      if (v === to) break;
    }
  } else {
    // Not an expansion: keep the brace and look further on.
    return expandBraces(tail).map((rest) => `${head}{${inner}}${rest}`);
  }
  return options.flatMap((option) => expandBraces(head + option + tail)).slice(0, MAX_EXPANDED);
}

function segmentPattern(segment: string): RegExp {
  let source = "";
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i]!;
    if (c === "*") source += ".*";
    else if (c === "?") source += ".";
    else if (c === "[") {
      const close = segment.indexOf("]", i + 2);
      if (close < 0) { source += "\\["; continue; }
      let body = segment.slice(i + 1, close);
      if (body.startsWith("!")) body = `^${body.slice(1)}`;
      source += `[${body.replace(/\\/g, "\\\\")}]`;
      i = close;
    } else source += c.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  // Dot files match too: broader than bash, which only errs towards asking.
  return new RegExp(`^${source}$`, "s");
}

/** The existing paths a glob could name. */
function expandGlob(pattern: string): string[] {
  const out: string[] = [];
  for (const expanded of expandBraces(pattern)) {
    const parts = expanded.split("/");
    let dirs = [parts[0] === "" ? "/" : parts[0]!];
    for (const part of parts.slice(1)) {
      if (!part) continue;
      if (!/[*?[]/.test(part)) {
        dirs = dirs.map((dir) => join(dir, part));
        continue;
      }
      const matcher = segmentPattern(part);
      const next: string[] = [];
      for (const dir of dirs) {
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          continue;
        }
        for (const name of names) if (matcher.test(name)) next.push(join(dir, name));
        if (next.length > MAX_EXPANDED) break;
      }
      dirs = next;
    }
    out.push(...dirs.filter(exists));
    if (out.length > MAX_EXPANDED) break;
  }
  return out;
}

// ── Words as paths ─────────────────────────────────────────────────────────

interface Resolved {
  /** Paths the word names, existing or not; for a glob, what it expands to. */
  readonly paths: ReadonlyArray<string>;
  /** The word may name a path that cannot be worked out here. */
  readonly unknown: boolean;
}

const NOTHING: Resolved = { paths: [], unknown: false };

/** What paths a word could name when a command runs in `cwd` (undefined: not known). */
function wordPaths(word: Word, cwd: string | undefined): Resolved {
  let text = word.text;
  if (text.startsWith("--")) {
    const eq = text.indexOf("=");
    if (eq < 0) return NOTHING;
    text = text.slice(eq + 1);
  } else if (text.startsWith("-") && text.length > 1) {
    // `-f/etc/x`: an option with its value attached.
    const slash = text.indexOf("/");
    if (slash < 0) return NOTHING;
    text = text.slice(slash);
  }
  if (!text) return NOTHING;
  if (word.expands) return { paths: [], unknown: true };
  if (word.tilde) {
    const match = /^~([^/]*)(\/.*)?$/.exec(text);
    if (!match || match[1]) return { paths: [], unknown: true };
    text = homedir() + (match[2] ?? "");
  }
  if (!isAbsolute(text)) {
    if (cwd === undefined) return { paths: [], unknown: true };
    text = `${cwd}/${text}`;
  }
  return { paths: word.glob ? expandGlob(text) : [text], unknown: false };
}

// ── Commands that only read ────────────────────────────────────────────────

/**
 * Whether an option is given: `--long` alone or as `--long=value`; a short
 * `-x` alone, in a cluster (`-nx`) or with its value attached (`-xvalue`).
 * Broad on purpose: a false match only makes a command ask.
 */
function hasFlag(args: ReadonlyArray<Word>, ...flags: string[]): boolean {
  return args.some((arg) =>
    flags.some((flag) => {
      if (arg.text === flag) return true;
      if (flag.startsWith("--")) return arg.text.startsWith(`${flag}=`);
      return /^-[^-]/.test(arg.text) && arg.text.slice(1).includes(flag.slice(1));
    }),
  );
}

const positionals = (args: ReadonlyArray<Word>, withValue: ReadonlyArray<string> = []) => {
  const out: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.text === "--") { out.push(...args.slice(i + 1)); break; }
    if (arg.text.startsWith("-") && arg.text !== "-") {
      if (withValue.includes(arg.text)) i++;
      continue;
    }
    out.push(arg);
  }
  return out;
};

/** A sed script that only prints: line ranges and `p`, or `s/…/…/` without `w` or `e`. */
function printsOnly(script: string): boolean {
  const address = String.raw`(?:\d+|\$|/(?:[^/\\]|\\.)*/)(?:,(?:\d+|\$|/(?:[^/\\]|\\.)*/))?`;
  const command = new RegExp(String.raw`^\s*(?:${address})?\s*(?:p|=|q|s/(?:[^/\\]|\\.)*/(?:[^/\\]|\\.)*/[gpiI0-9]*)?\s*$`);
  return script.split(/[;\n]/).every((part) => command.test(part));
}

/**
 * Programs that only read, with a check of their arguments. A program that
 * can run another program or write a file through an option is listed with
 * that option refused.
 */
const READS: Record<string, (args: ReadonlyArray<Word>) => boolean> = {
  ls: () => true,
  cat: () => true,
  head: () => true,
  tail: () => true,
  wc: () => true,
  pwd: () => true,
  echo: () => true,
  which: () => true,
  stat: () => true,
  du: () => true,
  df: () => true,
  nl: () => true,
  cut: () => true,
  diff: () => true,
  basename: () => true,
  dirname: () => true,
  realpath: () => true,
  readlink: () => true,
  whoami: () => true,
  uname: () => true,
  true: () => true,
  jq: () => true,
  grep: () => true,
  egrep: () => true,
  fgrep: () => true,
  file: (args) => !hasFlag(args, "-C", "--compile"),
  tree: (args) => !hasFlag(args, "-o", "--output"),
  rg: (args) => !hasFlag(args, "--pre", "--hostname-bin"),
  ag: (args) => !hasFlag(args, "--pager"),
  sort: (args) => !hasFlag(args, "-o", "--output", "--compress-program"),
  uniq: (args) => positionals(args, ["-f", "-s", "-w", "--skip-fields", "--skip-chars", "--check-chars"]).length <= 1,
  date: (args) => args.every((arg) => arg.text.startsWith("+") || /^-(u|-utc|-universal|R|-rfc-email|I\w*|-iso-8601(=\w+)?)$/.test(arg.text)),
  find: (args) => !args.some((arg) => /^-(exec|execdir|ok|okdir|delete|fprint|fls)/.test(arg.text)),
  sed: (args) => {
    if (!args.some((arg) => arg.text === "--quiet" || arg.text === "--silent" || /^-[A-Za-z]*n[A-Za-z]*$/.test(arg.text))) return false;
    if (hasFlag(args, "-i", "--in-place", "-f", "--file")) return false;
    const scripts: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i]!.text === "-e" || args[i]!.text === "--expression") scripts.push(args[++i]?.text ?? "");
      else if (args[i]!.text.startsWith("--expression=")) scripts.push(args[i]!.text.slice(13));
    }
    if (scripts.length === 0) {
      const first = positionals(args)[0];
      if (!first) return false;
      scripts.push(first.text);
    }
    return scripts.every(printsOnly);
  },
};

const GIT_READS = new Set([
  "status", "diff", "log", "show", "blame", "ls-files", "rev-parse", "describe", "shortlog",
  "grep", "cat-file", "ls-tree", "merge-base", "reflog",
]);

function gitReads(args: ReadonlyArray<Word>): boolean {
  const [sub, ...rest] = args;
  if (!sub) return false;
  // `git branch` alone lists; with arguments it may create, rename or delete.
  if (sub.text === "branch") return rest.every((arg) => /^(-a|-r|-v|-vv|--list|--all|--remotes|--show-current)$/.test(arg.text));
  // Options before the subcommand (`-c`, `-C`, `--git-dir`, `--exec-path`) change what git runs.
  if (!GIT_READS.has(sub.text)) return false;
  return !hasFlag(rest, "--output", "--ext-diff", "--textconv", "-O", "--open-files-in-pager", "--no-index");
}

/** Programs whose arguments are not paths they open. */
const NO_PATHS = new Set(["echo", "pwd", "which", "whoami", "uname", "true", "basename", "dirname"]);

/** A word whose only expansions are the shell's status parameters: `$?`, `$$`, `$!`, `$#`, `$-`, `$0`–`$9`, `$*`, `$@`. */
const onlyStatus = (word: Word) => !word.text.includes("${") && !/\$(?![?#$!\-0-9*@])/.test(word.text.replace(/\$[?#$!\-0-9*@]/g, ""));

/** Whether a command only reads, by its program and arguments: what it reads is another question, and so is what its redirects write. */
function onlyReads({ assignments, words: [program, ...args] }: Command): boolean {
  if (assignments.length) return false;
  if (!program || program.glob || program.expands || program.tilde || program.text.includes("/")) return false;
  const check = program.text === "git" ? gitReads : READS[program.text];
  if (!check || !check(args)) return false;
  // `echo $TOKEN` reads the environment: a value this cannot see is not a read.
  // The shell's own status (`$?`, `$$`, empty positionals) names no secret, but only where no path is read.
  return args.every((arg) => !arg.expands || (NO_PATHS.has(program.text) && onlyStatus(arg)));
}

/**
 * Whether one parsed command only reads, inside the project. Its redirects
 * into files are not counted here: they are edits, decided as such.
 */
function commandReads(command: Command, cwd: string | undefined, root: string): boolean {
  if (!onlyReads(command)) return false;
  const [program, ...args] = command.words;
  const read = [
    ...(NO_PATHS.has(program!.text) ? [] : args),
    ...command.redirects.filter((redirect) => redirect.op === "<" && redirect.target).map((redirect) => redirect.target!),
  ];
  for (const word of read) {
    const { paths, unknown } = wordPaths(word, cwd);
    if (unknown) return false;
    for (const path of paths) {
      if (!exists(path)) continue;
      if (!inside(realOrSelf(path), root) || !inside(resolve(path), root)) return false;
    }
  }
  return true;
}

const isDevice = (path: string) => /^\/dev\/(null|stdout|stderr|tty)$/.test(path);

/** The system's scratch directories, as written and as they really are (/tmp is /private/tmp on macOS). */
export const SYSTEM_SCRATCH: ReadonlyArray<string> = (() => {
  const dirs = new Set<string>();
  for (const dir of [tmpdir(), "/tmp"]) {
    dirs.add(resolve(dir));
    try {
      dirs.add(realpathSync.native(dir));
    } catch {
      // Not on this system.
    }
  }
  return [...dirs];
})();

/**
 * A path in a scratch directory such as /tmp, there in fact and not only by
 * name: a screenshot or a download to look at. A link out of /tmp is not
 * scratch, and neither is anything in a scratch directory that holds the
 * project itself, where a sibling folder is simply outside the project.
 */
function isScratch(path: string, root: string, scratch: ReadonlyArray<string>): boolean {
  const dirs = scratch.filter((dir) => !inside(root, dir));
  return dirs.some((dir) => inside(resolve(path), dir)) && dirs.some((dir) => inside(realOfNearest(path), dir));
}

/** Redirects that open a file for writing. */
const writes = (command: Command): ReadonlyArray<Redirect> =>
  command.redirects.filter((redirect) => redirect.target && redirect.op !== "<" && redirect.op !== "<<<" && !isDevice(redirect.target.text));

/** Whether a command names a place that holds credentials. `open` are the folders of the skills in use, which don't count as one. */
function touchesSecrets(command: Command, cwd: string | undefined, open?: ReadonlyArray<string>): boolean {
  const words = [...command.assignments, ...command.words, ...command.redirects.flatMap((redirect) => (redirect.target ? [redirect.target] : []))];
  for (const word of words) {
    // `--file=x` and `NAME=x`: the value is what names a path.
    const value = /^([A-Za-z_][A-Za-z0-9_]*|--[^=]+)=/.test(word.text) ? { ...word, text: word.text.slice(word.text.indexOf("=") + 1) } : word;
    const { paths } = wordPaths(value, cwd);
    if (paths.some((path) => isSecretPath(path, open))) return true;
    if (isSecretName(basename(value.text))) return true;
  }
  // A here-document is a program's input: one naming credentials (a script that reads ~/.ssh) reaches them.
  return command.redirects.some((redirect) => redirect.text !== undefined && SECRET_TEXT.test(redirect.text));
}

/**
 * Whether a line names Mitt's own config, where the provider keys are:
 * the literal markers catch it even where paths cannot be worked out (after
 * a `cd`, through a variable). `open` are the folders of the skills in use:
 * they are kept in there, and naming one of those is no more than that.
 */
export function touchesUserConfig(command: string, open: ReadonlyArray<string> = []): boolean {
  const file = globalConfigPath();
  // `..` can lead back out of a folder, so then every mention counts.
  const line = command.includes("..") ? command : open.reduce(withoutFolder, command);
  return [file, configRoot(), join(".config", "mitt"), join("mitt", "config.json")].some((marker) => line.includes(marker));
}

/** A line without its mentions of a folder and what is in it, spelled out whole or from `~`. */
function withoutFolder(line: string, folder: string): string {
  const home = homedir();
  const spellings = [folder, ...(inside(folder, home) ? [`~${folder.slice(home.length)}`] : [])];
  // A space in its place, so what was around it can't join up into something else.
  return spellings.reduce((text, spelling) => text.replace(new RegExp(`${spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[/\\s"';&|)]|$)`, "g"), " "), line);
}

// ── Rules ──────────────────────────────────────────────────────────────────

export interface Rule {
  readonly pattern: string;
  readonly decision: Decision;
}

/** The most specific pattern that matches: the one with the most literal characters. */
export function matchRule(rules: Readonly<Record<string, Decision>>, text: string): Rule | undefined {
  const [match] = Object.entries(rules)
    .filter(([pattern]) => matchesPattern(pattern, text))
    .sort(([a], [b]) => literalLength(b) - literalLength(a));
  return match ? { pattern: match[0], decision: match[1] } : undefined;
}

/** The kit's rule for a command that no rule of the person's or the project's covers. One decision of theirs for every command leaves nothing over. */
const kitRule = ({ permission, kitCommands = {} }: RunConfig, text: string): Rule | undefined =>
  (typeof permission?.bash === "string" ? undefined : matchRule(kitCommands, text));

/** Where the next command runs after `cd dir &&`; undefined when it cannot be known. */
function nextCwd(command: Command, cwd: string | undefined, root: string): string | undefined {
  const [program, target, extra] = command.words;
  if (program?.text !== "cd" && program?.text !== "pushd") return cwd;
  // Only `&&` guarantees the next command runs where `cd` went.
  if (command.next !== "&&" || !target || extra || target.glob || target.expands || target.tilde || cwd === undefined) return undefined;
  const dir = isAbsolute(target.text) ? target.text : `${cwd}/${target.text}`;
  const real = realOrSelf(dir);
  return exists(dir) && inside(real, root) ? real : undefined;
}

/** Whether `cd dir` stays in the project, so it can count as a read. */
function cdInside(command: Command, cwd: string | undefined, root: string): boolean {
  const [program, target, extra] = command.words;
  if ((program?.text !== "cd" && program?.text !== "pushd") || !target || extra || command.assignments.length || command.redirects.length) return false;
  return nextCwd({ ...command, next: "&&" }, cwd, root) !== undefined;
}

/** Whether a command only has git take note of the files as they are. */
const records = ({ assignments, words: [program, action] }: Command): boolean =>
  assignments.length === 0 && program?.text === "git" && (action?.text === "add" || action?.text === "commit");

/** Whether the files are after a line what they were before it, wherever it runs: all it does is read, or commit. */
export function leavesFiles(line: string): boolean {
  const parsed = parseShell(line);
  if ("opaque" in parsed || parsed.commands.length === 0) return false;
  return parsed.commands.every((command) => (onlyReads(command) || records(command) || command.words[0]?.text === "cd") && writes(command).length === 0);
}

// ── Decisions ──────────────────────────────────────────────────────────────

/** What the config decides for one shell line, run from the project root. */
export function bashDecision(config: RunConfig, line: string, root: string): Decision {
  const decision = lineDecision(config, line, root);
  return decision === "allow" && touchesUserConfig(line, config.skillFolders) ? "ask" : decision;
}

function lineDecision(config: RunConfig, line: string, root: string): Decision {
  const setting = config.permission?.bash;
  if (setting === "deny") return "deny";
  const parsed = parseShell(line);
  if (setting === "allow") {
    // Everything runs, but reaching credentials still asks where it can be seen.
    if ("opaque" in parsed) return "allow";
    let cwd: string | undefined = root;
    for (const command of parsed.commands) {
      if (touchesSecrets(command, cwd, config.skillFolders)) return "ask";
      cwd = nextCwd(command, cwd, root);
    }
    return "allow";
  }
  const rules = typeof setting === "object" ? setting : {};
  if ("opaque" in parsed) {
    // Nothing here can be checked command by command: only the person's
    // explicit word about the whole line decides it.
    const rule = matchRule(rules, line.trim());
    if (rule?.decision === "deny") return "deny";
    return rule && isCatchAll(rule.pattern) && rule.decision === "allow" ? "allow" : "ask";
  }
  let decision: Decision = "allow";
  let cwd: string | undefined = root;
  for (const command of parsed.commands) {
    decision = stricter(decision, commandDecision(config, rules, command, cwd, root));
    if (decision === "deny") return decision;
    cwd = nextCwd(command, cwd, root);
  }
  return decision;
}

function commandDecision(
  config: RunConfig,
  rules: Readonly<Record<string, Decision>>,
  command: Command,
  cwd: string | undefined,
  root: string,
): Decision {
  const reads = commandReads(command, cwd, root) || cdInside(command, cwd, root);
  const rule = matchRule(rules, command.raw) ?? kitRule(config, command.raw);
  let decision: Decision;
  if (rule) {
    // A catch-all ask never makes a read ask; a specific pattern can.
    decision = isCatchAll(rule.pattern) && reads && rule.decision === "ask" ? "allow" : rule.decision;
  } else {
    decision = reads ? "allow" : "ask";
  }
  if (decision === "deny") return decision;
  // A redirect into a file is an edit of that file, decided as edit_file would be.
  for (const redirect of writes(command)) {
    const { paths, unknown } = wordPaths(redirect.target!, cwd);
    if (unknown || redirect.target!.glob || paths.length !== 1) decision = stricter(decision, "ask");
    else decision = stricter(decision, editPathDecision(config, paths[0]!, root));
  }
  // Rules name commands, not files: no rule lets a command reach credentials unasked.
  if (decision === "allow" && touchesSecrets(command, cwd, config.skillFolders)) return "ask";
  return decision;
}

// ── Commands the person always allows ──────────────────────────────────────

/** Programs that run whatever they're given: allowing one would allow everything. */
const RUNS_ANYTHING = new Set([
  "sh", "bash", "zsh", "dash", "fish", "ksh", "env", "sudo", "doas", "su", "xargs", "eval", "exec", "command", "builtin",
  "nohup", "nice", "time", "timeout", "watch", "parallel", "ssh", "script", "unbuffer", "stdbuf", "chroot", "busybox",
]);

/** Programs whose first word names what they do (`git push`, `npm install`): a rule names both. */
const SUBCOMMANDS = new Set([
  "git", "npm", "pnpm", "yarn", "bun", "npx", "deno", "cargo", "go", "docker", "podman", "kubectl", "gh", "brew", "pip", "pip3",
  "uv", "poetry", "make", "dotnet", "swift", "gradle", "mvn", "terraform", "helm", "apt", "apt-get",
]);

/** The most patterns the person allows that a project keeps. */
export const MAX_ALLOWED_COMMANDS = 200;

/** The patterns in a client's list that can be rules: strings of a sensible size, no catch-all. */
export function allowedCommandsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((pattern): pattern is string => typeof pattern === "string" && pattern.trim().length > 0 && pattern.length <= MAX_PATTERN && !isCatchAll(pattern))
    .slice(0, MAX_ALLOWED_COMMANDS);
}

/**
 * `config` with the commands the person always allows in this project (set
 * from a client) added as allow rules. They never widen past `deny`, and like
 * every rule they never let a command reach credentials or Mitt's config.
 */
export function withAllowedCommands<Config extends MittConfig>(config: Config, patterns: ReadonlyArray<string>): Config {
  const allowed = allowedCommandsOf(patterns);
  const setting = config.permission?.bash;
  if (allowed.length === 0 || setting === "allow" || setting === "deny") return config;
  const rules: Record<string, Decision> = typeof setting === "object" ? { ...setting } : {};
  // The person's `deny` for a pattern stays: allowing never undoes a refusal.
  for (const pattern of allowed) if (rules[pattern] !== "deny") rules[pattern] = "allow";
  return { ...config, permission: { ...config.permission, bash: rules } };
}

/**
 * The patterns to offer as "always allow" for a line that asks: one for each
 * command in it that asks, such as `python3 *` or `git push *`. Empty when no
 * rule could let the line run (it reaches credentials, it can't be followed
 * command by command, a program in it runs anything it's given).
 */
export function suggestAllowed(config: RunConfig, line: string, root: string): string[] {
  if (bashDecision(config, line, root) !== "ask") return [];
  const parsed = parseShell(line);
  if ("opaque" in parsed) return [];
  const setting = config.permission?.bash;
  const rules = typeof setting === "object" ? setting : {};
  const patterns = new Set<string>();
  let cwd: string | undefined = root;
  for (const command of parsed.commands) {
    if (commandDecision(config, rules, command, cwd, root) === "ask" && !commandReads(command, cwd, root)) {
      const [program, sub] = command.words;
      const name = program?.text;
      if (!name || program.expands || program.glob || command.assignments.length || RUNS_ANYTHING.has(basename(name))) return [];
      const words = SUBCOMMANDS.has(basename(name)) && sub && !sub.text.startsWith("-") && !sub.expands && !sub.glob ? `${name} ${sub.text}` : name;
      patterns.add(`${words.replace(/[*?]/g, "")} *`);
    }
    cwd = nextCwd(command, cwd, root);
  }
  const offered = [...patterns];
  return offered.length > 0 && bashDecision(withAllowedCommands(config, offered), line, root) === "allow" ? offered : [];
}

// ── What only the person decides ───────────────────────────────────────────
//
// Auto mode hands approvals to a reviewer. These floors are calls it never
// decides: whatever it would say, they go to the person.

function shownPath(path: string, root: string): string {
  const rel = relative(root, resolve(path));
  if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel;
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

/** Why changing `path` is the person's to approve in auto mode, or undefined. */
export function editFloor(path: string, root: string): string | undefined {
  const shown = shownPath(path, root);
  if (isSecretPath(path)) return `it changes ${shown}, which may hold credentials`;
  if (!inside(resolve(path), root) || !inside(realOfNearest(path), root)) return `it changes ${shown}, outside the project`;
  const why = whyProtected(path, root);
  return why && `it changes ${shown}, ${why}`;
}

/**
 * Text that points at credentials, for lines whose commands can't be followed
 * one by one. A key file is `server.key`, or `.key` as a whole word: a web
 * page's `.key { … }` and a program's `event.key === "Enter"` are neither.
 */
const SECRET_TEXT =
  /(^|[\s"'=/:])(\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.azure|\.env\b|id_(rsa|dsa|ecdsa|ed25519)\b|\.config\/(gh|gcloud|mitt|leather)\b)|(?<=[\w*})\]/-])\.(pem|key|p12|pfx)\b(?!\s*(?:[!=]==|\{(?![^\s{}]*,)))|(?<=[ \t"'=])\.(pem|key|p12|pfx)\b(?=[ \t]*(["';|&)<>]|$))/m;

/** What in a text points at credentials, to name when asking about it. */
const secretIn = (text: string): string | undefined => {
  const at = SECRET_TEXT.exec(text);
  return at ? /[^\s"'=:]*$/.exec(text.slice(0, at.index + at[0].length))![0] : undefined;
};

/** Why a shell line is the person's to approve in auto mode, or undefined when the reviewer may decide it. */
export function bashFloor(config: RunConfig, line: string, root: string, scratch: ReadonlyArray<string> = SYSTEM_SCRATCH): string | undefined {
  if (touchesUserConfig(line, config.skillFolders)) return "it names Mitt's own config, where your keys are";
  const rules = typeof config.permission?.bash === "object" ? config.permission.bash : {};
  // A pattern written to be asked about is the person's to answer; a catch-all is only a default.
  const asksFor = (text: string) => {
    const yours = matchRule(rules, text);
    const rule = yours ?? kitRule(config, text);
    return rule?.decision === "ask" && !isCatchAll(rule.pattern) ? `${yours ? "your" : "the kit's"} rule "${rule.pattern}" asks for it` : undefined;
  };
  const parsed = parseShell(line);
  if ("opaque" in parsed) {
    const secret = secretIn(line);
    if (secret) return `it names ${JSON.stringify(secret)}, which may hold credentials, in a form Mitt can't check`;
    return asksFor(line.trim());
  }
  let cwd: string | undefined = root;
  for (const command of parsed.commands) {
    if (touchesSecrets(command, cwd, config.skillFolders)) return "it reaches credentials";
    const rule = asksFor(command.raw);
    if (rule) return rule;
    for (const redirect of writes(command)) {
      for (const path of wordPaths(redirect.target!, cwd).paths) {
        if (isScratch(path, root, scratch)) continue;
        const why = editFloor(path, root);
        if (why) return why;
      }
    }
    // What a command acts on: anything it names outside the project, or that
    // decides what runs, is the person's. The program itself is left to the reviewer.
    if (!commandReads(command, cwd, root)) {
      for (const word of command.words.slice(1)) {
        for (const path of wordPaths(word, cwd).paths) {
          // Scratch files (a screenshot to look at) are the reviewer's to judge, not a floor.
          if (isDevice(path) || isScratch(path, root, scratch)) continue;
          if (!inside(resolve(path), root) || !inside(realOfNearest(path), root)) return `it acts on ${shownPath(path, root)}, outside the project`;
          const why = whyProtected(path, root);
          if (why) return `it acts on ${shownPath(path, root)}, ${why}`;
        }
      }
    }
    cwd = nextCwd(command, cwd, root);
  }
  return undefined;
}

/**
 * Why a call that asks is the person's to approve even in auto mode: it
 * reaches credentials or Mitt's own config, changes or acts on something
 * outside the project or something that decides what runs (mitt.json,
 * .git, CI, editor and agent settings), or matches a rule they wrote to be
 * asked. Undefined when auto mode's reviewer may decide it.
 */
export function approvalFloor(config: RunConfig, tool: string, input: unknown, root: string, scratch: ReadonlyArray<string> = SYSTEM_SCRATCH): string | undefined {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  switch (tool) {
    case "bash":
      return typeof args.command === "string" ? bashFloor(config, args.command, root, scratch) : "its command can't be read";
    case "write_file":
    case "edit_file":
      return typeof args.path === "string" ? editFloor(resolve(root, args.path), root) : "its path can't be read";
    case "read_file":
    case "grep":
    case "list":
      // These ask only about files that may hold credentials.
      return "it reads a file that may hold credentials";
    default:
      return undefined;
  }
}
