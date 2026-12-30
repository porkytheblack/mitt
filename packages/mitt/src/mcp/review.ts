import { cut, type ThreadState, type WaitingApproval } from "mitt-daemon/client";

/*
 * A call that waits for an answer can be long, such as a command that writes
 * whole files. A driver is then told how each long text of it begins, and
 * reads the text itself as a file: `waiting/<approval>/command`. The files are
 * a view of what waits, so they are gone once the call was answered.
 */

/** The most of one text that is told in place. */
const PREVIEW = 1_000;
/** The most of a call that is told in place, whatever number of texts it has. */
const MOST = 5_000;
/** The most of a file that is read at once. */
const PART = 20_000;

export interface WaitingFile {
  readonly path: string;
  readonly text: string;
}

export interface Preview {
  /** What the call was given, with its long texts cut. */
  readonly input: unknown;
  /** The long texts, whole. */
  readonly files: ReadonlyArray<WaitingFile>;
}

/** What a call that waits was given: how it begins, and what is to be read beside that. */
export function previewOf({ id, input }: Pick<WaitingApproval, "id" | "input">): Preview {
  const files: WaitingFile[] = [];
  const begins = (value: unknown, name: string): unknown => {
    const isText = typeof value === "string";
    const text = isText ? value : (JSON.stringify(value) ?? "");
    if (text.length <= PREVIEW) return value;
    files.push(isText ? { path: `waiting/${id}/${name}`, text } : { path: `waiting/${id}/${name}.json`, text: JSON.stringify(value, null, 2) });
    return cut(text, PREVIEW);
  };
  const whole = (): Preview => ({ input: cut(JSON.stringify(input), PREVIEW), files: [{ path: `waiting/${id}/input.json`, text: JSON.stringify(input, null, 2) }] });
  if (!input || typeof input !== "object" || Array.isArray(input)) return { input: begins(input, "input"), files };
  const preview = Object.fromEntries(Object.entries(input).map(([name, value]) => [name, begins(value, name)]));
  return JSON.stringify(preview).length > MOST ? whole() : { input: preview, files };
}

export interface Part {
  readonly file: WaitingFile;
  /** The first and the last character it has, counted from 1. */
  readonly first: number;
  readonly last: number;
}

/**
 * The files of a driver's sessions, and how far it has read them. What it
 * allows for the person, it must have seen all of.
 */
export class Review {
  private readonly read = new Map<string, number>();

  /** A part of a file, from a character on. */
  part({ approvals }: Pick<ThreadState, "approvals">, path: string, from = 1): Part {
    const files = approvals.flatMap((approval) => previewOf(approval).files);
    const file = files.find((one) => one.path === path);
    if (!file) throw new Error(`There is no file ${JSON.stringify(path)}. ${files.length ? `There is ${files.map((one) => JSON.stringify(one.path)).join(", ")}.` : "Nothing with one waits in this session any more."}`);
    if (from > file.text.length) throw new Error(`It ends before that: it has ${file.text.length} characters.`);
    const last = Math.min(file.text.length, from - 1 + PART);
    const seen = this.read.get(path) ?? 0;
    if (from - 1 <= seen) this.read.set(path, Math.max(seen, last));
    return { file, first: from, last };
  }

  /** What is still to be read of a call before it can be allowed. */
  unread(approval: Pick<WaitingApproval, "id" | "input">): WaitingFile[] {
    return previewOf(approval).files.filter(({ path, text }) => (this.read.get(path) ?? 0) < text.length);
  }
}
