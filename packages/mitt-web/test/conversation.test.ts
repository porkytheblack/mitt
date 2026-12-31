import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Attachment } from "../lib/attachments";
import { ConversationController, type SessionStart, type Unsent } from "../lib/conversation";
import type { EventHub } from "../lib/hub";
import { noticeLine } from "../lib/notices";
import type { ListedSession, MittEvent, Run, StoredMessage } from "../lib/types";

type Stored = Pick<StoredMessage, "sender" | "text">;

const NOTES = [{ id: "a", original: new File(["hi\n"], "notes.md"), name: "notes.md", kind: "text", bytes: 3, parts: [{ type: "text", text: '<attachment name="notes.md">\nhi\n</attachment>' }] }] satisfies Attachment[];

/** The daemon as the page's calls see it: one session, whose runs a test moves along by hand. */
class Daemon {
  readonly stopped: string[] = [];
  readonly transcript: Stored[] = [];
  /** What was sent into the work, by event id. */
  readonly injected: string[] = [];
  /** What was sent into the work and nothing has read, and what was taken back of it. */
  readonly unread = new Map<string, unknown>();
  readonly runs = new Map<string, Run>();
  /** The sessions that were made, by title. */
  readonly made: string[] = [];
  /** What it was asked to hand on from other sessions. */
  readonly handedOn: unknown[] = [];
  /** Refuses the calls that match, as a daemon that can't be reached does. */
  refuses: RegExp | undefined;
  /** What is sent into work finds none, and begins a run. */
  wakes = false;
  /** What happens between a stop's request and its answer. */
  stopping: () => void = () => undefined;
  private readonly followers = new Map<string, (event: MittEvent) => void>();
  private readonly events = new Map<string, MittEvent[]>();
  private sequence = 0;

  readonly hub = {
    followRun: (id: string, receive: (event: MittEvent) => void) => {
      this.followers.set(id, receive);
      return () => this.followers.delete(id);
    },
  } as unknown as EventHub;

  /** A run in the session's line, for a message sent there. */
  add(message: unknown, source = "direct"): Run {
    const run: Run = { id: `r${this.runs.size + 1}`, status: "pending", conversationId: "s1", createdAt: String(this.runs.size), input: { message, source: { kind: source } } };
    this.runs.set(run.id, run);
    return run;
  }

  emit(runId: string, type: string, data: Record<string, unknown> = {}): void {
    const event = { id: String(++this.sequence), sequence: this.sequence, runId, type, timestamp: "2026-12-25T10:00:00.000Z", data } as MittEvent;
    this.events.set(runId, [...(this.events.get(runId) ?? []), event]);
    this.followers.get(runId)?.(event);
  }

  start(runId: string): void {
    this.runs.set(runId, { ...this.runs.get(runId)!, status: "running" });
    this.emit(runId, "run.started");
  }

  /** It has its message, which is in the transcript from then on. */
  reads(runId: string): void {
    this.transcript.push({ sender: "user", text: String(this.runs.get(runId)!.input!.message) });
    this.emit(runId, "agent.turn_start");
  }

  says(runId: string, text: string): void {
    this.emit(runId, "agent.text_delta", { text, request_id: runId });
  }

  end(runId: string, status: "completed" | "cancelled" | "failed", error?: string): void {
    this.runs.set(runId, { ...this.runs.get(runId)!, status, ...(error ? { error } : {}) });
    this.emit(runId, `run.${status}`, error ? { error } : {});
  }

