import { readMessage, type FromCall, type ToCall } from "./messages";

// A call's line: sound both ways and the words beside it. When it breaks, the
// call goes on at the other end for a while, so the line is opened again
// until that has given up.

/** The parts of a WebSocket it uses, so a test can be the other end. */
export interface Socket {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

/** How a call came to its end. */
export type Ending =
  /** By a wish of either side, or because nobody said anything, or for too long. */
  | "ended"
  | "hung-up"
  | "idle"
  | "time"
  | "failed"
  /** The line broke and didn't come back. */
  | "lost"
  /** Another page has it now. */
  | "moved";

export interface LineEvents {
  message(message: FromCall): void;
  sound(pcm: ArrayBuffer): void;
  /** Whether it can be spoken over, now that this changed. */
  connected(connected: boolean): void;
  over(how: Ending): void;
}

/** The waits before it is opened again. The call at the other end waits half a minute in all. */
const WAITS = [250, 700, 1_500, 3_000, 4_000] as const;
const GIVE_UP_MS = 28_000;
/** Of the person's voice, no more than this waits for a slow line: half a second. What is older is of no use. */
const BEHIND = 16_000;
const OPEN = 1;
const MOVED = 4400;
const ENDINGS: ReadonlySet<string> = new Set<Ending>(["ended", "hung-up", "idle", "time", "failed"]);

export class Line {
  private socket: Socket | undefined;
  private brokeAt: number | undefined;
  private tries = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private done = false;

  constructor(
    private readonly url: string,
    private readonly events: LineEvents,
    private readonly dial: (url: string) => Socket = (at) => new WebSocket(at) as Socket,
    private readonly now: () => number = Date.now,
  ) {
    this.brokeAt = now();
    this.connect();
  }

  get up(): boolean {
    return this.socket?.readyState === OPEN;
  }

  private connect(): void {
    const socket = this.dial(this.url);
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      this.brokeAt = undefined;
      this.tries = 0;
      this.events.connected(true);
    };
    socket.onmessage = ({ data }) => {
      if (typeof data !== "string") return this.events.sound(data as ArrayBuffer);
      const message = readMessage(data);
      if (message) this.events.message(message);
    };
    socket.onclose = ({ code, reason }) => {
      if (this.done || this.socket !== socket) return;
      if (code === 1000) return this.finish(ENDINGS.has(reason) ? (reason as Ending) : "ended");
      if (code === MOVED) return this.finish("moved");
      this.broke();
    };
  }

  private broke(): void {
    if (this.brokeAt === undefined) {
      this.brokeAt = this.now();
      this.events.connected(false);
    }
    const wait = WAITS[Math.min(this.tries++, WAITS.length - 1)]!;
    if (this.now() + wait - this.brokeAt > GIVE_UP_MS) return this.finish("lost");
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.connect();
    }, wait);
  }

  /** The network is back: no need to wait for the next try. */
  hurry(): void {
    if (this.done || this.up || !this.retry) return;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.tries = 0;
    this.connect();
  }

  private finish(how: Ending): void {
    this.leave();
    this.events.over(how);
  }

  /** Whether it went out. What is typed can't be said into a broken line. */
  tell(message: ToCall): boolean {
    if (!this.up) return false;
    this.socket!.send(JSON.stringify(message));
    return true;
  }

  /** The person's voice. Nothing of it is kept for later. */
  speak(pcm: ArrayBuffer): void {
    if (this.up && this.socket!.bufferedAmount < BEHIND) this.socket!.send(pcm);
  }

  /** Lets go of it without a word: the call goes on for a while at the other end. */
  leave(): void {
    this.done = true;
    if (this.retry) clearTimeout(this.retry);
    const { socket } = this;
    this.socket = undefined;
    // Not 1000: that is what the call itself says when it is over.
    if (socket && socket.readyState <= OPEN) socket.close(4000, "away");
  }
}
