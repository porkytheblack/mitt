import { lookup as dnsLookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { z } from "zod";

/**
 * Mitt's way onto the web. A page the agent reads may tell it to fetch
 * something, so every fetch is treated as if an attacker chose the URL: it
 * reaches only public addresses, connects to exactly the address it checked
 * (so DNS rebinding cannot swap in another), re-checks every redirect, and
 * stops at fixed size and time limits. Mitt's own daemon listens on
 * 127.0.0.1; nothing fetched here can reach it unless the user lists the
 * host by name.
 */

/** What Mitt calls itself on the web, and nothing about who runs it. */
export const USER_AGENT = "Mitt";

// ── Settings ───────────────────────────────────────────────────────────────

function apiKey(provider: string) {
  const error = `${provider} search needs apiKey: your ${provider} API key`;
  return z.string({ error }).min(1, { error });
}

/**
 * Mitt's web settings. Only in the user's `~/.config/mitt/config.json`,
 * never a project's mitt.json: a search key is a credential, and a host a
 * project could add to `allow` would be fetched without asking.
 */
export const webConfigSchema = z.object({
  /** The provider `web_search` asks. Unset: no `web_search`. */
  search: z.discriminatedUnion("provider", [
    z.object({ provider: z.literal("brave"), apiKey: apiKey("Brave") }).strict(),
    z.object({ provider: z.literal("tavily"), apiKey: apiKey("Tavily") }).strict(),
    /** A SearXNG instance, e.g. `http://localhost:8888`, with the json format enabled. */
    z.object({
      provider: z.literal("searxng"),
      url: z.url({ protocol: /^https?$/, error: "searxng search needs url: the http(s) address of your SearXNG instance" }),
    }).strict(),
  ]).optional(),
  /**
   * Hosts `web_fetch` reads without asking: `"docs.python.org"`, or
   * `"*.mozilla.org"` for every subdomain (not mozilla.org itself). A host
   * listed by name may also resolve to a private or loopback address;
   * a `*.` pattern never lets one through.
   */
  allow: z.array(z.string().refine((entry) => parsePattern(entry) !== undefined, {
    error: (issue) => `${JSON.stringify(issue.input)} is not a host: write "docs.python.org" or "*.mozilla.org", without scheme, port or path`,
  })).optional(),
}).strict().optional();
export type WebConfig = z.infer<typeof webConfigSchema>;

// ── Addresses ──────────────────────────────────────────────────────────────

/** Whether a host is reachable only from this machine. */
export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** Where an IP address leads. Only `public` is fetched for a host that is not listed by name. */
export type AddressRange =
  | "public"
  | "loopback"
  | "private"
  | "link-local"
  | "cgnat"
  | "multicast"
  | "broadcast"
  | "unspecified"
  | "reserved";

const DESCRIBED: Record<Exclude<AddressRange, "public">, string> = {
  loopback: "a loopback address (this machine)",
  private: "a private network address",
  "link-local": "a link-local address",
  cgnat: "a carrier-grade NAT address",
  multicast: "a multicast address",
  broadcast: "the broadcast address",
  unspecified: "an unspecified address",
  reserved: "a reserved address",
};

interface Cidr {
  readonly base: bigint;
  readonly prefix: number;
  readonly range: AddressRange;
}

function parseIPv4(text: string): bigint {
  return text.split(".").reduce((value, octet) => (value << 8n) | BigInt(Number(octet)), 0n);
}

/** An IPv6 address as a 128-bit number. Takes the `::` shorthand and a trailing dotted IPv4 part. */
function parseIPv6(text: string): bigint {
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  const hex = dotted ? text.slice(0, dotted.index) + hexPairOf(parseIPv4(dotted[1]!)) : text;
  const [head, tail] = hex.split("::") as [string, string?];
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const front = groups(head);
  const back = groups(tail);
  const all = tail === undefined ? front : [...front, ...Array<string>(8 - front.length - back.length).fill("0"), ...back];
  return all.reduce((value, group) => (value << 16n) | BigInt(parseInt(group, 16)), 0n);
}

const hexPairOf = (v4: bigint) => `${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;

function cidr(notation: string, range: AddressRange): Cidr {
  const [address, prefix] = notation.split("/") as [string, string];
  return { base: isIP(address) === 4 ? parseIPv4(address) : parseIPv6(address), prefix: Number(prefix), range };
}

const within = (value: bigint, width: number, { base, prefix }: Pick<Cidr, "base" | "prefix">) =>
  value >> BigInt(width - prefix) === base >> BigInt(width - prefix);

/** IANA's special-purpose IPv4 blocks; the first match wins. */
const V4_RANGES: readonly Cidr[] = [
  cidr("255.255.255.255/32", "broadcast"),
  cidr("0.0.0.0/8", "unspecified"),
  cidr("10.0.0.0/8", "private"),
  cidr("100.64.0.0/10", "cgnat"),
  cidr("127.0.0.0/8", "loopback"),
  cidr("169.254.0.0/16", "link-local"),
  cidr("172.16.0.0/12", "private"),
  cidr("192.0.0.0/24", "reserved"),
  cidr("192.0.2.0/24", "reserved"),
  cidr("192.88.99.0/24", "reserved"),
  cidr("192.168.0.0/16", "private"),
  cidr("198.18.0.0/15", "reserved"),
  cidr("198.51.100.0/24", "reserved"),
  cidr("203.0.113.0/24", "reserved"),
  cidr("224.0.0.0/4", "multicast"),
  cidr("240.0.0.0/4", "reserved"),
];

/** Special IPv6 blocks; anything else outside global unicast (2000::/3) is reserved too. */
const V6_RANGES: readonly Cidr[] = [
  cidr("::/128", "unspecified"),
  cidr("::1/128", "loopback"),
  cidr("fe80::/10", "link-local"),
  cidr("fc00::/7", "private"),
  cidr("ff00::/8", "multicast"),
  cidr("2001::/32", "reserved"),
  cidr("2001:2::/48", "reserved"),
  cidr("2001:db8::/32", "reserved"),
  cidr("3fff::/20", "reserved"),
];
const GLOBAL_UNICAST = cidr("2000::/3", "public");

/**
 * IPv6 forms that carry an IPv4 address, which is what they lead to:
 * IPv4-mapped (::ffff:127.0.0.1), NAT64 (64:ff9b::/96) and 6to4 (2002::/16).
 * NAT64 to a public address stays public: on an IPv6-only network DNS64
 * gives every IPv4-only site such an address.
 */
const EMBEDDED_V4: ReadonlyArray<{ readonly block: Cidr; readonly shift: bigint }> = [
  { block: cidr("::ffff:0:0/96", "reserved"), shift: 0n },
  { block: cidr("64:ff9b::/96", "reserved"), shift: 0n },
  { block: cidr("2002::/16", "reserved"), shift: 80n },
];

function rangeOfV4(value: bigint): AddressRange {
  return V4_RANGES.find((block) => within(value, 32, block))?.range ?? "public";
}

function rangeOfV6(value: bigint): AddressRange {
  const carrier = EMBEDDED_V4.find(({ block }) => within(value, 128, block));
  if (carrier) return rangeOfV4((value >> carrier.shift) & 0xffffffffn);
  const special = V6_RANGES.find((block) => within(value, 128, block));
  if (special) return special.range;
  return within(value, 128, GLOBAL_UNICAST) ? "public" : "reserved";
}

/** Which range an IP address is in. Throws for anything that is not an IP address, so a mistake fails closed. */
export function classifyAddress(address: string): AddressRange {
  const bare = address.replace(/%.*$/, "");
  const version = isIP(bare);
  if (version === 4) return rangeOfV4(parseIPv4(bare));
  if (version === 6) return rangeOfV6(parseIPv6(bare));
  throw new TypeError(`${address} is not an IP address.`);
}

// ── Hosts ──────────────────────────────────────────────────────────────────

/** A URL's hostname as Mitt compares hosts: IPv6 without brackets, no trailing dot. */
export function bareHost(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
}

/** A host written by a person, put the way URLs carry it (lower case, punycode, dotted IPv4), or undefined if it is not a bare host. */
function canonicalHost(host: string): string | undefined {
  if (/[/?#@\s]/.test(host)) return undefined;
  try {
    const url = new URL(`http://${isIP(host) === 6 ? `[${host}]` : host}/`);
    return url.port === "" ? bareHost(url.hostname) : undefined;
  } catch {
    return undefined;
  }
}

