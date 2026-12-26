import { plainName } from "mitt-daemon/client";
import type { Mode } from "../protocol.js";

/** Whoever works through this client: a program, or another agent. */
export interface Driver {
  /** What it is called: sessions it starts say so. */
  readonly name: string;
  /** Whether it may answer what would ask the person, and have auto mode's reviewer do that. */
  readonly approve: boolean;
  /** More for every run, as the tests' scripted model. */
  readonly context?: Readonly<Record<string, unknown>>;
}

export const driverOf = ({ name, approve, context }: Partial<Driver>): Driver => ({
  name: plainName(name ?? "") || "a program",
  approve: approve ?? false,
  ...(context ? { context } : {}),
});

/**
 * The mode a driver asks for, if it may. Auto mode's reviewer goes by what
 * the conversation says the person wants, and in a session that is driven,
 * the driver says that: only one that may answer for the person may use it.
 */
export function modeFor({ approve }: Driver, mode: Mode): Mode {
  if (mode !== "auto" || approve) return mode;
  throw new Error("Auto mode is for a driver that may answer for the person, which this one may not: use build or plan.");
}
