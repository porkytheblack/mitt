import { createS2SAdapter } from "glove-voice-s2s";
import type { VoiceService } from "../service.js";
import type { LiveService } from "./live.js";
import { openLine, type LineStory } from "./sockets.js";
import { LINE_RATE } from "./sound.js";
import { inWords } from "./trouble.js";

/** What it hands thinking and tools to. The model that speaks has neither. */
const HELPER = "gpt-6-luna";

/** What the model that speaks goes by, beside what the call is about: it is told to leave the rest to its helper. */
const SPEAKER = [
  "Speak naturally and briefly.",
  "You have a helper with tools, and only it can look things up, pass something on or hang up. Leave whatever needs that to it, at once, and don't make up what it finds.",
  "While it is at it, say in a few words that you are seeing to it. When something reaches you that the user should know, tell them at the next pause, in a sentence or two.",
].join(" ");

/**
 * OpenAI's GPT-Live: one model hears and speaks at once, another one behind
 * it thinks and has the tools. It says neither when it begins and ends to
 * speak nor when the person does, and it goes on when it is spoken over
 * unless it is told.
 */
export function gptLive(service: VoiceService): LiveService {
  return {
    open(instructions) {
      const story: LineStory = {};
      const session = createS2SAdapter({
        provider: "openai-live",
        apiKey: service.apiKey,
        model: service.speech,
        backendModel: HELPER,
        sampleRate: LINE_RATE,
        voice: service.voice ?? "marin",
        instructions: `${SPEAKER}\n\n${instructions}`,
        url: `${service.baseURL.replace(/^http/, "ws")}/live/sessions`,
        closeTimeoutMs: 5_000,
        socketFactory: (url, headers) => openLine(url, headers, story),
      });
      return { session, why: (error) => inWords(service, error, story) };
    },
    yields: false,
    hushesForNotes: false,
    // As commentary it says something about it by itself; as an instruction it would only do so when it speaks next, and might break off for it.
    tell: (session, text, { respond, byPerson }) => session.injectText(byPerson ? `The user typed: ${text}` : text, { respond }),
  };
}
