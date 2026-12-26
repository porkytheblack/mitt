/** Rows of fields from CSV text. A final line break does not start an empty row. */
export function parseCsv(text) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => line.replace(/\r$/, "").split(","));
}
