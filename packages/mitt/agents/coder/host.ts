import type { McpCallToolResult } from "glove-mcp";
import { DaemonError, hostingDaemon, type DaemonClient, type TurnStatus } from "mitt-daemon/client";
import type { OnDemandComputer } from "mitt-daemon/computer";
import type { BrowserInfo, BrowserSession } from "mitt-daemon/plugins/browser";
import type { McpAccount, McpServerSpec, McpServerTools } from "mitt-daemon/plugins/mcp";
import type { Delivered, Delivery, ExpectationView, Refused, ResultList } from "mitt-daemon/plugins/outputs";
import { commandsOf, type ThreadCommands } from "./background.js";
import type { PersonSettings } from "./live.js";
import type { FromResult } from "../../src/results/from.js";
import type { FoundResult } from "../../src/results/hand-on.js";
import { daemonHome } from "../../src/state/paths.js";
import { readsOf } from "../../src/events.js";
import { serverDesk, type ServerDesk } from "../../src/tools/servers.js";

/**
 * What a run asks of the daemon that hosts it. The agent knows the daemon only
 * through this: it says when its turn starts and ends and which files it
 * changed, and passes on whatever notes come back, without knowing which
 * plugin wrote them. Without a daemon (Foundry run directly) every call does
 * nothing and MCP servers start in the run itself.
 */
export interface Host {
  /** The daemon runs MCP servers for this run, so they outlive it. */
  readonly keepsMcp: boolean;
  /** The computer a workspace is on that isn't on this one. It may have to be woken first, or made. */
  computer(root: string): Promise<OnDemandComputer>;
  /** Before the turn changes anything: the daemon snapshots the files, say. */
  turnStarted(): Promise<void>;
  /** Notes for the model about files it just changed, such as type errors in them. */
  filesChanged(files: ReadonlyArray<string>, signal?: AbortSignal): Promise<string[]>;
  turnEnded(status: TurnStatus): Promise<void>;
  /** Before a message sent while the turn works is read: false when the person took it back. */
  reads(conversationId: string, eventId: string): Promise<boolean>;
  /** Stops this run, as the person's Stop would. */
  stopRun(): Promise<void>;
  /** Who the person is signed in as at MCP servers. */
  mcpAccounts(): Promise<ReadonlyArray<McpAccount>>;
  mcpTools(servers: ReadonlyArray<McpServerSpec>): Promise<McpServerTools[]>;
  mcpCall(key: string, tool: string, input: unknown, signal?: AbortSignal): Promise<McpCallToolResult>;
  /** Where the agent looks for MCP servers, and puts one before the person; undefined without a daemon to add it in. */
  readonly servers?: ServerDesk;
  /** The daemon's browsers for this run's thread, when it runs any; undefined without a daemon or with its browser plugin off. */
  browsers(agentId: string, conversationId: string): Promise<ThreadBrowsers | undefined>;
  /** The commands the thread has running beside its turns; undefined without a daemon to run them. */
  commands(conversationId: string): Promise<ThreadCommands | undefined>;
  /** Resolves with true once the person stops this one call, and with false when that can't happen any more. */
  callStopped(conversationId: string, callUid: string, signal: AbortSignal): Promise<boolean>;
  /** Where the thread's results go; undefined without a daemon that keeps them. */
  results(conversationId: string): Promise<ThreadResults | undefined>;
  /** What the project's other sessions handed over; undefined without a daemon that keeps it. */
  earlier(conversationId: string): EarlierResults | undefined;
  /** What the person set on the session and the project from a client, as it is now. */
  settings(agentId: string, conversationId: string): Promise<PersonSettings | undefined>;
  /** Keeps something on the session's settings, beside what the person set there. */
  keep(agentId: string, conversationId: string, settings: Readonly<Record<string, unknown>>): Promise<void>;
  /** This run's calls that wait on the person. */
  waitingApprovals(): Promise<ReadonlyArray<{ readonly id: string; readonly toolCallUid?: string }>>;
  /** Answers one yes: the person's standing word, or their reviewer's, has settled it. */
  approve(approvalId: string): Promise<void>;
}

/** A thread's browsers in the daemon: the one it has, and how to open, find and close one. */
export interface ThreadBrowsers {
  /** The browsers the thread has open now: the next turn picks up where the last one left them. */
  readonly open: ReadonlyArray<BrowserInfo>;
  start(signal?: AbortSignal): Promise<BrowserSession>;
  get(id: string, signal?: AbortSignal): Promise<BrowserSession>;
  release(id: string): Promise<void>;
}

/** What a thread hands back, kept by the daemon. */
export interface ThreadResults {
  /** What whoever asked for the work wants back, and how much of it is there. */
  expected(signal?: AbortSignal): Promise<ReadonlyArray<ExpectationView>>;
  deliver(delivery: Omit<Delivery, "threadId" | "runId">, signal?: AbortSignal): Promise<Delivered | Refused>;
}

/** What other sessions of a thread's project handed over. */
export interface EarlierResults {
  list(signal?: AbortSignal): Promise<ReadonlyArray<FoundResult>>;
  /** Gives the thread one of them, and answers with what tells its agent of it. */
  take(from: FromResult, signal?: AbortSignal): Promise<ReadonlyArray<string>>;
}

/** One connection per run process: every run it serves shares it. */
let daemon: Promise<DaemonClient | undefined> | undefined;

