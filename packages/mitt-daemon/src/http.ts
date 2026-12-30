import type { IncomingMessage, ServerResponse } from "node:http";
import type { Readable } from "node:stream";
import type { FoundryRuntime, FoundryServer } from "glove-foundry";
import type { FoundryTerminals } from "glove-foundry/terminals";
import type { AppCall, AppMethod } from "./app.js";
import { drivingRoutes, type Driving } from "./driving/index.js";
import { InvalidRequestError, NotFoundError, statusOf } from "./errors.js";
import { listFolders } from "./folders.js";
import type { RunHistory } from "./history/index.js";
import type { Instances } from "./instances.js";
import type { PluginHost } from "./plugin-host.js";
import type { DaemonEvent, FileQuery, TurnStatus } from "./plugin.js";
import { receiveFile } from "./receive-file.js";
import { ANSWERED, authorized, bodyOf, flagOf, isPath, optionalTextOf, paramsFor, queried, route, targetOf, textOf, type Handler, type Route } from "./routing.js";
import { markHarmless, serveFile } from "./serve-file.js";
import type { StandingAgents } from "./standing-agents.js";
import type { Storage } from "./storage/index.js";
import { terminalRoutes } from "./terminal-routes.js";
import type { Threads } from "./threads.js";
import type { Turns } from "./turns.js";

const STATUSES: ReadonlySet<string> = new Set<TurnStatus>(["completed", "failed", "cancelled", "suspended"]);

export interface Services {
  readonly app: string;
  /** The app's own methods (see DaemonApp.methods). */
  readonly appMethods: Readonly<Record<string, AppMethod>>;
  readonly startedAt: string;
  readonly runtime: FoundryRuntime;
  readonly instances: Instances;
  readonly threads: Threads;
  readonly storage: Storage;
  readonly runs: RunHistory;
  readonly turns: Turns;
  readonly plugins: PluginHost;
  readonly driving: Driving;
  readonly standing: StandingAgents;
  readonly foundry: FoundryServer;
  readonly emit: (event: DaemonEvent) => void;
  /** What the agents open for the person, in an app that has terminals. */
  readonly terminals?: FoundryTerminals;
  /** The largest body of a call, which may carry what a message does. Everything else is held to 1 MB. */
  readonly callBytes: number;
  readonly log: (line: string) => void;
  readonly stop: () => void;
}

/**
 * The daemon's HTTP API: its own routes under /daemon/, and Foundry's API and
 * inspector for everything else. Every request but /health carries the token.
 */
export function createHandler(services: Services, token: string): (request: IncomingMessage, response: ServerResponse) => void {
  const { driving, callBytes, terminals, log } = services;
  const routes = [...daemonRoutes(services), ...drivingRoutes(driving, callBytes), ...(terminals ? terminalRoutes(terminals, log) : [])];
  return (request, response) => {
    void serve(request, response, services, routes, token);
  };
}

async function serve(request: IncomingMessage, response: ServerResponse, services: Services, routes: ReadonlyArray<Route>, token: string): Promise<void> {
  const { path } = targetOf(request);
  if (path === "/health") return send(response, 200, { ok: true, app: services.app });
  if (!authorized(request, token)) {
    response.setHeader("www-authenticate", 'Bearer realm="daemon"');
    // Whoever has no token doesn't get to go on sending.
    response.setHeader("connection", "close");
    return send(response, 401, { error: "This daemon needs its token." });
  }
  if (!isPath(path)) return send(response, 404, { error: `No route ${request.method} ${path}.` });
  if (!path.startsWith("/daemon/")) return services.foundry.handleRequest(request, response);

  const controller = new AbortController();
  response.once("close", () => controller.abort());
  try {
    for (const candidate of routes) {
      const params = candidate.method === request.method ? paramsFor(candidate, path) : undefined;
      if (!params) continue;
      const answer = await candidate.handle(request, params, controller.signal, response);
      return answer === ANSWERED ? undefined : send(response, 200, answer);
    }
    send(response, 404, { error: `No route ${request.method} ${path}.` });
  } catch (error) {
    send(response, statusOf(error), { error: error instanceof Error ? error.message : String(error) });
  }
}

