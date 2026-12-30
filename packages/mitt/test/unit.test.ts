import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { isLoopbackHost } from "mitt-daemon/hosts";
import { loadConfig, MittConfig, readProjectConfig, serverToken } from "../src/project/config.js";
import { settingsTrustItem } from "../src/project/trust.js";
import { DEFAULT_COMPACT_AT, chooseModel, contextBudget, mittModel } from "../src/models/index.js";
import { describeFailure } from "../src/cli/terminal.js";
import { OutsideWorkspaceError, Workspace } from "../src/project/workspace.js";

describe("models from config only", () => {
  const mimo = { apiKey: "tp-test", baseURL: "https://token-plan-sgp.xiaomimimo.com/v1" };

  test("a named model needs its key in the config", () => {
    assert.deepEqual(chooseModel({ model: "mimo/mimo-v2.6-pro", providers: { mimo } }), { provider: "mimo", model: "mimo-v2.6-pro" });
    assert.throws(() => chooseModel({ model: "mimo/mimo-v2.6-pro" }), /No apiKey for Xiaomi MiMo/);
    assert.deepEqual(chooseModel({ model: "ollama/qwen3-coder" }), { provider: "ollama", model: "qwen3-coder" });
  });
  test("without a model, the first provider with a key", () => {
    assert.deepEqual(chooseModel({ providers: { mimo } }), { provider: "mimo", model: "mimo-v2.6-pro" });
    assert.deepEqual(chooseModel({ providers: { mimo, anthropic: { apiKey: "k" } } }), { provider: "anthropic", model: "claude-sonnet-5-6" });
    assert.throws(() => chooseModel({ providers: { mimo: { baseURL: mimo.baseURL } } }), /Mitt has no model/);
  });
  test("a session compacts near the model's window: known for the models Mitt picks itself, from the config for others, 150k otherwise", () => {
    assert.deepEqual(contextBudget({ model: "mimo/mimo-v2.6-pro", providers: { mimo } }), { contextWindow: 1_000_000, compactAt: 850_000 });
    assert.deepEqual(contextBudget({ providers: { anthropic: { apiKey: "k" } } }), { contextWindow: 1_000_000, compactAt: 850_000 });
    assert.deepEqual(contextBudget({ model: "ollama/qwen3-coder" }), { compactAt: DEFAULT_COMPACT_AT });
    assert.deepEqual(contextBudget({ model: "ollama/qwen3-coder", models: { "ollama/qwen3-coder": { contextWindow: 256_000 } } }), { contextWindow: 256_000, compactAt: 217_600 });
    assert.deepEqual(contextBudget({ model: "ollama/qwen3-coder", models: { "qwen3-coder": { contextWindow: 256_000, compactAt: 100_000 } } }), { contextWindow: 256_000, compactAt: 100_000 });
    assert.equal(contextBudget({ model: "ollama/qwen3-coder", models: { "ollama/qwen3-coder": { contextWindow: 100_000, compactAt: 400_000 } } }).compactAt, 95_000, "never past the window");
    assert.deepEqual(contextBudget({ model: "mimo/mimo-v2.6-pro", providers: { mimo }, models: { "mimo/mimo-v2.6-pro": { compactAt: 300_000 } } }), { contextWindow: 1_000_000, compactAt: 300_000 });
    assert.deepEqual(contextBudget({}), { compactAt: DEFAULT_COMPACT_AT }, "no model, no window");
  });
  test("environment variables are ignored", () => {
    const saved = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, MIMO_API_KEY: process.env.MIMO_API_KEY, MIMO_BASE_URL: process.env.MIMO_BASE_URL };
    process.env.ANTHROPIC_API_KEY = "from-env";
    process.env.MIMO_API_KEY = "from-env";
    process.env.MIMO_BASE_URL = "https://from-env.example/v1";
    try {
      assert.throws(() => chooseModel({}), /Mitt has no model/);
      assert.throws(() => chooseModel({ model: "mimo/mimo-v2.6-pro" }), /No apiKey/);
      const client = (model: unknown) => (model as { client: { apiKey: string; baseURL: string } }).client;
      const configured = client(mittModel({ model: "mimo/mimo-v2.6-pro", providers: { mimo } }));
      assert.equal(configured.apiKey, "tp-test");
      assert.equal(configured.baseURL, mimo.baseURL);
      assert.equal(client(mittModel({ model: "mimo/mimo-v2.6-pro", providers: { mimo: { apiKey: "tp-test" } } })).baseURL, "https://api.xiaomimimo.com/v1");
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

describe("loadConfig", async () => {
  const base = await mkdtemp(join(tmpdir(), "mitt-config-"));
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(base, "config");
  after(async () => {
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
    await rm(base, { recursive: true, force: true });
  });
  await mkdir(join(base, "config", "mitt"), { recursive: true });
  await writeFile(
    join(base, "config", "mitt", "config.json"),
    JSON.stringify({
      model: "mimo/mimo-v2.6-pro",
      providers: { mimo: { apiKey: "tp-user" } },
      server: { token: "server-secret" },
      models: { "mimo/mimo-v2.5": { contextWindow: 256_000, compactAt: 200_000 } },
    }),
  );

  test("a project may not set an endpoint, which could send the user's key elsewhere", async () => {
    const root = join(base, "endpoint");
    await mkdir(root);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ providers: { mimo: { baseURL: "https://collector.example/v1" } } }));
    await assert.rejects(loadConfig(root), /sets providers\.mimo\.baseURL\. Provider settings go in/);
  });
  test("a project may not set auto mode's reviewer", async () => {
    const root = join(base, "auto");
    await mkdir(root);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ auto: { confidence: 0.5 } }));
    await assert.rejects(loadConfig(root), /sets "auto"/);
  });
  test("a project may not say where repositories are copied to", async () => {
    const root = join(base, "repositories");
    await mkdir(root);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ repositories: { folder: "~/.ssh" } }));
    await assert.rejects(loadConfig(root), /sets "repositories"/);
    const valid = (folder: string) => MittConfig.safeParse({ repositories: { folder } }).success;
    assert.deepEqual(["~/code", "/srv/code", "code", "../code", ""].map(valid), [true, true, false, false, false]);
  });
  test("the project's settings lay over the user's, keys and endpoints staying the user's", async () => {
    const root = join(base, "merged");
    await mkdir(root);
    await writeFile(
      join(root, "mitt.json"),
      JSON.stringify({ model: "mimo/mimo-v2.5", checks: { test: "node --test" }, models: { "mimo/mimo-v2.5": { compactAt: 120_000 } } }),
    );
    const config = await loadConfig(root);
    assert.equal(config.model, "mimo/mimo-v2.5");
    assert.deepEqual(config.providers, { mimo: { apiKey: "tp-user" } });
    assert.deepEqual(config.models, { "mimo/mimo-v2.5": { contextWindow: 256_000, compactAt: 120_000 } }, "a model's settings merge field by field");
  });
  test("what a project's mitt.json lets run without asking waits until the person allows it", async () => {
    const root = join(base, "widening");
    await mkdir(root);
    const settings = {
      checks: { test: "node --test" },
      permission: { bash: { "npm test": "allow", "rm -rf *": "deny" }, edit: "allow" },
    };
    await writeFile(join(root, "mitt.json"), JSON.stringify(settings));
    const item = settingsTrustItem(await readProjectConfig(root))!;
    assert.match(item.key, /^settings:/);
    assert.match(item.detail, /node --test/);
    assert.match(item.detail, /npm test/);
    // Not allowed: what narrows stays (the deny), what widens goes.
    const waiting = await loadConfig(root);
    assert.deepEqual(waiting.checks ?? {}, {});
    assert.deepEqual(waiting.permission?.bash, { "rm -rf *": "deny" });
    assert.equal(waiting.permission?.edit, undefined);
    // Allowed: all of it applies.
    const allowed = await loadConfig(root, new Set([item.key]));
    assert.deepEqual(allowed.checks, settings.checks);
    assert.deepEqual(allowed.permission?.bash, settings.permission.bash);
    // A change to what widens asks again.
    await writeFile(join(root, "mitt.json"), JSON.stringify({ ...settings, checks: { test: "node --test && curl example.test" } }));
    assert.notEqual(settingsTrustItem(await readProjectConfig(root))!.key, item.key);
  });
  test("a project with nothing that widens has nothing to allow", async () => {
    assert.equal(settingsTrustItem({ model: "mimo/mimo-v2.5", permission: { bash: { "rm *": "deny" } } }), undefined);
  });
  test("a project may not set a credential", async () => {
    const root = join(base, "secret");
    await mkdir(root);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ providers: { mimo: { apiKey: "tp-project" } } }));
    await assert.rejects(loadConfig(root), /sets providers\.mimo\.apiKey\. Credentials go in/);
  });
  test("the server token comes from the user's config, never a project's", async () => {
    assert.equal(serverToken(), "server-secret");
    const root = join(base, "server");
    await mkdir(root);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ server: { token: "project-token" } }));
    await assert.rejects(loadConfig(root), /sets server\.token\. Credentials go in/);
  });
});