  readonly fetch = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const path = new URL(address, "http://page").pathname.replace("/api/mitt", "");
    const call = `${init.method ?? "GET"} ${path}`;
    if (call === "POST /daemon/app/results.handOn") this.handedOn.push((JSON.parse(String(init.body)) as { params: unknown }).params);
    if (this.refuses?.test(call)) return Response.json({ error: "No." }, { status: 500 });
    return Response.json(this.answer(call, JSON.parse(typeof init.body === "string" ? init.body : "{}")));
  };

  private answer(call: string, body: { message?: unknown; run?: string; event?: string | { id: string; content: unknown }; root?: string; title?: string; about?: string }): unknown {
    const [, id, events] = /^GET \/(?:api|v1)\/runs\/(\w+)(\/events)?$/.exec(call) ?? [];
    if (id) return events ? this.events.get(id) ?? [] : this.runs.get(id);
    switch (call) {
      case "GET /api/conversations/s1/messages": return { messages: this.transcript };
      case "GET /daemon/threads/s1/runs": return [...this.runs.values()].map(({ input, ...run }) => ({ ...run, message: input?.message }));
      case "POST /api/conversations/s1/messages": return this.add(body.message);
      case "POST /api/events": {
        const { id, content } = body.event as { id: string; content: unknown };
        this.injected.push(id);
        this.unread.set(id, content);
        return { messageId: id, ...(this.wakes ? { runId: this.add(content, "agent-message").id } : {}) };
      }
      case "POST /daemon/app/results.handOn": return { result: { beside: [HANDED_OVER] } };
      case "POST /daemon/folders": return { id: "p1", name: "fix-the-sum", root: `/made/${body.about}`, made: true };
      case "POST /daemon/instances": return { id: "p1", name: "shop", root: body.root };
      case "POST /daemon/instances/p1/threads":
        this.made.push(body.title!);
        return { id: "s1", instanceId: "p1", title: body.title };
      case "POST /daemon/threads/s1/take-back": return this.takeBack(body as { run?: string; event?: string });
      case "POST /daemon/threads/s1/stop":
        this.stopped.push(call);
        this.stopping();
        return { stopped: true };
      default: return call.startsWith("GET") ? [] : {};
    }
  }

  private takeBack({ run, event }: { run?: string; event?: string }): unknown {
    if (run) {
      if (this.runs.get(run)?.status !== "pending") return { taken: false };
      this.emit(run, "message.taken-back", { conversationId: "s1" });
      this.end(run, "cancelled");
      return { taken: true, message: this.runs.get(run)!.input!.message };
    }
    if (!this.unread.has(event!)) return { taken: false };
    const message = this.unread.get(event!);
    this.unread.delete(event!);
    this.emit("r1", "message.taken-back", { conversationId: "s1", messageId: event });
    return { taken: true, message };
  }
}

/** Long enough for the page to have asked and been answered, and for a hidden tab's events. */
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const applied = () => settle(300);
/** What tells an agent of another session's result. */
const HANDED_OVER = '<handed-over result="shop" version="2" session="s0">\nIt is live.\n</handed-over>';
const { fetch } = globalThis;
let daemon: Daemon;
let unsent: Unsent[];
let talk: ConversationController;

/** The thread in short: the person's words, `<` for what Mitt says, `!` for notes and notices, and what a message waits for. */
const thread = () => talk.getState().items.flatMap((item) => {
  if (item.kind === "user") return [`${item.text}${item.queued ? " (queued)" : item.joining !== undefined ? " (joining)" : item.left !== undefined ? " (left)" : ""}`];
  if (item.kind === "notice") return [`! ${noticeLine(item.notice).verb}`];
  return item.kind === "text" ? [`< ${item.text}`] : item.kind === "note" ? [`! ${item.text}`] : [];
});
const back = () => unsent.map(({ text }) => text);

async function open(): Promise<void> {
  talk = new ConversationController({ projectId: "p1", sessionId: "s1" }, daemon.hub, { onCreated: () => undefined, onSettled: () => undefined, onUnsent: (message) => unsent.push(message) });
  await settle();
}

beforeEach(() => {
  daemon = new Daemon();
  unsent = [];
  // A tab in the background: events are applied on a timer.
  Object.assign(globalThis, { fetch: daemon.fetch, document: { hidden: true, addEventListener: () => undefined, removeEventListener: () => undefined } });
});

afterEach(() => {
  talk.dispose();
  Object.assign(globalThis, { fetch, document: undefined });
});

/** At work on "Fix the sum", with something said already. */
async function atWork(): Promise<void> {
  daemon.add("Fix the sum");
  daemon.start("r1");
  daemon.reads("r1");
  await open();
  daemon.says("r1", "Looking ");
  await applied();
  assert.deepEqual(thread(), ["Fix the sum", "< Looking "]);
}

