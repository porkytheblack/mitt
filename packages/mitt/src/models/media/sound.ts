import type { AbilityModel } from "../abilities.js";
import { madeOf, notUnderstood, send, sendForJson, type Asking, type Made } from "./ask.js";

export interface SpeechRequest {
  readonly text: string;
  /** One of the model's voices, instead of the one the person chose. */
  readonly voice?: string | undefined;
  /** How it is said, where the model takes a word on that. */
  readonly how?: string | undefined;
}

const TIMEOUT_MS = 10 * 60_000;
/** The voices taken when nobody chose one: the first each provider lists. */
const USUAL_VOICE: Readonly<Record<string, string>> = { openai: "alloy", elevenlabs: "21m00Tcm4TlvDq8ikWAM" };

/** The most characters one request takes. */
export const MOST_SPOKEN = 4_000;

/** Has the person's model for speech read a text aloud, as an MP3. */
export async function speak(model: AbilityModel, { text, voice = model.voice ?? USUAL_VOICE[model.provider], how }: SpeechRequest, asking: Asking = {}): Promise<Made> {
  if (model.provider === "elevenlabs") {
    const url = `${model.baseURL}/v1/text-to-speech/${encodeURIComponent(await voiceId(model, voice!, asking))}?output_format=mp3_44100_128`;
    return { ...(await madeOf(await send(model, { url, json: { text, model_id: model.model }, timeoutMs: TIMEOUT_MS }, asking))), type: "audio/mpeg" };
  }
  const json = { model: model.model, input: text, ...(voice ? { voice } : {}), ...(how ? { instructions: how } : {}), response_format: "mp3" };
  return { ...(await madeOf(await send(model, { url: `${model.baseURL}/audio/speech`, json, timeoutMs: TIMEOUT_MS }, asking))), type: "audio/mpeg" };
}

/** ElevenLabs takes a voice by its id, and people know it by its name: `Rachel`, listed as `Rachel - calm and clear`, say. */
export async function voiceId(model: AbilityModel, voice = USUAL_VOICE.elevenlabs!, asking: Asking = {}): Promise<string> {
  if (/^[A-Za-z0-9]{20}$/.test(voice)) return voice;
  const { voices = [] } = await sendForJson<{ voices?: ReadonlyArray<{ readonly voice_id: string; readonly name: string }> }>(model, { url: `${model.baseURL}/v2/voices?page_size=100` }, asking);
  const wanted = voice.toLowerCase();
  const found = voices.find(({ name }) => name.toLowerCase() === wanted) ?? voices.find(({ name }) => name.toLowerCase().split(/\s+-\s+/)[0] === wanted);
  if (!found) throw new Error(`ElevenLabs has no voice called ${JSON.stringify(voice)} for this key. It has: ${voices.slice(0, 20).map(({ name }) => name).join(", ") || "none"}.`);
  return found.voice_id;
}

export interface Recording {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly type: string;
}

/** What a provider takes at most in one go. */
export const MOST_HEARD_BYTES = 25 * 1024 * 1024;

export interface Heard {
  readonly text: string;
  readonly cost?: number;
}

/** Has the person's model for listening write down what is said in a recording. `language` is two letters, when it is known. */
export async function transcribe(model: AbilityModel, { name, bytes, type }: Recording, language: string | undefined, asking: Asking = {}): Promise<Heard> {
  if (model.provider === "gemini") return heardByChat(model, { name, bytes, type }, language, asking);
  const form = new FormData();
  form.set("file", new Blob([Uint8Array.from(bytes)], { type }), name);
  const isElevenLabs = model.provider === "elevenlabs";
  form.set(isElevenLabs ? "model_id" : "model", model.model);
  if (language) form.set(isElevenLabs ? "language_code" : "language", language);
  const url = isElevenLabs ? `${model.baseURL}/v1/speech-to-text` : `${model.baseURL}/audio/transcriptions`;
  const { text, usage } = await sendForJson<{ text?: unknown; usage?: { cost?: number } }>(model, { url, form, timeoutMs: TIMEOUT_MS }, asking);
  if (typeof text !== "string") throw notUnderstood(model);
  return { text, ...(typeof usage?.cost === "number" ? { cost: usage.cost } : {}) };
}

/** Gemini has no way of its own for this where Mitt asks it, but its models hear. */
async function heardByChat(model: AbilityModel, { name, bytes, type }: Recording, language: string | undefined, asking: Asking): Promise<Heard> {
  const format = /wav/.test(type) || /\.wav$/i.test(name) ? "wav" : /mpeg|mp3/.test(type) || /\.mp3$/i.test(name) ? "mp3" : (name.split(".").at(-1) ?? "mp3").toLowerCase();
  const { choices } = await sendForJson<{ choices?: ReadonlyArray<{ message?: { content?: unknown } }> }>(model, {
    url: `${model.baseURL}/chat/completions`,
    json: {
      model: model.model,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: `Write down word for word what is said in this recording${language ? `, which is in the language "${language}"` : ""}. Begin a new line for each speaker. Answer with that alone, and with "(nothing is said)" when nothing is.` },
          { type: "input_audio", input_audio: { data: Buffer.from(bytes).toString("base64"), format } },
        ],
      }],
    },
    timeoutMs: TIMEOUT_MS,
  }, asking);
  const text = choices?.[0]?.message?.content;
  if (typeof text !== "string") throw notUnderstood(model);
  return { text };
}
