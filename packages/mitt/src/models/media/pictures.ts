import type { AbilityModel } from "../abilities.js";
import { RATIO, dataUrl, fetchMade, notUnderstood, sendForJson, type Asking, type Made, type Picture, type Shape } from "./ask.js";
import { askFal } from "./fal.js";

export interface PictureRequest {
  readonly prompt: string;
  readonly shape?: Shape | undefined;
  /** Pictures to go by: what is to be changed, or whose look it takes. */
  readonly from?: ReadonlyArray<Picture> | undefined;
}

/** A good one takes a few minutes. */
const TIMEOUT_MS = 6 * 60_000;

interface Drawn {
  readonly data?: ReadonlyArray<{ readonly b64_json?: string; readonly url?: string; readonly media_type?: string }>;
  readonly usage?: { readonly cost?: number };
}

const SIZES: Readonly<Record<Shape, string>> = { square: "1024x1024", wide: "1536x1024", tall: "1024x1536" };

/** Has the person's model for pictures make one. */
export async function makePicture(model: AbilityModel, { prompt, shape, from = [] }: PictureRequest, asking: Asking = {}): Promise<Made> {
  switch (model.provider) {
    case "fal":
      return askFal(model, { prompt, shape, pictures: from }, asking, ({ images, image }) => images?.[0] ?? image);
    case "openrouter":
      return drawn(model, await sendForJson<Drawn>(model, {
        url: `${model.baseURL}/images`,
        json: {
          model: model.model,
          prompt,
          ...(shape ? { aspect_ratio: RATIO[shape] } : {}),
          ...(from.length ? { input_references: from.map((picture) => ({ type: "image_url", image_url: { url: dataUrl(picture) } })) } : {}),
        },
        timeoutMs: TIMEOUT_MS,
      }, asking), asking);
    case "gemini":
      if (from.length) throw new Error("Gemini takes no pictures to go by where Mitt asks it. A model at OpenRouter, OpenAI or fal does: the user can choose one under Models in the settings.");
      // It takes no size there, so it is said in words.
      return drawn(model, await sendForJson<Drawn>(model, {
        url: `${model.baseURL}/images/generations`,
        json: { model: model.model, prompt: shape ? `${prompt}\n\nThe picture is ${shape}, ${RATIO[shape]}.` : prompt, response_format: "b64_json", n: 1 },
        timeoutMs: TIMEOUT_MS,
      }, asking), asking);
    default:
      return drawn(model, await (from.length ? edited(model, { prompt, shape, from }, asking) : sendForJson<Drawn>(model, {
        url: `${model.baseURL}/images/generations`,
        json: { model: model.model, prompt, n: 1, ...(shape ? { size: SIZES[shape] } : {}) },
        timeoutMs: TIMEOUT_MS,
      }, asking)), asking);
  }
}

/** OpenAI has a way of its own for pictures that come from others. */
function edited(model: AbilityModel, { prompt, shape, from = [] }: PictureRequest, asking: Asking): Promise<Drawn> {
  const form = new FormData();
  form.set("model", model.model);
  form.set("prompt", prompt);
  if (shape) form.set("size", SIZES[shape]);
  from.forEach((picture, index) => form.append("image[]", new Blob([Uint8Array.from(picture.bytes)], { type: picture.type }), `picture-${index + 1}.${picture.type.split("/")[1]}`));
  return sendForJson<Drawn>(model, { url: `${model.baseURL}/images/edits`, form, timeoutMs: TIMEOUT_MS }, asking);
}

async function drawn(model: AbilityModel, { data, usage }: Drawn, asking: Asking): Promise<Made> {
  const [first] = data ?? [];
  const cost = typeof usage?.cost === "number" ? { cost: usage.cost } : {};
  if (first?.b64_json) return { bytes: Buffer.from(first.b64_json, "base64"), ...(first.media_type ? { type: first.media_type } : {}), ...cost };
  if (first?.url) return { ...(await fetchMade(model, first.url, asking)), ...cost };
  throw notUnderstood(model);
}
