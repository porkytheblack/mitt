import { open } from "node:fs/promises";
import { extname } from "node:path";

/*
 * What a file is: by the first bytes when they say so, else by its name, else
 * as text when it reads as text.
 */

const BY_ENDING: Readonly<Record<string, string>> = {
  // 3D
  glb: "model/gltf-binary", gltf: "model/gltf+json", stl: "model/stl", obj: "model/obj", mtl: "model/mtl", ply: "model/ply", "3mf": "model/3mf",
  usdz: "model/vnd.usdz+zip", usda: "model/vnd.usda", step: "model/step", stp: "model/step", dae: "model/vnd.collada+xml", blend: "application/x-blender",
  // Pictures
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", heic: "image/heic",
  svg: "image/svg+xml", bmp: "image/bmp", ico: "image/vnd.microsoft.icon", tif: "image/tiff", tiff: "image/tiff",
  // Film and sound
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/matroska", avi: "video/vnd.avi",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", ogv: "video/ogg", opus: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac", mid: "audio/midi", midi: "audio/midi",
  // Documents
  pdf: "application/pdf", rtf: "application/rtf", epub: "application/epub+zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet", odp: "application/vnd.oasis.opendocument.presentation",
  // Text a client shows in a way of its own
  html: "text/html", htm: "text/html", md: "text/markdown", markdown: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  css: "text/css", js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript", json: "application/json", xml: "text/xml", ics: "text/calendar", py: "text/x-python",
  // Several files in one, fonts and data
  zip: "application/zip", gz: "application/gzip", tgz: "application/gzip", tar: "application/x-tar", "7z": "application/x-7z-compressed", rar: "application/vnd.rar",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm",
  sqlite: "application/vnd.sqlite3", parquet: "application/vnd.apache.parquet",
};

/** Whether an ending says what a file is: `.glb` does, the `.2` of `lamp v1.2` doesn't. */
export const isKnownEnding = (ending: string): boolean => Object.hasOwn(BY_ENDING, ending.slice(1).toLowerCase());

/** What files of a kind begin with. */
const BY_START: ReadonlyArray<readonly [start: string, mediaType: string]> = [
  ["glTF", "model/gltf-binary"],
  ["%PDF-", "application/pdf"],
  ["fLaC", "audio/flac"],
  ["ID3", "audio/mpeg"],
  ["\x1f\x8b", "application/gzip"],
  ["\0asm", "application/wasm"],
  ["wOFF", "font/woff"],
  ["wOF2", "font/woff2"],
  ["BLENDER", "application/x-blender"],
  ["7z\xbc\xaf\x27\x1c", "application/x-7z-compressed"],
  ["SQLite format 3\0", "application/vnd.sqlite3"],
];

/** Zip archives under another name: what the name says is what they are. */
const ZIPPED = /\+zip$|openxmlformats|opendocument|^model\/3mf$/;

/** How much of a file is looked at: enough for a photo's size, which comes after what the camera wrote. */
const HEAD_BYTES = 256 * 1024;

export async function readHead(path: string, bytes = HEAD_BYTES): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The media type of a file with this name that begins like this. */
export function mediaTypeOf(name: string, head: Uint8Array): string {
  const named = BY_ENDING[extname(name).slice(1).toLowerCase()];
  return byStart(head, named) ?? named ?? (readsAsText(head) ? "text/plain" : "application/octet-stream");
}

function byStart(head: Uint8Array, named = ""): string | undefined {
  const image = sniffImage(head);
  if (image) return image.mediaType;
  const found = BY_START.find(([start]) => has(head, 0, start));
  if (found) return found[1];
  if (has(head, 0, "PK\x03\x04")) return ZIPPED.test(named) ? named : "application/zip";
  if (has(head, 0, "RIFF")) return has(head, 8, "WAVE") ? "audio/wav" : has(head, 8, "AVI ") ? "video/vnd.avi" : undefined;
  if (has(head, 0, "OggS")) return named.startsWith("video/") ? named : "audio/ogg";
  if (has(head, 0, "\x1a\x45\xdf\xa3")) return named.startsWith("video/") ? named : "video/webm";
  if (has(head, 4, "ftyp")) return byBrand(Buffer.from(head.subarray(8, 12)).toString("latin1"));
  return undefined;
}

/** Files of one format, told apart by the name in their first box. */
function byBrand(brand: string): string {
  if (/^avi[fs]/.test(brand)) return "image/avif";
  if (/^(hei|hev|mif)/.test(brand)) return "image/heic";
  if (brand.startsWith("M4A")) return "audio/mp4";
  return brand === "qt  " ? "video/quicktime" : "video/mp4";
}

function has(bytes: Uint8Array, at: number, text: string): boolean {
  if (bytes.length < at + text.length) return false;
  for (let index = 0; index < text.length; index++) if (bytes[at + index] !== text.charCodeAt(index)) return false;
  return true;
}

function readsAsText(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    // As a stream, since the part read may end in the middle of a letter.
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export interface ImageInfo {
  readonly mediaType: ImageType;
  readonly width?: number;
  readonly height?: number;
}

/** What picture these bytes are, by their signature rather than a file's name, with its size when they hold it. */
export function sniffImage(bytes: Uint8Array): ImageInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (has(bytes, 0, "\x89PNG\r\n\x1a\n") && bytes.length >= 24) {
    return { mediaType: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (has(bytes, 0, "GIF87a") || has(bytes, 0, "GIF89a")) {
    return { mediaType: "image/gif", ...(bytes.length >= 10 ? { width: view.getUint16(6, true), height: view.getUint16(8, true) } : {}) };
  }
  if (has(bytes, 0, "RIFF") && has(bytes, 8, "WEBP")) return { mediaType: "image/webp", ...webpSize(bytes, view) };
  if (has(bytes, 0, "\xff\xd8\xff")) return { mediaType: "image/jpeg", ...jpegSize(bytes, view) };
  return undefined;
}

type Size = { readonly width?: number; readonly height?: number };

/** A JPEG's size, from its first start-of-frame marker. */
function jpegSize(bytes: Uint8Array, view: DataView): Size {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return {};
    const marker = bytes[offset + 1]!;
    const length = view.getUint16(offset + 2);
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    offset += 2 + length;
  }
  return {};
}

/** A WebP's size, from its first chunk: extended, lossless or lossy. */
function webpSize(bytes: Uint8Array, view: DataView): Size {
  if (bytes.length < 30) return {};
  if (has(bytes, 12, "VP8X")) return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(26, true) >>> 8) + 1 };
  if (has(bytes, 12, "VP8L")) {
    const packed = view.getUint32(21, true);
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
  }
  if (has(bytes, 12, "VP8 ")) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  return {};
}
