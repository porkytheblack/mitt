import type { GloveFoldArgs } from "glove-core";
import { z } from "zod";
import { FEWEST_POSTS, SERVICE_NAMES, type Services } from "../../../../src/project/web-config.js";
import { FROM_THE_WEB } from "../pages.js";
import { ok, type AnyTool } from "../result.js";
import { ServiceError, ask, asking, httpTransport, notUnderstood, type Service, type Transport } from "./ask.js";
import { under } from "./web-search.js";

/**
 * Posts on X: searching them, and reading one, the replies to it or a
 * person's latest. Only reading: the app's own token, which this takes, can't
 * post or see messages, and nothing here asks to.
 */

type Settings = NonNullable<Services["x"]>;

/** X searches at most this long a query for most apps. */
const MAX_QUERY_CHARS = 512;

/** What to say about each post, and about who wrote it. */
const FIELDS = {
  "tweet.fields": "created_at,public_metrics,author_id,conversation_id,note_tweet,referenced_tweets,entities",
  expansions: "author_id",
  "user.fields": "username,name",
};

// ── Its answers ────────────────────────────────────────────────────────────

const Entities = z.object({ urls: z.array(z.object({ url: z.string(), expanded_url: z.string().nullish() })).nullish() }).nullish();
/** A long post has its whole text apart. */
const Note = z.object({ text: z.string(), entities: Entities }).nullish();
const Referenced = z.array(z.object({ type: z.string(), id: z.string() })).nullish();

// X's guides and its reference name some fields differently: either is read.
const Post = z.object({
  id: z.string(),
  text: z.string(),
  author_id: z.string().nullish(),
  created_at: z.string().nullish(),
  public_metrics: z.record(z.string(), z.number()).nullish(),
  entities: Entities,
  note_tweet: Note,
  note_post: Note,
  referenced_tweets: Referenced,
  referenced_posts: Referenced,
});
type Post = z.infer<typeof Post>;

const User = z.object({ id: z.string(), username: z.string(), name: z.string().nullish() });
/** An answer can hold what was found and what went wrong side by side. */
const Problems = z.array(z.object({ title: z.string().nullish(), detail: z.string().nullish() })).nullish();
const Posts = z.object({ data: z.array(Post).nullish(), includes: z.object({ users: z.array(User).nullish() }).nullish(), errors: Problems });
const Person = z.object({ data: User.nullish(), errors: Problems });
type Posts = z.infer<typeof Posts>;

// ── Asking ─────────────────────────────────────────────────────────────────

/** X, asked with these settings. */
function client({ apiKey, baseURL = "https://api.x.com" }: Settings, transport: Transport) {
  const service: Service = { name: SERVICE_NAMES.x, secret: apiKey, transport };
  const get = async <T>(schema: z.ZodType<T>, path: string, query: Record<string, string>, signal?: AbortSignal): Promise<T> => {
    const answer = await ask(service, { method: "GET", url: `${under(baseURL, `2/${path}`)}?${new URLSearchParams(query)}`, headers: { Authorization: `Bearer ${apiKey}` } }, { signal });
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw notUnderstood(service);
    return parsed.data;
  };
  return {
    search: (query: string, count: number, sort: Sort, signal?: AbortSignal) =>
      get(Posts, "tweets/search/recent", { query, max_results: String(count), sort_order: sort === "latest" ? "recency" : "relevancy", ...FIELDS }, signal),
    post: (id: string, signal?: AbortSignal) => get(Posts, "tweets", { ids: id, ...FIELDS }, signal),
    person: (name: string, signal?: AbortSignal) => get(Person, `users/by/username/${name}`, {}, signal),
    postsOf: (id: string, count: number, signal?: AbortSignal) =>
      get(Posts, `users/${encodeURIComponent(id)}/tweets`, { max_results: String(count), exclude: "retweets,replies", ...FIELDS }, signal),
  };
}

type Client = ReturnType<typeof client>;
type Sort = "relevant" | "latest";

// ── What the agent reads ───────────────────────────────────────────────────

/** Posts as a numbered list, each with who wrote it, when, its address, its text and how it was received. */
function listed({ data, includes }: Posts): string {
  const authors = new Map((includes?.users ?? []).map((user) => [user.id, user]));
  return (data ?? []).map((post, index) => {
    const author = authors.get(post.author_id ?? "");
    const lines = [
      `${author ? `@${author.username}${author.name ? ` (${author.name})` : ""}` : "somebody"}${post.created_at ? `, ${post.created_at.slice(0, 16).replace("T", " ")} UTC` : ""} — ${addressOf(post.id, author?.username)}`,
      ...textOf(post).split("\n"),
      ...(post.referenced_tweets ?? post.referenced_posts ?? []).map(({ type, id }) => `[${RELATIONS[type] ?? type} ${addressOf(id)}]`),
      countsOf(post),
    ];
    return `${index + 1}. ${lines.filter(Boolean).join("\n   ")}`;
  }).join("\n\n");
}

const RELATIONS: Readonly<Record<string, string>> = { replied_to: "a reply to", quoted: "quotes", retweeted: "a repost of" };

const addressOf = (id: string, username = "i"): string => `https://x.com/${username}/status/${id}`;

/** The whole text, with the addresses that X's short links stand for. */
function textOf({ text, entities, note_tweet, note_post }: Post): string {
  const note = note_tweet ?? note_post;
  const links = [...(entities?.urls ?? []), ...(note?.entities?.urls ?? [])];
  return links.reduce((whole, { url, expanded_url }) => (expanded_url ? whole.replaceAll(url, expanded_url) : whole), note?.text ?? text);
}

