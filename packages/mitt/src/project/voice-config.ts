import { z } from "zod";
import { ModelName } from "./model-roles.js";

/**
 * How the person talks with their own agent. Only in their own config: a
 * service costs its owner money. Its key is where every provider's is, under
 * `providers`.
 */

/** The services that hear and speak, in the order they are taken when none is named. */
export const VOICE_SERVICE_IDS = ["elevenlabs", "openai", "gemini"] as const;
export type VoiceServiceId = (typeof VOICE_SERVICE_IDS)[number];

const Service = z.enum(VOICE_SERVICE_IDS);
/** One of a service's voices, by its id or its name. */
const VoiceName = z.string().trim().min(1).max(100);
/** A model of the service's own, as it calls it. It goes into addresses. */
const SpeechModel = z.string().trim().regex(/^[\w.:-]{1,100}$/, "A speech model is named as its service names it, such as gemini-live-1.");

export const VoiceConfig = z.strictObject({
  /** The service, when several have a key. */
  use: Service.optional(),
  /** What thinks on a call, where the service only hears and speaks: `provider/model`, a quick one. Default: the tier `light`, else a quick one that has a key. */
  model: ModelName.optional(),
  voices: z.partialRecord(Service, VoiceName).optional(),
  /** Another speech model than Mitt's usual one for a service. */
  speech: z.partialRecord(Service, SpeechModel).optional(),
});
export type VoiceConfig = z.infer<typeof VoiceConfig>;

/** What isn't said stays, and `null` puts a setting back to its default. */
export const VoiceChanges = z.strictObject({
  use: Service.nullable().optional(),
  model: ModelName.nullable().optional(),
  voices: z.partialRecord(Service, VoiceName.nullable()).optional(),
  speech: z.partialRecord(Service, SpeechModel.nullable()).optional(),
});
export type VoiceChanges = z.infer<typeof VoiceChanges>;

export function changedVoice(voice: VoiceConfig = {}, { use, model, voices, speech }: VoiceChanges): VoiceConfig {
  const next = {
    use: use === undefined ? voice.use : use,
    model: model === undefined ? voice.model : model,
    voices: changedEach(voice.voices, voices),
    speech: changedEach(voice.speech, speech),
  };
  return VoiceConfig.parse(Object.fromEntries(Object.entries(next).filter(([, value]) => value)));
}

function changedEach(kept: Partial<Record<VoiceServiceId, string>> = {}, changes: Partial<Record<VoiceServiceId, string | null>> = {}): object | undefined {
  const left = Object.entries({ ...kept, ...changes }).filter(([, name]) => name);
  return left.length ? Object.fromEntries(left) : undefined;
}
