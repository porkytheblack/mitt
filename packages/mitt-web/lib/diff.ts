export interface DiffLine {
  /** `hunk`: where a stretch of changes starts in the file (git's `@@` line). */
  readonly kind: "same" | "add" | "del" | "hunk";
  readonly text: string;
}

/**
 * A line diff of an edit's old and new text (longest common subsequence), so
 * unchanged lines show as context. Edits are small; past a size it falls back
 * to all-removed-then-all-added.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > 400_000) {
    return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * cols + j] = a[i] === b[j] ? table[(i + 1) * cols + j + 1]! + 1 : Math.max(table[(i + 1) * cols + j]!, table[i * cols + j + 1]!);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (table[(i + 1) * cols + j]! >= table[i * cols + j + 1]!) {
      lines.push({ kind: "del", text: a[i++]! });
    } else {
      lines.push({ kind: "add", text: b[j++]! });
    }
  }
  while (i < a.length) lines.push({ kind: "del", text: a[i++]! });
  while (j < b.length) lines.push({ kind: "add", text: b[j++]! });
  return lines;
}

const MARKS: Readonly<Record<string, DiffLine["kind"]>> = { "+": "add", "-": "del", " ": "same" };

/**
 * The lines of a unified diff (git's, as the checkpoints plugin gives it):
 * its hunks, without each file's headers. Empty for a binary file, whose
 * diff has no lines to show.
 */
export function unifiedLines(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
    } else if (line.startsWith("@@")) {
      inHunk = true;
      lines.push({ kind: "hunk", text: line });
    } else if (inHunk && MARKS[line.charAt(0)]) {
      // Headers (index, ---, +++) come before a file's first hunk; git's "\ No newline at end of file" has no mark.
      lines.push({ kind: MARKS[line.charAt(0)]!, text: line.slice(1) });
    }
  }
  return lines;
}
