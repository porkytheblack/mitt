import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createTerminalClient, type TerminalObject } from "glove-terminals/client";
import type { EventHub } from "../lib/hub";
import { terminalFetch } from "../lib/terminals";
import type { MittEvent } from "../lib/types";

const URL_OF = "/daemon/terminals/one";
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const { fetch } = globalThis;

/** What the daemon has, how often it was asked for it, and with what. */
let terminal: TerminalObject;
let asked: string[];
let tell: (event: Partial<MittEvent>) => void;
let listeners: Set<(event: MittEvent) => void>;
let hub: EventHub;

const open = (revision: number, title: string): TerminalObject =>
  ({
    version: 1, id: "trm_1", url: URL_OF, status: "open", revision, expires_at: "2030-01-01T00:00:00.000Z", agent: {}, access: "full", answers: [],
    document: { title, tabs: [{ id: "a", label: "A", buttons: [{ id: "take", label: "Take it" }] }] }, links: { acts: `${URL_OF}/acts`, stream: `${URL_OF}/stream` },
  }) as unknown as TerminalObject;

beforeEach(() => {
  terminal = open(1, "Which one?");
  asked = [];
  listeners = new Set();
  tell = (event) => listeners.forEach((listener) => listener({ data: {}, ...event } as MittEvent));
  hub = { subscribe: (listener: (event: MittEvent) => void) => (listeners.add(listener), () => listeners.delete(listener)), onReset: () => () => undefined } as unknown as EventHub;
  Object.assign(globalThis, {
    location: new URL("http://page/mitt"),
    fetch: async (address: string, { headers = {} }: { headers?: Record<string, string> } = {}) => {
      asked.push(`${address} ${headers["x-mitt"]}`);
      const found = address === `/api/mitt${URL_OF}`;
      const answer = new Response(found ? JSON.stringify(terminal) : "", { status: found ? 200 : 404, headers: { "content-type": "application/vnd.glove.terminal+json" } });
      // As a browser says it.
      return Object.defineProperty(answer, "url", { value: new URL(address, "http://page").href });
    },
  });
});

afterEach(() => Object.assign(globalThis, { fetch, location: undefined }));

test("a terminal is read through the page's server, and again when the daemon says that it changed", async () => {
  const client = createTerminalClient({ url: URL_OF, fetch: terminalFetch(hub) });
  const leave = client.subscribe(() => undefined);
  await settle();
  assert.equal(client.getSnapshot().title, "Which one?");
  assert.deepEqual(new Set(asked), new Set([`/api/mitt${URL_OF} 1`]));

  await client.refresh();
  assert.equal(client.getSnapshot().state, "open", "read again where it was read before");

  const before = asked.length;
  terminal = open(2, "Which of these?");
  tell({ type: "terminal.changed", data: { id: "trm_other" } });
  tell({ type: "run.started", data: { id: "trm_1" } });
  await settle();
  assert.equal(asked.length, before);
  tell({ type: "agent.foundry.terminal.changed", data: { id: "trm_1" } });
  await settle();
  assert.equal(client.getSnapshot().title, "Which of these?");

  terminal = { ...open(3, "Which of these?"), status: "resolved", links: {} };
  tell({ type: "terminal.changed", data: { id: "trm_1" } });
  await settle();
  assert.equal(client.getSnapshot().state, "resolved");
  assert.equal(listeners.size, 0);
  leave();
});

test("one that isn't on the page any more is followed no longer, however often that happens", async () => {
  for (let times = 0; times < 5; times++) {
    const client = createTerminalClient({ url: URL_OF, fetch: terminalFetch(hub) });
    const leave = client.subscribe(() => undefined);
    await settle();
    assert.equal(listeners.size, 1, `the ${times + 1}. time`);
    leave();
    await settle();
    assert.equal(listeners.size, 0);
  }
});

test("its pictures come from the daemon, and nothing else on it is touched", async () => {
  const shown = open(1, "Two of them");
  terminal = { ...shown, document: { ...shown.document, tabs: [{ id: "a", label: "A", content: "See https://a.example/b.png", images: [{ url: "https://pictures.mitt.invalid/conv-1/0a.png", alt: "Fig" }] }] } } as unknown as TerminalObject;
  const client = createTerminalClient({ url: URL_OF, fetch: terminalFetch(hub) });
  const leave = client.subscribe(() => undefined);
  await settle();
  const [tab] = client.getSnapshot().tabs;
  assert.deepEqual(tab!.images, [{ url: "http://page/api/mitt/daemon/files/pictures.kept?threadId=conv-1&name=0a.png", alt: "Fig" }]);
  assert.equal(tab!.content, "See https://a.example/b.png");
  leave();
});
