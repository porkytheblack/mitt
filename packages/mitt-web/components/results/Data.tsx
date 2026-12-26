"use client";

import { numberedLines, plainName } from "@/lib/describe";
import { FileView } from "../chat/Code";

// Data a session handed back: a few values as a list, a list of the same kind
// of thing as a table, and anything else as the JSON it is.

type Plain = string | number | boolean | null;
const isPlain = (value: unknown): value is Plain => value === null || ["string", "number", "boolean"].includes(typeof value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isFlat = (value: unknown): value is Record<string, Plain> => isRecord(value) && Object.values(value).every(isPlain);

const MOST_FACTS = 24;
const isNumber = (cell: string) => cell !== "" && Number.isFinite(Number(cell.replace(/[,%\s]/g, "")));

/** Rows under a heading that stays in sight. Columns of numbers line up on the right. */
export function TableView({ rows, most = Infinity }: { rows: ReadonlyArray<ReadonlyArray<string>>; most?: number }) {
  const [head = [], ...rest] = rows;
  const shown = rest.slice(0, most);
  const numeric = head.map((_, column) => shown.length > 0 && shown.every((row) => isNumber(row[column] ?? "")));
  return (
    <div className="grid-view">
      <table>
        <thead>
          <tr>
            {head.map((cell, column) => (
              <th key={column} data-number={numeric[column] ? "" : undefined}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, index) => (
            <tr key={index}>
              {head.map((_, column) => (
                <td key={column} data-number={numeric[column] ? "" : undefined}>
                  {row[column]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rest.length > shown.length ? <p className="grid-more">{(rest.length - shown.length).toLocaleString()} more rows</p> : null}
    </div>
  );
}

export function DataView({ value, most }: { value: unknown; most?: number }) {
  if (isPlain(value)) return <p className="fact-alone">{String(value)}</p>;
  if (isFlat(value) && Object.keys(value).length <= MOST_FACTS) {
    return (
      <dl className="facts">
        {Object.entries(value).map(([name, fact]) => (
          <div key={name}>
            <dt>{plainName(name)}</dt>
            <dd data-number={typeof fact === "number" ? "" : undefined}>{String(fact)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (Array.isArray(value) && value.length && value.every(isFlat)) {
    const columns = [...new Set(value.flatMap((row) => Object.keys(row)))];
    return <TableView rows={[columns.map(plainName), ...value.map((row) => columns.map((column) => String(row[column] ?? "")))]} {...(most ? { most } : {})} />;
  }
  return <FileView lines={numberedLines(JSON.stringify(value, null, 2))} language="json" />;
}
