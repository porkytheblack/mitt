import type { S2SAdapter } from "glove-voice-s2s";
import { voiceDemo } from "../../models/demo.js";
import { chooseModel, mittModel } from "../../models/index.js";
import { providers } from "../../models/providers.js";
import type { MittConfig } from "../../project/config.js";
import { frontOf } from "../front.js";
import { VOICE_SERVICES, isStandIn, voiceService, whyNoCall, type VoiceService } from "../service.js";
import { Cascade, type CascadeParts } from "./cascade.js";
import { DemoEars, DemoMouth } from "./demo.js";
import { scribe, speech } from "./elevenlabs.js";
import { geminiLive } from "./gemini-live.js";
import { gptLive } from "./gpt-live.js";
import { LiveSession } from "./live.js";
import { inWords } from "./trouble.js";

export interface Speech {
  readonly session: S2SAdapter;
  /** What is at work, for the person: `gpt-live-1.2`. */
  readonly model: string;
}

/** Hears of what the model on a call took: which one, and how much. */
export type Spent = (model: string, result: Parameters<NonNullable<CascadeParts["spent"]>>[0]) => void;

/** The person's service as one session that hears, thinks and speaks. Nothing is open yet. */
export function speechFor(config: MittConfig, { settled, spent }: Pick<CascadeParts, "settled"> & { readonly spent: Spent }): Speech {
  const problem = whyNoCall(config);
  if (problem) throw new Error(problem);
  if (isStandIn(config)) return { model: "demo", session: new Cascade({ ears: () => new DemoEars(), mouth: async () => new DemoMouth(), model: mittModel(config, voiceDemo()), settled }) };
  const service = voiceService(config)!;
  if (VOICE_SERVICES[service.id].thinks === "itself") return { model: service.speech, session: new LiveSession(liveServiceOf(service)) };
  const { model, thinking } = frontOf(config);
  return {
    model: model!,
    session: new Cascade({
      ears: scribe(service),
      mouth: () => speech(service),
      model: mittModel(config, voiceDemo(), { model, thinking, quick: thinking === undefined }),
      troubled: (error) => modelTrouble(config, model!, error),
      settled,
      spent: (result) => spent(model!, result),
    }),
  };
}

function modelTrouble(config: MittConfig, chosen: string, error: Error): Error {
  const { provider, model } = chooseModel(config, chosen);
  const { status } = error as { readonly status?: unknown };
  return inWords({ name: providers[provider]?.name ?? provider, apiKey: config.providers?.[provider]?.apiKey, what: model }, error, typeof status === "number" ? { status } : {});
}

const liveServiceOf = (service: VoiceService) => (service.id === "openai" ? gptLive(service) : geminiLive(service));