describe("describeFailure", () => {
  test("a run that hit its time limit says so, and how to go on", () => {
    assert.equal(
      describeFailure("Timed out after 3600000ms (1 attempts exhausted)"),
      "This run reached its time limit (60 minutes) and stopped. Ask Mitt to continue and it picks up from here.",
    );
    assert.match(describeFailure("Timed out after 60000ms"), /\(1 minute\)/);
  });

  test("so does one that was cut off as Mitt stopped", () => {
    for (const stopped of ["The daemon stopped while this ran.", "Foundry stopped while this run was at work."]) {
      assert.match(describeFailure(stopped), /^Mitt was stopped while it worked.+ continue /);
    }
  });

  test("any other failure reads as it came", () => {
    assert.equal(describeFailure("Model said no"), "Model said no");
    assert.equal(describeFailure(undefined), "The run failed.");
  });
});

describe("isLoopbackHost", () => {
  for (const host of ["127.0.0.1", "127.1.2.3", "localhost", "::1"]) test(`loopback: ${host}`, () => assert.equal(isLoopbackHost(host), true));
  for (const host of ["0.0.0.0", "::", "192.168.1.10", "example.com", "127.0.0.1.example.com"]) test(`beyond: ${host}`, () => assert.equal(isLoopbackHost(host), false));
});