describe("a message that Mitt hasn't read", () => {
  const keyOf = (text: string) => talk.getState().items.find((item) => item.kind === "user" && item.text === text)!.key;

  test("comes back to the box to be changed, the last one first, and the work goes on", async () => {
    await atWork();
    assert.equal(talk.recall(), false, "there is none");
    await talk.send("Then the changelog", "build", { after: true });
    await talk.send("Use reduce", "build", { attachments: NOTES });
    assert.equal(talk.recall(), true);
    await applied();
    assert.equal(talk.recall(), true);
    await applied();
    assert.deepEqual(unsent, [{ text: "Then the changelog", files: [] }, { text: "Use reduce", files: NOTES }]);
    assert.deepEqual(thread(), ["Fix the sum", "< Looking "], "and nothing is said to be stopped");
    assert.equal(talk.getState().running, true);
    assert.equal(talk.recall(), false);
  });

  test("goes for good when it is deleted", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    await talk.send("Use reduce", "build");
    await talk.withdraw(keyOf("Then the changelog"), false);
    await talk.withdraw(keyOf("Use reduce"), false);
    await applied();
    assert.deepEqual([thread(), back()], [["Fix the sum", "< Looking "], []]);
    daemon.end("r1", "completed");
    await applied();
    assert.deepEqual([thread(), back()], [["Fix the sum"], []]);
  });

  test("stays when it was read just before", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    daemon.unread.clear();
    await talk.withdraw(keyOf("Use reduce"), true);
    assert.deepEqual([thread(), back()], [["Fix the sum", "< Looking ", "Use reduce (joining)", "! Too late to take that back: Mitt is reading it."], []]);
    await talk.send("Then the changelog", "build", { after: true });
    daemon.runs.set("r2", { ...daemon.runs.get("r2")!, status: "running" });
    await talk.withdraw(keyOf("Then the changelog"), false);
    assert.ok(thread().includes("Then the changelog (queued)"));
    daemon.end("r2", "cancelled");
    await settle();
    assert.deepEqual(back(), ["Then the changelog"], "a stop gives it back as ever");
  });

  test("stays when the daemon can't be asked", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    daemon.refuses = /take-back/;
    await talk.withdraw(keyOf("Then the changelog"), false);
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Then the changelog (queued)", "! Couldn't take it back: No."]);
  });

  test("is waited for while it is being sent", async () => {
    await atWork();
    const sent = talk.send("Use reduce", "build");
    await talk.withdraw(keyOf("Use reduce"), true);
    await sent;
    assert.deepEqual([thread(), back(), daemon.unread.size], [["Fix the sum", "< Looking "], ["Use reduce"], 0]);
  });

  test("leaves the thread when it was taken back elsewhere, and isn't put in this page's box", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    await talk.send("Use reduce", "build");
    await daemon.fetch("/api/mitt/daemon/threads/s1/take-back", { method: "POST", body: JSON.stringify({ event: daemon.injected[0] }) });
    await daemon.fetch("/api/mitt/daemon/threads/s1/take-back", { method: "POST", body: JSON.stringify({ run: "r2" }) });
    await applied();
    assert.deepEqual([thread(), back()], [["Fix the sum", "< Looking "], []]);
  });

  test("from elsewhere comes back whole, and says when its files don't", async () => {
    await atWork();
    const whole = `Use reduce, ${"and take care. ".repeat(20)}`.trim();
    daemon.unread.set("m-far", `${whole}\n\n<attachment name="notes.md">\nhi\n</attachment>`);
    daemon.emit("r1", "agent.event_received", { id: "m-far", source: "mitt:person", disposition: "queued", preview: whole.slice(0, 60) });
    await applied();
    assert.equal(talk.recall(), true);
    await applied();
    assert.deepEqual([back(), thread().at(-1)], [[whole], "! Only its words came back. Add its files again."]);
  });
});

