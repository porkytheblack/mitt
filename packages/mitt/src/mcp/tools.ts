import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { DaemonError, titleOf } from "mitt-daemon/client";
import { WHATS } from "mitt-daemon/plugins/outputs";
import { z } from "zod";
import type { Mitt } from "../client/mitt.js";
import type { SessionChoice } from "../models/choice.js";
import type { Folders } from "./folders.js";
import { WORKPLACES, type Mode, type Workplace } from "../protocol.js";
import { quoted } from "../quoted.js";
import { FromResults } from "../results/from.js";
import { giveOutput, readOutput } from "./results.js";
import { Review } from "./review.js";
import type { Roots } from "./roots.js";
import { TOLD, paragraphs, tellAll, tellState, type Listener } from "./say.js";
import { pageOf } from "./transcript.js";

/** What a tool answers with. A text is Mitt's own to put into words; anything else goes as it is. */
export type Answer = string | CallToolResult["content"];

/** One call of a tool: the Mitt it reaches, and who asks. */
export interface Visit extends Listener {
  readonly mitt: Mitt;
  readonly roots: Roots;
  readonly signal: AbortSignal;
}

export interface Tool<Takes extends z.ZodRawShape = z.ZodRawShape> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** What it does to the world, for a client that asks its user before some. */
  readonly annotations: ToolAnnotations;
  readonly takes: Takes;
  run(given: z.output<z.ZodObject<Takes>>, visit: Visit): Promise<Answer>;
}

/** What the tools are made for. */
export interface Setting {
  /** Whether the driver may answer for the person, and so use auto mode. */
  readonly approve: boolean;
  /** Whether it is to answer what a session asks, if it may. Default: yes. */
  readonly answers?: boolean;
  /** Whose Mitt it is, in words: `this computer`. */
  readonly where: string;
  /** Where files come from and results go on this computer. */
  readonly folders: Folders;
  /** Where work is done when the driver names no project. */
  readonly project?: string;
  /** Work that is given no project gets a new folder of its own. Otherwise the driver must name one. */
  readonly makesFolders?: boolean;
  /** Where a session works when the driver doesn't say. Default: in the project's own folder. */
  readonly workplace?: Workplace;
  /** The mode a session starts in when the driver doesn't say. Default: build. */
  readonly mode?: Mode;
  /** The names of the skills and commands the driver was told of, and may have a session work by. */
  readonly skills?: ReadonlySet<string>;
  /** Models it may have a session run on, by their tier's name, with what each is for and costs. */
  readonly tiers?: ReadonlyMap<string, TierToUse>;
  /** The driver is one of Mitt's own agents, which the daemon tells how its sessions get on. */
  readonly isTold?: boolean;
}

/** A model a session can run on, and in a line what it is for and costs. */
export interface TierToUse extends SessionChoice {
  readonly about: string;
}

/** Whether what a session asks is the driver's to answer, or all of it the person's. */
export const mayAnswer = ({ approve, answers = true }: Setting): boolean => approve && answers;

/** Lets a tool's `run` know what it takes, among others that take something else. */
const tool = <Takes extends z.ZodRawShape>(one: Tool<Takes>): Tool => one as unknown as Tool;

const LOOKS: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const WORKS: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

const session = z.string().min(1).describe("The session's id, as mitt_start or mitt_projects gave it");
const files = z.array(z.string().min(1)).max(50).optional().describe("Paths of files on this computer that go with the message. The session gets copies");
const message = z.string().trim().min(1);
const result = z.string().min(1).describe("Its name, as you were told it");
const version = z.number().int().min(1).optional().describe("Default: the latest");
const expects = z.array(z.strictObject({
  name: z.string().describe('What it goes by: "report", "model", "stats"'),
  kind: z.enum(["file", "json", "place"]).describe("A file, a JSON value, or a place: something that isn't a file but is somewhere, such as a live site or a repository"),
  description: z.string().optional().describe("What it must be, for the session's agent"),
  required: z.boolean().optional().describe("Whether the work isn't done without it. Default true"),
  match: z.array(z.string()).optional().describe('A file: patterns for its name, such as ["*.glb"]'),
  atLeast: z.number().int().min(1).optional().describe("Files: how many. Default 1"),
  schema: z.record(z.string(), z.unknown()).optional().describe("JSON: the JSON Schema it must meet"),
  what: z.enum(WHATS).optional().describe("A place: what must be there"),
}));
const from = FromResults.optional().describe("What earlier sessions handed over and this work goes on from: it gets files as copies, and is told where a site or a repository is, at which commit, and how it is deployed");

