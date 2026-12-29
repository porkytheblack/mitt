import assert from "node:assert/strict";
import { test } from "node:test";
import { lettersOf, type Letter } from "../lib/partner";
import { isCover, placeOf, urlOf } from "../lib/routes";
import { fromTranscript } from "../lib/timeline";
import type { Run, StoredMessage } from "../lib/types";
import { withMessageOf } from "../lib/waiting";

const words = (letters: ReadonlyArray<Letter>) => letters.map((letter) => `${letter.kind}: ${letter.kind === "sent" ? letter.text : letter.item.text}`);
const user = (text: string, more: object = {}) => ({ sender: "user", text, ...more }) as StoredMessage;
const calls = (id: string, tool: string, input: object) => ({ sender: "agent", text: "", tool_calls: [{ id, tool_name: tool, input_args: input }] }) as unknown as StoredMessage;
const answers = (id: string, result: object) => user("tool results", { tool_results: [{ call_id: id, result }] });

test("its conversation has a route of its own, over what is on the page", () => {
  assert.deepEqual(placeOf("/mitt", ""), { kind: "partner" });
  assert.deepEqual(placeOf("/mitt/", ""), { kind: "partner" });
  assert.equal(urlOf({ kind: "partner" }), "/mitt");
  assert.equal(isCover({ kind: "partner" }), true);
  assert.equal(isCover({ kind: "home" }), false);
});

test("the person sees what they wrote and what it sent, and nothing else of its work", () => {
  const session = { projectId: "p", id: "s", title: "Fix the sum" };
  const letters = lettersOf(
    fromTranscript([
      user("Fix the shop's sum"),
      calls("1", "send_message", { text: "On it." }),
      answers("1", { status: "success", data: {} }),
      calls("2", "mitt_start", { message: "Fix the sum" }),
      answers("2", { status: "success", data: "Session \"s\"" }),
      { sender: "agent", text: "I have started it." } as StoredMessage,
      user('<events count="1">\n<event id="e" source="daemon:thread">\nSession "s": its turn is done.\n</event>\n</events>'),
      user('<mitt-note kind="unanswered">\nThey have seen no answer.\n</mitt-note>'),
      calls("3", "send_message", { text: "It adds up again.", session: "s" }),
      answers("3", { status: "success", data: { session } }),
    ]),
  );
  assert.deepEqual(words(letters), ["said: Fix the shop's sum", "sent: On it.", "sent: It adds up again."]);
  assert.deepEqual(letters.map((letter) => (letter.kind === "sent" ? letter.session : undefined)), [undefined, undefined, session]);
});

test("a message that couldn't be sent, or is still on its way, isn't shown as sent", () => {
  const items = fromTranscript([calls("1", "send_message", { text: "Look here", session: "gone" }), answers("1", { status: "error", message: "There is no session." }), calls("2", "send_message", { text: "Half" })]);
  assert.deepEqual(lettersOf(items), []);
});

test("what the clock or an event begins isn't taken for the person's own words", () => {
  const letters = (source: string) => {
    const run = { id: "r", status: "running", input: { message: "The morning brief.", source: { kind: source } } } as unknown as Run;
    return words(lettersOf(withMessageOf(run, [], { hasRead: false, queued: false }).items));
  };
  assert.deepEqual(letters("activation"), []);
  assert.deepEqual(letters("agent-message"), []);
  assert.deepEqual(letters("direct"), ["said: The morning brief."]);
});
