/** What Mitt's daemon calls the app it hosts. */
import type { Output } from "mitt-daemon/plugins/outputs";

export const APP_NAME = "Mitt";

/** The event auto mode's reviewer emits for each call it decides, for the CLI and the web front. */
export const REVIEW_EVENT = "mitt.review";

export interface ReviewEvent {
  /** The tool call's uid: the same as on its tool events and on an approval it leads to. */
  readonly uid?: string;
  readonly tool: string;
  /** `continue`: it ran without asking. `escalate`: it went to the person. */
  readonly verdict: "continue" | "escalate";
  /** What settled it: Mitt's floors, the classifier's first look, the decider, or a failure (which escalates). */
  readonly stage: "floor" | "classifier" | "decider" | "error";
  /** One plain sentence for the person. */
  readonly reason: string;
  /** Probability the call is high risk, when the classifier was asked. */
  readonly risk?: number;
  /** Probability it plainly serves what the person asked, when the classifier was asked. */
  readonly fits?: number;
  /** The decider's probability that it should run now, when the decider was asked. */
  readonly proceed?: number;
  /** The kind of call the person always decides that brought it to them (auto.ask), if one did. */
  readonly kind?: string;
  readonly durationMs: number;
}

/** plan reads only; build asks before what it can't check; auto has a reviewer answer those asks. */
export type Mode = "build" | "plan" | "auto";

/** The mode a client named, if it is one. */
export const modeOf = (value: unknown): Mode | undefined => (value === "build" || value === "plan" || value === "auto" ? value : undefined);

/**
 * The source of a message the person sends while Mitt works. Only
 * Mitt's own clients send events to its server (it needs the server token,
 * and Mitt mounts none of Foundry's built-in tools, so the model can't
 * send one to itself), so this source is the person's.
 */
export const PERSON_SOURCE = "mitt:person";

/** The source of the event by which the person asks to try again: a run that waits for its model does so at once, and work that was cut off goes on. */
export const AGAIN_SOURCE = "mitt:again";
/** The note that a run begun by it opens with. */
export const AGAIN_NOTE = "again";

/** The event by which a run says that it waits for its model, and once more, with nothing in it, when it has it back. */
export const MODEL_WAIT_EVENT = "mitt.model.wait";

/**
 * What keeps a run from its model, if it is something that passes: this
 * computer has no network, or has one and finds no way to the provider; the
 * provider has too much to do, or fails.
 */
export type ModelTrouble = "offline" | "unreachable" | "busy" | "failing";

export interface ModelWaitEvent {
  readonly trouble?: ModelTrouble;
  /** From when the event was sent until the next try. */
  readonly delayMs?: number;
  /** What the last try failed with. */
  readonly error?: string;
}

/** What marks a message as one the person sends while Mitt works, in this mode. */
export const asPerson = (mode: Mode) => ({ source: PERSON_SOURCE, metadata: { mode } });

/**
 * The person's own agent, which stands beside the projects' and gives them
 * work: its definition (`agents/partner`), and its id in the daemon.
 */
export const PARTNER = "partner";
/**
 * The tool by which it speaks to the person. They see the terminals it opens
 * besides, and its last words in a turn that put neither before them: a
 * client shows those as its message, so no answer is lost for want of the
 * call. Of all else it says and does they see nothing.
 */
export const SEND_MESSAGE_TOOL = "send_message";
/** Its last words in a turn that the person needn't know of. */
export const NOTHING_TO_TELL = "(nothing)";
/** Whether what it wrote says no more than that, however it wrote it. */
export const tellsNothing = (text: string): boolean => /^(?:\(?nothing\)?\.?)?$/i.test(text.trim());
/** The note that sends it back within a turn: its last words had a link that leads nowhere, and aren't its message. */
export const DEAD_LINK_NOTE = "dead-link";
/** The other one that does: the person wrote to it, and nothing it did or said is an answer they would see. */
export const UNANSWERED_NOTE = "unanswered";
/** Glove's tool that opens a terminal: something for the person to look at, choose from or fill in. Its result's `renderData.terminal` says where the daemon has it. */
export const OPEN_TERMINAL_TOOL = "glove_terminal_open";
/**
 * Where a picture on one is said to be, `https://<host>/<conversation>/<name>`:
 * a host that never exists, for the picture is in the daemon, which got it
 * before it was shown. Clients ask the daemon for it (`pictures.kept`) and
 * load nothing from anywhere else.
 */
