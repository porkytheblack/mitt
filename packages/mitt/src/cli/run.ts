import { titleOf } from "mitt-daemon/client";
import type { Project, Thread } from "../client/project.js";
import { runTurn } from "../client/turn.js";
import { demoContext } from "../models/demo.js";
import { ARCHIVED_SETTING, isArchived, KIT_SETTING } from "../protocol.js";
import { kitNamed } from "../setup/kit-named.js";
import { answerUnattended, askAtTerminal } from "./approvals.js";
import { LineReader } from "./line-reader.js";
import { projectAt, type SessionOptions } from "./place.js";
import { requireModel, requireReviewer } from "./preflight.js";
import { placeOf } from "./sessions.js";
import { printOutcome, printingHandlers } from "./stream.js";
import { dim } from "./terminal.js";
import { offerTrust } from "./trust.js";

export const RUN_HELP = `  mitt run [options] <msg>  send one message, print the reply, exit
      --plan                   read-only: investigate and plan, change nothing
      --auto                   auto mode: a reviewer answers approvals, escalating to you
      --yes                    approve every request (otherwise denied when not interactive)
      --project <folder>       work in this folder's project, not the one you are in
      --create                 make that folder if it isn't there`;

export interface RunOptions extends SessionOptions {
  /** Approves what asks, but for what is always the person's to decide. */
  readonly yes: boolean;
}

/** `mitt run`: one message, its reply, and an exit code for scripts. */
export async function runCommand(words: ReadonlyArray<string>, options: RunOptions): Promise<number> {
  const text = words.join(" ").trim() || (process.stdin.isTTY ? "" : (await readStdin()).trim());
  if (!text) throw new Error("mitt run needs a message.");
  const project = await projectAt(options);
  requireModel(project);
  if (options.mode === "auto") requireReviewer(project);
  const session = await sessionFor(project, text, options);
  const input = process.stdin.isTTY && !options.yes ? new LineReader() : undefined;
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  try {
    await offerTrust(project, input, session.workspace.kind);
    const handlers = printingHandlers(input ? askAtTerminal(input, project) : answerUnattended(options.yes));
    const result = await runTurn(project, session, text, handlers, { mode: options.mode, signal: controller.signal, context: demoContext() });
    printOutcome(result);
    const place = placeOf(session);
    process.stderr.write(dim(`session ${session.id}${place ? ` (${place})` : ""}\n`));
    return result.status === "completed" ? 0 : 1;
  } finally {
    input?.close();
  }
}

/** The session the message is for: a new one, unless the options name one. What they ask for is looked at before one is made. */
async function sessionFor(project: Project, text: string, { session: id, latest, workspace, kit }: RunOptions): Promise<Thread> {
  const chosen = kit === undefined ? undefined : kitNamed(await project.kits(), kit);
  const session = id ? await project.session(id) : latest ? (await project.sessions())[0] : await project.newSession({ title: titleOf(text), workspace });
  if (!session) throw new Error(`No session ${id ? `${id} ` : ""}in this project.`);
  const changes = { ...(chosen ? { [KIT_SETTING]: chosen.id } : {}), ...(isArchived(session) ? { [ARCHIVED_SETTING]: null } : {}) };
  return Object.keys(changes).length ? project.configureSession(session, changes) : session;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
