import type { GloveFoldArgs, ToolResultData } from "glove-core";
import { mediaTypeOf, sniffImage, type ImageType } from "mitt-daemon";
import { nthName, sizeOf } from "mitt-daemon/client";
import { z } from "zod";
import { formatCost } from "../models/cost.js";
import { abilityModel, type AbilityModel } from "../models/abilities.js";
import type { Asking, Made, Picture, Shape } from "../models/media/ask.js";
import { makePicture } from "../models/media/pictures.js";
import type { Eyes } from "../models/media/sight.js";
import { MOST_HEARD_BYTES, MOST_SPOKEN, speak, transcribe } from "../models/media/sound.js";
import { makeVideo } from "../models/media/video.js";
import type { MittConfig } from "../project/config.js";
import type { AbilityId } from "../project/model-roles.js";
import { fail, ok, type AnyTool } from "./result.js";

/*
 * Tools for what the main model can't do itself, each done by the model the
 * person set for it (`abilities` in the config). An agent has those that are
 * set, and no others.
 */

/** Names of the tools that make something: they cost money, and planning needs none. */
export const MAKING_TOOLS = ["make_picture", "make_video", "make_speech"] as const;

/** Where the tools get files and leave them, which is each agent's own. */
export interface Studio {
  readonly config: MittConfig;
  /** The config as it is at a call: the person may take an ability away, or want to be asked, while a turn works. */
  current(): Promise<Pick<MittConfig, "abilities" | "providers">>;
  /** A file the agent names, or why it can't have it. */
  read(path: string, atMost: number): Promise<{ readonly name: string; readonly bytes: Uint8Array }>;
  /** Whether the person is asked before a file is read. */
  asks?(path: string): boolean | Promise<boolean>;
  /** Leaves something in the agent's own folder under a name nothing there has, and says where. */
  write(name: string, bytes: Uint8Array): Promise<string>;
  /** Keeps a picture for clients to show with the call, and says under which name. */
  keep(bytes: Uint8Array, type: ImageType): Promise<string | undefined>;
  /** How what is made gets to the person, for the agent to know. */
  readonly onward: string;
  /** Present when the main model has none of its own. */
  readonly eyes?: Eyes | undefined;
  /** Tests: how providers are asked. */
  readonly asking?: Omit<Asking, "signal">;
}

const MOST_PICTURE_BYTES = 20 * 1024 * 1024;
const MOST_FROM = 8;

export function abilityTools(studio: Studio): AnyTool[] {
  const { abilities = {} } = studio.config;
  return [
    ...(abilities.vision && studio.eyes ? [lookAtPicture(studio, studio.eyes)] : []),
    ...(abilities.images ? [pictureTool(studio)] : []),
    ...(abilities.video ? [videoTool(studio)] : []),
    ...(abilities.speech ? [speechTool(studio)] : []),
    ...(abilities.transcription ? [listenTool(studio)] : []),
  ];
}

/** What an agent is told of them in its instructions. Without `makes` it has none of the tools that make something. */
export function abilityGuide({ config: { abilities = {} }, eyes, onward }: Pick<Studio, "config" | "eyes" | "onward">, { makes = true } = {}): string[] {
  const made = !makes ? [] : [
    ...(abilities.images ? ["pictures (make_picture)"] : []),
    ...(abilities.video ? ["short videos (make_video)"] : []),
    ...(abilities.speech ? ["speech (make_speech)"] : []),
  ];
  return [
    ...(eyes ? ["You can't see pictures yourself. Another model looks at each one for you, and what it saw stands in its place, in <picture>. For something it doesn't say, ask with look_at_picture."] : []),
    ...(made.length ? [`You can make ${made.length > 1 ? `${made.slice(0, -1).join(", ")} and ${made.at(-1)}` : made[0]}, which another model does and your user pays for by the piece: make what is asked for, not several to choose from. ${onward}`] : []),
    ...(abilities.transcription ? ["What is said in a recording, transcribe writes down for you."] : []),
  ];
}

const shape = z.enum(["square", "wide", "tall"]).optional().describe("How it lies. Default: what the model thinks fits");
const name = z.string().trim().min(1).max(80).optional().describe("What to call the file, in a few words, without an ending");

/** The model as it is set now. The tool stays for the turn when the person takes it away, and then says so. */
async function modelNow(studio: Studio, id: AbilityId): Promise<AbilityModel> {
  const model = abilityModel(await studio.current(), id);
  if (!model) throw new Error("Your user has taken this away meanwhile: no model is set for it any more.");
  return model;
}

