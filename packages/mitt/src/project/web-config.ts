import { isHostPattern } from "mitt-daemon/hosts";
import { z } from "zod";

/**
 * Mitt's web settings: the hosts it reads without asking, and the services it
 * asks about the web, each with its key. Only in the person's own config,
 * never a project's mitt.json: a key is a credential, a service costs its
 * owner money, and a host a project could add to `allow` would be fetched
 * without asking.
 */

// ── The services ───────────────────────────────────────────────────────────

/** The services that find pages, in the order they are tried when none is named. */
export const SEARCHERS = ["exa", "parallel", "brave", "tavily", "searxng"] as const;
export type SearcherId = (typeof SEARCHERS)[number];
export type ServiceId = SearcherId | "x";

export const SERVICE_NAMES: Readonly<Record<ServiceId, string>> = { exa: "Exa", parallel: "Parallel", brave: "Brave", tavily: "Tavily", searxng: "SearXNG", x: "X" };
export const isService = (id: string): id is ServiceId => Object.hasOwn(SERVICE_NAMES, id);

/** How deep Parallel's research goes: its own names for them, each deeper, slower and dearer than the one before. */
export const RESEARCH_LEVELS = ["core", "core2x", "pro", "ultra", "ultra2x", "ultra4x", "ultra8x"] as const;
export type ResearchLevel = (typeof RESEARCH_LEVELS)[number];
export const USUAL_RESEARCH: ResearchLevel = "pro";

/** The fewest posts X answers a search with, and what one brings unless the person allows more: each post is charged for. */
export const FEWEST_POSTS = 10;
export const MOST_POSTS = 100;

const required = (error: string) => z.string({ error }).trim().min(1, { error });
/** Where the service answers instead of its own address, such as one of its other regions. */
const baseURL = z.url({ protocol: /^https?$/, error: "baseURL is where the service answers: an http or https address" }).optional();
const apiKey = (id: ServiceId, what = `your ${SERVICE_NAMES[id]} API key`) => required(`${SERVICE_NAMES[id]} needs apiKey: ${what}`);
const searxngUrl = z.url({ protocol: /^https?$/, error: "SearXNG needs url: the http(s) address of your instance" });

const Services = z.object({
  exa: z.object({ apiKey: apiKey("exa"), baseURL }).strict().optional(),
  parallel: z.object({
    apiKey: apiKey("parallel"),
    baseURL,
    /** The level of a longer research, or `false` for none. */
    research: z.union([z.literal(false), z.enum(RESEARCH_LEVELS)]).optional(),
    /** Whether each longer research asks first. It does unless this is `false`. */
    ask: z.boolean().optional(),
  }).strict().optional(),
  brave: z.object({ apiKey: apiKey("brave"), baseURL }).strict().optional(),
  tavily: z.object({ apiKey: apiKey("tavily"), baseURL }).strict().optional(),
  /** An instance of the person's own, e.g. `http://localhost:8888`, with the json format enabled. */
  searxng: z.object({ url: searxngUrl }).strict().optional(),
  x: z.object({
    apiKey: apiKey("x", "the bearer token of your app on X"),
    baseURL,
    /** The most posts one call may bring. */
    posts: z.number().int().min(FEWEST_POSTS).max(MOST_POSTS).optional(),
  }).strict().optional(),
}).strict();
export type Services = z.infer<typeof Services>;

// ── The settings ───────────────────────────────────────────────────────────

/**
 * Hosts `web_fetch` reads without asking: `"docs.python.org"`, or
 * `"*.mozilla.org"` for every subdomain (not mozilla.org itself). A host
 * listed by name may also resolve to a private or loopback address;
 * a `*.` pattern never lets one through.
 */
export const HostList = z.array(z.string().refine(isHostPattern, {
  error: (issue) => `${JSON.stringify(issue.input)} is not a host: write "docs.python.org" or "*.mozilla.org", without scheme, port or path`,
}));

export const webConfigSchema = z.object({
  /** The service `web_search` asks unless the agent has a reason to ask another. Default: the first that is set up. */
  search: z.enum(SEARCHERS).optional(),
  services: Services.optional(),
  allow: HostList.optional(),
}).strict().superRefine(({ search, services }, ctx) => {
  if (search && !services?.[search]) ctx.addIssue({ code: "custom", path: ["search"], message: `${SERVICE_NAMES[search]} isn't set up: it goes under "services"` });
}).optional();
export type WebConfig = z.infer<typeof webConfigSchema>;

/** The services `web_search` can ask, the one it asks by itself first. */
export function searchersOf(web: WebConfig): SearcherId[] {
  const set = SEARCHERS.filter((id) => web?.services?.[id]);
  return web?.search ? [web.search, ...set.filter((id) => id !== web.search)] : set;
}

/** The keys in the settings, for whoever has to keep them out of sight. */
export const webKeys = (web: WebConfig): string[] =>
  Object.values(web?.services ?? {}).flatMap((service) => (service && "apiKey" in service ? [service.apiKey] : []));

// ── As version 1 of the config had them ────────────────────────────────────

/** One search service, with its key beside its name. */
export const webConfigV1 = z.object({
  search: z.discriminatedUnion("provider", [
    z.object({ provider: z.literal("brave"), apiKey: apiKey("brave") }).strict(),
    z.object({ provider: z.literal("tavily"), apiKey: apiKey("tavily") }).strict(),
    z.object({ provider: z.literal("searxng"), url: searxngUrl }).strict(),
  ]).optional(),
  allow: HostList.optional(),
}).strict().optional();

/** Also given what is in today's form already, which it leaves as it is. */
export function webFromV1(web: z.infer<typeof webConfigV1> | WebConfig): WebConfig {
  if (typeof web?.search !== "object") return web as WebConfig;
  const { search: { provider, ...settings }, ...rest } = web;
  return { ...rest, search: provider, services: { [provider]: settings } };
}
