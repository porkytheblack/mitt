import { isArchived } from "../protocol.js";
import { linkTo } from "./place.js";
import { summaryLine } from "./sessions.js";
import { dim, print } from "./terminal.js";

export const PS_HELP = `  mitt ps [-a]              sessions at work now, in every project; -a: recent ones too`;

/** `mitt ps`: what the daemon is working on, across projects, like `docker ps`. */
export async function psCommand(all: boolean, remote?: string): Promise<number> {
  const daemon = await (await linkTo(remote)).running();
  if (!daemon) {
    print(dim("The daemon isn't running, so nothing is at work (mitt daemon start).\n"));
    return 0;
  }
  const threads = await daemon.recentThreads(all ? 50 : 500);
  const shown = threads.filter((thread) => thread.running || (all && !isArchived(thread)));
  if (shown.length === 0) {
    print(dim(all ? "No sessions yet.\n" : "Nothing at work. mitt ps -a lists recent sessions.\n"));
    return 0;
  }
  for (const thread of shown) print(`${summaryLine(thread)}\n`);
  return 0;
}
