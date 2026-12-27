import { pathKey } from "../names.js";
import type { ProjectRepo } from "./project-repo.js";

/*
 * What a thread with code of its own is called: its folder, and its branch.
 */

/** Thread ids name folders, so they must be one safe path component. */
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Most characters of a thread's title kept in its branch name. */
const SLUG_LENGTH = 40;

/** The thread id, checked to be usable as a folder's name. */
export function folderName(threadId: string): string {
  if (!FOLDER_NAME.test(threadId)) {
    throw new Error(`Thread id "${threadId}" can't name a folder: use letters, digits, "-", "_" and ".".`);
  }
  return threadId;
}

/** Names for something of a thread's, best first: `<stem>-<id>` with the id cut to 4 characters, then 8, then whole, for when a shorter one is taken. */
export function namesFor(stem: string, threadId: string): string[] {
  const id = distinctivePart(threadId);
  return [...new Set([4, 8, id.length].map((length) => `${stem}-${id.slice(0, length)}`))];
}

/** A name for a thread's branch that no branch of the project has yet: `mitt/<slug of title>-<id>`. */
export async function freeBranch(repo: ProjectRepo, title: string | undefined, threadId: string): Promise<string> {
  const candidates = namesFor(`mitt/${slugify(title ?? "") || "thread"}`, threadId);
  for (const branch of candidates) {
    if (!(await repo.resolves(`refs/heads/${branch}`))) return branch;
  }
  throw new Error(`Every branch name for this thread is taken already: ${candidates.join(", ")}.`);
}

/** Lowercase letters and digits joined by "-": "Fix the login bug!" becomes "fix-the-login-bug". */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, SLUG_LENGTH)
    .replace(/-+$/, "");
}

/**
 * The part of a thread id that tells threads apart. Foundry's ids start with
 * the same `conversation_` in every thread, so a leading word and "_" go.
 */
function distinctivePart(threadId: string): string {
  return threadId.replace(/^[A-Za-z]+_/, "").toLowerCase().replace(/[^a-z0-9]/g, "") || pathKey(threadId);
}
