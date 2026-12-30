import { isAbsolute } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import { readWhereabouts, type Whereabouts } from "./place.js";
import type { ZipEntry } from "./zip.js";

/** What a run hands over. One of `file`, `files`, `text`, `value` and `where` is what it is; the rest says what about it. */
export interface Delivery {
  readonly threadId: string;
  readonly runId: string;
  /** The tool call it comes from. */
  readonly callUid?: string;
  /** What to call it. A file is called what it is called, if nothing is said. */
  readonly name?: string;
  readonly title?: string;
  readonly note?: string;
  /** Which expected result it is, by name. */
  readonly expected?: string;
  /** Where it was, as clients show it: relative to the workspace, when it was in there. */
  readonly source?: string;
  /** A file, by its absolute path. It is copied as it is now. */
  readonly file?: string;
  /** The files of a folder, handed over as one zip. `folder` is the path it goes by. */
  readonly files?: ReadonlyArray<ZipEntry>;
  readonly folder?: string;
  /** The text of a file that is nowhere on disk. */
  readonly text?: string;
  /** Any JSON. */
  readonly value?: unknown;
  /** Something that is somewhere. The daemon takes the caller's word for it: it asks at none of the places. */
  readonly where?: Whereabouts;
}

const MAX_LINE = 200;
const MAX_NOTE = 1_000;
const MAX_NAME = 400;
const MAX_ENTRIES = 20_000;
const WAYS = ["file", "files", "text", "value", "where"] as const;

export function readDelivery(params: unknown): Delivery {
  const given = paramsOf("outputs.deliver", params);
  const text = (key: string, most: number): string | undefined => {
    const value = given[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !value.trim()) throw new InvalidRequestError(`outputs.deliver: "${key}" must be text.`);
    if (value.length > most) throw new InvalidRequestError(`outputs.deliver: "${key}" has at most ${most} characters.`);
    return value.trim();
  };
  const path = (key: "file" | "folder"): string | undefined => {
    const value = given[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !isAbsolute(value)) throw new InvalidRequestError(`outputs.deliver: "${key}" must be an absolute path.`);
    return value;
  };

  const ways = WAYS.filter((way) => given[way] !== undefined);
  if (ways.length !== 1) throw new InvalidRequestError(`outputs.deliver takes one of ${WAYS.map((way) => `"${way}"`).join(", ")}.`);
  if (given.text !== undefined && typeof given.text !== "string") throw new InvalidRequestError('outputs.deliver: "text" must be text.');
  const runId = text("runId", MAX_LINE);
  if (!runId) throw new InvalidRequestError('outputs.deliver: "runId" is required.');
  const folder = path("folder");
  if (given.files !== undefined && !folder) throw new InvalidRequestError('outputs.deliver: "files" come with the "folder" they are of.');
  const file = path("file");
  const [callUid, name, title, note, expected, source] = [text("callUid", MAX_LINE), text("name", MAX_NAME), text("title", MAX_LINE), text("note", MAX_NOTE), text("expected", MAX_LINE), text("source", 4_096)];
  return {
    threadId: threadIdOf(given.threadId),
    runId,
    ...(callUid ? { callUid } : {}),
    ...(name ? { name } : {}),
    ...(title ? { title } : {}),
    ...(note ? { note } : {}),
    ...(expected ? { expected } : {}),
    ...(source ? { source } : {}),
    ...(file ? { file } : {}),
    ...(given.files !== undefined ? { files: entriesOf(given.files), folder } : {}),
    ...(given.text !== undefined ? { text: given.text as string } : {}),
    ...(given.value !== undefined ? { value: given.value } : {}),
    ...(given.where !== undefined ? { where: readWhereabouts(given.where, "where") } : {}),
  };
}

function entriesOf(value: unknown): ZipEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENTRIES) throw new InvalidRequestError(`outputs.deliver: "files" must be a list of 1 to ${MAX_ENTRIES} files.`);
  return value.map((entry: Partial<ZipEntry> | null) => {
    const { name, path } = entry ?? {};
    // Whoever unpacks it must end up with files inside the folder they chose.
    const inside = typeof name === "string" && !name.includes("\\") && name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
    if (!inside || typeof path !== "string" || !isAbsolute(path)) throw new InvalidRequestError('outputs.deliver: each of "files" has a relative "name" and an absolute "path".');
    return { name, path };
  });
}
