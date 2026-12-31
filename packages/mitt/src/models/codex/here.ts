import { homedir } from "node:os";
import { join } from "node:path";
import { findExecutable, findProgram } from "mitt-daemon/client";
import type { MittConfig } from "../../project/config.js";
import { CODEX } from "../providers.js";
import { AppServer, OutdatedCodex } from "./app-server.js";

/**
 * Whether Codex can be used on this computer. Signing in is between the
 * person and Codex, in a terminal: Mitt offers no way to, and never sees what
 * Codex keeps of it.
 */
export type CodexState = "ready" | "signed-out" | "outdated" | "missing";

/** What the person can do about it, for each state that needs something done. */
export const CODEX_HELP: Readonly<Record<Exclude<CodexState, "ready">, string>> = {
  "signed-out": "Codex isn't signed in on this computer. Run `codex login` in a terminal and sign in there.",
  outdated: new OutdatedCodex().message,
  missing: "Codex isn't installed on this computer. Install it from developers.openai.com/codex, then run `codex login` in a terminal and sign in there.",
};

const STATUS_MS = 10_000;
/** How long a sign-in is taken to last once it was seen: every change in Settings asks. */
const SEEN_MS = 60_000;

/** Where its installers put it. */
const PLACES = [join(homedir(), ".local", "bin", "codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"];

/** The program: the one the person's config names, or the first found. */
export const findCodex = ({ providers }: MittConfig): Promise<string | undefined> => {
  const named = providers?.[CODEX]?.executable;
  return named ? findExecutable(named) : findProgram("codex", PLACES);
};

/** The program, or what to do to have it. */
export async function codexProgram(config: MittConfig): Promise<string> {
  const found = await findCodex(config);
  if (!found) throw new Error(CODEX_HELP.missing);
  return found;
}

const seen = new Map<string, number>();

/** Asks Codex itself. All that is read of its answer is whether somebody is signed in. */
export async function codexState(config: MittConfig): Promise<CodexState> {
  const program = await findCodex(config);
  if (!program) return "missing";
  if (Date.now() - (seen.get(program) ?? -Infinity) < SEEN_MS) return "ready";
  const state = await stateOf(program);
  if (state === "ready") seen.set(program, Date.now());
  return state;
}

async function stateOf(program: string): Promise<CodexState> {
  let server: AppServer | undefined;
  try {
    server = await AppServer.open(program, {}, AbortSignal.timeout(STATUS_MS));
    const { account, requiresOpenaiAuth } = await server.call<{ account?: unknown; requiresOpenaiAuth?: boolean }>("account/read");
    // The person's Codex may be set to a provider that wants no sign-in.
    return account || requiresOpenaiAuth === false ? "ready" : "signed-out";
  } catch (error) {
    return error instanceof OutdatedCodex ? "outdated" : "signed-out";
  } finally {
    await server?.close();
  }
}
