import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { ContentPart, ModelAdapter } from "glove-core";
import type { AbilityModel } from "../src/models/abilities.js";
import type { Studio } from "../src/tools/abilities.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-abilities-"));
const savedHome = process.env.MITT_HOME;
process.env.MITT_HOME = join(scratch, "home");
after(async () => {
  if (savedHome === undefined) delete process.env.MITT_HOME;
  else process.env.MITT_HOME = savedHome;
  await rm(scratch, { recursive: true, force: true });
});

const { makePicture } = await import("../src/models/media/pictures.js");
const { makeVideo } = await import("../src/models/media/video.js");
const { speak, transcribe } = await import("../src/models/media/sound.js");
const { falInput } = await import("../src/models/media/fal.js");
const { choicesFor, shortOf } = await import("../src/models/media/lists.js");
const { Eyes, withEyes } = await import("../src/models/media/sight.js");
const { abilityGuide, abilityTools, fileName, freeName } = await import("../src/tools/abilities.js");

const KEY = "key-0123456789";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const BASES: Readonly<Record<string, string>> = { openrouter: "https://openrouter.test/v1", openai: "https://openai.test/v1", gemini: "https://gemini.test/v1", fal: "https://queue.fal.test", elevenlabs: "https://eleven.test" };
const model = (id: string, more: Partial<AbilityModel> = {}): AbilityModel => {
  const provider = id.slice(0, id.indexOf("/"));
  return { id, provider, model: id.slice(provider.length + 1), baseURL: BASES[provider]!, apiKey: KEY, asks: false, ...more };
};

interface Asked {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}
type Answer = object | Buffer | Response;

/** A provider of the test's own: answers by the part of an address that is furthest along in it, and keeps what it was asked. */
function provider(answers: Readonly<Record<string, Answer | ((times: number) => Answer)>>) {
  const asked: Asked[] = [];
  const times = new Map<string, number>();
  const fetch = async (url: string, { method = "GET", headers, body }: RequestInit): Promise<Response> => {
    asked.push({ url, method, headers: headers as Record<string, string>, body: typeof body === "string" ? JSON.parse(body) : body instanceof FormData ? Object.fromEntries([...body.keys()].map((key) => [key, body.get(key) instanceof Blob ? "(file)" : body.get(key)])) : undefined });
    const end = (part: string) => url.indexOf(part) + part.length;
    const found = Object.keys(answers).filter((part) => url.includes(part)).sort((a, b) => end(b) - end(a))[0];
    if (found === undefined) return new Response("no such thing", { status: 404 });
    const count = (times.get(found) ?? 0) + 1;
    times.set(found, count);
    const answer = answers[found]!;
    const said = typeof answer === "function" ? answer(count) : answer;
    return said instanceof Response ? said : Buffer.isBuffer(said) ? new Response(Uint8Array.from(said)) : Response.json(said);
  };
  return { asked, asking: { fetch, everyMs: 1 }, bodies: () => asked.map(({ body }) => body) };
}

