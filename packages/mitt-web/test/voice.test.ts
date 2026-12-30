import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { GLOVES } from "../lib/mitt/gloves";
import { paint } from "../lib/savers/field";
import { Level, loudOf } from "../lib/voice/levels";
import { Line, type Ending, type LineEvents, type Socket } from "../lib/voice/line";
import { readMessage, type FromCall } from "../lib/voice/messages";
import { Scene, SCENE, type Sounds } from "../lib/voice/scene";
import { ended, hear, lineChanged, NEW_TALK, type Talk } from "../lib/voice/talk";

// ── What is said over the line ──────────────────────────────────────────────

test("a message is believed when it has what it must have", () => {
  assert.deepEqual(readMessage('{"t":"state","state":"thinking"}'), { t: "state", state: "thinking" });
  assert.deepEqual(readMessage('{"t":"speech","turnId":3,"text":"Hi"}'), { t: "speech", turnId: 3, text: "Hi" });
  for (const odd of ["", "null", "[]", '{"t":"state"}', '{"t":"terminal","call":{}}', '{"t":"constructor"}', '{"t":"speech","turnId":"3","text":"a"}', '{"t":"speech","turnId":3}']) assert.equal(readMessage(odd), undefined, odd);
});

const talkOf = (messages: ReadonlyArray<FromCall>, from: Talk = NEW_TALK): Talk => {
  let next = 0;
  return messages.reduce((talk, message) => hear(talk, message, () => `k${next++}`), from);
};
const words = ({ captions }: Talk) => captions.map(({ who, text, open, cut }) => `${who}: ${text}${open ? "…" : ""}${cut ? " ✂" : ""}`);

test("what the person says grows while it is heard, and is one line in the end", () => {
  const hearing: FromCall[] = [{ t: "ready" }, { t: "hearing", text: "What's" }, { t: "hearing", text: "What's on" }];
  assert.deepEqual(words(talkOf(hearing)), ["you: What's on…"]);
  assert.deepEqual(words(talkOf([...hearing, { t: "utterance", text: "What's on today?" }])), ["you: What's on today?"]);
});

test("its words come in pieces of a turn, and the turn is one line", () => {
  const talk = talkOf([{ t: "ready" }, { t: "utterance", text: "Hello" }, { t: "speech", turnId: 1, text: "Hi, " }, { t: "speech", turnId: 1, text: "there." }]);
  assert.deepEqual(words(talk), ["you: Hello", "it: Hi, there.…"]);
  assert.deepEqual(words(talkOf([{ t: "speech_end", turnId: 1 }], talk)), ["you: Hello", "it: Hi, there."]);
});

test("the person can talk while it talks: only `clear` is an interruption", () => {
  const both = talkOf([{ t: "ready" }, { t: "state", state: "speaking" }, { t: "speech", turnId: 1, text: "The report " }, { t: "hearing", text: "uh huh" }, { t: "speech", turnId: 1, text: "is in." }]);
  assert.deepEqual(words(both), ["it: The report is in.…", "you: uh huh…"]);
  assert.equal(both.state, "speaking");
  assert.deepEqual(words(talkOf([{ t: "clear" }], both)), ["it: The report is in. ✂", "you: uh huh…"]);
});

test("word from the agent stands before what the voice is making of it", () => {
  const told: FromCall[] = [{ t: "ready" }, { t: "speech", turnId: 1, text: "I'll ask." }, { t: "speech_end", turnId: 1 }, { t: "speech", turnId: 2, text: "It says that" }, { t: "mitt", phase: "told", text: "Ordered." }, { t: "speech", turnId: 2, text: " it's ordered." }];
  assert.deepEqual(words(talkOf(told)), ["it: I'll ask.", "mitt: Ordered.", "it: It says that it's ordered.…"]);
  assert.deepEqual(words(talkOf([...told, { t: "speech_end", turnId: 2 }, { t: "mitt", phase: "told", text: "Shipped." }])).at(-1), "mitt: Shipped.");
});

test("it knows what is open with the agent behind it, and which tools are at work", () => {
  let talk = talkOf([{ t: "ready" }, { t: "tool", name: "ask_mitt", phase: "start" }, { t: "mitt", phase: "asked", text: "Find the invoice" }, { t: "tool", name: "web_search", phase: "start" }]);
  assert.deepEqual([talk.asked, talk.tools], [true, ["web_search"]]);
  talk = talkOf([{ t: "tool", name: "web_search", phase: "error" }, { t: "mitt", phase: "told", text: "It is from May." }], talk);
  assert.deepEqual([talk.asked, talk.tools, words(talk).at(-1)], [false, [], "mitt: It is from May."]);
});

