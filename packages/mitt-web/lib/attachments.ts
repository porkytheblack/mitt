// Files the person pastes, drops or picks, turned into what the model can read.
// Images go as images. Text and code go as text, named. A PDF goes as its text,
// or as pictures of its first pages when it has no text (a scan). Anything
// else, or too long for a message, is handed in whole: the daemon keeps it
// where Mitt can open it, and the message says where.

import { bytesText } from "./bytes";
import { modelStill } from "./model/files";
import { isModel } from "./model/read";
import { drawPage, openPdf } from "./pdf";
import type { ContentPart } from "./types";

export interface Attachment {
  readonly id: string;
  readonly name: string;
  readonly kind: "image" | "text" | "pdf" | "file";
  /** The file's own size. */
  readonly bytes: number;
  /** What the model gets; nothing for a file handed in whole. */
  readonly parts: ReadonlyArray<ContentPart>;
  readonly original: File;
  /** It is handed in whole: the model gets where it is. */
  readonly whole?: true;
  /** A small picture for the composer and the thread. */
  readonly preview?: string;
  /** What was left out or changed, for the person to see. */
  readonly note?: string;
}

/** A file Mitt can't take, with what to do instead. */
export class AttachmentError extends Error {}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** Long side of an image the model sees, and the most one image may weigh. */
const IMAGE_SIDE = 2000;
const IMAGE_BYTES = 700 * 1024;
const PREVIEW_SIDE = 160;
/** About 25k tokens of text per file. */
const TEXT_CHARS = 100_000;
const PDF_PAGES = 60;
/** Pages of a scan shown as pictures. */
const SCAN_PAGES = 4;
/** The largest file read here, and the largest the daemon takes whole. */
const FILE_BYTES = 30 * 1024 * 1024;
const WHOLE_BYTES = 1024 * 1024 * 1024;
/** The largest model drawn for its chip, and how large. */
const STILL_BYTES = 60 * 1024 * 1024;
const STILL_SIDE = 480;

const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "rst", "log", "csv", "tsv", "json", "jsonc", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
  "xml", "html", "htm", "svg", "css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte",
  "py", "rb", "go", "rs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "php", "pl", "lua", "r", "scala",
  "sh", "bash", "zsh", "fish", "ps1", "sql", "graphql", "gql", "proto", "dockerfile", "makefile", "gradle", "tf", "hcl", "diff", "patch",
]);

const extension = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : name.toLowerCase());
const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The text block a file's contents travel in; the thread reads it back as a chip. */
export const attachmentBlock = (name: string, body: string, about?: string) =>
  `<attachment name="${escapeAttribute(name)}"${about ? ` about="${escapeAttribute(about)}"` : ""}>\n${body}\n</attachment>`;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

async function blobPart(blob: Blob): Promise<ContentPart> {
  return { type: "image", source: { type: "base64", media_type: blob.type, data: base64(new Uint8Array(await blob.arrayBuffer())) } };
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The browser couldn't encode the image."))), type, quality));

function draw(source: CanvasImageSource, width: number, height: number, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The image as the model gets it: under the side and weight limits, as PNG while that fits, else JPEG. */
async function fitImage(source: CanvasImageSource, width: number, height: number): Promise<{ blob: Blob; resized: boolean }> {
  for (let side = IMAGE_SIDE; side >= 500; side = Math.round(side * 0.75)) {
    const canvas = draw(source, width, height, side);
    const png = await canvasBlob(canvas, "image/png");
    if (png.size <= IMAGE_BYTES) return { blob: png, resized: Math.max(width, height) > side };
    const jpeg = await canvasBlob(canvas, "image/jpeg", 0.88);
    if (jpeg.size <= IMAGE_BYTES) return { blob: jpeg, resized: true };
  }
  throw new AttachmentError("This image is too detailed to send, even made smaller. Crop it and try again.");
}

async function preview(source: CanvasImageSource, width: number, height: number): Promise<string> {
  return draw(source, width, height, PREVIEW_SIDE).toDataURL("image/jpeg", 0.8);
}

async function readImage(file: File, id: string): Promise<Attachment> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new AttachmentError(`${file.name} isn't an image this browser can open.`);
  });
  try {
    const small = IMAGE_TYPES.has(file.type) && file.size <= IMAGE_BYTES && Math.max(bitmap.width, bitmap.height) <= IMAGE_SIDE;
    const fitted = small ? { blob: file as Blob, resized: false } : await fitImage(bitmap, bitmap.width, bitmap.height);
    return {
      id,
      original: file,
      name: file.name || "pasted image",
      kind: "image",
      bytes: file.size,
      parts: [{ type: "text", text: attachmentBlock(file.name || "pasted image", `An image, ${bitmap.width}×${bitmap.height}, follows.`) }, await blobPart(fitted.blob)],
      preview: await preview(bitmap, bitmap.width, bitmap.height),
      ...(fitted.resized ? { note: "made smaller to send" } : {}),
    };
  } finally {
    bitmap.close();
  }
}

