import type { ContentSkill } from "glove-core";

/** Whose a plugin part is: the person's own, or the project's (which may be a repo someone else wrote). */
export type Origin = "user" | "project";

/** Where a part came from. */
interface Placed {
  readonly origin: Origin;
  /** The plugin it came with. Without one it is loose, in a folder of its kind. */
  readonly plugin?: string;
  /** The kit it came with, by its id: it is there while that one is in use. */
  readonly kit?: string;
  /** Mitt may rewrite or move it: it is loose in the person's own folder or the project's `.mitt`, and no link leads out of there. */
  readonly editable?: true;
}

/** A slash command: `/name args` runs the file's instructions with the arguments filled in. */
export interface Command extends Placed {
  /** `review`, or `plugin:review` for a plugin's. */
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
  readonly body: string;
  readonly path: string;
}

/** A subagent written as `agents/<name>.md`: its prompt and the tools it may use. */
export interface AgentFile extends Placed {
  readonly name: string;
  readonly description: string;
  /** Tool names as written (Claude Code's `Read, Grep` or Mitt's `read_file`); unset means every tool. */
  readonly tools?: ReadonlyArray<string>;
  readonly prompt: string;
  readonly path: string;
  /** Mitt brings it itself (see explorer.ts). */
  readonly builtIn?: true;
}

/** Know-how in a folder of its own: `skills/<name>/SKILL.md`, and more sections beside it. */
export interface Skill extends ContentSkill, Placed {
  /** Its folder. */
  readonly path: string;
  /** Its SKILL.md. */
  readonly file: string;
  readonly argumentHint?: string;
  /** `/name` can put it in front of the model. */
  readonly byPerson: boolean;
  /** The agent is told of it, and reads it when the work calls for it. */
  readonly byAgent: boolean;
}

/** One MCP server, as `.mcp.json` describes it. */
export interface McpServer extends Placed {
  /** The `server` in its tools' names, `mcp__server__tool`. */
  readonly name: string;
  /** The person added it for one project. It is in their own config, so it waits for nobody. */
  readonly personal?: true;
  /** The folder its definition's paths start from: the project's, the plugin's, the kit's, or the person's Mitt folder. */
  readonly root: string;
  /** The file that defines it. */
  readonly source: string;
  readonly stdio?: { readonly command: string; readonly args: ReadonlyArray<string>; readonly env: Readonly<Record<string, string>>; readonly cwd?: string };
  readonly http?: { readonly url: string; readonly headers: Readonly<Record<string, string>> };
  /** What it lacks as it is written, so that it can't be used until someone fills it in. */
  readonly lacks?: string;
  /** It says that whoever uses it signs in, in a browser. */
  readonly signsIn?: true;
  /** A hash of the whole definition: what allowing it records, so a changed definition asks again. */
  readonly key: string;
}

/** The kit in use as a place parts come from, and whose they are where the agent works (see kits/owner.ts). */
export interface PlacedKit {
  readonly id: string;
  readonly root: string;
  readonly origin: Origin;
}

/** A plugin's folder, and what its manifest says of it. */
export interface PluginFolder {
  readonly name: string;
  readonly root: string;
  readonly origin: Origin;
  readonly description?: string;
  readonly version?: string;
  readonly author?: string;
  /** Other plugins it says it needs. */
  readonly needs?: ReadonlyArray<string>;
}
