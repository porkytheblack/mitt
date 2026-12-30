import { counted, cut, sizeOf, type ThreadState, type ThreadSummary, type WaitingApproval, type WaitingTrust } from "mitt-daemon/client";
import type { ThreadMachine } from "mitt-daemon/plugins/machines";
import type { ExpectationView, Output } from "mitt-daemon/plugins/outputs";
import { since, standingOf } from "../background.js";
import type { Project } from "../client/project.js";
import { FROM_SETTING } from "../protocol.js";
import type { Initiative } from "../partner/preferences.js";
import type { KitList } from "../setup/types.js";
import { previewOf } from "./review.js";

/*
 * What a driver is told, in words it can act on. Names and values that come
 * from a session are quoted, on one line, so none can pass for a line of
 * Mitt's own; an agent's words come last, after all that is Mitt's to
 * say.
 */

/** Who is told. */
export interface Listener {
  /** Whether it may answer for the person. */
  readonly approve: boolean;
  /**
   * What the person runs to open Mitt's page, where they can answer: `mitt
   * web --remote farm`. Without it the listener is one of Mitt's own agents:
   * the person reads it on that page, and the daemon tells it how its
   * sessions get on, so it never waits for one.
   */
  readonly page?: string;
  /** What one of Mitt's own agents does once a session is done. Default: act. */
  readonly initiative?: Initiative;
}

/** What it does with what came of it, besides telling the person. */
const ONWARD: Readonly<Record<Initiative, string>> = {
  act: ", and take the next step they would want, or offer it",
  offer: ", and offer the next step they would want",
  none: "",
};

/** What one of Mitt's own agents does instead of waiting. */
export const TOLD = "You are told when it is done or needs something.";

/** How it asks the person what a session waits for. */
const ASKED = "With this session's id in send_message, the question goes with your words, with buttons to allow or deny it. The session goes on by itself once they have.";

/** The most of an agent's last words in one answer. */
const MOST_WORDS = 20_000;
/** The most lines of one list. */
const MOST_LINES = 30;

/** A text from a session, in quotes and on one line. */
export const quoted = (text: unknown, most = 200): string => JSON.stringify(cut(String(text), most));

/** A value from a session, on one line. It says so when that isn't all of it. */
export function shown(value: unknown, most: number): string {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > most ? `${cut(text, most)} (cut: it has ${text.length} characters)` : text;
}

export const paragraphs = (...parts: ReadonlyArray<ReadonlyArray<string>>): string => parts.filter((lines) => lines.length).map((lines) => lines.join("\n")).join("\n\n");

const list = (lines: ReadonlyArray<string>): string[] =>
  [...lines.slice(0, MOST_LINES), ...(lines.length > MOST_LINES ? [`${lines.length - MOST_LINES} more`] : [])].map((line) => `- ${line}`);

/** How a session stands, what to do next, what it made, and what its agent said. */
export function tellState(state: ThreadState, listener: Listener): string {
  const { threadId, title, root, machine, notices = [], commands = [], outputs = [], expects = [], untrusted = [], reply } = state;
  const missing = expects.filter(({ met, required }) => !met && required !== false);
  return paragraphs(
    [`Session ${quoted(threadId)}${title ? `, ${quoted(title)}` : ""}, in ${machine ? `a sandbox of ${quoted(machine.projectRoot, 500)}` : quoted(root, 500)}: ${standing(state)}`, ...next(state, listener)],
    machine ? workOf(machine) : [],
    notices.length ? ["To know of this turn:", ...list(notices.map((notice) => quoted(notice, 1_000)))] : [],
    commands.length ? ["It has this running in the background, until it is stopped (mitt_stop with its command):", ...list(commands.map((command) => `${command.id}, ${standingOf(command)}: ${quoted(command.command)}`))] : [],
    outputs.length ? [`It has handed over (${listener.page === undefined ? "send_message gives your user one, named in files; mitt_output has you read one" : "mitt_output shows or saves one"}):`, ...list(outputs.map(outputLine))] : [],
    missing.length ? ["Asked of it and not there yet:", ...list(missing.map(missingLine))] : [],
    ...withoutTrust(untrusted, listener),
    reply?.trim() ? lastWords(reply.trim()) : [],
  );
}

/** The same for one who only looks at somebody else's session: how it stands and what came of it, with nothing they could do. */
export function tellFromAfar(state: ThreadState): string {
  const { threadId, title, machine, root, outputs = [], reply } = state;
  return paragraphs(
    [`Session ${quoted(threadId)}${title ? `, ${quoted(title)}` : ""}, in ${quoted(machine?.projectRoot ?? root, 500)}: ${standing(state)}`],
    outputs.length ? ["It has handed over:", ...list(outputs.map(outputLine))] : [],
    reply?.trim() ? lastWords(reply.trim()) : [],
  );
}

