import { isAbsolute } from "node:path";
import { InvalidRequestError } from "mitt-daemon";
import { configuredPath } from "../../project/plugins/sources.js";
import { parseShell } from "../../project/shell-parse.js";

/*
 * What a person pastes to say which skill or plugin they mean: a name on
 * GitHub, an address, or the whole line a page tells them to run. The line
 * is read for what it names, and never run.
 */

export type Wanted = "skill" | "plugin";

/** What comes after a repository's name before anyone has looked at it. */
export type At =
  /** A branch or a tag. */
  | { readonly ref: string }
  /** A branch or a tag, then a folder: where one ends and the other begins only the repository knows. */
  | { readonly refAndPath: string }
  /** A branch or a tag, or the name of a skill in it. */
  | { readonly refOrName: string };

export interface GivenRepository {
  /** What git fetches from. */
  readonly repository: string;
  readonly at?: At;
  /** A folder in it. */
  readonly path?: string;
}

/** A folder on this computer, or a repository, and which of what is in it they asked for by name. */
export type Given = ({ readonly folder: string } | GivenRepository) & { readonly names: ReadonlyArray<string> };

/** Letters that can be in an owner's or a repository's name, and in no other part of what a person pastes. */
const REPOSITORY = /^([A-Za-z0-9][\w.-]*)\/([\w.-]+?)(?:\.git)?((?:\/[^#@]*)?)(?:([#@])(.+))?$/;
/** Hosts that show a folder of a repository under an address of its own, and what stands before the branch there. */
const PAGES: Readonly<Record<string, RegExp>> = {
  "github.com": /^\/([^/]+\/[^/]+)(?:\/(tree|blob)\/(.+))?$/,
  "gitlab.com": /^\/(.+?)(?:\/-\/(tree|blob)\/(.+))?$/,
};
/** Pages of skills.sh that aren't a repository's. */
const NOT_SKILLS = new Set(["docs", "api", "topic", "topics", "official", "audits", "agents", "trending", "hot", "picks", "search"]);

const refuse = (why: string): never => {
  throw new InvalidRequestError(why);
};

/** Reads what a person pasted. Refuses what names no place Mitt can bring something from, and says why. */
export function readGiven(text: string, wanted: Wanted): Given {
  const lines = text.split(/\r?\n/).map((line) => line.trim().replace(/^[$>❯%]\s+/, "")).filter((line) => line && !line.startsWith("#"));
  if (lines.length === 0) refuse(`Say which ${wanted} you mean: owner/repo on GitHub, an address, or a folder's full path.`);
  const read = lines.flatMap((line) => commandsIn(line)).map((words) => asked(words, wanted));
  // Of several lines, one says where and the others which: `marketplace add`, then `install`.
  const place = read.find(({ source }) => source !== undefined);
  const names = [...new Set(read.flatMap((line) => line.names))];
  if (!place) {
    const market = read.find(({ marketplace }) => marketplace)?.marketplace;
    return refuse(market
      ? `Mitt doesn't know where the marketplace ${JSON.stringify(market)} is. Paste its address too: owner/repo, or the line that adds it.`
      : `${JSON.stringify(cut(text))} doesn't say where the ${wanted} is. Give owner/repo on GitHub, an address, or a folder's full path.`);
  }
  const { names: more = [], ...where } = placeOf(place.source!, wanted);
  return { ...where, names: [...new Set([...names, ...more])] };
}

const cut = (text: string): string => (text.length > 80 ? `${text.slice(0, 79)}…` : text);

/** The commands in a line, each as its words with their quotes taken off. A path or an address with something a shell would act on is taken as it stands. */
function commandsIn(line: string): string[][] {
  if (/^[~/]/.test(line) && !/^\/plugins?\s/.test(line)) return [[line]];
  const parsed = parseShell(line);
  if ("opaque" in parsed) return [line.split(/\s+/)];
  return parsed.commands.map(({ words }) => words.map(({ text }) => text)).filter((words) => words.length > 0);
}

interface Asked {
  readonly source?: string;
  readonly names: ReadonlyArray<string>;
  /** The marketplace it is said to be in, by a name that is no address. */
  readonly marketplace?: string;
}

const RUNNERS = /^(?:npx|bunx|pnpx|npm|pnpm|yarn|bun|exec|dlx|x)$/;

/** What a command asks for: `npx skills add …`, `/plugin marketplace add …`, or the place by itself. */
function asked(words: ReadonlyArray<string>, wanted: Wanted): Asked {
  let rest = [...words];
  while (rest[0] !== undefined && (RUNNERS.test(rest[0]) || /^-/.test(rest[0]))) rest = rest.slice(1);
  if (/^(?:skills|add-skill)(?:@[\w.-]+)?$/.test(rest[0] ?? "")) {
    const verb = rest[0]!.startsWith("add-skill") ? 0 : 1;
    if (verb === 1 && !/^(?:add|a|install|i|use)$/.test(rest[1] ?? "")) refuse(`${JSON.stringify(cut(words.join(" ")))} adds nothing. Paste a line like: npx skills add owner/repo`);
    return withOptions(rest.slice(verb + 1));
  }
  if (rest[0] === "claude") rest = rest.slice(1);
  if (/^\/?plugins?$/.test(rest[0] ?? "")) return askedOfPlugins(rest.slice(1));
  // A place by itself may have options after it, and is never one plain word.
  if (rest.length > 1 && (!rest[1]!.startsWith("-") || !/[/:]/.test(rest[0]!))) refuse(`Mitt can't tell what ${JSON.stringify(cut(words.join(" ")))} adds. Give owner/repo on GitHub, an address, or a folder's full path to add a ${wanted}.`);
  return withOptions(rest);
}

/** `marketplace add owner/repo`, `install name@marketplace`, or `install owner/repo`. */
function askedOfPlugins(words: ReadonlyArray<string>): Asked {
  const [verb, ...rest] = words;
  if (/^market(?:place)?$/.test(verb ?? "") && rest[0] === "add") return withOptions(rest.slice(1));
  if (!/^(?:install|i|add)$/.test(verb ?? "")) return refuse("Paste a line that adds something, like: /plugin marketplace add owner/repo");
  const { source: named, names, marketplace } = withOptions(rest);
  if (named === undefined) return { names };
  if (marketplace !== undefined) return { source: marketplace, names: [named, ...names] };
  if (named.includes("/")) return { source: named, names };
  const [name, market] = named.split("@");
  return { names: [name!, ...names], ...(market ? { marketplace: market } : {}) };
}

/** Options that take a value: what it is doesn't matter to Mitt, only that it isn't the place. */
const TAKES_VALUE = /^(?:-a|--agent|--scope|--rename|--ref|--exclude)$/;

/** The place, and the names that `--skill` gives: that takes every word up to the next option. */
function withOptions(words: ReadonlyArray<string>): Asked {
  let source: string | undefined;
  let marketplace: string | undefined;
  const names: string[] = [];
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    const [, option, value] = /^(--?[\w-]+)(?:=(.*))?$/s.exec(word) ?? [];
    if (option === undefined) {
      source ??= word;
    } else if (option === "-s" || option === "--skill") {
      if (value !== undefined) names.push(...value.split(","));
      else while (words[at + 1] !== undefined && !words[at + 1]!.startsWith("-") && (source !== undefined || at + 2 < words.length)) names.push(...words[++at]!.split(","));
    } else if (option === "--all") {
      names.push("*");
    } else if (option === "--marketplace") {
      marketplace = value ?? words[++at];
    } else if (TAKES_VALUE.test(option) && value === undefined) {
      at++;
    }
  }
  return { ...(source === undefined ? {} : { source }), ...(marketplace === undefined ? {} : { marketplace }), names: names.map((name) => name.trim()).filter(Boolean) };
}

type Where = ({ readonly folder: string } | GivenRepository) & { readonly names?: ReadonlyArray<string> };

/** The place a word names. */
function placeOf(source: string, wanted: Wanted): Where {
  if (isAbsolute(source) || source === "~" || source.startsWith("~/")) return { folder: configuredPath(source) };
  if (/^\.\.?(?:\/|$)/.test(source)) return refuse(`Give the ${wanted} folder's full path.`);
  if (/^https?:\/\//i.test(source)) return ofAddress(source);
  // `git@github.com:owner/repo.git`, and the same as an address.
  if (/^(?:ssh:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/.test(source) && !source.startsWith("-")) {
    const [repository, ref] = source.split("#");
    return { repository: repository!, ...(ref ? { at: { ref } } : {}) };
  }
  const named = REPOSITORY.exec(source.replace(/^github:/, ""));
  if (!named) return refuse(`${JSON.stringify(cut(source))} isn't a place Mitt can bring a ${wanted} from. Give owner/repo on GitHub, an https or ssh address, or a folder's full path.`);
  const [, owner, name, path, sign, after] = named;
  return {
    ...github(`${owner}/${name}`),
    ...(path && path !== "/" ? { path: tidy(path) } : {}),
    ...(sign === "#" ? { at: { ref: after! } } : sign === "@" ? { at: { refOrName: after! } } : {}),
  };
}

const github = (id: string): GivenRepository => ({ repository: `https://github.com/${id.replace(/\.git$/, "")}.git` });
const tidy = (path: string): string => path.split("/").filter(Boolean).join("/");

/** A piece of an address with its `%20`s written out, where they are right. */
function decoded(piece: string): string {
  try {
    return decodeURIComponent(piece);
  } catch {
    return piece;
  }
}

function ofAddress(address: string): Where {
  if (!URL.canParse(address)) return refuse(`${JSON.stringify(cut(address))} isn't a whole address.`);
  const url = new URL(address);
  if (url.protocol !== "https:") return refuse(`Mitt brings things over https only: ${cut(address)}`);
  // Git asks for a name and a key itself where it needs them; in an address they would end up in a file.
  if (url.username || url.password) return refuse("Leave the name and the key out of the address: git signs in to that host by itself.");
  const host = url.hostname.replace(/^www\./, "");
  const path = decoded(url.pathname).replace(/\/+$/, "");
  const ref = url.hash ? { at: { ref: decoded(url.hash.slice(1)) } } : {};
  if (host === "skills.sh") {
    const [owner, name, ...skill] = path.split("/").filter(Boolean);
    if (!owner || !name || NOT_SKILLS.has(owner)) return refuse(`Open a skill on skills.sh and paste its address, like https://skills.sh/owner/repo/skill`);
    return { ...github(`${owner}/${name}`), names: skill.length ? [skill.join("/")] : [] };
  }
  if (host === "github.com" || host === "gitlab.com") {
    const [, id, page, rest] = PAGES[host]!.exec(path) ?? [];
    if (!id) return refuse(`${cut(address)} isn't a repository's page. Paste the address of the repository, or of a folder in it.`);
    const repository = `https://${host}/${id.replace(/\.git$/, "")}.git`;
    // A file's page stands for the folder it is in.
    const at = page === "blob" ? rest!.split("/").slice(0, -1).join("/").replace(/\/?\.claude-plugin$/, "") : rest;
    return { repository, ...(at ? { at: { refAndPath: at } } : ref) };
  }
  if (/\.json$/i.test(path)) return refuse(`${cut(address)} is a marketplace's file by itself. Give the repository it is in.`);
  return { repository: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, ...ref };
}

/** A repository's name for people: `owner/repo`, with its host unless that is GitHub. */
export function titleOf(repository: string): string {
  const [, host, path] = /^(?:\w+:\/\/)?(?:[^/@]+@)?([^/:]+)(?::\d+(?=\/))?[/:](.+?)(?:\.git)?\/?$/.exec(repository) ?? [];
  if (!host || !path) return repository;
  return host === "github.com" ? path : `${host}/${path}`;
}

/** The page of a folder of a repository at a commit, where its host has one. */
export function pageOf({ repository, commit, path }: { readonly repository: string; readonly commit: string; readonly path: string }): string | undefined {
  const title = titleOf(repository);
  const at = `${commit}${path ? `/${path.split("/").map(encodeURIComponent).join("/")}` : ""}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(title) && /github\.com[/:]/.test(repository)) return `https://github.com/${title}/tree/${at}`;
  return title.startsWith("gitlab.com/") ? `https://${title}/-/tree/${at}` : undefined;
}

/** A repository a marketplace names, if Mitt may fetch from it: the same places a person may give. */
export function repositoryNamed(written: string): GivenRepository | undefined {
  try {
    const place = placeOf(written, "plugin");
    return "repository" in place ? { repository: place.repository, ...(place.path ? { path: place.path } : {}), ...(place.at ? { at: place.at } : {}) } : undefined;
  } catch {
    return undefined;
  }
}
