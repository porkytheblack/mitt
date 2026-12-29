import { setTimeout as sleep } from "node:timers/promises";
import { openLine, type OpenLine, type OpenLineOptions } from "../line/index.js";
import type { Process } from "./computer.js";
import { complaintOf } from "./output.js";

/*
 * A carrier is the program here that a line to another computer goes through:
 * `docker exec`, `ssh`. It ends by itself when the line does, unless what is
 * at the other end won't hear of it.
 */

/** How long a carrier may stay once its line is over: the other end has things to put away. */
const AWAY_MS = 5_000;
/** How long a carrier that has nothing more to pass on may take to say why. */
const LAST_WORDS_MS = 1_000;

/** Opens the line that a program was started to carry. Once that is over, or came to nothing, the program goes too. */
export async function openLineOver(carrier: Process, options?: OpenLineOptions): Promise<OpenLine> {
  const complaint = complaintOf(carrier);
  // What it passes on may end before its complaint is here, which is all here once it has exited.
  const whyNot = async () => {
    await Promise.race([carrier.exited, sleep(LAST_WORDS_MS, undefined, { ref: false })]).catch(() => undefined);
    return complaint();
  };
  const opening = openLine({ from: carrier.stdout, to: carrier.stdin, whyNot }, options);
  const over = () => seeOff(carrier);
  opening.then(({ line }) => line.lost).then(over, over);
  return opening;
}

/** Sees off a carrier whose line is over. Resolves once it is gone: by itself, or made to. */
export async function seeOff(carrier: Process): Promise<void> {
  carrier.stdin.end();
  carrier.stdout.resume();
  const overdue = setTimeout(() => carrier.stop(), AWAY_MS);
  const gone = () => clearTimeout(overdue);
  await carrier.exited.then(gone, gone);
}
