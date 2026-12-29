import { hash } from "./field";

// What a scene without an end is made of: pieces, each worked out from its
// own number when it is come to, and forgotten when it is well behind.

export class Pieces<T> {
  private readonly made = new Map<number, T>();

  constructor(
    private readonly make: (index: number) => T,
    private readonly keep = 12,
  ) {}

  at(index: number): T {
    let piece = this.made.get(index);
    if (piece === undefined) {
      this.made.set(index, (piece = this.make(index)));
      if (this.made.size > this.keep) this.made.delete(this.made.keys().next().value!);
    }
    return piece;
  }

  /** Those that are in sight, where each is `every` cells long and the screen begins at `from`. */
  *between(from: number, width: number, every: number, spare = 0): Generator<readonly [piece: T, at: number, index: number]> {
    for (let index = Math.floor((from - spare) / every); index * every < from + width + spare; index++) yield [this.at(index), index * every - from, index];
  }
}

const orders = new Map<string, ReadonlyArray<number>>();
function orderOf(round: number, kinds: number, seed: number): ReadonlyArray<number> {
  const key = `${kinds} ${seed} ${round}`;
  let order = orders.get(key);
  if (!order) {
    const lots = (which: number) => Array.from({ length: kinds }, (_, kind) => kind).sort((a, b) => hash(a * 7 + 1, seed + which * 3) - hash(b * 7 + 1, seed + which * 3));
    const drawn = lots(round);
    // Nor is one of the last of a round among the first of the next.
    const few = Math.floor(kinds / 3);
    const lately = lots(round - 1).slice(kinds - few);
    for (let place = 0, other = few; place < few; place++) {
      if (!lately.includes(drawn[place]!)) continue;
      while (lately.includes(drawn[other]!)) other++;
      [drawn[place], drawn[other]] = [drawn[other]!, drawn[place]!];
      other++;
    }
    orders.set(key, (order = drawn));
    if (orders.size > 200) orders.delete(orders.keys().next().value!);
  }
  return order;
}

/** Which of so many kinds stands at this place: none is there twice until all have been. */
export function kindAt(index: number, kinds: number, seed: number): number {
  const round = Math.floor(index / kinds);
  return orderOf(round, kinds, seed)[index - round * kinds]!;
}
