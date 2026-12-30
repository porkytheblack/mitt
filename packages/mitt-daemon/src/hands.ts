import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import { complaintOf, seeOff, type Process } from "./computer/index.js";
import { HANDS_PROTOCOL } from "./hands-line.js";
import type { PluginHost } from "./plugin-host.js";

export type HandsOf = Pick<PluginHost, "handsOf">;

/**
 * Gives a run a line to a workspace that isn't on this computer. The daemon
 * starts the hands there and passes bytes on, both ways, without reading them:
 * a run never learns how its machine is reached, nor with whose key.
 */
export async function joinHands(root: string, socket: Duplex, plugins: HandsOf): Promise<void> {
  const gone = goneSignal(socket);
  const hands = await plugins.handsOf(root, gone);
  if (!socket.destroyed) socket.write(`HTTP/1.1 101 ${STATUS_CODES[101]}\r\nconnection: upgrade\r\nupgrade: ${HANDS_PROTOCOL}\r\n\r\n`);
  await passOn(socket, hands, gone);
}

/** Aborts once whoever asked has gone, or has nothing more to say. A socket only says so while it is read, and nothing is to be read yet: the hands speak first. */
function goneSignal(socket: Duplex): AbortSignal {
  const gone = new AbortController();
  socket.once("end", () => gone.abort());
  socket.once("close", () => gone.abort());
  socket.resume();
  return gone.signal;
}

/** Passes bytes on until either side has gone, then sees the other off. */
async function passOn(socket: Duplex, hands: Process, gone: AbortSignal): Promise<void> {
  const complaint = complaintOf(hands);
  let silent = true;
  hands.stdout.once("data", () => (silent = false));
  socket.pipe(hands.stdin);
  hands.stdout.pipe(socket, { end: false });
  await Promise.race([aborted(gone), hands.exited]);
  hands.stdout.unpipe(socket);
  // Hands that never got to work say why on the line instead.
  if (!socket.destroyed) socket.end(silent ? complaint() : undefined);
  await seeOff(hands);
}

const aborted = (signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true })));