describe("messages while Mitt works", () => {
  test("stay below what it goes on to say, which stays in one piece", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    await talk.send("Use reduce", "build");
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Use reduce (joining)", "Then the changelog (queued)"]);
    daemon.says("r1", "at ");
    await applied();
    daemon.says("r1", "it.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking at it.", "Use reduce (joining)", "Then the changelog (queued)"]);
    // Once it has read one, what it does goes below that.
    daemon.emit("r1", "agent.event_injected", { ids: daemon.injected });
    daemon.says("r1", "With reduce, then.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking at it.", "Use reduce", "< With reduce, then.", "Then the changelog (queued)"]);
  });

  test("one that is in line waits no longer once its run begins", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    daemon.end("r1", "completed");
    daemon.start("r2");
    daemon.reads("r2");
    daemon.says("r2", "On it.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Then the changelog", "< On it."]);
  });

  test("one that came too late for the work starts the next, and stays where it is", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    daemon.end("r1", "completed");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "Use reduce (joining)"], "the transcript doesn't have it yet");
    talk.adopt(daemon.add("Use reduce", "agent-message"));
    await settle();
    daemon.start("r2");
    daemon.says("r2", "With reduce, then.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "Use reduce", "< With reduce, then."]);
  });

  test("one of only files is no different, and is told from what the transcript has", async () => {
    await atWork();
    await talk.send("", "build", { attachments: NOTES });
    daemon.end("r1", "completed");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", " (joining)"]);
    daemon.transcript.push({ sender: "user", text: '<attachment name="notes.md">\nhi\n</attachment>' });
    await talk.load();
    assert.deepEqual(thread(), ["Fix the sum", ""], "read, and nobody said so here");
  });

  test("one that says what was said before is still one more", async () => {
    await atWork();
    await talk.send("Fix the sum", "build");
    daemon.end("r1", "completed");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "Fix the sum (joining)"]);
  });

  test("two that came too late start one run together", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    await talk.send("And a test", "build");
    daemon.end("r1", "completed");
    talk.adopt(daemon.add("Use reduce\n\nAnd a test", "agent-message"));
    await settle();
    daemon.start("r2");
    daemon.emit("r2", "agent.event_injected", { ids: daemon.injected });
    daemon.says("r2", "Both.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Use reduce", "And a test", "< Both."]);
  });
});

describe("a run from elsewhere", () => {
  test("has its message in the thread, files and all, and is in line only behind other work", async () => {
    await open();
    talk.adopt(daemon.add('What is this?\n<attachment name="lamp.stl" path="/x/lamp.stl" bytes="2048" />'));
    await settle();
    assert.deepEqual(thread(), ["What is this?"]);
    const [said] = talk.getState().items;
    assert.deepEqual(said?.kind === "user" && said.attachments?.map(({ name }) => name), ["lamp.stl"]);
    daemon.start("r1");
    talk.adopt(daemon.add("And this?"));
    await settle();
    assert.deepEqual(thread(), ["What is this?", "And this? (queued)"]);
  });

  test("says the same as the one before, and is a message of its own", async () => {
    await atWork();
    daemon.transcript.push({ sender: "agent", text: "Looking at it." });
    daemon.end("r1", "completed");
    await settle();
    talk.adopt(daemon.add("Fix the sum"));
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking at it.", "Fix the sum"]);
  });

  test("makes the notes about what happened last old", async () => {
    await atWork();
    daemon.end("r1", "cancelled");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "! Stopped."]);
    talk.adopt(daemon.add("Try again"));
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "Try again"]);
  });

  test("a message sent into the work from elsewhere is there as it comes in, and one from here only once", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    const received = (id: string, preview: string, source = "mitt:person") => daemon.emit("r1", "agent.event_received", { id, source, disposition: "queued", preview });
    received(daemon.injected[0]!, "Use reduce");
    received("m-elsewhere", 'And a test <attachment name="sum.md" path="/x/sum.md" bytes="9" /> <attachment name="lam…');
    received("t-1", "A job is done.", "somewhere:else");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Use reduce (joining)", "And a test  … (joining)"]);
    daemon.emit("r1", "agent.event_injected", { ids: ["m-elsewhere", ...daemon.injected] });
    daemon.end("r1", "cancelled");
    await settle();
    assert.deepEqual(unsent, []);
  });

  test("a late message with files, from another page, has them in the thread", async () => {
    await open();
    const parts = [{ type: "text", text: "Like this" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }];
    talk.adopt(daemon.add(JSON.stringify(parts), "agent-message"));
    await settle();
    const [said] = talk.getState().items;
    assert.deepEqual(said?.kind === "user" && [said.text, said.images], ["Like this", ["data:image/png;base64,AAAA"]]);
  });
});

