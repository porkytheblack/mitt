// What stands between the browser and the daemon. The page's requests to
// /api/mitt/* (/api/p/<profile>/mitt/* in another profile) go through here with the daemon's token added, so the
// browser never sees the token, and nobody but the page gets through.

import { readFile } from "node:fs/promises";
import { STATUS_CODES, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { pipeline } from "node:stream";
import { urlToHttpOptions } from "node:url";

/** Sent with every page: no other site may show it in a frame, where a click could be led onto "Allow", or learn its address from a link. */
export const PAGE_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
};

/** Headers between the browser and this server, which the daemon doesn't get. */
const OWN_HEADERS = ["host", "cookie", "origin", "referer", "connection", "x-mitt"];

/** What of the daemon's answer the browser gets. */
const ANSWER_HEADERS = ["content-type", "content-length", "content-range", "content-disposition", "accept-ranges", "cache-control"];

/**
 * The daemon may be another computer's, one that runs what nobody has looked
 * at, and its answers come from this page's address. So none is ever a page of
 * ours: opened by itself it runs nothing, whatever it says it is, and it sets
 * no cookie, which every server on this computer would get.
 */
function inert(sent) {
  const headers = { "x-content-type-options": "nosniff", "content-security-policy": [sent["content-security-policy"], "sandbox"].filter(Boolean) };
  return withAnswer(headers, sent);
}

function withAnswer(headers, sent) {
  for (const name of ANSWER_HEADERS) if (sent[name] !== undefined) headers[name] = sent[name];
  return headers;
}

/**
 * What a request to `/api/…` is for: the daemon of a profile, and what to ask
 * it. The first profile's is at `/api/mitt/…`, another's at
 * `/api/p/<id>/mitt/…`. Undefined when it is for no daemon.
 */
