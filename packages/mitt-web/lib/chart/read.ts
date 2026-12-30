import { parseTable } from "../table";

// A chart as an agent writes it: a fenced `chart` block in its Markdown, with
// a few settings and then the numbers as CSV. It reads as a small table where
// nothing draws it, as in a command line, and as a chart on the page.
//
//   type: line
//   title: Rent of a two-room flat
//   unit: €
//   Month, Lisbon, Porto
//   2025-01, 1420, 1080
//   2025-02, 1435, 1090

export const CHART_TYPES = ["line", "area", "bar", "scatter"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** How the first column lies along the axis: as it counts, as time passes, or one after another. */
export type ChartScale = "number" | "time" | "category";

export interface ChartSeries {
  readonly name: string;
  /** One for each label; null where there is none. */
  readonly values: ReadonlyArray<number | null>;
}

export interface Chart {
  readonly type: ChartType;
  readonly title?: string;
  /** What the numbers are in, such as €, % or mm. */
  readonly unit?: string;
  /** What the first column is. */
  readonly x?: string;
  readonly source?: string;
  /** Its series lie on one another and add up. */
  readonly stacked: boolean;
  readonly scale: ChartScale;
  /** The first column as it was written. For points with names, those. */
  readonly labels: ReadonlyArray<string>;
  /** Where each stands along the axis. */
  readonly at: ReadonlyArray<number>;
  readonly series: ReadonlyArray<ChartSeries>;
}

/** What is wrong with one, said so that who wrote it can put it right. */
export class ChartProblem extends Error {}

/** As many as can be told apart by their colours: any two of a scatter's lie next to each other. */
const MOST_SERIES: Readonly<Record<ChartType, number>> = { line: 8, area: 8, bar: 8, scatter: 3 };
const MOST_ROWS = 2_000;
const MOST_BARS = 40;

const SETTINGS = ["type", "title", "unit", "x", "source", "stacked"] as const;
type Setting = (typeof SETTINGS)[number];
const isSetting = (name: string): name is Setting => (SETTINGS as ReadonlyArray<string>).includes(name);

/** A number as people write them in a table; null for an empty cell, undefined for anything else. */
function numberIn(cell: string): number | null | undefined {
  const text = cell.trim().replace(/^[−–](?=[\d.$€£¥])/, "-");
  if (!text || /^([-–—]|n\/?a|null|nan)$/i.test(text)) return null;
  const plain = text.replace(/^(-?)[$€£¥]\s?/, "$1").replace(/\s?[%$€£¥]$/, "").replace(/(?<=\d)[ _\u00a0\u202f](?=\d{3}(\D|$))/g, "");
  const read = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(plain) || /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(plain) ? Number(plain.replaceAll(",", "")) : NaN;
  return Number.isFinite(read) ? read : undefined;
}

/** A day, a month or a moment, as ISO writes them. A bare year is a number. */
function timeIn(cell: string): number | undefined {
  const [, year, month, day = "01", hour = "00", minute = "00", second = "00"] = /^(\d{4})-(\d{2})(?:-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?Z?)?)?$/.exec(cell.trim()) ?? [];
  if (!year) return undefined;
  const at = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  // The 31st of February would be another day.
  return new Date(at).getUTCDate() === Number(day) ? at : undefined;
}

function splitUp(text: string): { settings: Partial<Record<Setting, string>>; table: string } {
  const settings: Partial<Record<Setting, string>> = {};
  const lines = text.split(/\r?\n/);
  let at = 0;
  for (; at < lines.length; at++) {
    const line = lines[at]!;
    if (!line.trim()) continue;
    const [, name, value] = /^\s*([a-z][a-z-]*)\s*:\s*(.*)$/i.exec(line) ?? [];
    if (!name) break;
    if (!isSetting(name.toLowerCase())) {
      if (/[,;\t]/.test(line)) break;
      throw new ChartProblem(`There is no setting "${name}". There are ${SETTINGS.join(", ")}.`);
    }
    settings[name.toLowerCase() as Setting] = value!.trim();
  }
  return { settings, table: lines.slice(at).join("\n") };
}

