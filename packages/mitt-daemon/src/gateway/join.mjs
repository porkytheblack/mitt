// @ts-check
import { finished } from "node:stream/promises";

/** How long a socket may stand still once its other end has gone, while the last of what that said is still on its way. */
const LINGER_MS = 30_000;

/** What the other end hears of a socket that broke instead of coming to its end. */
const BROKE = { message: "The connection broke.", code: "ECONNRESET" };

/**
 * Joins a socket here with one at the other end of a channel, so that they are
 * one connection: what comes in here is said there, either side may stop
 * talking and still listen, and one that breaks breaks the other.
 * @param {import("../line/line.mjs").Channel} channel
 * @param {import("node:net").Socket} socket
 * @param {{ readonly to: number, readonly from: number }} streams The channel's stream to the other end, and the one from there.
 */
export function join(channel, socket, { to, from }) {
  const said = channel.writable(to);
  const heard = channel.readable(from);
  socket.on("error", () => undefined); // It closes then, and that is seen to below.
  socket.pipe(said);
  heard.pipe(socket);

  const over = () => {
    const saidAll = socket.readableEnded ? finished(said) : Promise.reject(new Error(BROKE.message));
    saidAll.then(
      () => channel.close({ ok: true }),
      () => channel.close({ error: BROKE }),
    );
  };
  if (socket.destroyed) over();
  else socket.once("close", over);

  channel.closed
    .then(() => {
      socket.setTimeout(LINGER_MS, () => socket.destroy());
      return finished(heard);
    })
    .then(
      () => socket.destroySoon(),
      () => socket.resetAndDestroy(),
    );
}
