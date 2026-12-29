import { randomBytes } from "node:crypto";
import { InvalidRequestError, NotFoundError, Records, type AppCall } from "mitt-daemon";
import { addressOf } from "mitt-daemon/plugins/mcp";
import { maskedArgs, maskedLine, maskedUrl } from "../project/masked.js";
import { serverName } from "../project/plugins/servers.js";
import type { McpServer } from "../project/plugins.js";
import { PARTNER, SERVER_SOURCE, mcpToolName, type SuggestedServer } from "../protocol.js";
import { statePath } from "../state/paths.js";
import { MCP_REGISTRY, isSafeAddress, readListed, type AskedValue, type ServerPlace } from "./registry.js";
import { itemsOf, type Item } from "./items.js";
import { openScope, type Scope } from "./scope.js";
import { checkServer, saveServer, serverNamed, standingView, type ServerDefinition } from "./servers.js";
import { serviceAt } from "./services.js";
import type { ServerView, SuggestionView } from "./types.js";

/*
 * MCP servers an agent suggests while it works. A server can run programs on
 * the person's computer or see what they have at a service, so an agent only
 * ever puts one before them: what is added is what stands here, and nothing
 * but the person's own word adds it, whatever mode a session is in. A key it
 * needs they type for the config alone, and no agent hears of it.
 */

/** What an agent asks for: an entry of the registry by its name, a server it knows of itself, or by `name` alone one that is there and wants something of the person. */
export interface Asked {
  /** The conversation it is made in. */
  readonly threadId: string;
  /** The project of that session. The person's own agent may name one it is for. */
  readonly projectId?: string;
  readonly listing?: string;
  readonly name?: string;
  readonly url?: string;
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
  readonly asks?: ReadonlyArray<AskedValue>;
  /** What it would be for, as the agent says it. */
  readonly why?: string;
  /** For every project, and not this one alone. It is, unless this is false. */
  readonly everywhere?: boolean;
}

/** What the agent hears: that it is before the person, or why it needn't be. */
export interface Made {
  readonly suggestion?: SuggestedServer;
  readonly note: string;
}

/** `open` until the person decides; `added` while it still wants something of them; `done` once it works. */
export type SuggestionState = "open" | "added" | "done" | "declined";

export interface Suggestion {
  readonly id: string;
  readonly threadId: string;
  readonly projectId?: string;
  /** The person's own agent made it, not a session. */
  readonly partner?: true;
  readonly name: string;
  readonly title?: string;
  readonly about?: string;
  /** Who published it in the registry. Without it, the agent found it itself. */
  readonly by?: string;
  readonly why?: string;
  readonly server: ServerPlace;
  readonly asks: ReadonlyArray<AskedValue>;
  readonly everywhere: boolean;
  readonly at: string;
  readonly state: SuggestionState;
}

/** Where a conversation's suggestions are kept: they go with it. */
export const suggestionsDir = (threadId: string): string => statePath("suggestions", threadId);
const recordsOf = (threadId: string) => new Records<Suggestion>(suggestionsDir(threadId), ({ id }) => id);

// ── What an agent may put there ────────────────────────────────────────────

/** Characters that don't show, or turn the line around: a person must see what they say yes to. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** One line of an agent's or a publisher's words. */
const line = (text: string | undefined, most: number): string | undefined => {
  const said = text?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return said ? (said.length > most ? `${said.slice(0, most - 1)}…` : said) : undefined;
};

const HOLDS_KEY = "There is something in it that looks like a key. Leave it out and name it in asks: the user types it themselves.";

/** What the agent wrote, if it can stand on a card as it is. */
function placeOf({ url, command, args = [] }: Asked): ServerPlace {
  if (url !== undefined && command !== undefined) throw new InvalidRequestError("A server has an address or a command, not both.");
  if (url !== undefined) {
    if (!URL.canParse(url)) throw new InvalidRequestError("A server's url is its whole address, starting with https://.");
    const { href } = new URL(url);
    if (!isSafeAddress(href)) throw new InvalidRequestError("A server on the web is reached over https. Only one on this computer may be http.");
    if (maskedUrl(href) !== href) throw new InvalidRequestError(HOLDS_KEY);
    return { url: href };
  }
  const program = command?.trim();
  if (!program) throw new InvalidRequestError("Give the listing of a server that find_servers found, or its name with a url or a command.");
  if ([program, ...args].some((part) => UNSEEN.test(part))) throw new InvalidRequestError("The command has characters in it that can't be seen.");
  if (maskedLine(program) !== program || maskedArgs(args).some((arg, index) => arg !== args[index])) throw new InvalidRequestError(HOLDS_KEY);
  return { command: program, args: [...args] };
}