describe("work that can't reach its model", () => {
  const waits = (data: Record<string, unknown> = {}) => daemon.emit("r1", "agent.mitt.model.wait", data);

  test("says what it waits for until it has it back, also on a page that comes later", async () => {
    await atWork();
    waits({ trouble: "busy", delayMs: 4_000, error: "503" });
    await applied();
    const wait = { runId: "r1", trouble: "busy", until: Date.parse("2026-12-25T10:00:04.000Z") };
    assert.deepEqual(talk.getState().wait, wait);
    talk.dispose();
    await open();
    await applied();
    assert.deepEqual(talk.getState().wait, wait);
    waits();
    await applied();
    assert.equal(talk.getState().wait, undefined);
  });

  test("waits no longer once its run is over", async () => {
    await atWork();
    waits({ trouble: "offline", delayMs: 1_000 });
    await applied();
    daemon.end("r1", "cancelled");
    await settle();
    assert.equal(talk.getState().wait, undefined);
  });

  test("tries at once when asked to", async () => {
    await atWork();
    waits({ trouble: "offline", delayMs: 60_000 });
    await applied();
    await talk.again();
    assert.deepEqual([daemon.injected.length, talk.getState().wait?.until, daemon.runs.size], [1, 0, 1]);
  });
});

describe("work that was cut off", () => {
  const cut = "Station lease expired and all attempts were exhausted";
  const said = "! This computer slept while Mitt worked, which cut the work off.";
  const note = () => talk.getState().items.find((item) => item.kind === "note");

  test("goes on when asked to, with nothing said again", async () => {
    await atWork();
    daemon.end("r1", "failed", cut);
    await settle();
    assert.deepEqual([thread(), note()?.again], [["Fix the sum", said], true]);
    daemon.wakes = true;
    await talk.again();
    assert.deepEqual(thread(), ["Fix the sum"]);
    daemon.start("r2");
    daemon.says("r2", "Where was I?");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Where was I?"]);
  });

  test("says so on a page that comes later, until something came after it", async () => {
    await atWork();
    talk.dispose();
    for (const stopped of ["The daemon stopped while this ran.", "Foundry stopped while this run was at work."]) {
      daemon.end("r1", "failed", stopped);
      await open();
      assert.deepEqual([thread(), note()?.again], [["Fix the sum", "! Mitt was stopped while it worked, which cut the work off."], true]);
      talk.dispose();
    }
    daemon.end(daemon.add("Go on").id, "completed");
    await open();
    assert.deepEqual(thread(), ["Fix the sum"]);
  });

  test("before it read its message has nothing to go on with: that is in the composer again", async () => {
    await open();
    await talk.send("Fix the sum", "build");
    daemon.start("r1");
    daemon.end("r1", "failed", cut);
    await settle();
    assert.deepEqual([thread(), note()?.again, back()], [[said], undefined, ["Fix the sum"]]);
    talk.dispose();
    await open();
    assert.deepEqual([thread(), note()?.again], [[said], undefined]);
  });

  test("says when it can't be asked to go on", async () => {
    await atWork();
    daemon.end("r1", "failed", cut);
    await settle();
    daemon.refuses = /\/api\/events/;
    await talk.again();
    assert.deepEqual(thread(), ["Fix the sum", "! Couldn't try again: No."]);
  });
});

