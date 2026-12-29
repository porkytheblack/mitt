import type { GloveFoldArgs } from "glove-core";
import { z } from "zod";
import { plainText } from "../../../../src/project/net.js";
import { SERVICE_NAMES, searchersOf, type SearcherId, type WebConfig } from "../../../../src/project/web-config.js";
import { FROM_THE_WEB, oneLine } from "../pages.js";
import { ok } from "../result.js";
import { ServiceError, ask, asking, httpTransport, notUnderstood, type Service, type ServiceRequest, type Transport } from "./ask.js";

/** `web_search`: asks one of the services that find pages, and lists what it found. */

const DEFAULT_RESULTS = 5;
const MAX_RESULTS = 10;
const SNIPPET_CHARS = 300;
/** For services that bring passages of the page rather than a line about it. */
const PASSAGE_CHARS = 1_200;

export interface SearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  /** The day it was published, when the service knows. */
  readonly published?: string;
}

export interface SearchQuery {
  readonly query: string;
  readonly count: number;
  /** What the agent wants to find out, for services that take it. */
  readonly goal?: string;
}

/** How to ask one service, and how to read its answer. */
interface Searcher extends Omit<Service, "transport"> {
  /** What it is good at, for the agent to choose by and to ask it well. */
  readonly about: string;
  readonly takesGoal?: boolean;
  readonly passages?: boolean;
  request(query: SearchQuery): Omit<ServiceRequest, "signal">;
  /** The results in its answer, or undefined if it is not the answer expected. */
  results(answer: unknown): SearchResult[] | undefined;
}

type Settings = NonNullable<NonNullable<WebConfig>["services"]>;

/** Reads an answer with a list of results, each made into one of ours. */
const listOf = <T extends z.ZodType>(item: T, read: (result: z.infer<T>) => SearchResult) => {
  const answered = z.object({ results: z.array(item) });
  return (answer: unknown): SearchResult[] | undefined => {
    const parsed = answered.safeParse(answer);
    return parsed.success ? parsed.data.results.map(read) : undefined;
  };
};

const text = z.string().nullish().transform((value) => value ?? "");
const texts = z.array(z.string()).nullish().transform((value) => value ?? []);
const dayOf = (date: string): { published?: string } => (/^\d{4}-\d{2}-\d{2}/.test(date) ? { published: date.slice(0, 10) } : {});

/** Tavily's and SearXNG's answers: titled results, each with a line about it. */
const titledResults = listOf(z.object({ title: text, url: z.string(), content: text }), ({ title, url, content }) => ({ title, url, snippet: content }));

const BraveAnswer = z.object({
  web: z.object({ results: z.array(z.object({ title: text, url: z.string(), description: text })) }).optional(),
});

const SEARCHERS: { readonly [Id in SearcherId]: (settings: NonNullable<Settings[Id]>) => Omit<Searcher, "name"> } = {
  exa: ({ apiKey, baseURL = "https://api.exa.ai" }) => ({
    secret: apiKey,
    about: "finds pages by what they are about: describe the page you want in a sentence rather than in keywords. Brings passages",
    takesGoal: true,
    passages: true,
    request: ({ query, count, goal }) => ({
      method: "POST",
      url: under(baseURL, "search"),
      headers: { "x-api-key": apiKey },
      body: JSON.stringify({ query, type: "auto", numResults: count, contents: { highlights: true }, ...(goal ? { objective: goal } : {}) }),
    }),
    results: listOf(z.object({ title: text, url: z.string(), publishedDate: text, highlights: texts }), ({ title, url, publishedDate, highlights }) =>
      ({ title, url, snippet: highlights.join(" … "), ...dayOf(publishedDate) })),
  }),
  parallel: ({ apiKey, baseURL = "https://api.parallel.ai" }) => ({
    secret: apiKey,
    about: "takes three to six keywords as the query, and what you want to find out as the goal. Brings passages picked for the goal",
    takesGoal: true,
    passages: true,
    request: ({ query, goal }) => ({
      method: "POST",
      url: under(baseURL, "v1/search"),
      headers: { "x-api-key": apiKey },
      body: JSON.stringify({ mode: "fast", search_queries: [query], ...(goal ? { objective: goal } : {}) }),
    }),
    results: listOf(z.object({ title: text, url: z.string(), publish_date: text, excerpts: texts }), ({ title, url, publish_date, excerpts }) =>
      ({ title, url, snippet: excerpts.join(" … "), ...dayOf(publish_date) })),
  }),
  brave: ({ apiKey, baseURL = "https://api.search.brave.com" }) => ({
    secret: apiKey,
    about: "an ordinary search engine: takes keywords, \"exact words\" and site:example.com",
    request: ({ query, count }) => ({
      method: "GET",
      url: `${under(baseURL, "res/v1/web/search")}?${new URLSearchParams({ q: query, count: String(count) })}`,
      headers: { "X-Subscription-Token": apiKey },
    }),
    results(answer) {
      const parsed = BraveAnswer.safeParse(answer);
      if (!parsed.success) return undefined;
      // Brave marks the words that matched with <strong>.
      return (parsed.data.web?.results ?? []).map(({ title, url, description }) => ({ title: plainText(title), url, snippet: plainText(description) }));
    },
  }),
  tavily: ({ apiKey, baseURL = "https://api.tavily.com" }) => ({
    secret: apiKey,
    about: "takes a question or keywords, and brings a short extract from each page",
    request: ({ query, count }) => ({
      method: "POST",
      url: under(baseURL, "search"),
      headers: { Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, max_results: count }),
    }),
    results: titledResults,
  }),
  searxng: ({ url }) => ({
    about: "the user's own instance, which asks several search engines at once: takes keywords",
    refusedHint: "SearXNG answers in JSON only when its settings.yml lists json under search.formats",
    request: ({ query }) => ({ method: "GET", url: `${under(url, "search")}?${new URLSearchParams({ q: query, format: "json" })}`, headers: {} }),
    results: titledResults,
  }),
};

