import { basename, join } from "node:path";
import type { GloveFoldArgs } from "glove-core";
import type { Computer, ComputerFiles } from "mitt-daemon/computer";
import { z } from "zod";
import { isSecretName } from "../../../src/project/permissions.js";
import type { Places } from "../../../src/project/places.js";
import { runShell } from "../../../src/project/shell.js";
import { shellQuote } from "../../../src/project/shell-parse.js";
import type { Workspace } from "../../../src/project/workspace.js";
import { fail, guarded, ok } from "../../../src/tools/result.js";

const MAX_MATCHES = 200;
const MAX_LISTED = 500;

/** What builds and packages leave: nobody's work, and a great many files. */
const IGNORED_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "target", ".venv", "__pycache__", ".turbo", ".cache"]);

async function walk(files: ComputerFiles, dir: string, out: string[], limit: number): Promise<void> {
  if (out.length >= limit) return;
  let entries;
  try {
    entries = await files.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= limit) return;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await walk(files, full, out, limit);
    } else {
      out.push(full);
    }
  }
}

const isGitRepo = ({ root, files }: Workspace): Promise<boolean> => files.access(join(root, ".git")).then(() => true, () => false);

function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === "*" && glob[i + 1] === "*") {
      source += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else if (char === "{") {
      const close = glob.indexOf("}", i);
      source += `(?:${glob.slice(i + 1, close).split(",").map((part) => part.replace(/[.+^$()|[\]\\]/g, "\\$&")).join("|")})`;
      i = close;
    } else source += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/** The files under a folder: in the project's git repository all but the ones it ignores, elsewhere all but what builds and packages leave. */
export async function filesUnder(places: Places, dir: string, signal?: AbortSignal): Promise<string[]> {
  const { ws } = places;
  if (!places.isBeside(dir) && (await isGitRepo(ws))) {
    const listed = await runShell(ws, `git ls-files -z -co --exclude-standard -- ${shellQuote(places.display(dir))}`, { signal, maxOutput: 2_000_000 });
    return listed.output.split("\0").filter(Boolean).map((file) => join(ws.root, file));
  }
  const found: string[] = [];
  await walk(ws.files, dir, found, 20_000);
  return found;
}

export function listTool(places: Places): GloveFoldArgs<{ path?: string; pattern?: string }> {
  return {
    name: "list",
    description: `List files in the project, optionally under a directory and matching a glob ("**/*.ts", "src/*.{js,ts}"). In a git repository this honours .gitignore. Returns at most ${MAX_LISTED} paths.`,
    inputSchema: z.object({
      path: z.string().optional().describe("Directory to list, relative to the project root. Default: the root"),
      pattern: z.string().optional().describe("Glob over paths relative to that directory"),
    }),
    requiresPermission: ({ path }) => path !== undefined && places.asks(path),
    async do({ path = ".", pattern }, _display, _glove, signal) {
      return guarded(async () => {
        const dir = await places.resolve(path);
        const files = await filesUnder(places, dir, signal);
        const matcher = pattern ? globToRegExp(pattern) : undefined;
        const matched = files.filter((file) => !matcher || matcher.test(file.slice(dir.length + 1))).map((file) => places.display(file));
        const shown = matched.slice(0, MAX_LISTED);
        const more = matched.length > shown.length ? `\n(${matched.length - shown.length} more; narrow the path or pattern)` : "";
        return ok(shown.length ? shown.join("\n") + more : "No files match.");
      });
    },
  };
}

/** Whether each computer has ripgrep, once it is known. */
const ripgrep = new WeakMap<Computer, boolean>();

async function hasRipgrep({ computer }: Workspace): Promise<boolean> {
  const known = ripgrep.get(computer) ?? (await runShell({ root: "/", computer }, "command -v rg")).exitCode === 0;
  ripgrep.set(computer, known);
  return known;
}

interface Search {
  readonly pattern: string;
  /** Relative in the project, absolute beside it. */
  readonly target: string;
  /** It is beside the project: nothing says what to ignore there. */
  readonly beside: boolean;
  readonly include?: string;
  readonly ignoreCase?: boolean;
}

/** The command that searches: ripgrep, else git's own search in a repository, else grep. */
async function searchCommand(ws: Workspace, { pattern, target, beside, include, ignoreCase }: Search): Promise<string> {
  const flags = ignoreCase ? "-i" : "";
  const what = `-e ${shellQuote(pattern)} -- `;
  if (await hasRipgrep(ws)) {
    return `rg -n --no-heading --with-filename --color never ${beside ? "--no-ignore --hidden" : ""} ${flags} ${include ? `-g ${shellQuote(include)}` : ""} ${what}${shellQuote(target)}`;
  }
  if (!beside && (await isGitRepo(ws))) {
    return `git -c core.quotePath=false grep -n -I -E --untracked ${flags} ${what}${shellQuote(include ? join(target, `**/${include}`) : target)}`;
  }
  const skip = [...IGNORED_DIRS].map((dir) => `--exclude-dir=${shellQuote(dir)}`).join(" ");
  // -H: given a single file, grep on Linux would leave out its name.
  return `grep -rnHIE ${flags} ${skip} ${include ? `--include=${shellQuote(include)}` : ""} ${what}${shellQuote(target)}`;
}

/** The file a line of a search's output is from: `src/app.ts:12:…`. */
const fileOf = (line: string): string => /^(.*?):\d+:/.exec(line)?.[1] ?? "";

export function grepTool(places: Places): GloveFoldArgs<{ pattern: string; path?: string; include?: string; ignore_case?: boolean }> {
  return {
    name: "grep",
    description: `Search file contents with a regular expression (extended syntax). Returns "path:line: text" for up to ${MAX_MATCHES} matches. Skips ignored and binary files.`,
    inputSchema: z.object({
      pattern: z.string().describe("Regular expression"),
      path: z.string().optional().describe("File or directory to search, relative to the project root. Default: the root"),
      include: z.string().optional().describe('Only files matching this glob, e.g. "*.ts"'),
      ignore_case: z.boolean().optional(),
    }),
    requiresPermission: ({ path }) => path !== undefined && places.asks(path),
    async do({ pattern, path = ".", include, ignore_case }, _display, _glove, signal) {
      return guarded(async () => {
        const { ws } = places;
        const target = await places.resolve(path);
        const command = await searchCommand(ws, { pattern, target: places.display(target), beside: places.isBeside(target), include, ignoreCase: ignore_case });
        const result = await runShell(ws, command, { signal, maxOutput: 400_000 });
        // 1 is no matches; anything above is a search that didn't work.
        if (result.exitCode !== 0 && result.exitCode !== 1) return fail(`Search failed: ${result.output.slice(0, 2_000)}`);
        const lines = result.output.split("\n").filter(Boolean);
        // A search of a folder reaches files nobody named. Those that may hold credentials are asked for one by one.
        const folder = await ws.files.stat(target).then((info) => info.isDirectory(), () => false);
        const secret = new Set(folder && !ws.sandboxed ? lines.map(fileOf).filter((file) => isSecretName(basename(file))) : []);
        const found = lines.filter((line) => !secret.has(fileOf(line)));
        const shown = found.slice(0, MAX_MATCHES).map((line) => (line.length > 300 ? `${line.slice(0, 300)}…` : line));
        return ok([
          ...(shown.length ? shown : ["No matches."]),
          ...(found.length > shown.length ? [`(${found.length - shown.length}+ more matches; narrow the search)`] : []),
          ...(secret.size ? [`(Left out, since they may hold credentials: ${[...secret].join(", ")}. If the work needs one, give it as the path: the user is asked first.)`] : []),
        ].join("\n"));
      });
    },
  };
}
