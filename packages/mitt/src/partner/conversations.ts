import type { Message } from "glove-core";
import type { StandingThread } from "mitt-daemon";
import { titleOf } from "mitt-daemon/client";
import { ATTACHMENT_TAG, NOTE_TAG } from "../protocol.js";
import { FileStore } from "../state/file-store.js";

/*
 * The person's conversations with their own agent. Nobody names them: each
 * goes by what the person said first in it.
 */

const NOT_THEIRS = new RegExp(`^<(?:events|${NOTE_TAG})\\b`);
const FILE = new RegExp(`<${ATTACHMENT_TAG}\\b[^>]*?\\bname="([^"]*)"[^>]*?(?:/>|>[\\s\\S]*?</${ATTACHMENT_TAG}>)`, "g");

const isTheirs = ({ sender, text, tool_results, is_compaction, is_skill_injection }: Message): boolean =>
  sender === "user" && !tool_results?.length && !is_compaction && !is_skill_injection && !NOT_THEIRS.test(text);

/** What a conversation goes by: the first words of the person's in it, or the files they came with. */
export function openingOf(messages: ReadonlyArray<Message>): string | undefined {
  const first = messages.find(isTheirs);
  if (!first) return undefined;
  const files = [...first.text.matchAll(FILE)].map(([, name]) => name);
  return titleOf(first.text.replace(FILE, " ")) ?? titleOf(files.join(", "));
}

/** The first words stay what they are, so each transcript is read for them once. */
const openings = new Map<string, string>();

async function openingIn(threadId: string): Promise<string | undefined> {
  const known = openings.get(threadId);
  if (known) return known;
  const opening = openingOf(await (await FileStore.open(threadId)).getMessages());
  if (opening) openings.set(threadId, opening);
  return opening;
}

/** The conversations as clients list them. One that nobody has written in has no title. */
export const conversationsOf = (threads: ReadonlyArray<StandingThread>): Promise<StandingThread[]> =>
  Promise.all(
    threads.map(async (thread) => {
      const title = thread.title ?? (await openingIn(thread.id));
      return title ? { ...thread, title } : thread;
    }),
  );
