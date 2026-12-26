import { pathKey } from "../../git.js";

/** Thread ids name folders, so they must be one safe path component. */
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Most characters of a thread's title kept in its branch name. */
const SLUG_LENGTH = 40;

/** The thread id, checked to be usable as its worktree's folder name. */
export function folderName(threadId: string): string {
  if (!FOLDER_NAME.test(threadId)) {
    throw new Error(`Thread id "${threadId}" can't name a worktree folder: use letters, digits, "-", "_" and ".".`);
  }
  return threadId;
}

/**
 * Names a thread's branch could take, best first: `mitt/<slug of title>-<id>`
 * with the id cut to 4 characters, then 8, then whole, for when a shorter
 * name is already taken.
 */
export function branchCandidates(title: string | undefined, threadId: string): string[] {
  const slug = slugify(title ?? "") || "thread";
  const id = distinctivePart(threadId);
  return [...new Set([4, 8, id.length].map((length) => `mitt/${slug}-${id.slice(0, length)}`))];
}

/** Lowercase letters and digits joined by "-": "Fix the login bug!" becomes "fix-the-login-bug". */
function slugify(text: string): string {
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
