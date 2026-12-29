// @ts-check
import { Readable, Writable } from "node:stream";

/*
 * One line between two computers and any number of channels on it, opened from
 * either side. A channel is one piece of work: it opens with what is asked,
 * carries messages and streams of bytes, and closes with the answer.
 *
 * A frame is its size (4 bytes), its kind (1), its channel (4) and what it
 * carries. No stream runs further ahead of its reader than the line's window
 * and half as much again: more is asked for while less than that half waits to
 * be read. So a slow reader holds up its own stream and no other.
 *
 * Neither side trusts the other: a frame that breaks the rules ends the line.
 */

/** With what is asked. */
const OPEN = 1;
/** With a message. */
const SAY = 2;
/** Bytes on one of the channel's streams, whose number comes first. */
const DATA = 3;
/** The end of a stream. */
const END = 4;
/** How many bytes more a stream may carry. */
const MORE = 5;
/** With the answer: `{ ok }` or `{ error }`. */
const CLOSE = 6;

/** Kind and channel. */
const HEAD_BYTES = 5;
/** Most bytes of data in one frame: a small answer never waits long behind a large file. */
const PIECE_BYTES = 64 * 1024;
/** What a stream may have on its way, unless both sides of a line settled on something else. Between here and a container there is so much in the way that less makes writing slow. */
const WINDOW_BYTES = 4 * 1024 * 1024;
/** The largest frame there is, unless less is settled on: the names in a very large folder. */
const LARGEST_FRAME_BYTES = 32 * 1024 * 1024;
/** Streams that one side may send in a channel: what a program says, and what it complains about. */
const MOST_STREAMS = 2;

/** Begins the first thing that the far end of a line says. What comes before it is a shell's or a container's talk, and what comes after it are frames. */
export const HELLO = "\0on the line, 1: ";

/** The hello of a program at the far end, with what there is to know of it. @param {object} about */
export const hello = (about) => `${HELLO}${JSON.stringify(about)}\n`;

export class LineLostError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "LineLostError";
    this.code = "ECONNRESET";
  }
}

