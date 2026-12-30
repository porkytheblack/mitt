#!/usr/bin/env node
// What is in a data file before anything is done with it: its columns, their values, and what looks wrong.
//
//   node profile.mjs data.csv [more.tsv …] [--by group] [--json]
//
// Reads .csv, .tsv, .txt with a separator, .json and .jsonl, also gzipped, and only reads. It says nothing about Excel or Parquet files.

import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";

const MISSING = /^(|na|n\/a|nan|null|none|nil|-|--|\.|#n\/a|missing|unknown)$/i;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const GROUPED = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;
const DATE = /^\d{4}-\d{2}(-\d{2})?([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const SLASHED = /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/;
/** Numbers that often stand for "not measured". */
const SENTINELS = [-9, -99, -999, -9999, 999, 9999, 99999];
const MOST_DISTINCT = 200_000;

async function* textOf(path) {
  const file = createReadStream(path);
  const stream = path.endsWith(".gz") ? file.pipe(createGunzip()) : file;
  if (stream !== file) file.on("error", (error) => stream.destroy(error));
  const decoder = new TextDecoder("utf-8");
  let first = true;
  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true });
    yield first ? text.replace(/^\uFEFF/, "") : text;
    first = false;
  }
  yield decoder.decode();
}

/** The separator that gives the first lines the same number of cells, and the most. */
function separatorOf(head) {
  const lines = head.split(/\r?\n/).filter(Boolean).slice(0, 20);
  const counts = (mark) => lines.map((line) => line.replace(/"[^"]*"/g, "").split(mark).length);
  const [best] = [",", "\t", ";", "|"]
    .map((mark) => ({ mark, cells: counts(mark) }))
    .map(({ mark, cells }) => ({ mark, score: cells[0] > 1 ? cells.filter((count) => count === cells[0]).length * 100 + cells[0] : 0 }))
    .sort((a, b) => b.score - a.score);
  return best.score ? best.mark : ",";
}

/** Its rows, each a list of cells, without holding the file in memory. */
export async function* rowsOf(chunks, separator) {
  let row = [];
  let cell = "";
  let state = "start";
  let mark = separator;
  let waiting = "";
  for await (const chunk of chunks) {
    let text = waiting + chunk;
    waiting = "";
    if (!mark) {
      if (text.length < 4_096 && chunk) {
        waiting = text;
        continue;
      }
      mark = separatorOf(text);
    }
    for (const letter of text) {
      if (state === "quoted") {
        if (letter === '"') state = "maybe";
        else cell += letter;
        continue;
      }
      if (state === "maybe" && letter === '"') {
        cell += '"';
        state = "quoted";
      } else if (letter === mark || letter === "\n") {
        row.push(letter === "\n" ? cell.replace(/\r$/, "") : cell);
        cell = "";
        state = "start";
        if (letter === "\n") {
          if (row.length > 1 || row[0] !== "") yield row;
          row = [];
        }
      } else if (state === "start" && letter === '"') state = "quoted";
      else {
        cell += letter;
        state = "plain";
      }
    }
  }
  if (waiting) yield* rowsOf([waiting], mark ?? separatorOf(waiting));
  else if (cell || row.length) yield [...row, cell.replace(/\r$/, "")];
}

/** Every record of a file, as `[names, cells]` of the same length, and rows that don't fit their header by number. */
async function* recordsOf(path, odd) {
  const kind = /\.(\w+)(\.gz)?$/.exec(path)?.[1]?.toLowerCase();
  if (kind === "jsonl" || kind === "ndjson") {
    let line = "";
    const read = (text) => (text.trim() ? [flat(JSON.parse(text))] : []);
    for await (const chunk of textOf(path)) {
      const lines = (line + chunk).split("\n");
      line = lines.pop();
      for (const one of lines) yield* read(one);
    }
    yield* read(line);
    return;
  }
  if (kind === "json") {
    let text = "";
    for await (const chunk of textOf(path)) text += chunk;
    const data = JSON.parse(text);
    const rows = Array.isArray(data) ? data : Object.values(data).filter(Array.isArray).sort((a, b) => b.length - a.length)[0];
    if (!rows) throw new Error("there is no list of records in it");
    for (const row of rows) yield flat(row);
    return;
  }
  if (!["csv", "tsv", "txt", "tab", "dat"].includes(kind)) throw new Error(`.${kind} isn't read here: use pandas`);
  let names;
  let number = 0;
  for await (const cells of rowsOf(textOf(path), kind === "tsv" || kind === "tab" ? "\t" : undefined)) {
    number += 1;
    if (!names) {
      const seen = new Map();
      names = cells.map((name, index) => {
        const plain = name.trim() || `(column ${index + 1})`;
        seen.set(plain, (seen.get(plain) ?? 0) + 1);
        return seen.get(plain) > 1 ? `${plain} (${seen.get(plain)})` : plain;
      });
      continue;
    }
    if (cells.length !== names.length) odd.push({ row: number, cells: cells.length, of: names.length });
    yield Object.fromEntries(names.map((name, index) => [name, cells[index] ?? ""]));
  }
}

const flat = (record, before = "") =>
  record === null || typeof record !== "object"
    ? { [before || "value"]: record === null ? "" : String(record) }
    : Object.fromEntries(Object.entries(record).flatMap(([name, value]) => (value !== null && typeof value === "object" && !Array.isArray(value) ? Object.entries(flat(value, `${before}${name}.`)) : [[`${before}${name}`, value === null || value === undefined ? "" : Array.isArray(value) ? JSON.stringify(value) : String(value)]])));

/** Where `share` of the sorted numbers lie below, as R and NumPy have it by default. */
export function quantile(sorted, share) {
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

/** What a list of numbers comes to. */
export function summary(numbers) {
  const sorted = Float64Array.from(numbers).sort();
  const n = sorted.length;
  let mean = 0;
  let squares = 0;
  sorted.forEach((value, index) => {
    const off = value - mean;
    mean += off / (index + 1);
    squares += off * (value - mean);
  });
  const sd = n > 1 ? Math.sqrt(squares / (n - 1)) : 0;
  const [q1, median, q3] = [0.25, 0.5, 0.75].map((share) => quantile(sorted, share));
  const far = 3 * (q3 - q1);
  const skew = n > 2 && sd ? (sorted.reduce((sum, value) => sum + ((value - mean) / sd) ** 3, 0) * n) / ((n - 1) * (n - 2)) : 0;
  return { n, mean, sd, min: sorted[0], q1, median, q3, max: sorted[n - 1], skew, outliers: far > 0 ? sorted.reduce((count, value) => count + (value < q1 - far || value > q3 + far ? 1 : 0), 0) : 0 };
}

function column(name) {
  return { name, missing: new Map(), numbers: [], texts: 0, dates: 0, slashed: 0, grouped: 0, padded: 0, firstDate: undefined, lastDate: undefined, distinct: new Map(), many: false };
}

function take(column, raw) {
  const value = raw.trim();
  if (value !== raw) column.padded += 1;
  if (MISSING.test(value)) return void column.missing.set(value, (column.missing.get(value) ?? 0) + 1);
  if (NUMBER.test(value)) column.numbers.push(Number(value));
  else if (GROUPED.test(value)) {
    column.grouped += 1;
    column.numbers.push(Number(value.replace(/,/g, "")));
  } else if (DATE.test(value)) {
    column.dates += 1;
    if (!column.firstDate || value < column.firstDate) column.firstDate = value;
    if (!column.lastDate || value > column.lastDate) column.lastDate = value;
  } else if (SLASHED.test(value)) column.slashed += 1;
  else column.texts += 1;
  if (column.distinct.size < MOST_DISTINCT || column.distinct.has(value)) column.distinct.set(value, (column.distinct.get(value) ?? 0) + 1);
  else column.many = true;
}

const percent = (part, whole) => `${((100 * part) / whole).toFixed(part && part / whole < 0.01 ? 2 : 0)}%`;
export const shown = (number) => (Number.isInteger(number) && Math.abs(number) < 1e15 ? number.toLocaleString("en") : Math.abs(number) >= 1e6 || (number && Math.abs(number) < 1e-3) ? number.toExponential(2) : number.toLocaleString("en", { maximumSignificantDigits: 4 }));

/** What a column holds, and what to look at in it. */
function finish(column, rows) {
  const { name, numbers, texts, dates, slashed, distinct, many } = column;
  const missing = [...column.missing.values()].reduce((sum, count) => sum + count, 0);
  const there = rows - missing;
  const notes = [];
  const kinds = [["number", numbers.length], ["date", dates + slashed], ["text", texts]].filter(([, count]) => count).sort((a, b) => b[1] - a[1]);
  const [[kind] = ["empty"]] = kinds;
  const said = [...distinct].sort((a, b) => b[1] - a[1]);
  const calledId = /(^|[_\s.-])(id|key|index|uuid)$/i.test(name) || /[a-z]I[dD]$/.test(name);
  const isId = !many && distinct.size === there && there > 1 && (calledId || (kind === "text" && there > 20));
  if (missing) notes.push(`${percent(missing, rows)} missing${[...column.missing.keys()].some(Boolean) ? ` (written ${[...column.missing.keys()].map((text) => (text ? `"${text}"` : "as nothing")).join(", ")})` : ""}`);
  if (kinds.length > 1) {
    const odd = said.filter(([value]) => (kind === "number" ? !NUMBER.test(value) && !GROUPED.test(value) : NUMBER.test(value))).slice(0, 4);
    notes.push(`mixed: ${kinds.map(([one, count]) => `${count} ${one}${count === 1 ? "" : "s"}`).join(", ")}${odd.length ? `, such as ${odd.map(([value]) => `"${value.slice(0, 30)}"`).join(", ")}` : ""}`);
  }
  if (column.grouped) notes.push("numbers with commas in them");
  if (slashed) notes.push("dates like 03/04/2024: is the day or the month first?");
  if (column.padded) notes.push(`${column.padded} ${column.padded === 1 ? "value" : "values"} with spaces around them`);
  if (/^(id|uuid)$/i.test(name) && !many && distinct.size < there) notes.push(`${there - distinct.size} of these came before: is it one row for each?`);
  if (there && distinct.size === 1) notes.push("always the same");
  let numeric;
  if (kind === "number") {
    numeric = summary(numbers);
    const sentinels = SENTINELS.filter((value) => distinct.has(String(value)) && (value === numeric.min || value === numeric.max) && Math.abs(value - numeric.median) > 3 * ((numeric.q3 - numeric.q1) || 1));
    if (sentinels.length) notes.push(`${sentinels.join(" and ")} may stand for missing`);
    if (numeric.outliers && !isId) notes.push(`${numeric.outliers} far from the rest`);
    if (Math.abs(numeric.skew) > 2 && !isId) notes.push(`${numeric.skew > 0 ? "long tail to the right" : "long tail to the left"}: think of the median, or a log scale`);
  } else if (kind === "text" && !isId && distinct.size <= 1_000) {
    const same = new Map();
    for (const [value] of said) {
      const key = value.toLowerCase().replace(/[\s_-]+/g, " ");
      same.set(key, [...(same.get(key) ?? []), value]);
    }
    const twice = [...same.values()].filter((values) => values.length > 1);
    if (twice.length) notes.push(`the same thing written more than one way: ${twice.slice(0, 3).map((values) => values.map((value) => `"${value}"`).join(" / ")).join("; ")}`);
  }
  return {
    name, kind: isId ? "id" : kind, missing, distinct: distinct.size, many, notes,
    ...(numeric && !isId ? { numeric } : {}),
    ...(kind === "date" && column.firstDate ? { from: column.firstDate, to: column.lastDate } : {}),
    ...(!isId && (kind === "text" || (kind === "number" && distinct.size <= 12)) ? { top: said.slice(0, 6) } : {}),
  };
}

export async function profile(path, { by } = {}) {
  const odd = [];
  const columns = new Map();
  const seen = new Set();
  const groups = new Map();
  let rows = 0;
  let twice = 0;
  for await (const record of recordsOf(path, odd)) {
    for (const [name, value] of Object.entries(record)) {
      let found = columns.get(name);
      if (!found) {
        columns.set(name, (found = column(name)));
        // JSON's records needn't all have the same fields: those before had none of it.
        if (rows) found.missing.set("", rows);
      }
      take(found, value);
    }
    rows += 1;
    for (const [name, found] of columns) if (!(name in record)) found.missing.set("", (found.missing.get("") ?? 0) + 1);
    if (seen.size < MOST_DISTINCT) {
      const whole = JSON.stringify(Object.values(record));
      if (seen.has(whole)) twice += 1;
      else seen.add(whole);
    }
    if (by !== undefined) {
      if (!(by in record)) throw new Error(`there is no column "${by}". There are: ${Object.keys(record).join(", ")}`);
      const group = record[by].trim() || "(missing)";
      if (!groups.has(group)) groups.set(group, { rows: 0, numbers: new Map() });
      if (groups.size > 50) throw new Error(`"${by}" has more than 50 values: it isn't one to group by`);
      const inIt = groups.get(group);
      inIt.rows += 1;
      for (const [name, value] of Object.entries(record)) {
        if (name === by || !NUMBER.test(value.trim())) continue;
        if (!inIt.numbers.has(name)) inIt.numbers.set(name, []);
        inIt.numbers.get(name).push(Number(value));
      }
    }
  }
  if (!rows) throw new Error("there are no rows in it");
  const done = [...columns.values()].map((found) => finish(found, rows));
  const measured = done.filter(({ numeric }) => numeric).map(({ name }) => name);
  return {
    file: path, rows, columns: done, odd, twice,
    ...(by !== undefined ? { by, groups: [...groups].map(([group, { rows: inIt, numbers }]) => ({ group, rows: inIt, numbers: Object.fromEntries(measured.filter((name) => numbers.has(name)).map((name) => [name, summary(numbers.get(name))])) })) } : {}),
  };
}

const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");

export function told({ file, rows, columns, odd, twice, by, groups }) {
  const wrong = [
    odd.length && `${odd.length} ${odd.length === 1 ? "row doesn't" : "rows don't"} have as many cells as the header, the first is row ${odd[0].row} (${odd[0].cells} of ${odd[0].of})`,
    twice && `${twice} ${twice === 1 ? "row is the same as one" : "rows are the same as ones"} before it`,
  ].filter(Boolean);
  const measured = columns.filter(({ numeric }) => numeric);
  const rest = columns.filter(({ numeric }) => !numeric);
  return [
    `# ${basename(file)}: ${rows.toLocaleString("en")} rows, ${columns.length} columns`,
    ...(wrong.length ? [wrong.map((text) => `- ${text}`).join("\n")] : []),
    ...(measured.length ? [table(["number", "n", "mean", "sd", "min", "25%", "median", "75%", "max", "look at"], measured.map(({ name, numeric: { n, mean, sd, min, q1, median, q3, max }, notes }) => [name, n.toLocaleString("en"), ...[mean, sd, min, q1, median, q3, max].map(shown), notes.join("; ")]))] : []),
    ...(rest.length ? [table(["column", "kind", "values", "which", "look at"], rest.map(({ name, kind, distinct, many, top = [], from, to, notes }) => [name, kind, `${many ? "over " : ""}${distinct.toLocaleString("en")}`, from ? `${from} to ${to}` : top.map(([value, count]) => `${value.slice(0, 40)} (${count.toLocaleString("en")})`).join(", "), notes.join("; ")]))] : []),
    ...(groups ? measured.map(({ name }) => `## ${name} by ${by}\n\n${table([by, "n", "mean", "sd", "median", "min", "max"], groups.filter(({ numbers }) => numbers[name]).map(({ group, numbers: { [name]: { n, mean, sd, median, min, max } } }) => [group, n.toLocaleString("en"), ...[mean, sd, median, min, max].map(shown)]))}`) : []),
  ].join("\n\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { by: { type: "string" }, json: { type: "boolean" } } });
  if (!positionals.length) {
    console.error((await readFile(process.argv[1], "utf8")).split("\n").slice(1, 6).map((text) => text.replace(/^\/\/ ?/, "")).join("\n"));
    process.exitCode = 2;
  }
  for (const path of positionals) {
    try {
      const found = await profile(path, values);
      console.log(values.json ? JSON.stringify(found, null, 2) : `${told(found)}\n`);
    } catch (error) {
      console.error(`${path}: ${error.code === "ENOENT" ? "it isn't there" : error.message}`);
      process.exitCode = 1;
    }
  }
}