describe("pictures", () => {
  const drawn = { data: [{ b64_json: PNG.toString("base64"), media_type: "image/png" }], usage: { cost: 0.04 } };

  test("each provider is asked in its own way, with the key where it takes it", async () => {
    const { asked, asking } = provider({ "/images": drawn });
    const from = [{ bytes: PNG, type: "image/png" }];
    const made = await makePicture(model("openrouter/black/flux"), { prompt: "a fox", shape: "wide", from }, asking);
    assert.deepEqual([made.bytes.equals(PNG), made.type, made.cost], [true, "image/png", 0.04]);
    await makePicture(model("openai/gpt-image"), { prompt: "a fox", shape: "tall" }, asking);
    await makePicture(model("openai/gpt-image"), { prompt: "a fox", from }, asking);
    await makePicture(model("gemini/banana"), { prompt: "a fox", shape: "square" }, asking);
    assert.deepEqual(asked.map(({ url, body }) => [url, body]), [
      ["https://openrouter.test/v1/images", { model: "black/flux", prompt: "a fox", aspect_ratio: "16:9", input_references: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] }],
      ["https://openai.test/v1/images/generations", { model: "gpt-image", prompt: "a fox", n: 1, size: "1024x1536" }],
      ["https://openai.test/v1/images/edits", { model: "gpt-image", prompt: "a fox", "image[]": "(file)" }],
      ["https://gemini.test/v1/images/generations", { model: "banana", prompt: "a fox\n\nThe picture is square, 1:1.", response_format: "b64_json", n: 1 }],
    ]);
    assert.ok(asked.every(({ headers }) => headers.authorization === `Bearer ${KEY}`));
    await assert.rejects(makePicture(model("gemini/banana"), { prompt: "a fox", from }, asking), /takes no pictures to go by/);
  });

  test("a model of fal's gets what it has fields for, and the key goes to fal's queue alone", async () => {
    const at = "https://queue.fal.test/fal-ai/flux/requests/1";
    const { asked, asking } = provider({
      "fal.ai/api/openapi": { paths: { "/fal-ai/flux": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/In" } } } } } } }, components: { schemas: { In: { properties: { prompt: {}, image_size: {}, image_url: {} } } } } },
      "queue.fal.test/fal-ai/flux": { status_url: `${at}/status`, response_url: at, cancel_url: `${at}/cancel` },
      "/requests/1": { images: [{ url: "https://media.test/fox.png", content_type: "image/png" }] },
      "/requests/1/status": (times) => ({ status: times < 3 ? "IN_PROGRESS" : "COMPLETED" }),
      "media.test": PNG,
    });
    const made = await makePicture(model("fal/fal-ai/flux"), { prompt: "a fox", shape: "wide", from: [{ bytes: PNG, type: "image/png" }] }, asking);
    assert.ok(made.bytes.equals(PNG));
    const queued = asked.find(({ method }) => method === "POST")!;
    assert.deepEqual(Object.keys(queued.body as object).sort(), ["image_size", "image_url", "prompt"]);
    for (const { url, headers } of asked) assert.equal(headers.authorization, url.startsWith("https://queue.fal.test/") ? `Key ${KEY}` : undefined, url);
  });

  test("the key isn't sent where an answer points, and what can't be read is said so", async () => {
    const elsewhere = provider({ "queue.fal.test": { status_url: "https://evil.test/status", response_url: "https://evil.test/r" } });
    await assert.rejects(makePicture(model("fal/other"), { prompt: "a fox" }, elsewhere.asking), /does not understand/);
    assert.ok(!elsewhere.asked.some(({ url }) => url.includes("evil.test")));
    const plain = provider({ "/images": { data: [{ url: "http://169.254.169.254/latest" }] } });
    await assert.rejects(makePicture(model("openrouter/x"), { prompt: "a fox" }, plain.asking), /does not understand/);
    assert.equal(plain.asked.length, 1);
  });
});

describe("fal's fields", () => {
  test("take what fits best of what a model offers", () => {
    const pictures = [{ bytes: PNG, type: "image/png" }];
    assert.deepEqual(falInput({ prompt: "p", shape: "tall", seconds: 7, sound: false }, { aspect_ratio: { enum: ["16:9", "9:16"] }, duration: { anyOf: [{ enum: ["4s", "8s"] }, {}] }, generate_audio: {} }), { prompt: "p", aspect_ratio: "9:16", duration: "8s", generate_audio: false });
    assert.deepEqual(falInput({ prompt: "p", shape: "square", seconds: 5 }, { aspect_ratio: { enum: ["16:9"] }, duration: { type: "integer" } }), { prompt: "p", duration: 5 });
    assert.deepEqual(Object.keys(falInput({ prompt: "p", pictures }, { image_urls: {} })), ["prompt", "image_urls"]);
    assert.throws(() => falInput({ prompt: "p", pictures }, { prompt: {} }), /takes no pictures/);
  });
});

describe("videos", () => {
  test("are waited for, and got without the key where they are kept elsewhere", async () => {
    const { asked, asking } = provider({
      "/videos": { id: "v 1", status: "pending" },
      "/videos/v%201": (times) => ({ id: "v 1", status: times < 3 ? "in_progress" : "completed", usage: { cost: 1.2 } }),
      "/content": new Response(null, { status: 302, headers: { location: "https://store.test/v.mp4" } }),
      "store.test": Buffer.from("video"),
    });
    const made = await makeVideo(model("openrouter/google/veo"), { prompt: "a fox runs", seconds: 8, shape: "wide", sound: true, first: { bytes: PNG, type: "image/png" } }, asking);
    assert.deepEqual([made.bytes.toString(), made.type, made.cost], ["video", "video/mp4", 1.2]);
    assert.deepEqual(Object.keys(asked[0]!.body as object), ["model", "prompt", "duration", "aspect_ratio", "generate_audio", "frame_images"]);
    assert.deepEqual([asked.at(-2)!.headers.authorization, asked.at(-1)!.headers.authorization], [`Bearer ${KEY}`, undefined]);
  });

  test("one that failed says why, and a stop ends the wait", async () => {
    const failed = provider({ "/videos": { id: "v" }, "/videos/v": { status: "failed", error: { message: "not allowed" } } });
    await assert.rejects(makeVideo(model("openrouter/x"), { prompt: "p" }, failed.asking), /wasn't made \(failed\): not allowed/);
    const stop = new AbortController();
    const endless = provider({ "/videos": { id: "v" }, "/videos/v": (times) => (times === 2 && stop.abort(new Error("stopped")), { status: "in_progress" }) });
    await assert.rejects(makeVideo(model("openrouter/x"), { prompt: "p" }, { ...endless.asking, signal: stop.signal }), /stopped/);
  });
});

describe("sound", () => {
  test("is read aloud in the voice the person chose, unless another is named", async () => {
    const { asked, asking } = provider({ "/audio/speech": Buffer.from("mp3"), "/text-to-speech": Buffer.from("mp3"), "/v2/voices": { voices: [{ voice_id: "r1", name: "Rachel - calm" }, { voice_id: "a1", name: "Adam" }] } });
    assert.equal((await speak(model("openai/tts", { voice: "nova" }), { text: "Hello", how: "calmly" }, asking)).type, "audio/mpeg");
    await speak(model("elevenlabs/v3", { voice: "21m00Tcm4TlvDq8ikWAM" }), { text: "Hello" }, asking);
    await speak(model("elevenlabs/v3", { voice: "x" }), { text: "Hello", voice: "rachel" }, asking);
    await assert.rejects(speak(model("elevenlabs/v3"), { text: "Hello", voice: "Bo" }, asking), /no voice called "Bo" for this key. It has: Rachel - calm, Adam/);
    assert.deepEqual(asked.filter(({ method }) => method === "POST").map(({ url, body }) => [url, body]), [
      ["https://openai.test/v1/audio/speech", { model: "tts", input: "Hello", voice: "nova", instructions: "calmly", response_format: "mp3" }],
      ["https://eleven.test/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM?output_format=mp3_44100_128", { text: "Hello", model_id: "v3" }],
      ["https://eleven.test/v1/text-to-speech/r1?output_format=mp3_44100_128", { text: "Hello", model_id: "v3" }],
    ]);
    assert.equal(asked[1]!.headers["xi-api-key"], KEY);
  });

  test("is written down by each provider", async () => {
    const { bodies, asking } = provider({ "/audio/transcriptions": { text: "Hi", usage: { cost: 0.01 } }, "/speech-to-text": { text: "Hi" }, "/chat/completions": { choices: [{ message: { content: "Hi" } }] } });
    const recording = { name: "talk.mp3", bytes: Buffer.from("mp3"), type: "audio/mpeg" };
    assert.deepEqual(await transcribe(model("openai/whisper"), recording, "en", asking), { text: "Hi", cost: 0.01 });
    assert.deepEqual(await transcribe(model("elevenlabs/scribe"), recording, "en", asking), { text: "Hi" });
    assert.deepEqual(await transcribe(model("gemini/flash"), recording, undefined, asking), { text: "Hi" });
    const [openai, eleven, gemini] = bodies() as [object, object, { messages: [{ content: [unknown, { input_audio: { format: string } }] }] }];
    assert.deepEqual([openai, eleven], [{ file: "(file)", model: "whisper", language: "en" }, { file: "(file)", model_id: "scribe", language_code: "en" }]);
    assert.equal(gemini.messages[0].content[1].input_audio.format, "mp3");
  });
});

test("what went wrong is said in words to act on, never with the key", async () => {
  const says = (status: number, body: object | string) => provider({ "/images": () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }) }).asking;
  const ask = (asking: ReturnType<typeof says>) => makePicture(model("openrouter/x"), { prompt: "p" }, asking);
  await assert.rejects(ask(says(401, { error: { message: `bad key ${KEY}` } })), (error: Error) => /key was refused/.test(error.message) && /bad key \[key\]/.test(error.message) && !error.message.includes(KEY));
  await assert.rejects(ask(says(402, "{}")), /credits there are used up/);
  await assert.rejects(ask(says(404, "")), /may not have the model openrouter\/x/);
  await assert.rejects(ask(says(422, { detail: [{ msg: "too long" }, { msg: "too odd" }] })), /too long; too odd/);
  await assert.rejects(ask({ everyMs: 1, fetch: () => Promise.reject(new Error(`no route for ${KEY}`)) }), (error: Error) => /didn't answer/.test(error.message) && !error.message.includes(KEY));
});

describe("the tools", () => {
  const files = new Map<string, Uint8Array>([["/p/fox.png", PNG], ["/p/notes.txt", Buffer.from("text")], ["/p/talk.mp3", Buffer.from("ID3sound")]]);
  const studio = (abilities: Studio["config"]["abilities"], more: Partial<Studio> = {}): Studio & { readonly written: string[] } => {
    const config = { abilities, providers: { openrouter: { apiKey: KEY, baseURL: BASES.openrouter! }, openai: { apiKey: KEY, baseURL: BASES.openai! } } };
    const written: string[] = [];
    return {
      config,
      written,
      current: async () => config,
      read: async (path) => {
        const bytes = files.get(path);
        if (!bytes) throw new Error(`There is no file ${path}.`);
        return { name: path.split("/").at(-1)!, bytes };
      },
      write: async (name) => (written.push(name), `/made/${name}`),
      keep: async () => "kept.png",
      onward: "Send it on.",
      ...more,
    };
  };
  const run = (of: Studio, name: string, input: object, signal?: AbortSignal) => {
    const tool = abilityTools(of).find((one) => one.name === name)!;
    return tool.do(input as never, undefined as never, undefined as never, signal);
  };

  test("are there only for what the person set, and the agent is told of those", () => {
    assert.deepEqual(abilityTools(studio(undefined)), []);
    assert.deepEqual(abilityGuide(studio(undefined)), []);
    const some = studio({ images: { model: "openrouter/x" }, video: { model: "openrouter/y" }, transcription: { model: "openai/w" }, vision: { model: "openai/v" } });
    assert.deepEqual(abilityTools(some).map(({ name }) => name), ["make_picture", "make_video", "transcribe"], "a main model that sees needs no other to look");
    assert.match(abilityGuide(some).join("\n"), /pictures \(make_picture\) and short videos \(make_video\)/);
    assert.doesNotMatch(abilityGuide(some, { makes: false }).join("\n"), /make_/);
  });

  test("leave what they make in the agent's folder, and say what it cost", async () => {
    const { asking } = provider({ "/images": { data: [{ b64_json: PNG.toString("base64") }], usage: { cost: 0.04 } } });
    const at = studio({ images: { model: "openrouter/x" } }, { asking });
    const { status, data, renderData } = await run(at, "make_picture", { prompt: "A red fox, in the snow!" });
    assert.equal(status, "success");
    assert.match(String(data), /Made \/made\/a-red-fox-in-the-snow\.png \(1×1, .*by openrouter\/x, \$0\.04\)\. Send it on\./);
    assert.deepEqual(renderData, { path: "/made/a-red-fox-in-the-snow.png", mediaType: "image/png", bytes: PNG.length, width: 1, height: 1, image: "kept.png", by: "openrouter/x" });
  });

  test("ask first where the person wants it, and for files that need it", async () => {
    const asksFor = async (of: Studio, name: string, input: object) => {
      const { requiresPermission: needs } = abilityTools(of).find((one) => one.name === name)!;
      return typeof needs === "function" ? needs(input as never) : (needs ?? false);
    };
    const at = studio({ images: { model: "openrouter/x" }, video: { model: "openrouter/y" }, transcription: { model: "openai/w" } }, { asks: (path) => path.startsWith("/secret") });
    assert.equal(await asksFor(at, "make_picture", { prompt: "p" }), false);
    assert.equal(await asksFor(at, "make_picture", { prompt: "p", from: ["/p/fox.png", "/secret/x.png"] }), true);
    assert.equal(await asksFor(at, "make_video", { prompt: "p" }), true);
    assert.equal(await asksFor(at, "transcribe", { path: "/secret/talk.mp3" }), true);
  });

  test("say what is no picture, no recording, or no longer set, and that they were stopped", async () => {
    const { asking, asked } = provider({ "/audio/transcriptions": { text: "  " } });
    const at = studio({ images: { model: "openrouter/x" }, transcription: { model: "openai/w" } }, { asking });
    assert.match((await run(at, "make_picture", { prompt: "p", from: ["/p/notes.txt"] })).message!, /not a PNG/);
    assert.match((await run(at, "transcribe", { path: "/p/notes.txt" })).message!, /is no recording/);
    assert.match((await run(at, "transcribe", { path: "/p/gone.mp3" })).message!, /no file/);
    assert.match(String((await run(at, "transcribe", { path: "/p/talk.mp3" })).data), /Nothing is said/);
    assert.match((await run({ ...at, current: async () => ({}) }, "make_picture", { prompt: "p" })).message!, /taken this away/);
    assert.equal(asked.length, 1);
    const stopped = new AbortController();
    stopped.abort();
    assert.equal((await run({ ...at, asking: { fetch: () => Promise.reject(new Error("aborted")) } }, "make_picture", { prompt: "p" }, stopped.signal)).status, "aborted");
  });

  test("name files by what is in them, and never take another's place", async () => {
    assert.deepEqual(["../../etc/passwd", "Füchse im Schnee", "!!", "a".repeat(80)].map(fileName), ["etc-passwd", "fu-chse-im-schnee", "untitled", "a".repeat(48)]);
    const taken = new Set(["fox.png"]);
    assert.equal(await freeName("fox.png", async (name) => !taken.has(name)), "fox (2).png");
  });
});

describe("eyes for a main model that has none", () => {
  const picture: ContentPart = { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } };

  test("what was seen takes the picture's place, once per picture and conversation", async () => {
    let looks = 0;
    const look = async () => `A fox ${++looks}`;
    const heard: string[][] = [];
    const main = { name: "main", setSystemPrompt() {}, prompt: async ({ messages }: Parameters<ModelAdapter["prompt"]>[0]) => (heard.push(messages.flatMap(({ content = [] }) => content.map((part) => part.text ?? part.type))), { messages: [], tokens_in: 0, tokens_out: 0 }) } as unknown as ModelAdapter;
    const ask = (eyes: InstanceType<typeof Eyes>) => withEyes(main, eyes).prompt({ messages: [{ sender: "user", text: "Look", content: [{ type: "text", text: "Look" }, picture] }] }, async () => undefined);
    const eyes = new Eyes("talk", "openai/sees", look);
    await ask(eyes);
    await ask(eyes);
    await ask(new Eyes("talk", "openai/sees", look));
    assert.equal(looks, 1);
    assert.match(heard[0]![1]!, /^<picture name="[^"]+" seen-by="openai\/sees">\nA fox 1\n<\/picture>$/);
    assert.deepEqual(heard[2], heard[0], "a later run remembers it");
    await ask(new Eyes("talk", "other/sees", look));
    assert.equal(looks, 2, "another model has eyes of its own");
    const name = /name="([^"]+)"/.exec(heard[0]![1]!)![1]!;
    assert.ok(Buffer.from((await eyes.named(name))!.bytes).equals(PNG), "it can be looked at again by its name");
  });

  test("a picture that can't be looked at doesn't stop the turn", async () => {
    const eyes = new Eyes("other-talk", "openai/sees", async () => Promise.reject(new Error("no credits")));
    assert.match((await eyes.inPlaceOf(picture)).text!, /couldn't be looked at: no credits/);
  });
});

describe("what can be chosen", () => {
  test("without a key there is no list, and why is said", async () => {
    const { models, problem } = await choicesFor({}, "speech", "elevenlabs");
    assert.deepEqual([models, /key/.test(problem!)], [[], true]);
    assert.match((await choicesFor({}, "video", "openai")).problem!, /doesn't ask OpenAI for this/);
  });

  test("a description is its start, in plain words", () => {
    assert.equal(shortOf("The **fast** member of the [MAI family](https://x.test/y), with `code`.\n\nMore"), "The fast member of the MAI family, with code. More");
    assert.equal(shortOf("snake_case_name stays"), "snake_case_name stays");
    assert.equal(shortOf("x".repeat(200))!.length, 161);
    assert.equal(shortOf(undefined), undefined);
  });
});
