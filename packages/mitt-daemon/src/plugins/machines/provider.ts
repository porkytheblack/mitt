import type { Process } from "../../computer/index.js";

/**
 * Where machines come from: Docker on this computer, or a cloud that rents
 * them out. It makes them and knows how to start a command in one. Which
 * thread gets one, how many are awake and what is in them isn't its business.
 */
export interface MachineProvider {
  /** Lowercase. Records and settings name it by this. */
  readonly name: string;
  /** What people call it: "Docker". */
  readonly title: string;
  /** The folder in its machines that code goes into, such as `/work`. */
  readonly folder: string;
  /** Why no machine can be had now, in words for the person ("Docker isn't running."); undefined when one can. */
  whyNot(): Promise<string | undefined>;
  /** Makes a machine, leaves it awake, and returns its id. `step` says what is going on when it takes longer, such as a download. */
  make(name: string, call: { readonly signal: AbortSignal; step(what: string): void }): Promise<string>;
  /** Wakes a machine, with the files it went to sleep with. One that is awake stays so. Throws MachineGoneError when there is none. */
  wake(id: string): Promise<void>;
  /** Puts a machine to sleep: its programs end, its files stay. */
  sleep(id: string): Promise<void>;
  /** Removes a machine and all that is in it. One that is gone already is no error. */
  remove(id: string): Promise<void>;
  /** Every machine there is of those made here, whatever became of who asked for them. */
  list(): Promise<ReadonlyArray<Machine>>;
  /** Starts a command in a machine that is awake; its stdin is open. */
  run(id: string, command: ReadonlyArray<string>): Promise<Process>;
}

export interface Machine {
  readonly id: string;
  readonly awake: boolean;
}

/** There is no such machine any more: someone removed it, or its provider did. */
export class MachineGoneError extends Error {}
