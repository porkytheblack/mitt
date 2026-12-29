import { z } from "zod";
import { maskedUrl, unmaskedUrl } from "./masked.js";
import { FEWEST_POSTS, RESEARCH_LEVELS, SEARCHERS, SERVICE_NAMES, USUAL_RESEARCH, searchersOf, webConfigSchema, type ResearchLevel, type SearcherId, type ServiceId, type WebConfig } from "./web-config.js";

/*
 * The web settings as clients see and change them: which services are set up,
 * never the key of one. Where a service answers isn't theirs to change: a key
 * would follow it there.
 */

const SERVICE_IDS = Object.keys(SERVICE_NAMES) as [ServiceId, ...ServiceId[]];

/** Of one service. What isn't said stays; `null` puts a setting back to its default. Which has which is the config's to check. */
const ServiceChange = z.object({
  apiKey: z.string().trim().optional(),
  /** SearXNG's: the address of the person's instance. */
  url: z.string().trim().optional(),
  /** Parallel's longer research: its level, or `false` for none. */
  research: z.union([z.literal(false), z.enum(RESEARCH_LEVELS)]).nullable().optional(),
  ask: z.boolean().nullable().optional(),
  /** X's: the most posts one call may bring. */
  posts: z.number().int().nullable().optional(),
}).strict();

export const WebChanges = z.object({
  hosts: z.array(z.string().trim().min(1)).max(500).optional(),
  /** The service `web_search` asks; `null` for the first that is set up. */
  search: z.enum(SEARCHERS).nullable().optional(),
  /** By name; `null` forgets one, with its key. */
  services: z.partialRecord(z.enum(SERVICE_IDS), ServiceChange.nullable()).optional(),
}).strict();
export type WebChanges = z.infer<typeof WebChanges>;

/** A service that is set up, with its settings as they hold. */
export interface ServiceView {
  readonly id: ServiceId;
  readonly name: string;
  /** Where it answers, when the config says so. */
  readonly url?: string;
  readonly research?: ResearchLevel | false;
  readonly ask?: boolean;
  readonly posts?: number;
}

export interface WebView {
  /** Hosts pages are read from without asking. */
  readonly hosts: ReadonlyArray<string>;
  /** The service `web_search` asks by itself. */
  readonly search?: SearcherId;
  readonly services: ReadonlyArray<ServiceView>;
}

export function webView(web: WebConfig): WebView {
  const [search] = searchersOf(web);
  return { hosts: web?.allow ?? [], ...(search ? { search } : {}), services: SERVICE_IDS.flatMap((id) => serviceView(id, web?.services) ?? []) };
}

function serviceView(id: ServiceId, services: NonNullable<WebConfig>["services"] = {}): ServiceView | undefined {
  const settings = services[id];
  if (!settings) return undefined;
  const url = "url" in settings ? settings.url : settings.baseURL;
  return {
    id,
    name: SERVICE_NAMES[id],
    // An address can hold a password.
    ...(url ? { url: maskedUrl(url) } : {}),
    ...(id === "parallel" ? { research: services.parallel?.research ?? USUAL_RESEARCH, ask: services.parallel?.ask ?? true } : {}),
    ...(id === "x" ? { posts: services.x?.posts ?? FEWEST_POSTS } : {}),
  };
}

/** The settings with a client's changes made, or an error that says what is wrong with them, for where it was typed. */
export function changedWeb(web: WebConfig, { hosts, search, services = {} }: WebChanges): NonNullable<WebConfig> {
  const next = { ...web?.services } as Record<string, object>;
  for (const [id, change] of Object.entries(services)) {
    if (change) next[id] = changedService(next[id], change);
    else delete next[id];
  }
  // The one that searched is gone: the next one does.
  const kept = web?.search && next[web.search] ? web.search : undefined;
  const chosen = search === undefined ? kept : (search ?? undefined);
  const allow = hosts ? [...new Set(hosts)] : web?.allow;
  const checked = webConfigSchema.safeParse({
    ...(chosen ? { search: chosen } : {}),
    ...(Object.keys(next).length ? { services: next } : {}),
    ...(allow?.length ? { allow } : {}),
  });
  if (!checked.success) throw new Error(checked.error.issues.map((issue) => issue.message).join("\n"));
  return checked.data!;
}

function changedService(kept: { readonly url?: string } | undefined, { url, ...change }: z.infer<typeof ServiceChange>): object {
  const settings = { ...kept, ...change, ...(url === undefined ? {} : { url: unmaskedUrl(url, kept?.url) }) };
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined && value !== null));
}
