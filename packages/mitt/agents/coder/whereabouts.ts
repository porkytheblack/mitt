import { join, relative } from "node:path";
import type { Message } from "glove-core";
import { isWhoeverAsks } from "mitt-daemon/hosts";
import type { Place, What, Whereabouts } from "mitt-daemon/plugins/outputs";
import { holdsSecret, opensSomething } from "../../src/project/masked.js";
import type { Places } from "../../src/project/places.js";
import type { Redactor } from "../../src/project/redact.js";
import { openedByTool, toldByPerson, toldByTool } from "../../src/seen.js";
import { codeAt, type CodeAt } from "./code-at.js";

/*
 * Where something is that the agent hands over and that is no file: a site
 * that is live, a repository, the folder it is built in. Whoever goes on with
 * it goes by this. So what git can say is git's word and not the agent's, an
 * address is one that somebody else said first, and nothing in it opens a door.
 */

/** A place as the agent names it. */
export interface NamedPlace {
  readonly what: What;
  readonly url?: string;
  /** Relative to the project's root, or absolute. */
  readonly folder?: string;
  readonly label?: string;
}

export interface NamedPlaces {
  readonly places: ReadonlyArray<NamedPlace>;
  readonly facts?: Readonly<Record<string, string>>;
  readonly carryOn?: string;
}

/** What an answer to that takes. */
export interface Surroundings {
  readonly places: Places;
  /** The project's own folder, which the session may work on a copy of. */
  readonly project: string;
  readonly redact: Redactor;
  /** What was said in the conversation, tools' results and all. */
  messages(): Promise<ReadonlyArray<Message>>;
}

/** Something that can't be handed over as it is, in words for the model. */
export class NotAPlace extends Error {}

const words = (text: string | undefined): string | undefined => text?.trim() || undefined;

/** What is named, checked and with what git says of the code; and what the agent should know of it. */
export async function whereaboutsOf(named: NamedPlaces, around: Surroundings, signal?: AbortSignal): Promise<{ readonly where: Whereabouts; readonly notes: ReadonlyArray<string> }> {
  noSecrets(named, around.redact);
  const spots = named.places.flatMap(spotsOf);
  const folders = new Map<Spot, FolderAt>();
  for (const spot of spots) if (spot.folder !== undefined) folders.set(spot, await folderAt(spot, around, signal));
  const codes = [...folders.values()].flatMap(({ code }) => (code ? [code] : []));

  let messages: Promise<ReadonlyArray<Message>> | undefined;
  const said = () => (messages ??= around.messages());
  const places: Place[] = [];
  for (const spot of spots) places.push(folders.get(spot)?.place ?? (await addressAt(spot, codes, said)));
  // Code that is on the web too can be gone on with from another computer.
  for (const code of codes) {
    if (code.remote && code.commit && code.unpushed === 0 && !places.some(({ url }) => url && isSame(url, code.remote!))) places.push({ what: "repository", url: code.remote, ...standing(code) });
  }

  const facts = Object.entries(named.facts ?? {}).filter(([, fact]) => words(fact));
  return {
    where: { places, ...(facts.length ? { facts: Object.fromEntries(facts) } : {}), ...both("carryOn", words(named.carryOn)) },
    notes: notesOn(places, codes),
  };
}

/** One place: an address, or a folder. */
type Spot = NamedPlace;

/** A site and the folder it is made in, named in one, are two places. */
function spotsOf({ what, url, folder, label }: NamedPlace): Spot[] {
  const [address, path, called] = [words(url), words(folder), both("label", words(label))];
  if (address && path) return [{ what, url: address, ...called }, { what: "folder", folder: path }];
  if (address) return [{ what, url: address, ...called }];
  if (path) return [{ what, folder: path, ...called }];
  throw new NotAPlace(`Say where the ${what} is: its url, or its folder in the project.`);
}

async function addressAt({ what, url = "", label }: Spot, codes: ReadonlyArray<CodeAt>, messages: () => Promise<ReadonlyArray<Message>>): Promise<Place> {
  const known = codes.find(({ remote }) => remote !== undefined && isSame(remote, url));
  if (!known) await seen(url, what, messages);
  return { what, url, ...both("label", label), ...(known && what === "repository" ? standing(known) : {}) };
}

const both = <K extends string, V>(key: K, value: V | undefined): { readonly [P in K]?: V } => (value === undefined ? {} : ({ [key]: value } as { [P in K]: V }));

/** The branch and commit whoever gets the code from the repository will find there. */
const standing = ({ branch, commit, unpushed }: CodeAt): Pick<Place, "branch" | "commit"> => (unpushed === 0 ? { ...both("branch", branch), ...both("commit", commit) } : {});

interface FolderAt {
  readonly place: Place;
  readonly code: CodeAt | undefined;
}