export class Line {
  /** @type {Map<number, Channel>} */
  #channels = new Map();
  /** @type {Buffer[]} */
  #come = [];
  #comeBytes = 0;
  /** The size of the frame that is on its way; undefined between two. @type {number | undefined} */
  #frame;
  /** @type {Error | undefined} */
  #lost;
  #to;
  #opened;
  #next;
  #frameBytes;
  windowBytes;
  /** @type {(why: Error) => void} */
  #saysLost = () => undefined;
  /** Resolves with why, once the line is gone. @type {Promise<Error>} */
  lost = new Promise((resolve) => (this.#saysLost = resolve));

  /**
   * @param {import("node:stream").Writable} to What is written here arrives at the other side.
   * @param {{ readonly side: "home" | "away", readonly opened: (channel: Channel) => void, readonly windowBytes?: number | undefined, readonly frameBytes?: number | undefined }} options
   */
  constructor(to, { side, opened, windowBytes = WINDOW_BYTES, frameBytes = LARGEST_FRAME_BYTES }) {
    this.#to = to;
    this.#opened = opened;
    this.#frameBytes = frameBytes;
    this.windowBytes = windowBytes;
    // Each side numbers its own channels, so both can open one at the same moment.
    this.#next = side === "home" ? 1 : 2;
    to.on("error", (error) => this.lose(new LineLostError(`The line broke: ${error.message}`)));
  }

  /** Opens a channel for something. @param {object} asked */
  open(asked) {
    const channel = new Channel(this, this.#next, asked);
    this.#next += 2;
    if (this.#lost) channel.lose(this.#lost);
    else {
      this.#channels.set(channel.id, channel);
      this.tell(OPEN, channel.id, asked);
    }
    return channel;
  }

  /** What has come in from the other side. @param {Buffer} bytes */
  take(bytes) {
    if (this.#lost) return;
    this.#come.push(bytes);
    this.#comeBytes += bytes.length;
    try {
      while (!this.#lost) {
        if (this.#frame === undefined) {
          if (this.#comeBytes < 4) return;
          this.#frame = this.#cut(4).readUInt32BE(0);
          if (this.#frame < HEAD_BYTES || this.#frame > this.#frameBytes) throw new Error(`a frame of ${this.#frame} bytes`);
        }
        if (this.#comeBytes < this.#frame) return;
        const frame = this.#cut(this.#frame);
        this.#frame = undefined;
        this.#read(frame);
      }
    } catch (error) {
      this.lose(new LineLostError(`The other side doesn't keep to the rules of the line: ${error instanceof Error ? error.message : error}`));
    }
  }

  /** The line is gone, and with it every channel. @param {Error} why */
  lose(why) {
    if (this.#lost) return;
    this.#lost = why;
    this.#come = [];
    for (const channel of [...this.#channels.values()]) channel.lose(why);
    this.#channels.clear();
    this.#to.end();
    this.#saysLost(why);
  }

  /** @param {number} kind @param {number} channel @param {object} message */
  tell(kind, channel, message) {
    this.send(kind, channel, Buffer.from(JSON.stringify(message)));
  }

  /** @param {number} kind @param {number} channel @param {ReadonlyArray<Uint8Array>} carried */
  send(kind, channel, ...carried) {
    if (this.#lost) return;
    const head = Buffer.allocUnsafe(4 + HEAD_BYTES);
    head.writeUInt32BE(carried.reduce((size, part) => size + part.length, HEAD_BYTES), 0);
    head.writeUInt8(kind, 4);
    head.writeUInt32BE(channel, 5);
    this.#to.write(Buffer.concat([head, ...carried]));
  }

  /** @param {Channel} channel */
  forget(channel) {
    this.#channels.delete(channel.id);
  }

  /** @param {Buffer} frame */
  #read(frame) {
    const kind = frame.readUInt8(0);
    const id = frame.readUInt32BE(1);
    const carried = frame.subarray(HEAD_BYTES);
    if (kind === OPEN) {
      // The other side's numbers are the ones this side doesn't give out.
      if (id % 2 === this.#next % 2 || this.#channels.has(id)) throw new Error(`channel ${id} isn't its to open`);
      const channel = new Channel(this, id, JSON.parse(carried.toString("utf8")));
      this.#channels.set(id, channel);
      this.#opened(channel);
      return;
    }
    // One that is closed on this side may have had something on its way.
    this.#channels.get(id)?.read(kind, carried);
  }

  /** The next bytes that came. @param {number} size */
  #cut(size) {
    let first = /** @type {Buffer} */ (this.#come[0]);
    if (first.length < size) {
      first = Buffer.concat(this.#come, this.#comeBytes);
      this.#come = [first];
    }
    if (first.length === size) this.#come.shift();
    else this.#come[0] = first.subarray(size);
    this.#comeBytes -= size;
    return first.subarray(0, size);
  }
}

/** One piece of work on a line. */
export class Channel {
  /** @type {Map<number, { push(bytes: Buffer): void, end(): void, readonly stream: Readable }>} */
  #in = new Map();
  /** @type {Map<number, { more(bytes: number): void, readonly stream: Writable }>} */
  #out = new Map();
  #over = false;
  /** What went wrong, when it is over because of that. @type {Error | undefined} */
  #why;
  #line;
  /** @type {(answer: any) => void} */
  #answered = () => undefined;
  /** @type {(why: Error) => void} */
  #failed = () => undefined;
  /** The other side closed it: resolves with its answer, rejects with its error, or when the line is lost. @type {Promise<any>} */
  closed = new Promise((resolve, reject) => {
    this.#answered = resolve;
    this.#failed = reject;
  });
  /** What the other side says while the channel is open. @type {(message: any) => void} */
  said = () => undefined;

  /**
   * @param {Line} line
   * @param {number} id
   * @param {any} asked What it was opened for.
   */
  constructor(line, id, asked) {
    this.#line = line;
    this.id = id;
    this.asked = asked;
    // Whoever cares looks at it. Nobody having looked is no reason to stop the process.
    this.closed.catch(() => undefined);
  }

  /** @param {object} message */
  say(message) {
    if (!this.#over) this.#line.tell(SAY, this.id, message);
  }

  /** Closes the channel with the answer to what it was opened for. @param {{ ok?: unknown, error?: { message: string, code?: string } }} answer */
  close(answer) {
    if (this.#over) return;
    this.#line.tell(CLOSE, this.id, answer);
    this.#line.forget(this);
    this.#finish();
  }

  /** Whoever opened it wants no answer any more: the other side stops what it does for it. @param {Error} why */
  giveUp(why) {
    if (this.#over) return;
    this.#line.tell(CLOSE, this.id, {});
    this.#line.forget(this);
    this.lose(why);
  }

  /** The line is lost. @param {Error} why */
  lose(why) {
    if (this.#over) return;
    this.#finish(why);
    this.#failed(why);
  }

  /** What the other side sends on a stream. @param {number} stream @returns {Readable} */
  readable(stream) {
    const incoming = this.#incoming(stream);
    if (this.#over) this.#cutOff(incoming);
    return incoming.stream;
  }

  /** Where to write what the other side is to read from a stream. @param {number} stream @returns {Writable} */
  writable(stream) {
    let credit = this.#line.windowBytes;
    /** @type {(() => void) | undefined} */
    let waiting;
    const sink = new Writable({
      highWaterMark: PIECE_BYTES,
      write: (/** @type {Buffer} */ chunk, _encoding, done) => {
        const go = () => {
          while (chunk.length > 0 && credit > 0) {
            const piece = chunk.subarray(0, Math.min(chunk.length, credit, PIECE_BYTES));
            credit -= piece.length;
            this.#line.send(DATA, this.id, Buffer.of(stream), piece);
            chunk = chunk.subarray(piece.length);
          }
          waiting = chunk.length > 0 ? go : undefined;
          if (!waiting) done();
        };
        go();
      },
      final: (done) => {
        this.#line.send(END, this.id, Buffer.of(stream));
        done();
      },
    });
    sink.on("error", () => undefined);
    if (this.#over) sink.destroy();
    this.#out.set(stream, {
      stream: sink,
      more: (bytes) => {
        credit += bytes;
        waiting?.();
      },
    });
    return sink;
  }

  /** What arrived for this channel. @param {number} kind @param {Buffer} carried */
  read(kind, carried) {
    if (kind === SAY) this.said(JSON.parse(carried.toString("utf8")));
    else if (kind === DATA) this.#incoming(carried.readUInt8(0)).push(carried.subarray(1));
    else if (kind === END) this.#incoming(carried.readUInt8(0)).end();
    else if (kind === MORE) this.#out.get(carried.readUInt8(0))?.more(carried.readUInt32BE(1));
    else if (kind === CLOSE) {
      const { ok, error } = JSON.parse(carried.toString("utf8"));
      const why = error && Object.assign(new Error(String(error.message)), typeof error.code === "string" ? { code: error.code } : {});
      this.#line.forget(this);
      this.#finish(why);
      if (why) this.#failed(why);
      else this.#answered(ok);
    } else throw new Error(`a frame of kind ${kind}`);
  }

  /** @param {number} stream */
  #incoming(stream) {
    const known = this.#in.get(stream);
    if (known) return known;
    if (this.#in.size >= MOST_STREAMS) throw new Error("too many streams in one channel");
    const { windowBytes } = this.#line;
    /** Bytes that came since the other side was last told it may send more. */
    let unpaid = 0;
    const pay = () => {
      if (unpaid === 0 || this.#over) return;
      const paid = Buffer.allocUnsafe(5);
      paid.writeUInt8(stream, 0);
      paid.writeUInt32BE(unpaid, 1);
      unpaid = 0;
      this.#line.send(MORE, this.id, paid);
    };
    const readable = new Readable({
      highWaterMark: windowBytes / 2,
      // Asked for whenever there is room for more, which is when what came before has been read.
      read: () => {
        if (unpaid >= windowBytes / 4) pay();
      },
      destroy: (error, done) => {
        pay();
        done(error);
      },
    });
    readable.on("error", () => undefined);
    const incoming = {
      stream: readable,
      push: (/** @type {Buffer} */ bytes) => {
        unpaid += bytes.length;
        if (unpaid > windowBytes) throw new Error("more bytes than there is room for");
        // Nobody reads it any more: let the other side get to its end.
        if (readable.destroyed) pay();
        else readable.push(bytes);
      },
      end: () => void readable.push(null),
    };
    this.#in.set(stream, incoming);
    return incoming;
  }

  /** @param {Error} [why] */
  #finish(why) {
    this.#over = true;
    this.#why = why;
    for (const { stream } of this.#out.values()) stream.destroy();
    for (const incoming of this.#in.values()) this.#cutOff(incoming);
  }

  /** Nothing more comes on a stream: it ends, or breaks when the channel did. @param {{ end(): void, readonly stream: Readable }} incoming */
  #cutOff({ stream, end }) {
    if (this.#why) stream.destroy(this.#why);
    else if (!stream.destroyed && !stream.readableEnded) end();
  }
}