export const PICTURES_HOST = "pictures.mitt.invalid";
/** The source of the event that tells it that what it goes by has changed. */
export const PREFERENCES_SOURCE = "mitt:preferences";

/**
 * What the person's own agent hears from the one of another profile: the
 * event's source, and the tag around the words in the transcript, which says
 * whose they are, `<from-agent profile="work" in="Work" name="Nova">…`.
 */
export const AGENT_SOURCE = "mitt:agent";
export const FROM_AGENT_TAG = "from-agent";
/** The tool by which it writes to one. Clients show both to the person, who can follow what their agents say to each other. */
export const MESSAGE_AGENT_TOOL = "message_agent";

/** The agent that talks with the person, whose every thread is a call: its definition (`agents/voice`), and its id in the daemon. */
export const VOICE = "voice";
/**
 * What the person's own agent hears from a call: what is passed on to it, and
 * how the call went. In the transcript it is `<from-call id="…" kind="asked">…`,
 * or `kind="over"`.
 */
export const CALL_SOURCE = "mitt:voice";
export const FROM_CALL_TAG = "from-call";
/** What the agent on a call hears: that it is to begin, and what the person's own agent put before them meanwhile. */
export const CALL_BEGINS_SOURCE = "mitt:call";
export const WORD_SOURCE = "mitt:word";
/** The event by which clients hear that a call began or ended. */
export const CALL_EVENT = "mitt.voice";

/** What `message_agent` answers with, once the other has the message. */
export interface MessagedAgent {
  /** The profile's id and name, and what its agent is called. */
  readonly profile: string;
  readonly in: string;
  readonly name: string;
  readonly files?: ReadonlyArray<string>;
}

/**
 * Where an event comes from that asks the person's own agent for the morning
 * brief: the clock rang in another conversation than the one they are in.
 */
export const BRIEF_SOURCE = "mitt:brief";

/** The tools by which an agent finds MCP servers, and puts one before the person. Only the person adds it. */
export const FIND_SERVERS_TOOL = "find_servers";
export const SUGGEST_SERVER_TOOL = "suggest_server";
/** The source of the event that tells the agent what became of one it suggested. Its metadata's `server` names one that works now. */
export const SERVER_SOURCE = "mitt:server";

/** Which suggestion a call of `suggest_server` made, for `suggestions.get`: its result's `suggestion`. */
export interface SuggestedServer {
  readonly threadId: string;
  readonly id: string;
  readonly name: string;
}

/** What `send_message` answers with, once the person has the message. */
export interface SentMessage {
  /** The session it is about, for a link to it. */
  readonly session?: { readonly projectId: string; readonly id: string; readonly title?: string };
  /** What that session made and the person gets with the message: its results, as they were then. Without a session, what the agent made itself. */
  readonly files?: ReadonlyArray<Output>;
  /** The thread the daemon keeps those files with, when it is the agent's own and no session's. */
  readonly keptIn?: string;
  /** What that session waited for then, for the person to allow or deny with the message. */
  readonly asks?: ReadonlyArray<SentQuestion>;
  /** What the session worked without then, as nobody had allowed it, for the person to allow with the message. */
  readonly untrusted?: ReadonlyArray<SentTrust>;
}

/** Something a project would run or allow itself: a language server, an MCP server, hooks. */
export interface SentTrust {
  /** Its trust key. */
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly detail: string;
  readonly source: string;
}