/** `path` under an address that may have a path of its own (https://host/searx/). */
export const under = (base: string, path: string): string => new URL(path, base.endsWith("/") ? base : `${base}/`).href;

/** The services set up to search, the one asked by itself first. */
const searchers = (web: WebConfig): Map<SearcherId, Searcher> =>
  new Map(searchersOf(web).map((id) => {
    const searcher = SEARCHERS[id] as (settings: unknown) => Omit<Searcher, "name">;
    return [id, { name: SERVICE_NAMES[id], ...searcher(web!.services![id]) }];
  }));

/** Results as a numbered list: "1. Title — url (day)" with what the page says indented below. */
export function formatResults(results: readonly SearchResult[], chars = SNIPPET_CHARS): string {
  return results
    .map(({ title, url, snippet, published }, index) => {
      const line = oneLine(snippet, chars);
      return `${index + 1}. ${title.trim() || url} — ${url}${published ? ` (${published})` : ""}${line ? `\n   ${line}` : ""}`;
    })
    .join("\n");
}

type SearchInput = { query: string; count?: number; goal?: string; service?: string };

/** The tool, or undefined when no service is set up for it. */
export function webSearchTool(web: WebConfig, transport: Transport = httpTransport): GloveFoldArgs<SearchInput> | undefined {
  const set = searchers(web);
  const [first] = set.keys();
  if (!first) return undefined;
  const several = set.size > 1;
  const about = [...set.values()].map(({ name, about: what }) => `${name} ${what}.`).join(" ");
  return {
    name: "web_search",
    description: [
      `Search the web${several ? "" : ` with ${set.get(first)!.name}`}. Returns up to ${MAX_RESULTS} results with their addresses; read one in full with web_fetch.`,
      "Use it for documentation, error messages, release notes and other things outside the project.",
      about,
    ].join(" "),
    inputSchema: z.object({
      query: z.string().min(1).max(2_000).describe("What to search for"),
      count: z.number().int().min(1).max(MAX_RESULTS).optional().describe(`How many results, at most ${MAX_RESULTS}. Default ${DEFAULT_RESULTS}`),
      ...([...set.values()].some(({ takesGoal }) => takesGoal) ? { goal: z.string().max(2_000).optional().describe("What you want to find out, in a sentence or two: which pages would answer it, and which facts to pick from them") } : {}),
      ...(several ? { service: z.enum([...set.keys()] as [SearcherId, ...SearcherId[]]).optional().describe(`Which service to ask. Default ${first}; another when that one finds nothing useful, refuses, or is worse suited`) } : {}),
    }) as z.ZodType<SearchInput>,
    async do({ query, count = DEFAULT_RESULTS, goal, service = first }, _display, _glove, signal) {
      return asking(async () => {
        const searcher = set.get(service as SearcherId);
        if (!searcher) throw new Error(`${service} isn't set up. There is ${[...set.keys()].join(", ")}.`);
        const others = [...set.keys()].filter((id) => id !== service);
        const answer = await ask({ ...searcher, transport }, searcher.request({ query, count, goal }), { signal }).catch((error: unknown) => {
          throw error instanceof ServiceError && others.length ? new ServiceError(`${error.message}\nAsk another: service ${others.map((id) => JSON.stringify(id)).join(" or ")}.`, error.status) : error;
        });
        const results = searcher.results(answer);
        if (!results) throw notUnderstood({ ...searcher, transport });
        if (!results.length) return ok(`${searcher.name} found nothing for ${JSON.stringify(query)}. Other words may, or fewer of them.`);
        return ok(`${FROM_THE_WEB}\n\n${formatResults(results.slice(0, count), searcher.passages ? PASSAGE_CHARS : SNIPPET_CHARS)}`);
      }, signal);
    },
  };
}
