import { NotFoundError } from "mitt-daemon";
import type { Found, Inventory } from "../project/plugins/inventory.js";

/** What has an id, and the list that holds it: in an inventory, in an answer, and of what is switched off. */
export const LISTS = { skill: "skills", command: "commands", agent: "agents", plugin: "plugins", server: "servers" } as const;
export type Kind = keyof typeof LISTS;

/** Something found, under the id clients name it by. */
export interface Item<K extends Kind> extends Found<Inventory[(typeof LISTS)[K]][number]["part"]> {
  readonly kind: K;
  readonly id: string;
}
export type AnyItem = { [K in Kind]: Item<K> }[Kind];

/**
 * Everything of one kind, each under its id: `kind/origin/name`. Of several of
 * one name from one origin, the one that counts most has the plain id and the
 * others a number after it.
 */
export function itemsOf<K extends Kind>(inventory: Inventory, kind: K): Item<K>[] {
  const found = inventory[LISTS[kind]] as ReadonlyArray<Found<Item<K>["part"]>>;
  // The first server of a name wins, and the last of anything else (see plugins/inventory.ts).
  const byWeight = (kind === "server" ? [...found] : [...found].reverse()).sort((a, b) => Number(a.shadowed) - Number(b.shadowed));
  const counts = new Map<string, number>();
  const ids = new Map<unknown, string>();
  for (const item of byWeight) {
    const id = `${kind}/${item.part.origin}/${item.part.name}`;
    const count = (counts.get(id) ?? 0) + 1;
    counts.set(id, count);
    ids.set(item, count === 1 ? id : `${id}~${count}`);
  }
  return found.map((item) => ({ ...item, kind, id: ids.get(item)! }));
}

/** What an id names, as things are now. */
export function itemOf(inventory: Inventory, id: string): AnyItem {
  const kind = id.slice(0, id.indexOf("/"));
  const item = Object.hasOwn(LISTS, kind) ? (itemsOf(inventory, kind as Kind) as AnyItem[]).find((candidate) => candidate.id === id) : undefined;
  if (!item) throw new NotFoundError(`There is no ${JSON.stringify(id)} here (any more).`);
  return item;
}
