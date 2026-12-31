/*
 * What is said, as text: whether somebody means to speak, and how much of
 * what the agent said was heard.
 */

/** Sounds people make while they listen. They go on listening. */
const NODS = new Set(["mm", "mmm", "mhm", "mmhm", "hm", "hmm", "uh", "uhm", "um", "uhhuh", "huh", "ah", "oh", "eh", "er", "yeah", "yep", "yup", "yes", "ok", "okay", "right", "sure", "aha", "ja", "si", "sì", "oui"]);

const plain = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Whether these are words for the agent, and not a nod or a noise while it speaks. */
export const isMeant = (text: string): boolean =>
  // What a transcript says of sounds, `(laughs)`, isn't said.
  text.replace(/\([^)]*\)|\[[^\]]*\]|\*[^*]*\*/g, " ").split(/\s+/).map(plain).some((word) => word.length > 0 && !NODS.has(word));

/** How much is said in a second, about, where nothing better is known. */
const CHARS_A_SECOND = 15;

/** The part of a text that was heard, up to a whole word. `share`: of the sound of all of it, or undefined when more of that would have come. */
export function heardOf(text: string, { share, ms }: { readonly share?: number; readonly ms: number }): string {
  const chars = Math.round(share === undefined ? (ms / 1_000) * CHARS_A_SECOND : share * text.length);
  if (chars >= text.length) return text.trim();
  const cut = text.slice(0, chars);
  return /\s/.test(text[chars] ?? " ") ? cut.trim() : cut.replace(/\S*$/, "").trim();
}

const ENDS = /(?<=[.?!…:;](?:["'”’)*_]*))\s+|(?<=[。！？])|\n+/u;

/** A text that comes in pieces, by the sentence: each once it is whole. The point in 3.5 ends none. */
export class Sentences {
  private rest = "";

  push(piece: string): string[] {
    const parts = (this.rest + piece).split(ENDS);
    this.rest = parts.pop() ?? "";
    return parts.map((part) => part.trim()).filter(Boolean);
  }

  /** What is left when no more comes. */
  end(): string {
    const { rest } = this;
    this.rest = "";
    return rest.trim();
  }
}

/** Marks that are for the eye alone. */
export const forEars = (text: string): string => text.replace(/[*_`#]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*[-•]\s+/gm, "").trim();
