import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { outputOf, thisComputer, type Process } from "../../computer/index.js";
import { gatewayCommand, gatewayEnv, Gateways } from "../../gateway/index.js";
import { pathKey } from "../../names.js";
import { findProgram } from "../../which.js";
import { MachineGoneError, type Machine, type MachineProvider } from "./provider.js";

export interface DockerSettings {
  /** What containers are made from. It needs Node, git and a shell. Default: an image that is built here, once. */
  readonly image?: string;
  /** Processors a container may use. Default: half of those Docker has. */
  readonly cpus?: number;
  /** Memory a container may use. Default: 4 GB, or half of what Docker has. */
  readonly memoryGb?: number;
  /**
   * The hosts that programs in containers may reach: `registry.npmjs.org`,
   * `*.example.com`, or `*` for every public one, which is the default. Only a
   * host that is named in full may be on this computer or its networks.
   */
  readonly network?: ReadonlyArray<string>;
}

export interface DockerMachinesOptions {
  /** The daemon's home. Containers are marked with it, so a daemon only ever touches its own. */
  readonly home: string;
  /** What holds for new containers, read for each, and which hosts all of them may reach, read for each connection. */
  settings?(): Promise<DockerSettings>;
  readonly log?: (line: string) => void;
}

/**
 * What the image has besides Node. Every machine gets a line to it and
 * nothing else of the daemon's, so nothing here is. Corepack fetches pnpm and
 * Yarn with Node's own fetch, which only looks for a proxy when it is told to.
 */
const DOCKERFILE = `FROM node:22-bookworm-slim
RUN apt-get update \\
  && apt-get install --yes --no-install-recommends ca-certificates curl git less procps python3 ripgrep \\
  && rm -rf /var/lib/apt/lists/* \\
  && corepack enable
RUN sed -i '1s|.*|#!/usr/bin/env -S node --use-env-proxy --disable-warning=UNDICI-EHPA|' /usr/local/lib/node_modules/corepack/dist/*.js
ENV LANG=C.UTF-8 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /work
`;

const REPOSITORY = "mitt-box";
/** Named by what is in it, so a change to that makes another. */
const IMAGE = `${REPOSITORY}:${createHash("sha256").update(DOCKERFILE).digest("hex").slice(0, 12)}`;

const LABEL = "mitt.home";
const FOLDER = "/work";
/** Where the way to the web is in a container: the port that proxies are looked for at first. */
const GATEWAY_PORT = 3128;
const GB = 1024 ** 3;

