import { createWriteStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Drafts, type Draft } from "../../drafts.js";
import { InvalidRequestError } from "../../errors.js";
import { InTurn } from "../../in-turn.js";
import { mediaTypeOf, readHead } from "../../media.js";
import { fileName, nthName, sameName } from "../../names.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";

/** A file someone gave a thread to work with. */
export interface Upload {
  /** What it is called in the thread's folder. */
  readonly name: string;
  /** Where it is on the daemon's machine. */
  readonly path: string;
  readonly bytes: number;
  readonly mediaType: string;
}

export interface UploadsOptions {
  /** The largest file. Default 1 GB. */
  readonly maxBytes?: number;
}

const GIGABYTE = 1024 ** 3;

/** The folder a thread's uploads are in, given the folder the daemon keeps its plugins' files in. A run reads there without asking the daemon. */
export const uploadsFolder = (pluginsHome: string, threadId: string): string => join(pluginsHome, "uploads", threadIdOf(threadId));

/**
 * Files people give a thread: a photo, a spreadsheet, a model. Each is kept
 * whole in the thread's own folder, outside the project, so nothing lands
 * among somebody's work that they didn't put there.
 *
 * - `put?threadId&name` takes a file as the request's body and answers with
 *   the `Upload`. A name that is taken gets a number: nothing is replaced.
 * - `list({ threadId })` answers `{ uploads }`, newest first.
 */
export function uploadsPlugin({ maxBytes = GIGABYTE }: UploadsOptions = {}): DaemonPlugin {
  const placing = new InTurn();
  let store: { readonly home: string; readonly drafts: Drafts } | undefined;
  const started = () => {
    if (!store) throw new Error("The uploads plugin hasn't started.");
    return store;
  };

  return {
    name: "uploads",
    async start({ home }) {
      store = { home, drafts: await Drafts.open(join(home, ".drafts")) };
    },
    keeps: async ({ threadId }) => (threadId ? [{ path: join(started().home, threadIdOf(threadId)) }] : []),
    methods: {
      async list(params): Promise<{ readonly uploads: ReadonlyArray<Upload> }> {
        return { uploads: await uploadsIn(join(started().home, threadIdOf(paramsOf("uploads.list", params).threadId))) };
      },
    },
    uploads: {
      async put({ threadId, name = "" }, body, { signal }): Promise<Upload> {
        const { home, drafts } = started();
        const folder = join(home, threadIdOf(threadId));
        const draft = await drafts.make((path) => pipeline(body, upTo(maxBytes), createWriteStream(path, { mode: 0o600 }), { signal }));
        return uploadAt(folder, await placing.run(folder, () => place(draft, folder, fileName(name))));
      },
    },
  };
}

/** Moves a file that is whole into the folder, under the first form of its name nothing there has. Answers with that name. */
async function place(draft: Draft, folder: string, wanted: string): Promise<string> {
  const taken = await readdir(folder).catch(() => []);
  let name = wanted;
  for (let n = 2; taken.some((other) => sameName(other, name)); n++) name = nthName(wanted, n);
  try {
    await draft.place(join(folder, name));
  } catch (error) {
    await draft.discard();
    throw error;
  }
  return name;
}

/** Passes a file through until it is larger than it may be. */
function upTo(maxBytes: number): Transform {
  let bytes = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      bytes += chunk.length;
      if (bytes > maxBytes) next(new InvalidRequestError(`The file is too large: at most ${Math.floor(maxBytes / 1024 / 1024)} MB.`));
      else next(null, chunk);
    },
  });
}

async function uploadsIn(folder: string): Promise<Upload[]> {
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const uploads = await Promise.all(names.map(async (name) => ({ upload: await uploadAt(folder, name), at: (await stat(join(folder, name))).birthtimeMs })));
  return uploads.sort((a, b) => b.at - a.at).map(({ upload }) => upload);
}

async function uploadAt(folder: string, name: string): Promise<Upload> {
  const path = join(folder, name);
  const [{ size }, head] = await Promise.all([stat(path), readHead(path)]);
  return { name, path, bytes: size, mediaType: mediaTypeOf(name, head) };
}
