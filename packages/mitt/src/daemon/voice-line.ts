import { setTimeout as sleep } from "node:timers/promises";
import { NotFoundError, type AppLine, type EndedLine } from "mitt-daemon";
import { callLog, callOn, isGoing } from "../voice/calls.js";
import { LINE_PATH, SECRET_HEADER, type ToPage } from "../voice/line.js";

/** The run of a call takes a moment to begin, and the page asks for it at once. */
const OPENS_WITHIN_MS = 20_000;
const LOOKS_EVERY_MS = 50;

/** Where the page's line to a call leads: `/voice/<id>`. */
export async function voiceLine(path: string): Promise<AppLine | EndedLine> {
  const [, id] = /^\/voice\/([\w-]+)$/.exec(path) ?? [];
  const log = id === undefined ? undefined : await callLog(id);
  if (!log) throw new NotFoundError("There is no such call.");
  for (const until = Date.now() + OPENS_WITHIN_MS; Date.now() < until; await sleep(LOOKS_EVERY_MS)) {
    const on = await callOn();
    if (on?.id !== id || !isGoing(on)) break;
    if (on.open) return { port: on.open.port, path: LINE_PATH, headers: { [SECRET_HEADER]: on.open.secret } };
  }
  const { endedBecause = "failed", problem } = await log.read();
  return { ended: endedBecause, messages: problem ? [JSON.stringify({ t: "error", message: problem } satisfies ToPage)] : [] };
}
