import { access } from "node:fs/promises";
import { dirname } from "node:path";
import { defineAgent } from "glove-foundry";
import { hostingDaemon } from "../../../../../src/client/index.js";

/*
 * Does what its message says, a word and the rest of its line, so a test can
 * have a turn that answers, asks, takes its time or fails. No model is asked:
 *
 *   say <text>      answers with it
 *   change <what>   calls a tool that needs an answer, then says how it went
 *   hold <file>     calls a tool that is done once the file is there
 *   guard <file>    calls one that needs an answer first, and is done once the file is there
 *   offer <what>    opens a terminal with a button to take it
 *   fail <why>      fails before it has said anything
 *   ignore <why>    ends the turn at once, and reports why
 *
 * To anything else it answers with what it was told.
 */

interface Request {
  readonly messages: ReadonlyArray<{ readonly text: string; readonly tool_results?: ReadonlyArray<{ readonly result: { readonly status: string; readonly data?: unknown; readonly message?: string } }> }>;
}

interface Answer {
  readonly text: string;
  readonly tool_calls?: Array<{ id: string; tool_name: string; input_args: unknown }>;
}

function answer({ messages }: Request): Answer {
  const { text: said = "", tool_results: [done] = [] } = messages.at(-1) ?? {};
  if (done) return { text: done.result.status === "success" ? String(done.result.data) : `it went wrong: ${done.result.message}` };
  const [, word = "", rest = ""] = /^(say|change|hold|guard|offer|fail) (.*)/m.exec(said) ?? [];
  if (word === "fail") throw new Error(rest);
  if (word === "change" || word === "hold" || word === "guard") return { text: `I'll ${word} ${rest}`, tool_calls: [{ id: `call-${messages.length}`, tool_name: word, input_args: { what: rest } }] };
  if (word === "offer") return { text: `I'll offer ${rest}`, tool_calls: [{ id: `call-${messages.length}`, tool_name: "glove_terminal_open", input_args: { title: rest, tabs: [{ id: "one", label: rest, buttons: [{ id: "take", label: "Take it", value: "taken" }] }] } }] };
  return { text: rest || said };
}

/** Done once the file is there, or when it has waited long enough for a test. */
async function held({ what }: { what: string }) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !(await access(what).then(() => true, () => false))) await new Promise((resolve) => setTimeout(resolve, 25));
  return { status: "success" as const, data: "held" };
}

const what = { type: "object", properties: { what: { type: "string" } }, required: ["what"] };

export default defineAgent({
  description: "Does as it is told",
  systemPrompt: "Do as you are told.",
  terminals: { inReplies: false },
  prepareEvent: async (event, { conversationId }) => {
    const daemon = await hostingDaemon(dirname(process.env.DAEMON_TEST_DATA!));
    return !daemon || (await daemon.reads(conversationId, event.id)) ? { say: String(event.content) } : { suppress: "it was taken back" };
  },
  run: (_agent, ctx) => {
    const [, why] = /^ignore (.*)/.exec(ctx.messageText) ?? [];
    if (why === undefined) return ctx.defaultRun();
    ctx.emit({ type: "test.ignored", data: { why } });
    return null;
  },
  model: {
    name: "script",
    setSystemPrompt() {},
    async prompt(request: Request) {
      return { messages: [{ sender: "agent" as const, ...answer(request) }], tokens_in: 1, tokens_out: 1 };
    },
  },
  tools: [
    { name: "change", description: "Changes something", jsonSchema: what, requiresPermission: true, do: async ({ what }: { what: string }) => ({ status: "success" as const, data: `changed ${what}` }) },
    { name: "hold", description: "Waits for a file", jsonSchema: what, do: held },
    { name: "guard", description: "Waits for a file, once it may", jsonSchema: what, requiresPermission: true, do: held },
  ],
});
