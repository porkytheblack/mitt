import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { sniffImage, type ImageInfo } from "mitt-daemon/client";
import type { Output } from "mitt-daemon/plugins/outputs";
import type { OutputOptions } from "../client/save.js";
import type { Session } from "../client/session.js";
import type { Folders } from "./folders.js";
import { quoted } from "../quoted.js";
import { resultLine } from "../results/words.js";

type Shown = CallToolResult["content"];

/** The most characters of a text that is shown. */
const MOST_TEXT = 50_000;
/** The most bytes of a picture: 5 MB once they are written as text, which is what a model takes. */
const MOST_BYTES = 3_750_000;
/** The longest side of a picture a model takes. */
const LONGEST_SIDE = 8_000;
/** What is worth a look at whether it can be shown. */
const LEGIBLE = /^(text\/|image\/|application\/(.+\+)?(json|xml)$)/;

/** A result, as a driver gets it: shown to it, or saved where it says, or where there is room when it can't be shown. */
export async function giveOutput(session: Session, output: Output, folders: Folders, folder: string | undefined, options: OutputOptions): Promise<string | Shown> {
  const what = `${quoted(output.name)}, version ${options.version ?? output.version}`;
  if (folder !== undefined) return `${what}, is saved at ${await session.save(output, folders.folder(folder), options)}`;
  const shown = LEGIBLE.test(output.mediaType) ? await look(session, output, options) : undefined;
  if (typeof shown === "string") return `${what}. All that follows is what is in it:\n\n${shown}`;
  if (shown) return [{ type: "text", text: `${what}:` }, { type: "image", data: shown.data, mimeType: shown.mediaType }];
  return `${what}, can't be shown here, so it is saved at ${await session.save(output, await folders.temporary(), options)}\nWith "folder" it is saved where you say.`;
}

/** A result for one of Mitt's own agents: it reads a text, and passes anything on to the person in a message. */
export async function readOutput(session: Session, output: Output, options: OutputOptions): Promise<string> {
  const shown = LEGIBLE.test(output.mediaType) ? await look(session, output, options) : undefined;
  return typeof shown === "string"
    ? `${quoted(output.name)}, version ${options.version ?? output.version}. All that follows is what is in it:\n\n${shown}`
    : `${resultLine(output)}. It isn't a text you can read. Your user sees it when you send it to them: name it in files of send_message.`;
}

/** What is in a result, if it is a text or a picture that can be shown. */
async function look(session: Session, output: Output, options: OutputOptions): Promise<string | { readonly data: string; readonly mediaType: string } | undefined> {
  const bytes = await upTo(MOST_BYTES, await session.open(output, options));
  if (!bytes) return undefined;
  // Told by its bytes: a model refuses all it was sent along with a picture that isn't what it is said to be.
  const image = sniffImage(bytes);
  if (image) return fits(image) ? { data: bytes.toString("base64"), mediaType: image.mediaType } : undefined;
  const text = textIn(bytes);
  return text !== undefined && text.length <= MOST_TEXT ? text : undefined;
}

/** One that doesn't say its size is broken. */
const fits = ({ width = 0, height = 0 }: ImageInfo): boolean => Math.min(width, height) > 0 && Math.max(width, height) <= LONGEST_SIDE;

/** What comes, or nothing when it is more than `most` bytes. */
async function upTo(most: number, { body }: Response): Promise<Buffer | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (body) {
    for await (const chunk of Readable.fromWeb(body as ReadableStream) as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      // Leaving the loop hangs up.
      if (size > most) return undefined;
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks);
}

function textIn(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