/** A folder of the project, as the project's own: a session's copy of it goes with the session, and its branch stays. */
async function folderAt({ what, folder = "", label }: Spot, { places, project }: Surroundings, signal?: AbortSignal): Promise<FolderAt> {
  const { ws } = places;
  const target = await ws.files.realpath(await places.resolve(folder)).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "ENOENT" ? new NotAPlace(`${folder} isn't there.`) : error;
  });
  if (places.isBeside(target)) throw new NotAPlace(`${folder} is outside the project, and what isn't in the project goes with this session. Put it in the project, or hand the folder itself over with path.`);
  if (!(await ws.files.stat(target)).isDirectory()) throw new NotAPlace(`${folder} is a file. Hand it over with path, or name the folder it is in.`);
  const code = await codeAt(ws.computer, target, signal);
  return {
    place: {
      what,
      folder: join(project, relative(ws.root, target)),
      ...both("label", label),
      ...(code ? { ...both("branch", code.branch), ...both("commit", code.commit), uncommitted: code.uncommitted, ...(code.remote ? { unpushed: code.unpushed } : {}) } : {}),
    },
    code,
  };
}

const PRINTS: Partial<Record<What, string>> = {
  site: "what deployed it",
  repository: "git remote -v, or gh repo view --json url",
  "pull-request": "gh pr view --json url",
  release: "gh release view --json url",
};

/** An address that nobody but the agent said may lead nowhere, or to somebody else's. */
async function seen(address: string, what: What, messages: () => Promise<ReadonlyArray<Message>>): Promise<void> {
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) throw new NotAPlace(`${address} is no whole address: it begins with https:// or http://. A folder of the project goes in "folder".`);
  const { hostname } = new URL(address);
  if (isWhoeverAsks(hostname)) {
    throw new NotAPlace(`${address} leads to nothing but the computer of whoever opens it. A server that is to go on running, leave running and say its address in your answer. A page that needs none, hand over as a folder, with path. Something to be there for good has to be deployed first, if they want that.`);
  }
  if (opensSomething(address)) throw new NotAPlace(`${address} has something in it that opens a door, such as a token. Give the address without it.`);
  const forms = formsOf(address);
  const said = await messages();
  if (toldByTool(forms, said) || toldByPerson(forms, said) || openedByTool(forms, said)) return;
  throw new NotAPlace(`No tool you used and nothing you were told has the address ${address}. Give it exactly as you saw it. If you didn't, look it up with ${PRINTS[what] ?? "what made it"}, or open it with web_fetch, and then hand it over.`);
}

const bare = (address: string): string => address.replace(/\/+$/, "").replace(/\.git$/i, "");
const isSame = (one: string, other: string): boolean => URL.canParse(other) && bare(new URL(one).href).toLowerCase() === bare(new URL(other).href).toLowerCase();

/** The ways one address is written: with and without its last slash, `.git` or scheme, and as a page's source has it. */
function formsOf(address: string): string[] {
  const whole = [address, new URL(address).href].flatMap((one) => [one, bare(one), `${bare(one)}/`, `${bare(one)}.git`]);
  const schemes = whole.flatMap((one) => [one.replace(/^https?:/i, "https:"), one.replace(/^https?:/i, "http:")]);
  return [...new Set([...schemes, ...schemes.map((one) => one.replaceAll("&", "&amp;")), ...whole.map((one) => one.replace(/^https?:\/\//i, ""))])];
}

function noSecrets({ places, facts = {}, carryOn = "" }: NamedPlaces, redact: Redactor): void {
  const texts: ReadonlyArray<readonly [where: string, text: string, name?: string]> = [
    ...places.flatMap(({ url = "", label = "" }, index) => [[`places[${index}].url`, url] as const, [`places[${index}].label`, label] as const]),
    ...Object.entries(facts).flatMap(([name, fact]) => [["a fact's name", name] as const, [`the fact "${name}"`, String(fact), name] as const]),
    ["carryOn", carryOn],
  ];
  const [found] = texts.find(([, text, name]) => redact(text) !== text || holdsSecret(text, name)) ?? [];
  if (found) throw new NotAPlace(`There seems to be a credential in ${found}. This is passed on and kept, so say what it is called and where it is set, such as "DATABASE_URL, in the host's settings", and never its value.`);
}

function notesOn(places: ReadonlyArray<Place>, codes: ReadonlyArray<CodeAt>): string[] {
  const files = codes.reduce((most, { uncommitted }) => Math.max(most, uncommitted), 0);
  const commits = codes.reduce((most, { remote, unpushed }) => Math.max(most, remote ? unpushed : 0), 0);
  const isCode = places.some(({ folder, what }) => folder !== undefined || what === "repository" || what === "pull-request");
  return [
    ...(files ? [`${files === 1 ? "A file" : `${files} files`} there ${files === 1 ? "isn't" : "aren't"} committed: what you hand over names the commit without ${files === 1 ? "it" : "them"}.`] : []),
    ...(commits ? [`${commits === 1 ? "A commit isn't" : `${commits} commits aren't`} pushed, so the repository doesn't have all of it.`] : []),
    ...(isCode || !places.some(({ what }) => what === "site" || what === "release" || what === "package") ? [] : ["It doesn't say where the code it is made from is. If that is here, hand it over again under the same name with its folder too: whoever goes on with it starts there."]),
  ];
}
