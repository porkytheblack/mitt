import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { FromResults } from "../../results/from.js";
import { earlierResults, findResults, handOn } from "../../results/hand-on.js";
import { paramsOf } from "./params.js";

const Id = z.string().min(1);
const Named = z.strictObject({ from: FromResults });
const Given = z.strictObject({ threadId: Id, from: FromResults });
const Asked = z.strictObject({ threadId: Id });

/** Going on in one session from what others handed over. `from`: a list of `{ session, result, version? }`. */
export const resultsMethods: Readonly<Record<string, AppMethod>> = {
  /** What they are, and the project to go on in, if they say: `{ from }` answers `{ results: [{ session, output }], project? }`. */
  "results.find": async (params, call) => findResults(call, paramsOf(Named, params).from),
  /** Gives them to a session: `{ threadId, from }` answers `{ beside }`, texts that go after the words of the message to it. */
  "results.handOn": async (params, call) => {
    const { threadId, from } = paramsOf(Given, params);
    return { beside: await handOn(call, threadId, from) };
  },
  /** What the other sessions of a session's project handed over, the latest first: `{ threadId }` answers `{ results: [{ session, output }] }`. */
  "results.earlier": async (params, call) => ({ results: await earlierResults(call, paramsOf(Asked, params).threadId) }),
};
