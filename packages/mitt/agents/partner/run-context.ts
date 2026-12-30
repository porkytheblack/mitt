import { mkdir } from "node:fs/promises";
import type { AgentAssemblyContext } from "glove-foundry";
import type { DaemonClient, StandingState } from "mitt-daemon/client";
import { patienceOf } from "../../src/again.js";
import { driverOf } from "../../src/client/driver.js";
import type { Link } from "../../src/client/link.js";
import { runningDaemon } from "../../src/client/local.js";
import { Mitt } from "../../src/client/mitt.js";
import { rootHere } from "../../src/client/roots.js";
import { Folders } from "../../src/mcp/folders.js";
import type { Roots } from "../../src/mcp/roots.js";
import type { Listener } from "../../src/mcp/say.js";
import type { Setting } from "../../src/mcp/tools.js";
import { needsEyes } from "../../src/models/abilities.js";
import { demoContext, partnerDemo } from "../../src/models/demo.js";
import { eyesFor, type Eyes } from "../../src/models/media/sight.js";
import type { SessionChoice } from "../../src/models/choice.js";
import { sessionModel } from "../../src/models/session.js";
import { knownTiers, type KnownTier } from "../../src/models/tiers.js";
import { knownKits, type KnownKit } from "../../src/partner/kits.js";
import { otherAgents, type OtherAgent } from "../../src/partner/others.js";
import { preferencesIn, preferencesOf, type PartnerPreferences } from "../../src/partner/preferences.js";
import { knownServices, type KnownService } from "../../src/partner/services.js";
import { knownSkills, type KnownSkill } from "../../src/partner/skills.js";
import { readUserConfig, type MittConfig } from "../../src/project/config.js";
import { makeRedactor, secretValues, type Redactor } from "../../src/project/redact.js";
import { PARTNER, type Workplace } from "../../src/protocol.js";
import { scratchDir, uploadsDir } from "../../src/state/paths.js";
import type { Studio } from "../../src/tools/abilities.js";
import { tierLine } from "./tiers.js";
import { dueNow, ownSchedules, type OwnSchedules } from "./schedules.js";
import { partnerStudio } from "./studio.js";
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
  /** The models it may hand work to. */
  readonly tiers: ReadonlyArray<KnownTier>;
  /** The agents of the person's other profiles that take part. */
  readonly others: ReadonlyArray<OtherAgent>;
  /** Where the tools for what its model can't do get files and leave them. */
  readonly studio: Studio;
  readonly schedules: OwnSchedules;
  /** What the clock began it for, if the clock did. */
  readonly due?: "brief" | "reminder";
  /** What the person set, as it is now. */
  preferences(): Promise<PartnerPreferences>;
  /** The conversation they are in, which needn't be this one. */
  conversation(): Promise<string>;
  /** What they have had of it so far. */
  readonly word: Word;
  /** How many messages it and another agent have written to each other in a row for what this turn is about. */
  backAndForth: number;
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

/**
 * Something reached the agent, from the person or from elsewhere, in the
 * middle of what this process is at, which is one run. `count`: another agent
 * wrote it, as the so manieth in a row.
 */
export async function heardMore(fromPerson: boolean, count = 0): Promise<void> {
  for (const opening of runs.values()) {
    const run = await opening;
    run.word.hear(fromPerson);
    run.backAndForth = count;
  }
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
  const preferences = preferencesIn(ctx.agentInstance);
  const [kits, skills, services, tiers, others, eyes] = await Promise.all([
    knownKits(config),
    knownSkills(config),
    knownServices(client).catch(() => []),
    knownTiers(config),
    preferences.others ? otherAgents().catch(() => []) : [],
    eyesIfNeeded(config, preferences, ctx),
  ]);
  const link: Link = { here: true, connect: async () => client, running: async () => client };
  const scratch = scratchDir(ctx.conversationId);
  await mkdir(scratch, { recursive: true });
  const roots = knownProjects();
  // Its sessions work in auto mode, which is for a driver that may answer.
  const driver = driverOf({ name: ctx.agentInstance.name, approve: true, thread: ctx.conversationId, context: demoContext(ctx.request.context) });
  const folders = await Folders.from(scratch, [scratch], uploadsDir(ctx.conversationId));
  return {
    config,
    redact: makeRedactor(await secretValues(config, scratch)),
    daemon: client,
    mitt: new Mitt(link, driver, roots.choose),
    roots,
    setting: { approve: true, answers: preferences.answers, mode: "auto", where: "this computer", folders, workplace: await workplace(client), makesFolders: true, isTold: true, skills: new Set(skills.map(({ name }) => name)), tiers: new Map(tiers.map((tier) => [tier.name, { model: tier.model, thinking: tier.thinking, about: tierLine(tier) }])) },
    kits,
    skills,
    services,
    tiers,
    others,
    studio: partnerStudio({ config, conversationId: ctx.conversationId, folders, scratch, eyes }),
    schedules: ownSchedules(ctx),
    due: dueNow(ctx),
    preferences: () => preferencesNow(client),
    conversation: async () => (await stateNow(client)).threadId,
    word: new Word(),
    backAndForth: 0,
  };
}

/** Eyes for a model that has none. A scripted one needs none. */
async function eyesIfNeeded(config: MittConfig, choice: SessionChoice, { runId, conversationId, controls }: AgentAssemblyContext): Promise<Eyes | undefined> {
  if (!config.abilities?.vision || partnerDemo()) return undefined;
  const own = await sessionModel(config, choice).catch(() => undefined);
  return own && needsEyes(config, own.info) ? eyesFor(config, conversationId, patienceOf(runId, controls.emit)) : undefined;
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
