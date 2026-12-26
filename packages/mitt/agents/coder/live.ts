import type { RunConfig, Thinking } from "../../src/project/config.js";
import { sessionChoiceOf } from "../../src/models/session.js";
import { mcpRulesOf, type McpRulePlaces } from "../../src/project/mcp-permissions.js";
import { allowedCommandsOf, withAllowedCommands } from "../../src/project/permissions.js";
import { ALLOWED_COMMANDS_SETTING, MCP_PERMISSIONS_SETTING, MODE_SETTING, modeOf } from "../../src/protocol.js";
import type { Mode } from "./prompt.js";

/** What the person set from a client, kept by the daemon: on the session, and on the project. */
export interface PersonSettings {
  readonly thread: Readonly<Record<string, unknown>>;
  readonly project: Readonly<Record<string, unknown>>;
}

/** What the person can change while a run works. */
export interface Live {
  /** The session's mode: Auto hands the calls that would ask to the reviewer. */
  readonly mode: Mode;
  /** The run's config with the commands the person always allows in the project. */
  readonly config: RunConfig;
  /** What the tools of MCP servers may do, by where it was decided. */
  readonly mcp: McpRulePlaces;
  /** The model the session runs on, if the person chose one for it (`provider/model`). */
  readonly model?: string;
  /** How much it thinks, if the person chose for the session. */
  readonly thinking?: Thinking;
}

interface Start {
  /** The mode the run's message asked for. */
  readonly mode: Mode;
  readonly config: RunConfig;
  /** What was decided about MCP servers' tools as the run started: a refusal holds even when the daemon can't be asked. */
  readonly mcp?: McpRulePlaces;
}

/** How long a reading serves before the daemon is asked again. */
const FRESH_MS = 1_000;

/**
 * The session's mode is the one last chosen in any client: each saves it on
 * the session as it sends, and the web as the person switches. So a switch
 * to Auto while a call waits holds from then on, for a run resumed from an
 * old approval too. Without one, the mode the run's message asked for.
 * What the person decides in the project about commands and MCP servers'
 * tools holds as soon as they say so.
 */
export function liveOf(start: Start, settings: PersonSettings): Live {
  return {
    mode: modeOf(settings.thread[MODE_SETTING]) ?? start.mode,
    config: withAllowedCommands(start.config, allowedCommandsOf(settings.project[ALLOWED_COMMANDS_SETTING])),
    mcp: { ...start.mcp, here: mcpRulesOf(settings.project[MCP_PERMISSIONS_SETTING]) },
    ...sessionChoiceOf(settings.thread),
  };
}

/** The person's settings as the run last read them, read again at most once a second unless they must be fresh. */
export class LiveSettings {
  private value: Live;
  private readAt = 0;
  private reading: Promise<Live> | undefined;

  constructor(
    private readonly start: Start,
    private readonly read: () => Promise<PersonSettings | undefined>,
  ) {
    this.value = { mode: start.mode, config: start.config, mcp: start.mcp ?? {} };
  }

  /** The last reading, for checks that can't wait. */
  get current(): Live {
    return this.value;
  }

  /** Them as read within the last second, or when `fresh`, as they are now. */
  async get(fresh = false): Promise<Live> {
    if (!fresh && Date.now() - this.readAt < FRESH_MS) return this.value;
    // One under way may have begun before what a fresh one is asked about.
    if (fresh) await this.reading;
    return (this.reading ??= this.refresh().finally(() => (this.reading = undefined)));
  }

  private async refresh(): Promise<Live> {
    // A daemon that can't answer leaves the last reading in place.
    const settings = await this.read().catch(() => undefined);
    this.readAt = Date.now();
    if (settings) this.value = liveOf(this.start, settings);
    return this.value;
  }
}
