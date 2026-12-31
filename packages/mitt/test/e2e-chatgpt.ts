/**
 * Mitt's two agents on a ChatGPT plan, end to end and offline: the command
 * line, the daemon and its runs are real, and OpenAI, sign-in and models, is
 * a stand-in on this computer. Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { askThere } from "./fixtures/openai-here.mjs";
import { openAiService, type Asked, type Step } from "./fixtures/openai-service.js";
import { MITT, stage } from "./fixtures/stage.js";

const on = await stage("chatgpt");
const { project, check } = on;
delete process.env.MITT_DEMO;

/** What the agent does next, step by step; the last one stands for all that follow. */
let steps: ReadonlyArray<Step> = [];
let at = 0;
const plays = (...next: typeof steps) => {
  steps = next;
  at = 0;
};
const words = ({ input }: Asked) => JSON.stringify(input);
const isHelper = ({ instructions = "" }: Asked) => instructions.includes("You help another agent");
/** Auto mode's reviewer, which finds everything safe. */
const isReview = ({ instructions = "" }: Asked) => instructions.includes("Judge every question independently");
const safe = ({ input }: Asked): Step => {
  const text = input.flatMap(({ content = [] }) => content).find((part) => part.text?.includes('"questions"'))!.text!;
  const { questions } = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { questions: Record<string, unknown> };
  const sure = (yes: string, no: string) => ({ [yes]: 0.97, [no]: 0.03 });
  const one = (id: string) => (id === "risk" ? sure("low", "high") : id === "fits" ? sure("true", "false") : id.startsWith("kind_") ? sure("false", "true") : sure("continue", "escalate"));
  return { text: JSON.stringify({ answers: Object.fromEntries(Object.keys(questions).map((id) => [id, one(id)])) }) };
};
const openAi = await openAiService((asked) => (isReview(asked) ? safe(asked) : isHelper(asked) ? { text: "The birds are wren, robin and owl." } : steps[Math.min(at++, steps.length - 1)]!));
askThere(openAi.origin);
// Every program that is started from here asks the stand-in too, the ones that runs work in among them.
Object.assign(process.env, { MITT_TEST_OPENAI: openAi.origin, TSX_TSCONFIG_PATH: fileURLToPath(new URL("./fixtures/openai-here.tsconfig.json", import.meta.url)) });

const lists = join(process.env.MITT_HOME!, "models", "openrouter-reference.json");
await mkdir(dirname(lists), { recursive: true });
await writeFile(lists, JSON.stringify({ version: 1, fetchedAt: new Date().toISOString(), models: [] }));

const { DaemonClient } = await import("mitt-daemon/client");
const { connect } = await import("../src/client/index.js");
const { runDaemon } = await import("../src/daemon/launch.js");
const { PARTNER } = await import("../src/protocol.js");

const tool = (name: string, input: unknown): Step => ({ calls: [{ name, input }] });
const write = (path: string, content: string) => tool("write_file", { path, content });

