import { access } from "node:fs/promises";
import { defineAgent } from "glove-foundry";

/**
 * A run that stays running until the file its message names exists (or ten
 * seconds pass), so a test can act on the daemon while a turn is open. It
 * never asks a model.
 */
export default defineAgent({
  description: "Waits for a file",
  systemPrompt: "You wait.",
  model: { name: "none", setSystemPrompt() {}, async prompt() { throw new Error("The waiter never asks a model."); } },
  async run(_agent, ctx) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (await access(ctx.messageText).then(() => true, () => false)) return "released";
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return "timed out";
  },
});
