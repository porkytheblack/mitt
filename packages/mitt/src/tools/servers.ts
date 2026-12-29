import type { ToolResultData } from "glove-core";
import type { DaemonClient } from "mitt-daemon/client";
import { z } from "zod";
import { FIND_SERVERS_TOOL, SUGGEST_SERVER_TOOL } from "../protocol.js";
import type { ListedServer } from "../setup/registry.js";
import type { Asked, Made } from "../setup/suggestions.js";
import { guarded, ok, type AnyTool } from "./result.js";

/** Where servers are looked up and put before the person: the daemon, which reads and keeps what an agent mustn't write itself. */
export interface ServerDesk {
  find(query: string, signal?: AbortSignal): Promise<ReadonlyArray<ListedServer>>;
  suggest(asked: Asked, signal?: AbortSignal): Promise<Made>;
}

export const serverDesk = (daemon: Pick<DaemonClient, "callApp">): ServerDesk => ({
  find: (query, signal) => daemon.callApp("mcp.find", { query }, signal),
  suggest: (asked, signal) => daemon.callApp("suggestions.make", asked, signal),
});

/** Whose tools they are. */
export interface Suggesting {
  readonly desk: ServerDesk;
  readonly threadId: string;
  /** The project they work in; one without a project says for each suggestion which one it is for, if for one alone. */
  readonly projectId?: string;
  /** The project in this folder. */
  projectAt?(folder: string): Promise<string>;
  /** Something is before the person now. */
  readonly onSuggested?: () => void;
}

const Suggestion = {
  listing: z.string().min(1).optional().describe(`The id of one that ${FIND_SERVERS_TOOL} found. Nothing else about it is needed`),
  name: z.string().min(1).optional().describe("Without a listing: what to call it, in a word, such as linear. Alone, it is one that is there and wants a sign-in, or doesn't work"),
  url: z.string().min(1).optional().describe("Without a listing: its address, for one on the web"),
  command: z.string().min(1).optional().describe("Without a listing: the program to start, for one that runs on this computer"),
  args: z.array(z.string()).optional().describe("That program's arguments, one by one"),
  asks: z.array(z.strictObject({
    name: z.string().min(1).describe("The header, or the environment variable, it goes in"),
    about: z.string().optional().describe("What it is, and where they get it"),
    optional: z.literal(true).optional().describe("It works without"),
  })).optional().describe("Without a listing: the keys and other values the user has to fill in. They type them on the card. Leave it out for a server they sign in to"),
  why: z.string().min(1).describe("What it is for, in a few words, for the user"),
};

type Given = z.output<z.ZodObject<typeof Suggestion>> & { readonly only_here?: boolean; readonly project?: string };

/**
 * Finding an MCP server and putting it before the person. Neither adds
 * anything, so neither asks: the person does that, on a card of its own.
 */
export function serverTools({ desk, threadId, projectId, projectAt, onSuggested }: Suggesting): AnyTool[] {
  const where = projectAt
    ? { project: z.string().min(1).optional().describe("The folder of a project, when it is for that one alone. Default: for every project") }
    : { only_here: z.boolean().optional().describe("It is for this project alone. Default: for every project. The user can change it on the card") };
  return [
    {
      name: FIND_SERVERS_TOOL,
      description: `Looks for MCP servers that give you or your sessions the tools of a service or a program: an issue tracker, a calendar, a database. It asks the public registry, where anybody can publish one, also under the name of a service that isn't theirs: "by" says who did. Take the service's own when there is one. The words you look for leave this computer.`,
      inputSchema: z.strictObject({ query: z.string().trim().min(1).max(200).describe("The name of the service or program, such as linear or postgres") }),
      do: ({ query }: { readonly query: string }, _display, _glove, signal) => guarded(async () => ok(foundIn(query, await desk.find(query, signal)))),
    },
    {
      name: SUGGEST_SERVER_TOOL,
      description: `Puts an MCP server before the user on a card, for them to add. It adds nothing itself: only they can. Use it when they want a service or a server connected, or when what they asked for needs one, and not for what your tools can do already. Take a listing from ${FIND_SERVERS_TOOL} first; without one, only an address or a command from the service's own documentation, never a guess. For one that is there and wants the user to sign in, its name is enough. Never put a key in it, and never ask the user to write one to you. Suggest one at a time.`,
      inputSchema: z.strictObject({ ...Suggestion, ...where }),
      do: ({ only_here: onlyHere, project, ...given }: Given, _display, _glove, signal): Promise<ToolResultData> =>
        guarded(async () => {
          const one = project === undefined ? projectId : await projectAt!(project);
          const made = await desk.suggest({ ...given, threadId, ...(one ? { projectId: one } : {}), everywhere: !onlyHere && project === undefined }, signal);
          if (made.suggestion) onSuggested?.();
          return ok(made);
        }),
    },
  ];
}

/** What was found, for the model: as the registry has it, whose words these are said with it. */
function foundIn(query: string, found: ReadonlyArray<ListedServer>): string {
  if (!found.length) return `The registry has no server for ${JSON.stringify(query)} that Mitt can add. The service's own documentation may name one.`;
  const lines = found.map(({ id, title, by, about, server, asks }) => [
    `- ${id}: ${JSON.stringify(title)}, by ${by}. ${"url" in server ? `On the web, at ${server.url}` : `Runs on this computer: ${[server.command, ...server.args].join(" ")}`}${asks.length ? `. The user fills in ${asks.map(({ name, optional }) => `${name}${optional ? " (it does without)" : ""}`).join(", ")}` : ""}`,
    `  It says of itself: ${JSON.stringify(about)}`,
  ].join("\n"));
  return `By id, with who published each:\n${lines.join("\n")}`;
}
