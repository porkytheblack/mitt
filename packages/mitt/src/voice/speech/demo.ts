import type { Ears, EarEvents, Mouth, MouthEvents, Utterance } from "./cascade.js";
import { LINE_RATE, loudness, msOf, samplesFor } from "./sound.js";

/*
 * Ears and a mouth that need no service, for tests and for trying the page:
 * whatever is said to them, they hear their next line, and they speak in a
 * soft tone that takes as long as the words would.
 */

/** What the person is heard to say, in this order, over and over. The agent's own lines are in demo-scripts.ts. */
export const DEMO_LINES = [
  "Hi, can you hear me?",
  "What are my sessions at?",
  "Ask Mitt to plan my trip to Rome.",
  "No, wait, I meant to Milan.",
  "That's all, goodbye.",
] as const;

const A_VOICE = 500;
const QUIET_MS = 500;
/** It takes a person about this long to say a word. */
const WORD_MS = 220;

/** Hears a line as long as there is sound, word by word, and all of it once it is quiet. */
export class DemoEars implements Ears {
  private events: EarEvents | undefined;
  private next = 0;
  private loudMs = 0;
  private quietMs = 0;
  private told = 0;

  constructor(private readonly lines: ReadonlyArray<string> = DEMO_LINES) {}

  async open(events: EarEvents): Promise<void> {
    this.events = events;
  }

  hear(pcm: Int16Array): void {
    const ms = msOf(pcm.length);
    if (loudness(pcm) > A_VOICE) {
      this.loudMs += ms;
      this.quietMs = 0;
    } else this.quietMs += ms;
    const words = this.lines[this.next % this.lines.length]!.split(" ");
    const heard = Math.min(words.length, Math.floor(this.loudMs / WORD_MS));
    if (heard > this.told) {
      this.told = heard;
      this.events?.partial(words.slice(0, heard).join(" "));
    }
    if (this.told === 0 || this.quietMs < QUIET_MS) return;
    this.next++;
    this.loudMs = this.told = 0;
    this.events?.final(words.join(" "));
  }

  async close(): Promise<void> {
    this.events = undefined;
  }
}

const CHAR_MS = 60;
const PIECE_MS = 100;
/** It speaks so many times faster than it is heard, as the real ones do. */
const AHEAD = 8;
const TONE_HZ = 220;
const VOLUME = 1_500;

export class DemoMouth implements Mouth {
  begin(events: MouthEvents): Utterance {
    let work: Promise<void> = new Promise((resolve) => setTimeout(resolve, 80));
    let isCut = false;
    return {
      say(sentence) {
        work = work.then(async () => {
          for (let ms = 0; ms < sentence.length * CHAR_MS && !isCut; ms += PIECE_MS) {
            events.sound(tone(ms));
            await new Promise((resolve) => setTimeout(resolve, PIECE_MS / AHEAD));
          }
        });
      },
      end: () => void work.then(() => isCut || events.done()),
      cut: () => void (isCut = true),
    };
  }
}

/** A piece of it, which goes up and down as speech does. */
function tone(from: number): Int16Array {
  const start = samplesFor(from);
  return Int16Array.from({ length: samplesFor(PIECE_MS) }, (_, index) => {
    const seconds = (start + index) / LINE_RATE;
    return Math.round(VOLUME * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * seconds)) * Math.sin(2 * Math.PI * TONE_HZ * seconds));
  });
}