/** Words that say what it is, not which: "Linear MCP Server" is called linear. */
const KIND_WORDS = /^(mcp|servers?|official|connector|the)$/;
function shortName(text: string): string {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const telling = words.filter((word) => !KIND_WORDS.test(word));
  return serverName((telling.length ? telling : words).join("-").slice(0, 40).replace(/-+$/, ""));
}

type Found = Pick<Suggestion, "name" | "title" | "about" | "by" | "server" | "asks">;

/** An entry is read again here: what the card shows is what the registry has, not what an agent makes of it. */
async function foundOf(scope: Scope, asked: Asked, signal: AbortSignal): Promise<Found> {
  const { listing, name, asks = [] } = asked;
  if (listing === undefined) {
    if (!name) throw new InvalidRequestError("Say what the server is to be called.");
    return { name: shortName(name), server: placeOf(asked), asks: asks.map((ask) => ({ ...ask, about: line(ask.about, 300) })) };
  }
  const listed = await readListed(registryOf(scope), listing, { signal });
  if (!listed) throw new InvalidRequestError(`The registry has no ${JSON.stringify(listing)} that Mitt can add by itself. Look with find_servers, or tell the user what it takes.`);
  const { title, about, by, server, asks: wanted } = listed;
  return {
    name: shortName(name ?? title),
    title: line(title, 80),
    about: line(about, 300),
    by,
    server,
    asks: wanted.map((ask) => ({ ...ask, about: line(ask.about, 300) })),
  };
}

/** Where to look for servers, unless the person wants none looked for. */
export function registryOf({ layers }: Pick<Scope, "layers">): string {
  const { mcpRegistry = MCP_REGISTRY } = layers.user;
  if (mcpRegistry === false) throw new InvalidRequestError("The user has switched off looking for MCP servers. Suggest one only when you know its address or command for certain.");
  return mcpRegistry;
}

const sameServer = (place: ServerPlace, { http, stdio }: McpServer): boolean =>
  "url" in place
    ? http !== undefined && URL.canParse(http.url) && addressOf(http.url) === addressOf(place.url)
    : stdio !== undefined && [stdio.command, ...stdio.args].join("\0") === [place.command, ...place.args].join("\0");

/** Puts a server before the person. One they have already is only brought up when it wants something of them. */
export async function suggest(call: AppCall, asked: Asked): Promise<Made> {
  const { threadId, projectId, why, everywhere = true } = asked;
  const partner = (await call.standing.get(PARTNER)).threads.some(({ id }) => id === threadId);
  if (!partner) await call.thread(projectId ?? "", threadId);
  const scope = await openScope(call, projectId);
  const base = { id: randomBytes(6).toString("hex"), threadId, ...(projectId ? { projectId } : {}), ...(partner ? { partner: true as const } : {}), why: line(why, 300), at: new Date().toISOString() };
  const servers = itemsOf(scope.inventory, "server").filter(({ shadowed }) => !shadowed);
  if (asked.listing === undefined && asked.url === undefined && asked.command === undefined) {
    const meant = servers.find(({ part }) => part.name === asked.name);
    if (meant) return already(call, scope, meant, base, partner);
  }
  const found = await foundOf(scope, asked, call.signal);
  const service = "url" in found.server ? serviceAt(found.server.url) : undefined;
  if (service && "closed" in service) throw new InvalidRequestError(`${service.closed} So it can't be added.`);

  const same = servers.find(({ part }) => sameServer(found.server, part));
  if (same) return already(call, scope, same, base, partner);
  if (servers.some(({ part }) => part.name === found.name)) {
    throw new InvalidRequestError(`The user has an MCP server called ${found.name} already, which is another one. If this is wanted besides it, give it another name.`);
  }
  const suggestion: Suggestion = { ...base, ...found, everywhere: everywhere || projectId === undefined, state: "open" };
  await recordsOf(threadId).write(suggestion);
  return { suggestion: { id: suggestion.id, threadId, name: found.name }, note: noteOf(suggestion, service !== undefined) };
}

