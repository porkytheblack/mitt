import { basename } from "node:path";
import { counted } from "mitt-daemon/client";
import type { ToolResultData } from "glove-core";
import { z } from "zod";
import { since } from "../../../src/background.js";
import { handedOver, type HandedOver } from "../../../src/beside.js";
import { driverOf } from "../../../src/client/driver.js";
import { handIn, readyFiles, withFiles, type FileToHandIn } from "../../../src/client/hand-in.js";
import type { Link } from "../../../src/client/link.js";
import { Mitt } from "../../../src/client/mitt.js";
import { openOutput } from "../../../src/client/save.js";
import { paragraphs, tellFromAfar } from "../../../src/mcp/say.js";
import { pageOf } from "../../../src/mcp/transcript.js";
import { MOST_BACK_AND_FORTH, daemonOf, otherAgents, otherCalled, type Heard, type OtherAgent } from "../../../src/partner/others.js";
import { MESSAGE_AGENT_TOOL, PARTNER, type MessagedAgent } from "../../../src/protocol.js";
import { quoted } from "../../../src/quoted.js";
import { profileNow } from "../../../src/state/profile.js";
import { filesOf } from "../files.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

/** For the agents of the person's other profiles: to write to one, and to see what it is at. None where there is no other. */
export const otherAgentTools = (run: PartnerContext, runId: string, conversationId: string): AnyTool[] => (run.others.length ? [messageAgent(run, runId, conversationId), lookIn()] : []);

const agent = z.string().trim().min(1).describe('Whose agent: the name of its profile, such as "Work"');

interface Message {
  readonly agent: string;
  readonly message: string;
  readonly conversation?: string;
  readonly session?: string;
  readonly files?: ReadonlyArray<string>;
}

function messageAgent(run: PartnerContext, runId: string, conversationId: string): AnyTool {
  return {
    name: MESSAGE_AGENT_TOOL,
    description: "Writes to your user's agent in another of their profiles: to ask it something, to tell it what it should know, or to hand it work, which it does with its own projects, keys and sessions. It has the message at once, and answers when it can: you hear of it here, so don't wait. Your user can read what you two write.",
    inputSchema: z.strictObject({
      agent,
      message: z.string().trim().min(1).max(20_000).describe("What to say, with all it needs to know: it sees nothing of your conversations. Say what you want back, if anything"),
      conversation: z.string().min(1).optional().describe("When you answer it: its conversation, as <from-agent> named it"),
      session: z.string().min(1).optional().describe("The id of your session that files are from"),
      files: z.array(z.string().min(1)).max(20).optional().describe("Files that go with it, and it gets copies: with session, what that session handed over, by name, or a file in its folder, by path; without, the path of a file you were given or made. A site or a repository that a session handed over goes as where it is"),
    }),
    async do({ agent: whom, message, conversation, session, files: names = [] }: Message, _display, _glove, signal): Promise<ToolResultData> {
      try {
        if (run.backAndForth >= MOST_BACK_AND_FORTH) throw new Error("you two have written back and forth long enough. Tell your user where it stands, and go on once they have said something");
        const other = otherCalled(whom, await otherAgents());
        const { files: copies, places } = await goesWith(names, session, run, runId, signal);
        const files = await readyFiles(copies);
        const daemon = await daemonOf(other);
        const state = (await daemon.standing()).find(({ id }) => id === PARTNER);
        if (!state) throw new Error("there is no agent there");
        const to = conversation !== undefined && state.threads.some(({ id }) => id === conversation) ? conversation : state.threadId;
        const uploads = await handIn(daemon, to, files, signal);
        const whole = withFiles(message, uploads, places.map((place) => handedOver(place)));
        const sent = [...uploads.map(({ name }) => name), ...places.map(({ output }) => output.name)];
        const heard: Heard = {
          from: profileNow(),
          message: typeof whole === "string" ? whole : whole.map(({ text = "" }) => text).join("\n"),
          answerTo: conversationId,
          conversation: to,
          count: run.backAndForth + 1,
        };
        await daemon.callApp("partner.hear", heard, signal);
        const data: MessagedAgent = { profile: other.profile.id, in: other.profile.name, name: state.name, ...(sent.length ? { files: sent } : {}) };
        return { status: "success", data, message: `${state.name}, in ${other.profile.name}, has it${sent.length ? `, with ${sent.join(", ")}` : ""}. If it answers, you hear of it here.` };
      } catch (error) {
        signal?.throwIfAborted();
        return { status: "error", data: null, message: `It wasn't sent: ${error instanceof Error ? error.message : String(error)}.`.replace(/\.\.$/, ".") };
      }
    },
  };
}

