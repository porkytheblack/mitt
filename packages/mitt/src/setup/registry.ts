import { z } from "zod";
import { ServiceError, ask, httpTransport, notUnderstood, under, type Service, type Transport } from "../tools/web/ask.js";

/*
 * The public list of MCP servers, which anybody can put theirs on. What it
 * does vouch for is who did: a name begins with the publisher's own domain,
 * or their account on GitHub, turned around. So an entry always goes with
 * that, and never by what it calls itself alone.
 */

/** Where it is, unless the person's config names another of the same kind. */
export const MCP_REGISTRY = "https://registry.modelcontextprotocol.io";

/** How a server is reached: a program here, or an address on the web. */
export type ServerPlace = { readonly url: string } | { readonly command: string; readonly args: ReadonlyArray<string> };

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/** An address nobody can listen in on: over https, or on this computer. */
export function isSafeAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || (protocol === "http:" && LOOPBACK.test(hostname));
}

/** A value that only the person can fill in: a header of a server on the web, a variable of a program. */
export interface AskedValue {
  readonly name: string;
  /** What it is, and where they get it. */
  readonly about?: string;
  /** It does without. */
  readonly optional?: true;
  /** What goes around what they type, with `{}` in its place: `Bearer {}`. */
  readonly form?: string;
}

export interface ListedServer {
  /** Its name on the list: `app.linear/linear`. */
  readonly id: string;
  readonly title: string;
  readonly about: string;
  /** Who put it there: `linear.app`, or `github.com/ada`. */
  readonly by: string;
  readonly server: ServerPlace;
  readonly asks: ReadonlyArray<AskedValue>;
}

// ── What the list answers ──────────────────────────────────────────────────

const Input = z.object({
  name: z.string(),
  description: z.string().optional(),
  isRequired: z.boolean().optional(),
  isSecret: z.boolean().optional(),
  value: z.string().optional(),
  default: z.string().optional(),
});
type Input = z.infer<typeof Input>;

const Argument = z.object({ type: z.enum(["positional", "named"]), name: z.string().optional(), value: z.string().optional(), default: z.string().optional(), isRequired: z.boolean().optional() });
type Argument = z.infer<typeof Argument>;

const Remote = z.object({ type: z.string(), url: z.string(), headers: z.array(Input).optional() });
const Package = z.object({
  registryType: z.string(),
  registryBaseUrl: z.string().optional(),
  identifier: z.string(),
  version: z.string().optional(),
  transport: z.object({ type: z.string() }),
  runtimeArguments: z.array(z.unknown()).optional(),
  packageArguments: z.array(Argument).optional(),
  environmentVariables: z.array(Input).optional(),
});
type Package = z.infer<typeof Package>;

const Entry = z.object({
  server: z.object({
    name: z.string().regex(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/).max(200),
    title: z.string().optional(),
    description: z.string(),
    remotes: z.array(z.unknown()).optional(),
    packages: z.array(z.unknown()).optional(),
  }),
  _meta: z.record(z.string(), z.unknown()).optional(),
});
type Entry = z.infer<typeof Entry>;

const Page = z.object({ servers: z.array(z.unknown()) });

// ── An entry as Mitt can use it ────────────────────────────────────────────

const reversed = (domain: string): string => domain.split(".").reverse().join(".");

/** Who an entry's name proves to have published it. */
export function publisherOf(id: string): string {
  const space = id.slice(0, id.indexOf("/"));
  const github = /^io\.github\.(.+)$/i.exec(space);
  return github ? `github.com/${github[1]}` : reversed(space);
}

/** The most values a person is asked for at once. */
const MOST_ASKED = 8;

