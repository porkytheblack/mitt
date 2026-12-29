import type { GloveFoldArgs, ToolResultData } from "glove-core";
import { z } from "zod";
import { SERVICE_NAMES, USUAL_RESEARCH, type ResearchLevel, type Services, type WebConfig } from "../../../../src/project/web-config.js";
import { FROM_THE_WEB, PART_CHARS, partOf } from "../pages.js";
import { fail, ok, type AnyTool } from "../result.js";
import { ServiceError, ask, asking, httpTransport, notUnderstood, type Service, type Transport } from "./ask.js";
import { under } from "./web-search.js";

/**
 * Longer research, done at Parallel: one tool starts it and comes back at
 * once, the other fetches what came of it. The run is Parallel's to keep, by
 * an id the transcript holds, so it outlives the turn, a restart and Mitt.
 * Parallel has no way to call one back.
 */

type Settings = NonNullable<Services["parallel"]>;

const NAME = SERVICE_NAMES.parallel;
const MAX_QUESTION_CHARS = 15_000;
const MAX_WAIT_S = 60;
/** What an answer may take beyond the wait it was asked for. */
const ANSWER_MS = 20_000;

/** About how long each level takes, by Parallel's own account. */
const TAKES: Readonly<Record<ResearchLevel, string>> = {
  core: "1 to 5 minutes",
  core2x: "1 to 10 minutes",
  pro: "2 to 10 minutes",
  ultra: "3 to 25 minutes",
  ultra2x: "5 to 50 minutes",
  ultra4x: "5 to 90 minutes",
  ultra8x: "5 minutes to 2 hours",
};

const REPORT = "A report in markdown that answers the question first and then gives the evidence, with the sources cited where they are used. Say where sources disagree, and what could not be found.";

const Run = z.object({ run_id: z.string(), status: z.string(), error: z.object({ message: z.string() }).nullish() });
const Result = z.object({
  output: z.object({
    content: z.unknown(),
    basis: z.array(z.object({ citations: z.array(z.object({ title: z.string().nullish(), url: z.string() })).nullish() })).nullish(),
  }),
});

/** Parallel, asked with these settings. */
function parallel({ apiKey, baseURL = "https://api.parallel.ai" }: Settings, transport: Transport) {
  const service: Service = { name: NAME, secret: apiKey, transport };
  const headers = { "x-api-key": apiKey };
  const read = <T>(schema: z.ZodType<T>, answer: unknown): T => {
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw notUnderstood(service);
    return parsed.data;
  };
  const runAt = (id: string) => under(baseURL, `v1/tasks/runs/${encodeURIComponent(id)}`);
  return {
    start: async (question: string, processor: ResearchLevel, signal?: AbortSignal) =>
      read(Run, await ask(service, {
        method: "POST",
        url: under(baseURL, "v1/tasks/runs"),
        headers,
        body: JSON.stringify({ input: question, processor, task_spec: { output_schema: { type: "text", description: REPORT } } }),
      }, { signal })),
    run: async (id: string, signal?: AbortSignal) => read(Run, await ask(service, { method: "GET", url: runAt(id), headers }, { signal })),
    /** Its result, or undefined while it is still at work after `wait` seconds. */
    async result(id: string, wait: number, signal?: AbortSignal) {
      try {
        const answer = await ask(service, { method: "GET", url: `${runAt(id)}/result?timeout=${wait}`, headers }, { signal, timeoutMs: wait * 1_000 + ANSWER_MS });
        return read(Result, answer).output;
      } catch (error) {
        if (error instanceof ServiceError && error.status === 408) return undefined;
        throw error;
      }
    },
  };
}

/** Both tools, or none when Parallel isn't set up or the person wants no research. `current`: the web settings as they are at a call. */
export function researchTools(settings: Services["parallel"], current: () => Promise<WebConfig>, transport: Transport = httpTransport): AnyTool[] {
  if (!settings || settings.research === false) return [];
  /** As the person has it now: a level they lowered, or a key they took away, counts for the next call. */
  const now = async (): Promise<Settings> => {
    const set = (await current())?.services?.parallel;
    if (!set) throw new Error(`${NAME} isn't set up any more.`);
    return set;
  };
  return [startTool(settings, now, transport), resultTool(now, transport)];
}

