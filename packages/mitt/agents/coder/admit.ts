import { formatSkillMessage, type Message } from "glove-core";
import type { FoundryMessageInput } from "glove-foundry";
import { mittNote } from "../../src/protocol.js";
import { promptHooks } from "./hooks.js";
import { attachedFiles } from "./mentions.js";
import { argumentsOf, ownWords, textOf, withCommands, withNotes } from "./message.js";
import { slashCommands } from "./plugins.js";
import type { RunContext } from "./run-context.js";

/** A message of the person's as the agent gets it, or why a hook refused it. */
export type Admission =
  | {
      readonly input: FoundryMessageInput;
      /** What goes into the transcript just before it: the files it names, and what its commands say. */
      readonly before: Message[];
    }
  | { readonly refused: string };

export interface AdmitOptions {
  /** Notes of Mitt's that go with it. */
  readonly notes?: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}

/**
 * Makes a message of the person's ready for the agent, the same whether it
 * begins a turn or joins one. It goes past their hooks, which may refuse it or
 * add to it; the files it names with `@` go before it, and so does what each
 * `/name` in it says. Mitt runs those itself, for Glove would also take
 * one out of a file the person attached, and reads none in a message that
 * joins a turn. The files it hands over are where the agent works by then.
 */
export async function admit(message: FoundryMessageInput, { hooks, places, redact, catalogue, bringUploads }: Pick<RunContext, "hooks" | "places" | "redact" | "catalogue" | "bringUploads">, { notes = [], signal }: AdmitOptions = {}): Promise<Admission> {
  const text = textOf(message);
  // A picture on its own says nothing to a hook.
  const prompt = text.trim() ? await promptHooks(hooks, text, signal) : { block: false as const };
  if (prompt.block) return { refused: prompt.reason };
  await bringUploads(signal);
  const agents = new Set(catalogue.agents.map(({ name }) => name));
  const files = await attachedFiles(ownWords(message), { places, redact, agents, signal });
  const commands = slashCommands(catalogue);
  const { input, runs } = withCommands(message, commands);
  const words = ownWords(input);
  return {
    input: withNotes(input, [...notes, ...(prompt.context ? [mittNote("hook", prompt.context)] : [])]),
    before: [...(files ? [files] : []), ...runs.map((name) => formatSkillMessage(name, commands.get(name)!(argumentsOf(words, name))))],
  };
}