/** What the person has to be asked for; undefined when something is wanted that Mitt couldn't put where it goes. */
function askedOf(inputs: ReadonlyArray<Input> = []): AskedValue[] | undefined {
  const asks: AskedValue[] = [];
  for (const { name, description, isRequired, isSecret, value, default: usual } of inputs) {
    if (!/^[A-Za-z][\w-]{0,99}$/.test(name)) return undefined;
    const holes = value?.match(/\{[^{}]*\}/g) ?? [];
    const fixed = value !== undefined && holes.length === 0;
    if (!isRequired && !isSecret) continue;
    // It is always the same, or stands in more than one place: not something to type into one field.
    if (fixed || holes.length > 1) {
      if (isRequired) return undefined;
      continue;
    }
    if (!isRequired && usual !== undefined) continue;
    asks.push({ name, ...(description ? { about: description } : {}), ...(isRequired ? {} : { optional: true }), ...(holes.length ? { form: value!.replace(holes[0]!, "{}") } : {}) });
  }
  return asks.length > MOST_ASKED ? undefined : asks;
}

/** A program's arguments; undefined when one is wanted that the entry leaves open. */
function argumentsOf(given: ReadonlyArray<Argument> = []): string[] | undefined {
  const args: string[] = [];
  for (const { type, name, value, default: usual, isRequired } of given) {
    const filled = value ?? usual;
    if (filled === undefined || /\{[^{}]*\}/.test(filled)) {
      if (isRequired) return undefined;
      continue;
    }
    if (type === "named" && !name) return undefined;
    args.push(...(type === "named" ? [name!] : []), filled);
  }
  return args;
}

const NPM = /^(?:@[\w.-]+\/)?[A-Za-z0-9][\w.-]*$/;
const PYPI = /^[A-Za-z0-9][\w.-]*$/;
const IMAGE = /^[a-z0-9][\w./:@-]*$/i;
const VERSION = /^[A-Za-z0-9][\w.+-]*$/;
/** The registries that the programs below ask by themselves. */
const USUAL_REGISTRIES = /^https:\/\/(registry\.npmjs\.org|pypi\.org|(www\.)?docker\.io|ghcr\.io)\/?$/;

/** The command that runs a package, always the version that is listed: what the person said yes to doesn't change under them. */
function commandOf({ registryType, registryBaseUrl, identifier, version, transport, runtimeArguments = [], packageArguments, environmentVariables }: Package): { readonly server: ServerPlace; readonly asks: ReadonlyArray<AskedValue> } | undefined {
  const args = argumentsOf(packageArguments);
  const asks = askedOf(environmentVariables);
  if (transport.type !== "stdio" || !args || !asks) return undefined;
  if (registryBaseUrl !== undefined && !USUAL_REGISTRIES.test(registryBaseUrl)) return undefined;
  const pinned = version !== undefined && VERSION.test(version);
  if (registryType === "npm" && pinned && NPM.test(identifier)) return { server: { command: "npx", args: ["-y", `${identifier}@${version}`, ...args] }, asks };
  if (registryType === "pypi" && pinned && PYPI.test(identifier)) return { server: { command: "uvx", args: [`${identifier}@${version}`, ...args] }, asks };
  // What else a container is to be given, such as a folder, is for the person to choose.
  if (registryType === "oci" && IMAGE.test(identifier) && !runtimeArguments.length) {
    return { server: { command: "docker", args: ["run", "-i", "--rm", ...asks.flatMap(({ name }) => ["-e", name]), identifier, ...args] }, asks };
  }
  return undefined;
}

const each = <T>(schema: z.ZodType<T>, values: ReadonlyArray<unknown> = []): T[] => values.flatMap((value) => {
  const read = schema.safeParse(value);
  return read.success ? [read.data] : [];
});

