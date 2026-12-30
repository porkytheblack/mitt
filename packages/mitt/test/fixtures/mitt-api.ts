import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { pluginContext } from "../../../mitt-daemon/test/fixtures/context.js";
import type { AgentNews, AppCall, ProjectInstance, DaemonPlugin, Settings, StandingState } from "mitt-daemon";
import { InvalidRequestError, NotFoundError, mergeSettings } from "mitt-daemon";
import { mcpPlugin } from "mitt-daemon/plugins/mcp";
import { freePort } from "../../../mitt-daemon/test/fixtures/fake-service.js";
import { mittMethods } from "../../src/daemon/methods/index.js";
import { PARTNER, SERVER_SOURCE } from "../../src/protocol.js";

export interface ApiOptions {
  /** The folder the daemon's MCP plugin keeps what servers said in. */
  readonly home: string;
  /** The projects it hosts, by the id a client names them by. */
  readonly projects?: Readonly<Record<string, string>>;
  /** The sessions of its projects. */
  readonly threads?: ReadonlyArray<string>;
  /** What no answer, nor any error, may ever hold. */
  readonly secrets?: ReadonlyArray<string>;
}

/** What the daemon keeps of a project between calls. */
interface Kept {
  readonly root: string;
  settings: Settings;
  trusted: string[];
}

/**
 * Mitt's methods as a client of the daemon calls them, over a daemon of
 * the test's own: projects held here, and the real MCP plugin. Every answer
 * and every error is searched for the secrets, whole.
 */
export async function mittApi({ home, projects = {}, threads = [], secrets = [] }: ApiOptions) {
  const kept = new Map(Object.entries(projects).map(([id, root]): [string, Kept] => [id, { root, settings: {}, trusted: [] }]));
  const mcp: DaemonPlugin = mcpPlugin({ signInPort: await freePort() });
  await mcp.start!(pluginContext(home));
  const signal = new AbortController().signal;
  /** The projects whose summary a method asked for again; `*` for all of them. */
  const refreshed: string[] = [];

  /** The person's own agent, and what it and the sessions were told: as "<who> <source>", or with what it says when that is about a server. */
  const agent: { name: string; settings: Settings } = { name: "Mitt", settings: {} };
  const told: string[] = [];
  const sayNews = (who: string, { source, content, metadata }: AgentNews) => `${who} ${source}${metadata ? ` ${JSON.stringify(metadata)}` : ""} ${content}`;
  const conversations = [`${PARTNER}-thread`];
  const standing = (id: string): StandingState => {
    if (id !== PARTNER) throw new NotFoundError(`No standing agent ${id}.`);
    const at = new Date(0).toISOString();
    return { ...agent, id, route: id, workspaceId: `standing-${id}`, threadId: conversations.at(-1)!, threads: conversations.map((thread) => ({ id: thread, createdAt: at, updatedAt: at, running: false })), running: false };
  };

  const project = (id: string): Kept => {
    const found = kept.get(id);
    if (!found) throw new NotFoundError(`No project ${id}.`);
    return found;
  };
  const instance = async (id: string): Promise<ProjectInstance> => {
    const { root, settings, trusted } = project(id);
    return { id, root, name: id, agent: { id, context: { root, settings, trusted } } as unknown as ProjectInstance["agent"] };
  };
  const call: AppCall = {
    signal,
    instance,
    instances: () => Promise.all([...kept.keys()].map(instance)),
    thread: async (instanceId, threadId) => {
      project(instanceId);
      if (!threads.includes(threadId)) throw new NotFoundError(`No thread ${threadId}.`);
      return { id: threadId, settings: {} };
    },
    tell: async (_instanceId, threadId, news) => void told.push(sayNews(threadId, news)),
    async configure(id, changes) {
      const at = project(id);
      at.settings = mergeSettings(at.settings, changes(at.settings));
      return instance(id);
    },
    standing: {
      get: async (id) => standing(id),
      async configure(id, change) {
        const { name = agent.name, settings = {} } = change(standing(id));
        Object.assign(agent, { name, settings: mergeSettings(agent.settings, settings) });
        return standing(id);
      },
      async open(id, threadId = `${id}-${conversations.length + 1}`) {
        const at = conversations.indexOf(threadId);
        if (at >= 0) conversations.splice(at, 1);
        conversations.push(threadId);
        return standing(id);
      },
      begin: async () => `conversation_${randomUUID()}`,
      tell: async (id, news, threadId = standing(id).threadId) => void told.push(news.source === SERVER_SOURCE ? sayNews(threadId === `${id}-thread` ? id : threadId, news) : `${id} ${news.source}`),
    },
    threads: async () => [],
    find: async (threadId) => Promise.reject(new NotFoundError(`No thread ${threadId}.`)),
    file: async (method) => Promise.reject(new NotFoundError(`No ${method}.`)),
    upload: async (method) => Promise.reject(new NotFoundError(`No ${method}.`)),
    emit: ({ type }) => void told.push(type),
    refreshSummary: async (id) => void refreshed.push(id ?? "*"),
    plugin: async <T>(method: string, params: unknown) => (await mcp.methods![method.replace(/^mcp\./, "")]!(params, { signal })) as T,
  };

  const keepsSecrets = (said: string, method: string) => {
    for (const secret of secrets) assert.ok(!said.includes(secret), `${method} said a secret: ${said}`);
  };
  return {
    refreshed,
    told,
    /** What the daemon keeps of a project, for a test to look at or change. */
    project,
    instance,
    async call<T = unknown>(method: string, params?: unknown): Promise<T> {
      let answer: unknown;
      try {
        answer = await mittMethods[method]!(params, call);
      } catch (error) {
        keepsSecrets(String(error), method);
        throw error;
      }
      const json = JSON.stringify(answer);
      keepsSecrets(json, method);
      // As it reaches a client: what JSON can't carry isn't there.
      return JSON.parse(json) as T;
    },
    stop: () => mcp.stop!(),
  };
}
export type MittApi = Awaited<ReturnType<typeof mittApi>>;

