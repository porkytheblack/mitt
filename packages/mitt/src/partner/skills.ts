import type { MittConfig } from "../project/config.js";
import { loadCatalogue, summarise } from "../project/plugins.js";

/** A skill or a command that sessions have wherever they work, and what it is for, in brief. */
export interface KnownSkill {
  readonly name: string;
  readonly about: string;
}

const ABOUT_CHARS = 120;

/** The person's own and their plugins'. A project may have more, which its sessions know. */
export async function knownSkills(config: MittConfig): Promise<KnownSkill[]> {
  const { commands } = summarise(await loadCatalogue(undefined, config));
  const names = new Set(commands.map(({ name }) => name));
  return commands
    // A plugin's command goes by its short name too, where that is free: once is enough.
    .filter(({ name, kind }) => kind === "skill" || !name.includes(":") || !names.has(name.slice(name.indexOf(":") + 1)))
    .map(({ name, description }) => ({ name, about: inBrief(description) }));
}

function inBrief(description: string): string {
  const line = description.replace(/\s+/g, " ").trim();
  const sentence = /^.+?[.!?](?= |$)/.exec(line)?.[0] ?? line;
  return sentence.length <= ABOUT_CHARS ? sentence : `${sentence.slice(0, ABOUT_CHARS).replace(/\s+\S*$/, "")}…`;
}
