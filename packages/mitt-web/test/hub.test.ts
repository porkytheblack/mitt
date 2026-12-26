import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { EventHub } from "../lib/hub";

/** The browser's end of a stream, which a test plays the other end of. */
class Stream {
  static readonly opened: Stream[] = [];
  onopen?: () => void;
  onmessage?: (message: { data: string }) => void;
  onerror?: () => void;
  closed = false;
  constructor(readonly url: string) {
    Stream.opened.push(this);
  }
  close(): void {
    this.closed = true;
  }
  says(sequence: number): void {
    this.onmessage?.({ data: JSON.stringify({ sequence, type: "run.started", data: {} }) });
  }
  /** Where it was asked to begin. */
  get after(): string | null {
    return new URL(this.url, "http://page").searchParams.get("after");
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const { fetch } = globalThis;
/** The daemon that answers now, and the number of its latest event; none when nothing answers. */
let daemon: { startedAt: string; latest: number } | undefined;
let hub: EventHub;
let heard: number[];
let resets: number;

const stream = () => Stream.opened.at(-1)!;

beforeEach(() => {
  Stream.opened.length = 0;
  daemon = { startedAt: "noon", latest: 40 };
  heard = [];
  resets = 0;
  hub = new EventHub(1);
  hub.subscribe(({ sequence }) => heard.push(sequence));
  hub.onReset(() => resets++);
  Object.assign(globalThis, {
    EventSource: Stream,
    fetch: async (address: string) =>
      daemon ? Response.json(address.endsWith("/daemon/info") ? { startedAt: daemon.startedAt } : [{ sequence: daemon.latest }]) : Response.json({ error: "Nothing answers." }, { status: 502 }),
  });
});

afterEach(() => {
  hub.stop();
  Object.assign(globalThis, { fetch, EventSource: undefined });
});

test("listens from now on, and after a break from where it was", async () => {
  await hub.start();
  assert.equal(stream().after, "40");
  stream().onopen?.();
  assert.equal(hub.status, "open");
  stream().says(41);
  stream().says(42);
  daemon!.latest = 45;
  stream().onerror?.();
  assert.equal(hub.status, "retrying");
  await settle();
  assert.deepEqual([Stream.opened.length, stream().after, Stream.opened[0]!.closed], [2, "42", true]);
  stream().says(42);
  stream().says(43);
  assert.deepEqual([heard, resets], [[41, 42, 43], 0]);
});

test("says when the daemon started again, whether or not its events go on from there", async () => {
  await hub.start();
  stream().says(41);
  daemon = { startedAt: "one", latest: 44 };
  stream().onerror?.();
  await settle();
  assert.deepEqual([stream().after, resets], ["41", 1]);
  daemon = { startedAt: "two", latest: 3 };
  stream().onerror?.();
  await settle();
  assert.deepEqual([stream().after, resets], ["3", 2]);
});

test("a daemon that isn't there yet is waited for, and doesn't tell all it ever did", async () => {
  daemon = undefined;
  await hub.start();
  await settle();
  assert.deepEqual([Stream.opened.length, hub.status], [0, "retrying"]);
  daemon = { startedAt: "noon", latest: 900 };
  await settle();
  assert.deepEqual([Stream.opened.length, stream().after, resets], [1, "900", 0]);
});

test("one that was stopped stays quiet", async () => {
  const started = hub.start();
  hub.stop();
  await started;
  assert.equal(Stream.opened.length, 0);
  await hub.start();
  const before = stream();
  hub.stop();
  before.onerror?.();
  await settle();
  assert.deepEqual([Stream.opened.length, before.closed], [1, true]);
});
