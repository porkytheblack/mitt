import { execFile } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { findExecutable, findProgram } from "mitt-daemon/client";
import { personEnv } from "../../project/computer.js";
import type { MittConfig } from "../../project/config.js";
import { CLAUDE_CODE } from "../providers.js";

/**
 * Whether Claude Code can be used on this computer. Signing in is between the
 * person and Claude Code, in a terminal: Mitt offers no way to, and never sees
 * what Claude Code keeps of it.
 */
export type ClaudeCodeState = "ready" | "signed-out" | "missing";

/** What the person can do about it, for each state that needs something done. */
export const CLAUDE_CODE_HELP: Readonly<Record<Exclude<ClaudeCodeState, "ready">, string>> = {
  "signed-out": "Claude Code isn't signed in on this computer. Run `claude` in a terminal and sign in there with /login.",
  missing: "Claude Code isn't installed on this computer. Install it from claude.com/claude-code, then run `claude` in a terminal and sign in there.",
};

const STATUS_MS = 10_000;
/** How long a sign-in is taken to last once it was seen: every change in Settings asks. */
const SEEN_MS = 60_000;

/** Where its installers put it. */
const PLACES = [join(homedir(), ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];

/** The program: the one the person's config names, or the first found. */
export const findClaudeCode = ({ providers }: MittConfig): Promise<string | undefined> => {
  const named = providers?.[CLAUDE_CODE]?.executable;
  return named ? findExecutable(named) : findProgram("claude", PLACES);
};

/**
 * What Claude Code is started with: the person's environment without any key
 * or setting for Anthropic's models, which would take the place of their
 * sign-in unseen. Where they keep Claude Code's own files still holds.
 */
export function claudeCodeEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(personEnv()).filter(([name]) => name === "CLAUDE_CONFIG_DIR" || !/^(ANTHROPIC|CLAUDE)/.test(name)));
}

const seen = new Map<string, number>();

/** Asks Claude Code itself. All that is read of its answer is whether somebody is signed in. */
export async function claudeCodeState(config: MittConfig): Promise<ClaudeCodeState> {
  const program = await findClaudeCode(config);
  if (!program) return "missing";
  if (Date.now() - (seen.get(program) ?? -Infinity) < SEEN_MS) return "ready";
  const signedIn = await isSignedIn(program);
  if (signedIn) seen.set(program, Date.now());
  return signedIn ? "ready" : "signed-out";
}

async function isSignedIn(program: string): Promise<boolean> {
  try {
    const { stdout } = await promisify(execFile)(program, ["auth", "status", "--json"], { env: claudeCodeEnv(), cwd: tmpdir(), timeout: STATUS_MS });
    return (JSON.parse(stdout) as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    // It ends with an error when nobody is.
    return false;
  }
}
