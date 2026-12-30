import { remoteAddress } from "../project/remotes.js";
import { driverOf } from "./driver.js";
import { Mitt } from "./mitt.js";
import { anotherComputer, remoteComputer, thisComputer } from "./link.js";

/*
 * Mitt for programs: start sessions with work, follow them, hand files in
 * and get results back, on this computer or another. It is TypeScript, as all
 * of Mitt is: run what imports it with tsx.
 */

export interface ConnectOptions {
  /** Another computer, by its name under "remotes" in the person's config. Without it, or a `url`, this computer: its daemon is started when it isn't running. */
  readonly remote?: string;
  /** Another computer by its address, with the token under "server" in the config there. */
  readonly url?: string;
  readonly token?: string;
  /** What to call yourself: sessions you start say so. */
  readonly name?: string;
  /** Whether you may answer what would ask the person. Default: what the config says of the remote, else no. */
  readonly approve?: boolean;
  /** More for every run you start. */
  readonly context?: Readonly<Record<string, unknown>>;
}

/** Mitt, on this computer unless the options name another. Fails when it can't be reached. */
export async function connect({ remote, url, token, ...driver }: ConnectOptions = {}): Promise<Mitt> {
  if (remote !== undefined && url !== undefined) throw new Error("Give a remote's name or an address, not both.");
  if (url !== undefined && !token) throw new Error("An address goes with the token of the daemon there.");
  const named = remote === undefined ? undefined : await remoteComputer(remote);
  const link = named?.link ?? (url === undefined ? thisComputer : anotherComputer({ url: remoteAddress(url), token: token! }));
  await link.connect();
  return new Mitt(link, driverOf({ approve: named?.approve, ...driver }));
}

export type { ThreadState as SessionState, ThreadSummary as SessionSummary, WaitingApproval } from "mitt-daemon/client";
export { DaemonError, UnreachableError } from "mitt-daemon/client";
export type { Expectation, ExpectationView, Output, ResultList } from "mitt-daemon/plugins/outputs";
export type { Mode } from "../protocol.js";
export type { FromResult } from "../results/from.js";
export type { KitList, KitView } from "../setup/types.js";
export type { FollowHandlers } from "./follow.js";
export type { FileToHandIn } from "./hand-in.js";
export { Mitt, type Work } from "./mitt.js";
export { Project } from "./project.js";
export type { OutputOptions } from "./save.js";
export { Session, type Saved, type SendOptions, type Sent } from "./session.js";
export type { ToolEnd, ToolStart } from "./turn-events.js";
export type { WaitOptions } from "./wait.js";
