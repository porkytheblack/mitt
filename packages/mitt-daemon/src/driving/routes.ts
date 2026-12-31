import { InvalidRequestError } from "../errors.js";
import { bodyOf, queried, route, textOf, type Route } from "../routing.js";
import type { Driving } from "./driving.js";
import { readAnswer, readSay, readStart, readWaiting } from "./requests.js";
import { LONGEST_WAIT_S } from "./state.js";

/** What whoever drives threads asks for. `bytes` is the most a message may hold. */
export function drivingRoutes(driving: Driving, bytes: number): Route[] {
  return [
    route("POST", "/daemon/start", async (request) => driving.start(readStart(await bodyOf(request, bytes)))),
    route("POST", "/daemon/threads/:id/messages", async (request, { id }) => driving.say(id!, readSay(await bodyOf(request, bytes)))),
    route("GET", "/daemon/threads/:id/state", async (request, { id }, signal) => {
      const seconds = secondsOf(queried(request, "wait"));
      const known = queried(request, "known")?.split(",").filter(Boolean);
      return driving.state(id!, seconds > 0 ? { ms: seconds * 1_000, signal, ...(known ? { known } : {}) } : undefined);
    }),
    route("POST", "/daemon/threads/:id/answer", async (request, { id }) => driving.answer(id!, readAnswer(await bodyOf(request)))),
    route("POST", "/daemon/threads/:id/take-back", async (request, { id }) => driving.takeBack(id!, readWaiting(await bodyOf(request)))),
    route("POST", "/daemon/threads/:id/reads", async (request, { id }) => ({ reads: await driving.reads(id!, textOf(await bodyOf(request), "event")) })),
    route("POST", "/daemon/threads/:id/stop", async (_request, { id }) => driving.stop(id!)),
  ];
}

function secondsOf(value: string | undefined): number {
  if (value === undefined) return 0;
  const seconds = Number(value);
  if (!value.trim() || !Number.isFinite(seconds) || seconds < 0) throw new InvalidRequestError("wait must be a number of seconds.");
  return Math.min(seconds, LONGEST_WAIT_S);
}