function countsOf({ public_metrics: counts }: Post): string {
  const said = [["like_count", "likes"], ["retweet_count", "reposts"], ["reply_count", "replies"], ["quote_count", "quotes"]] as const;
  return said.flatMap(([field, name]) => (counts?.[field] ? [`${counts[field]} ${name}`] : [])).join(", ");
}

const PEOPLE_SAY = "Posts are what people say, not facts: check what matters elsewhere.";

function shown(posts: Posts, nothing: string) {
  if (posts.data?.length) return ok(`${FROM_THE_WEB} ${PEOPLE_SAY}\n\n${listed(posts)}`);
  return ok(nothingBecause(posts.errors) ?? nothing);
}

/** What X says is wrong with what was asked for, when it answered without it. */
function nothingBecause(problems: z.infer<typeof Problems>): string | undefined {
  const said = problems?.map(({ detail, title }) => detail ?? title).filter(Boolean).join(" ");
  return said ? `${SERVICE_NAMES.x} has nothing to show. It said: ${said}` : undefined;
}

// ── The tools ──────────────────────────────────────────────────────────────

/** Both tools, or none without X's settings. */
export function xTools(settings: Services["x"], transport: Transport = httpTransport): AnyTool[] {
  if (!settings) return [];
  const x = client(settings, transport);
  const most = settings.posts ?? FEWEST_POSTS;
  return [searchTool(x, most), readTool(x, most)];
}

/** An input with how many posts to bring, which is only a choice when the person allows more than X's fewest. */
function counted<Shape extends z.ZodRawShape>(input: z.ZodObject<Shape>, most: number) {
  if (most <= FEWEST_POSTS) return input;
  return input.extend({ count: z.number().int().min(FEWEST_POSTS).max(most).optional().describe(`How many posts, ${FEWEST_POSTS} to ${most}. Default ${FEWEST_POSTS}: each costs the user money`) });
}

function searchTool(x: Client, most: number): GloveFoldArgs<{ query: string; sort?: Sort; count?: number }> {
  return {
    name: "x_search",
    description: [
      "Search posts on X (Twitter) from the last seven days: what people say about something, news as it happens, reports of a problem others may have too.",
      "Each post it brings costs the user a little, so make the query narrow and don't repeat it with small changes.",
      'Words are all required; "exact words", OR (with parentheses), -word, from:name, to:name, has:links, lang:en, -is:retweet and url:example.com narrow it. Older posts aren\'t found.',
    ].join(" "),
    inputSchema: counted(z.object({
      query: z.string().min(1).max(MAX_QUERY_CHARS).describe('What to search for, such as (vite OR rolldown) "out of memory" -is:retweet lang:en'),
      sort: z.enum(["relevant", "latest"]).optional().describe("Which come first. Default relevant"),
    }), most),
    do: ({ query, sort = "relevant", count = FEWEST_POSTS }, _display, _glove, signal) => asking(async () =>
      shown(await x.search(query, Math.min(count, most), sort, signal), `No post from the last seven days matches ${JSON.stringify(query)}. Fewer or other words may.`), signal),
  };
}

type ReadInput = { post?: string; replies?: boolean; person?: string; count?: number };

function readTool(x: Client, most: number): GloveFoldArgs<ReadInput> {
  return {
    name: "x_read",
    description: "Read on X (Twitter): one post by its address, with replies: true what people answered to it in the last seven days, or the latest posts of a person. Each post it brings costs the user a little.",
    inputSchema: counted(z.object({
      post: z.string().optional().describe("The post's address, such as https://x.com/name/status/123, or its number"),
      replies: z.boolean().optional().describe("With post: also what people answered to it"),
      person: z.string().optional().describe("In place of post: whose latest posts to read, as @name"),
    }), most),
    do: ({ post, replies = false, person, count = FEWEST_POSTS }, _display, _glove, signal) => asking(async () => {
      if ((post === undefined) === (person === undefined)) throw new Error("Give either post or person.");
      const upTo = Math.min(count, most);
      if (person !== undefined) return readPerson(x, nameIn(person), upTo, signal);
      const id = postIn(post!);
      const found = await x.post(id, signal);
      if (!replies || !found.data?.length) return shown(found, `There is no post ${id} on X, or it isn't public.`);
      const answers = await x.search(`conversation_id:${id}`, upTo, "relevant", signal);
      return ok(`${FROM_THE_WEB} ${PEOPLE_SAY}\n\n${listed(found)}\n\n${answers.data?.length ? `Answers from the last seven days:\n\n${listed(answers)}` : "Nobody answered in the last seven days."}`);
    }, signal),
  };
}

async function readPerson(x: Client, name: string, count: number, signal?: AbortSignal) {
  const { data: user, errors } = await x.person(name, signal).catch((error: unknown) => {
    if (error instanceof ServiceError && error.status === 404) return { data: undefined, errors: undefined };
    throw error;
  });
  if (!user) return ok(nothingBecause(errors) ?? `There is nobody called @${name} on X.`);
  return shown(await x.postsOf(user.id, count, signal), `@${user.username} has posted nothing that can be read.`);
}

/** The number of the post that an address or a number names. */
function postIn(given: string): string {
  const id = /^\d{1,19}$/.exec(given.trim())?.[0] ?? /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:i\/web|\w+)\/status\/(\d{1,19})(?!\d)/i.exec(given.trim())?.[1];
  if (!id) throw new Error(`${JSON.stringify(given)} doesn't name a post: give its address, such as https://x.com/name/status/123, or its number.`);
  return id;
}

/** The person that `@name`, `name` or their page's address names. */
function nameIn(given: string): string {
  const name = /^(?:@|https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/)?(\w{1,15})\/?$/i.exec(given.trim())?.[1];
  if (!name) throw new Error(`${JSON.stringify(given)} doesn't name a person on X: give it as @name.`);
  return name;
}
