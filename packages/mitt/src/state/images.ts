import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { statePath } from "./paths.js";

/**
 * Copies of the images a session's agent looked at with `view_image`, so a
 * client can show each one as the agent saw it. The file it read may change
 * or go (a screenshot is retaken under the same name, /tmp is cleared), so
 * the copy is kept, named by its content: a picture seen twice is kept once.
 *
 *   <data>/images/<conversation id>/<sha256, 32 hex>.<png|jpg|gif|webp>
 */

const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" } as const;
export type KeptImageType = keyof typeof EXTENSIONS;

const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type])) as Record<string, KeptImageType>;
/** A kept image's name: what a client may ask for. Nothing else is read. */
const NAME = /^[0-9a-f]{32}\.(png|jpg|gif|webp)$/;
/** A conversation id as Foundry makes them: letters, digits, `_` and `-`. */
const CONVERSATION = /^[A-Za-z0-9_-]{1,128}$/;

/** Where a conversation's images are. */
export function imagesDir(conversationId: string): string {
  if (!CONVERSATION.test(conversationId)) throw new Error(`Not a conversation id: ${conversationId}`);
  return statePath("images", conversationId);
}

/** Keeps a copy of an image the agent looked at; returns the name a client asks for it by. */
export async function keepImage(conversationId: string, bytes: Uint8Array, mediaType: KeptImageType): Promise<string> {
  const name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${EXTENSIONS[mediaType]}`;
  const dir = imagesDir(conversationId);
  await mkdir(dir, { recursive: true });
  // Written whole, then moved into place: a reader never sees half an image.
  const temporary = join(dir, `.${name}.${process.pid}.tmp`);
  await writeFile(temporary, bytes);
  await rename(temporary, join(dir, name));
  return name;
}

/** A kept image, or undefined when the name isn't one or there's no such copy. */
export async function readKeptImage(conversationId: string, name: string): Promise<{ mediaType: KeptImageType; bytes: Buffer } | undefined> {
  if (!NAME.test(name) || !CONVERSATION.test(conversationId)) return undefined;
  try {
    const bytes = await readFile(join(imagesDir(conversationId), name));
    return { mediaType: TYPES[name.slice(name.lastIndexOf(".") + 1)]!, bytes };
  } catch {
    return undefined;
  }
}