test("a broken line is away, not over, and only a few lines are kept", () => {
  const talk = talkOf([{ t: "ready" }, ...Array.from({ length: 20 }, (_, index): FromCall => ({ t: "utterance", text: `${index}` }))]);
  assert.equal(talk.captions.length, 6);
  assert.equal(lineChanged(talk, false).stage, "away");
  assert.equal(talkOf([{ t: "ready" }], lineChanged(talk, false)).stage, "on");
  assert.equal(lineChanged(NEW_TALK, false).stage, "calling");
  assert.deepEqual([ended(talk, "idle").stage, ended(talk, "idle").how], ["over", "idle"]);
});

// ── The line ────────────────────────────────────────────────────────────────

class Wire implements Socket {
  binaryType = "";
  readyState = 0;
  bufferedAmount = 0;
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  readonly sent: Array<string | ArrayBuffer> = [];
  closed: number | undefined;
  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }
  close(code?: number) {
    this.readyState = 3;
    this.closed = code;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop(code: number, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

function dialled() {
  const wires: Wire[] = [];
  const seen: string[] = [];
  const events: LineEvents = {
    message: ({ t }) => seen.push(t),
    sound: (pcm) => seen.push(`sound ${pcm.byteLength}`),
    connected: (up) => seen.push(up ? "up" : "down"),
    over: (how: Ending) => seen.push(`over: ${how}`),
  };
  const line = new Line("ws://x/voice/1", events, () => {
    const wire = new Wire();
    wires.push(wire);
    return wire;
  });
  return { line, wires, seen };
}

test("a line that breaks is opened again, and a call that is over isn't", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { line, wires, seen } = dialled();
    wires[0]!.open();
    wires[0]!.onmessage?.({ data: '{"t":"ready"}' });
    wires[0]!.onmessage?.({ data: new ArrayBuffer(640) });
    line.speak(new ArrayBuffer(640));
    wires[0]!.drop(1006);
    assert.equal(line.tell({ t: "say", text: "hello?" }), false);
    line.speak(new ArrayBuffer(640));
    mock.timers.tick(300);
    wires[1]!.open();
    assert.equal(line.tell({ t: "say", text: "hello?" }), true);
    assert.deepEqual(wires[1]!.sent, ['{"t":"say","text":"hello?"}'], "nothing said into the broken line comes late");
    wires[1]!.drop(1000, "hung-up");
    mock.timers.tick(60_000);
    assert.equal(wires.length, 2);
    assert.deepEqual(seen, ["up", "ready", "sound 640", "down", "up", "over: hung-up"]);
  } finally {
    mock.timers.reset();
  }
});

test("it gives up before the other end does, and doesn't fight another page for the call", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const lost = dialled();
    lost.wires[0]!.open();
    lost.wires[0]!.drop(1006);
    for (let second = 0; second < 40; second++) {
      mock.timers.tick(1_000);
      const wire = lost.wires.at(-1)!;
      if (wire.readyState === 0) wire.drop(1006);
    }
    assert.deepEqual(lost.seen, ["up", "down", "over: lost"]);
    const moved = dialled();
    moved.wires[0]!.open();
    moved.wires[0]!.drop(4400, "replaced");
    mock.timers.tick(60_000);
    assert.deepEqual([moved.seen, moved.wires.length], [["up", "over: moved"], 1]);
    const left = dialled();
    left.wires[0]!.open();
    left.line.leave();
    assert.deepEqual([left.seen, left.wires[0]!.closed], [["up"], 4000], "leaving isn't hanging up");
  } finally {
    mock.timers.reset();
  }
});

test("a slow line loses sound rather than bringing it late", () => {
  const { line, wires } = dialled();
  wires[0]!.open();
  wires[0]!.bufferedAmount = 50_000;
  line.speak(new ArrayBuffer(640));
  assert.equal(wires[0]!.sent.length, 0);
});

// ── Levels ──────────────────────────────────────────────────────────────────

