import { join } from "node:path";
import type { ConnectedMcpServerConnection, McpCallToolResult, McpToolDef } from "glove-mcp";
import type { DaemonPlugin, PluginContext } from "../../plugin.js";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import { accountMethods } from "./account-methods.js";
import { Accounts, addressOf } from "./accounts.js";
import { connectMcpServer, failureOf, parseSpec, wantsSignIn, type McpServerSpec } from "./connect.js";
import { KnownServers, type KnownServer } from "./known.js";
import { SignIns } from "./sign-in.js";

export { connectMcpServer, wantsSignIn, type McpServerSpec } from "./connect.js";
export { addressOf, type McpAccount } from "./accounts.js";
export type { KnownServer, KnownTool } from "./known.js";
export type { McpClient, SignInStart, SignInState } from "./sign-in.js";

/** A server's tools, or why it didn't start. */
export type McpServerTools =
  | { readonly key: string; readonly name: string; readonly tools: ReadonlyArray<McpToolDef> }
  | {
      readonly key: string;
      readonly name: string;
      readonly error: string;
      /** It wants whoever uses it to sign in, or doesn't take the key it was given. */
      readonly signIn?: true;
    };

/** What the daemon can say of a server without starting it. */
export interface McpServerState extends KnownServer {
  readonly key: string;
  /** It is running, or its session is open, now. */
  readonly connected: boolean;
}

export interface McpPluginOptions {
  /** Connections unused this long are closed. Default 15 minutes. */
  readonly idleMs?: number;
  /** How long `check` waits for a connected server's tools before it connects again. Default 20 seconds. */
  readonly checkMs?: number;
  /** How long a server that wants a sign-in is left alone, unless someone checks it. Default a day. */
  readonly signInMs?: number;
  /** What a service is told is asking when somebody signs in there. Default "MCP client". */
  readonly clientName?: string;
  /** The port on this computer that a service sends the browser back to. Default 4157. */
  readonly signInPort?: number;
  /** How long somebody has to sign in once they began. Default 15 minutes. */
  readonly signInOpenMs?: number;
}

interface Pooled {
  readonly spec: McpServerSpec;
  readonly connection: Promise<ConnectedMcpServerConnection>;
  connected: boolean;
  tools?: Promise<ReadonlyArray<McpToolDef>>;
  lastUsedAt: number;
  readonly startedAt: number;
}

/**
 * Keeps MCP servers connected between runs. Without it every message would
 * start each server again, and a slow-starting one (npx fetching a package)
 * would add that wait to every message. Runs list a server's tools and call
 * them through `mcp.tools` and `mcp.call`; the app decides which servers a
 * run may use and sends only those. What each server last said is kept in the
 * plugin's folder, for clients that show a server nobody is using.
 *
 * People sign in to a server on the web in their browser, once for each
 * account they have there. The plugin keeps who is signed in, and the app says
 * with each server which of them to be.
 */
