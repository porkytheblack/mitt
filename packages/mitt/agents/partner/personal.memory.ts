import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { Effect } from "effect";
import { defineMemory } from "glove-foundry";
import { MemorySchema } from "glove-memory/core";
import { createSqliteMemoryAdapters } from "glove-memory/sqlite";
import { statePath } from "../../src/state/paths.js";

/** What it keeps in mind of the person: short entries it writes itself and has before it in every request. */
export default defineMemory({
  description: "What you know of your user: how they work, what matters to them, who and what they mean by a name",
  context: {
    adapter: ({ workspaceId, agentId }) =>
      Effect.promise(async () => {
        const file = statePath("memory.sqlite");
        await mkdir(dirname(file), { recursive: true });
        return createSqliteMemoryAdapters({ file, namespace: `${workspaceId}/${agentId}`, schema: new MemorySchema() }).context;
      }),
  },
});