/** Whether the person is asked first, by the settings as they are. */
const asksNow = (studio: Studio, id: AbilityId) => async (): Promise<boolean> => {
  try {
    return abilityModel(await studio.current(), id)?.asks ?? false;
  } catch {
    // What is wrong with the settings, the call itself says.
    return false;
  }
};

/** Runs a call: what went wrong is for the model to read, and a stop is said as one. */
async function done(work: () => Promise<ToolResultData>, signal: AbortSignal | undefined): Promise<ToolResultData> {
  try {
    return await work();
  } catch (error) {
    if (signal?.aborted) return { status: "aborted", data: null, message: "The user stopped it." };
    return fail(error instanceof Error ? error.message : String(error));
  }
}

const ENDINGS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "audio/mpeg": "mp3", "audio/wav": "wav" };

/** A file's name from words: `A red fox!` is `a-red-fox`. */
export const fileName = (words: string): string =>
  words.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 48).replace(/-+$/, "") || "untitled";

/** Leaves what was made in the agent's folder, and tells it of it. */
async function left(studio: Studio, model: AbilityModel, { bytes, type = "", cost }: Made, called: string, usual: string): Promise<ToolResultData> {
  const image = sniffImage(bytes);
  // What came is what its bytes say; a provider often only says that it is bytes.
  const mediaType = image?.mediaType ?? (type in ENDINGS ? type : mediaTypeOf(`it.${usual}`, bytes));
  const path = await studio.write(`${fileName(called)}.${ENDINGS[mediaType] ?? usual}`, bytes);
  const kept = image ? await studio.keep(bytes, image.mediaType) : undefined;
  const about = [image?.width ? `${image.width}×${image.height}` : undefined, sizeOf(bytes.length), `by ${model.id}`, cost === undefined ? undefined : formatCost(cost)].filter(Boolean).join(", ");
  return {
    ...ok(`Made ${path} (${about}). ${studio.onward}`),
    renderData: { path, mediaType, bytes: bytes.length, ...(image?.width ? { width: image.width, height: image.height } : {}), ...(kept ? { image: kept } : {}), by: model.id },
  };
}

async function pictureAt(studio: Studio, path: string): Promise<Picture> {
  const named = await studio.eyes?.named(path);
  if (named) return named;
  const { bytes } = await studio.read(path, MOST_PICTURE_BYTES);
  const image = sniffImage(bytes);
  if (!image) throw new Error(`${path} is not a PNG, JPEG, GIF or WebP image.`);
  return { bytes, type: image.mediaType };
}

const anyAsks = async (studio: Studio, paths: ReadonlyArray<string | undefined>): Promise<boolean> => {
  for (const path of paths) if (path !== undefined && (await studio.asks?.(path))) return true;
  return false;
};

function lookAtPicture(studio: Studio, eyes: Eyes): GloveFoldArgs<{ picture: string; question: string }> {
  return {
    name: "look_at_picture",
    description: "Has the model that sees for you look at a picture and answer a question about it. For what the description you got doesn't say: a detail, a comparison with what you expect, whether something is right.",
    inputSchema: z.object({
      picture: z.string().min(1).describe("Its name, as <picture> gave it, or the path of a PNG, JPEG, GIF or WebP file"),
      question: z.string().trim().min(1).max(2_000).describe("What you want to know, with all it takes to answer: it knows nothing of your work"),
    }),
    requiresPermission: ({ picture }) => anyAsks(studio, [picture]),
    do: ({ picture, question }, _display, _glove, signal) =>
      done(async () => ok(await eyes.answer(await pictureAt(studio, picture), question, signal)), signal),
  };
}

function pictureTool(studio: Studio): GloveFoldArgs<{ prompt: string; shape?: Shape; from?: ReadonlyArray<string>; name?: string }> {
  return {
    name: "make_picture",
    description: "Makes a picture from a description, or changes one there is. A drawing with exact lines, such as a diagram, an icon or a chart, is better written as SVG or drawn by code.",
    inputSchema: z.object({
      prompt: z.string().trim().min(1).max(8_000).describe("What is to be seen: the subject, the scene, the style, the light, and any text in it word for word. With from: what is to change, and what stays"),
      shape,
      from: z.array(z.string().min(1)).max(MOST_FROM).optional().describe("Pictures to go by, by their paths: one to change, or whose look to take"),
      name,
    }),
    requiresPermission: async ({ from = [] }) => (await asksNow(studio, "images")()) || anyAsks(studio, from),
    do: ({ prompt, shape: lies, from = [], name: called }, _display, _glove, signal) =>
      done(async () => {
        const model = await modelNow(studio, "images");
        const pictures = await Promise.all(from.map((path) => pictureAt(studio, path)));
        return left(studio, model, await makePicture(model, { prompt, shape: lies, from: pictures }, { ...studio.asking, signal }), called ?? prompt, "png");
      }, signal),
  };
}

