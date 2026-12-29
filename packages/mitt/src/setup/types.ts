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
  /** Where it was brought from, for a skill or a plugin that was. */
  readonly source?: SourceView;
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

/** `lacking`: its definition leaves something to fill in. `sign-in`: it wants whoever uses it to sign in, or to do so again. */
export type ServerState = "off" | "waiting" | "lacking" | "idle" | "connected" | "sign-in" | "failed";

/** Somebody the person is signed in as at a server. */
export interface AccountView {
  readonly id: string;
  /** What the person calls them, and what the agent chooses them by. */
  readonly name: string;
  readonly signedInAt: string;
  readonly state: Extract<ServerState, "idle" | "connected" | "sign-in" | "failed">;
  readonly problem?: string;
}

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
  /** Other plugins that bring the same server. */
  readonly alsoFrom?: ReadonlyArray<string>;
  /** False for one of the project's own that waits for the person. */
  readonly allowed: boolean;
  /** What allowing it takes, when it isn't allowed: a key for `/daemon/instances/:id/trust`. */
  readonly trustKey?: string;
  readonly state: ServerState;
  readonly problem?: string;
  /** The person can sign in to it, as often as they have accounts there. */
  readonly takesAccounts?: true;
  /** Who they are signed in as, the first one first. The agent has the tools of all of them. */
  readonly accounts?: ReadonlyArray<AccountView>;
  /** What was decided for the server as a whole. */
  readonly decision?: Decision;
  /** Known once it has been connected. */
  readonly tools?: ReadonlyArray<ToolView>;
}

