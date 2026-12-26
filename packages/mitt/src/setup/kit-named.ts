import type { KitList, KitView } from "./types.js";

/** The kit somebody named, which can be used, or an error that says which there are. */
export function kitNamed({ kits }: Pick<KitList, "kits">, id: string): KitView {
  const kit = kits.find((found) => found.id === id);
  if (!kit) throw new Error(`There is no kit called "${id}". There are ${kits.map((found) => found.id).join(", ")}.`);
  if (kit.problem) throw new Error(`The kit "${id}" can't be used: ${kit.problem}`);
  return kit;
}
