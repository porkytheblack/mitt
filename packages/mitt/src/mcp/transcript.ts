import type { FoundryConversationTranscript } from "glove-foundry";
import type { Session } from "../client/session.js";
import { asTyped } from "../protocol.js";
import { quoted, shown } from "../quoted.js";

/*
 * What was said and done in a session, as a driver reads it: the end of it
 * first, then page by page back to its beginning. A page is whole messages;
 * one that is longer than a page is cut into several.
 */

type Message = FoundryConversationTranscript["messages"][number];

/** The most characters of a page, and the most messages looked at for one. */
const PAGE = 20_000;
const MOST_MESSAGES = 50;
/** The most of what a tool was given and gave: a file is read again where it is, not here. */
const MOST_INPUT = 1_000;
const MOST_RESULT = 1_500;

export interface Page {
  readonly text: string;
  /** The first and the last message it has something of, counted from 1, and how many there are. */
  readonly first: number;
  readonly last: number;
  readonly total: number;
  /** Where the page before this one ends, as `before` takes it; none at the beginning. */
  readonly before?: string;
}

/** The place a page ends: before a message, or that many characters into it. */
interface Place {
  readonly message: number;
  readonly characters: number;
}

function placeOf(before: string): Place {
  const [, message, characters = "0"] = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(before) ?? [];
  if (message === undefined) throw new Error("before takes what mitt_read last said to go on with, such as 31.");
  return { message: Number(message), characters: Number(characters) };
}

/** The last page, or the one that ends `before` a place. */
export async function pageOf(session: Session, before?: string): Promise<Page> {
  const end = before === undefined ? undefined : placeOf(before);
  const reach = end && end.message + (end.characters ? 1 : 0);
  if (reach === 0) throw new Error("Nothing is before that: the session begins there.");
  const { messages, page } = await session.messages(reach === undefined ? { limit: MOST_MESSAGES } : { offset: Math.max(0, reach - MOST_MESSAGES), limit: Math.min(MOST_MESSAGES, reach) });
  if (messages.length === 0) throw new Error(page.total ? `Nothing is there: the session has ${page.total} messages.` : "Nothing was said in this session yet.");
  const texts = messages.map((message, index) => (end?.characters && page.offset + index === end.message ? textOf(message).slice(0, end.characters) : textOf(message)));

  const told = (parts: ReadonlyArray<string>, first: number, rest: string): Page => ({
    text: parts.join("\n\n"),
    first: page.offset + first + 1,
    last: page.offset + texts.length,
    total: page.total,
    ...(rest === "0" ? {} : { before: rest }),
  });
  let room = PAGE;
  let first = texts.length;
  while (first > 0 && texts[first - 1]!.length <= room) room -= texts[--first]!.length;
  const whole = texts.slice(first).filter(Boolean);
  if (whole.length || first === 0) return told(whole, first, `${page.offset + first}`);
  const long = texts[first - 1]!;
  return told([long.slice(-PAGE)], first - 1, `${page.offset + first - 1}.${long.length - PAGE}`);
}

/** Who a message is from. The person's own words and a driver's reach the agent alike. */
function speaker(message: Message): string {
  if (message.is_compaction) return "What came before, summed up for the agent";
  if (message.sender === "agent") return "The agent";
  if (message.framework_context === "host") return "Mitt, to the agent";
  if (message.is_skill_injection) return "A command or a skill, for the agent";
  return message.framework_context ? "Brought to the agent" : "The user or a driver";
}

/** A message in words; empty when it says nothing to a reader. */
function textOf(message: Message): string {
  const { text, content = [], tool_calls: calls = [], tool_results: results = [] } = message;
  if (message.transient || message.framework_context === "runtime" || message.is_compaction_request) return "";
  // A message that brings results has no words of its own.
  const said = results.length ? "" : asTyped(text).trim();
  const media = content.filter(({ type }) => type !== "text").map(({ type }) => `(${type})`);
  return [
    ...(said || media.length ? [`${speaker(message)}:`, ...(said ? [said] : []), ...media] : []),
    ...calls.map(({ tool_name: tool, input_args: input }) => `The agent uses ${quoted(tool)} with ${shown(input, MOST_INPUT)}`),
    ...results.map(({ tool_name: tool, result: { status, data, message: said } }) => `${quoted(tool)} ends with ${status}: ${shown(status === "success" ? data : (said ?? data), MOST_RESULT)}`),
  ].join("\n");
}
