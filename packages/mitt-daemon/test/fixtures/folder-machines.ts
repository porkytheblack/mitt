import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { thisComputer, type Process } from "../../src/computer/index.js";
import { MachineGoneError, type Machine, type MachineProvider } from "../../src/plugins/machines/index.js";

interface FolderMachine {
  readonly name: string;
  awake: boolean;
  readonly programs: Set<Process>;
}

/** Machines that are folders of this computer, which only hands can reach. */
export class FolderMachines implements MachineProvider {
  readonly title = "Folders";
  readonly machines = new Map<string, FolderMachine>();
  /** What was done, in order: `make a`, `wake a`, `sleep a`, `remove a`. */
  readonly log: string[] = [];
  /** Why there are none now. */
  reason: string | undefined;
  /** Runs before a machine is made. */
  beforeMade: (signal: AbortSignal) => Promise<void> = async () => undefined;
  private made = 0;

  constructor(
    readonly folder: string,
    readonly name = "folders",
  ) {}

  whyNot = async () => this.reason;

  async make(name: string, { signal, step }: { signal: AbortSignal; step(what: string): void }): Promise<string> {
    if (this.reason) throw new Error("the provider can't be reached");
    step("Building a folder");
    await this.beforeMade(signal);
    signal.throwIfAborted();
    await mkdir(join(this.folder, name), { recursive: true });
    const id = `m${++this.made}`;
    this.machines.set(id, { name, awake: true, programs: new Set() });
    this.log.push(`make ${id}`);
    return id;
  }

  async wake(id: string): Promise<void> {
    const machine = this.machine(id);
    if (!machine.awake) this.log.push(`wake ${id}`);
    machine.awake = true;
  }

  async sleep(id: string): Promise<void> {
    this.log.push(`sleep ${id}`);
    await this.fail(id);
  }

  /** It stops without anyone having asked for that. */
  async fail(id: string): Promise<void> {
    const machine = this.machine(id);
    machine.awake = false;
    for (const program of machine.programs) program.stop();
    await Promise.allSettled([...machine.programs].map((program) => program.exited));
  }

  async remove(id: string): Promise<void> {
    const machine = this.machines.get(id);
    if (!machine) return;
    if (machine.awake) await this.sleep(id);
    await this.lose(id);
    this.log.push(`remove ${id}`);
  }

  /** Someone removes it behind everyone's back. */
  async lose(id: string): Promise<void> {
    await rm(join(this.folder, this.machine(id).name), { recursive: true, force: true });
    this.machines.delete(id);
  }

  list = async (): Promise<Machine[]> => [...this.machines].map(([id, { awake }]) => ({ id, awake }));

  async run(id: string, [command, ...args]: ReadonlyArray<string>): Promise<Process> {
    const machine = this.machine(id);
    if (!machine.awake) throw new Error(`${id} is asleep`);
    const program = await thisComputer.start(command!, args, { cwd: this.folder, input: true });
    machine.programs.add(program);
    program.exited.then(() => machine.programs.delete(program));
    return program;
  }

  private machine(id: string): FolderMachine {
    const machine = this.machines.get(id);
    if (!machine) throw new MachineGoneError(`There is no ${id}.`);
    return machine;
  }
}