function daemonRoutes(services: Services): Route[] {
  const { instances, threads, storage, turns, plugins, standing, callBytes, emit } = services;
  const file: Handler = async (request, { method }, signal, response) => {
    markHarmless(response);
    const asked = fileQuery(request);
    await serveFile(request, response, await plugins.file(method!, asked, signal), { download: asked.download === "1" });
    return ANSWERED;
  };
  return [
    route("GET", "/daemon/info", async () => ({ app: services.app, pid: process.pid, startedAt: services.startedAt, plugins: plugins.names })),
    route("GET", "/daemon/standing", async () => standing.list()),
    route("GET", "/daemon/standing/:id", async (_request, { id }) => standing.get(id!)),
    route("GET", "/daemon/instances", async () => instances.list()),
    route("GET", "/daemon/threads", async (request) => threads.recent(limit(queried(request, "limit")))),
    route("GET", "/daemon/storage", async (_request, _params, signal) => storage.report(signal)),
    route("DELETE", "/daemon/threads/:id", async (_request, { id }) => {
      await storage.removeThread(id!);
      return {};
    }),
    route("DELETE", "/daemon/instances/:id", async (_request, { id }) => {
      await storage.removeProject(id!);
      return {};
    }),
    route("GET", "/daemon/threads/:id/runs", async (_request, { id }) => services.runs.ofConversation(id!, services.runtime)),
    route("GET", "/daemon/folders", async (request) => {
      const roots = new Set((await instances.list()).map((instance) => instance.root));
      return listFolders(queried(request, "path"), (root) => roots.has(root));
    }),
    route("POST", "/daemon/folders", async (request) => instances.openNew(textOf(await bodyOf(request), "about"))),
    route("POST", "/daemon/instances", async (request) => {
      const body = await bodyOf(request);
      return instances.open(textOf(body, "root"), { ...flagOf(body, "create"), ...flagOf(body, "knownOnly") });
    }),
    route("GET", "/daemon/instances/:id", async (_request, { id }) => instances.get(id!)),
    route("PATCH", "/daemon/instances/:id", async (request, { id }) => instances.configure(await instances.get(id!), (await bodyOf(request)).settings)),
    route("GET", "/daemon/instances/:id/trust", async (_request, { id }) => instances.trust(await instances.get(id!))),
    route("POST", "/daemon/instances/:id/trust", async (request, { id }) => {
      const { keys } = await bodyOf(request);
      if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) throw new InvalidRequestError("keys must be a list of trust keys.");
      return instances.allow(await instances.get(id!), keys);
    }),
    route("GET", "/daemon/instances/:id/threads", async (_request, { id }) => threads.list(await instances.get(id!))),
    route("GET", "/daemon/instances/:id/threads/:threadId", async (_request, { id, threadId }) => threads.thread(await instances.get(id!), threadId!)),
    route("PATCH", "/daemon/instances/:id/threads/:threadId", async (request, { id, threadId }) =>
      threads.configure(await instances.get(id!), threadId!, (await bodyOf(request)).settings)),
    route("POST", "/daemon/instances/:id/threads", async (request, { id }) => {
      const body = await bodyOf(request);
      return threads.create(await instances.get(id!), { title: optionalTextOf(body, "title"), workspace: optionalTextOf(body, "workspace") });
    }),
    route("POST", "/daemon/turns/:runId/start", async (_request, { runId }) => {
      await turns.start(runId!);
      return {};
    }),
    route("POST", "/daemon/turns/:runId/files", async (request, { runId }, signal) => {
      const { files } = await bodyOf(request);
      if (!Array.isArray(files) || !files.every((file) => typeof file === "string")) throw new InvalidRequestError("files must be a list of paths.");
      return { notes: await turns.filesChanged(runId!, files, signal) };
    }),
    route("POST", "/daemon/turns/:runId/end", async (request, { runId }) => {
      const status = textOf(await bodyOf(request), "status");
      if (!STATUSES.has(status)) throw new InvalidRequestError(`status must be one of ${[...STATUSES].join(", ")}.`);
      return { plugins: await turns.end(runId!, status as TurnStatus) };
    }),
    route("POST", "/daemon/call/:method", async (request, { method }, signal) => ({ result: await plugins.call(method!, (await bodyOf(request, callBytes)).params, signal) })),
    route("GET", "/daemon/files/:method", file),
    route("HEAD", "/daemon/files/:method", file),
    route("PUT", "/daemon/files/:method", async (request, { method }, signal, response) => {
      markHarmless(response);
      return { result: await receiveFile(request, (content) => plugins.upload(method!, fileQuery(request), content, signal)) };
    }),
    route("POST", "/daemon/app/:method", async (request, { method }, signal) => {
      const handle = Object.hasOwn(services.appMethods, method!) ? services.appMethods[method!] : undefined;
      if (!handle) throw new NotFoundError(`${services.app} has no method "${method}".`);
      const call: AppCall = {
        signal,
        instance: (id) => instances.get(id),
        instances: () => instances.list(),
        thread: async (instanceId, threadId) => {
          const thread = await threads.thread(await instances.get(instanceId), threadId);
          return { id: thread.id, settings: thread.settings };
        },
        threads: async (instanceId) => threads.list(await instances.get(instanceId)),
        find: (threadId) => threads.find(threadId),
        configure: async (instanceId, changes) => instances.reconfigure(await instances.get(instanceId), changes),
        refreshSummary: async (instanceId) => {
          if (instanceId === undefined) await instances.refreshSummaries();
          else await instances.refreshSummary(await instances.get(instanceId));
        },
        tell: async (instanceId, threadId, news) => threads.tell(await instances.get(instanceId), threadId, news),
        standing: {
          get: (id) => standing.get(id),
          configure: (id, change) => standing.configure(id, change),
          open: (id, threadId) => standing.open(id, threadId),
          tell: (id, news, threadId) => standing.tell(id, news, threadId),
          begin: (id) => standing.begin(id),
        },
        emit,
        plugin: async <T>(name: string, params: unknown) => (await plugins.call(name, params, signal)) as T,
        file: (name, query) => plugins.file(name, query, signal),
        upload: async <T>(name: string, query: FileQuery, body: Readable) => (await plugins.upload(name, query, body, signal)) as T,
      };
      return { result: await handle((await bodyOf(request, callBytes)).params, call) };
    }),
    route("POST", "/daemon/stop", async () => {
      setImmediate(services.stop);
      return { stopping: true };
    }),
  ];
}

const fileQuery = (request: IncomingMessage): FileQuery => Object.fromEntries(targetOf(request).query);

/** How many recent threads to list: 50 unless asked, at most 500. */
function limit(value: string | undefined): number {
  if (value === undefined) return 50;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new InvalidRequestError("limit must be a whole number above 0.");
  return Math.min(parsed, 500);
}

function send(response: ServerResponse, status: number, value: unknown): void {
  if (response.headersSent) return void response.end();
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value ?? null));
}