export function mcpPlugin(options: McpPluginOptions = {}): DaemonPlugin {
  const idleMs = options.idleMs ?? 15 * 60_000;
  const checkMs = options.checkMs ?? 20_000;
  const signInMs = options.signInMs ?? 24 * 60 * 60_000;
  const pool = new Map<string, Pooled>();
  let accounts: Accounts | undefined;
  let signIns: SignIns | undefined;
  let context: PluginContext | undefined;
  let known: KnownServers | undefined;
  let sweep: NodeJS.Timeout | undefined;

  /** Forgets a connection that ended, unless another has taken its place. */
  const forget = (pooled: Pooled): boolean => {
    if (pool.get(pooled.spec.key) !== pooled) return false;
    pool.delete(pooled.spec.key);
    if (pooled.connected) context?.emit({ type: "mcp.closed", data: { name: pooled.spec.name } });
    return true;
  };

  const drop = async (key: string) => {
    const pooled = pool.get(key);
    if (!pooled) return;
    forget(pooled);
    const connection = await pooled.connection.catch(() => undefined);
    await connection?.close().catch(() => undefined);
  };

  const remember = (writing: Promise<void> | undefined) => {
    writing?.catch((error: unknown) => context?.log(`what a server said wasn't kept: ${error instanceof Error ? error.message : String(error)}`));
  };

  /** Why a server failed, without what it was given to know who asks. */
  const whyFailed = (error: unknown, spec: McpServerSpec): string => {
    let secrets: string[] = [];
    // Signed out meanwhile, there is nothing left to keep.
    try {
      if (spec.account !== undefined) secrets = accounts!.secrets(spec.account);
    } catch {}
    return failureOf(error, spec, secrets);
  };

  /** Connects a server, as one of those signed in there when it says which. Their token goes to no other address. */
  const connect = async (spec: McpServerSpec): Promise<ConnectedMcpServerConnection> => {
    const { account: id, http } = spec;
    if (id === undefined) return connectMcpServer(spec);
    if (accounts!.get(id).url !== addressOf(http!.url)) throw new InvalidRequestError(`That account isn't one for ${spec.name}.`);
    return connectMcpServer(spec, (refused) => accounts!.token(id, refused));
  };

  /** Closes what is open as an account. */
  const dropAccount = (id: string) => Promise.all([...pool.values()].filter(({ spec }) => spec.account === id).map(({ spec }) => drop(spec.key)));

  /** Asks a server for its tools, now and whenever it says they changed, and keeps the answer. */
  const list = (pooled: Pooled): Promise<ReadonlyArray<McpToolDef>> => {
    const { spec } = pooled;
    const listing = pooled.connection.then((connected) => connected.listTools());
    pooled.tools = listing;
    listing.then(
      (tools) => remember(known?.listed(spec, tools)),
      (error: unknown) => {
        // Asked for again the next time someone wants them.
        if (pooled.tools === listing) pooled.tools = undefined;
        remember(known?.failed(spec, whyFailed(error, spec), wantsSignIn(error)));
      },
    );
    return listing;
  };

  const connection = (spec: McpServerSpec): Pooled => {
    const found = pool.get(spec.key);
    if (found) {
      // Nobody is answered as somebody else.
      if (found.spec.account !== spec.account) throw new InvalidRequestError(`Each account of ${spec.name} needs a key of its own.`);
      found.lastUsedAt = Date.now();
      return found;
    }
    const pooled: Pooled = { spec, connection: connect(spec), connected: false, lastUsedAt: Date.now(), startedAt: Date.now() };
    pool.set(spec.key, pooled);
    pooled.connection.then(
      (connected) => {
        // Dropped while it started: it is being closed.
        if (pool.get(spec.key) !== pooled) return;
        pooled.connected = true;
        context?.emit({ type: "mcp.started", data: { name: spec.name } });
        // The list is read again only when the server says it changed.
        connected.onToolsChanged?.(() => void list(pooled).catch(() => undefined));
        // One that stops on its own is let go, so the next use starts it again.
        connected.raw.onclose = () => void forget(pooled);
      },
      // One that fails to start is forgotten, so the next run tries again.
      () => void forget(pooled),
    );
    return pooled;
  };

  const toolsOf = async (spec: McpServerSpec): Promise<McpServerTools> => {
    const pooled = connection(spec);
    try {
      return { key: spec.key, name: spec.name, tools: await (pooled.tools ?? list(pooled)) };
    } catch (error) {
      return { key: spec.key, name: spec.name, error: whyFailed(error, spec), ...(wantsSignIn(error) ? { signIn: true } : {}) };
    }
  };

  /** The same for a run. One that turned it away gives the same answer until its definition changes, so not every message asks it again. */
  const toolsForRun = async (spec: McpServerSpec): Promise<McpServerTools> => {
    const { problem, signInAt } = pool.has(spec.key) ? {} : ((await known?.read(spec.key)) ?? {});
    // Signed in again since, it is worth asking.
    const since = spec.account === undefined ? undefined : accounts!.list().find(({ id }) => id === spec.account)?.signedInAt;
    if (problem && signInAt && !(since && since > signInAt) && Date.now() - Date.parse(signInAt) < signInMs) return { key: spec.key, name: spec.name, error: problem, signIn: true };
    return toolsOf(spec);
  };

  /** The server's tools as it lists them now. A connection that no longer answers is replaced. */
  const check = async (spec: McpServerSpec): Promise<McpServerTools> => {
    const pooled = pool.get(spec.key);
    if (pooled?.connected) {
      pooled.lastUsedAt = Date.now();
      const tools = await within(list(pooled), checkMs).catch(() => undefined);
      if (tools) return { key: spec.key, name: spec.name, tools };
      await drop(spec.key);
    }
    return toolsOf(spec);
  };

  return {
    name: "mcp",
    async start(started) {
      context = started;
      known = new KnownServers(join(started.home, "servers"));
      await known.prune();
      accounts = new Accounts(join(started.home, "accounts"));
      await accounts.open((message) => started.log(message));
      signIns = new SignIns({
        accounts,
        clientName: options.clientName ?? "MCP client",
        port: options.signInPort ?? 4157,
        openMs: options.signInOpenMs ?? 15 * 60_000,
        async onSignedIn({ id, name, url }) {
          await dropAccount(id);
          started.emit({ type: "mcp.signed-in", data: { account: name, url } });
        },
      });
      sweep = setInterval(() => {
        const now = Date.now();
        for (const [key, pooled] of pool) if (now - pooled.lastUsedAt > idleMs) void drop(key);
      }, Math.min(idleMs, 60_000));
      sweep.unref();
    },
    async stop() {
      clearInterval(sweep);
      await signIns?.stop();
      await Promise.all([...pool.keys()].map(drop));
      await known?.settled();
    },
    methods: {
      ...accountMethods(() => accounts!, () => signIns!, dropAccount),
      /** Connects these servers if they aren't yet and returns their tools. */
      async tools(params) {
        const servers = (params as { servers?: unknown } | null)?.servers;
        if (!Array.isArray(servers)) throw new InvalidRequestError("servers must be a list of MCP server definitions.");
        return { servers: await Promise.all(servers.map((server) => toolsForRun(parseSpec(server)))) };
      },
      /** Connects one server, or asks the connected one again, for a person who wants to know whether it works. */
      async check(params) {
        return check(parseSpec((params as { server?: unknown } | null)?.server));
      },
      /** What is known of the servers with these keys: whether they run, and what they last said. Starts nothing. */
      async known(params): Promise<{ servers: McpServerState[] }> {
        const keys = (params as { keys?: unknown } | null)?.keys;
        if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) throw new InvalidRequestError("keys must be a list of server keys.");
        return {
          servers: await Promise.all(
            keys.map(async (key) => {
              const said = (await known?.read(key)) ?? {};
              return { key, connected: pool.get(key)?.connected ?? false, ...said };
            }),
          ),
        };
      },
      /** Calls a tool on a server `tools` connected. */
      async call(params): Promise<McpCallToolResult> {
        const { key, tool, input } = (params ?? {}) as { key?: unknown; tool?: unknown; input?: unknown };
        if (typeof key !== "string" || typeof tool !== "string") throw new InvalidRequestError("call needs a server key and a tool name.");
        const pooled = pool.get(key);
        if (!pooled) throw new NotFoundError("That MCP server isn't connected; list its tools first.");
        pooled.lastUsedAt = Date.now();
        try {
          return await (await pooled.connection).callTool(tool, input ?? {});
        } catch (error) {
          const { spec } = pooled;
          if (!wantsSignIn(error)) throw error;
          // Its sign-in ran out while it was connected: whoever looks at it next should see so.
          const problem = whyFailed(error, spec);
          remember(known?.failed(spec, problem, true));
          await drop(key);
          throw new Error(`${spec.name} wants the person to sign in again: ${problem}`);
        }
      },
      async status() {
        return [...pool.values()].map((pooled) => ({
          name: pooled.spec.name,
          key: pooled.spec.key,
          startedAt: new Date(pooled.startedAt).toISOString(),
          lastUsedAt: new Date(pooled.lastUsedAt).toISOString(),
        }));
      },
      async close(params) {
        const key = (params as { key?: unknown } | null)?.key;
        if (typeof key !== "string") throw new InvalidRequestError("close needs a server key.");
        await drop(key);
        return { closed: true };
      },
    },
  };
}

/** What `work` gives, or a rejection once `ms` have passed. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${Math.round(ms / 1000)} s.`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
