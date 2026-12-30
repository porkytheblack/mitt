import type { MittConfig } from "../project/config.js";
import { PLAIN_KIT, allKits } from "../project/kits/find.js";
import { isUsable } from "../project/kits/types.js";

/** A kit a session can be set up with, and what for. */
export interface KnownKit {
  readonly id: string;
  readonly about: string;
}

/** Those that can be used, without the one every session has when none is named. */
export async function knownKits(config: Pick<MittConfig, "kits">): Promise<KnownKit[]> {
  return (await allKits(config)).filter(isUsable).filter(({ id }) => id !== PLAIN_KIT).map(({ id, title, description }) => ({ id, about: `${title}. ${description}` }));
}
