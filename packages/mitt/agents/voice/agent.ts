import { defineAgent } from "glove-foundry";
import { s2sDrivenModel } from "glove-voice-s2s";
import { thinksWithMitt } from "../../src/voice/service.js";
import { FileStore } from "../../src/state/file-store.js";
import { callContext } from "./context.js";
import { voicePrompt } from "./prompt.js";
import { callRun } from "./run.js";
import { voiceTools } from "./tools/index.js";
import { LONGEST_MS } from "./watch.js";

/**
 * The agent the person talks with. Each of its threads is one call. It talks,
 * does small things itself, and passes the rest to the person's own agent
 * (`agents/partner`), whose word it tells them meanwhile. This file only
 * assembles it.
 */
export default defineAgent({
  description: "Talks with one person on a call, and passes what takes work to their own agent",
  store: ({ conversationId }) => FileStore.open(conversationId),
  // The service hears, thinks and speaks, or Mitt's own session does with a quick model: see src/voice/speech.
  model: () => s2sDrivenModel("voice"),
  systemPrompt: async (_agent, ctx) => {
    const call = await callContext(ctx);
    return voicePrompt(call, { canSearch: voiceTools(call).some(({ name }) => name === "web_search"), tagged: thinksWithMitt(call.config) });
  },
  tools: async (_agent, ctx) => voiceTools(await callContext(ctx)),
  builtins: [],
  run: callRun,
  runTimeoutMs: LONGEST_MS + 10 * 60_000,
});