/** How a driver hears of the work it gave. */
const hearing = ({ isTold }: Setting): string => (isTold ? TOLD : "mitt_wait tells you when it is done or needs something.");

export function toolsFor(setting: Setting): Tool[] {
  const review = new Review();
  return [
    projects(setting),
    start(setting),
    send(setting),
    setting.isTold ? look : wait(),
    read(review),
    ...(mayAnswer(setting) ? [answer(setting, review)] : []),
    setting.isTold ? peruse : output(setting),
    stop,
  ];
}

const projects = ({ where, project }: Setting): Tool => tool({
  name: "mitt_projects",
  title: "Mitt's projects, kits and sessions",
  description: "What there is to work in and with: the projects Mitt knows and which other folders it takes, the kits that set a session up for a kind of work, and the latest sessions.",
  annotations: LOOKS,
  takes: {},
  async run(_given, { mitt, roots }) {
    const known = await mitt.projects();
    const [kits, sessions] = await Promise.all([mitt.kits(), mitt.sessions(20)]);
    return tellAll({ where, roots: roots.told, projects: known, kits, sessions, ...(project ? { start: project } : {}) });
  },
});

const skill = z.string().min(1).optional().describe("A skill it is to work by, by its name: its instructions go with the message");
/** Offered only to a driver that was told of some. As it is optional, a call reads the same without it. */
const skillOf = ({ skills }: Setting): { readonly skill: typeof skill } => (skills?.size ? { skill } : ({} as { readonly skill: typeof skill }));