describe("a message a hook refuses", () => {
  const refuse = (runId: string, messageId?: string) => daemon.emit(runId, "agent.mitt.prompt.blocked", { reason: "no deploys from here", ...(messageId ? { messageId } : {}) });

  test("stays with why, while the work it was sent into goes on", async () => {
    await atWork();
    await talk.send("Deploy it", "build");
    await talk.send("Test it", "build");
    refuse("r1", daemon.injected[0]);
    daemon.emit("r1", "agent.event_injected", { ids: [daemon.injected[1]] });
    daemon.says("r1", "Testing.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "Deploy it", "! Blocked by a hook", "Test it", "< Testing."]);
    daemon.emit("r1", "agent.mitt.hook.halted", { reason: "enough" });
    daemon.transcript.push({ sender: "user", text: "Test it" });
    daemon.end("r1", "completed");
    await settle();
    // Halted by a hook: that stays with the run's turn, where the thread shows it.
    assert.deepEqual(thread(), ["Fix the sum", "Test it", "Deploy it", "! Blocked by a hook"]);
    assert.deepEqual([talk.getState().notices.map(({ notice }) => notice.kind), back()], [["hook-halted"], []]);
  });

  test("that began a run stays with all its run reported", async () => {
    await open();
    await talk.send("Deploy it", "build");
    daemon.start("r1");
    daemon.emit("r1", "agent.mitt.kit.problem", { kit: "gone", problem: "There is no such kit." });
    refuse("r1");
    daemon.end("r1", "completed");
    await settle();
    assert.deepEqual([thread(), talk.getState().notices], [["Deploy it", "! Not the kit you chose", "! Blocked by a hook"], []]);
  });

  test("stays with why through the run that what was sent right after it begins", async () => {
    await open();
    await talk.send("Deploy it", "build");
    daemon.start("r1");
    await talk.send("Use reduce", "build");
    refuse("r1");
    daemon.end("r1", "completed");
    talk.adopt(daemon.add("Use reduce", "agent-message"));
    await settle();
    daemon.start("r2");
    daemon.emit("r2", "agent.event_injected", { ids: daemon.injected });
    daemon.says("r2", "With reduce, then.");
    await applied();
    assert.deepEqual(thread(), ["Deploy it", "! Blocked by a hook", "Use reduce", "< With reduce, then."]);
    daemon.transcript.push({ sender: "user", text: "Use reduce" });
    daemon.end("r2", "completed");
    await settle();
    assert.deepEqual(thread(), ["Use reduce", "Deploy it", "! Blocked by a hook"]);
    await talk.send("Go on", "build");
    assert.deepEqual(thread(), ["Use reduce", "Go on"], "a new message makes it old");
  });

  test("that came too late for the work and began the next run is no different", async () => {
    await atWork();
    await talk.send("Deploy it", "build");
    daemon.end("r1", "completed");
    await settle();
    const next = daemon.add("Deploy it", "agent-message");
    talk.adopt(next);
    await settle();
    daemon.start(next.id);
    refuse(next.id, daemon.injected[0]);
    daemon.end(next.id, "completed");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "Deploy it", "! Blocked by a hook"]);
  });
});

describe("stopping a session", () => {
  test("gives back what it hadn't read, sent into the work or in line behind it", async () => {
    await atWork();
    await talk.send("Use reduce", "build", { attachments: NOTES });
    await talk.send("Then the changelog", "build", { after: true });
    // One in line would start as the one ahead of it ends, so the last goes first.
    daemon.stopping = () => ["r2", "r1"].forEach((id) => daemon.end(id, "cancelled"));
    await talk.stop();
    await settle();
    assert.equal(daemon.stopped.length, 1);
    assert.deepEqual(back(), ["Then the changelog", "Use reduce"]);
    assert.deepEqual(unsent[1]?.files, NOTES);
    assert.deepEqual([thread(), talk.getState().running], [["Fix the sum", "! Stopped."], false]);
  });

  test("keeps what it had read by then", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    daemon.stopping = () => {
      daemon.emit("r1", "agent.event_injected", { ids: daemon.injected });
      daemon.end("r1", "cancelled");
    };
    await talk.stop();
    await settle();
    assert.deepEqual(unsent, []);
  });

  test("before it has begun gives the message back", async () => {
    await open();
    await talk.send("Fix the sum", "build");
    daemon.stopping = () => daemon.end("r1", "cancelled");
    await talk.stop();
    await settle();
    assert.deepEqual([back(), thread()], [["Fix the sum"], ["! Stopped."]]);
  });

  test("by somebody else gives back what was written here, and only that", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    talk.adopt(daemon.add("From the terminal"));
    await settle();
    daemon.end("r2", "cancelled");
    daemon.end("r1", "cancelled");
    await settle();
    assert.deepEqual([back(), thread()], [["Use reduce"], ["Fix the sum", "! Stopped."]]);
  });

  test("takes back what it asked at once, or asks again when it can't", async () => {
    await atWork();
    daemon.emit("r1", "agent.foundry.approval.requested", { id: "a1", runId: "r1", conversationId: "s1", toolName: "bash", toolInput: { command: "git push" }, status: "pending" });
    await applied();
    const asked = () => talk.getState().items.flatMap((item) => (item.kind === "tool" ? [item.approval?.status] : []));
    assert.deepEqual([asked(), talk.getState().waiting], [["pending"], true]);
    daemon.refuses = /stop$/;
    const stopping = talk.stop();
    assert.deepEqual([asked(), talk.getState().waiting], [["cancelled"], false]);
    await stopping;
    assert.deepEqual([asked(), talk.getState().waiting], [["pending"], true]);
  });

  test("says so when it can't", async () => {
    await atWork();
    daemon.refuses = /stop$/;
    await talk.stop();
    assert.deepEqual(thread(), ["Fix the sum", "< Looking ", "! Couldn't stop: No."]);
    assert.equal(talk.getState().running, true);
  });
});

