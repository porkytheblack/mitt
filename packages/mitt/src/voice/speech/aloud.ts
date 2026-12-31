/*
 * What of a model's text is to be heard. On a call that goes through parts
 * the model writes, and only what it puts in <speech> is spoken: what it
 * notes to itself, and that it would rather say nothing, stay with it.
 */

const OPENS = /<speech(?:\s[^<>]*)?>/i;
const CLOSES = /<\/speech\s*>/i;
/** The beginning of a tag that may still become one of these. */
const HALF = /<(?:\/?s?|\/?sp|\/?spe|\/?spee|\/?speec|\/?speech(?:\s[^<>]*)?)$/i;

/** Hands on what is in <speech> as it comes in, whatever pieces it comes in. */
export class Aloud {
  private rest = "";
  private isInside = false;
  private hasOpened = false;

  /** Whether the model has said that something is to be heard. */
  get used(): boolean {
    return this.hasOpened;
  }

  /** What is to be spoken of it. Each part ends with a line of its own, since nothing more belongs to its last sentence. */
  push(piece: string): string {
    this.rest += piece;
    let spoken = "";
    for (;;) {
      const tag = (this.isInside ? CLOSES : OPENS).exec(this.rest);
      if (!tag) break;
      if (this.isInside) spoken += `${this.rest.slice(0, tag.index)}\n`;
      this.rest = this.rest.slice(tag.index + tag[0].length);
      this.isInside = !this.isInside;
      this.hasOpened = true;
    }
    const half = HALF.exec(this.rest)?.index ?? this.rest.length;
    if (this.isInside) spoken += this.rest.slice(0, half);
    this.rest = this.rest.slice(half);
    return spoken;
  }

  /** No more comes. A part that was never closed was said to its end. */
  end(): void {
    this.rest = "";
    this.isInside = false;
  }
}

export const aloud = (text: string): string => `<speech>${text}</speech>`;

/** What a text without <speech> would say, were it spoken: marks are left out, and what stands in notes. */
export const withoutTags = (text: string): string => text.replace(/<note>[^]*?(?:<\/note>|$)/gi, " ").replace(/<\/?[a-z][^<>]*>/gi, " ").trim();
