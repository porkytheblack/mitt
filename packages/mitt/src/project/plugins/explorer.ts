import { join } from "node:path";
import { packageDir } from "../../state/paths.js";
import type { AgentFile } from "./types.js";

/** What the explorer is told, about the project at `root`. */
export const explorerPrompt = (root: string): string =>
  [
    `You explore the project at ${root} to answer one question.`,
    "Search with grep and list, read with read_file. Be thorough but stop as soon as you can answer.",
    "Answer with the facts found, each with path:line, and say what you could not find. No advice unless asked.",
  ].join("\n");

/**
 * The one agent Mitt brings itself, in an agent file's terms: it is listed
 * and switched off like any other, and no other can take its name. A run
 * builds it in agents/coder/explorer.ts.
 */
export const EXPLORER: AgentFile = {
  name: "explorer",
  description:
    "Answers a question about the project by searching and reading files, and reports back with paths and line numbers. It cannot change anything. Give it a specific question.",
  tools: ["read_file", "list", "grep"],
  prompt: explorerPrompt("the project's root"),
  origin: "user",
  path: join(packageDir, "agents", "coder", "explorer.ts"),
  builtIn: true,
};
