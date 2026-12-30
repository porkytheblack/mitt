import type { Ending } from "./line";
import type { FromCall, VoiceState } from "./messages";

// What the page knows of a call: it is worked out from what came over the
// line, one message after the other, and nothing else.

export interface Caption {
  readonly key: string;
  /** The person, the voice, or the agent behind it. */
  readonly who: "you" | "it" | "mitt";
  readonly text: string;
  /** Still being said. */
  readonly open?: true;
  /** It was interrupted there. */
  readonly cut?: true;
}

export interface Talk {
  /** `calling` until the line is there; `away` while it is broken. */
  readonly stage: "calling" | "on" | "away" | "over";
  readonly how?: Ending;
  readonly state: VoiceState;
  /** The latest things said, oldest first. All of it is in the conversation afterwards. */
  readonly captions: ReadonlyArray<Caption>;
  /** Its own tools that are at work, as often as they are. */
  readonly tools: ReadonlyArray<string>;
  /** Something was passed on to the personal agent, and no word has come back yet. */
  readonly asked: boolean;
  /** What went wrong last, though the call goes on. */
  readonly trouble?: string | undefined;
}

export const NEW_TALK: Talk = { stage: "calling", state: "listening", captions: [], tools: [], asked: false };

/** More than fits on the page: what goes up leaves by itself. */
const KEPT = 6;
/** What the person says, while it is being said. */
const LIVE = "live";
/** What the voice says in one turn. */
const turnKey = (turnId: number): string => `turn:${turnId}`;

/** With this caption changed, or added at the end. */
function captioned(captions: ReadonlyArray<Caption>, caption: Caption): ReadonlyArray<Caption> {
  const index = captions.findIndex(({ key }) => key === caption.key);
  return index < 0 ? [...captions, caption].slice(-KEPT) : captions.map((was, at) => (at === index ? caption : was));
}

const settled = ({ key, who, text, cut }: Caption): Caption => ({ key, who, text, ...(cut ? { cut } : {}) });
const without = (tools: ReadonlyArray<string>, name: string): ReadonlyArray<string> => tools.filter((_, index) => index !== tools.indexOf(name));

export function hear(talk: Talk, message: FromCall, id: () => string): Talk {
  const { captions } = talk;
  switch (message.t) {
    case "ready":
      // The line may be a new one. What was going on when the last one broke is told again by what comes next.
      return { ...talk, stage: "on", tools: [], captions: captions.filter(({ key }) => key !== LIVE).map(settled) };
    case "state":
      return { ...talk, state: message.state };
    case "hearing":
      return message.text.trim() ? { ...talk, captions: captioned(captions, { key: LIVE, who: "you", text: message.text, open: true }) } : talk;
    case "utterance": {
      const said: Caption = { key: id(), who: "you", text: message.text };
      const live = captions.findIndex(({ key }) => key === LIVE);
      return { ...talk, trouble: undefined, captions: live < 0 ? captioned(captions, said) : captions.map((was, at) => (at === live ? said : was)) };
    }
    case "speech": {
      const key = turnKey(message.turnId);
      const was = captions.find((caption) => caption.key === key);
      return { ...talk, captions: captioned(captions, { key, who: "it", text: (was?.text ?? "") + message.text, open: true }) };
    }
    case "speech_end":
      return { ...talk, captions: captions.map((caption) => (caption.key === turnKey(message.turnId) ? settled(caption) : caption)) };
    case "clear": {
      // Its words come before its voice, so they may all be here though it was stopped halfway.
      const last = captions.findLast(({ key }) => key !== LIVE);
      return { ...talk, captions: captions.map((caption) => (caption === last && caption.who === "it" ? { ...settled(caption), cut: true } : caption)) };
    }
    case "tool":
      if (message.name === "ask_mitt" || message.name === "hang_up") return talk;
      return { ...talk, tools: message.phase === "start" ? [...talk.tools, message.name] : without(talk.tools, message.name) };
    case "mitt": {
      if (message.phase === "asked") return { ...talk, asked: true };
      const word: Caption = { key: id(), who: "mitt", text: message.text };
      // It is told once the voice is saying it, and stands before what the voice makes of it.
      const saying = captions.findLastIndex(({ who, open }) => who === "it" && open);
      return { ...talk, asked: false, captions: saying < 0 ? captioned(captions, word) : captions.toSpliced(saying, 0, word).slice(-KEPT) };
    }
    case "error":
      return { ...talk, trouble: message.message };
  }
}

export const lineChanged = (talk: Talk, connected: boolean): Talk => (connected || talk.stage !== "on" ? talk : { ...talk, stage: "away" });

export const ended = (talk: Talk, how: Ending): Talk => ({ ...talk, stage: "over", how, tools: [], asked: false, captions: talk.captions.map(settled) });
