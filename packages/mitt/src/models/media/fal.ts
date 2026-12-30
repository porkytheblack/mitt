import type { AbilityModel } from "../abilities.js";
import { RATIO, dataUrl, fetchMade, notUnderstood, send, sendForJson, untilReady, type Asking, type Made, type Picture, type Shape } from "./ask.js";

/*
 * fal, which runs a thousand models of many makers. Each takes its own
 * fields, which fal describes, so what is asked is put into those a model has.
 */

const DESCRIBES = "https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=";
/** A video can take a quarter of an hour where many wait. */
const AT_MOST_MS = 30 * 60_000;

export interface FalRequest {
  readonly prompt: string;
  readonly shape?: Shape | undefined;
  readonly seconds?: number | undefined;
  readonly sound?: boolean | undefined;
  /** To go by, or to begin a video with. */
  readonly pictures?: ReadonlyArray<Picture> | undefined;
}

interface Field {
  readonly type?: string;
  readonly enum?: ReadonlyArray<string>;
  readonly anyOf?: ReadonlyArray<Field>;
}
type Fields = Readonly<Record<string, Field>>;

const known = new Map<string, Promise<Fields | undefined>>();

/** The fields a model takes; undefined when fal doesn't say. */
async function describe(model: AbilityModel, asking: Asking): Promise<Fields | undefined> {
  type Description = { components?: { schemas?: Record<string, { properties?: Fields }> }; paths?: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> } } }> };
  try {
    const { components, paths } = await sendForJson<Description>(model, { url: `${DESCRIBES}${encodeURIComponent(model.model)}`, timeoutMs: 15_000, withoutKey: true }, asking);
    const ref = Object.values(paths ?? {}).map(({ post }) => post?.requestBody?.content?.["application/json"]?.schema?.$ref).find(Boolean);
    return components?.schemas?.[ref?.split("/").at(-1) ?? ""]?.properties;
  } catch {
    asking.signal?.throwIfAborted();
    return undefined;
  }
}

const SIZES: Readonly<Record<Shape, string>> = { square: "square_hd", wide: "landscape_16_9", tall: "portrait_16_9" };

const choices = (field: Field): ReadonlyArray<string> | undefined => field.enum ?? field.anyOf?.find((one) => one.enum)?.enum;
const offers = (field: Field | undefined, value: string): boolean => field !== undefined && (choices(field)?.includes(value) ?? true);

/** What is asked, in the model's own fields. What it has none for is left out. */
export function falInput({ prompt, shape, seconds, sound, pictures = [] }: FalRequest, fields: Fields | undefined): Record<string, unknown> {
  const input: Record<string, unknown> = { prompt };
  const urls = pictures.map(dataUrl);
  if (!fields) return { ...input, ...(urls.length ? { image_url: urls[0], image_urls: urls } : {}) };
  if (shape) {
    if (offers(fields.aspect_ratio, RATIO[shape])) input.aspect_ratio = RATIO[shape];
    else if (fields.image_size) input.image_size = SIZES[shape];
  }
  if (seconds !== undefined && fields.duration) input.duration = duration(seconds, fields.duration);
  if (sound !== undefined && fields.generate_audio) input.generate_audio = sound;
  if (urls.length) {
    if (fields.image_urls) input.image_urls = urls;
    else if (fields.image_url) input.image_url = urls[0];
    else throw new Error("This model takes no pictures to go by. One for editing pictures, or for making a video of one, does: the user can choose it under Models in the settings.");
  }
  return input;
}

/** The length it offers that is nearest, written as it writes them: `8s`, `"5"` or 5. */
function duration(seconds: number, field: Field): string | number {
  const offered = choices(field);
  if (!offered) return field.type === "string" ? String(seconds) : seconds;
  return [...offered].sort((a, b) => Math.abs(Number.parseFloat(a) - seconds) - Math.abs(Number.parseFloat(b) - seconds))[0]!;
}

interface Queued {
  readonly status_url?: string;
  readonly response_url?: string;
  readonly cancel_url?: string;
}
interface Placed {
  readonly url?: string;
  readonly content_type?: string;
}
export interface FalResult {
  readonly images?: ReadonlyArray<Placed>;
  readonly image?: Placed;
  readonly video?: Placed;
}

/** Has a model of fal's make something, and gets the first of what it made. */
export async function askFal(model: AbilityModel, request: FalRequest, asking: Asking, pick: (result: FalResult) => Placed | undefined): Promise<Made> {
  let fields = known.get(model.model);
  if (!fields) known.set(model.model, (fields = describe(model, asking)));
  const said = await fields.catch(() => undefined);
  // Not told this time: asked again the next.
  if (!said) known.delete(model.model);
  const queued = await sendForJson<Queued>(model, { url: `${model.baseURL}/${model.model}`, json: falInput(request, said) }, asking);
  const { status_url: status, response_url: response, cancel_url: cancel } = queued;
  // They go with the key, so they are taken only from where it was sent.
  const own = (url: string | undefined): url is string => url !== undefined && url.startsWith(`${new URL(model.baseURL).origin}/`);
  if (!own(status) || !own(response)) throw notUnderstood(model);
  try {
    await untilReady(async () => {
      const { status: state, error } = await sendForJson<{ status?: string; error?: string }>(model, { url: status }, asking);
      if (error) throw new Error(`fal couldn't make it: ${error}`);
      return state === "COMPLETED" ? true : undefined;
    }, asking, { atMostMs: AT_MOST_MS, what: "It" });
  } catch (error) {
    // Nobody waits for it any more, and what hasn't begun costs nothing.
    if (own(cancel)) await send(model, { url: cancel, method: "PUT", timeoutMs: 5_000 }, { fetch: asking.fetch }).catch(() => undefined);
    throw error;
  }
  const made = pick(await sendForJson<FalResult>(model, { url: response }, asking));
  if (!made?.url) throw new Error("fal says it is done, and gave nothing back.");
  const { bytes, type } = await fetchMade(model, made.url, asking);
  return { bytes, ...(made.content_type ?? type ? { type: made.content_type ?? type! } : {}) };
}
