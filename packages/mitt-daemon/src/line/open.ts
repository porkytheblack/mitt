import type { Readable, Writable } from "node:stream";
import { HELLO, Line, LineLostError, type Channel } from "./line.mjs";

/** What the program at the other end says and hears. */
export interface LineEnds {
  readonly from: Readable;
  readonly to: Writable;
  /** What there is to know when it ends before a word was said, such as a container that isn't there. */
  readonly whyNot?: () => string | undefined | Promise<string | undefined>;
}

export interface OpenLineOptions {
  /** The other end asks something of this one. Default: nothing here is its to ask. */
  readonly opened?: (channel: Channel) => void;
  /** Most that a stream may have on its way. The other end has to know the same. */
  readonly windowBytes?: number;
  /** The largest frame that the other end may send. */
  readonly frameBytes?: number;
  /** How long the other end may take to say hello. A machine that has just been woken is slow. */
  readonly helloMs?: number;
}

export interface OpenLine {
  readonly line: Line;
  /** What the other end says of itself. */
  readonly about: Readonly<Record<string, unknown>>;
}

const HELLO_MS = 30_000;
/** Most that may come before the hello, and how much of it is told when there is none. */
const PREAMBLE_BYTES = 64 * 1024;
const TOLD_CHARS = 1_000;

const nothingToAsk = (channel: Channel): void => channel.close({ error: { message: "Nothing here is yours to ask." } });

/** Opens the line to a program that `programCommand` started: waits for it to say hello, and hears the rest as frames. */
export function openLine({ from, to, whyNot }: LineEnds, { opened = nothingToAsk, windowBytes, frameBytes, helloMs = HELLO_MS }: OpenLineOptions = {}): Promise<OpenLine> {
  return new Promise((resolve, reject) => {
    const line = new Line(to, { side: "home", opened, windowBytes, frameBytes });
    let before: Buffer | undefined = Buffer.alloc(0);
    const over = (why: string) => {
      clearTimeout(timer);
      before = undefined; // Whatever else it says is let go.
      const error = new LineLostError(why);
      line.lose(error);
      reject(error);
    };
    /** It ended. Before the hello, what it said instead tells more. */
    const ended = async () => {
      const said = before?.toString("utf8");
      const why = said === undefined ? undefined : (await whyNot?.()) || said;
      over(why?.trim().slice(-TOLD_CHARS) || "The line to the machine ended.");
    };
    const timer = setTimeout(() => over("The machine didn't answer in time."), helloMs);
    from.on("data", (bytes: Buffer) => {
      if (!before) return line.take(bytes);
      before = Buffer.concat([before, bytes]);
      const at = before.indexOf(HELLO);
      const end = at < 0 ? -1 : before.indexOf("\n", at);
      if (end < 0) {
        if (before.length > PREAMBLE_BYTES) over("The machine says something else than was expected.");
        return;
      }
      const about = aboutIn(before.toString("utf8", at + HELLO.length, end));
      if (!about) return over("The machine doesn't say what it is.");
      const rest = before.subarray(end + 1);
      before = undefined;
      clearTimeout(timer);
      resolve({ line, about });
      if (rest.length > 0) line.take(rest);
    });
    from.on("error", (error) => over(`The line to the machine broke: ${error.message}`));
    from.on("end", () => void ended());
    from.on("close", () => void ended());
  });
}

function aboutIn(text: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const about: unknown = JSON.parse(text);
    if (typeof about === "object" && about !== null) return about as Record<string, unknown>;
  } catch {
    // Said by whoever asked: it doesn't say what it is.
  }
  return undefined;
}
