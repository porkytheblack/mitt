import type { MittEvent } from "../../lib/types";

/** What each call answers, from its params: a method by its whole name, anything else by the last part of its path. One that throws is refused. */
export type Answers = Record<string, (params: Record<string, unknown>) => unknown>;

/** The daemon as the page's calls see it: what was asked, and the news it tells. */
export class StandInDaemon {
  readonly asked: string[] = [];
  /** Holds answers back until it is let go. Each is as things were when it was asked for. */
  hold: Promise<void> | undefined;
  private readonly listeners = new Set<(event: MittEvent) => void>();
  private readonly resets = new Set<() => void>();

  constructor(private readonly answers: Answers) {}

  readonly hub = {
    subscribe: (listen: (event: MittEvent) => void) => {
      this.listeners.add(listen);
      return () => void this.listeners.delete(listen);
    },
    onReset: (listen: () => void) => {
      this.resets.add(listen);
      return () => void this.resets.delete(listen);
    },
  };

  get isFollowed(): boolean {
    return this.listeners.size + this.resets.size > 0;
  }

  tell(type: string, data: Record<string, unknown>): void {
    for (const listen of this.listeners) listen({ id: "1", sequence: 1, type, timestamp: "", data } as MittEvent);
  }

  comesBack(): void {
    for (const listen of this.resets) listen();
  }

  readonly fetch = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname } = new URL(address, "http://page");
    const name = pathname.split("/").at(-1)!;
    const isMethod = pathname.includes("/daemon/call/");
    const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown>;
    this.asked.push(name);
    let answer: Response;
    try {
      const result = this.answers[name]!(isMethod ? (body.params as Record<string, unknown>) : body);
      answer = Response.json(isMethod ? { result } : result);
    } catch (error) {
      answer = Response.json({ error: (error as Error).message }, { status: error instanceof Unreachable ? 502 : 500 });
    }
    await this.hold;
    return answer;
  };
}

/** What the web server says in the daemon's place when that isn't there. */
export class Unreachable extends Error {
  constructor() {
    super("The daemon isn't running.");
  }
}

/** Long enough for what was asked to be answered, and heard. */
export const settle = (ms = 5) => new Promise<void>((resolve) => setTimeout(resolve, ms));
