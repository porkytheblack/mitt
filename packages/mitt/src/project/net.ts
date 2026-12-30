import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { assertReachable, bareHost, checkedAddresses, NotPublicError, pinnedLookup, type ResolvedAddress, type Resolver } from "mitt-daemon/hosts";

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

// ── Fetching ───────────────────────────────────────────────────────────────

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
  try {
    if (isIP(host) !== 0) assertReachable(host, host, allow);
  } catch (error) {
    throw refusal(error);
  }
  return url;
}

/** What went wrong, and for a host that isn't public also what the user can do about it. */
const refusal = (error: unknown): unknown =>
  error instanceof NotPublicError ? new Error(`Refused: ${error.message}. Mitt fetches only public addresses, unless the user lists the host by name in web.allow.`, { cause: error }) : error;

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
      const addresses = await abortable(checkedAddresses(bareHost(url.hostname), allow, options.resolve), signal);
      const hop = await request(url, addresses, signal, limits.maxBytes);
      if (hop.type === "page") return hop;
      const location = redirectTarget(url, hop.location, allow);
      if (options.follow && !options.follow(location)) return { type: "redirect", url, location };
      if (redirects === limits.maxRedirects) throw new Error(`Stopped after ${limits.maxRedirects} redirects, at ${url.href}.`);
      url = location;
    }
  } catch (error) {
    if (timeout.aborted) throw new Error(`Timed out after ${limits.timeoutMs / 1000} s fetching ${url.href}.`, { cause: error });
    throw refusal(error);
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
  /** The address of the picture a page says it is best shown by. */
  readonly picture?: string;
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

/** Never read: code, styling, drawings in the markup, controls and site navigation. */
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
  /** How many more pictures are said: a gallery would leave no room for the words. */
  pictures: number;
}

const MOST_PICTURES = 60;
/** As short as an address is that somebody can write down. */
const PICTURE_ADDRESS_CHARS = 600;
/** Smaller than this it is an icon, or there to count visits. */
const SMALLEST_PICTURE = 60;

/**
 * A page's title and main content as plain markdown-like text: headings,
 * paragraphs, lists, tables, links as [text](url), pictures as
 * ![what it shows](url) and fenced code. Scripts, styles, icons, navigation
 * and hidden elements are left out, and hidden text is also where pages plant
 * instructions meant for agents.
 */
export function htmlToText(html: string, base: URL): { title?: string; picture?: string; text: string } {
  const document = parseHtml(html);
  const titleElement = find(document, (element) => element.tag === "title");
  const title = titleElement ? collapse(textOf(titleElement)).trim() : "";
  const articles = findAll(document, (element) => element.tag === "article");
  const main = find(document, (element) => element.tag === "main" || element.attrs.get("role") === "main")
    ?? (articles.length === 1 ? articles[0] : undefined);
  const root = main ?? find(document, (element) => element.tag === "body") ?? document;
  const text = renderBlocks(root.children, { base, dropped: main ? DROPPED_TAGS : SITE_CHROME_TAGS, pictures: MOST_PICTURES }).join("\n\n");
  const shownBy = find(document, (element) => element.tag === "meta" && /^(og|twitter):image$/i.test(element.attrs.get("property") ?? element.attrs.get("name") ?? ""));
  const picture = pictureAddress(shownBy?.attrs.get("content"), base);
  return { ...(title ? { title } : {}), ...(picture ? { picture } : {}), text };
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
      return renderPicture(element, context);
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
  // A picture that is a link leads to more of itself, mostly.
  if (!text || /^!\[[^\]]*\]\([^)]*\)$/.test(text)) return text;
  const target = linkTarget(link.attrs.get("href"), context.base);
  return target && target !== text ? `[${text}](${target})` : text;
}

/** A picture by what it shows and where it is; nothing for icons, and for drawings and data in the markup itself. */
function renderPicture({ attrs }: HtmlElement, context: RenderContext): string {
  if (context.pictures <= 0 || ["width", "height"].some((side) => Number.parseFloat(attrs.get(side) ?? "") < SMALLEST_PICTURE)) return "";
  // Pages that load pictures late say elsewhere where they are, and something empty in src.
  const last = attrs.get("srcset")?.split(/,\s+/).at(-1)?.trim().split(/\s+/)[0];
  const address = ["data-src", "data-original", "data-lazy-src", "src"].map((name) => pictureAddress(attrs.get(name), context.base)).find(Boolean) ?? pictureAddress(last, context.base);
  if (!address) return "";
  context.pictures--;
  return ` ![${collapse(attrs.get("alt") ?? "").replace(/[[\]]/g, "").trim().slice(0, 200)}](${address}) `;
}

/** Where a picture is, when it is one a person can be shown. */
function pictureAddress(src: string | undefined, base: URL): string | undefined {
  if (!src?.trim() || !URL.canParse(src, base)) return undefined;
  const url = new URL(src, base);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || /\.svgz?$|(^|[/_-])(pixel|spacer|sprite|blank)[^/]*$/i.test(url.pathname)) return undefined;
  const address = url.href.replaceAll("(", "%28").replaceAll(")", "%29");
  return address.length <= PICTURE_ADDRESS_CHARS ? address : undefined;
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
