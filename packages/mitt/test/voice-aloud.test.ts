import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, it } from "node:test";
import type { Message, ModelAdapter } from "glove-core";
import { promisedOnly } from "../agents/voice/promises.js";
import { Aloud, withoutTags } from "../src/voice/speech/aloud.js";
import { Cascade, type EarEvents, type MouthEvents } from "../src/voice/speech/cascade.js";

/** What is spoken of a text that comes in these pieces. */
function spoken(...pieces: string[]): string[] {
  const aloud = new Aloud();
  return pieces.map((piece) => aloud.push(piece));
}

describe("what is in <speech>", () => {
  it("is all that is spoken, at once, however the tags are cut", () => {
    assert.deepEqual(spoken("Not for me. <spe", "ech>One sec, let me ", "look.</spe", "ech>", " calling now"), ["", "One sec, let me ", "look.", "\n", ""]);
    assert.deepEqual(spoken("<speech>One.</speech>note<speech>Two.</speech>"), ["One.\nTwo.\n"]);
    assert.deepEqual(spoken("<speech>Your trip ends in May", " next year</spee"), ["Your trip ends in May", " next year"]);
    assert.deepEqual(spoken("<Speech lang=\"it\">Ciao.</SPEECH>"), ["Ciao.\n"]);
    assert.deepEqual(spoken("Nothing for me here."), [""]);
    assert.equal(spoken(..."a<speech>3 < 4, he said.</speech>b").join(""), "3 < 4, he said.\n");
  });

  it("isn't needed for a model that never uses it", () => assert.equal(withoutTags("<note>quiet</note><reply>It's at nine.</reply>"), "It's at nine."));
});

it("tells a promise nobody keeps", () => {
  for (const said of ["One sec.", "Sure, let me check that.", "I'll look into it.", "I’m on it."]) assert.ok(promisedOnly({ said, called: [] }), said);
  assert.equal(promisedOnly({ said: "One sec.", called: ["ask_mitt"] }), undefined);
  for (const said of ["It's at nine.", "Let me know when you're back.", "You'll find it in the chat."]) assert.equal(promisedOnly({ said, called: [] }), undefined, said);
});

const open: Cascade[] = [];
// One left open would keep the process.
afterEach(() => Promise.all(open.splice(0).map((session) => session.disconnect())));

type Written = { readonly text: string; readonly call?: string };

/** A call with a model that writes this, one after the other. */
async function talk(written: Written[], { mouthFails = false } = {}) {
  const asked: Message[][] = [];
  const said: string[] = [];
  const called: string[] = [];
  let ears!: EarEvents;
  const model = {
    name: "test",
    setSystemPrompt: () => undefined,
    async prompt({ messages }: { readonly messages: Message[] }) {
      asked.push(structuredClone(messages));
      const { text, call } = written.shift() ?? { text: "" };
      return { messages: [{ sender: "agent", text, ...(call ? { tool_calls: [{ id: `${call}-1`, tool_name: call, input_args: {} }] } : {}) }], tokens_in: 1, tokens_out: 1 };
    },
  } as unknown as ModelAdapter;
  const session = new Cascade({
    model,
    amiss: promisedOnly,
    settled: new Set(["pass_on"]),
    ears: () => ({ open: async (events) => void (ears = events), hear: () => undefined, close: async () => undefined }),
    mouth: async () => ({
      begin: (events: MouthEvents) => ({ say: (sentence) => (mouthFails ? events.failed(new Error("the voice is gone")) : void said.push(sentence)), end: () => events.done(), cut: () => undefined }),
    }),
  });
  session.on("error", () => undefined);
  session.on("tool_call", ({ callId, name }) => {
    called.push(name);
    session.sendToolResult(callId, "done");
  });
  await session.connect();
  open.push(session);
  const hear = async (text: string): Promise<void> => {
    ears.final(text);
    await sleep(30);
  };
  return { hear, asked, said, called };
}

describe("a model that thinks on a call", () => {
  it("is heard with what it puts in <speech>, and reads all it wrote", async () => {
    const { hear, asked, said } = await talk([{ text: "They want the time. <speech>It's nine. Anything on your mind?</speech>" }, { text: "<speech>Good.</speech>" }]);
    await hear("What time is it?");
    assert.deepEqual(said, ["It's nine.", "Anything on your mind?"]);
    await hear("No, all is well.");
    assert.equal(asked[1]![1]!.text, "They want the time. <speech>It's nine. Anything on your mind?</speech>");
  });

  it("is reminded once when it leaves <speech> out, and may still say nothing", async () => {
    const { hear, asked, said } = await talk([{ text: "It's nine." }, { text: "<speech>It's nine.</speech>" }, { text: "That was the television." }, { text: "" }]);
    await hear("What time is it?");
    assert.deepEqual(said, ["It's nine."]);
    assert.match(asked[1]!.at(-1)!.text, /heard nothing: only what stands in <speech>/);
    await hear("And now the weather for tomorrow.");
    assert.equal(asked.length, 4);
    assert.deepEqual(said, ["It's nine."]);
  });

  it("is spoken as it is when it doesn't take to <speech>", async () => {
    const { hear, said } = await talk([{ text: "It's nine." }, { text: "**It's nine.** Shall I wake you?" }]);
    await hear("What time is it?");
    assert.deepEqual(said, ["It's nine.", "Shall I wake you?"]);
  });

  it("keeps what it promised, without a word more", async () => {
    const { hear, asked, said, called } = await talk([{ text: "<speech>Sure, I'll look into it.</speech>" }, { text: "", call: "pass_on" }, { text: "<speech>One word too many.</speech>" }]);
    await hear("Plan my trip.");
    assert.deepEqual([said, called, asked.length], [["Sure, I'll look into it."], ["pass_on"], 2]);
  });

  it("knows what couldn't be spoken", async () => {
    const { hear, asked } = await talk([{ text: "<speech>It's nine.</speech>" }, { text: "" }], { mouthFails: true });
    await hear("What time is it?");
    await hear("Hello?");
    assert.match(asked.at(-1)!.at(-1)!.text, /couldn't be spoken, and they heard nothing of it: It's nine\./);
  });
});
