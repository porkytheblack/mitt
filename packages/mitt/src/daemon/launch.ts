import { join } from "node:path";
import { startDaemon, type Daemon, type DaemonPlugin } from "mitt-daemon";
import { browserPlugin, type BrowserPluginOptions } from "mitt-daemon/plugins/browser";
import { callsPlugin } from "mitt-daemon/plugins/calls";
import { checkpointsPlugin } from "mitt-daemon/plugins/checkpoints";
import { commandsPlugin } from "mitt-daemon/plugins/commands";
import { filesPlugin } from "mitt-daemon/plugins/files";
import { gitPlugin } from "mitt-daemon/plugins/git";
import { lspPlugin } from "mitt-daemon/plugins/lsp";
import { dockerMachines, machinesPlugin, type MachineProvider } from "mitt-daemon/plugins/machines";
import { mcpPlugin } from "mitt-daemon/plugins/mcp";
import { outputsPlugin } from "mitt-daemon/plugins/outputs";
import { githubRepositories, repositoriesPlugin, type RepositoryHost } from "mitt-daemon/plugins/repositories";
import { uploadsPlugin } from "mitt-daemon/plugins/uploads";
import { worktreesPlugin } from "mitt-daemon/plugins/worktrees";
import { remoteComputer } from "../client/link.js";
import { demoContext } from "../models/demo.js";
import { agentsComputer, unwatched } from "../project/computer.js";
import { readUserConfig, type MittConfig } from "../project/config.js";
import { expandHome } from "../project/paths.js";
import { machineLimits } from "../project/sandboxes.js";
import { openOthers } from "../profiles/daemons.js";
import { daemonHome } from "../state/paths.js";
import { FIRST_PROFILE, dataRoot, profileNow } from "../state/profile.js";
import { mittApp } from "./app.js";
import { picturesPlugin } from "./pictures.js";
import { webPlugin } from "./web/index.js";

/** Where the web front listens unless `mitt web --port` says otherwise. */
export const WEB_PORT = 4151;

/**
 * How long an edit waits for language servers' errors. Most answer in about
 * a second; one that publishes nothing for an unchanged result would
 * otherwise hold every such edit for the plugin's longer default.
 */
const DIAGNOSTICS_WAIT_MS = 2_500;

/** Where the machines come from that sessions can have to themselves. The person's settings are read as one is made, so a change holds for the next. */
const machineProviders = (): MachineProvider[] => [
  dockerMachines({ home: daemonHome(), settings: async () => (await readUserConfig()).sandboxes?.docker ?? {} }),
];

/** Where a repository goes that was chosen from its host and isn't on this computer yet: in plain sight, for it is a folder to work in. */
const COPIES_FOLDER = "~/Mitt";

const copiesFolder = async (): Promise<string> => expandHome((await readUserConfig()).repositories?.folder ?? COPIES_FOLDER);

/** Beside those, where a session gets a folder of its own when it is given none. */
const newFolders = async (): Promise<string> => join(await copiesFolder(), "sessions");

/** What else than this computer the daemon has to do with, which tests put stand-ins in the place of. */
export interface Outside {
  /** Where sessions' own machines come from, in place of Docker. */
  readonly machines?: ReadonlyArray<MachineProvider>;
  /** Where repositories are chosen from and branches go back to, in place of GitHub. */
  readonly hosts?: ReadonlyArray<RepositoryHost>;
}

/** What the daemon does for Mitt besides running it. */
export function mittPlugins(config: MittConfig, { machines = machineProviders(), hosts = [githubRepositories()] }: Outside = {}): DaemonPlugin[] {
  return [
    checkpointsPlugin(),
    worktreesPlugin(),
    machinesPlugin({ providers: machines, limits: async (provider) => machineLimits((await readUserConfig()).sandboxes, provider) }),
    repositoriesPlugin({ hosts, folder: copiesFolder }),
    lspPlugin({ diagnosticsWaitMs: DIAGNOSTICS_WAIT_MS, ...(config.lsp ? { servers: config.lsp.servers } : {}) }),
    mcpPlugin({ clientName: "Mitt" }),
    gitPlugin(),
    filesPlugin(),
    // What sessions leave running finds what their other commands do.
    commandsPlugin({ computer: agentsComputer, env: unwatched }),
    callsPlugin(),
    outputsPlugin(),
    uploadsPlugin(),
    picturesPlugin(),
    // Read as a browser opens, so a change holds for the next one without starting the daemon again.
    browserPlugin(async () => browserOptions((await readUserConfig()).browser)),
    // One page for every profile, which the first one's daemon serves.
    ...(profileNow() === FIRST_PROFILE ? [webPlugin({ daemonHome: daemonHome(), profiles: dataRoot(), port: WEB_PORT, remote: remoteComputer, ...demoContext() })] : []),
  ];
}

/** The person's browser settings, as the plugin takes them. Whether a run uses a browser at all is the run's to see to. */
function browserOptions(browser: MittConfig["browser"]): BrowserPluginOptions {
  const { executable, headless, idleMinutes } = browser || {};
  return {
    ...(executable ? { executable } : {}),
    ...(headless !== undefined ? { headless } : {}),
    ...(idleMinutes ? { idleMs: idleMinutes * 60_000 } : {}),
  };
}

export interface DaemonListen {
  readonly host?: string;
  readonly port?: number;
}

/**
 * Runs Mitt's daemon in this process until it is stopped. Beyond loopback
 * it needs `server.token` in the person's config; on loopback it keeps a
 * token of its own, which local clients read from its home. The first
 * profile's brings the others' up with it.
 */
export async function runDaemon({ machines, hosts, ...listen }: DaemonListen & Outside = {}): Promise<Daemon> {
  const config = await readUserConfig();
  const daemon = await startDaemon({
    home: daemonHome(),
    app: mittApp,
    plugins: mittPlugins(config, { machines, hosts }),
    newFolders,
    ...listen,
    ...(config.server?.token ? { token: config.server.token } : {}),
  });
  if (profileNow() === FIRST_PROFILE) void openOthers((line) => process.stderr.write(`${line}\n`));
  return daemon;
}