/** On the web before a program here: that runs nothing on this computer. Undefined for one that takes more than Mitt can set up. */
function listedOf({ server: { name, title, description, remotes, packages }, _meta = {} }: Entry): ListedServer | undefined {
  const { status = "active" } = (_meta["io.modelcontextprotocol.registry/official"] ?? {}) as { readonly status?: string };
  if (status !== "active") return undefined;
  const onWeb = each(Remote, remotes).flatMap(({ type, url, headers }) => {
    const asks = askedOf(headers);
    return type === "streamable-http" && !/[{}]/.test(url) && isSafeAddress(url) && asks ? [{ server: { url: new URL(url).href }, asks }] : [];
  });
  const here = each(Package, packages).flatMap((one) => commandOf(one) ?? []);
  const found = onWeb[0] ?? here[0];
  return found && { id: name, title: title || name.slice(name.indexOf("/") + 1), about: description, by: publisherOf(name), ...found };
}

// ── Asking ─────────────────────────────────────────────────────────────────

const service = (transport: Transport): Service => ({ name: "The MCP registry", refusedHint: "it doesn't let Mitt in", transport });

/** Words that say what it is, not which. */
const KIND_WORDS = new Set(["mcp", "server", "servers", "the", "a", "an", "for", "official", "tool", "tools", "connector"]);
const PER_SEARCH = 30;
const MOST_FOUND = 8;

/** How well an entry answers the words, and whether it is from whom they name: many are called like a service that others run. */
function fit({ id, title, by, server }: ListedServer, words: ReadonlyArray<string>): number {
  const own = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((part) => !KIND_WORDS.has(part));
  const says = (text: string) => words.filter((word) => own(text).includes(word)).length;
  const scope = "command" in server ? (server.args.find((arg) => arg.startsWith("@")) ?? "").split("/")[0]! : "";
  const called = own(id.slice(id.indexOf("/") + 1));
  return 4 * says(by) + 3 * says(scope) + says(`${title} ${called.join(" ")}`) + (called.join("") === words.join("") ? 1 : 0);
}

/** The servers that go by these words, those of the service itself first. */
export async function findListed(registry: string, query: string, { signal, transport = httpTransport }: { readonly signal?: AbortSignal; readonly transport?: Transport } = {}): Promise<ListedServer[]> {
  const said = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const words = said.filter((word) => !KIND_WORDS.has(word));
  if (!words.length) return [];
  const search = async (text: string): Promise<ListedServer[]> => {
    const url = new URL(under(registry, "v0.1/servers"));
    url.search = new URLSearchParams({ search: text, version: "latest", limit: String(PER_SEARCH) }).toString();
    const page = Page.safeParse(await ask(service(transport), { method: "GET", url: url.href, headers: {} }, { signal }));
    if (!page.success) throw notUnderstood(service(transport));
    return each(Entry, page.data.servers).flatMap((entry) => listedOf(entry) ?? []);
  };
  // It looks for a piece of the name, and answers from A to Z: so by whom, called so, and anywhere.
  const near = (word: string) => Promise.all([`${word}/`, `/${word}`, word].map(search));
  let found = (await near(words.join("-"))).flat();
  if (!found.length && words.length > 1) found = (await near([...words].sort((a, b) => b.length - a.length)[0]!)).flat();
  const once = [...new Map(found.map((server) => [server.id, server])).values()];
  return once
    .map((server) => ({ server, fits: fit(server, words) }))
    .sort((a, b) => b.fits - a.fits)
    .slice(0, MOST_FOUND)
    .map(({ server }) => server);
}

/** The entry of this name as it is listed now; undefined when there is none that Mitt can use. */
export async function readListed(registry: string, id: string, { signal, transport = httpTransport }: { readonly signal?: AbortSignal; readonly transport?: Transport } = {}): Promise<ListedServer | undefined> {
  const url = under(registry, `v0.1/servers/${encodeURIComponent(id)}/versions/latest`);
  const answer = await ask(service(transport), { method: "GET", url, headers: {} }, { signal }).catch((error: unknown) => {
    if (error instanceof ServiceError && error.status === 404) return undefined;
    throw error;
  });
  const entry = Entry.safeParse(answer);
  return entry.success && entry.data.server.name === id ? listedOf(entry.data) : undefined;
}