/** Binary, by the bytes a text file never has. */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  for (const byte of head) if (byte === 0) return true;
  return false;
}

/** What goes whole instead, where the daemon can take it. */
class TooMuch extends AttachmentError {}

async function readText(file: File, id: string, bytes: Uint8Array): Promise<Attachment> {
  const text = new TextDecoder().decode(bytes);
  if (text.length > TEXT_CHARS) {
    throw new TooMuch(`${file.name} is too long to paste (${bytesText(file.size)}). Put it in the project and ask Mitt to read it.`);
  }
  return { id, original: file, name: file.name, kind: "text", bytes: file.size, parts: [{ type: "text", text: attachmentBlock(file.name, text) }] };
}

async function readPdf(file: File, id: string, bytes: Uint8Array): Promise<Attachment> {
  const { pages: pdf, close } = await openPdf(bytes).catch(() => {
    throw new AttachmentError(`${file.name} couldn't be opened as a PDF. It may be damaged or need a password.`);
  });
  try {
    const pages = Math.min(pdf.numPages, PDF_PAGES);
    const texts: string[] = [];
    for (let number = 1; number <= pages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const lines = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
      texts.push(`--- page ${number} ---\n${lines.trim()}`);
    }
    const first = await drawPage(await pdf.getPage(1), { longest: PREVIEW_SIDE * 4 });
    const thumbnail = await preview(first, first.width, first.height);

    const words = texts.join(" ").replace(/--- page \d+ ---/g, "").trim().length;
    const more = pdf.numPages > pages ? ` The first ${pages} of ${pdf.numPages} pages.` : "";
    if (words >= 40 * pages || words >= 2000) {
      const body = texts.join("\n\n");
      if (body.length > TEXT_CHARS) {
        throw new TooMuch(`${file.name} has too much text to paste (${pdf.numPages} pages). Put it in the project and ask Mitt to read it.`);
      }
      return {
        id, original: file, name: file.name, kind: "pdf", bytes: file.size, preview: thumbnail,
        parts: [{ type: "text", text: attachmentBlock(file.name, body, `The text of a PDF, ${pdf.numPages} page${pdf.numPages === 1 ? "" : "s"}.${more}`) }],
        ...(more ? { note: `first ${pages} pages` } : {}),
      };
    }
    // No text to speak of: a scan. Its first pages as pictures.
    const shown = Math.min(pdf.numPages, SCAN_PAGES);
    const parts: ContentPart[] = [{ type: "text", text: attachmentBlock(file.name, `A scanned PDF, ${pdf.numPages} page${pdf.numPages === 1 ? "" : "s"}. Pictures of ${shown === pdf.numPages ? "its pages" : `its first ${shown}`} follow.`) }];
    for (let number = 1; number <= shown; number++) {
      const canvas = await drawPage(await pdf.getPage(number), { longest: IMAGE_SIDE, most: 2 });
      parts.push(await blobPart((await fitImage(canvas, canvas.width, canvas.height)).blob));
    }
    return {
      id, original: file, name: file.name, kind: "pdf", bytes: file.size, preview: thumbnail, parts,
      note: shown < pdf.numPages ? `scan: first ${shown} pages as pictures` : "scan: pages as pictures",
    };
  } finally {
    await close();
  }
}

/** A file as the model will see it. */
async function readFile(file: File, id: string): Promise<Attachment> {
  if (file.size > FILE_BYTES) throw new TooMuch(`${file.name} is ${bytesText(file.size)}. Mitt takes files up to ${bytesText(FILE_BYTES)}.`);
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") return readImage(file, id);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.type === "application/pdf" || extension(file.name) === "pdf") return readPdf(file, id, bytes);
  // A model may be text, but not to read.
  if (!isModel(file.name) && (file.type.startsWith("text/") || TEXT_EXTENSIONS.has(extension(file.name)) || !looksBinary(bytes))) return readText(file, id, bytes);
  throw new TooMuch(`Mitt can't read ${extension(file.name).toUpperCase()} files yet. Put ${file.name} in the project and ask Mitt to work with it.`);
}

