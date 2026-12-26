import { createHash } from "node:crypto";
import type { TrustItem } from "../../plugin.js";
import type { ResolvedServer } from "./config.js";

/**
 * Why a language server waits for the person: it loads the project's own
 * code (tsserver plugins named in tsconfig.json, the build scripts
 * rust-analyzer and gopls run), so starting one in a repo runs that repo's code.
 *
 * The key hashes what would run and for which project. It takes the project
 * root rather than a thread's worktree, so allowing a server once covers
 * every thread of the project; a changed command or arguments ask again.
 */
export function trustKey(server: ResolvedServer, projectRoot: string): string {
  const what = JSON.stringify({ name: server.name, command: server.path, args: server.args, root: projectRoot });
  return `lsp:${createHash("sha256").update(what).digest("hex").slice(0, 16)}`;
}

export function trustItem(server: ResolvedServer, projectRoot: string): TrustItem {
  return {
    key: trustKey(server, projectRoot),
    kind: "lsp",
    title: server.name,
    detail: [server.path, ...server.args].map(shellQuote).join(" "),
    source: server.builtin ? "installed on this computer" : "your config",
  };
}

/** Quotes a word only when a shell would split or expand it, so the command line reads as typed. */
function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
