import type { Answer, Visit } from "../../../src/mcp/tools.js";
import { mayAnswer, toolsFor } from "../../../src/mcp/tools.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

/** Its tools all answer in words: pictures and the like go to the person. */
const inWords = (answer: Answer): string => (typeof answer === "string" ? answer : answer.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"));

/** The tools other agents drive Mitt with, for this one, which is told how its sessions get on. */
export const sessionTools = ({ mitt, roots, setting }: PartnerContext): AnyTool[] =>
  toolsFor(setting).map(({ name, description, takes, run }) =>
    spoken({ name, description, takes, run: async (given, signal) => inWords(await run(given, { mitt, roots, approve: mayAnswer(setting), signal } satisfies Visit)) }));
