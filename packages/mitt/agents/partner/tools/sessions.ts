import type { Answer, Visit } from "../../../src/mcp/tools.js";
import { toolsFor } from "../../../src/mcp/tools.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

/** What a result says that is for the eyes: this agent's model takes only words from a tool. */
const inWords = (answer: Answer): string =>
  typeof answer === "string" ? answer : answer.map((part) => (part.type === "text" ? part.text : "(A picture. You can't see it here; your user can, in the session.)")).join("\n");

/** The tools other agents drive Mitt with, for this one: it may not answer for the person, and is told how its sessions get on. */
export const sessionTools = ({ mitt, roots, setting }: PartnerContext): AnyTool[] =>
  toolsFor(setting).map(({ name, description, takes, run }) =>
    spoken({ name, description, takes, run: async (given, signal) => inWords(await run(given, { mitt, roots, approve: setting.approve, signal } satisfies Visit)) }));