/** An MCP server an agent suggested, as the person sees it before and after they add it. */
export interface SuggestionView {
  readonly threadId: string;
  readonly id: string;
  /** What it will be called. */
  readonly name: string;
  readonly title?: string;
  readonly about?: string;
  /** Who published it in the registry: their domain, or their account on GitHub. Without it, the agent found the server itself. */
  readonly by?: string;
  /** What the agent wants it for. */
  readonly why?: string;
  readonly server: { readonly url: string } | { readonly command: string; readonly args: ReadonlyArray<string> };
  /** What only the person can fill in: headers of a server on the web, variables of a program. */
  readonly asks: ReadonlyArray<{ readonly name: string; readonly about?: string; readonly optional?: true; readonly form?: string }>;
  /** For every project, or for `project` alone: as suggested, and then as it was added. */
  readonly everywhere: boolean;
  readonly project?: { readonly id: string; readonly name: string };
  /** `open` until the person decides; `added` while it still wants something of them; `done` once it has worked. */
  readonly state: "open" | "added" | "done" | "declined";
  /** How it stands now, once it is added and unless it was taken out again. */
  readonly now?: ServerView;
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
  /** Accounts at servers that aren't here (any more). */
  readonly unusedAccounts: ReadonlyArray<{ readonly id: string; readonly name: string; readonly url: string }>;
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

/** A folder of a repository at a commit. */
export interface SourceView {
  /** `owner/repo`, with its host unless that is GitHub. */
  readonly title: string;
  readonly repository: string;
  /** The folder in it; empty for the top. */
  readonly path: string;
  /** The branch or tag it follows, when one was asked for. */
  readonly ref?: string;
  readonly commit: string;
  /** Its page on the web, where its host has one. */
  readonly page?: string;
  /** The marketplace that lists it, by the name it gives itself. */
  readonly marketplace?: string;
}

/** Where a client looked: a repository at the commit it was shown, or a folder on the daemon's computer. It is given back to say what of it to add. */
export type LookedAt = Pick<SourceView, "repository" | "path" | "ref" | "commit"> | { readonly folder: string };

/** A skill that can be added. */
export interface SkillOffer {
  readonly name: string;
  readonly description: string;
  /** Its folder, where it is now. */
  readonly path: string;
  /** Its files that are programs. The agent may run them when it uses the skill. */
  readonly scripts: ReadonlyArray<string>;
  /** How many files it has. */
  readonly files: number;
  /** Why it can't be added. */
  readonly problem?: string;
}

/** The skills there are at a place. */
export interface SkillLook {
  readonly from: LookedAt;
  readonly source?: SourceView;
  readonly skills: ReadonlyArray<SkillOffer>;
  /** The ones the person asked for by name. */
  readonly asked: ReadonlyArray<string>;
  /** Names they asked for that aren't there. */
  readonly missing: ReadonlyArray<string>;
  /** Plugins that are there too, which are added as such. */
  readonly plugins: number;
  /** There are more than are listed. */
  readonly more: number;
}

/** A plugin that can be added. */
export interface PluginOffer {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly category?: string;
  readonly version?: string;
  readonly author?: string;
  /** The repository it is in, when that is another one. */
  readonly repository?: string;
  /** Why it can't be added. */
  readonly problem?: string;
}

export interface PluginLook {
  readonly from: LookedAt;
  readonly source?: SourceView;
  /** Absent for a plugin by itself. */
  readonly marketplace?: { readonly name: string; readonly description?: string; readonly owner?: string };
  readonly plugins: ReadonlyArray<PluginOffer>;
  readonly asked: ReadonlyArray<string>;
  readonly missing: ReadonlyArray<string>;
}

/** The commits something is taken at: what a person was shown is what they get. */
export interface TakenAt {
  readonly commit: string;
  /** Of the marketplace that lists it. */
  readonly marketplace?: string;
}

/** What would run or connect because of a plugin. Nothing in it is filled in: the plugin's folder is `${CLAUDE_PLUGIN_ROOT}`. */
export interface Runs {
  readonly hooks: ReadonlyArray<{ readonly event: string; readonly matcher?: string; readonly command: string }>;
  readonly servers: ReadonlyArray<{
    readonly name: string;
    /** The command that starts it, or its address. */
    readonly runs: string;
    readonly transport: "stdio" | "http";
    /** What it lacks as it is written, so that it won't be used. */
    readonly lacks?: string;
    /** It wants whoever uses it to sign in: it says so, or is on the web and is given no key. */
    readonly signsIn?: "yes" | "maybe";
  }>;
}

type Named = { readonly name: string; readonly description: string };

/** All that a plugin brings, before it is added. */
export interface PluginDetails extends Runs {
  /** What its parts go by: `name:part`. */
  readonly name: string;
  readonly description: string;
  readonly version?: string;
  readonly author?: string;
  readonly source: SourceView;
  readonly at: TakenAt;
  readonly skills: ReadonlyArray<Named>;
  readonly commands: ReadonlyArray<Named>;
  readonly agents: ReadonlyArray<Named>;
  /** Its files that are programs. */
  readonly scripts: ReadonlyArray<string>;
  /** Other plugins it says it needs. */
  readonly needs: ReadonlyArray<string>;
  /** Kinds of things it has that Mitt makes no use of. */
  readonly unused: ReadonlyArray<string>;
  /** What of it isn't brought or can't be used, and why. */
  readonly problems: ReadonlyArray<string>;
  /** Why it can't be added. */
  readonly problem?: string;
}

/** Whether there is something newer where a skill or a plugin was brought from. */
export interface UpdateState {
  /** Its id in the setup. */
  readonly id: string;
  readonly state: "current" | "newer" | "gone" | "unknown";
  /** Why nobody can tell. */
  readonly problem?: string;
}

/** What taking the newer version of something would change. */
export interface Changes {
  readonly id: string;
  readonly at: TakenAt;
  readonly source: SourceView;
  readonly version?: string;
  readonly added: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
  /** What would run or connect that doesn't today. */
  readonly runs: Runs;
  /** Its programs that are new or changed. */
  readonly scripts: ReadonlyArray<string>;
  /** Someone changed it here since it was brought: that version is put away, not merged. */
  readonly editedHere: boolean;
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
