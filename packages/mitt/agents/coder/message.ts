import type { ContentPart } from "glove-core";
import type { FoundryMessageInput } from "glove-foundry";
import { ATTACHMENT_TAG, HANDED_OVER_TAG, NOTE_TAG, asTyped, commandMark } from "../../src/protocol.js";

/*
 * The person's message, as Mitt reads it: what they typed, apart from the
 * files a client sent with it, what another session handed over and the notes
 * Mitt adds.
 */

/** With something in it, or closed at once: an attachment kept as a file only says where it is. */
const BESIDE = new RegExp(`<(${ATTACHMENT_TAG}|${HANDED_OVER_TAG}|${NOTE_TAG})(?:\\s+[\\w-]+="[^"]*")*\\s*(?:/>|>[\\s\\S]*?</\\1>)`, "g");

const partsOf = (input: FoundryMessageInput): ReadonlyArray<ContentPart> => (typeof input === "string" ? [{ type: "text", text: input }] : input);

/** A file a client sent as a part of its own is that file to the end, even if it says it ends sooner. */
const isFile = (input: FoundryMessageInput, { text }: ContentPart): boolean => typeof input !== "string" && text?.startsWith(`<${ATTACHMENT_TAG} `) === true;

const textsOf = (parts: ReadonlyArray<ContentPart>): string[] => parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []));

/** All the text of a message. */
export const textOf = (input: FoundryMessageInput): string => textsOf(partsOf(input)).join("\n");

/** The words the person typed: a file they attached, or what a hook said, isn't theirs to be taken at its word. */
export const ownWords = (input: FoundryMessageInput): string =>
  textsOf(partsOf(input).filter((part) => !isFile(input, part))).map((text) => text.replace(BESIDE, " ")).join("\n");

/** Changes a message where the person typed it, and leaves what stands beside their words as it is. */
function inOwnWords(input: FoundryMessageInput, change: (words: string) => string): FoundryMessageInput {
  if (typeof input === "string") return betweenFiles(input, change);
  return input.map((part) => (part.type === "text" && part.text && !isFile(input, part) ? { ...part, text: betweenFiles(part.text, change) } : part));
}

function betweenFiles(text: string, change: (words: string) => string): string {
  let done = 0;
  let all = "";
  for (const { 0: beside, index } of text.matchAll(BESIDE)) {
    all += change(text.slice(done, index)) + beside;
    done = index + beside.length;
  }
  return all + change(text.slice(done));
}

/** `/name` or `/plugin:name` at the start of a word: an opening bracket may stand before it, and punctuation after. */
const COMMAND = /(^|[\s(])\/((?:[A-Za-z0-9][\w.-]*:)?[A-Za-z][\w-]*)(?=[.,;:!?)\]}'"]*(?:\s|$))/g;

/** The message with a mark where a `/name` it runs stood, and the names it runs, each once. */
export function withCommands(input: FoundryMessageInput, names: { has(name: string): boolean }): { readonly input: FoundryMessageInput; readonly runs: ReadonlyArray<string> } {
  const runs = new Set<string>();
  const marked = inOwnWords(input, (words) =>
    words.replace(COMMAND, (whole, before: string, name: string) => {
      if (!names.has(name)) return whole;
      runs.add(name);
      return `${before}${commandMark(name)}`;
    }));
  return { input: marked, runs: [...runs] };
}

/** What a command or skill is given to work with: the words after its mark. The model reads the whole message besides. */
export function argumentsOf(words: string, name: string): string {
  const [, ...after] = words.split(commandMark(name));
  return asTyped(after.join(commandMark(name)))
    // The comma or bracket it was written before.
    .replace(/^[.,;:!?)\]}'"]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The message with notes of Mitt's after it. */
export function withNotes(input: FoundryMessageInput, notes: ReadonlyArray<string>): FoundryMessageInput {
  if (notes.length === 0) return input;
  const added = notes.join("\n\n");
  const part: ContentPart = { type: "text", text: added };
  return typeof input === "string" ? `${input}\n\n${added}` : [...input, part];
}
