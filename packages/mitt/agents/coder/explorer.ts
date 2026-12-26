import { defineSubagent } from "glove-foundry";
import { EXPLORER, explorerPrompt } from "../../src/project/plugins/explorer.js";
import type { Places } from "../../src/project/places.js";
import type { Redactor } from "../../src/project/redact.js";
import { readOnlyTools } from "./tools/index.js";

/**
 * A read-only subagent for questions that take many reads to answer ("where
 * is auth handled?", "what calls this?"). Its reads stay in its own context;
 * only the answer comes back.
 */
export function explorer(places: Places, redact: Redactor) {
  return defineSubagent({
    name: EXPLORER.name,
    description: EXPLORER.description,
    systemPrompt: explorerPrompt(places.ws.root),
    tools: readOnlyTools(places, redact),
    compactionInstructions: "Keep the question, the files read and every finding with its path:line.",
  });
}