export async function connectHost(runId: string): Promise<Host> {
  const client = await (daemon ??= hostingDaemon(daemonHome()).catch(() => undefined));
  return client ? daemonHost(client, runId) : NO_HOST;
}

function daemonHost(client: DaemonClient, runId: string): Host {
  // A daemon that doesn't know this run (a Foundry started by hand next to it)
  // hosts no turn for it; its plugins still serve MCP.
  let joined = false;
  return {
    keepsMcp: true,
    computer: (root) => client.computer(root),
    async turnStarted() {
      try {
        await client.turnStarted(runId);
        joined = true;
      } catch (error) {
        if (!(error instanceof DaemonError && error.status === 404)) throw error;
      }
    },
    async filesChanged(files, signal) {
      if (!joined || files.length === 0) return [];
      // Notes help; a daemon that can't give them mustn't fail the edit.
      return client.filesChanged(runId, files, signal).catch(() => []);
    },
    async turnEnded(status) {
      if (joined) await client.turnEnded(runId, status).catch(() => undefined);
    },
    reads: (conversationId, eventId) => readsOf(client, conversationId, eventId),
    async stopRun() {
      await client.foundry.cancelRun(runId).catch(() => undefined);
    },
    mcpAccounts: async () => (await client.call<{ accounts: ReadonlyArray<McpAccount> }>("mcp.accounts")).accounts,
    async mcpTools(servers) {
      if (servers.length === 0) return [];
      return (await client.call<{ servers: McpServerTools[] }>("mcp.tools", { servers })).servers;
    },
    mcpCall: (key, tool, input, signal) => client.call<McpCallToolResult>("mcp.call", { key, tool, input }, signal),
    servers: serverDesk(client),
    async browsers(agentId, conversationId) {
      // A daemon without the browser plugin (the person turned it off) answers 404 for its methods.
      const open = await client.call<BrowserInfo[]>("browser.list", { threadId: conversationId }).catch(() => undefined);
      if (!open) return undefined;
      return {
        open,
        start: (signal) => client.call<BrowserSession>("browser.open", { instanceId: agentId, threadId: conversationId }, signal),
        get: (id, signal) => client.call<BrowserSession>("browser.get", { id }, signal),
        release: async (id) => void (await client.call("browser.release", { id })),
      };
    },
    async commands(threadId) {
      const commands = commandsOf(client, threadId);
      return commands.list().then(() => commands, () => undefined);
    },
    async callStopped(threadId, callUid, signal) {
      while (!signal.aborted) {
        const { stopped } = await client.call<{ stopped: boolean }>("calls.stopped", { threadId, callUid }, signal);
        if (stopped) return true;
      }
      return false;
    },
    async results(threadId) {
      const list = (signal?: AbortSignal) => client.call<ResultList>("outputs.list", { threadId }, signal);
      if (!(await list().then(() => true, () => false))) return undefined;
      return {
        expected: async (signal) => (await list(signal)).expects,
        deliver: (delivery, signal) => client.call("outputs.deliver", { ...delivery, threadId, runId }, signal),
      };
    },
    earlier: (threadId) => ({
      list: async (signal) => (await client.callApp<{ results: ReadonlyArray<FoundResult> }>("results.earlier", { threadId }, signal)).results,
      take: async (from, signal) => (await client.callApp<{ beside: ReadonlyArray<string> }>("results.handOn", { threadId, from: [from] }, signal)).beside,
    }),
    async settings(agentId, conversationId) {
      const [thread, instance] = await Promise.all([client.thread(agentId, conversationId), client.instance(agentId)]).catch(() => []);
      if (!thread || !instance) return undefined;
      return { thread: thread.settings ?? {}, project: objectOf(instance.agent.context.settings) };
    },
    async keep(agentId, conversationId, settings) {
      // The next run keeps it if this one couldn't.
      await client.configureThread(agentId, conversationId, settings).catch(() => undefined);
    },
    waitingApprovals: () => client.foundry.approvals({ runId, status: "pending" }),
    async approve(approvalId) {
      await client.foundry.resolveApproval(approvalId, "approve");
    },
  };
}

const objectOf = (value: unknown): Readonly<Record<string, unknown>> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const NO_HOST: Host = {
  keepsMcp: false,
  computer: async () => {
    throw new Error("This session works on a computer that only Mitt's daemon can reach, and none runs.");
  },
  turnStarted: async () => undefined,
  filesChanged: async () => [],
  turnEnded: async () => undefined,
  reads: async () => true,
  // Without a daemon nothing can cancel the run from inside; the hook's
  // denial and its reason, which the model reads, end the work instead.
  stopRun: async () => undefined,
  mcpAccounts: async () => [],
  mcpTools: async () => [],
  mcpCall: async () => {
    throw new Error("No daemon runs MCP servers for this run.");
  },
  // A browser must outlive the run, so only a daemon keeps one.
  browsers: async () => undefined,
  // So must a command it leaves running.
  commands: async () => undefined,
  callStopped: async () => false,
  // And what it hands over.
  results: async () => undefined,
  earlier: () => undefined,
  // Without a daemon nothing changes while the run works: the mode it started in holds.
  settings: async () => undefined,
  keep: async () => undefined,
  waitingApprovals: async () => [],
  approve: async () => undefined,
};