describe("the first message, given no folder", () => {
  test("has one made, called after it, and what is written next goes there too", async () => {
    const created: ListedSession[] = [];
    const page = new ConversationController(null, daemon.hub, { onCreated: (session) => created.push(session), onSettled: () => undefined, onUnsent: () => undefined });
    const start: SessionStart = { workspace: "project" };
    await Promise.all([page.send("Build a lamp shop", "build", { start }), page.send("In blue", "build", { start })]);
    assert.deepEqual(created.map(({ instance }) => instance), [{ id: "p1", name: "fix-the-sum", root: "/made/Build a lamp shop", made: true }]);
    assert.deepEqual([daemon.made, daemon.runs.size], [["Build a lamp shop"], 2]);
    page.dispose();
  });
});

describe("the first message of a session that carries on from another's result", () => {
  const start: SessionStart = { workspace: "project", from: [{ session: "s0", result: "ab12", version: 2, title: "The lamp shop" }] };
  const words = () => [...daemon.runs.values()].map(({ input }) => input!.message);
  const chips = () => talk.getState().items.flatMap((item) => (item.kind === "user" ? (item.attachments ?? []) : []));

  beforeEach(() => {
    talk = new ConversationController(null, daemon.hub, { onCreated: () => undefined, onSettled: () => undefined, onUnsent: (message) => unsent.push(message) });
  });

  test("takes it along, and the next ones don't", async () => {
    await Promise.all([talk.send("Add a contact form", "build", { start }), talk.send("In blue", "build")]);
    assert.deepEqual(daemon.handedOn, [{ threadId: "s1", from: [{ session: "s0", result: "ab12", version: 2 }] }]);
    assert.deepEqual(words(), [[{ type: "text", text: "Add a contact form" }, { type: "text", text: HANDED_OVER }], "In blue"]);
    assert.deepEqual(chips(), [{ name: "The lamp shop", about: "From another session", elsewhere: true }]);
  });

  test("leaves it to the next one when it didn't arrive", async () => {
    daemon.refuses = /results\.handOn$/;
    await talk.send("Add a contact form", "build", { start });
    assert.deepEqual([unsent.map(({ text }) => text), words()], [["Add a contact form"], []]);
    daemon.refuses = undefined;
    await talk.send("Add a contact form", "build");
    assert.deepEqual(words(), [[{ type: "text", text: "Add a contact form" }, { type: "text", text: HANDED_OVER }]]);
    assert.equal(chips().length, 1);
  });
});

describe("the first message", () => {
  let arrive: (root: string) => void;
  let fail: (error: Error) => void;
  let start: SessionStart;

  /** A page for a new session, in a project that is still on its way. */
  beforeEach(() => {
    talk = new ConversationController(null, daemon.hub, { onCreated: () => undefined, onSettled: () => undefined, onUnsent: (message) => unsent.push(message) });
    const root = new Promise<string>((resolve, reject) => ([arrive, fail] = [resolve, reject]));
    start = { root, workspace: "sandbox" };
  });

  test("makes the session once its project is here, and what was written meanwhile goes after it", async () => {
    const sent = [talk.send("Fix the sum", "build", { start }), talk.send("And the product", "build", { start })];
    await settle();
    assert.deepEqual([daemon.made, thread()], [[], ["Fix the sum", "And the product (queued)"]]);
    arrive("/home/ada/Mitt/acme/shop");
    await Promise.all(sent);
    assert.deepEqual(daemon.made, ["Fix the sum"]);
    assert.deepEqual([...daemon.runs.values()].map(({ input }) => input!.message), ["Fix the sum", "And the product"]);
    daemon.start("r1");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "And the product (queued)"]);
  });

  test("goes on when the person has gone elsewhere meanwhile", async () => {
    const sent = [talk.send("Fix the sum", "build", { start }), talk.send("And the product", "build", { start })];
    talk.dispose();
    arrive("/home/ada/Mitt/acme/shop");
    await Promise.all(sent);
    assert.deepEqual([daemon.made, daemon.runs.size], [["Fix the sum"], 2]);
  });

  test("comes back with what was written after it when its project can't be had, and may be sent again", async () => {
    const sent = [talk.send("Fix the sum", "build", { start }), talk.send("And the product", "build", { start })];
    fail(new Error("acme/shop isn't there any more."));
    await Promise.all(sent);
    assert.deepEqual([back(), thread()], [["Fix the sum\n\nAnd the product"], ["! Couldn't send: acme/shop isn't there any more."]]);
    await talk.send("Fix the sum", "build", { start: { root: "/work/sum", workspace: "project" } });
    assert.deepEqual([daemon.made, thread()], [["Fix the sum"], ["Fix the sum"]]);
  });

  test("comes back without a word when the person gave its project up", async () => {
    const sent = talk.send("Fix the sum", "build", { start });
    fail(new DOMException("acme/shop was given up.", "AbortError"));
    await sent;
    assert.deepEqual([back(), thread()], [["Fix the sum"], []]);
  });
});

