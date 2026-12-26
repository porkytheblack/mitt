import { mkdir, open, realpath, rm, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { nthName, relativeName, type DaemonClient } from "mitt-daemon/client";
import type { Output } from "mitt-daemon/plugins/outputs";
import { inside, realOfNearest } from "../project/paths.js";
import { fromHome } from "./roots.js";

/** Which version of a result, and when to give up. */
export interface OutputOptions {
  /** Default: the one the result was told as, the latest then. */
  readonly version?: number;
  readonly signal?: AbortSignal;
}

/** A result's bytes, as they come. */
export function openOutput(daemon: DaemonClient, sessionId: string, output: Output, { version = output.version, signal }: OutputOptions = {}): Promise<Response> {
  return daemon.file("outputs.file", { threadId: sessionId, id: output.id, version }, { signal });
}

/**
 * Saves a result in a folder on this computer and answers with where. Its
 * name comes from whoever made it, so it chooses no place but one in there,
 * and nothing that is there already is replaced: it becomes `lamp (2).glb`.
 */
export async function saveOutput(daemon: DaemonClient, sessionId: string, output: Output, folder: string, options: OutputOptions = {}): Promise<string> {
  const name = nameFor(output);
  const { body } = await openOutput(daemon, sessionId, output, options);
  if (!body) throw new Error(`${output.name} came without anything in it.`);
  const source = Readable.fromWeb(body as ReadableStream);
  try {
    const { path, file } = await claim(await folderFor(name, folder), name.split("/").at(-1)!);
    const bytes = output.versions?.find((one) => one.version === options.version)?.bytes ?? output.bytes;
    await pipeline(source, (chunks) => inFull(chunks, bytes), file.createWriteStream()).catch(async (error: unknown) => {
      await rm(path, { force: true });
      throw error;
    });
    return path;
  } finally {
    // One that couldn't be put anywhere would go on being sent.
    source.destroy();
  }
}

/** Passes on as many bytes as a result has. What answers may be anything: it may stop short, or never stop. */
async function* inFull(chunks: AsyncIterable<Uint8Array>, bytes: number): AsyncGenerator<Uint8Array> {
  let came = 0;
  for await (const chunk of chunks) {
    came += chunk.length;
    if (came > bytes) break;
    yield chunk;
  }
  if (came !== bytes) throw new Error(`It didn't come as it was announced: ${came > bytes ? "more" : "fewer"} than ${bytes} bytes.`);
}

/** The file a result is saved as. A dot at the start would hide it, or make it settings some program reads. */
function nameFor({ name, kind }: Output): string {
  const file = kind === "json" && !/\.json$/i.test(name) ? `${name}.json` : name;
  return relativeName(file).split("/").map((part) => part.replace(/^\.+/, "") || "_").join("/");
}

/** Makes the folder within `folder` a result goes into. A link on the way may lead out of it: then it isn't made. */
async function folderFor(name: string, folder: string): Promise<string> {
  const given = fromHome(folder);
  await mkdir(given, { recursive: true });
  const root = await realpath(given);
  const target = dirname(join(root, name));
  if (!inside(realOfNearest(target), root)) throw new Error(`${name} isn't saved: a link in ${folder} leads elsewhere.`);
  await mkdir(target, { recursive: true });
  return target;
}

/** How many of one name a folder may hold. */
const MOST_OF_A_NAME = 1_000;

/** Makes a new file under the first form of its name nothing there has. */
async function claim(folder: string, name: string): Promise<{ readonly path: string; readonly file: FileHandle }> {
  for (let n = 1; n <= MOST_OF_A_NAME; n++) {
    const path = join(folder, nthName(name, n));
    try {
      return { path, file: await open(path, "wx") };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(`${folder} has too many files called ${name}.`);
}
