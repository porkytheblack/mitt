import { open, readFile, stat, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { sizeOf } from "mitt-daemon/client";
import type { Eyes } from "../../src/models/media/sight.js";
import { readUserConfig, type MittConfig } from "../../src/project/config.js";
import type { Folders } from "../../src/mcp/folders.js";
import { SEND_MESSAGE_TOOL } from "../../src/protocol.js";
import { keepImage } from "../../src/state/images.js";
import { freeName, type Studio } from "../../src/tools/abilities.js";

interface Setup {
  readonly config: MittConfig;
  readonly conversationId: string;
  readonly folders: Folders;
  /** Its own folder for this conversation. */
  readonly scratch: string;
  readonly eyes?: Eyes | undefined;
}

/** Where this agent's tools get files and leave what they make: those the person handed it, and its own folder. */
export const partnerStudio = ({ config, conversationId, folders, scratch, eyes }: Setup): Studio => ({
  config,
  current: readUserConfig,
  eyes,
  keep: (bytes, type) => keepImage(conversationId, bytes, type).catch(() => undefined),
  onward: `Give it to your user by naming its path in files of ${SEND_MESSAGE_TOOL}, without a session.`,
  async read(path, atMost) {
    const file = folders.file(path);
    if (typeof file === "string" || !("path" in file)) throw new Error(`${path} can't be read.`);
    const info = await stat(file.path).catch(() => undefined);
    if (!info?.isFile()) throw new Error(`There is no file at ${path}.`);
    if (info.size > atMost) throw new Error(`${path} is ${sizeOf(info.size)}, and at most ${sizeOf(atMost)} can go.`);
    return { name: file.name, bytes: await readFile(file.path) };
  },
  async write(name, bytes) {
    let handle: FileHandle | undefined;
    const free = await freeName(name, async (one) => {
      handle = await open(join(scratch, one), "wx").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") return undefined;
        throw error;
      });
      return handle !== undefined;
    });
    await handle!.writeFile(bytes).finally(() => handle!.close());
    return join(scratch, free);
  },
});
