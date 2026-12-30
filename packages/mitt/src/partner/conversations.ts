import type { Message } from "glove-core";
import type { StandingThread } from "mitt-daemon";
import { titleOf } from "mitt-daemon/client";
import { ATTACHMENT_TAG, FROM_AGENT_TAG, NOTE_TAG } from "../protocol.js";
import { FileStore } from "../state/file-store.js";

/*
 * The person's conversations with their own agent. Nobody names them: each
 * goes by what the person said first in it. One that the agent of another
 * profile began goes by whom it is from, until the person says something.
 */

const NOT_THEIRS = new RegExp(`^<(?:events|${NOTE_TAG})\\b`);
const FILE = new RegExp(`<${ATTACHMENT_TAG}\\b[^>]*?\\bname="([^"]*)"[^>]*?(?:/>|>[\\s\\S]*?</${ATTACHMENT_TAG}>)`, "g");

/** Whether a message is the person's own. */
export const isTheirs = ({ sender, text, tool_results, is_compaction, is_skill_injection }: Message): boolean =>
  sender === "user" && !tool_results?.length && !is_compaction && !is_skill_injection && !NOT_THEIRS.test(text);

/** What the person wrote in one, without the files that came with it. */
export const wordsOf = ({ text }: Pick<Message, "text">): string => text.replace(FILE, " ").trim();

/** What a conversation goes by: the first words of the person's in it, or the files they came with. */
export function openingOf(messages: ReadonlyArray<Message>): string | undefined {
  const first = messages.find(isTheirs);
  if (!first) return undefined;
  const files = [...first.text.matchAll(FILE)].map(([, name]) => name);
  return titleOf(wordsOf(first)) ?? titleOf(files.join(", "));
}

/** As news it is escaped once more than it was written. */
const FROM_AGENT = new RegExp(`&lt;${FROM_AGENT_TAG} profile=&quot;.*?&quot; in=&quot;(.*?)&quot; name=&quot;(.*?)&quot; `);
const plain = (text: string): string => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

/** Whom a conversation is from that nobody but another profile's agent has written in. */
export function begunBy(messages: ReadonlyArray<Message>): string | undefined {
  for (const { text } of messages) {
    const [, where, name] = (text.startsWith("<events") && FROM_AGENT.exec(text)) || [];
    if (where && name) return titleOf(`From ${plain(plain(name))} in ${plain(plain(where))}`);
  }
  return undefined;
}

/** The first words stay what they are, so each transcript is read for them once. */
const openings = new Map<string, string>();

async function openingIn(threadId: string): Promise<string | undefined> {
  const known = openings.get(threadId);
  if (known) return known;
  const messages = await (await FileStore.open(threadId)).getMessages();
  const opening = openingOf(messages);
  if (opening) openings.set(threadId, opening);
  return opening ?? begunBy(messages);
}

/** The conversations as clients list them. One that nobody has written in has no title. */
export const conversationsOf = (threads: ReadonlyArray<StandingThread>): Promise<StandingThread[]> =>
  Promise.all(
    threads.map(async (thread) => {
      const title = thread.title ?? (await openingIn(thread.id));
      return title ? { ...thread, title } : thread;
    }),
  );