test("a room is quiet, a voice is in the middle, and nothing is over the top", () => {
  assert.equal(loudOf(0), 0);
  assert.equal(loudOf(0.002), 0);
  assert.ok(loudOf(0.05) > 0.4 && loudOf(0.05) < 0.8);
  assert.equal(loudOf(1), 1);
});

test("a level rises fast, falls slower, and is still there for the far end of the cord", () => {
  const level = new Level();
  for (let now = 0; now <= 200; now += 20) level.heard(0.2, now);
  const loud = level.loud(200);
  assert.ok(loud > 0.7);
  for (let now = 220; now <= 260; now += 20) level.heard(0, now);
  assert.ok(level.loud(260) < loud && level.loud(260) > 0.2);
  assert.ok(level.ago(80, 260) > level.loud(260));
  for (let now = 280; now <= 700; now += 20) level.heard(0, now);
  assert.ok(level.loud(700) < 0.02);
  for (let now = 720; now <= 800; now += 20) level.heard(0.2, now);
  assert.equal(level.loud(2_000), 0, "nothing heard is silence");
});

// ── The scene ───────────────────────────────────────────────────────────────

const LOOK = { page: paint("#f5f5f2"), cord: paint("#a3a7a4"), you: paint("#2f66d0"), it: paint("#b57238") };

function staged({ still = false, glove = GLOVES[0]! } = {}) {
  const scene = new Scene(glove);
  scene.still = still;
  const you = new Level();
  const it = new Level();
  const sounds: { -readonly [Key in keyof Sounds]: Sounds[Key] } = { you, it, playing: false };
  const at = (now: number) => ({ front: scene.doing(now, sounds.playing), desk: scene.atDesk(now) });
  scene.set({ stage: "on", muted: false, works: false }, 0);
  scene.hear({ t: "ready" }, 0);
  return { scene, sounds, you, it, at, paint: (now: number) => scene.paint(now, sounds, LOOK) };
}
const painted = (cells: Uint32Array, colour: number, from: number, to: number) => cells.reduce((sum, cell, index) => sum + Number(cell === colour && index % SCENE.width >= from && index % SCENE.width < to), 0);

test("the front one does what the call does", () => {
  const { scene, sounds, at } = staged();
  assert.equal(at(100).front, "hello");
  assert.equal(at(2_000).front, "listening");
  scene.hear({ t: "state", state: "thinking" }, 2_000);
  assert.equal(at(2_100).front, "thinking");
  scene.hear({ t: "state", state: "speaking" }, 2_500);
  assert.equal(at(2_600).front, "thinking", "it hasn't opened its mouth before it is heard");
  sounds.playing = true;
  assert.equal(at(2_700).front, "speaking");
  scene.hear({ t: "clear" }, 3_000, true);
  sounds.playing = false;
  scene.hear({ t: "state", state: "listening" }, 3_000);
  assert.equal(at(3_100).front, "startled");
  assert.equal(at(4_000).front, "listening");
  scene.set({ stage: "on", muted: true, works: false }, 4_000);
  assert.equal(at(4_100).front, "muted");
  scene.set({ stage: "away", muted: false, works: false }, 5_000);
  assert.equal(at(5_100).front, "away");
  scene.set({ stage: "over", how: "ended", muted: false, works: false }, 6_000);
  assert.equal(at(6_100).front, "goodbye");
});

test("hearing the person while it speaks stops nothing", () => {
  const { scene, sounds, at } = staged();
  sounds.playing = true;
  scene.hear({ t: "hearing", text: "yes" }, 2_000);
  assert.deepEqual([at(2_050).front, scene.hearing(2_050), scene.hearing(5_000)], ["speaking", true, false]);
  scene.hear({ t: "clear" }, 6_000, false);
  sounds.playing = false;
  assert.equal(at(6_100).front, "listening", "with nothing to stop, nothing startles it");
});

test("a breath between two sentences isn't a thought", () => {
  const { scene, sounds, at, paint } = staged();
  scene.hear({ t: "state", state: "speaking" }, 2_000);
  assert.equal(at(2_100).front, "thinking", "not a word yet");
  sounds.playing = true;
  paint(2_300);
  sounds.playing = false;
  assert.equal(at(3_000).front, "speaking");
  scene.hear({ t: "state", state: "listening" }, 3_100);
  assert.equal(at(3_200).front, "listening");
});