interface HostPattern {
  readonly host: string;
  readonly subdomains: boolean;
}

function parsePattern(entry: string): HostPattern | undefined {
  const subdomains = entry.startsWith("*.");
  const host = canonicalHost(subdomains ? entry.slice(2) : entry);
  if (host === undefined || host === "" || host.includes("*") || (subdomains && isIP(host) !== 0)) return undefined;
  return { host, subdomains };
}

const patterns = (allow: readonly string[]) => allow.map(parsePattern).filter((pattern) => pattern !== undefined);

/** Whether `host` is fetched without asking: listed by name, or under a `*.domain` pattern. */
export function hostAllowed(host: string, allow: readonly string[] = []): boolean {
  const name = canonicalHost(host);
  if (name === undefined) return false;
  return patterns(allow).some((pattern) => (pattern.subdomains ? name.endsWith(`.${pattern.host}`) : name === pattern.host));
}

/**
 * Whether `host` is listed by name, the only way it may resolve to a
 * non-public address. A `*.domain` pattern never counts: services such as
 * nip.io hand out subdomains that resolve to 127.0.0.1.
 */
export function hostListed(host: string, allow: readonly string[] = []): boolean {
  const name = canonicalHost(host);
  return name !== undefined && patterns(allow).some((pattern) => !pattern.subdomains && pattern.host === name);
}

