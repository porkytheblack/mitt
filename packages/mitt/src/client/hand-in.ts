import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import type { Readable } from "node:stream";
import type { ContentPart } from "glove-core";
import type { DaemonClient } from "mitt-daemon/client";
import type { Upload } from "mitt-daemon/plugins/uploads";
import { expandHome } from "../project/paths.js";
import { ATTACHMENT_TAG } from "../protocol.js";

/** A file for a session: where it is on this computer, and what to call it if not by its own name; or its name and what is in it. */
export type FileToHandIn = string | { readonly name: string; readonly path: string } | { readonly name: string; readonly data: Uint8Array | string };

/** One that can be sent. */
export interface ReadyFile {
  readonly name: string;
  readonly open: () => Readable | Uint8Array | string;
}

/** Looks at files before anything is made for them, so a mistake in one leaves no empty session behind. */
export function readyFiles(files: ReadonlyArray<FileToHandIn> = []): Promise<ReadyFile[]> {
  return Promise.all(files.map(async (file) => {
    if (typeof file !== "string" && "data" in file) return { name: file.name, open: () => file.data };
    const path = expandHome(typeof file === "string" ? file : file.path);
    await assertFile(path);
    return { name: typeof file === "string" ? basename(path) : file.name, open: () => createReadStream(path) };
  }));
}

async function assertFile(path: string): Promise<void> {
  const handle = await open(path, "r").catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === "ENOENT" ? `There is no file at ${path}.` : `${path} can't be read (${error.code}).`);
  });
  const isFile = await handle.stat().then((found) => found.isFile()).finally(() => handle.close());
  if (!isFile) throw new Error(`${path} isn't a file. A folder can be handed in as a zip of it.`);
}

/** Sends files to a session, whose agent finds them in a folder of the session's own. */
export async function handIn(daemon: DaemonClient, sessionId: string, files: ReadonlyArray<ReadyFile>, signal?: AbortSignal): Promise<Upload[]> {
  const uploads: Upload[] = [];
  for (const { name, open } of files) uploads.push(await daemon.upload<Upload>("uploads.put", { threadId: sessionId, name }, open(), signal));
  return uploads;
}

const escaped = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** A message with the files that go with it: after the words, where each of them is. */
export function withFiles(message: string, uploads: ReadonlyArray<Upload>): string | ContentPart[] {
  if (uploads.length === 0) return message;
  const attached = uploads.map(({ name, path, mediaType, bytes }) => `<${ATTACHMENT_TAG} name="${escaped(name)}" path="${escaped(path)}" type="${escaped(mediaType)}" bytes="${bytes}" />`);
  return [message, ...attached].map((text) => ({ type: "text" as const, text }));
}