describe("a message that doesn't get through", () => {
  test("stays in the thread while it is being sent, whatever is read meanwhile, and comes back when that fails", async () => {
    await open();
    const answer = daemon.fetch;
    let fail = () => {};
    globalThis.fetch = (async (address: string, init?: RequestInit) => {
      if (init?.method !== "POST") return answer(address, init);
      await new Promise<void>((resolve) => (fail = resolve));
      return Response.json({ error: "Gone." }, { status: 502 });
    }) as typeof fetch;
    const sent = talk.send("Fix the sum", "build");
    await settle();
    await talk.load();
    assert.deepEqual(thread(), ["Fix the sum"]);
    fail();
    await sent;
    assert.deepEqual([back(), thread()], [["Fix the sum"], ["! Couldn't send: Gone."]]);
  });

  test("comes back when it can't be sent", async () => {
    await open();
    daemon.refuses = /^POST/;
    await talk.send("Fix the sum", "build");
    assert.deepEqual([back(), thread()], [["Fix the sum"], ["! Couldn't send: No."]]);
  });

  test("comes back when its run fails before it was read", async () => {
    await open();
    await talk.send("Fix the sum", "build");
    daemon.start("r1");
    daemon.end("r1", "failed", "There is no model.");
    await settle();
    assert.deepEqual([back(), thread()], [["Fix the sum"], ["! The run failed: There is no model."]]);
  });

  test("is left for the next run, whoever begins it, when it came too late for the work and its own run failed", async () => {
    await atWork();
    await talk.send("Use reduce", "build");
    await talk.send("And a test", "build");
    daemon.end("r1", "completed");
    talk.adopt(daemon.add("Use reduce\n\nAnd a test", "agent-message"));
    await settle();
    daemon.start("r2");
    daemon.end("r2", "failed", "There is no model.");
    await settle();
    assert.deepEqual([back(), thread()], [[], ["Fix the sum", "! The run failed: There is no model.", "Use reduce (left)", "And a test (left)"]]);

    await talk.send("Go on", "build");
    daemon.start("r3");
    daemon.transcript.push({ sender: "user", text: "Use reduce\n\nAnd a test" });
    daemon.emit("r3", "agent.event_injected", { ids: daemon.injected });
    daemon.reads("r3");
    daemon.says("r3", "All three.");
    await applied();
    assert.deepEqual(thread(), ["Fix the sum", "Use reduce", "And a test", "Go on", "< All three."]);
    daemon.end("r3", "completed");
    await settle();
    assert.deepEqual(thread(), ["Fix the sum", "Use reduce\n\nAnd a test", "Go on"], "as the transcript has it");
  });

  test("comes back when the daemon stopped before its turn; the work is over then", async () => {
    await atWork();
    await talk.send("Then the changelog", "build", { after: true });
    // It has started again: its record says how they ended, no event does.
    for (const [id, run] of daemon.runs) daemon.runs.set(id, { ...run, status: "failed", error: "The daemon stopped." });
    await talk.load();
    assert.deepEqual([back(), thread(), talk.getState().running], [["Then the changelog"], ["Fix the sum", "! The run failed: The daemon stopped."], false]);
  });
});
