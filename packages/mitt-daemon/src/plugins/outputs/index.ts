import { join } from "node:path";
import { Drafts } from "../../drafts.js";
import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";
import { readDelivery } from "./delivery.js";
import { readExpectations } from "./expectations.js";
import { Results } from "./results.js";

export type { Delivery } from "./delivery.js";
export type { Expectation, ExpectationView } from "./expectations.js";
export { brief, type Kind, type Output, type OutputVersion } from "./output.js";
export { WHATS, type Place, type What, type Whereabouts } from "./place.js";
export { DELIVERED, EXPECTED, type Delivered, type Refused, type ResultList } from "./results.js";
export type { JsonObject } from "./schema.js";
export type { ZipEntry } from "./zip.js";

/**
 * What a thread hands back, kept apart from what it did on the way: files,
 * folders as zips, JSON, and where something is that is no file, such as a
 * site that is live and its repository. Every version of each is kept. Whoever starts the work
 * can say beforehand what they want back, and what is handed over is held to it.
 *
 * - `list({ threadId })`: what there is, and what is expected;
 * - `expect({ threadId, expects, anew? })`: what the thread is asked for from now on;
 * - `deliver(…)`: keeps something, or answers `{ refused }` when it isn't what
 *   is expected. Runs call it (see `Delivery`).
 *
 * `file?threadId&id[&version]` is a result's bytes. Of one that is a web page,
 * `page?threadId&id[&version][&path]` is the page, or a file that came with it.
 */
export function outputsPlugin(): DaemonPlugin {
  let results: Results | undefined;
  const started = (): Results => {
    if (!results) throw new Error("The outputs plugin hasn't started.");
    return results;
  };
  return {
    name: "outputs",
    async start({ home, emit }) {
      results = new Results(home, await Drafts.open(join(home, ".drafts")), emit);
    },
    threadState: async (threadId) => ({ ...(await started().list(threadId)) }),
    keeps: async ({ threadId }) => (threadId ? [{ path: started().folderOf(threadId) }] : []),
    expecting(expects) {
      const asked = readExpectations(expects);
      return async (threadId) => void (await started().expect(threadId, asked, { anew: true }));
    },
    methods: {
      list: async (params) => started().list(threadIdOf(paramsOf("outputs.list", params).threadId)),
      async expect(params) {
        const { threadId, expects, anew } = paramsOf("outputs.expect", params);
        return { expects: await started().expect(threadIdOf(threadId), readExpectations(expects), { anew: anew === true }) };
      },
      deliver: async (params, { signal }) => started().deliver(readDelivery(params), signal),
    },
    files: {
      file: async ({ threadId, id = "", version }) => started().file(threadIdOf(threadId), id, versionOf(version)),
      page: async ({ threadId, id = "", version, path = "" }) => started().page(threadIdOf(threadId), id, path, versionOf(version)),
    },
  };
}

function versionOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9]\d{0,8}$/.test(value)) throw new InvalidRequestError('"version" must be a whole number from 1.');
  return Number(value);
}
