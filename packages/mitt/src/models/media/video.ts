import type { AbilityModel } from "../abilities.js";
import { RATIO, dataUrl, fetchMade, notUnderstood, sendForJson, untilReady, type Asking, type Made, type Picture, type Shape } from "./ask.js";
import { askFal } from "./fal.js";

export interface VideoRequest {
  readonly prompt: string;
  readonly seconds?: number | undefined;
  readonly shape?: Shape | undefined;
  /** The picture it begins with. */
  readonly first?: Picture | undefined;
  readonly sound?: boolean | undefined;
}

const AT_MOST_MS = 30 * 60_000;

interface Job {
  readonly id?: string;
  readonly status?: string;
  readonly error?: string | { readonly message?: string };
  readonly usage?: { readonly cost?: number };
}

/** Has the person's model for videos make one, which takes minutes. */
export async function makeVideo(model: AbilityModel, { prompt, seconds, shape, first, sound }: VideoRequest, asking: Asking = {}): Promise<Made> {
  if (model.provider === "fal") return askFal(model, { prompt, seconds, shape, sound, ...(first ? { pictures: [first] } : {}) }, asking, ({ video }) => video);
  const { id } = await sendForJson<Job>(model, {
    url: `${model.baseURL}/videos`,
    json: {
      model: model.model,
      prompt,
      ...(seconds === undefined ? {} : { duration: seconds }),
      ...(shape ? { aspect_ratio: RATIO[shape] } : {}),
      ...(sound === undefined ? {} : { generate_audio: sound }),
      ...(first ? { frame_images: [{ type: "image_url", image_url: { url: dataUrl(first) }, frame_type: "first_frame" }] } : {}),
    },
  }, asking);
  if (!id) throw notUnderstood(model);
  const at = `${model.baseURL}/videos/${encodeURIComponent(id)}`;
  const { usage } = await untilReady(async () => {
    const job = await sendForJson<Job>(model, { url: at }, asking);
    if (job.status === "failed" || job.status === "cancelled" || job.status === "expired") throw new Error(`The video wasn't made (${job.status})${whyOf(job)}.`);
    return job.status === "completed" ? job : undefined;
  }, { everyMs: 5_000, ...asking }, { atMostMs: AT_MOST_MS, what: "The video" });
  const { bytes } = await fetchMade(model, `${at}/content?index=0`, asking, { withKey: true });
  return { bytes, type: "video/mp4", ...(typeof usage?.cost === "number" ? { cost: usage.cost } : {}) };
}

const whyOf = ({ error }: Job): string => {
  const said = typeof error === "string" ? error : error?.message;
  return said ? `: ${said}` : "";
};
