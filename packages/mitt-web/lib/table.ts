/** The rows of a .csv or .tsv: quoted cells may hold the separator, line ends and doubled quotes. */
export function parseTable(text: string): string[][] {
  const head = text.slice(0, text.indexOf("\n") + 1 || undefined);
  const separator = ["\t", ";", ","].reduce((best, mark) => (head.split(mark).length > head.split(best).length ? mark : best), ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0]) rows.push(row);
    row = [];
  };
  for (let at = 0; at < text.length; at++) {
    const character = text[at]!;
    if (quoted) {
      if (character !== '"') cell += character;
      else if (text[at + 1] === '"') cell += text[++at];
      else quoted = false;
    } else if (character === '"' && !cell.trim()) {
      cell = "";
      quoted = true;
    }
    else if (character === separator) endCell();
    else if (character === "\n") endRow();
    else if (character !== "\r") cell += character;
  }
  if (cell || row.length) endRow();
  return rows;
}
