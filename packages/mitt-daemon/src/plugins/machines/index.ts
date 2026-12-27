import { isAbsolute, resolve } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";
import { Machines, type MachinesOptions } from "./machines.js";

export type { Progress } from "./code.js";
export { dockerMachines, type DockerMachinesOptions, type DockerSettings } from "./docker.js";
export type { MachineInfo, MachineLimits, MachineSource, MachinesOptions, MachineState } from "./machines.js";
export { MachineGoneError, type Machine, type MachineProvider } from "./provider.js";

/**
 * Threads that work in machines of their own: containers, or computers
 * somewhere else. Provisions kind "machine". Only hands are in a machine;
 * the agent stays here, and so does what counts of its code: that comes home
 * after every turn, as commits on the thread's branch. Methods:
 *
 * - `sources()`: where machines can come from, and why one has none to give;
 * - `list({ projectRoot? })`: the threads that work in one, last used first;
 * - `state({ threadId })`: a thread's machine, and what it has made of the code;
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
  const stateOf = async (threadId: string) => ({ ...started().info(threadId), ...(await started().progress(threadId)) });
  return {
    name: "machines",
    async start(context) {
      machines = await Machines.open(context, options);
    },
    stop: () => machines?.stop(),
    provision: async (request) => started().provision(request),
    release: async ({ root }) => started().release(root),
    hands: async (root, { signal }) => started().hands(root, signal),
    async onTurnStart({ threadId }) {
      started().turnStarted(threadId);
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
      sleep: async (params) => started().rest(threadIdOf(paramsOf("machines.sleep", params).threadId)),
      async remove(params) {
        const { threadId, force } = paramsOf("machines.remove", params);
        return started().remove(threadIdOf(threadId), { force: force === true });
      },
    },
  };
}