/** What a program that is root in there needs to install packages, and to end others. */
const CAPABILITIES = ["CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "KILL", "SETGID", "SETUID"];
const MOST_PROCESSES = 4096;

/** Where Docker's program is when it isn't on the PATH. */
const PLACES = ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", join(homedir(), ".docker/bin/docker"), "/Applications/Docker.app/Contents/Resources/bin/docker"];

/** How long Docker may take to say that it is there. */
const ANSWER_MS = 10_000;

/**
 * Machines that are containers of the Docker on this computer. They have no
 * network, since that of Docker leads to everything that listens on this
 * computer, however private. What they have is a gateway each.
 */
export function dockerMachines({ home, settings = async () => ({}), log = console.error }: DockerMachinesOptions): MachineProvider {
  const mark = `${LABEL}=${pathKey(home)}`;
  const run: MachineProvider["run"] = (id, command) => start(["exec", "--interactive", id, ...command]);
  const gateways = new Gateways({
    start: (id) => run(id, gatewayCommand(GATEWAY_PORT)),
    hosts: async () => (await settings()).network ?? ["*"],
  });

  const make: MachineProvider["make"] = async (name, { signal, step }) => {
    const { image, cpus, memoryGb } = await settings();
    const has = await capacity(signal);
    const from = image ?? (await ownImage(signal, step));
    const called = `mitt-${name}`;
    // One of that name is left from an attempt that was cut off.
    for (const { id } of await containers("--filter", `name=^/${called}$`)) await remove(id);
    const limits = [
      `--cpus=${Math.min(cpus ?? Math.ceil(has.cpus / 2), has.cpus)}`,
      `--memory=${Math.round(Math.min((memoryGb ?? 4) * GB, memoryGb ? has.memory : has.memory / 2))}`,
      `--pids-limit=${MOST_PROCESSES}`,
      "--cap-drop=ALL",
      ...CAPABILITIES.map((capability) => `--cap-add=${capability}`),
      "--security-opt=no-new-privileges",
    ];
    // Its own name is known only through its network otherwise.
    const network = ["--network=none", `--add-host=${name}:127.0.0.1`, ...Object.entries(gatewayEnv(GATEWAY_PORT, [name])).map(([key, value]) => `--env=${key}=${value}`)];
    const id = (await docker(["create", `--name=${called}`, `--hostname=${name}`, `--label=${mark}`, "--init", `--workdir=${FOLDER}`, ...limits, ...network, from, "sleep", "infinity"], { signal })).trim();
    try {
      await wake(id, signal);
    } catch (error) {
      await remove(id).catch(() => undefined);
      throw error;
    }
    return id;
  };

  const wake = async (id: string, signal?: AbortSignal): Promise<void> => {
    await docker(["start", id], { signal });
    // A container that can't have one is of use too, and there is work in it.
    await gateways.ensure(id).catch((error: Error) => log(`A container has no way to the web: ${error.message}`));
  };

  const remove = async (id: string): Promise<void> => {
    await docker(["rm", "--force", "--volumes", id]).catch(unlessGone);
    await gateways.close(id);
  };

  const containers = async (...filters: ReadonlyArray<string>): Promise<Machine[]> => {
    const list = await docker(["ps", "--all", "--no-trunc", "--filter", `label=${mark}`, ...filters, "--format", "{{.ID}} {{.State}}"]);
    return list.split("\n").filter(Boolean).map((line) => {
      const [id, state] = line.split(" ") as [string, string];
      return { id, awake: state === "running" };
    });
  };

  return {
    name: "docker",
    title: "Docker",
    folder: FOLDER,
    whyNot,
    make,
    wake: (id) => wake(id),
    sleep: async (id) => {
      await docker(["stop", "-t", "2", id]).catch(unlessGone);
      await gateways.close(id);
    },
    remove,
    list: () => containers(),
    run,
  };
}

/** Why Docker can't be used, if it can't. */
async function whyNot(): Promise<string | undefined> {
  if (!(await program())) return "Docker isn't installed.";
  const signal = AbortSignal.timeout(ANSWER_MS);
  try {
    const { exitCode, stderr } = await outputOf(await start(["version", "--format", "{{.Server.Version}}"]), { signal });
    if (exitCode === 0) return undefined;
    return /cannot connect|daemon running/i.test(stderr) ? "Docker isn't running." : `Docker can't be used: ${reasonIn(stderr)}`;
  } catch (error) {
    if (signal.aborted) return "Docker doesn't answer.";
    throw error;
  }
}

async function capacity(signal: AbortSignal): Promise<{ readonly cpus: number; readonly memory: number }> {
  const [cpus = 1, memory = 0] = (await docker(["info", "--format", "{{.NCPU}} {{.MemTotal}}"], { signal })).trim().split(" ").map(Number);
  return { cpus, memory };
}

/** The image that containers are made from when no other was chosen. Built when it isn't there yet. */
async function ownImage(signal: AbortSignal, step: (what: string) => void): Promise<string> {
  const isThere = (await outputOf(await start(["image", "inspect", "--format", "{{.Id}}", IMAGE]), { signal })).exitCode === 0;
  if (isThere) return IMAGE;
  step("Building the image for containers, which takes a few minutes and happens once");
  await docker(["build", "--quiet", `--tag=${IMAGE}`, "-"], { input: DOCKERFILE, signal });
  // Ones that containers are still made of stay: Docker refuses to remove those.
  const tags = (await docker(["image", "ls", "--format", "{{.Tag}}", REPOSITORY], { signal })).split("\n").filter(Boolean);
  for (const tag of tags) if (`${REPOSITORY}:${tag}` !== IMAGE) await docker(["image", "rm", `${REPOSITORY}:${tag}`], { signal }).catch(() => undefined);
  return IMAGE;
}

async function docker(args: ReadonlyArray<string>, options: { readonly input?: string; readonly signal?: AbortSignal } = {}): Promise<string> {
  options.signal?.throwIfAborted();
  const { exitCode, stdout, stderr } = await outputOf(await start(args), options);
  if (exitCode === 0) return stdout;
  const reason = reasonIn(stderr) || `docker ${args[0]} failed with exit code ${exitCode}`;
  throw /no such container/i.test(reason) ? new MachineGoneError(reason) : new Error(reason);
}

async function start(args: ReadonlyArray<string>): Promise<Process> {
  const path = await program();
  if (!path) throw new Error("Docker isn't installed.");
  // It looks for helpers of its own, such as the one that knows the person's registries, on the PATH.
  const helpers = dirname(await realpath(path));
  return thisComputer.start(path, args, { input: true, env: { PATH: [process.env.PATH, helpers].filter(Boolean).join(delimiter) } });
}

const program = (): Promise<string | undefined> => findProgram("docker", PLACES);

const FROM_DAEMON = /^(?:Error|ERROR)(?: response from daemon)?: /;

/** What was wrong, of all it complains about: the daemon's own words, else the last there are. */
function reasonIn(stderr: string): string {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  const reason = lines.find((line) => line.startsWith("Error response from daemon: ")) ?? lines.at(-1) ?? "";
  return reason.replace(FROM_DAEMON, "");
}

function unlessGone(error: unknown): void {
  if (!(error instanceof MachineGoneError)) throw error;
}
