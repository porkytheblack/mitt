/** A text, or how it begins when it is longer than `most` characters. */
export function cut(text: string, most: number): string {
  // Half of a pair of surrogates is no character.
  return text.length > most ? `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;
}

/** A number of bytes, in words: `820 bytes`, `34 KB`, `1.2 MB`. */
export const sizeOf = (bytes: number): string =>
  bytes < 1_000 ? `${bytes} bytes` : bytes < 1_000_000 ? `${Math.round(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** A number of things, in words: `1 file`, `3 files`. */
export const counted = (number: number, what: string): string => `${number} ${what}${number === 1 ? "" : "s"}`;

/** Quotes a word only when a shell would split or expand it, so a command line reads as typed. */
export const shellQuote = (word: string): string => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** Characters that do something rather than show something: a terminal's commands, and those that turn the order of letters around. */
const COMMANDS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A text from elsewhere (a daemon, a model, a file's name) as it may be shown: only its letters, lines and tabs. */
export const plain = (text: string): string => text.replace(COMMANDS, "");

const MAX_NAME = 80;

/** A name from elsewhere as it may be shown: on one line, and no longer than names are. */
export const plainName = (name: string): string => cut(plain(name).replace(/\s+/g, " ").trim(), MAX_NAME);
