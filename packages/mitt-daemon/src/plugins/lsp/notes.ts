import { isAbsolute, relative, sep } from "node:path";
import { ERROR_SEVERITY, type Diagnostic } from "./protocol.js";

/** Diagnostics for one file, from every server that checked it. */
export interface FileDiagnostics {
  /** Absolute. */
  readonly path: string;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

/** Most errors listed for one file, and in all: the model needs the first few to act, not a full report. */
const MAX_PER_FILE = 10;
const MAX_TOTAL = 30;

/**
 * Notes for the model about errors in the files it just changed: one per file
 * with errors, its path relative to the root, then each error's line and
 * column (1-based, as editors show them) and message. Warnings are left out:
 * they rarely mean the change is wrong, and they crowd out what does.
 */
export function errorNotes(root: string, files: ReadonlyArray<FileDiagnostics>): string[] {
  const notes: string[] = [];
  let room = MAX_TOTAL;
  for (const file of files) {
    const errors = file.diagnostics.filter(isError).sort(byPosition);
    if (errors.length === 0) continue;
    const shown = errors.slice(0, Math.min(MAX_PER_FILE, room));
    room -= shown.length;
    const lines = shown.map(errorLine);
    if (shown.length < errors.length) lines.push(`  … ${errors.length - shown.length} more`);
    notes.push([`${displayPath(root, file.path)}: ${errors.length} ${errors.length === 1 ? "error" : "errors"}`, ...lines].join("\n"));
  }
  return notes;
}

export function countErrors(diagnostics: ReadonlyArray<Diagnostic>): number {
  return diagnostics.filter(isError).length;
}

function isError(diagnostic: Diagnostic): boolean {
  return diagnostic.severity === ERROR_SEVERITY;
}

function byPosition(a: Diagnostic, b: Diagnostic): number {
  return a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character;
}

function errorLine(diagnostic: Diagnostic): string {
  const { line, character } = diagnostic.range.start;
  // Messages such as TypeScript's assignability chains span lines; one line per error keeps the note scannable.
  const message = diagnostic.message.trim().replace(/\s*\n\s*/g, " ");
  const source = diagnostic.source ? ` (${diagnostic.source})` : "";
  return `  ${line + 1}:${character + 1} ${message}${source}`;
}

function displayPath(root: string, path: string): string {
  const rel = relative(root, path);
  const outside = rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return outside ? path : rel;
}