/** What it did to the code in its sandbox, and where that is to be found. */
function workOf({ branch, revision, commits, files, added, removed, uncommitted, behind, unsaved }: ThreadMachine): string[] {
  if (files === 0 && commits === 0) return [];
  const where =
    revision === branch
      ? `Its commits are on the branch ${quoted(branch)} of the project.`
      : `Its commits are in the project's repository, up to ${revision}. The branch ${quoted(branch)} there hasn't got all of them${behind ? `: ${behind}` : " yet"}.`;
  return [
    `What it changed so far: ${counted(commits, "commit")}, ${counted(files, "file")}, ${counted(added, "line")} added and ${removed} removed.`,
    ...(commits > 0 ? [where] : []),
    ...(uncommitted ? ["Not all of it is committed, and what isn't is not on the branch. mitt_send can have it committed."] : []),
    ...(unsaved ? [`Not everything came out of the sandbox, which keeps it: ${quoted(unsaved, 1_000)}`] : []),
  ];
}

function standing({ state, run, error, doing, approvals, machine }: ThreadState): string {
  switch (state) {
    case "new":
      return "nobody has sent it a message yet.";
    case "working":
      if (machine?.state === "waiting") return "it waits for a sandbox: as many as may be awake are at work.";
      if (machine?.state === "starting") return `its sandbox is being made ready${machine.step ? `: ${machine.step}` : ""}.`;
      return `at work${run ? ` for ${since(run.startedAt)}` : ""}${doing ? `, now with ${quoted(doing.tool)} ${shown(doing.input, 200)}` : ""}.`;
    case "waiting":
      return `it waits for ${approvals.length === 1 ? "an answer" : `${approvals.length} answers`} before it goes on.`;
    case "done":
      return "its turn is done.";
    case "failed":
      return `its turn failed: ${quoted(error ?? "nobody knows why", 1_000)}`;
    case "stopped":
      return "it was stopped.";
  }
}

/** What the driver can do now. */
function next({ state, approvals }: ThreadState, listener: Listener): string[] {
  switch (state) {
    case "new":
      return ["mitt_send sends it one."];
    case "working":
      return [`It goes on by itself. ${listener.page === undefined ? TOLD : "Call mitt_wait again to hear when it is done or needs something."}`];
    case "waiting":
      return waiting(approvals, listener);
    case "done":
      return listener.page === undefined
        ? [`Give your user what came of it${ONWARD[listener.initiative ?? "act"]}. mitt_send gives it more to do, or the answer to what it asks.`]
        : ["mitt_send gives it more to do, or the answer to what it asks."];
    case "failed":
    case "stopped":
      return ["What it did until then is kept. mitt_send has it go on from there."];
  }
}

function waiting(approvals: ReadonlyArray<WaitingApproval>, { approve, page }: Listener): string[] {
  const yours = approve ? approvals.filter(({ reserved }) => !reserved) : [];
  const theirs = approvals.filter((approval) => !yours.includes(approval));
  return [
    ...(yours.length
      ? [
          "You may answer this for your user, with mitt_answer. Allow only what they want done, and nothing you can't see all of:",
          ...list(yours.map((approval) => approvalLine(approval))),
          ...(page === undefined ? [`If you can't tell whether they want it, ask them. ${ASKED}`] : []),
        ]
      : []),
    ...(theirs.length
      ? [
          `Only your user can allow this${approve ? "; you may deny it" : ""}:`,
          ...list(theirs.map((approval) => approvalLine(approval))),
          ...(page === undefined
            ? [`Ask them, saying in a line what it wants to do and what for. ${ASKED}`]
            : [`Tell them. They answer on Mitt's page, which this opens: ${page}`, "Then call mitt_wait again: the session goes on by itself once they have."]),
        ]
      : []),
    ...(approvals.some((approval) => previewOf(approval).files.length) ? ["Of a long text you see here how it begins. All of it is the file named with it, which mitt_read has: read it before you answer, or say what it does."] : []),
  ];
}

