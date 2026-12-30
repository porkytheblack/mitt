// The sound of a call, in the browser's own audio thread, where a busy page
// can't make it stutter: what the microphone hears, cut into pieces for the
// line, and what comes down the line, played one piece after the other. Plain
// JavaScript in one file, because the browser loads it there as it is; the
// classes are apart from it so a test can run them.

/** What goes over the line: one voice, 16-bit, this many samples a second. */
export const LINE_RATE = 16_000;
/** Of the microphone, a piece this long goes at a time: 20 ms. */
export const PIECE = 320;
/** What comes in uneven waits this long before it is heard, so one that is late leaves no hole. */
const LEAD_MS = 90;
/** Nothing begins or ends at once: a jump in the sound is heard as a click. */
const RAMP_MS = 4;

/** How loud these are, 0 to 1, as the mean of their squares has it. */
export function loudnessOf(samples) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/** Sound at the page's rate, made ready for the line. */
export class ToLine {
  /** @param {number} rate the page's samples a second */
  constructor(rate) {
    this.step = rate / LINE_RATE;
    this.piece = new Float32Array(PIECE);
    this.filled = 0;
    // Of the sample being made: what went into it, and how much there is still to go.
    this.sum = 0;
    this.left = this.step;
  }

  /** Answers the pieces that got full. Each sample is the mean of those it stands for. */
  push(samples) {
    const full = [];
    for (const sample of samples) {
      let part = 1;
      while (part > 0) {
        const taken = Math.min(part, this.left);
        this.sum += sample * taken;
        this.left -= taken;
        part -= taken;
        if (this.left > 1e-9) continue;
        this.piece[this.filled++] = this.sum / this.step;
        this.sum = 0;
        this.left = this.step;
        if (this.filled < PIECE) continue;
        this.filled = 0;
        full.push({ level: loudnessOf(this.piece), pcm: Int16Array.from(this.piece, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32_767)) });
      }
    }
    return full;
  }
}

/** Sound from the line, held a moment and then played without a hole for as long as there is more. */
export class Playout {
  /** @param {number} rate the page's samples a second */
  constructor(rate) {
    this.step = LINE_RATE / rate;
    this.lead = (LINE_RATE * LEAD_MS) / 1000;
    this.ramp = Math.round((rate * RAMP_MS) / 1000);
    this.pieces = [];
    /** Samples that are still to be heard, and how far into the first piece it is. */
    this.waiting = 0;
    this.at = 0;
    this.going = false;
    /** How long the first of them has waited, in the line's samples. */
    this.waited = 0;
    this.gain = 0;
    this.last = 0;
    /** Set when it is to stop: what is left fades within this many. */
    this.fading = 0;
  }

  push(pcm) {
    if (!pcm.length) return;
    // What comes after it was told to stop is new.
    if (this.fading) this.drop();
    this.pieces.push(pcm);
    this.waiting += pcm.length;
  }

  /** Stops at once, whatever there is still to say. */
  clear() {
    if (this.going) this.fading = this.ramp;
    else this.drop();
  }

  drop() {
    this.pieces = [];
    this.waiting = this.at = this.waited = this.fading = 0;
    this.going = false;
  }

  /** Fills `out` with what comes next, or with silence. */
  pull(out) {
    if (!this.going && this.waiting) {
      this.going = this.waiting >= this.lead || this.waited >= this.lead;
      this.waited += out.length * this.step;
      this.gain = 0;
    }
    for (let index = 0; index < out.length; index++) {
      if (!this.going) {
        // From where it was, down to nothing.
        this.last *= 0.94;
        out[index] = Math.abs(this.last) < 1e-4 ? 0 : this.last;
        continue;
      }
      const share = this.fading ? this.fading / this.ramp : 1;
      this.gain = Math.min(1, this.gain + 1 / this.ramp);
      this.last = out[index] = this.next() * this.gain * share;
      if ((this.fading && --this.fading === 0) || this.waiting <= 0) this.drop();
    }
    return out;
  }

  next() {
    const piece = this.pieces[0];
    const index = Math.floor(this.at);
    const after = index + 1 < piece.length ? piece[index + 1] : (this.pieces[1]?.[0] ?? piece[index]);
    const value = piece[index] + (after - piece[index]) * (this.at - index);
    this.at += this.step;
    this.waiting -= this.step;
    while (this.pieces.length && this.at >= this.pieces[0].length) this.at -= this.pieces.shift().length;
    if (!this.pieces.length) this.waiting = 0;
    return value / 32_768;
  }
}

// ── In the audio thread ─────────────────────────────────────────────────────

if (typeof registerProcessor === "function") {
  /** Ends when the page says so; until then the browser keeps it. */
  class Processor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.on = true;
      this.port.onmessage = ({ data }) => {
        if (data === "end") this.on = false;
        else this.told(data);
      };
    }
    told() {}
  }

  registerProcessor(
    "mitt-hears",
    class extends Processor {
      line = new ToLine(sampleRate);
      silence = new Float32Array(128);
      process([input]) {
        // Without a microphone it hears silence: the other end counts on steady sound.
        for (const { pcm, level } of this.line.push(input[0] ?? this.silence)) this.port.postMessage({ pcm: pcm.buffer, level }, [pcm.buffer]);
        return this.on;
      }
    },
  );

  registerProcessor(
    "mitt-says",
    class extends Processor {
      playout = new Playout(sampleRate);
      sum = 0;
      blocks = 0;
      was = false;
      told(data) {
        if (data === "clear") this.playout.clear();
        else this.playout.push(new Int16Array(data));
      }
      process(_, [output]) {
        const block = this.playout.pull(output[0]);
        for (const other of output.slice(1)) other.set(block);
        const { going } = this.playout;
        this.sum += loudnessOf(block) ** 2;
        // About fifty times a second while it plays, once when that is over, and nothing in between.
        if (going !== this.was || (going && ++this.blocks * block.length >= sampleRate / 50)) {
          this.port.postMessage({ going, level: going ? Math.sqrt(this.sum / Math.max(1, this.blocks)) : 0 });
          this.sum = this.blocks = 0;
        }
        this.was = going;
        return this.on;
      }
    },
  );
}
