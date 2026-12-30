import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ClaudeAgentSession, ClaudeAgentSessionStore } from "glove-claude-agent";
import { z } from "zod";
import { claudeSessionFile } from "./file-store.js";

const Session = z.object({ id: z.string(), messages: z.number(), fingerprint: z.string() });

/**
 * Which of Claude Code's sessions a conversation goes on in, beside its
 * transcript. It only saves Claude reading the conversation again: a file
 * that is gone or can't be read is as good as none.
 */
export function claudeSession(conversationId: string, file = claudeSessionFile(conversationId)): ClaudeAgentSessionStore {
  return {
    async get(): Promise<ClaudeAgentSession | undefined> {
      try {
        return Session.parse(JSON.parse(await readFile(file, "utf8")));
      } catch {
        return undefined;
      }
    },
    async set(session) {
      if (!session) return rm(file, { force: true });
      await mkdir(dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(session));
      await rename(temporary, file);
    },
  };
}