test("a note flies over, is caught, worked on, and the word flies back", () => {
  const { scene, at } = staged();
  scene.hear({ t: "mitt", phase: "asked", text: "" }, 2_000);
  assert.deepEqual([2_100, 3_200, 3_700, 4_000, 60_000].map((now) => at(now).desk), ["resting", "catching", "catching", "busy", "busy"]);
  scene.hear({ t: "mitt", phase: "told", text: "" }, 60_000);
  assert.deepEqual([60_100, 61_000, 90_000].map((now) => at(now).desk), ["throwing", "resting", "resting"]);
});

test("it is at work as long as something is open, though word came already", () => {
  const { scene, at } = staged();
  scene.hear({ t: "mitt", phase: "asked", text: "" }, 2_000);
  scene.set({ stage: "on", muted: false, works: true }, 4_000);
  scene.hear({ t: "mitt", phase: "told", text: "" }, 10_000);
  assert.equal(at(15_000).desk, "busy");
  scene.set({ stage: "on", muted: false, works: false }, 20_000);
  assert.equal(at(20_100).desk, "resting");
});

test("work that ended without a word doesn't keep the lamp on", () => {
  const { scene, at } = staged();
  scene.hear({ t: "mitt", phase: "asked", text: "" }, 2_000);
  scene.set({ stage: "on", muted: false, works: true }, 4_000);
  scene.set({ stage: "on", muted: false, works: false }, 9_000);
  assert.equal(at(9_100).desk, "resting");
});

test("the cord carries the voice that is heard, and is still when nobody speaks", () => {
  const { sounds, you, it, scene, paint } = staged();
  paint(3_000);
  assert.equal(painted(scene.cells, LOOK.you, 14, 50) + painted(scene.cells, LOOK.it, 14, 50), 0);
  const quiet = Uint32Array.from(scene.cells);
  paint(3_040);
  assert.deepEqual(scene.cells, quiet, "nothing moves by itself");
  for (let now = 3_000; now <= 3_800; now += 20) you.heard(0.2, now);
  paint(3_800);
  assert.ok(painted(scene.cells, LOOK.you, 14, 50) > 30);
  you.quiet();
  sounds.playing = true;
  for (let now = 4_000; now <= 4_800; now += 20) it.heard(0.2, now);
  paint(4_800);
  assert.equal(painted(scene.cells, LOOK.you, 14, 50), 0);
  assert.ok(painted(scene.cells, LOOK.it, 14, 50) > 30);
});

test("with less motion wanted, nothing flies and nothing drums", () => {
  const { scene, at, paint } = staged({ still: true });
  scene.hear({ t: "state", state: "thinking" }, 2_000);
  scene.hear({ t: "mitt", phase: "asked", text: "" }, 2_000);
  assert.equal(at(2_010).desk, "busy");
  paint(2_100);
  const then = Uint32Array.from(scene.cells);
  for (const now of [2_400, 3_100, 9_000]) {
    paint(now);
    assert.deepEqual(scene.cells, then, `at ${now}`);
  }
});

test("every glove can wear the headset in full, whatever happens on the call", () => {
  for (const glove of GLOVES) {
    const { scene, sounds, you, it, paint } = staged({ glove });
    for (let now = 0; now < 12_000; now += 20) {
      if (now === 1_000) scene.hear({ t: "mitt", phase: "asked", text: "" }, now);
      if (now === 3_000) scene.hear({ t: "tool", name: "background_work", phase: "start" }, now);
      if (now === 5_000) scene.hear({ t: "mitt", phase: "told", text: "" }, now);
      sounds.playing = now > 7_000 && now < 9_000;
      you.heard(Math.abs(Math.sin(now / 90)) * 0.4, now);
      if (sounds.playing) it.heard(Math.abs(Math.sin(now / 110)) * 0.4, now);
      if (now === 10_000) scene.set({ stage: "over", how: "ended", muted: false, works: false }, now);
      if (now % 40 === 0) paint(now);
      const { cells } = scene;
      // Nothing is cut off at the top or at the sides.
      for (let x = 0; x < SCENE.width; x++) assert.equal(cells[x], 0, `${glove.id} at ${now}`);
      for (let y = 0; y < SCENE.height; y++) assert.equal(cells[y * SCENE.width + SCENE.width - 1], 0, `${glove.id} at ${now}`);
    }
  }
});
