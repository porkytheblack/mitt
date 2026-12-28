import { isAbsolute, normalize, resolve } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";
import { Machines, type MachinesOptions, type ThreadMachine } from "./machines.js";

export type { Progress } from "./code.js";
export { dockerMachines, type DockerMachinesOptions, type DockerSettings } from "./docker.js";
export type { MachineInfo, MachineLimits, MachineSource, MachinesOptions, MachineState, ThreadMachine, ThreadProgress } from "./machines.js";
export { MachineGoneError, type Machine, type MachineProvider } from "./provider.js";

/**
 * Threads that work in machines of their own: containers, or computers
 * somewhere else. Provisions kind "sandbox". Only hands are in a machine;
 * the agent stays here, and so does what counts of its code: that comes home
 * after every turn, as commits on the thread's branch. Methods:
 *
 * - `sources()`: where machines can come from, and why one has none to give;
 * - `list({ projectRoot? })`: the threads that work in one, last used first;
 * - `state({ threadId })`: a thread's machine, and what it has made of the code;
 * - `changes({ threadId })`: the files it changed since it started, committed or not;
 * - `diff({ threadId, path? })`: `{ diff, truncated }`, the unified diff of all that, or of one file;
 * - `sleep({ threadId })`: puts it to sleep now;
 * - `remove({ threadId, force? })`: removes the machine, not the thread.
 *
 * Emits `machines.changed` with what `list` says of a thread.
 */
export function machinesPlugin(options: MachinesOptions): DaemonPlugin {
  let machines: Machines | undefined;
  const started = (): Machines => {
    if (!machines) throw new Error("The machines plugin hasn't started.");
    return machines;
  };
  const stateOf = async (threadId: string): Promise<ThreadMachine> => ({ ...started().info(threadId), ...(await started().progress(threadId)) });
  return {
    name: "machines",
    async start(context) {
      machines = await Machines.open(context, options);
    },
    stop: () => machines?.stop(),
    provision: async (request) => started().provision(request),
    release: async ({ root }) => started().release(root),
    branchOf: async ({ root }) => started().branchOf(root),
    hands: async (root, { signal }) => started().hands(root, signal),
    async onTurnStart({ threadId, runId }) {
      started().turnStarted(threadId, runId);
    },
    async onTurnEnd({ threadId }) {
      const progress = await started().turnEnded(threadId);
      return progress && { ...progress };
    },
    threadState: async (threadId) => (started().has(threadId) ? { machine: await stateOf(threadId) } : {}),
    methods: {
      sources: async () => started().sourcesNow(),
      async list(params) {
        const { projectRoot } = paramsOf("machines.list", params ?? {});
        if (projectRoot === undefined) return started().list();
        if (typeof projectRoot !== "string" || !isAbsolute(projectRoot)) throw new InvalidRequestError('machines.list: "projectRoot" must be an absolute path.');
        return started().list(resolve(projectRoot));
      },
      state: async (params) => stateOf(threadIdOf(paramsOf("machines.state", params).threadId)),
      changes: async (params) => started().changes(threadIdOf(paramsOf("machines.changes", params).threadId)),
      async diff(params, { signal }) {
        const { threadId, path } = paramsOf("machines.diff", params);
        return started().diff(threadIdOf(threadId), pathOf(path), signal);
      },
      sleep: async (params) => started().rest(threadIdOf(paramsOf("machines.sleep", params).threadId)),
      async remove(params) {
        const { threadId, force } = paramsOf("machines.remove", params);
        return started().remove(threadIdOf(threadId), { force: force === true });
      },
    },
  };
}

/** A file of the project's repository, by its path from the top of it. */
function pathOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const path = typeof value === "string" && value ? normalize(value) : "";
  if (!path || path === "." || isAbsolute(path) || path.split(/[/\\]/)[0] === "..") throw new InvalidRequestError('machines.diff: "path" must be a file in the repository, from the top of it.');
  return path;
}
