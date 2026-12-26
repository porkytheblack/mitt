import type { WrittenKind } from "./setup";

// Skills, commands and agents are markdown files with a few fields on top.
// A new one is filled in as a form, which this turns into the file.

export interface WrittenDraft {
  readonly kind: WrittenKind;
  readonly name: string;
  /** When to use it, or what it does. */
  readonly description: string;
  readonly body: string;
}

export const emptyWritten = (kind: WrittenKind): WrittenDraft => ({ kind, name: "", description: "", body: "" });

/** A value as YAML takes it on one line, quoted when it could be read as something else. */
const yaml = (value: string): string => {
  const line = value.trim().replace(/\s+/g, " ");
  return /^[\w(][^:#"'\\]*$/.test(line) && !/^(true|false|null|yes|no|\d)/i.test(line) ? line : JSON.stringify(line);
};

/** The markdown file for a draft. */
export function writtenFile({ kind, name, description, body }: WrittenDraft): string {
  const fields = [...(kind === "command" ? [] : [`name: ${name}`]), `description: ${yaml(description)}`];
  return `---\n${fields.join("\n")}\n---\n\n${body.trim()}\n`;
}

/** What is missing from a draft, as a sentence; undefined when it is whole. */
export function missingFrom({ kind, name, description, body }: WrittenDraft): string | undefined {
  if (!/^[a-z][a-z0-9_-]{0,63}$/i.test(name)) return "Give it a short name: letters, digits and dashes, starting with a letter.";
  if (!description.trim()) return kind === "command" ? "Say what it does." : "Say when Mitt should use it.";
  if (!body.trim()) return "Write what it should do.";
  return undefined;
}
