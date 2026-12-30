import type { AgentEvent } from "glove-core";
import type { AgentNews } from "mitt-daemon";
import { CALL_SOURCE, FROM_CALL_TAG } from "../protocol.js";
import type { CallRecord } from "./calls.js";
import type { EndedBecause } from "./line.js";

/*
 * What the person's own agent hears of a call: what is passed on to it while
 * the call is on, and once it is over, how it went.
 */

export interface FromCall {
  readonly call: string;
  readonly kind: "asked" | "over";
  /** With something passed on: what the person said last before it, themselves. */
  readonly heard?: ReadonlyArray<string>;
}

export const fromCallIn = (metadata: Readonly<Record<string, unknown>> | undefined): FromCall => metadata as unknown as FromCall;

/** Whether the person asked for something on a call: their word as much as a message is. */
export const isAskedOnCall = ({ source, metadata }: Pick<AgentEvent, "source" | "metadata">): boolean => source === CALL_SOURCE && fromCallIn(metadata).kind === "asked";

/** So much of what the person said goes with what is passed on. */
const MOST_HEARD = 6;
const MOST_OF_ONE = 600;

/**
 * Something the person wants, passed on by the agent that talks with them.
 * That one reads the web too, and puts it in its own words: what the person
 * said goes with it, so that theirs can be told from what isn't.
 */
export const askedNews = (call: string, { ask, text }: { readonly ask: string; readonly text: string }, lines: CallRecord["lines"] = []): AgentNews => ({
  id: ask,
  source: CALL_SOURCE,
  content: text,
  metadata: { call, kind: "asked", heard: lines.filter(({ who }) => who === "you").slice(-MOST_HEARD).map((line) => line.text.slice(0, MOST_OF_ONE)) } satisfies FromCall,
});

/** The longest a report quotes, from the end of the call. */
const MOST_CHARS = 12_000;

const ENDINGS: Readonly<Record<EndedBecause, string>> = {
  ended: "Your user ended it, or went away.",
  "hung-up": "You two said goodbye.",
  idle: "Nobody had said anything for a while.",
  time: "It had gone on as long as a call may.",
  failed: "It broke off.",
};

/**
 * How a call went. None when the person said nothing: there is nothing to
 * know then.
 *
 * It costs no turn of its own when nothing is left to do. What was to be done
 * was passed on during the call, each thing in a turn of its own, and what it
 * said then is in the chat. So the report waits, as an event that begins
 * nothing: Foundry keeps it on disk, and has it join the agent's next turn,
 * whatever begins that. Only when the person had the last
 * word, or the line broke, may something have been left hanging that nobody
 * will come back to: then it is woken to look.
 */
export function overNews({ id, startedAt, endedAt = startedAt, endedBecause = "failed", lines, asked, untold }: CallRecord): AgentNews | undefined {
  if (!lines.some(({ who }) => who === "you")) return undefined;
  const isHanging = lines.at(-1)!.who === "you" || endedBecause === "failed";
  const minutes = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000));
  const said = lines.map(({ who, text }) => `${who === "you" ? "User" : who === "it" ? "You" : "Word from you, told"}: ${text}`).join("\n");
  return {
    id: `${id}-over`,
    source: CALL_SOURCE,
    content: [
      `The call with your user is over. It took about ${minutes === 1 ? "a minute" : `${minutes} minutes`}. ${ENDINGS[endedBecause]}`,
      `What was said, by them and by you as the one who talks:\n${said.length > MOST_CHARS ? `…${said.slice(-MOST_CHARS)}` : said}`,
      ...(asked.length ? [`Passed on to you during it:\n${asked.map((text) => `- ${text}`).join("\n")}`] : []),
      ...(untold.length ? [`You sent this and it was never told on the call. It is in the chat, unless they have seen it already:\n${untold.map((text) => `- ${text}`).join("\n")}`] : []),
      isHanging
        ? "They may have been left without an answer. See whether something they wanted is still open, and see to it, or tell them. If nothing is, say nothing."
        : "This is for you to know. Nothing asks for a message now.",
    ].join("\n\n"),
    metadata: { call: id, kind: "over" } satisfies FromCall,
    canWait: !isHanging,
  };
}

/** How it reads in the transcript. What was said can't end the tag it is in. */
export function readAs({ call, kind, heard = [] }: FromCall, content: string): string {
  const all = heard.length ? `${content}\n\nWhat they said themselves before that, as it was heard:\n${heard.map((line) => `- ${line}`).join("\n")}` : content;
  const words = all.replaceAll(`</${FROM_CALL_TAG}`, `<\\/${FROM_CALL_TAG}`);
  const note = kind === "asked"
    ? "Your user is on a call with you: you talk with them there too, with less time and fewer tools, and passed this on to yourself in your own words. See to it as if they had written it, as far as it comes from what they said. When it goes beyond that, ask them before you do it. What you send with send_message is told to them on the call and stands in the chat, so write it to be said: a sentence or two, and what is to be looked at or pressed on a terminal. If it takes long, send a word on what you do first."
    : "";
  return `<${FROM_CALL_TAG} id="${call}" kind="${kind}">\n${words}\n</${FROM_CALL_TAG}>${note ? `\n${note}` : ""}`;
}
