import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DaemonPlugin } from "mitt-daemon";
import { z } from "zod";
import type { Address } from "../../client/link.js";
import { paramsOf, readable } from "../methods/params.js";
import { Page, type Launch } from "./page.js";
import { removeRemoteHome, writeRemoteHome } from "./remote-home.js";
import { runWebServer } from "./server.js";

export interface WebOptions {
  /** The daemon's home: the web server reads the daemon's address and token from it on every request. */
  readonly daemonHome: string;
  /** Where the homes of the person's other profiles are, which this computer's page is for too. */
  readonly profiles?: string;
  /** Where it listens unless `web.open` asks for another port. */
  readonly port: number;
  /** Where the person's config says another computer's daemon is; fails when it doesn't. */
  readonly remote: (name: string) => Promise<Address>;
  /** Mitt's tests: the scripted model the page asks for. */
  readonly demo?: string;
  /** The server to run; mitt-web's unless a test names a stand-in. */
  readonly entry?: string;
}

const isPort = (value: unknown) => Number.isInteger(value) && (value as number) > 0 && (value as number) < 65_536;

const Open = z.object({
  /** The computer whose Mitt the page is for, by its name in the person's config. Default: this one's. */
  remote: z.string().min(1).optional(),
  port: z.custom<number>(isPort, "port must be a whole number from 1 to 65535.").optional(),
  dev: z.boolean("dev must be true or false.").default(false),
}).strict();

/**
 * The web front (packages/mitt-web) as part of the daemon: one web server
 * for every project, started the first time someone asks for it and stopped
 * with the daemon, and one more for each other computer whose Mitt is
 * looked at from here. Methods:
 *
 * - `open({ remote?, port?, dev? })`: `{ url, dev }`, starting the server if it isn't running;
 * - `status()`: `{ running, url?, dev? }`, of this computer's;
 * - `close()`: stops them all; the daemon keeps running.
 */
export function webPlugin(options: WebOptions): DaemonPlugin {
  const entry = options.entry ?? fileURLToPath(import.meta.resolve("mitt-web/server"));
  // A built front serves at once; otherwise Next compiles pages on first visit.
  const isBuilt = () => existsSync(join(dirname(entry), ".next", "BUILD_ID"));
  let home = "";
  /** The private folders of the remotes' pages. */
  const homes = () => join(home, "remotes");

  const serve = async (daemonHome: string, port: number, asked: boolean, more: ReadonlyArray<string> = []) => {
    const dev = asked || !isBuilt();
    const args = ["--daemon-home", daemonHome, "--port", String(port), ...(dev ? ["--dev"] : []), ...(options.demo ? ["--demo", options.demo] : []), ...more];
    return { ...(await runWebServer({ entry, port, args, logFile: join(home, "web.log") })), dev };
  };

  const own = new Page((port, dev) => serve(options.daemonHome, port, dev, options.profiles ? ["--profiles", options.profiles] : []));
  const remotes = new Map<string, { readonly address: Address; readonly page: Page }>();

  /** The page of another computer. Its address or token may have changed since it was opened: then that page closes, and another opens. */
  async function pageOf(name: string): Promise<Page> {
    const address = await readable(() => options.remote(name));
    const before = remotes.get(name);
    if (before?.address.url === address.url && before.address.token === address.token) return before.page;
    const launch: Launch = async (port, dev) => {
      await before?.page.close();
      const folder = await writeRemoteHome(homes(), address);
      const clean = () => removeRemoteHome(folder);
      try {
        const server = await serve(folder, port, dev, ["--remote", name]);
        return { ...server, exited: server.exited.then(clean) };
      } catch (error) {
        await clean();
        throw error;
      }
    };
    const page = new Page(launch);
    remotes.set(name, { address, page });
    return page;
  }

  const closeAll = async () => {
    const pages = [own, ...[...remotes.values()].map(({ page }) => page)];
    remotes.clear();
    await Promise.all(pages.map((page) => page.close()));
  };

  return {
    name: "web",
    async start(context) {
      home = context.home;
      // A daemon that was killed left the tokens of its pages behind.
      await removeRemoteHome(homes());
    },
    stop: closeAll,
    methods: {
      async open(params) {
        const { remote, port, dev } = paramsOf(Open, params);
        // This computer's page keeps its usual port, for whoever remembers it: the others come after it.
        const { url, dev: compiles } = remote === undefined ? await own.open(port ?? options.port, dev) : await (await pageOf(remote)).open(port ?? options.port + 1, dev);
        return { url, dev: compiles };
      },
      async status() {
        const { running } = own;
        return running ? { running: true, url: running.url, dev: running.dev } : { running: false };
      },
      async close() {
        await closeAll();
        return { closed: true };
      },
    },
  };
}