function startTool(settings: Settings, now: () => Promise<Settings>, transport: Transport): GloveFoldArgs<{ question: string }> {
  const usual = settings.research || USUAL_RESEARCH;
  return {
    name: "research_start",
    description: [
      `Have ${NAME} research a question on the web: it reads many pages and writes a report with its sources. At the user's level that takes ${TAKES[usual]} and costs them money each time.`,
      "For open questions that need many sources weighed against each other; web_search and web_fetch answer the rest faster.",
      "It comes back at once with an id: go on with other work and fetch the report later with research_result. Once started it can't be called back.",
    ].join(" "),
    inputSchema: z.object({
      question: z.string().min(1).max(MAX_QUESTION_CHARS).describe("What to find out, complete in itself: the question, what it is for, what to cover and leave out, how recent it has to be. The researcher sees nothing else of this conversation"),
    }),
    // Each one costs the person money, and the question goes to the service.
    requiresPermission: async () => (await now().catch(() => settings)).ask !== false,
    do: ({ question }, _display, _glove, signal) => asking(async () => {
      const set = await now();
      if (set.research === false) return fail("The user has switched longer research off. Use web_search and web_fetch.");
      const level = set.research ?? USUAL_RESEARCH;
      const run = await parallel(set, transport).start(question, level, signal);
      return ok(`Research ${run.run_id} has started, at the level "${level}": about ${TAKES[level]}. Fetch the report with research_result when you need it, or when the user next writes.`);
    }, signal, "The user stopped this. If the research had started by then, it runs to its end at the service."),
  };
}

type ResultInput = { id: string; wait?: number; offset?: number };

function resultTool(now: () => Promise<Settings>, transport: Transport): GloveFoldArgs<ResultInput> {
  return {
    name: "research_result",
    description: [
      "Fetch the report of a research started with research_start, or learn that it is still at work.",
      `wait keeps you here for up to ${MAX_WAIT_S} seconds until it is done: use it when nothing else is left to do, a few times at most. After that, tell the user what is under way and end your turn: the research goes on, and you can fetch it in a later one.`,
      `A long report comes in parts of about ${PART_CHARS} characters: pass offset to read on.`,
    ].join(" "),
    inputSchema: z.object({
      id: z.string().regex(/^[\w-]{1,200}$/, "the id research_start gave").describe("The id research_start gave"),
      wait: z.number().int().min(0).max(MAX_WAIT_S).optional().describe("Seconds to wait for it. Default 0"),
      offset: z.number().int().min(0).optional().describe("Character of the report to start from. Default 0"),
    }),
    do: ({ id, wait = 0, offset = 0 }, _display, _glove, signal) => asking(async () => {
      const service = parallel(await now(), transport);
      const { status, error } = await service.run(id, signal).catch((failure: unknown) => {
        throw failure instanceof ServiceError && failure.status === 404 ? new Error(`${NAME} has no research with the id ${id}.`) : failure;
      });
      if (status === "failed" || status === "cancelled") return fail(`The research ${id} ${status === "failed" ? `failed${error ? `: ${error.message}` : ""}` : "was called off"}. There is no report.`);
      if (status !== "completed" && wait === 0) return ok(atWork(id, status));
      const output = await service.result(id, wait, signal);
      return output ? report(id, output, offset) : ok(atWork(id, "running"));
    }, signal, `The user stopped the wait. The research ${id} goes on at the service.`),
  };
}

const atWork = (id: string, status: string): string => `The research ${id} is ${status === "queued" ? "waiting to begin" : "still at work"}.`;

function report(id: string, { content, basis }: z.infer<typeof Result>["output"], offset: number): ToolResultData {
  const written = typeof content === "string" ? content.trim() : JSON.stringify(content, null, 2);
  const titles = new Map<string, string>();
  for (const { title, url } of (basis ?? []).flatMap(({ citations }) => citations ?? [])) if (!titles.get(url)) titles.set(url, title?.trim() ?? "");
  const sources = [...titles].map(([url, title]) => `- ${title ? `${title} — ` : ""}${url}`);
  if (!written) return fail(`The research ${id} is done, but its report is empty.`);
  const text = `${written}${sources.length ? `\n\nSources it used:\n${sources.join("\n")}` : ""}`;
  if (offset > 0 && offset >= text.length) return fail(`offset ${offset} is past the end of the report, which has ${text.length} characters.`);
  return ok(`Research ${id}\n${FROM_THE_WEB}\n\n${partOf(text, offset, "research_result")}`);
}