/** An approval, and why it is asked for. */
export interface SentQuestion {
  readonly id: string;
  readonly reason?: string;
}

/**
 * A call went to the person. Data: an `AskEvent`. A client can offer what is
 * in `allow` as "always allow in this project": command patterns, which it
 * adds to the project's `allowedCommands` setting, or for a tool of an MCP
 * server its full name, which `mcp.permit` allows.
 */
export const ASK_EVENT = "mitt.ask";

export interface AskEvent {
  /** The tool call's uid, as on the approval it leads to. */
  readonly uid?: string;
  readonly tool: string;
  /**
   * What, always allowed, would let this call and others like it run:
   * command patterns (`python3 *`, `git push *`), or the tool's own name when
   * it is an MCP server's (`mcp__linear__create_issue`).
   */
  readonly allow: ReadonlyArray<string>;
  /** Which server's tool it is, by the names `mcp.permit` takes. */
  readonly mcp?: McpToolName;
}

/**
 * Where a session works: in the project's own folder, in a git worktree of
 * its own, or in a sandbox, a machine of its own. The daemon calls them the
 * same (a thread's `workspace.kind`).
 */
export const WORKPLACES = ["project", "worktree", "sandbox"] as const;
export type Workplace = (typeof WORKPLACES)[number];

/** Where a session keeps its mode, in the daemon's settings. */
export const MODE_SETTING = "mode";
/** Where a session keeps the model it runs on (`provider/model`) and how much that model thinks; unset, the config's. */
export const MODEL_SETTING = "model";
export const THINKING_SETTING = "thinking";
/** The kit in use, by its id: on a project, the person's choice for it; on a session, the one it began with, which its first run keeps there. */
export const KIT_SETTING = "kit";
/** On a session a program or another agent started: `{ name, thread? }`, what that calls itself, and for one of Mitt's own agents the thread it did so in. */
export const FROM_SETTING = "from";
/** On a session the person put away: the lists leave it out until a message goes into it. */
export const ARCHIVED_SETTING = "archived";
export const isArchived = ({ settings }: { readonly settings: Readonly<Record<string, unknown>> }): boolean => settings[ARCHIVED_SETTING] === true;
/** Where a project keeps what the person chose there: the commands always allowed, MCP tools' permissions, and what is switched off. */
export const ALLOWED_COMMANDS_SETTING = "allowedCommands";
export const MCP_PERMISSIONS_SETTING = "mcpPermissions";
export const OFF_SETTING = "off";

/** A tool of an MCP server: the server's name in Mitt, and its own name for the tool. */
export interface McpToolName {
  readonly server: string;
  readonly tool: string;
}

/** What the agent calls an MCP server's tool, and transcripts and approvals show: `mcp__server__tool`, as in Claude Code. */
export const mcpToolName = ({ server, tool }: McpToolName): string => `mcp__${server}__${tool}`;

/** The server and the tool in such a name; undefined for Mitt's own tools. A server's name never holds `__`. */
export function parseMcpToolName(name: string): McpToolName | undefined {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/s.exec(name) ?? [];
  return server && tool ? { server, tool } : undefined;
}

/** The kit that was chosen can't be used, so the run goes on with another. Data: a `KitProblemEvent`. */
export const KIT_PROBLEM_EVENT = "mitt.kit.problem";

export interface KitProblemEvent {
  /** The kit in use instead, by its id. */
  readonly kit: string;
  /** What is wrong with the one that was chosen, in plain words. */
  readonly problem: string;
}

/** An MCP server didn't start; the run goes on without its tools. Data: `{ name, message }`. */
export const MCP_FAILED_EVENT = "mitt.mcp.failed";

/** A hook's command failed or timed out; nothing it said reached the model. Data: a `HookFailure`. */
export const HOOK_FAILED_EVENT = "mitt.hook.failed";

/** A hook stopped the turn (`continue: false`). Data: `{ reason }`. */
export const HOOK_HALTED_EVENT = "mitt.hook.halted";

