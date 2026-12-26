import { parseCsv } from "./csv.js";

/** One object per data row, keyed by the header row's names; missing fields are "". */
export function toRecords(text) {
  const [header = [], ...rows] = parseCsv(text);
  return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""])));
}
