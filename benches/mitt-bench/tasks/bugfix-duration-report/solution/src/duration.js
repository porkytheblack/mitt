/** Durations as people write them ("1h30m", "90s", "1.5h", "250ms"), in milliseconds. */

const UNIT_MS = { h: 3_600_000, m: 60_000, s: 1_000, ms: 1 };

/** One number and its unit. "ms" comes before "m" so that "250ms" is not read as minutes. */
const PART = /^(\d+(?:\.\d+)?)\s*(ms|h|m|s)\s*/;

export function parseDuration(text) {
  let rest = String(text).trim().toLowerCase();
  if (rest === "") throw new SyntaxError("empty duration");
  let total = 0;
  while (rest !== "") {
    const match = PART.exec(rest);
    if (!match) throw new SyntaxError(`not a duration: ${JSON.stringify(text)}`);
    total += Number(match[1]) * UNIT_MS[match[2]];
    rest = rest.slice(match[0].length);
  }
  return Math.round(total);
}