export interface Scene {
  /** The person's config.json. */
  readonly config?: object;
  /** Files in the person's Mitt folder, by their path in it. */
  readonly mine?: Readonly<Record<string, string>>;
  /** Files in the project, by their path in it. */
  readonly project?: Readonly<Record<string, string>>;
  readonly secrets?: ReadonlyArray<string>;
}

async function write(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

/**
 * A person's Mitt folder and a project (`shop`) beside another one
 * (`other`, empty), made for one test, with the methods over them.
 */
export async function scene(t: TestContext, { config, mine = {}, project = {}, secrets = [] }: Scene = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "mitt-setup-")));
  process.env.XDG_CONFIG_HOME = join(dir, "config");
  process.env.MITT_HOME = join(dir, "home");
  const folder = join(dir, "config", "mitt");
  const roots = { shop: join(dir, "shop"), other: join(dir, "other") };
  await write(folder, { ...mine, ...(config ? { "config.json": JSON.stringify(config) } : {}) });
  await write(roots.shop, project);
  await write(roots.other, {});
  const open = () => mittApi({ home: join(dir, "mcp"), projects: roots, threads: ["session"], secrets });
  const api = await open();
  t.after(async () => {
    await api.stop();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    /** Everything is in here. */
    dir,
    /** The person's Mitt folder. */
    mine: folder,
    root: roots.shop,
    api,
    /** The daemon started again over what it kept on disk. */
    open,
    /** The person's config as it is on disk. */
    config: async () => JSON.parse(await readFile(join(folder, "config.json"), "utf8")) as Record<string, unknown>,
  };
}

/** A refusal for the client to put right (HTTP 400), saying this. */
export const refusal = (message: RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof InvalidRequestError, `not a refusal: ${String(error)}`);
  assert.match(error.message, message);
  return true;
};

/** Something that isn't there (HTTP 404). */
export const missing = (error: unknown): boolean => error instanceof NotFoundError;