/** A UserPromptSubmit hook blocked the person's message; it never reached the model. Data: a `PromptBlockedEvent`. */
export const PROMPT_BLOCKED_EVENT = "mitt.prompt.blocked";

export interface PromptBlockedEvent {
  readonly reason: string;
  /** The event a message came in that was sent while the agent worked. Without one, it is the run's own message. */
  readonly messageId?: string;
}

/**
 * Mitt ran the project's checks after a turn changed files: they all
 * passed, or some failed and Mitt sent the agent back to fix them, or
 * they still fail after the last round.
 */
export const CHECKS_EVENT = "mitt.checks";

export interface ChecksEvent {
  /** 1 for the run after the agent first said it was done. */
  readonly round: number;
  /** How many times Mitt sends the agent back at most. */
  readonly rounds: number;
  readonly passed: number;
  readonly total: number;
  /** The checks that failed, by name. */
  readonly failing: ReadonlyArray<string>;
  /** Of those, the ones that failed the same way before the turn changed anything. */
  readonly preexisting?: ReadonlyArray<string>;
  /**
   * `pass`; `retry` (the agent goes back to fix them); `unchanged` (every
   * failure was there before the turn, so the agent isn't sent back); or
   * `gave-up` (rounds used up, or the agent judged them not its to fix).
   */
  readonly outcome: "pass" | "retry" | "unchanged" | "gave-up";
}

/**
 * The agent said it was done, and something it was asked to hand over wasn't
 * there: Mitt sent it back, or stopped doing so. `met` follows once it is
 * there, and when a turn handed over what was asked for without being told.
 */
export const RESULTS_EVENT = "mitt.results";

export interface ResultsEvent {
  /** 1 for the look after the agent first said it was done. */
  readonly round: number;
  /** How many times Mitt sends the agent back at most. */
  readonly rounds: number;
  /** The expected results that aren't there, each with why in a few words. */
  readonly missing: ReadonlyArray<{ readonly name: string; readonly problem: string }>;
  /** `gave-up`: rounds used up, or the agent went back and did nothing for them. */
  readonly outcome: "met" | "retry" | "gave-up";
}

/**
 * The tag around a file a client sends along with a message. With the file's
 * text in it, `<attachment name="notes.txt">…</attachment>`; or empty, for one
 * kept whole where the agent can read it (see the daemon's uploads plugin):
 * `<attachment name="lamp.glb" path="/…/lamp.glb" type="model/gltf-binary" bytes="48213" />`.
 */
export const ATTACHMENT_TAG = "attachment";

/**
 * The tag around where something is that another session handed over, which
 * goes with a message to one that is to go on from it:
 * `<handed-over result="lamps.example" version="1" session="…" title="…" at="…">…</handed-over>`.
 */
export const HANDED_OVER_TAG = "handed-over";

/**
 * The tag around the files and folders a message names with `@`, which
 * Mitt puts just before it in the transcript, in a message of their own
 * that clients don't show (it is marked `is_skill_injection`).
 */
export const ATTACHED_FILES_TAG = "attached-files";

/**
 * The tag around a message Mitt itself sends the agent within a turn
 * (check failures, results that are missing, a hook's answer), so a transcript
 * reader can tell it from the person's words: `<mitt-note kind="checks">…</mitt-note>`.
 */
export const NOTE_TAG = "mitt-note";

export function mittNote(kind: string, text: string): string {
  return `<${NOTE_TAG} kind="${kind}">\n${text}\n</${NOTE_TAG}>`;
}

/** What the transcript has where the person typed a `/name` that ran: the mark Glove leaves of its own. */
export const commandMark = (name: string): string => `[invoked_extension__skill_${name}]`;

/** A message as the person typed it. */
export const asTyped = (text: string): string => text.replace(/\[invoked_extension__(?:skill|hook)_([\w:-]+)\]/g, "/$1");
