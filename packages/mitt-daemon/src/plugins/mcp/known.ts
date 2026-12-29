import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { McpToolDef } from "glove-mcp";
import { replacePrivate } from "../../state.js";
import type { McpServerSpec } from "./connect.js";

/** A tool as clients show it: what its server says of it, without the schemas a call needs. */
export type KnownTool = Pick<McpToolDef, "name" | "description" | "annotations">;

/** What a server said the last time the daemon asked it. */
export interface KnownServer {
  /** The tools it listed. Absent until it has connected once. */
  readonly tools?: ReadonlyArray<KnownTool>;
  readonly listedAt?: string;
  /** Why it last failed, until it answers again. */
  readonly problem?: string;
  /** When it turned the daemon away as somebody it doesn't know, until it answers again. */
  readonly signInAt?: string;
}

/** A definition nobody has used for this long is forgotten: changing one gives it another key, and the old key is never asked for again. */
const KEPT_MS = 90 * 24 * 60 * 60_000;
const MAX_PROBLEM_CHARS = 2_000;

/**
 * What each MCP server last said, one file per definition in `<home>/servers/`,
 * so clients can show a server's tools without starting it, after a restart too.
 */
export class KnownServers {
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly dir: string) {}

  /** What is known of a server, with whatever was being written when it was asked. */
  async read(key: string): Promise<KnownServer> {
    await this.writing;
    return this.load(key);
  }

  listed(spec: McpServerSpec, tools: ReadonlyArray<McpToolDef>): Promise<void> {
    return this.write(spec, () => ({
      tools: tools.map(({ name, description, annotations }) => ({ name, description, annotations })),
      listedAt: new Date().toISOString(),
    }));
  }

  /** The tools it listed before stay: a server that is down now still has them. */
  failed(spec: McpServerSpec, problem: string, signIn = false): Promise<void> {
    return this.write(spec, ({ tools, listedAt }) => ({
      ...(tools ? { tools, listedAt } : {}),
      problem: problem.slice(0, MAX_PROBLEM_CHARS),
      ...(signIn ? { signInAt: new Date().toISOString() } : {}),
    }));
  }

  /** Drops what is known of definitions nobody has used for a long time. */
  async prune(now = Date.now()): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [])) {
      const file = join(this.dir, name);
      const written = await stat(file).catch(() => undefined);
      if (written && now - written.mtimeMs > KEPT_MS) await rm(file, { force: true });
    }
  }

  /** Resolves once everything it was told is written. */
  settled(): Promise<void> {
    return this.writing;
  }

  private async load(key: string): Promise<KnownServer> {
    try {
      const { tools, listedAt, problem, signInAt } = JSON.parse(await readFile(this.file(key), "utf8")) as Partial<KnownServer>;
      return { ...(Array.isArray(tools) ? { tools, listedAt } : {}), ...(problem ? { problem } : {}), ...(problem && signInAt ? { signInAt } : {}) };
    } catch {
      // Never written, or not readable: nothing is known, and the next listing writes it again.
      return {};
    }
  }

  /** Writes one after another, so a listing and a failure at once don't undo each other. */
  private write(spec: McpServerSpec, change: (known: KnownServer) => KnownServer): Promise<void> {
    const next = this.writing.then(async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const known = change(await this.load(spec.key));
      await replacePrivate(this.file(spec.key), `${JSON.stringify({ name: spec.name, ...known }, null, 2)}\n`);
    });
    this.writing = next.catch(() => undefined);
    return next;
  }

  /** Named by a hash of the key: keys come from the app, and never become a path. */
  private file(key: string): string {
    return join(this.dir, `${createHash("sha256").update(key).digest("hex").slice(0, 32)}.json`);
  }
}
