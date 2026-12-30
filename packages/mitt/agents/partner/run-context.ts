import { mkdir } from "node:fs/promises";
import type { AgentAssemblyContext } from "glove-foundry";
import type { DaemonClient, StandingState } from "mitt-daemon/client";
import { driverOf } from "../../src/client/driver.js";
import type { Link } from "../../src/client/link.js";
import { runningDaemon } from "../../src/client/local.js";
import { Mitt } from "../../src/client/mitt.js";
import { rootHere } from "../../src/client/roots.js";
import { Folders } from "../../src/mcp/folders.js";
import type { Roots } from "../../src/mcp/roots.js";
import type { Listener } from "../../src/mcp/say.js";
import type { Setting } from "../../src/mcp/tools.js";
import { demoContext } from "../../src/models/demo.js";
import { knownKits, type KnownKit } from "../../src/partner/kits.js";
import { preferencesIn, preferencesOf, type PartnerPreferences } from "../../src/partner/preferences.js";
import { knownServices, type KnownService } from "../../src/partner/services.js";
import { knownSkills, type KnownSkill } from "../../src/partner/skills.js";
import { readUserConfig, type MittConfig } from "../../src/project/config.js";
import { makeRedactor, secretValues, type Redactor } from "../../src/project/redact.js";
import { PARTNER, type Workplace } from "../../src/protocol.js";
import { scratchDir, uploadsDir } from "../../src/state/paths.js";
import { dueNow, ownSchedules, type OwnSchedules } from "./schedules.js";
import { Word } from "./word.js";

/** How it is told of its sessions. What only the person may allow, the daemon keeps for them, whatever they let it answer. */
export const listenerOf = ({ answers, initiative }: PartnerPreferences): Listener => ({ approve: answers, initiative });

/** The agent as the daemon has it now. */
async function stateNow(client: DaemonClient): Promise<StandingState> {
  const state = (await client.standing()).find(({ id }) => id === PARTNER);
  if (!state) throw new Error("The daemon doesn't know this agent.");
  return state;
}

/** What the person set, as it is now. */
export const preferencesNow = async (client: DaemonClient): Promise<PartnerPreferences> => preferencesOf(await stateNow(client));

/** One run of the person's agent: what it reaches, and whether the person had word from it. */
export interface PartnerContext {
  readonly config: MittConfig;
  /** Takes the person's keys out of what comes from outside. */
  readonly redact: Redactor;
  readonly daemon: DaemonClient;
  /** The projects' side, for this agent to give work to. */
  readonly mitt: Mitt;
  readonly roots: Roots;
  /** What the tools that drive sessions are made for. */
  readonly setting: Setting;
  /** What it may have a session set up for. */
  readonly kits: ReadonlyArray<KnownKit>;
  /** What it may have a session work by. */
  readonly skills: ReadonlyArray<KnownSkill>;
  /** What its sessions reach, and as whom. */
  readonly services: ReadonlyArray<KnownService>;
  readonly schedules: OwnSchedules;
  /** What the clock began it for, if the clock did. */
  readonly due?: "brief" | "reminder";
  /** What the person set, as it is now. */
  preferences(): Promise<PartnerPreferences>;
  /** The conversation they are in, which needn't be this one. */
  conversation(): Promise<string>;
  /** What they have had of it so far. */
  readonly word: Word;
}

const runs = new Map<string, Promise<PartnerContext>>();

/** The run's context, made once. */
export function partnerContext(ctx: AgentAssemblyContext): Promise<PartnerContext> {
  let found = runs.get(ctx.runId);
  if (!found) {
    found = open(ctx);
    runs.set(ctx.runId, found);
  }
  return found;
}

/** The same for what knows only the run's id; undefined for a run that hasn't begun or is over. */
export const contextOf = (runId: string): Promise<PartnerContext> | undefined => runs.get(runId);

/** Something reached the agent, from the person or from elsewhere, in the middle of what this process is at, which is one run. */
export async function heardMore(fromPerson: boolean): Promise<void> {
  for (const run of runs.values()) (await run).word.hear(fromPerson);
}

export const forgetRun = (runId: string): void => void runs.delete(runId);

/** One connection for the process. */
let daemon: Promise<DaemonClient | undefined> | undefined;

/** The daemon that hosts this agent, which has no work without one. */
export async function hostDaemon(): Promise<DaemonClient> {
  const found = await (daemon ??= runningDaemon());
  if (found) return found;
  daemon = undefined;
  throw new Error("Your own agent works through Mitt's daemon, and none runs.");
}

async function open(ctx: AgentAssemblyContext): Promise<PartnerContext> {
  const [client, config] = await Promise.all([hostDaemon(), readUserConfig()]);
  // Without a word on the services it still works; a session finds out itself what it has.
  const [kits, skills, services] = await Promise.all([knownKits(config), knownSkills(config), knownServices(client).catch(() => [])]);
  const link: Link = { here: true, connect: async () => client, running: async () => client };
  const scratch = scratchDir(ctx.conversationId);
  await mkdir(scratch, { recursive: true });
  const roots = knownProjects();
  // Its sessions work in auto mode, which is for a driver that may answer.
  const driver = driverOf({ name: ctx.agentInstance.name, approve: true, thread: ctx.conversationId, context: demoContext(ctx.request.context) });
  return {
    config,
    redact: makeRedactor(await secretValues(config, scratch)),
    daemon: client,
    mitt: new Mitt(link, driver, roots.choose),
    roots,
    setting: { approve: true, answers: preferencesIn(ctx.agentInstance).answers, mode: "auto", where: "this computer", folders: await Folders.from(scratch, [scratch], uploadsDir(ctx.conversationId)), workplace: await workplace(client), makesFolders: true, isTold: true, skills: new Set(skills.map(({ name }) => name)) },
    kits,
    skills,
    services,
    schedules: ownSchedules(ctx),
    due: dueNow(ctx),
    preferences: () => preferencesNow(client),
    conversation: async () => (await stateNow(client)).threadId,
    word: new Word(),
  };
}

/**
 * Where it may have work done: in projects the person has, and in new
 * folders. Another folder is theirs to open, since who has work done in one
 * can have it read and changed.
 */
const knownProjects = (): Roots => ({
  told: 'mitt_start takes the projects Mitt knows and, without a project, makes a new folder. repositories finds those your user has on GitHub, and open_repository makes one a project. Any other folder your user opens in Mitt themselves.',
  choose: async (daemon, path, create) => ({ root: await rootHere(daemon, path), create, knownOnly: true }),
});

/** Apart from the person's own work: in a sandbox where this computer has them, else in a worktree. */
async function workplace(daemon: DaemonClient): Promise<Workplace> {
  const sources = await daemon.call<ReadonlyArray<{ readonly whyNot?: string }>>("machines.sources").catch(() => []);
  return sources.some(({ whyNot }) => whyNot === undefined) ? "sandbox" : "worktree";
}