/**
 * Parses a URL Mitt may fetch: http or https, with no user name or
 * password, and when its host is an IP address, one it may connect to.
 * Throws a readable error otherwise. A host name is checked once resolved.
 */
export function parseFetchUrl(text: string, allow: readonly string[] = []): URL {
  if (!URL.canParse(text)) throw new Error(`${JSON.stringify(text)} is not a valid URL.`);
  const url = new URL(text);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http and https URLs are fetched, not ${url.protocol}`);
  }
  if (url.username || url.password) throw new Error("URLs with a user name or password in them are not fetched.");
  const host = bareHost(url.hostname);
  if (isIP(host) !== 0) assertReachable(host, host, allow);
  return url;
}

/** Throws unless `host`, at `address`, may be connected to: a public address, or any address for a host listed by name. */
function assertReachable(host: string, address: string, allow: readonly string[]): void {
  if (hostListed(host, allow)) return;
  const range = classifyAddress(address);
  if (range === "public") return;
  const via = address === host ? host : `${host} resolves to ${address}`;
  throw new Error(`Refused: ${via}, ${DESCRIBED[range]}. Mitt fetches only public addresses, unless the user lists the host by name in web.allow.`);
}

// ── Resolving ──────────────────────────────────────────────────────────────

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** Turns a host name into its addresses. The system's resolver by default; tests pass their own. */
export type Resolver = (host: string) => Promise<readonly ResolvedAddress[]>;

export const systemResolver: Resolver = async (host) =>
  (await dnsLookup(host, { all: true })).map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));

/**
 * The addresses to connect to for `url`, each one checked. A host listed by
 * name may resolve anywhere; any other must resolve only to public
 * addresses, all of them: a name that also points inside is refused outright.
 */
async function checkedAddresses(url: URL, allow: readonly string[], resolve: Resolver): Promise<readonly ResolvedAddress[]> {
  const host = bareHost(url.hostname);
  const literal = isIP(host);
  const addresses: readonly ResolvedAddress[] = literal === 0 ? await resolveName(host, resolve) : [{ address: host, family: literal === 6 ? 6 : 4 }];
  if (addresses.length === 0) throw new Error(`${host} did not resolve to any address.`);
  for (const { address } of addresses) assertReachable(host, address, allow);
  return addresses;
}

async function resolveName(host: string, resolve: Resolver): Promise<readonly ResolvedAddress[]> {
  try {
    return await resolve(host);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(`Could not resolve ${host}${code ? ` (${code})` : ""}.`, { cause: error });
  }
}

/**
 * A `lookup` for the socket that answers with the addresses already checked
 * and never asks DNS again, so what was checked is what is connected to.
 */
function pinnedLookup(addresses: readonly ResolvedAddress[]): LookupFunction {
  return (hostname, options, callback) => {
    const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family;
    const usable = family === 4 || family === 6 ? addresses.filter((entry) => entry.family === family) : addresses;
    const first = usable[0];
    if (!first) {
      callback(Object.assign(new Error(`No IPv${family} address for ${hostname}`), { code: "ENOTFOUND" }), "");
    } else if (options.all) {
      callback(null, usable.map(({ address, family }) => ({ address, family })));
    } else {
      callback(null, first.address, first.family);
    }
  };
}

// ── Fetching ───────────────────────────────────────────────────────────────

export interface FetchLimits {
  /** The most body read, counted after decompression. */
  readonly maxBytes: number;
  /** For the whole fetch, redirects included. */
  readonly timeoutMs: number;
  readonly maxRedirects: number;
}

export const FETCH_LIMITS: FetchLimits = { maxBytes: 2 * 1024 * 1024, timeoutMs: 20_000, maxRedirects: 5 };

export interface SafeFetchOptions {
  /** The user's `web.allow`: hosts listed there by name may resolve to non-public addresses. */
  readonly allow?: readonly string[];
  readonly limits?: Partial<FetchLimits>;
  readonly signal?: AbortSignal;
  /** Asked before each redirect is followed; when it says no, the fetch stops and reports where the redirect led. Default: follow. */
  readonly follow?: (location: URL) => boolean;
  readonly resolve?: Resolver;
}

/** A response, with its body decompressed. */
export interface FetchedPage {
  readonly type: "page";
  /** Where the body came from, after redirects. */
  readonly url: URL;
  readonly status: number;
  readonly statusText: string;
  /** The Content-Type header, or "" without one. */
  readonly contentType: string;
  readonly body: Buffer;
}

/** A redirect `follow` declined. */
export interface DeclinedRedirect {
  readonly type: "redirect";
  readonly url: URL;
  readonly location: URL;
}

type Hop = FetchedPage | { readonly type: "moved"; readonly location: string };

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const REQUEST_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/*;q=0.8,*/*;q=0.5",
  "Accept-Encoding": "gzip, deflate, br",
};

/**
 * GETs `target`, following redirects, within `limits`. Throws a readable
 * error when a URL or address is refused, a limit is hit, or the connection
 * fails; an HTTP error status is a page like any other.
 */
export async function safeFetch(target: URL | string, options: SafeFetchOptions = {}): Promise<FetchedPage | DeclinedRedirect> {
  const limits = { ...FETCH_LIMITS, ...options.limits };
  const timeout = AbortSignal.timeout(limits.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const allow = options.allow ?? [];
  let url = parseFetchUrl(String(target), allow);
  try {
    for (let redirects = 0; ; redirects++) {
      const addresses = await abortable(checkedAddresses(url, allow, options.resolve ?? systemResolver), signal);
      const hop = await request(url, addresses, signal, limits.maxBytes);
      if (hop.type === "page") return hop;
      const location = redirectTarget(url, hop.location, allow);
      if (options.follow && !options.follow(location)) return { type: "redirect", url, location };
      if (redirects === limits.maxRedirects) throw new Error(`Stopped after ${limits.maxRedirects} redirects, at ${url.href}.`);
      url = location;
    }
  } catch (error) {
    if (timeout.aborted) throw new Error(`Timed out after ${limits.timeoutMs / 1000} s fetching ${url.href}.`, { cause: error });
    throw error;
  }
}

function redirectTarget(from: URL, location: string, allow: readonly string[]): URL {
  try {
    return parseFetchUrl(new URL(location, from).href, allow);
  } catch (error) {
    throw new Error(`${from.href} redirects somewhere Mitt does not go. ${(error as Error).message}`, { cause: error });
  }
}

/** Settles with `work`, or rejects as soon as `signal` aborts: a DNS lookup cannot itself be cancelled. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function request(url: URL, addresses: readonly ResolvedAddress[], signal: AbortSignal, maxBytes: number): Promise<Hop> {
  const client = url.protocol === "https:" ? https : http;
  return new Promise<Hop>((resolve, reject) => {
    const req = client.request(
      {
        method: "GET",
        hostname: bareHost(url.hostname),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        headers: REQUEST_HEADERS,
        // A socket of its own, never one pooled by other code, which may have connected without these checks.
        agent: false,
        lookup: pinnedLookup(addresses),
        signal,
      },
      (res) => {
        signal.addEventListener("abort", () => res.destroy(signal.reason), { once: true });
        readResponse(url, res, maxBytes).then(resolve, reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function readResponse(url: URL, res: IncomingMessage, maxBytes: number): Promise<Hop> {
  const status = res.statusCode ?? 0;
  const location = res.headers.location;
  if (REDIRECT_STATUSES.has(status) && location) {
    res.destroy();
    return { type: "moved", location };
  }
  if (Number(res.headers["content-length"]) > maxBytes) {
    res.destroy();
    throw tooLarge(maxBytes);
  }
  const body = await readBody(res, maxBytes);
  return { type: "page", url, status, statusText: res.statusMessage ?? "", contentType: res.headers["content-type"] ?? "", body };
}

/** The decoded body, refused once it passes `maxBytes`: a small compressed body can inflate to gigabytes. */
async function readBody(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const decoder = decoderFor(res.headers["content-encoding"]);
  // Not stream.pipeline: when its last stage throws, it reports an AbortError instead of that error.
  if (decoder) res.once("error", (error) => decoder.destroy(error));
  const source: AsyncIterable<Buffer> = decoder ? res.pipe(decoder) : res;
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of source) {
      size += chunk.length;
      if (size > maxBytes) throw tooLarge(maxBytes);
      chunks.push(chunk);
    }
  } finally {
    res.destroy();
  }
  return Buffer.concat(chunks);
}

function decoderFor(encoding: string | undefined): Transform | undefined {
  switch (encoding?.trim().toLowerCase()) {
    case undefined:
    case "":
    case "identity":
      return undefined;
    case "gzip":
    case "x-gzip":
      return createGunzip();
    case "deflate":
      return createInflate();
    case "br":
      return createBrotliDecompress();
    default:
      throw new Error(`The response is encoded as ${encoding}, which Mitt cannot decode.`);
  }
}

const tooLarge = (maxBytes: number) => new Error(`The response is larger than ${formatBytes(maxBytes)}, the most Mitt reads from the web.`);

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

// ── Reading ────────────────────────────────────────────────────────────────

/** A response as text a model can read. */
export interface ReadablePage {
  readonly kind: "html" | "json" | "text";
  readonly title?: string;
  readonly text: string;
}

const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);
/** Text that does not say so in its type: source files and data formats servers commonly send. */
const TEXT_TYPES = new Set(["application/xml", "application/javascript", "application/yaml", "application/x-yaml", "application/toml"]);

/**
 * The body as readable text: HTML as markdown-like text, JSON pretty-printed,
 * other text as it is. Throws, naming the type, for anything else.
 */
export function toReadable(page: FetchedPage): ReadablePage {
  const [type = "", ...params] = page.contentType.split(";").map((part) => part.trim());
  const mediaType = type.toLowerCase();
  const charset = params.map((param) => /^charset\s*=\s*"?([^";]+)"?$/i.exec(param)?.[1]).find(Boolean);
  if (HTML_TYPES.has(mediaType)) {
    return { kind: "html", ...htmlToText(decodeText(page.body, charset ?? metaCharset(page.body)), page.url) };
  }
  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    return { kind: "json", text: prettyJson(decodeText(page.body, charset)) };
  }
  if (mediaType.startsWith("text/") || mediaType.endsWith("+xml") || TEXT_TYPES.has(mediaType) || (!mediaType && !looksBinary(page.body))) {
    return { kind: "text", text: decodeText(page.body, charset) };
  }
  throw new Error(mediaType
    ? `${page.url.href} is ${mediaType}, not a web page or text. Mitt reads HTML, JSON and text.`
    : `${page.url.href} has no content type and looks binary. Mitt reads HTML, JSON and text.`);
}

function decodeText(bytes: Buffer, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** The charset a page declares in a `<meta>` tag, which must come in its first 1024 bytes. */
function metaCharset(bytes: Buffer): string | undefined {
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0, 1024).toString("latin1"))?.[1];
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

const looksBinary = (bytes: Buffer) => bytes.subarray(0, 8_000).includes(0);

// ── HTML to text ───────────────────────────────────────────────────────────

type HtmlNode = HtmlElement | string;

interface HtmlElement {
  readonly tag: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly children: HtmlNode[];
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Elements whose content is not markup: a `<` inside a script is not a tag. */
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"]);

/** Start tags that end an open element without its end tag (`<li>` after `<li>`), unless an element in `within` comes first. */
const IMPLIED_ENDS: Readonly<Record<string, { readonly closes: readonly string[]; readonly within: readonly string[] }>> = {
  li: { closes: ["li"], within: ["ul", "ol", "menu"] },
  dt: { closes: ["dt", "dd"], within: ["dl"] },
  dd: { closes: ["dt", "dd"], within: ["dl"] },
  tr: { closes: ["tr", "td", "th"], within: ["table", "thead", "tbody", "tfoot"] },
  td: { closes: ["td", "th"], within: ["tr", "table"] },
  th: { closes: ["td", "th"], within: ["tr", "table"] },
  thead: { closes: ["thead", "tbody", "tfoot", "tr", "td", "th"], within: ["table"] },
  tbody: { closes: ["thead", "tbody", "tfoot", "tr", "td", "th"], within: ["table"] },
  tfoot: { closes: ["thead", "tbody", "tfoot", "tr", "td", "th"], within: ["table"] },
};

const ATTRIBUTE = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
/**
 * How deep elements nest before further ones are kept flat, as browsers do:
 * deeper than real pages go, and shallow enough for the renderer's recursion.
 */
const MAX_DEPTH = 256;

/**
 * A forgiving parse into a tree, enough to find a page's content: browsers'
 * full error recovery is not needed for that. It scans forward only, so a
 * hostile page cannot make it backtrack for minutes.
 */
function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = { tag: "#document", attrs: new Map(), children: [] };
  const stack: HtmlElement[] = [root];
  let at = 0;
  while (at < html.length) {
    const lt = html.indexOf("<", at);
    const textEnd = lt === -1 ? html.length : lt;
    if (textEnd > at) top(stack).children.push(decodeEntities(html.slice(at, textEnd)));
    if (lt === -1) break;
    at = readMarkup(html, lt, stack);
  }
  return root;
}

const top = (stack: readonly HtmlElement[]) => stack[stack.length - 1]!;

/** Index just past the next `marker` from `from`, or the end of the page. */
function after(html: string, marker: string, from: number): number {
  const index = html.indexOf(marker, from);
  return index === -1 ? html.length : index + marker.length;
}

/** Reads the markup at `lt` (a tag, comment or declaration) into the tree, returning where the text after it starts. */
function readMarkup(html: string, lt: number, stack: HtmlElement[]): number {
  if (html.startsWith("<!--", lt)) return after(html, "-->", lt + 4);
  const next = html[lt + 1];
  if (next === "!" || next === "?") return after(html, ">", lt + 2);
  if (next === "/") {
    const name = tagNameAt(html, lt + 2);
    if (name) closeElement(stack, name.toLowerCase());
    return after(html, ">", lt + 2);
  }
  const name = tagNameAt(html, lt + 1);
  if (!name) {
    top(stack).children.push("<");
    return lt + 1;
  }
  const attrsStart = lt + 1 + name.length;
  const end = startTagEnd(html, attrsStart);
  // A tag cut off by the end of the page is dropped, as browsers drop it.
  if (end === -1) return html.length;
  return openElement(html, stack, name.toLowerCase(), html.slice(attrsStart, end), end + 1);
}

function tagNameAt(html: string, at: number): string | undefined {
  const name = /[a-zA-Z][\w:-]*/y;
  name.lastIndex = at;
  return name.exec(html)?.[0];
}

/** Where a start tag ends: its `>`, outside a quoted value. Quotes count only after `=`, as in browsers. -1 if it never ends. */
function startTagEnd(html: string, from: number): number {
  let quote = "";
  let valueNext = false;
  for (let i = from; i < html.length; i++) {
    const char = html[i]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === ">") {
      return i;
    } else if (valueNext && (char === '"' || char === "'")) {
      quote = char;
      valueNext = false;
    } else if (char === "=") {
      valueNext = true;
    } else if (!/\s/.test(char)) {
      valueNext = false;
    }
  }
  return -1;
}

function openElement(html: string, stack: HtmlElement[], tag: string, rawAttrs: string, contentStart: number): number {
  closeImplied(stack, tag);
  const element: HtmlElement = { tag, attrs: parseAttributes(rawAttrs), children: [] };
  top(stack).children.push(element);
  if (RAW_TEXT_TAGS.has(tag)) return readRawText(html, element, contentStart);
  if (!VOID_TAGS.has(tag) && !rawAttrs.trimEnd().endsWith("/") && stack.length < MAX_DEPTH) stack.push(element);
  return contentStart;
}

/** A script's content, or a style's or the like, which runs to its end tag whatever it holds. */
function readRawText(html: string, element: HtmlElement, from: number): number {
  const endTag = new RegExp(`</${element.tag}`, "gi");
  endTag.lastIndex = from;
  const close = endTag.exec(html);
  const content = html.slice(from, close ? close.index : html.length);
  element.children.push(element.tag === "title" || element.tag === "textarea" ? decodeEntities(content) : content);
  return close ? after(html, ">", close.index) : html.length;
}

/** An end tag closes the nearest open element of its name, and whatever is still open inside it; a stray one is ignored. */
function closeElement(stack: HtmlElement[], tag: string): void {
  const at = stack.map((element) => element.tag).lastIndexOf(tag);
  if (at > 0) stack.length = at;
}

function closeImplied(stack: HtmlElement[], tag: string): void {
  const rule = IMPLIED_ENDS[tag];
  if (!rule) return;
  for (let i = stack.length - 1; i > 0; i--) {
    const open = stack[i]!.tag;
    if (rule.within.includes(open)) return;
    if (rule.closes.includes(open)) {
      stack.length = i;
      return;
    }
  }
}

function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const [, name = "", double, single, unquoted] of source.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!attrs.has(key)) attrs.set(key, decodeEntities(double ?? single ?? unquoted ?? ""));
  }
  return attrs;
}

/** The named entities pages commonly use; others are left as written. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009",
  shy: "", zwnj: "", zwj: "", lrm: "", rlm: "", hellip: "…", mdash: "—", ndash: "–", minus: "−",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›",
  bull: "•", middot: "·", prime: "′", Prime: "″", dagger: "†", Dagger: "‡", sect: "§", para: "¶", deg: "°", permil: "‰",
  copy: "©", reg: "®", trade: "™", cent: "¢", pound: "£", euro: "€", yen: "¥", micro: "µ", iexcl: "¡", iquest: "¿",
  times: "×", divide: "÷", plusmn: "±", le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞", check: "✓",
  frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³",
  larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔", lArr: "⇐", rArr: "⇒", hArr: "⇔",
};

/** Named entities need their semicolon (`&b=2` in a URL is not one); numeric ones may go without. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+);?|#[xX]([0-9a-fA-F]+);?|([a-zA-Z][a-zA-Z0-9]*);)/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name] ?? whole;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? "", 16);
    const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return valid ? String.fromCodePoint(code) : "\ufffd";
  });
}

/** Never read: code, styling, pictures, controls and site navigation. */
const DROPPED_TAGS = new Set([
  "head", "script", "style", "noscript", "template", "svg", "math", "canvas", "iframe", "object", "embed",
  "nav", "button", "select", "dialog",
]);
/**
 * Also dropped when the page has no `<main>` or single `<article>` to read:
 * the site's banner and footer. Inside the main content they are kept, as an
 * article's header holds its title.
 */
const SITE_CHROME_TAGS = new Set([...DROPPED_TAGS, "header", "footer"]);

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "caption", "center", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
  "li", "main", "menu", "ol", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);

interface RenderContext {
  readonly base: URL;
  readonly dropped: ReadonlySet<string>;
}

/**
 * A page's title and main content as plain markdown-like text: headings,
 * paragraphs, lists, tables, links as [text](url) and fenced code. Scripts,
 * styles, pictures, navigation and hidden elements are left out, and hidden
 * text is also where pages plant instructions meant for agents.
 */
export function htmlToText(html: string, base: URL): { title?: string; text: string } {
  const document = parseHtml(html);
  const titleElement = find(document, (element) => element.tag === "title");
  const title = titleElement ? collapse(textOf(titleElement)).trim() : "";
  const articles = findAll(document, (element) => element.tag === "article");
  const main = find(document, (element) => element.tag === "main" || element.attrs.get("role") === "main")
    ?? (articles.length === 1 ? articles[0] : undefined);
  const root = main ?? find(document, (element) => element.tag === "body") ?? document;
  const text = renderBlocks(root.children, { base, dropped: main ? DROPPED_TAGS : SITE_CHROME_TAGS }).join("\n\n");
  return { ...(title ? { title } : {}), text };
}

/** Depth first, never into the parts of a page that are not text (an SVG has `<title>`s of its own). */
function find(node: HtmlElement, test: (element: HtmlElement) => boolean): HtmlElement | undefined {
  for (const child of node.children) {
    if (typeof child === "string" || child.tag === "svg" || child.tag === "math" || child.tag === "template") continue;
    if (test(child)) return child;
    const found = find(child, test);
    if (found) return found;
  }
  return undefined;
}

function findAll(node: HtmlElement, test: (element: HtmlElement) => boolean): HtmlElement[] {
  return node.children.flatMap((child) => (typeof child === "string" ? [] : [...(test(child) ? [child] : []), ...findAll(child, test)]));
}

function isHidden(element: HtmlElement): boolean {
  return element.attrs.has("hidden")
    || element.attrs.get("aria-hidden") === "true"
    || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.attrs.get("style") ?? "");
}

const skipped = (element: HtmlElement, context: RenderContext) => context.dropped.has(element.tag) || isHidden(element);
const collapse = (text: string) => text.replace(/\s+/g, " ");
const isElement = (node: HtmlNode): node is HtmlElement => typeof node !== "string";

/** Text as it was written, whitespace and all, for `<pre>` and `<title>`; without controls or hidden parts such as line numbers. */
function textOf(node: HtmlNode): string {
  if (typeof node === "string") return node;
  if (node.tag === "br") return "\n";
  if (DROPPED_TAGS.has(node.tag) || isHidden(node)) return "";
  return node.children.map(textOf).join("");
}

/** Children as blocks of text: runs of inline content become paragraphs, block elements their own blocks. */
function renderBlocks(nodes: readonly HtmlNode[], context: RenderContext): string[] {
  const blocks: string[] = [];
  let line = "";
  const flush = () => {
    const paragraph = line.split("\n").map((part) => part.replace(/ +/g, " ").trim()).join("\n").trim();
    if (paragraph) blocks.push(paragraph);
    line = "";
  };
  for (const node of nodes) {
    if (!isElement(node)) line += collapse(node);
    else if (skipped(node, context)) continue;
    else if (BLOCK_TAGS.has(node.tag)) {
      flush();
      blocks.push(...renderBlock(node, context));
    } else line += renderInline(node, context);
  }
  flush();
  return blocks;
}

function renderBlock(element: HtmlElement, context: RenderContext): string[] {
  const heading = /^h([1-6])$/.exec(element.tag);
  if (heading) {
    const text = inlineText(element, context);
    return text ? [`${"#".repeat(Number(heading[1]))} ${text}`] : [];
  }
  switch (element.tag) {
    case "ul":
    case "ol":
    case "menu":
      return nonEmpty(renderList(element, context));
    case "pre":
      return nonEmpty(renderPre(element));
    case "table":
      return nonEmpty(renderTable(element, context));
    case "blockquote":
      return nonEmpty(renderBlocks(element.children, context).join("\n\n").split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n"));
    case "hr":
      return ["---"];
    case "li":
      return nonEmpty(bullet("- ", renderBlocks(element.children, context).join("\n")));
    default:
      return renderBlocks(element.children, context);
  }
}

const nonEmpty = (block: string) => (block.trim() ? [block] : []);

/** `marker` before the first line, the rest indented to match so nested blocks stay inside the item. */
function bullet(marker: string, body: string): string {
  if (!body) return "";
  return marker + body.split("\n").join(`\n${" ".repeat(marker.length)}`);
}

function renderList(list: HtmlElement, context: RenderContext): string {
  let number = Number(list.attrs.get("start") ?? 1) || 1;
  return list.children
    .filter(isElement)
    .filter((item) => !skipped(item, context))
    .map((item) => bullet(list.tag === "ol" ? `${number++}. ` : "- ", renderBlocks(item.children, context).join("\n")))
    .filter(Boolean)
    .join("\n");
}

function renderPre(pre: HtmlElement): string {
  const code = textOf(pre).replace(/^\r?\n/, "").trimEnd();
  if (!code) return "";
  const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map(([run]) => run.length + 1)));
  const codeChild = pre.children.find(isElement);
  return `${fence}${languageOf(pre) ?? (codeChild ? languageOf(codeChild) : undefined) ?? ""}\n${code}\n${fence}`;
}

function languageOf(element: HtmlElement): string | undefined {
  return /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(element.attrs.get("class") ?? "")?.[1];
}

function renderTable(table: HtmlElement, context: RenderContext): string {
  const rows = tableRows(table).filter((row) => !skipped(row, context));
  const lines = rows
    .map((row) => row.children.filter(isElement).filter((cell) => cell.tag === "td" || cell.tag === "th"))
    .filter((cells) => cells.length > 0)
    .map((cells) => ({
      header: cells.every((cell) => cell.tag === "th"),
      line: `| ${cells.map((cell) => renderBlocks(cell.children, context).join(" ").replace(/\n/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`,
      width: cells.length,
    }));
  const first = lines[0];
  if (!first) return "";
  const rendered = lines.map(({ line }) => line);
  if (first.header && lines.length > 1) rendered.splice(1, 0, `|${" --- |".repeat(first.width)}`);
  const caption = table.children.filter(isElement).find((child) => child.tag === "caption");
  return [...(caption ? [inlineText(caption, context)] : []), ...rendered].join("\n");
}

/** A table's rows, through its row groups but not into tables nested in its cells. */
function tableRows(table: HtmlElement): HtmlElement[] {
  return table.children.filter(isElement).flatMap((child) => {
    if (child.tag === "tr") return [child];
    if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") return child.children.filter(isElement).filter((row) => row.tag === "tr");
    return [];
  });
}

/** An element's content on one line. */
function inlineText(element: HtmlElement, context: RenderContext): string {
  return collapse(inlineChildren(element, context)).trim();
}

function inlineChildren(element: HtmlElement, context: RenderContext): string {
  return element.children.map((child) => (isElement(child) ? renderInline(child, context) : collapse(child))).join("");
}

function renderInline(element: HtmlElement, context: RenderContext): string {
  if (skipped(element, context)) return "";
  switch (element.tag) {
    case "br":
      return "\n";
    case "img":
      return "";
    case "a":
      return renderLink(element, context);
    case "code":
    case "kbd":
    case "samp":
    case "tt": {
      const code = collapse(textOf(element)).trim();
      if (!code) return "";
      const ticks = code.includes("`") ? "``" : "`";
      return `${ticks}${code}${ticks}`;
    }
    default: {
      const content = inlineChildren(element, context);
      // A block inside inline content (a card wrapped in a link) still keeps its words apart.
      return BLOCK_TAGS.has(element.tag) ? ` ${content} ` : content;
    }
  }
}

function renderLink(link: HtmlElement, context: RenderContext): string {
  const text = collapse(inlineChildren(link, context)).trim();
  if (!text) return "";
  const target = linkTarget(link.attrs.get("href"), context.base);
  return target && target !== text ? `[${text}](${target})` : text;
}

/** An absolute link to keep, or undefined for links that lead nowhere useful as text: script, in-page anchors. */
function linkTarget(href: string | undefined, base: URL): string | undefined {
  if (!href || href.startsWith("#") || !URL.canParse(href, base)) return undefined;
  const url = new URL(href, base);
  return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? url.href : undefined;
}

/** Text from an HTML fragment, such as a search snippet with `<strong>` in it. */
export function plainText(fragment: string): string {
  // [^<>]: an unclosed `<` stops at the next one instead of scanning to the end each time.
  return collapse(decodeEntities(fragment.replace(/<[^<>]*>/g, ""))).trim();
}
