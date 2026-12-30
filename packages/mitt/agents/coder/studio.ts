import { basename, join } from "node:path";
import type { ImageType } from "mitt-daemon";
import { sizeOf } from "mitt-daemon/client";
import type { Eyes } from "../../src/models/media/sight.js";
import type { MittConfig } from "../../src/project/config.js";
import type { Places } from "../../src/project/places.js";
import { freeName, type Studio } from "../../src/tools/abilities.js";

interface Setup {
  readonly places: Places;
  readonly config: MittConfig;
  readonly current: Studio["current"];
  /** The session's scratch folder, on the computer the work is done on. */
  readonly scratch: string;
  readonly eyes?: Eyes | undefined;
  readonly delivers: boolean;
  keep(bytes: Uint8Array, type: ImageType): Promise<string | undefined>;
}

/** Where a session's tools get files and leave what they make: it reads what the agent may, and writes to the scratch folder alone. */
export function sessionStudio({ places, config, current, scratch, eyes, delivers, keep }: Setup): Studio {
  const { files } = places.ws;
  return {
    config,
    current,
    eyes,
    keep,
    onward: `What you make is in the scratch folder: ${delivers ? "hand it over with deliver when your user is to have it, or " : ""}copy it into the project where the work needs it there.`,
    asks: (path) => places.asks(path),
    async read(path, atMost) {
      const file = await places.resolve(path);
      const info = await files.stat(file).catch(() => undefined);
      if (!info) throw new Error(`${path} isn't there.`);
      if (!info.isFile()) throw new Error(`${path} isn't a file.`);
      if (info.size > atMost) throw new Error(`${path} is ${sizeOf(info.size)}, and at most ${sizeOf(atMost)} can go.`);
      return { name: basename(file), bytes: await files.readFile(file) };
    },
    async write(name, bytes) {
      const free = await freeName(name, async (one) => !(await files.stat(join(scratch, one)).catch(() => undefined)));
      const path = join(scratch, free);
      await files.writeFile(path, bytes);
      return path;
    },
  };
}
