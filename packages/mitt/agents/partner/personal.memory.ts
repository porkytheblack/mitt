import { Effect } from "effect";
import { defineMemory } from "glove-foundry";
import { memoryOf } from "../../src/partner/memory.js";

/** What it keeps in mind of the person: short entries it writes itself and has before it in every request. */
export default defineMemory({
  description: "What you know of your user: how they work, what matters to them, who and what they mean by a name",
  context: { adapter: (owner) => Effect.promise(() => memoryOf(owner)) },
});
