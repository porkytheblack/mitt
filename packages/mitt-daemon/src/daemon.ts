import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FoundryRuntime, FoundryServer, type FoundryApplication } from "glove-foundry";
import type { FoundryConfig } from "glove-foundry/config";
import type { DaemonApp } from "./app.js";
import { Driving } from "./driving/index.js";
import { FileEventLog, RunHistory } from "./history/index.js";
import { createHandler } from "./http.js";
import { Instances } from "./instances.js";
import { takeLock } from "./lock.js";
import { migrationOwners, runMigrations } from "./migrations/index.js";
import { PluginHost } from "./plugin-host.js";
import type { DaemonEvent, DaemonPlugin } from "./plugin.js";
import { StandingAgents } from "./standing-agents.js";
import { daemonPaths, prepareHome, removeInfo, settleToken, writeInfo, type DaemonPaths } from "./state.js";
import { Storage } from "./storage/index.js";
import { Threads } from "./threads.js";
import { Turns } from "./turns.js";
import { serveLines } from "./upgrades.js";

export interface DaemonOptions {
  /** The daemon's home directory: its token, data and plugin files. */
  readonly home: string;
  readonly app: DaemonApp;
  readonly plugins?: ReadonlyArray<DaemonPlugin>;
  /** Default 127.0.0.1. Any other interface needs a `token` the person chose. */
  readonly host?: string;
  /** Default 0: any free port, published in daemon.json. */
  readonly port?: number;
  /** The bearer token; when absent the daemon keeps one of its own in its home. */
  readonly token?: string;
  /** The largest message, or call of a plugin's or the app's method, in bytes: messages carry attachments. Default 32 MB. Files have a way of their own, without this limit. */
  readonly messageBodyBytes?: number;
  /** The folder in which it makes one for work that is given none, asked for each time. Default: `folders` in its home. */
  readonly newFolders?: () => Promise<string>;
  readonly log?: (line: string) => void;
}