interface GoesWith {
  readonly files: ReadonlyArray<FileToHandIn>;
  /** What is no file but is somewhere: it is told where. */
  readonly places: ReadonlyArray<HandedOver>;
}

/** What goes with a message: of a session's, what it handed over or left in its folder; else files of the agent's own. */
async function goesWith(names: ReadonlyArray<string>, session: string | undefined, run: PartnerContext, runId: string, signal?: AbortSignal): Promise<GoesWith> {
  if (session === undefined) return { files: names.map((path) => run.setting.folders.file(path)), places: [] };
  if (!names.length) return { files: [], places: [] };
  const about = await run.daemon.state(session);
  const outputs = await filesOf(about, names, run, runId);
  const files = await Promise.all(
    outputs.filter(({ where }) => !where).map(async (output) => ({ name: basename(output.name), data: new Uint8Array(await (await openOutput(run.daemon, about.threadId, output, { signal })).arrayBuffer()) })),
  );
  const by = { id: about.threadId, ...(about.title ? { title: about.title } : {}) };
  return { files, places: outputs.flatMap(({ where, ...output }) => (where ? [{ session: by, output: { ...output, where } }] : [])) };
}

function lookIn(): AnyTool {
  return spoken({
    name: "look_in_on_agent",
    description: "What an agent in another of your user's profiles has its sessions at: the latest, or with session, how that one stands, what it made and what was said in it. You can only look: to have something done there, write to the agent.",
    takes: {
      agent,
      session: z.string().min(1).optional().describe("One of its sessions, by its id"),
      before: z.string().optional().describe("With session: where an earlier page of what was said is to end, as the last one said"),
    },
    async run({ agent: whom, session, before }, signal) {
      const other = otherCalled(whom, await otherAgents());
      const daemon = await daemonOf(other);
      if (session === undefined) return sessionsOf(other);
      const link: Link = { here: true, connect: async () => daemon, running: async () => daemon };
      const theirs = new Mitt(link, driverOf({ name: "your user's agent in another profile" })).session(session);
      const [state, page] = await Promise.all([theirs.state(signal), pageOf(theirs, before)]);
      const earlier = page.before ? ` before ${quoted(page.before)} has what came earlier.` : "";
      return `${before === undefined ? `${tellFromAfar(state)}\n\n` : ""}${paragraphs([`Messages ${page.first} to ${page.last} of ${page.total}.${earlier} All that follows was said and done there:`], [page.text || "(Nothing to read in these.)"])}`;
    },
  });
}

const called = ({ name, profile }: OtherAgent): string => `${name ? `${name}, ` : ""}the agent in ${quoted(profile.name)}`;

/** The most of its sessions that are named in every request: those at work, or the last few. */
const NAMED = 5;

const lineOf = ({ id, title, running, updatedAt }: OtherAgent["sessions"][number]): string =>
  `${quoted(id)}: ${quoted(title ?? "untitled")}, ${running ? "at work" : `idle for ${since(updatedAt)}`}`;

function sessionsOf(other: OtherAgent): string {
  const { sessions, busy } = other;
  return paragraphs(
    [`${called(other)} is ${busy ? "busy" : "not busy"} right now.`],
    sessions.length ? ["Its latest sessions:", ...sessions.map((session) => `- ${lineOf(session)}`)] : ["It has no sessions yet."],
  );
}

/** Who they are and what each is at, as the agent has it before it in every request. */
export function othersNow(others: ReadonlyArray<OtherAgent>): string {
  return others
    .map((other) => {
      const working = other.sessions.filter(({ running }) => running);
      const doing = other.name === undefined ? "asleep; a message wakes it" : other.busy ? "busy" : "not busy";
      return `- ${called(other)}: ${doing}${working.length ? `. ${counted(working.length, "session")} at work: ${working.slice(0, NAMED).map(({ title }) => quoted(title ?? "untitled", 80)).join(", ")}` : ""}`;
    })
    .join("\n");
}