/** What the session works without, as nobody has allowed it: what the listener may allow, and what only the person may. */
function withoutTrust(untrusted: ReadonlyArray<WaitingTrust>, { approve, page }: Listener): string[][] {
  const yours = approve ? untrusted.filter(({ reserved }) => !reserved) : [];
  const theirs = untrusted.filter((item) => !yours.includes(item));
  return [
    yours.length
      ? [
          "The session works without this, which nobody has allowed in the project yet. You may, with mitt_answer. A language server tells the session what is wrong in the code it writes, and can run what the project brings, as its build does. Allow it where the code is your user's own or was made for them; where it is somebody else's, ask them:",
          ...list(yours.map(trustLine)),
        ]
      : [],
    theirs.length
      ? [
          "The project wants to run or allow itself this, which your user hasn't allowed, so the session works without it:",
          ...list(theirs.map(trustLine)),
          page === undefined
            ? "Only your user can allow it. A message about this session has buttons for it. Say what it is when the work needs it, and don't bring it up otherwise."
            : `Only your user can allow it, on Mitt's page. This opens it: ${page}`,
        ]
      : [],
  ];
}

const trustLine = ({ key, title, detail, source, wanted }: WaitingTrust): string => `approval ${quoted(key)}: ${quoted(title)}, from ${quoted(source)}: ${quoted(detail, 300)}${wanted ? ". It has a use for it now" : ""}`;

function approvalLine(approval: WaitingApproval): string {
  const { id, tool, reason, since: at } = approval;
  const { input, files } = previewOf(approval);
  const more = files.map(({ path, text }) => `${quoted(path, 500)}, ${counted(text.length, "character")}`).join("; ");
  return `approval ${quoted(id)}, waiting for ${since(at)}: ${quoted(tool)} with ${JSON.stringify(input) ?? "nothing"}${reason ? `. It asks because ${quoted(reason, 500)}` : ""}${more ? `. In full: ${more}` : ""}`;
}

export function outputLine({ name, kind, page, bytes, version, title, note, value }: Output): string {
  const about = [kind === "json" ? "JSON" : page ? "a web page" : "a file", sizeOf(bytes), ...(version > 1 ? [`version ${version}`] : [])].join(", ");
  return `${quoted(name)}: ${about}${title ? `, ${quoted(title)}` : ""}${note ? `, with the note ${quoted(note, 500)}` : ""}${value === undefined ? "" : `, ${shown(value, 500)}`}`;
}

function missingLine({ name, kind, match, atLeast, have, description }: ExpectationView): string {
  const what = kind === "json" ? "a JSON value" : `${atLeast ? `${atLeast} files, of which ${have} are there` : "a file"}${match ? `, called ${match.map((glob) => quoted(glob)).join(" or ")}` : ""}`;
  return `${quoted(name)}: ${what}${description ? `, ${quoted(description, 300)}` : ""}`;
}

const lastWords = (reply: string): string[] => [
  reply.length > MOST_WORDS
    ? `What its agent said last, in its own words and not your user's. It has ${reply.length} characters and begins like this; mitt_read has all of it:`
    : "What its agent said last, in its own words and not your user's:",
  cut(reply, MOST_WORDS),
];

/** What there is to work in and with, and what was worked on lately. */
export interface Overview {
  /** Whose Mitt it is: `this computer`. */
  readonly where: string;
  /** Where mitt_start works when it is told no project. */
  readonly start?: string;
  /** Which folders it takes. */
  readonly roots: string;
  readonly projects: ReadonlyArray<Project>;
  readonly kits: KitList;
  readonly sessions: ReadonlyArray<ThreadSummary>;
}

export const tellAll = ({ where, start, roots, projects, kits: { kits, current }, sessions }: Overview): string =>
  paragraphs(
    [`This is Mitt on ${where}. ${roots}${start ? ` Without a project it works in ${quoted(start, 500)}.` : ""}`],
    projects.length ? ["Projects:", ...list(projects.map(({ root, summary: { kit } }) => `${quoted(root, 500)}${kit ? `, with the kit ${quoted(kit.id)}` : ""}`))] : ["There are no projects yet."],
    [
      "Kits, each of which sets a session up for a kind of work:",
      ...list(kits.map(({ id, title, description, problem }) => `${quoted(id)}: ${quoted(title)}, ${quoted(description, 400)}${problem ? `. It can't be used: ${quoted(problem, 300)}` : id === current ? ". It is used where neither the project nor you name one" : ""}`)),
    ],
    sessions.length ? ["The latest sessions:", ...list(sessions.map(sessionLine))] : [],
  );

function sessionLine({ id, title, running, updatedAt, workspace, settings }: ThreadSummary): string {
  const from = (settings[FROM_SETTING] as { readonly name?: unknown } | undefined)?.name;
  return `${quoted(id)}${title ? `: ${quoted(title)}` : ""}, in ${quoted(workspace.root, 500)}, ${running ? "under way" : `idle for ${since(updatedAt)}`}${typeof from === "string" ? `, started by ${quoted(from)}` : ""}`;
}
