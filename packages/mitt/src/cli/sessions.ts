import type { Thread, ThreadSummary } from "mitt-daemon/client";
import { isArchived } from "../protocol.js";
import { linkTo, projectAt, type Place } from "./place.js";
import { cyan, dim, green, print, short } from "./terminal.js";

export const SESSIONS_HELP = `  mitt sessions [-a]        list this project's sessions; -a: the archived ones too.
                               With --remote and no --project, those of every project there`;

/** The most sessions listed for a whole computer. */
const MOST = 200;

/** `mitt sessions`: a project's sessions, or every one on another computer. */
export async function sessionsCommand(place: Place, archived: boolean): Promise<number> {
  const everywhere = place.remote !== undefined && place.project === undefined;
  const lines = everywhere
    ? (await (await (await linkTo(place.remote)).connect()).recentThreads(MOST)).filter((session) => archived || !isArchived(session)).map(summaryLine)
    : (await (await projectAt(place)).sessions({ archived })).map((session) => sessionLine(session));
  print(lines.length ? `${lines.join("\n")}\n` : dim("No sessions yet.\n"));
  return 0;
}

const titled = ({ title }: Pick<Thread, "title">): string => (title ? short(title) : dim("(untitled)"));
const dated = (session: Thread): string => dim(`${new Date(session.updatedAt).toLocaleString()}${isArchived(session) ? "  archived" : ""}`);

/** Where a session works, unless that is the project's own folder. */
export function placeOf({ workspace: { kind, root, detail } }: Pick<Thread, "workspace">): string | undefined {
  if (kind === "project") return undefined;
  // A folder in a sandbox leads nowhere here. Its branch is where its work comes to.
  return kind === "sandbox" ? `sandbox, on branch ${String(detail?.branch)}` : `${kind} at ${root}`;
}

/** A session of the project at hand. */
export function sessionLine(session: Thread, current?: string): string {
  const { id, workspace } = session;
  const where = workspace.kind === "project" ? "" : `  ${cyan(workspace.kind)}`;
  return `${id === current ? green("▸") : " "} ${dim(id)}  ${titled(session)}${where}  ${dated(session)}`;
}

/** A session among those of every project: whether it is at work, and whose it is. */
export function summaryLine(session: ThreadSummary): string {
  const { id, workspace, running, instance } = session;
  const state = running ? green("● working") : dim("○ idle   ");
  const where = workspace.kind === "project" ? "" : `  ${cyan(workspace.kind)} ${dim(workspace.kind === "sandbox" ? String(workspace.detail?.branch) : workspace.root)}`;
  return `${state}  ${instance.name}  ${dim(id.slice(0, 8))}  ${titled(session)}${where}  ${dated(session)}`;
}
