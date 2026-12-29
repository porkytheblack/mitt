import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { MemorySchema } from "glove-memory/core";
import { createSqliteMemoryAdapters, type SqliteMemoryAdapters } from "glove-memory/sqlite";
import { statePath } from "../state/paths.js";

type Memory = SqliteMemoryAdapters["context"];

/** Whose memory it is: an agent, in its workspace. */
export interface Rememberer {
  readonly workspaceId: string;
  readonly agentId: string;
}

/** The short entries an agent keeps of its user, on this computer. */
export async function memoryOf({ workspaceId, agentId }: Rememberer): Promise<Memory> {
  const file = statePath("memory.sqlite");
  await mkdir(dirname(file), { recursive: true });
  return createSqliteMemoryAdapters({ file, namespace: `${workspaceId}/${agentId}`, schema: new MemorySchema() }).context;
}

/** One entry, as its user reads it. */
export interface Remembered {
  readonly id: string;
  readonly section: string;
  readonly title?: string;
  readonly content: string;
  readonly updatedAt: string;
}

/** All it keeps, the latest first. */
export async function remembered(memory: Memory): Promise<Remembered[]> {
  const entries = await memory.list();
  return entries
    .map(({ id, section, title, content, updatedAt }) => ({ id, section, ...(title ? { title } : {}), content, updatedAt }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Takes an entry out, as its user wants it. */
export const forget = (memory: Memory, id: string): Promise<void> =>
  memory.unset(id, { source: `settings:${randomUUID()}`, actor: "user", timestamp: new Date().toISOString() });