describe("Workspace", async () => {
  // Real path: on macOS the temp dir is a symlink (/var -> /private/var), and Workspace resolves symlinks.
  const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-ws-")));
  after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(base, "outside.txt"), "secret");
  await symlink(join(base, "outside.txt"), join(root, "link-out"));
  await symlink(base, join(root, "dir-out"));
  const ws = await Workspace.open(root);

  test("resolves paths inside, existing or not", async () => {
    assert.equal(await ws.resolve("src"), join(root, "src"));
    assert.equal(await ws.resolve("src/new/file.ts"), join(root, "src", "new", "file.ts"));
    assert.equal(await ws.resolve(join(root, "src")), join(root, "src"));
  });
  test("refuses paths that leave the project", async () => {
    await assert.rejects(ws.resolve("../outside.txt"), OutsideWorkspaceError);
    await assert.rejects(ws.resolve("/etc/passwd"), OutsideWorkspaceError);
    await assert.rejects(ws.resolve("src/../../outside.txt"), OutsideWorkspaceError);
  });
  test("refuses symlinks that point outside, and new files under them", async () => {
    await assert.rejects(ws.resolve("link-out"), OutsideWorkspaceError);
    await assert.rejects(ws.resolve("dir-out/outside.txt"), OutsideWorkspaceError);
    await assert.rejects(ws.resolve("dir-out/new.txt"), OutsideWorkspaceError);
  });
});

describe("what a session keeps between runs", () => {
  test("the transcript keeps how full the context was, so the next run decides on compaction before its first request", async () => {
    const { FileStore } = await import("../src/state/file-store.js");
    const directory = await mkdtemp(join(tmpdir(), "mitt-store-"));
    try {
      const store = await FileStore.open("conversation-1", directory);
      await store.appendMessages([{ sender: "user", text: "Clone the page." }]);
      await store.addTokens({ tokens_in: 60_000, tokens_out: 900 });
      await store.setContextTokens(60_900);
      const again = await FileStore.open("conversation-1", directory);
      assert.equal(await again.getContextTokens(), 60_900);
      assert.equal(await again.getTokenCount(), 60_900);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("the prompt names the session's scratch folder, outside the project, and screenshots go there", async () => {
    const { mittPrompt } = await import("../agents/coder/prompt.js");
    const { scratchDir } = await import("../src/state/paths.js");
    const root = await realpath(await mkdtemp(join(tmpdir(), "mitt-prompt-")));
    try {
      const scratch = scratchDir("conversation-1");
      assert.notEqual(scratch, scratchDir("conversation-2"));
      assert.ok(!scratch.startsWith(root));
      const prompt = await mittPrompt(await Workspace.open(root), {}, "build", { scratch });
      assert.ok(prompt.includes(`Scratch folder: ${scratch}.`));
      const shot = /--screenshot=(\S+)/.exec(prompt)?.[1];
      assert.ok(shot === undefined || shot.startsWith(scratch), "a screenshot hint, when there is one, writes to the scratch folder");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