/** A server that is there. */
async function already(call: AppCall, scope: Scope, item: Item<"server">, base: Omit<Suggestion, "name" | "server" | "asks" | "everywhere" | "state">, partner: boolean): Promise<Made> {
  const { name, origin } = item.part;
  let view = await standingView(call, scope, item);
  if (view.state === "idle" || view.state === "failed") view = await checkServer(call, scope, name);
  switch (view.state) {
    case "off":
      return { note: `${name} is there, but the user has switched it off. They can switch it on in the settings, under MCP servers.` };
    case "waiting":
      return { note: `${name} is one of the project's own, and waits for the user to allow it: with /mcp in the terminal, or from the notice on the web page.` };
    case "lacking":
      return { note: `${name} is there, but can't be used: ${view.problem} The user can fill that in, in the settings under MCP servers.` };
    case "idle":
    case "connected":
      return { note: `${name} is there already and works, ${toolsOf(view)}. ${partner ? "Your sessions have them." : `They are called ${mcpToolName({ server: name, tool: "…" })}.`}` };
  }
  const suggestion: Suggestion = { ...base, name, server: view.url !== undefined ? { url: view.url } : { command: view.command!, args: view.args ?? [] }, asks: [], everywhere: origin === "user", state: "added" };
  await recordsOf(base.threadId).write(suggestion);
  const wants = view.state === "sign-in" ? "wants the user to sign in." : `doesn't work: ${view.problem}`;
  return { suggestion: { id: suggestion.id, threadId: base.threadId, name }, note: `${name} is there already, but ${wants} A card for that is before them now. ${AFTER}` };
}

const AFTER = "You are told once it works. Until then go on with what doesn't need it, or end your turn: don't wait, and don't ask again.";

function noteOf({ name, asks }: Suggestion, ownApp: boolean): string {
  return [
    `A card with what would be added is before the user now, as ${name}. Only they can add it.`,
    asks.length ? "It asks them for what it needs, and that goes to their config: never have them write a key to you." : undefined,
    ownApp ? "This service only lets in an app the user makes there themselves. The card shows them how." : undefined,
    `Say in a line what it is for. You hear what they decide, and once it works. ${AFTER.slice(AFTER.indexOf("Until"))}`,
  ].filter(Boolean).join(" ");
}

const toolsOf = ({ tools = [] }: Pick<ServerView, "tools">): string => `${tools.length} ${tools.length === 1 ? "tool" : "tools"}`;

// ── What the person does with it ───────────────────────────────────────────

/** Which one is meant. */
export interface Named {
  readonly threadId: string;
  readonly id: string;
}

async function named({ threadId, id }: Named): Promise<Suggestion> {
  const found = await recordsOf(threadId).read(id);
  if (!found) throw new NotFoundError("That suggestion isn't there any more.");
  return found;
}

/** With the server as it stands now, once it is added. */
function viewOf({ threadId, id, projectId, name, title, about, by, why, server, asks, everywhere, state }: Suggestion, projectName: string | undefined, now?: ServerView): SuggestionView {
  return { threadId, id, name, title, about, by, why, server, asks, everywhere, state, ...(projectId ? { project: { id: projectId, name: projectName ?? projectId } } : {}), ...(now ? { now } : {}) };
}

async function shown(call: AppCall, suggestion: Suggestion, now?: ServerView): Promise<SuggestionView> {
  const project = suggestion.projectId === undefined ? undefined : await call.instance(suggestion.projectId).catch(() => undefined);
  return viewOf(suggestion, project?.name, now);
}

export async function suggested(call: AppCall, asked: Named): Promise<SuggestionView> {
  const suggestion = await named(asked);
  if (suggestion.state !== "added" && suggestion.state !== "done") return shown(call, suggestion);
  // It may have been taken out since, or its project.
  const now = await openScope(call, suggestion.projectId)
    .then((scope) => standingView(call, scope, serverNamed(scope, suggestion.name)))
    .catch((error: unknown) => {
      if (error instanceof NotFoundError) return undefined;
      throw error;
    });
  return shown(call, suggestion, now);
}

export interface Adding extends Named {
  readonly everywhere: boolean;
  /** What the person typed, by what it was asked for as. */
  readonly values?: Readonly<Record<string, string>>;
}

/** Adds it, as the person said, and connects it. One that is added and doesn't work takes another key this way. The agent hears of it once it works. */
export async function addSuggested(call: AppCall, { everywhere, values = {}, ...asked }: Adding): Promise<SuggestionView> {
  const suggestion = await named(asked);
  if (suggestion.state === "done") return suggested(call, asked);
  if (suggestion.state === "added") return tryAgain(call, suggestion, values);
  if (!everywhere && suggestion.projectId === undefined) throw new InvalidRequestError("There is no project it would be for.");
  const server = definitionOf(suggestion, values);
  const scope = await openScope(call, everywhere ? undefined : suggestion.projectId);
  // The person may have added it meanwhile, from another conversation's card or in the settings.
  const there = itemsOf(scope.inventory, "server").some(({ part, shadowed }) => !shadowed && part.name === suggestion.name && sameServer(suggestion.server, part));
  if (!there) await saveServer(call, scope, { name: suggestion.name, server });
  const added: Suggestion = { ...suggestion, everywhere, state: "added" };
  await recordsOf(asked.threadId).write(added);
  return checked(call, added);
}