export interface Daemon {
  readonly url: string;
  readonly token: string;
  readonly paths: DaemonPaths;
  readonly runtime: FoundryRuntime;
  readonly instances: Instances;
  readonly threads: Threads;
  /** The app's agents that belong to no project. */
  readonly standing: StandingAgents;
  /** Every run the daemon has seen, across restarts. */
  readonly runs: RunHistory;
  /** Resolves once the daemon has stopped, whoever stopped it. */
  readonly stopped: Promise<void>;
  stop(): Promise<void>;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Starts a daemon: takes its home's lock, runs the app's Foundry runtime,
 * starts the plugins, and serves the API. Clients find it through daemon.json.
 */
export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
  const host = options.host ?? "127.0.0.1";
  if (!LOOPBACK.has(host) && !options.token) throw new Error(`The daemon listens on ${host} only with a token you chose.`);
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const paths = daemonPaths(options.home);
  await prepareHome(paths);
  const unlock = await takeLock(paths);
  const cleanups: Array<() => Promise<void>> = [unlock];
  const cleanUp = async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup().catch((error) => log(`stopping: ${String(error)}`));
  };

  try {
    const token = await settleToken(paths, options.token);
    await options.app.prepare?.(paths.data);
    // Data in an older format is brought up to date before anything reads it.
    const owners = migrationOwners(paths, options.app, options.plugins ?? []);
    await runMigrations({ home: paths.home, owners, stage: "files", log });
    const { application, config } = await loadFoundryApp(options.app);
    // What ran outlasts the daemon: Foundry's event log in a file, and a record of every run.
    // Both close after the runtime stops, so the events of its runs ending are kept.
    const events = FileEventLog.open({ file: join(paths.history, "events.jsonl"), maxEvents: config.observability?.maxEvents });
    cleanups.push(async () => events.close());
    const runs = RunHistory.open({ file: join(paths.history, "runs.jsonl") });
    cleanups.push(async () => runs.close());
    const runtime = await discoverRuntime(options.app, application, config, events);
    const unwatchRuns = runs.watch(runtime);
    cleanups.push(async () => unwatchRuns());
    await runMigrations({ home: paths.home, owners, stage: "records", runtime, log });
    await runtime.start();
    cleanups.push(() => runtime.stop());
    await runs.settle(runtime);

    const emit = (event: DaemonEvent) => runtime.observability.append(toFoundryEvent(event));
    const plugins: PluginHost = new PluginHost(options.plugins ?? [], {
      home: paths.plugins,
      log,
      // Plugins ask only once started, after what is below exists.
      async isTrusted(instanceId, key, wantedBy) {
        const isTrusted = await instances.isTrusted(instanceId, key);
        if (!isTrusted && wantedBy) driving.wanted(instanceId, wantedBy, key);
        return isTrusted;
      },
      projects: async () => (await instances.list()).map(({ root }) => root),
      async thread(threadId) {
        const { instance, thread } = await threads.find(threadId);
        return { workspace: instances.threadWorkspace(instance, thread), ...(thread.title ? { title: thread.title } : {}) };
      },
      emit,
    });
    const instances: Instances = new Instances(runtime, options.app, plugins, options.newFolders ?? (async () => join(paths.home, "folders")));
    const threads: Threads = new Threads(runtime, instances, plugins, options.app.route);
    const turns = new Turns(runtime, instances, threads, plugins, emit);
    const standing = new StandingAgents(runtime, options.app.standing ?? [], log);
    await standing.prepare();
    const driving: Driving = new Driving({ app: options.app, runtime, instances, threads, runs, plugins, standing, tellingDir: paths.telling, log });
    const storage = new Storage({ home: paths.home, app: options.app, runtime, instances, threads, plugins, driving, runs, events });
    await plugins.start();
    cleanups.push(() => plugins.stop());
    await driving.resume();
    cleanups.push(() => driving.close());
    turns.watch();
    cleanups.push(() => turns.stop());
    standing.watch();
    cleanups.push(() => standing.stop());

    const messageBytes = options.messageBodyBytes ?? 32 * 1024 * 1024;
    const foundry = new FoundryServer(runtime, { messageBodyBytes: messageBytes });
    cleanups.push(() => foundry.close());
    let resolveStopped!: () => void;
    const stopped = new Promise<void>((resolve) => (resolveStopped = resolve));
    let stopping: Promise<void> | undefined;
    const stop = () =>
      (stopping ??= (async () => {
        await cleanUp();
        resolveStopped();
        log(`${options.app.name} daemon stopped`);
      })());

    const startedAt = new Date().toISOString();
    const server = createServer(
      createHandler(
        { app: options.app.name, appMethods: options.app.methods ?? {}, startedAt, runtime, instances, threads, runs, turns, plugins, driving, standing, storage, foundry, emit, ...(application.terminals ? { terminals: runtime.terminals } : {}), callBytes: messageBytes, log, stop: () => void stop() },
        token,
      ),
    );
    // Node gives a request five minutes to arrive, and a large file on a slow line needs longer. Headers keep their own limit.
    server.requestTimeout = 0;
    const url = await listen(server, host, options.port ?? 0);
    cleanups.push(() => close(server));
    const lines = serveLines(server, { plugins, app: options.app }, token);
    cleanups.push(() => lines.close());
    await writeInfo(paths, { pid: process.pid, url, app: options.app.name, startedAt });
    cleanups.push(() => removeInfo(paths));
    log(`${options.app.name} daemon listening on ${url}`);

    return { url, token, paths, runtime, instances, threads, standing, runs, stopped, stop };
  } catch (error) {
    await cleanUp();
    throw error;
  }
}

/** The app's Foundry application and config, from its files. */
async function loadFoundryApp(app: DaemonApp): Promise<{ application: FoundryApplication; config: FoundryConfig }> {
  const { rootDir } = app.foundry;
  const { default: application } = await import(pathToFileURL(applicationFileOf(app)).href);
  const { default: config } = await import(pathToFileURL(app.foundry.configFile ?? join(rootDir, "foundry.config.ts")).href);
  return { application, config: config ?? {} };
}

function applicationFileOf(app: DaemonApp): string {
  return app.foundry.applicationFile ?? join(app.foundry.rootDir, "foundry.application.ts");
}

async function discoverRuntime(app: DaemonApp, application: FoundryApplication, config: FoundryConfig, observability: FileEventLog): Promise<FoundryRuntime> {
  const { rootDir } = app.foundry;
  return FoundryRuntime.discover({
    rootDir,
    agentsDir: app.foundry.agentsDir ?? join(rootDir, "agents"),
    application,
    applicationFilePath: applicationFileOf(app),
    config,
    observability,
  });
}

/** Plugin events join Foundry's stream, where clients already listen; which instance and thread they concern rides in the data. */
function toFoundryEvent(event: DaemonEvent) {
  const where = {
    ...(event.agentId ? { agentId: event.agentId } : {}),
    ...(event.conversationId ? { conversationId: event.conversationId } : {}),
  };
  const data = event.data && typeof event.data === "object" && !Array.isArray(event.data) ? { ...where, ...event.data } : { ...where, value: event.data };
  return { type: event.type, category: "extension" as const, ...(event.runId ? { runId: event.runId } : {}), data };
}

function listen(server: Server, host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address() as AddressInfo;
      const shown = address.family === "IPv6" ? `[${address.address}]` : address.address;
      resolve(`http://${shown}:${address.port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    // Event streams and keep-alive sockets would hold the daemon open.
    server.closeAllConnections();
  });
}
