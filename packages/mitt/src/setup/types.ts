import type { Decision } from "../project/config.js";
import type { KitChoice } from "../project/kits/find.js";
import type { KitLook, KitNeed, ToolGroup } from "../project/kits/format.js";
import type { KitOrigin } from "../project/kits/types.js";
import type { CatalogueSummary, Origin } from "../project/plugins.js";

/*
 * What the setup methods answer: everything that extends Mitt, for the
 * person alone or in one project, whether it is used or not. No value of a
 * key, a variable or a header is ever in it.
 */

/** Something found, where it came from and whether it is used. */
export interface Placed {
  /** Stable, and unique in one answer: `skill/user/review`, `server/project/linear`. */
  readonly id: string;
  /** As used: `review`, or `plugin:review` for a plugin's part. */
  readonly name: string;
  /** Empty when it has none. */
  readonly description: string;
  readonly origin: Origin;
  /** The plugin it came with. */
  readonly plugin?: string;
  /** The kit it came with, by its id: it is there while that one is in use. */
  readonly kit?: string;
  /** The file that defines it; the folder, for a plugin. */
  readonly path: string;
  readonly on: boolean;
  /** Where it is switched off: everywhere (`user`), or only in this project. */
  readonly offIn?: Origin;
  /** Mitt may rewrite or remove it. */
  readonly editable: boolean;
  /** Another of its name is used instead. */
  readonly shadowed?: true;
}

export interface SkillView extends Placed {
  readonly argumentHint?: string;
  readonly byPerson: boolean;
  readonly byAgent: boolean;
}

export interface CommandView extends Placed {
  readonly argumentHint?: string;
}

export interface AgentView extends Placed {
  readonly tools?: ReadonlyArray<string>;
  readonly builtIn?: true;
}

export interface PluginView extends Placed {
  readonly version?: string;
  readonly author?: string;
  readonly has: Readonly<Record<"skills" | "commands" | "agents" | "hooks" | "servers", number>>;
  /** One of the person's own, which `plugins.remove` takes away. */
  readonly removable: boolean;
}

export interface HookView {
  readonly id: string;
  readonly event: string;
  readonly matcher?: string;
  /** What it runs, with anything in it that looks like a key masked. */
  readonly command: string;
  readonly origin: Origin;
  readonly plugin?: string;
  readonly kit?: string;
  readonly path: string;
  /** False for the project's own while they wait for the person. */
  readonly allowed: boolean;
}

export interface ToolView {
  /** The server's own name for it, without `mcp__server__`. */
  readonly name: string;
  /** Never set yet: glove-mcp leaves a tool's title out of what it lists. */
  readonly title?: string;
  readonly description: string;
  /** As the server marks it. */
  readonly readOnly: boolean;
  readonly destructive?: true;
  /** What happens when the agent calls it. */
  readonly decision: Decision;
  /** Who decided that; absent for the default, which the kit in use may set. */
  readonly set?: Origin;
}

export type ServerState = "off" | "waiting" | "idle" | "connected" | "failed";

export interface ServerView extends Placed {
  readonly transport: "stdio" | "http";
  /** How it starts, or where it is, with anything that looks like a key masked. */
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
  readonly cwd?: string;
  readonly url?: string;
  /** The names of the variables and headers it is given, never a value. */
  readonly env?: ReadonlyArray<string>;
  readonly headers?: ReadonlyArray<string>;
  /** False for one of the project's own that waits for the person. */
  readonly allowed: boolean;
  /** What allowing it takes, when it isn't allowed: a key for `/daemon/instances/:id/trust`. */
  readonly trustKey?: string;
  readonly state: ServerState;
  readonly problem?: string;
  /** What was decided for the server as a whole. */
  readonly decision?: Decision;
  /** Known once it has been connected. */
  readonly tools?: ReadonlyArray<ToolView>;
}

export interface Setup {
  readonly projectId?: string;
  readonly root?: string;
  readonly skills: ReadonlyArray<SkillView>;
  readonly commands: ReadonlyArray<CommandView>;
  readonly agents: ReadonlyArray<AgentView>;
  readonly plugins: ReadonlyArray<PluginView>;
  readonly hooks: ReadonlyArray<HookView>;
  readonly servers: ReadonlyArray<ServerView>;
  /** What Mitt could not use, and why. */
  readonly problems: ReadonlyArray<string>;
}

/** The kit in use, as clients name it and draw it. */
export interface KitSummary extends KitLook {
  /** Its folder's name. */
  readonly id: string;
  readonly title: string;
  /** Messages to begin with. */
  readonly starters: ReadonlyArray<string>;
}

/** What clients show about a project, as the daemon last read it: what a new session there begins with. */
export type ProjectSummary = {
  /** The model sessions run on, or why there is none. */
  readonly model?: string;
  readonly modelProblem?: string;
  /** The models that review for auto mode, or why they can't. */
  readonly reviewer?: string;
  readonly reviewerProblem?: string;
  readonly contextWindow?: number;
  /** Earlier work is summarised past this many tokens. */
  readonly compactAt?: number;
  readonly kit: KitSummary;
  readonly catalogue: CatalogueSummary;
};

/** How many of each a kit brings. */
export type KitContents = Readonly<Record<"skills" | "commands" | "agents" | "hooks" | "servers", number>>;

export interface KitView extends KitSummary {
  readonly description: string;
  readonly origin: KitOrigin;
  /** Its folder. */
  readonly path: string;
  /** Groups of tools it leaves out. */
  readonly off: ReadonlyArray<ToolGroup>;
  readonly has: KitContents;
  /** The programs its work uses, and whether each is on the computer the daemon runs on. */
  readonly needs: ReadonlyArray<Pick<KitNeed, "command" | "for" | "optional" | "install"> & { readonly found: boolean }>;
  /** Why it can't be used. */
  readonly problem?: string;
}

/** The kits there are, and the one new sessions begin with. */
export interface KitList {
  readonly kits: ReadonlyArray<KitView>;
  /** By its id. */
  readonly current: string;
  /** Where one was chosen (never `session` here). */
  readonly set: KitChoice["set"];
  /** Why the one chosen isn't the one in use. */
  readonly problem?: string;
}

/** What shell commands and edits do, and where each rule comes from. */
export interface PermissionsView {
  readonly edit: { readonly decision: Decision; readonly set?: Origin };
  readonly commands: ReadonlyArray<CommandRuleView>;
}

export interface CommandRuleView {
  readonly pattern: string;
  readonly decision: Decision;
  /** The person's config, the project's mitt.json, what "Always allow" added in this project, or the kit in use, whose rules count where no other covers a command. */
  readonly from: "user" | "mitt.json" | "here" | "kit";
  /** `permissions.set` can take it away, asked about the same project (or none). */
  readonly removable: boolean;
  /** It would let something run, and the person hasn't allowed that yet. */
  readonly waiting?: true;
}