export function forDaemon(url) {
  const [, profile = FIRST_PROFILE, path] = /^\/api\/(?:p\/([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)\/)?mitt(?=\/|$)(.*)$/s.exec(url) ?? [];
  return path === undefined ? undefined : { profile, path: path || "/" };
}

/**
 * `…/mitt/voice/<id>`, a call the person has with their agent: the one address
 * whose connection stays open both ways. What the daemon is asked for it, and
 * undefined for any other.
 */
export function lineFor(url) {
  const asked = forDaemon(url);
  return asked && /^\/voice\/[\w-]{1,128}$/.test(asked.path) ? { profile: asked.profile, path: `/daemon/app/line${asked.path}` } : undefined;
}

/** Why a request may not have such a connection. Browsers always say which page asks for one, so here nothing else will do. */
export const lineRefusal = (request, port) => refusal(request, port) ?? (request.headers.origin ? undefined : "Only Mitt's page may do this.");

/** The profile there is from the start. The others' things are in `profiles/<id>/` beside its own. */
export const FIRST_PROFILE = "default";

/**
 * A web page a session handed over is the exception: it runs, at an address
 * of its own, `v2-<result>.<session>.localhost`, or in a profile that isn't
 * the first `….<session>.p-<id>.localhost`, which browsers look for on
 * this computer. To the browser that is another site than Mitt's, so what the
 * page does there reaches nothing here.
 */
const RESULT_PAGE = /^v([1-9]\d{0,8})-([a-z0-9]{1,48})\.([a-z0-9-]{1,63})(?:\.p-([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?))?\.localhost$/;
const pageAt = ({ headers }, port) => RESULT_PAGE.exec((headers.host ?? "").slice(0, -`:${port}`.length)) ?? [];

/** The profile whose session made the page at that address. */
export const pageProfile = (request, port) => pageAt(request, port)[4] ?? FIRST_PROFILE;

/** Whether a request is for one of those addresses, whichever it names. */
export const isForPage = ({ headers }, port) => (headers.host ?? "").endsWith(`.localhost:${port}`);

/** What the daemon is asked for when a browser asks for this of a result's page; undefined when it is no address of one. */
export function pageFile(request, port) {
  const { url = "/" } = request;
  const [, version, id, threadId] = pageAt(request, port);
  if (!threadId) return undefined;
  try {
    const path = decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(/^\/+/, "");
    return `/daemon/files/outputs.page?${new URLSearchParams({ threadId, id, version, path })}`;
  } catch {
    return undefined;
  }
}

/**
 * How such a page is answered. It may load what it needs from the web, as
 * any page may, but nothing from the servers of this computer, and only
 * Mitt's own page shows it in a frame.
 */
export const running = (port) => (sent) =>
  withAnswer(
    {
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": `default-src 'self' https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'self' https:; frame-ancestors http://127.0.0.1:${port} http://localhost:${port}`,
    },
    sent,
  );

/**
 * Where a daemon listens and the token it wants, from its home. Read fresh
 * each time: daemon.json goes away when the daemon stops and comes back, maybe
 * on another port, when it starts again. Undefined while none runs.
 */
export async function daemonIn(home) {
  try {
    const [published, token] = await Promise.all([
      readFile(join(home, "daemon.json"), "utf8").then(JSON.parse),
      readFile(join(home, "token"), "utf8").then((text) => text.trim()),
    ]);
    return typeof published?.url === "string" && token ? { url: new URL(published.url), token } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Why a request may not use the API, or undefined when it may: only this
 * computer's browser may, from this server's own page.
 *
 * The Host check stops DNS rebinding. A request from another site is told by
 * its Origin, and where there is none (a picture, a link, a frame) by what the
 * browser says of where it comes from. Anything that changes state needs a
 * header another site can't add without asking first, which fails here.
 */
export function refusal({ method, headers }, port) {
  const own = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!own.includes(headers.host ?? "")) return "Unknown host.";
  const { origin, "sec-fetch-site": from = "none" } = headers;
  const elsewhere = (origin && !own.includes(origin.replace(/^https?:\/\//, ""))) || (from !== "same-origin" && from !== "none");
  if (elsewhere) return "Cross-site requests are refused.";
  if (method !== "GET" && method !== "HEAD" && headers["x-mitt"] !== "1") return "Missing x-mitt header.";
  return undefined;
}

/** Whom a request for the daemon goes to, with its token added and what is this server's alone left out. */
function forwarded(req, { url, token }, path, more = {}) {
  const headers = { ...req.headers, authorization: `Bearer ${token}` };
  for (const name of OWN_HEADERS) delete headers[name];
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return send({ ...urlToHttpOptions(url), path: url.pathname.replace(/\/+$/, "") + path, method: req.method, headers: { ...headers, ...more } });
}

/**
 * Passes a request on to the daemon and its answer back, both as they come.
 * Rejects when the daemon can't be reached, with nothing answered yet.
 *
 * `path` goes to the daemon's own address as it is. It is never read as an
 * address itself: "//elsewhere/x" would name another host, which would get the
 * token and answer from this page's address.
 *
 * `marked` gives the headers the browser gets, from those the daemon sent.
 */
export const passOn = (req, res, daemon, path, marked = inert) =>
  new Promise((resolve, reject) => {
    const upstream = forwarded(req, daemon, path);
    upstream.on("response", (answer) => {
      res.writeHead(answer.statusCode ?? 502, marked(answer.headers));
      // Broken off on one side, it ends on the other: the page sees that a stream stopped, and asks again.
      pipeline(answer, res, () => resolve());
    });
    // Once an answer has begun, how that ends says the rest.
    upstream.on("error", (error) => {
      if (!res.headersSent) reject(error);
    });
    // The page went away before there was an answer: nobody waits for one any more.
    res.on("close", () => {
      resolve();
      upstream.destroy();
    });
    req.pipe(upstream);
    // Answered before all of a file was there: the browser still sends the rest, which goes nowhere.
    upstream.on("close", () => req.resume());
  });

/**
 * The same for a connection that stays open both ways. Once the daemon has
 * taken it, bytes go to and fro as they come, until either side goes. Rejects
 * when the daemon can't be reached or doesn't take it, with nothing answered.
 */
export const joinOn = (req, socket, head, daemon, path) =>
  new Promise((resolve, reject) => {
    const upstream = forwarded(req, daemon, path, { connection: "Upgrade", upgrade: req.headers.upgrade ?? "" });
    upstream.on("error", reject);
    upstream.on("response", (answer) => {
      answer.resume();
      reject(new Error(`The daemon answered ${answer.statusCode}.`));
    });
    upstream.on("upgrade", (answer, there, first) => {
      const lines = Object.entries(answer.headers).filter(([name]) => name === "upgrade" || name.startsWith("sec-websocket-"));
      socket.write(["HTTP/1.1 101 Switching Protocols", "connection: Upgrade", ...lines.map(([name, value]) => `${name}: ${value}`), "", ""].join("\r\n"));
      if (first.length) socket.write(first);
      if (head.length) there.write(head);
      // Sound comes in small pieces, each wanted at once.
      for (const end of [socket, there]) end.setNoDelay?.(true);
      pipeline(socket, there, socket, () => resolve());
    });
    socket.on("close", () => {
      resolve();
      upstream.destroy();
    });
    upstream.end();
  });

/** Turns down such a request, in words, before it is one. */
export function turnDown(socket, status, error) {
  const body = JSON.stringify({ error });
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\ncontent-type: application/json; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`);
}