await check("somebody without a model signs in at the terminal, and has one", async () => {
  const signIn = spawn(process.execPath, [MITT, "config", "sign-in", "chatgpt"], { cwd: project, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  signIn.stdout.setEncoding("utf8");
  const page = new Promise<string>((resolve) => signIn.stdout.on("data", (text: string) => {
    printed += text;
    const url = /https:\/\/auth\.openai\.com\S+(?=\n)/.exec(printed);
    if (url) resolve(url[0]);
  }));
  const ended = once(signIn, "exit");
  assert.match(await openAi.signIn(await page, "ada"), /You can close this page/);
  assert.deepEqual(await ended, [0, null]);
  assert.match(printed, /You're using your ChatGPT plan as ada@example\.com/);
  const config = await on.cli(["config"]);
  assert.match(config, /model {5}chatgpt\/gpt-6\.2-sol/);
  assert.match(config, /chatgpt {5}signed in as ada@example\.com/);
  assert.match(await on.cli(["models", "chatgpt"]), /gpt-6\.2-sol[^]*gpt-6\.1-luna/);
});

const daemon = await runDaemon();
const client = new DaemonClient(daemon.url, daemon.token);
const mitt = await connect({ name: "a script", approve: true });

try {
  plays(write("hello.txt", "Hello.\n"), { text: "It is written." });
  const session = await mitt.start({ project, message: "Write hello.txt." });

  await check("a session's turn works on the project, and the model goes on from what it thought", async () => {
    const state = await session.follow();
    assert.deepEqual([state.state, state.reply], ["done", "It is written."]);
    assert.equal(await readFile(join(project, "hello.txt"), "utf8"), "Hello.\n");
    const [first, second] = openAi.seen.asked;
    assert.match(first!.instructions!, /You are Mitt/);
    assert.deepEqual(second!.input.slice(-3).map(({ type }) => type), ["reasoning", "function_call", "function_call_output"]);
    assert.equal(second!.prompt_cache_key, first!.prompt_cache_key);
  });

  await check("what was thought in one turn is there in the next, from the transcript", async () => {
    plays({ text: "You're welcome." });
    await session.send("Thanks.");
    assert.equal((await session.follow()).reply, "You're welcome.");
    assert.deepEqual(openAi.seen.asked.at(-1)!.input.flatMap(({ encrypted_content: thought }) => thought ?? []), ["thought-1", "thought-2"]);
  });

  await check("a second account signs in from a page of the person's, and its plan is used from the next message on", async () => {
    const { id, url } = await client.callApp<{ id: string; url: string }>("chatgpt.signIn", { returnTo: "http://127.0.0.1:4151/settings/model" });
    const state = client.callApp<{ state: string; first: boolean; account: { name: string } }>("chatgpt.signInState", { id, waitMs: 10_000 });
    assert.match(await openAi.signIn(url, "bea"), /url=http:\/\/127\.0\.0\.1:4151\/settings\/model/);
    const now = await state;
    assert.deepEqual([now.state, now.account.name, now.first], ["done", "bea@example.com", false]);
    plays({ text: "On bea's." });
    await session.send("And now?");
    assert.equal((await session.follow()).reply, "On bea's.");
    assert.equal(openAi.seen.by.at(-1), "bea");

    const { accounts } = (await client.callApp<{ providers: { id: string; accounts?: { id: string; name: string }[] }[] }>("config.get")).providers.find((one) => one.id === "chatgpt")!;
    await client.callApp("chatgpt.use", { account: accounts!.find(({ name }) => name.startsWith("ada"))!.id });
    await session.send("And now?");
    await session.follow();
    assert.equal(openAi.seen.by.at(-1), "ada");
  });

  await check("auto mode's reviewer asks on the plan too, and thinks little", async () => {
    const before = openAi.seen.asked.length;
    plays(tool("bash", { command: "touch noted.txt" }), { text: "Noted." });
    await session.send("Note it.", { mode: "auto" });
    const state = await session.follow();
    assert.deepEqual([state.state, state.reply], ["done", "Noted."]);
    const reviews = openAi.seen.asked.slice(before).filter(isReview);
    assert.ok(reviews.length > 0);
    assert.deepEqual([...new Set(reviews.map(({ reasoning }) => reasoning?.effort))], ["low"]);
    await readFile(join(project, "noted.txt"));
  });

  await check("the person's own agent answers on it, with a helper on another of its models", async () => {
    await client.callApp("config.set", { tiers: { light: { model: "chatgpt/gpt-6.1-luna", about: "small things" } } });
    const { threadId } = await client.callApp<{ threadId: string }>("partner.get");
    const before = openAi.seen.asked.length;
    plays(tool("glove_invoke_subagent", { name: "helper-light", prompt: "Name three birds." }), tool("send_message", { text: "Wren, robin, owl." }), { text: "" });
    const run = await client.foundry.send(PARTNER, threadId, "Name three birds");
    const { status, error } = await run.wait({ timeoutMs: 40_000 });
    assert.equal(status, "completed", error);
    const since = openAi.seen.asked.slice(before);
    assert.equal(since.find(isHelper)?.model, "gpt-6.1-luna");
    assert.match(words(since.at(-1)!), /wren, robin and owl/);
  });

  await check("a plan that is used up ends the turn at once, and says where to look", async () => {
    const before = openAi.seen.asked.length;
    plays({ refuses: { status: 429, body: { error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit." } } } });
    await session.send("More.");
    const state = await session.follow();
    assert.equal(state.state, "failed");
    assert.match(JSON.stringify(state), /Usage limit reached.*https:\/\/chatgpt\.com\/settings\/usage/);
    assert.equal(openAi.seen.asked.length, before + 1);
  });

  await check("signed out at the terminal, a turn says how to sign in again", async () => {
    assert.match(await on.cli(["config", "sign-out", "chatgpt"]), /ada@example\.com signed out/);
    assert.equal(openAi.seen.revoked.length, 1);
    await session.send("More.");
    assert.match(JSON.stringify(await session.follow()), /You aren't signed in with ChatGPT/);
    assert.match(await on.cli(["config", "sign-in", "chatgpt", "bea@example.com"]), /uses the ChatGPT plan of bea@example\.com/);
    plays({ text: "On bea's." });
    await session.send("More.");
    assert.equal((await session.follow()).reply, "On bea's.");
  });

  console.log(`\n${on.passed} checks passed`);
} catch (error) {
  console.log("last asked:", openAi.seen.asked.slice(-3).map((asked) => [asked.instructions?.slice(-200), words(asked).slice(-900)]));
  throw error;
} finally {
  await daemon.stop();
  await openAi.close();
  await on.clear();
}