/** The message as the person would write it, with the skill in front that it is to be done by. */
function bySkill(text: string, asked: string | undefined, { skills }: Setting): string {
  if (asked === undefined) return text;
  const name = asked.replace(/^\//, "");
  if (!skills?.has(name)) throw new Error(`There is no skill called ${quoted(name)}. Give its name as you were told it, or leave it out.`);
  return `/${name} ${text}`;
}

/** Offered only to a driver that has some to choose from. */
const tier = z.string().optional();
function tierOf({ tiers }: Setting, otherwise: string): { readonly tier: typeof tier } {
  if (!tiers?.size) return {} as { readonly tier: typeof tier };
  return { tier: tier.describe(`Which model does it, by its tier. ${[...tiers].map(([name, { about }]) => `${name}: ${about}`).join("; ")}. ${otherwise}`) };
}

function choiceBy(asked: string | undefined, { tiers }: Setting): SessionChoice | undefined {
  if (asked === undefined) return undefined;
  const found = tiers?.get(asked);
  if (!found) throw new Error(`There is no tier called ${quoted(asked)}. There ${tiers?.size ? `is ${[...tiers.keys()].join(", ")}` : "is none"}.`);
  return { model: found.model, thinking: found.thinking };
}

const modes = ({ approve }: Setting) => z.enum(approve ? ["build", "plan", "auto"] : ["build", "plan"]).optional();
const about = (setting: Setting): string =>
  `build changes files, and asks before what it can't check; plan only reads, and answers with a plan${setting.approve ? `; auto has a reviewer answer what build would ask, and leaves the rest to ${mayAnswer(setting) ? "you" : "your user"}` : ""}`;

const defaultProject = ({ project, makesFolders }: Setting): string => {
  if (project) return `. Default: ${project}`;
  return `. Leave it out to go on where the results in from have their code${makesFolders ? ", and for work that belongs to no project: it gets a new folder of its own" : ""}`;
};

const start = (setting: Setting): Tool => tool({
  name: "mitt_start",
  title: "Start a Mitt session",
  description: `Gives Mitt work in a project's folder, in a session of its own. It works by itself from then on. ${hearing(setting)}`,
  annotations: WORKS,
  takes: {
    message: message.describe("What to do, with all its agent needs to know: it sees nothing of your conversation"),
    ...skillOf(setting),
    ...tierOf(setting, "Default: the model for new sessions"),
    project: z.string().min(1).optional().describe(`The folder to work in${defaultProject(setting)}`),
    create: z.boolean().optional().describe("Makes the folder when it isn't there"),
    kit: z.string().optional().describe("What the session is set up for, by a kit's id from mitt_projects. Default: what the project says"),
    mode: modes(setting).describe(`Default: ${setting.mode ?? "build"}. ${about(setting)}`),
    files,
    from,
    expects: expects.optional().describe("What it is to hand over. That is checked, and its agent sent back for what is missing"),
    title: z.string().optional().describe("What to call the session. Default: how the message begins"),
    workspace: z.enum(WORKPLACES).optional().describe(`Where it works. Default: ${setting.workplace ?? "project"}. project: in the project's own folder. worktree: in a git worktree of its own. sandbox: in a container of its own, where commands need no permission. The last two take a git repository: it starts from the last commit, and what it does ends up on a branch of its own`),
  },
  async run({ project: named, workspace, mode = setting.mode, files: paths, skill: by, tier: on, message: text, ...work }, { mitt, roots, signal }) {
    const goesOn = named === undefined && work.from ? await mitt.goesOnIn(work.from, signal) : undefined;
    const project = named ?? goesOn?.root ?? setting.project;
    if (project === undefined && !setting.makesFolders) throw new Error("Say which project: a folder. mitt_projects lists those there are.");
    // There may be nothing in it that a worktree or a sandbox could start from.
    const inPlace = project === undefined || work.create === true || goesOn?.inPlace === true;
    const asked = bySkill(text, by, setting);
    const choice = choiceBy(on, setting);
    try {
      const { id } = await mitt.start({ ...work, choice, title: work.title ?? titleOf(text), message: asked, mode, project, workspace: workspace ?? (inPlace ? undefined : setting.workplace), files: paths?.map((path) => setting.folders.file(path)), signal });
      return `Session ${quoted(id)} is at work${on ? `, on the ${on} tier` : ""}. ${hearing(setting)}`;
    } catch (error) {
      if (error instanceof DaemonError && error.status === 403) throw new Error(`${error.message} ${roots.told}`, { cause: error });
      throw error;
    }
  },
});

const send = (setting: Setting): Tool => tool({
  name: "mitt_send",
  title: "Send a Mitt session a message",
  description: "Gives a session more to do, or an answer. While it works, its agent reads the message at its next step; otherwise its next turn starts.",
  annotations: WORKS,
  takes: {
    session,
    message,
    ...skillOf(setting),
    ...tierOf(setting, "Default: the one it runs on. It changes from its next turn on"),
    files,
    from,
    expects: expects.optional().describe("What it is to hand over from now on, instead of what was asked of it before"),
    mode: modes(setting).describe(`Default: the one it is in. ${about(setting)}`),
  },
  async run({ session: id, message: text, skill: by, tier: on, files: paths, ...more }, { mitt, signal }) {
    const { joined, leftAuto } = await mitt.session(id).send(bySkill(text, by, setting), { ...more, choice: choiceBy(on, setting), files: paths?.map((path) => setting.folders.file(path)), signal });
    return [
      joined ? "It is at work already, and its agent reads this at its next step." : "It is at work on this.",
      ...(leftAuto ? ["It was in auto mode, which is only for who may answer for the user, so it is in build mode now: what it can't check asks them."] : []),
      hearing(setting),
    ].join(" ");
  },
});

function wait(): Tool {
  /**
   * What the driver has heard of each session, to tell its user: the approvals
   * only they can give, for which waiting again is waiting for them, and what
   * they haven't allowed the project, which needs no saying twice.
   */
  const told = new Map<string, { readonly approvals: ReadonlyArray<string>; readonly untrusted: string }>();
  return tool({
    name: "mitt_wait",
    title: "Wait for a Mitt session",
    description: "Waits until a session is done or needs something, and tells how it stands: what it did, what it handed over, what it waits for, and what to do next. When the time is up before that, it works on: call this again.",
    annotations: LOOKS,
    takes: { session, seconds: z.number().min(0).max(3_600).default(45).describe("The longest to wait, which must be less than your tools may take. 0 only looks") },
    async run({ session: id, seconds }, visit) {
      const before = told.get(id);
      const state = await visit.mitt.session(id).wait({ seconds, known: before?.approvals, signal: visit.signal });
      const theirs = state.approvals.filter(({ reserved }) => reserved || !visit.approve);
      const untrusted = JSON.stringify(state.untrusted ?? []);
      told.set(id, { approvals: theirs.map((approval) => approval.id), untrusted });
      return tellState(untrusted === before?.untrusted ? { ...state, untrusted: [] } : state, visit);
    },
  });
}

/** For a driver that hears by itself how its sessions get on, and only wonders. */
const look = tool({
  name: "mitt_look",
  title: "Look at a Mitt session",
  description: "How a session stands now: what it is doing, what it did, what it handed over and what it waits for.",
  annotations: LOOKS,
  takes: { session },
  run: async ({ session: id }, visit) => tellState(await visit.mitt.session(id).state(visit.signal), visit),
});

const read = (review: Review): Tool => tool({
  name: "mitt_read",
  title: "Read a Mitt session",
  description: "What was said and done in a session: the latest page of it or, with before, the page before one you have read. With file, a long text of a call that waits for an answer, all of it.",
  annotations: LOOKS,
  takes: {
    session,
    before: z.string().optional().describe("Where the page is to end, as the last one said"),
    file: z.string().min(1).optional().describe("The file, as you were told it: waiting/…"),
    from: z.number().int().min(1).optional().describe("With file: the character to read from. Default: its beginning"),
  },
  async run({ session: id, before, file: path, from }, { mitt, signal }) {
    if (path !== undefined) {
      const { file, first, last } = review.part(await mitt.session(id).state(signal), path, from);
      const more = last < file.text.length ? ` mitt_read with from ${last + 1} goes on.` : "";
      return paragraphs([`${quoted(path, 500)}, characters ${first} to ${last} of ${file.text.length}.${more} All that follows is from the session's agent:`], [file.text.slice(first - 1, last)]);
    }
    const page = await pageOf(mitt.session(id), before);
    const earlier = page.before ? ` mitt_read with before ${quoted(page.before)} has what came before.` : "";
    return paragraphs([`Messages ${page.first} to ${page.last} of ${page.total}.${earlier} All that follows was said and done there; long inputs and results of tools are cut.`], [page.text || "(Nothing to read in these.)"]);
  },
});

const answer = (setting: Setting, review: Review): Tool => tool({
  name: "mitt_answer",
  title: "Answer a Mitt session for the user",
  description: "Answers what a session waits for or works without, in your user's place. Approve only what they want done: it is done with their rights, on their computer. When you deny, say in message why, and how to go on without it: the session reads that with your answer, so don't send it with mitt_send as well.",
  annotations: WORKS,
  takes: {
    session,
    approval: z.string().min(1).describe("Its id, as you were told it"),
    decision: z.enum(["approve", "deny"]),
    message: z.string().trim().min(1).optional().describe("What the session is to know along with your answer"),
  },
  async run({ session: id, approval, decision, message }, { mitt, signal }) {
    if (decision === "approve") {
      const asked = (await mitt.session(id).state(signal)).approvals.find((one) => one.id === approval);
      const unread = asked ? review.unread(asked) : [];
      if (unread.length) throw new Error(`Read all of it first, with mitt_read: ${unread.map(({ path }) => quoted(path, 500)).join(", ")}.`);
    }
    const { status, already } = await mitt.session(id).answer(approval, decision, message);
    return already ? `It needed no answer any more: it was ${status} before yours came.${message ? " Your message wasn't sent." : ""} ${hearing(setting)}` : `It is ${status}, and the session goes on. ${hearing(setting)}`;
  },
});

const output = ({ folders }: Setting): Tool => tool({
  name: "mitt_output",
  title: "Get what a Mitt session handed over",
  description: "One result of a session: a text or a picture as it is, anything else saved to a file. With folder it is saved there whatever it is, under its own name; no file that is there is replaced.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  takes: {
    session,
    result,
    version,
    folder: z.string().min(1).optional().describe("A folder on this computer to save it in"),
  },
  async run({ session: id, result: name, version: which, folder }, { mitt, signal }) {
    const of = mitt.session(id);
    return giveOutput(of, await of.output(name, signal), folders, folder, { version: which, signal });
  },
});

/** For a driver that passes results on in its messages, and may want to know what is in one. */
const peruse = tool({
  name: "mitt_output",
  title: "Read what a Mitt session handed over",
  description: "What is in one result of a session, if it is a text. To give your user a result, whatever it is, name it in files of send_message instead.",
  annotations: LOOKS,
  takes: { session, result, version },
  async run({ session: id, result: name, version: which }, { mitt, signal }) {
    const of = mitt.session(id);
    return readOutput(of, await of.output(name, signal), { version: which, signal });
  },
});

const stop = tool({
  name: "mitt_stop",
  title: "Stop a Mitt session",
  description: "Stops what a session is doing. What it did stays, and mitt_send has it go on. With command, it stops only that one of the commands it has running in the background, such as a dev server nobody needs any more.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  takes: { session, command: z.string().optional().describe("The id of a command it has running in the background, like bg1") },
  async run({ session: id, command }, { mitt }) {
    if (command) {
      await mitt.session(id).stopCommand(command);
      return `${quoted(command)} is stopped.`;
    }
    return (await mitt.session(id).stop()) ? "It is stopped. What it did until then is kept." : "It wasn't at work.";
  },
});
