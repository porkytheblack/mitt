/** Right-aligned lines, words and characters, then the path; a total row when there is more than one file. */
export function formatTable(rows) {
  const all = rows.length > 1 ? [...rows, total(rows)] : rows;
  const width = Math.max(...all.flatMap((row) => [row.lines, row.words, row.chars].map((n) => String(n).length)));
  return all.map((row) => `${[row.lines, row.words, row.chars].map((n) => String(n).padStart(width)).join(" ")} ${row.path}\n`).join("");
}

function total(rows) {
  return rows.reduce(
    (sum, row) => ({ path: "total", lines: sum.lines + row.lines, words: sum.words + row.words, chars: sum.chars + row.chars }),
    { path: "total", lines: 0, words: 0, chars: 0 },
  );
}
