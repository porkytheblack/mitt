import type { Chart } from "./read";

// Where a chart's numbers lie and how they are said.

/** From the lowest to the highest number, both round, and the round numbers between them. */
export interface Ticks {
  readonly low: number;
  readonly high: number;
  readonly ticks: ReadonlyArray<number>;
}

/** The 1, 2 or 5 of some power of ten that divides `range` into about `count` steps. */
function roundStep(range: number, count: number): number {
  const rough = range / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const [step = 10] = [1, 2, 5].filter((round) => round * power >= rough * 0.999);
  return step * power;
}

const upTo = (first: number, last: number, step: number): number[] =>
  // Counted, not added up, so that 0.1 thirty times is 3.
  Array.from({ length: Math.round((last - first) / step) + 1 }, (_, index) => Number((first + index * step).toPrecision(12)));

/** Ends on round numbers beyond both ends. */
export function roundTicks(low: number, high: number, count = 4): Ticks {
  if (low === high) [low, high] = low === 0 ? [0, 1] : [Math.min(low, 0), Math.max(high, 0)];
  const step = roundStep(high - low, count);
  const first = Math.floor(low / step + 1e-9) * step;
  const last = Math.ceil(high / step - 1e-9) * step;
  return { low: Number(first.toPrecision(12)), high: Number(last.toPrecision(12)), ticks: upTo(first, last, step) };
}

/** Round numbers within both ends, which stay as they are. */
export function ticksWithin(low: number, high: number, count: number, whole = false): number[] {
  if (low === high) return [low];
  const step = Math.max(roundStep(high - low, count), whole ? 1 : 0);
  const first = Math.ceil(low / step - 1e-9) * step;
  const last = Math.floor(high / step + 1e-9) * step;
  return last < first ? [] : upTo(first, last, step);
}

/** What its numbers span. What has a length starts at zero; a line and points may start elsewhere. */
export function valueTicks({ type, series, stacked, labels }: Chart, count = 4): Ticks {
  const all = stacked
    ? labels.map((_, at) => series.reduce((sum, { values }) => sum + (values[at] ?? 0), 0))
    : series.flatMap(({ values }) => values.filter((value) => value !== null));
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const fromZero = type === "bar" || type === "area" || (low >= 0 && low <= (high - low) * 0.8);
  return roundTicks(fromZero ? Math.min(0, low) : low, fromZero ? Math.max(0, high) : high, count);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface TimeTick {
  readonly at: number;
  readonly label: string;
}

/** Moments a person would mark: whole hours, days, months or years. */
export function timeTicks(low: number, high: number, count: number): TimeTick[] {
  const span = high - low;
  const [from, to] = [new Date(low), new Date(high)];
  const clock = (time: Date) => `${String(time.getUTCHours()).padStart(2, "0")}:${String(time.getUTCMinutes()).padStart(2, "0")}`;
  const day = (time: Date) => `${time.getUTCDate()} ${MONTHS[time.getUTCMonth()]}`;
  if (span <= 0) return [{ at: low, label: day(from) }];
  if (span <= 2 * DAY) {
    const step = [1 / 12, 1 / 4, 1 / 2, 1, 2, 3, 6, 12, 24].map((hours) => hours * HOUR).find((each) => span / each <= count) ?? 24 * HOUR;
    return ticksOf(Math.ceil(low / step) * step, high, step, (time) => (time.getUTCHours() + time.getUTCMinutes() ? clock(time) : day(time)));
  }
  if (span <= 62 * DAY) {
    const step = [1, 2, 3, 7, 14, 28].map((days) => days * DAY).find((each) => span / each <= count) ?? 28 * DAY;
    return ticksOf(Math.ceil(low / DAY) * DAY, high, step, day);
  }
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  const step = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200].find((each) => months / each <= count) ?? 1200;
  const found: TimeTick[] = [];
  for (let month = Math.ceil((from.getUTCFullYear() * 12 + from.getUTCMonth()) / step) * step; ; month += step) {
    const at = Date.UTC(Math.floor(month / 12), month % 12);
    if (at > high) return found;
    if (at < low) continue;
    const year = Math.floor(month / 12);
    // The year stands at its January, and at the first.
    found.push({ at, label: step % 12 === 0 || month % 12 === 0 ? String(year) : `${MONTHS[month % 12]}${found.length ? "" : ` ${year}`}` });
  }
}

function ticksOf(first: number, high: number, step: number, label: (time: Date) => string): TimeTick[] {
  const found: TimeTick[] = [];
  for (let at = first; at <= high; at += step) found.push({ at, label: label(new Date(at)) });
  return found;
}

const isCurrency = (unit: string) => /^[$€£¥]$/.test(unit);

/** With its unit where that is short enough to stand beside every number. */
const withUnit = (text: string, unit: string | undefined): string => {
  if (!unit) return text;
  if (isCurrency(unit)) return text.startsWith("-") ? `-${unit}${text.slice(1)}` : `${unit}${text}`;
  return unit === "%" || unit.startsWith("°") ? `${text}${unit}` : text;
};

/** Whether each number of the axis carries the unit; else it is said once. */
export const unitOnEach = (unit: string | undefined): boolean => unit !== undefined && withUnit("1", unit) !== "1";

/** One of an axis's numbers: in full below ten thousand, and short from there. All of an axis's go one way. */
export function axisLabel(value: number, { low, high }: Pick<Ticks, "low" | "high">, unit?: string): string {
  const most = Math.max(Math.abs(low), Math.abs(high));
  const small = most < 1e-4 && most > 0;
  const text = value === 0 ? "0" : value.toLocaleString("en-US", small ? { notation: "scientific", maximumFractionDigits: 2 } : most >= 10_000 ? { notation: "compact", maximumFractionDigits: 2 } : { maximumFractionDigits: 6 });
  return withUnit(text, unit);
}

/** A number as it is read off one by one: in full, with its unit. */
export function valueLabel(value: number | null, unit?: string): string {
  if (value === null) return "–";
  const size = Math.abs(value);
  const text = value !== 0 && (size < 1e-4 || size >= 1e15) ? value.toExponential(2) : value.toLocaleString("en-US", { maximumFractionDigits: size >= 1000 ? 2 : 6 });
  const said = withUnit(text, unit);
  return unit && said === text ? `${text} ${unit}` : said;
}

/** Whether numbers along the axis are years, which nobody writes with a comma. */
export const areYears = ({ scale, at }: Chart): boolean => scale === "number" && at.every((value) => Number.isInteger(value) && value >= 1500 && value <= 2200);
