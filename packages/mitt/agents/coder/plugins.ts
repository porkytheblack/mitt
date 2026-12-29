import type { ContentSkill } from "glove-core";
import { defineSubagent } from "glove-foundry";
import { commandNamed, expandCommand, invocableSkills, type AgentFile, type Catalogue } from "../../src/project/plugins.js";
import type { Workspace } from "../../src/project/workspace.js";
import type { AnyTool } from "./tools/index.js";

/**
 * What `/name` puts in front of the model, wherever a message has it: a
 * command's instructions with the words after it filled in as its arguments,
 * or a skill, at once instead of waiting for it to read the skill itself.
 */
export function slashCommands(catalogue: Catalogue): ReadonlyMap<string, (args: string) => string> {
  const commands = catalogue.commands.map((command) => [
    command.name,
    (args: string) => `The person ran /${command.name}${args ? ` ${args}` : ""}. Its instructions:\n\n${expandCommand(command.body, args).trim()}`,
  ] as const);
  const invocable = invocableSkills(catalogue);
  const skills = invocable.map((skill) => [
    skill.name,
    (args: string) => {
      const more = skill.sections ? `\n\nIt has more sections (${Object.keys(skill.sections).join(", ")}); read them with glove_read_skill when you need them.` : "";
      return `The person asked you to use the ${skill.name} skill${args ? ` for: ${args}` : ""}.\n\n${skill.content}${more}`;
    },
  ] as const);
  const all = new Map([...commands, ...skills]);
  // A plugin's skill goes by its short name too, as its commands do.
  for (const { name } of invocable) {
    const short = name.slice(name.indexOf(":") + 1);
    if (!all.has(short) && commandNamed(invocable, short)) all.set(short, all.get(name)!);
  }
  return all;
}

/** The skills the agent can read. It isn't told of those kept for the person, but finds their sections once `/name` has shown it one. */
export function readableSkills({ skills }: Catalogue): ContentSkill[] {
  return skills.map((skill) => (skill.byAgent ? skill : { ...skill, hidden: true }));
}

/** Claude Code's tool names, as an agent file lists them, to Mitt's. */
const TOOL_NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  Read: ["read_file"],
  Grep: ["grep"],
  Glob: ["list"],
  LS: ["list"],
  Bash: ["bash", "run_checks"],
  Edit: ["edit_file"],
  MultiEdit: ["edit_file"],
  Write: ["write_file"],
  NotebookEdit: ["edit_file"],
};

export function toolsFor(agent: Pick<AgentFile, "tools">, tools: ReadonlyArray<AnyTool>): AnyTool[] {
  if (!agent.tools) return [...tools];
  const wanted = new Set(agent.tools.flatMap((name) => TOOL_NAMES[name] ?? [name]));
  return tools.filter((tool) => wanted.has(tool.name));
}

/** Whether Mitt's own explorer is there to hand questions to (see explorer.ts): the person may have switched it off. */
export const hasExplorer = ({ agents }: Catalogue): boolean => agents.some(({ builtIn }) => builtIn);

/**
 * The plugins' agents, as subagents Mitt can hand work to. Each gets the
 * tools its file lists, from those this run has: in plan mode, only the ones
 * that read; in auto mode, behind the same reviewer.
 */
export function pluginSubagents(catalogue: Catalogue, ws: Workspace, tools: ReadonlyArray<AnyTool>) {
  return catalogue.agents
    .filter((agent) => !agent.builtIn)
    .map((agent) =>
      defineSubagent({
        name: agent.name,
        description: agent.description,
        systemPrompt: [
          agent.prompt,
          "",
          `You work in the project at ${ws.root}, for the agent that handed you this task: it sees only your final answer, so put everything it needs there, with paths and line numbers.`,
        ].join("\n"),
        tools: toolsFor(agent, tools),
      }),
    );
}