/** Reads a chart, or says with a ChartProblem what is wrong with it. */
export function readChart(text: string): Chart {
  const { settings, table } = splitUp(text);
  const type = (settings.type?.toLowerCase() || "line") as ChartType;
  if (!CHART_TYPES.includes(type)) throw new ChartProblem(`There is no type "${settings.type}". There are ${CHART_TYPES.join(", ")}.`);
  const [head, ...rows] = parseTable(table).map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
  if (!head || !rows.length) throw new ChartProblem("It has no numbers: after the settings comes a row of names, then a row for each point, separated by commas.");
  if (head.length < 2) throw new ChartProblem("It needs a first column to go along and at least one column of numbers, separated by commas.");
  if (rows.length > MOST_ROWS) throw new ChartProblem(`It has ${rows.length} rows, and ${MOST_ROWS} is the most. Sum them up first.`);
  const uneven = rows.findIndex((row) => row.length > head.length);
  if (uneven >= 0) throw new ChartProblem(`Row ${uneven + 1} (${rows[uneven]!.join(", ")}) has ${rows[uneven]!.length} cells, and the names have ${head.length}. Write numbers without commas inside, such as 1200.`);

  // Points may have names, which stand before both of their numbers.
  const named = type === "scatter" && head.length === 3 && rows.some(([first = ""]) => numberIn(first) === undefined && timeIn(first) === undefined);
  const along = named ? 1 : 0;
  const firsts = rows.map((row) => row[along] ?? "");
  const count = (cell: string, row: number, column: number): number | null => {
    const value = numberIn(cell);
    if (value === undefined) throw new ChartProblem(`"${cell}" in row ${row + 1}, under ${head[column]}, is no number.`);
    return value;
  };
  const series = head.slice(along + 1).map((name, index) => ({ name: name || `Series ${index + 1}`, values: rows.map((row, at) => count(row[along + 1 + index] ?? "", at, along + 1 + index)) }));
  if (series.length > MOST_SERIES[type]) throw new ChartProblem(`It has ${series.length} series, and a ${type} chart shows ${MOST_SERIES[type]} that can be told apart. Leave out some, or make several charts.`);
  if (series.every(({ values }) => values.every((value) => value === null))) throw new ChartProblem("All of its numbers are empty.");

  const times = firsts.map(timeIn);
  const numbers = firsts.map(numberIn);
  const scale: ChartScale = type === "bar" ? "category" : times.every((time) => time !== undefined) ? "time" : numbers.every((number) => typeof number === "number") ? "number" : "category";
  if (type === "scatter" && scale === "category") throw new ChartProblem(`A scatter chart needs numbers under ${head[along] || "its first column"} too.`);
  if (type === "bar" && rows.length > MOST_BARS) throw new ChartProblem(`It has ${rows.length} bars, and ${MOST_BARS} is the most. Show the largest, or draw a line.`);
  const stacked = /^(yes|true|1)$/i.test(settings.stacked ?? "") && type !== "line" && type !== "scatter" && series.length > 1;
  if (stacked && series.some(({ values }) => values.some((value) => value !== null && value < 0))) throw new ChartProblem("What is stacked adds up, so none of it may be below zero.");

  const at = scale === "time" ? (times as number[]) : scale === "number" ? (numbers as number[]) : rows.map((_, index) => index);
  // A line goes from left to right, however its rows were written.
  const order = scale === "category" || type === "scatter" ? rows.map((_, index) => index) : rows.map((_, index) => index).sort((a, b) => at[a]! - at[b]!);
  const x = settings.x || head[along];
  return {
    type,
    ...(settings.title ? { title: settings.title } : {}),
    ...(settings.unit ? { unit: settings.unit } : {}),
    ...(x ? { x } : {}),
    ...(settings.source ? { source: settings.source } : {}),
    stacked,
    scale,
    labels: order.map((index) => (named ? rows[index]![0] : firsts[index]) ?? ""),
    at: order.map((index) => at[index]!),
    series: series.map(({ name, values }) => ({ name, values: order.map((index) => values[index]!) })),
  };
}

/** The charts in a text of Markdown, as they were written. */
export function chartsIn(markdown: string): string[] {
  const found: string[] = [];
  let fence: string | undefined;
  let chart: string[] | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const [, marks, info = ""] = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/.exec(line) ?? [];
    if (fence === undefined) {
      if (!marks) continue;
      fence = marks;
      chart = /^chart\b/i.test(info) ? [] : undefined;
    } else if (marks && !info && marks[0] === fence[0] && marks.length >= fence.length) {
      if (chart) found.push(chart.join("\n"));
      fence = undefined;
      chart = undefined;
    } else chart?.push(line);
  }
  // One that was never closed goes on to the end.
  if (chart) found.push(chart.join("\n"));
  return found;
}
