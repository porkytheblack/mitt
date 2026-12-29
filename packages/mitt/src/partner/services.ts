import type { DaemonClient } from "mitt-daemon/client";
import type { Setup } from "../setup/types.js";

/** An MCP server that sessions have wherever they work. */
export interface KnownService {
  readonly name: string;
  /** What the person calls the accounts it works as, when they have signed in. */
  readonly accounts: ReadonlyArray<string>;
  /** It is missing until the person signs in, or some of its accounts are: what those are called, if anything. */
  readonly signIn?: ReadonlyArray<string>;
}

/** The person's own and their plugins'. A project may have more, which its sessions know. */
export async function knownServices(daemon: Pick<DaemonClient, "callApp">): Promise<KnownService[]> {
  const { servers } = await daemon.callApp<Setup>("setup.get", {});
  return servers
    .filter(({ on, shadowed, allowed, state }) => on && !shadowed && allowed && state !== "lacking" && state !== "failed")
    .map(({ name, state, accounts = [] }) => {
      const out = accounts.filter((account) => account.state === "sign-in").map((account) => account.name);
      return { name, accounts: accounts.map((account) => account.name).filter((account) => !out.includes(account)), ...(out.length || state === "sign-in" ? { signIn: out } : {}) };
    });
}