/** The first key was wrong, say. What it asked for is given anew, and nothing else about it changes. */
async function tryAgain(call: AppCall, suggestion: Suggestion, values: Readonly<Record<string, string>>): Promise<SuggestionView> {
  const { name, asks, everywhere, projectId } = suggestion;
  if (asks.length) await saveServer(call, await openScope(call, everywhere ? undefined : projectId), { name, server: definitionOf(suggestion, values), replace: name });
  return checked(call, suggestion);
}

/** Connects one that was added, after the person has signed in to it say. */
export async function checkSuggested(call: AppCall, asked: Named): Promise<SuggestionView> {
  const suggestion = await named(asked);
  if (suggestion.state === "open" || suggestion.state === "declined") throw new InvalidRequestError(`${suggestion.name} isn't added yet.`);
  return checked(call, suggestion);
}

async function checked(call: AppCall, suggestion: Suggestion): Promise<SuggestionView> {
  const now = await checkServer(call, await openScope(call, suggestion.projectId), suggestion.name);
  if (suggestion.state === "done" || now.state !== "connected") return shown(call, suggestion, now);
  const { name, partner, everywhere } = suggestion;
  const then = partner ? "Your sessions have them from their next message. You don't, so what your user wanted from it goes to one." : `You have them now, as ${mcpToolName({ server: name, tool: "…" })}. Go on with what needed them.`;
  return settled(call, { ...suggestion, state: "done" }, `The MCP server ${name} works now, ${everywhere ? "in every project" : "in this project alone"}: ${toolsOf(now)}. ${then}`, now);
}

/** Leaves it out, as the person said. */
export async function declineSuggested(call: AppCall, asked: Named): Promise<SuggestionView> {
  const suggestion = await named(asked);
  if (suggestion.state !== "open") return suggested(call, asked);
  return settled(call, { ...suggestion, state: "declined" }, `The user doesn't want the MCP server ${suggestion.name} now. Don't suggest it again unless they ask. Go on without it, or say what can't be done then.`);
}

/** The agent is told first: news of one id is told once, so a second try after a failure does no harm. */
async function settled(call: AppCall, suggestion: Suggestion, content: string, now?: ServerView): Promise<SuggestionView> {
  const { id, threadId, projectId, partner, state } = suggestion;
  const news = { id: `${SERVER_SOURCE}:${id}:${state}`, source: SERVER_SOURCE, content, ...(state === "done" ? { metadata: { server: suggestion.name } } : {}) };
  await (partner ? call.standing.tell(PARTNER, news, threadId) : call.tell(projectId!, threadId, news));
  await recordsOf(threadId).write(suggestion);
  return shown(call, suggestion, now);
}

/** What goes in the person's config: the server, with what they typed where it belongs. */
function definitionOf({ server, asks }: Suggestion, values: Readonly<Record<string, string>>): ServerDefinition {
  const onWeb = "url" in server;
  const given = asks.flatMap((ask): [string, string][] => {
    const typed = Object.hasOwn(values, ask.name) ? values[ask.name]!.trim() : "";
    if (!typed && !ask.optional) throw new InvalidRequestError(`It needs ${ask.name}.`);
    return typed ? [[ask.name, whole(ask, typed, onWeb)]] : [];
  });
  const filled = given.length ? Object.fromEntries(given) : undefined;
  return "url" in server
    ? { url: server.url, ...(filled ? { headers: filled } : {}) }
    : { command: server.command, args: [...server.args], ...(filled ? { env: filled } : {}) };
}

/** A key as the service wants it. People copy it alone, or with the word before it. */
function whole({ name, form }: AskedValue, typed: string, onWeb: boolean): string {
  const [before = "", after = ""] = (form ?? (onWeb && name.toLowerCase() === "authorization" && !/\s/.test(typed) ? "Bearer {}" : "{}")).split("{}");
  return before && typed.toLowerCase().startsWith(before.toLowerCase()) ? typed : `${before}${typed}${after}`;
}