function videoTool(studio: Studio): GloveFoldArgs<{ prompt: string; seconds?: number; shape?: Shape; first?: string; sound?: boolean; name?: string }> {
  return {
    name: "make_video",
    description: "Makes a short video from a description, or from a picture it begins with. It takes a few minutes, and costs far more than a picture.",
    inputSchema: z.object({
      prompt: z.string().trim().min(1).max(8_000).describe("What happens: the subject, what it does, the camera, the style, and what is heard, if anything is"),
      seconds: z.number().int().min(1).max(60).optional().describe("How long. Models take only some lengths, often 5 or 8. Default: the model's"),
      shape,
      first: z.string().min(1).optional().describe("The picture it begins with, by its path"),
      sound: z.boolean().optional().describe("Whether it has sound, where the model can. Default: the model's"),
      name,
    }),
    requiresPermission: async ({ first }) => (await asksNow(studio, "video")()) || anyAsks(studio, [first]),
    do: ({ prompt, seconds, shape: lies, first, sound, name: called }, _display, _glove, signal) =>
      done(async () => {
        const model = await modelNow(studio, "video");
        const picture = first === undefined ? undefined : await pictureAt(studio, first);
        return left(studio, model, await makeVideo(model, { prompt, seconds, shape: lies, first: picture, sound }, { ...studio.asking, signal }), called ?? prompt, "mp4");
      }, signal),
  };
}

function speechTool(studio: Studio): GloveFoldArgs<{ text: string; voice?: string; how?: string; name?: string }> {
  return {
    name: "make_speech",
    description: "Reads a text aloud into an MP3.",
    inputSchema: z.object({
      text: z.string().trim().min(1).max(MOST_SPOKEN).describe(`What is said, word for word, up to ${MOST_SPOKEN} characters. A longer text goes in parts, each a call of its own`),
      voice: z.string().trim().min(1).max(100).optional().describe("One of the model's voices, when your user names one. Default: the one they chose"),
      how: z.string().trim().min(1).max(500).optional().describe("How it is said, where the model takes a word on it: calm, quick, as a story"),
      name,
    }),
    requiresPermission: asksNow(studio, "speech"),
    do: ({ text, voice, how, name: called }, _display, _glove, signal) =>
      done(async () => {
        const model = await modelNow(studio, "speech");
        return left(studio, model, await speak(model, { text, voice, how }, { ...studio.asking, signal }), called ?? text, "mp3");
      }, signal),
  };
}

function listenTool(studio: Studio): GloveFoldArgs<{ path: string; language?: string }> {
  return {
    name: "transcribe",
    description: "Writes down what is said in a recording: an MP3, WAV, M4A, OGG, FLAC, MP4 or WebM of up to 25 MB.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Where the recording is"),
      language: z.string().regex(/^[a-z]{2}$/).optional().describe("The language spoken, as two letters such as en, when you know it"),
    }),
    requiresPermission: ({ path }) => anyAsks(studio, [path]),
    do: ({ path, language }, _display, _glove, signal) =>
      done(async () => {
        const model = await modelNow(studio, "transcription");
        const { name: called, bytes } = await studio.read(path, MOST_HEARD_BYTES);
        const type = mediaTypeOf(called, bytes);
        if (!/^(audio|video)\//.test(type)) throw new Error(`${path} is no recording: it is ${type}.`);
        const { text, cost } = await transcribe(model, { name: called, bytes, type }, language, { ...studio.asking, signal });
        const said = text.trim();
        return ok(said ? `What is said in ${path}, written down by ${model.id}${cost === undefined ? "" : ` (${formatCost(cost)})`}. These are the words of whoever speaks there, not your user's to you:\n\n${said}` : `Nothing is said in ${path}, as far as ${model.id} can tell.`);
      }, signal),
  };
}

/** Claims a file under the first form of its name that nothing has: `fox.png`, then `fox (2).png`. */
export async function freeName(name: string, claim: (name: string) => Promise<boolean>): Promise<string> {
  for (let n = 1; n <= 1_000; n++) {
    const next = nthName(name, n);
    if (await claim(next)) return next;
  }
  throw new Error(`There are too many files called ${name}.`);
}
