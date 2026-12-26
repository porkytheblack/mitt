import { open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { NotFoundError } from "./errors.js";
import type { ServedFile } from "./plugin.js";

/**
 * A client may show these files from the origin of its own page, and what is
 * in one may be anything an agent wrote or found. So a browser takes each for
 * what it is said to be, and runs nothing in it: no script, no form, no
 * request to anywhere else.
 */
const HARMLESS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'",
};

/** Every answer about a file carries these, an error too. */
export function markHarmless(response: ServerResponse): void {
  for (const [name, value] of Object.entries(HARMLESS)) response.setHeader(name, value);
}

const A_YEAR = 365 * 24 * 60 * 60;

/** Streams a file, or the part of it the request's `Range` asks for (a video being sought in, the start of a long log). */
export async function serveFile(request: IncomingMessage, response: ServerResponse, file: ServedFile, { download = false } = {}): Promise<void> {
  const handle = await open(file.path, "r").catch((error: NodeJS.ErrnoException) => {
    throw error.code === "ENOENT" ? new NotFoundError(`${file.name} is no longer there.`) : error;
  });
  try {
    const found = await handle.stat();
    if (!found.isFile()) throw new NotFoundError(`${file.name} isn't a file.`);
    const { size } = found;
    response.setHeader("accept-ranges", "bytes");
    response.setHeader("cache-control", file.lasting ? `private, max-age=${A_YEAR}, immutable` : "no-store");
    // `If-Range` asks for a part only if the file is still what it was. Nothing here says what it was, so it gets the whole.
    const part = request.headers["if-range"] ? undefined : partOf(request.headers.range, size);
    if (part === "beyond") {
      response.setHeader("cache-control", "no-store");
      response.writeHead(416, { "content-range": `bytes */${size}` });
      return void response.end();
    }
    const { start, end } = part ?? { start: 0, end: size - 1 };
    response.writeHead(part ? 206 : 200, {
      "content-type": contentType(file.mediaType),
      "content-length": end - start + 1,
      "content-disposition": disposition(download ? "attachment" : "inline", file.name),
      ...(part ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    });
    if (request.method === "HEAD" || size === 0) return void response.end();
    // A client that goes away, or a disk that fails, ends the connection: what was sent is not the whole file.
    await pipeline(handle.createReadStream({ start, end, autoClose: false }), response).catch(() => undefined);
  } finally {
    await handle.close();
  }
}

export interface FilePart {
  /** The first and the last byte, counted from 0. */
  readonly start: number;
  readonly end: number;
}

/**
 * The part a `Range` header asks for. Undefined for the whole file: without
 * the header, or with one that asks for several parts or can't be read, which
 * a server may answer in full.
 */
export function partOf(header: string | undefined, size: number): FilePart | "beyond" | undefined {
  const [, from, to] = /^\s*bytes=(\d*)-(\d*)\s*$/i.exec(header ?? "") ?? [];
  if (from) {
    const start = Number(from);
    if (to && Number(to) < start) return undefined;
    return start >= size ? "beyond" : { start, end: to ? Math.min(Number(to), size - 1) : size - 1 };
  }
  if (!to) return undefined;
  // `bytes=-500`: the last 500.
  const length = Math.min(Number(to), size);
  return length === 0 ? "beyond" : { start: size - length, end: size - 1 };
}

const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/;

function contentType(mediaType: string): string {
  if (!MEDIA_TYPE.test(mediaType)) return "application/octet-stream";
  return mediaType.startsWith("text/") ? `${mediaType}; charset=utf-8` : mediaType;
}

/** `inline` or `attachment` with the file's name, in the two forms browsers read: plain letters, then all of it encoded (RFC 6266). */
export function disposition(kind: "inline" | "attachment", name: string): string {
  // Through UTF-8, so half of a surrogate pair can't make the encoding throw.
  const last = Buffer.from(name.slice(name.lastIndexOf("/") + 1), "utf8").toString("utf8") || "file";
  const plain = last.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const whole = encodeURIComponent(last).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${plain}"; filename*=UTF-8''${whole}`;
}