async function handedInWhole(file: File, id: string): Promise<Attachment> {
  if (file.size > WHOLE_BYTES) throw new AttachmentError(`${file.name} is ${bytesText(file.size)}. Mitt takes files up to 1 GB.`);
  const still = isModel(file.name) && file.size <= STILL_BYTES ? await modelStill(file, STILL_SIDE).catch(() => undefined) : undefined;
  return { id, name: file.name, kind: "file", bytes: file.size, parts: [], original: file, whole: true, ...(still ? { preview: still } : {}) };
}

/** One file ready to go with a message, or an AttachmentError saying why not. `whole`: the daemon can keep files for Mitt to open. */
export async function readAttachment(file: File, whole: boolean): Promise<Attachment> {
  const id = crypto.randomUUID();
  try {
    return await readFile(file, id);
  } catch (error) {
    if (whole && error instanceof TooMuch) return handedInWhole(file, id);
    throw error;
  }
}

/** Where the daemon put a file handed in whole. */
export interface Upload {
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
  readonly mediaType: string;
}

const uploadedPart = ({ name, path, bytes, mediaType }: Upload): ContentPart => ({
  type: "text",
  text: `<attachment name="${escapeAttribute(name)}" path="${escapeAttribute(path)}" type="${escapeAttribute(mediaType)}" bytes="${bytes}" />`,
});

/** How much of a message its files take, in what the daemon is sent with it. */
export const attachmentsWeight = (attachments: ReadonlyArray<Attachment>): number => JSON.stringify(attachments.map((attachment) => attachment.parts)).length;

/** What the model reads of a file that is kept as well: where, in the block that names it. */
const keptAt = ({ path }: Upload, parts: ReadonlyArray<ContentPart>): ContentPart[] =>
  parts.map((part, index) => (index === 0 && part.text ? { ...part, text: part.text.replace("<attachment ", () => `<attachment path="${escapeAttribute(path)}" `) } : part));

/**
 * The message a send carries: its text, then each attachment, with `upload`
 * handing in the ones that go whole; with `keep`, the others too, so that
 * whoever reads them can pass the file itself on.
 */
export async function messageParts(text: string, attachments: ReadonlyArray<Attachment>, upload: (file: File) => Promise<Upload>, keep = false): Promise<string | ContentPart[]> {
  if (attachments.length === 0) return text;
  const parts: ContentPart[] = text ? [{ type: "text", text }] : [];
  for (const { original, whole, parts: own } of attachments) {
    if (whole) parts.push(uploadedPart(await upload(original)));
    else parts.push(...(keep ? keptAt(await upload(original), own) : own));
  }
  return parts;
}

export interface ShownAttachment {
  readonly name: string;
  readonly about?: string;
  /** It isn't a file: another session handed over where it is. */
  readonly elsewhere?: true;
}

/** A message with what goes beside its words: a text for each result of another session. */
export function withBeside(content: string | ContentPart[], beside: ReadonlyArray<string>): string | ContentPart[] {
  if (beside.length === 0) return content;
  const parts: ContentPart[] = typeof content === "string" ? (content ? [{ type: "text", text: content }] : []) : content;
  return [...parts, ...beside.map((text): ContentPart => ({ type: "text", text }))];
}

/** A sent file's line under its name, for one handed in whole. */
const wholeAbout = (bytes: number) => `Handed in whole, ${bytesText(bytes)}`;
export const shownAttachment = ({ name, whole, bytes }: Attachment): ShownAttachment => ({ name, ...(whole ? { about: wholeAbout(bytes) } : {}) });

const BLOCK = /<(attachment|handed-over)((?: \w+="[^"]*")+)(?: \/>|>\n[\s\S]*?\n<\/\1>)/g;
const unescape = (value: string) => value.replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** A stored message's text without its attachment blocks, and the attachments it carried. */
export function splitAttachments(text: string): { text: string; attachments: ShownAttachment[] } {
  if (!/<(?:attachment|handed-over) /.test(text)) return { text: text === "[multimodal message]" ? "" : text, attachments: [] };
  const attachments: ShownAttachment[] = [];
  const rest = text.replace(BLOCK, (block, tag: string, written: string) => {
    const has = Object.fromEntries([...written.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, value]) => [key, unescape(value!)]));
    if (tag === "handed-over" && has.result !== undefined) {
      attachments.push({ name: has.result, about: `From another session${has.title ? `: ${has.title}` : ""}`, elsewhere: true });
      return "";
    }
    if (has.name === undefined) return block;
    const about = has.about ?? (has.bytes ? wholeAbout(Number(has.bytes)) : undefined);
    attachments.push({ name: has.name, ...(about ? { about } : {}) });
    return "";
  });
  return { text: rest.trim(), attachments };
}
