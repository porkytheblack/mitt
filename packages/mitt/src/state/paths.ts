import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { daemonPaths } from "mitt-daemon/client";
import { uploadsFolder } from "mitt-daemon/plugins/uploads";
import { FIRST_PROFILE, dataDir, profileNow } from "./profile.js";

/** The Mitt package itself: where `agents/` and `foundry.application.ts` live. */
export const packageDir = fileURLToPath(new URL("../../", import.meta.url));

/** Where Mitt keeps everything it remembers, outside the projects it works on: this profile's (see profile.ts), unless another is named. */
export const mittHome = (profile?: string): string => dataDir(profile);

/** The daemon's home: its token, where it listens, its data and its plugins' files. */
export const daemonHome = (profile?: string): string => join(mittHome(profile), "daemon");

/**
 * Foundry's data and the transcripts: the daemon's data directory. The daemon
 * and every run process it starts find it the same way, from MITT_HOME and
 * MITT_PROFILE.
 */
export function statePath(...parts: string[]): string {
  return join(daemonPaths(daemonHome()).data, ...parts);
}

/**
 * A session's scratch folder, for what its work needs but the project
 * shouldn't keep: downloads, screenshots, dumps. It is in the temporary
 * folder of the computer the work is done on, which the system clears and
 * Mitt's rules treat as scratch, so writing there asks nothing.
 */
export function scratchDir(conversationId: string, tmp = tmpdir()): string {
  const profile = profileNow();
  // Your own agent's conversations go by the same ids in every profile.
  const whose = profile === FIRST_PROFILE ? conversationId : `${profile}/${conversationId}`;
  return join(tmp, "mitt", createHash("sha256").update(whose).digest("hex").slice(0, 16));
}

/** Where the daemon keeps the files the person handed a session. A run reads there itself; the folder is missing until there is one. */
export function uploadsDir(conversationId: string): string {
  return uploadsFolder(daemonPaths(daemonHome()).plugins, conversationId);
}
