import assert from "node:assert/strict";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { mittApp } from "../src/daemon/app.js";
import { machineLimits } from "../src/project/sandboxes.js";
import type { ConfigView } from "../src/project/user-config.js";
import type { PermissionsView } from "../src/setup/types.js";
import { missing, refusal, scene } from "./fixtures/mitt-api.js";

const SEARCH_KEY = "BSA-search-key-0123456789";
const X_TOKEN = "x-bearer-token-0123456789";
const MODEL_KEY = "tp-model-key-0123456789";

describe("permissions", () => {
  test("without rules an edit runs, and nothing is listed", async (t) => {
    const { api } = await scene(t);
    assert.deepEqual(await api.call("permissions.get"), { edit: { decision: "allow" }, commands: [] });
    await assert.rejects(api.call("permissions.get", { projectId: "gone" }), missing);
  });

  test("lists each rule with where it is from, and which of the project's still wait", async (t) => {
    const { api } = await scene(t, {
      config: { permission: { edit: "ask", bash: { "git push *": "ask", "rm *": "deny" } } },
      project: { "mitt.json": JSON.stringify({ permission: { bash: { "pnpm test": "allow", "curl *": "deny" } } }) },
    });
    api.project("shop").settings = { allowedCommands: ["make *"] };
    const mine = await api.call<PermissionsView>("permissions.get");
    assert.deepEqual(mine, {
      edit: { decision: "ask", set: "user" },
      commands: [{ pattern: "git push *", decision: "ask", from: "user", removable: true }, { pattern: "rm *", decision: "deny", from: "user", removable: true }],
    });
    const look = () => api.call<PermissionsView>("permissions.get", { projectId: "shop" });
    assert.deepEqual((await look()).commands, [
      { pattern: "make *", decision: "allow", from: "here", removable: true },
      { pattern: "pnpm test", decision: "allow", from: "mitt.json", removable: false, waiting: true },
      { pattern: "curl *", decision: "deny", from: "mitt.json", removable: false },
      { pattern: "git push *", decision: "ask", from: "user", removable: false },
      { pattern: "rm *", decision: "deny", from: "user", removable: false },
    ]);
    api.project("shop").trusted = (await mittApp.trustItems!(await api.instance("shop"))).map((item) => item.key);
    assert.ok((await look()).commands.every((rule) => !rule.waiting));
  });

  test("with a project, an allow is only for it, and is all that can be taken away there", async (t) => {
    const { api, config } = await scene(t, { config: { permission: { bash: { "rm *": "deny" } } } });
    const set = (command: object) => api.call<PermissionsView>("permissions.set", { projectId: "shop", command });
    const after = await set({ pattern: "make *", decision: "allow" });
    assert.deepEqual(after.commands[0], { pattern: "make *", decision: "allow", from: "here", removable: true });
    assert.deepEqual([api.project("shop").settings, api.project("other").settings], [{ allowedCommands: ["make *"] }, {}]);
    await set({ pattern: "rm *", decision: null });
    assert.deepEqual((await config()).permission, { bash: { "rm *": "deny" } }, "the person's own rule isn't the project's to drop");
    await set({ pattern: "make *", decision: null });
    assert.deepEqual(api.project("shop").settings, {});
    // Every command at once, or one that is refused elsewhere, is not what "always allow" is for.
    await assert.rejects(set({ pattern: "*", decision: "allow" }), refusal(/would allow every command/));
    await assert.rejects(set({ pattern: " * ? ", decision: "allow" }), refusal(/would allow every command/));
    await assert.rejects(set({ pattern: "rm *", decision: "allow" }), refusal(/is refused by your config/));
  });

  test("anything else is the person's config, whichever page it is set from", async (t) => {
    const { api, config } = await scene(t, { config: { model: "mimo/mimo-v2.5" } });
    await api.call("permissions.set", { projectId: "shop", command: { pattern: "git push *", decision: "ask" } });
    await api.call("permissions.set", { command: { pattern: "pnpm test", decision: "allow" } });
    const { edit } = await api.call<PermissionsView>("permissions.set", { edit: "ask" });
    assert.deepEqual(edit, { decision: "ask", set: "user" });
    assert.deepEqual((await config()).permission, { bash: { "git push *": "ask", "pnpm test": "allow" }, edit: "ask" });
    for (const pattern of ["git push *", "pnpm test"]) await api.call("permissions.set", { command: { pattern, decision: null } });
    assert.deepEqual(await api.call("permissions.set", { edit: null }), { edit: { decision: "allow" }, commands: [] });
    assert.deepEqual([(await config()).permission, (await config()).model], [undefined, "mimo/mimo-v2.5"]);
    await assert.rejects(api.call("permissions.set", { edit: "maybe" }), refusal(/edit/));
    await assert.rejects(api.call("permissions.set", { command: { pattern: "x".repeat(201), decision: "ask" } }), refusal(/pattern/));
  });
});

describe("config.get and config.set", () => {
  const set = (api: Awaited<ReturnType<typeof scene>>["api"], change: object) => api.call<ConfigView>("config.set", change);

  test("the browser: on until it is switched off, which keeps the rest", async (t) => {
    const { api, config } = await scene(t);
    const { browser } = await api.call<ConfigView>("config.get");
    assert.deepEqual([browser.on, browser.headless, browser.idleMinutes, browser.executable], [true, true, 30, undefined]);
    await set(api, { browser: { idleMinutes: 5, headless: false, executable: process.execPath } });
    const off = (await set(api, { browser: { on: false } })).browser;
    assert.deepEqual([off.on, off.headless, off.idleMinutes, off.executable], [false, false, 5, process.execPath]);
    await set(api, { browser: { on: true, headless: null, idleMinutes: null, executable: null } });
    assert.equal((await config()).browser, undefined);
    await assert.rejects(set(api, { browser: { executable: "/nowhere/chrome" } }), refusal(/isn't a program on this computer/));
    await assert.rejects(set(api, { browser: { idleMinutes: 0 } }), refusal(/idleMinutes/));
  });

  test("sandboxes: what is set holds over the defaults, until it is put back", async (t) => {
    const { api, config } = await scene(t);
    const defaults = { atOnce: 2, idleMinutes: 10, keepDays: 7, network: ["*"] };
    assert.deepEqual((await api.call<ConfigView>("config.get")).sandboxes, { docker: defaults });
    await set(api, { sandboxes: { docker: { atOnce: 4, memoryGb: 6, image: " node:24 " } } });
    const { sandboxes } = await set(api, { sandboxes: { docker: { idleMinutes: 5, memoryGb: null } } });
    assert.deepEqual(sandboxes, { docker: { ...defaults, atOnce: 4, idleMinutes: 5, image: "node:24" } });
    const kept = (await config()).sandboxes;
    assert.deepEqual(kept, { docker: { atOnce: 4, idleMinutes: 5, image: "node:24" } });
    assert.deepEqual(machineLimits(kept, "docker"), { atOnce: 4, idleMs: 5 * 60_000, keepMs: 7 * 24 * 60 * 60_000 });
    assert.deepEqual(machineLimits(undefined, "docker"), machineLimits({}, "elsewhere"));
    await set(api, { sandboxes: { docker: { atOnce: null, idleMinutes: null, image: null } } });
    assert.equal((await config()).sandboxes, undefined);
    for (const docker of [{ atOnce: 0 }, { atOnce: 1.5 }, { keepDays: 0 }, { cpus: 0 }, { image: "" }]) {
      await assert.rejects(set(api, { sandboxes: { docker } }), refusal(new RegExp(Object.keys(docker)[0]!)));
    }
    await assert.rejects(set(api, { sandboxes: { docker: { mounts: ["/"] } } }), refusal(/mounts/));

    const network = ["registry.npmjs.org", "*.debian.org", "nas.local"];
    assert.deepEqual((await set(api, { sandboxes: { docker: { network } } })).sandboxes.docker.network, network);
    assert.deepEqual((await set(api, { sandboxes: { docker: { network: [] } } })).sandboxes.docker.network, []);
    assert.deepEqual((await set(api, { sandboxes: { docker: { network: null } } })).sandboxes.docker.network, ["*"]);
    for (const host of ["https://example.com", "example.com:443", "*.", "**", ""]) await assert.rejects(set(api, { sandboxes: { docker: { network: [host] } } }), refusal(new RegExp(`^${JSON.stringify(host).replace(/[*.]/g, "\\$&")} is not a host: write [^→]*$`)), host);
  });

  test("web services: a key is kept until another is given, and never sent back", async (t) => {
    const { api, config } = await scene(t, { secrets: [SEARCH_KEY, X_TOKEN] });
    assert.deepEqual((await api.call<ConfigView>("config.get")).web, { hosts: [], services: [] });
    await assert.rejects(set(api, { web: { services: { brave: {} } } }), refusal(/needs apiKey/));
    const { web } = await set(api, { web: { services: { brave: { apiKey: SEARCH_KEY }, x: { apiKey: X_TOKEN, posts: 20 } } } });
    assert.deepEqual(web, { hosts: [], search: "brave", services: [{ id: "brave", name: "Brave" }, { id: "x", name: "X", posts: 20 }] });
    await set(api, { web: { hosts: ["docs.python.org"], services: { brave: {}, x: { posts: null } } } });
    assert.deepEqual((await config()).web, { services: { brave: { apiKey: SEARCH_KEY }, x: { apiKey: X_TOKEN } }, allow: ["docs.python.org"] });
    assert.deepEqual((await set(api, { web: { services: { brave: null, x: null } } })).web, { hosts: ["docs.python.org"], services: [] });
    assert.deepEqual((await config()).web, { allow: ["docs.python.org"] });
  });

  test("SearXNG takes the address of the person's own instance, and no key", async (t) => {
    const { api } = await scene(t);
    for (const url of [undefined, "", "localhost:8888"]) await assert.rejects(set(api, { web: { services: { searxng: { url } } } }), refusal(/SearXNG needs url/));
    const { web } = await set(api, { web: { services: { searxng: { url: "http://localhost:8888" } } } });
    assert.deepEqual(web.services, [{ id: "searxng", name: "SearXNG", url: "http://localhost:8888" }]);
    await assert.rejects(set(api, { web: { hosts: ["https://docs.python.org/3"] } }), refusal(/docs\.python\.org/));
  });

  test("where a service with a key answers is only the config file's to say", async (t) => {
    const { api } = await scene(t, { config: { web: { services: { exa: { apiKey: SEARCH_KEY } } } }, secrets: [SEARCH_KEY] });
    await assert.rejects(set(api, { web: { services: { exa: { baseURL: "https://elsewhere.example" } } } }), refusal(/baseURL/));
    await assert.rejects(set(api, { web: { services: { exa: { url: "https://elsewhere.example" } } } }), refusal(/url/));
  });

  test("a config from before keeps working, and the old file stays beside the new one", async (t) => {
    const old = { web: { search: { provider: "tavily", apiKey: SEARCH_KEY } } };
    const { api, config, mine } = await scene(t, { secrets: [SEARCH_KEY], config: old });
    assert.deepEqual((await api.call<ConfigView>("config.get")).web, { hosts: [], search: "tavily", services: [{ id: "tavily", name: "Tavily" }] });
    assert.deepEqual(await config(), old, "reading it changes nothing");
    await set(api, { thinking: "low" });
    assert.deepEqual(await config(), { version: 2, web: { search: "tavily", services: { tavily: { apiKey: SEARCH_KEY } } }, thinking: "low" });
    const kept = join(mine, "config.json.v1.bak");
    assert.deepEqual(JSON.parse(await readFile(kept, "utf8")), old);
    assert.equal((await stat(kept)).mode & 0o777, 0o600);
  });

  test("no key or endpoint password in any answer, the last characters of a model's key apart", async (t) => {
    const { api } = await scene(t, { secrets: [MODEL_KEY, SEARCH_KEY], config: { providers: { mimo: { apiKey: MODEL_KEY } }, web: { services: { tavily: { apiKey: SEARCH_KEY } } } } });
    const { providers, web } = await api.call<ConfigView>("config.get");
    assert.equal(providers.find(({ id }) => id === "mimo")!.keySet, true);
    assert.deepEqual(web.services, [{ id: "tavily", name: "Tavily" }]);
    await set(api, { thinking: "high" });
  });

  test("calls: which service, its voice, and what thinks where the service doesn't", async (t) => {
    const { api, config } = await scene(t, { secrets: [MODEL_KEY], config: { providers: { elevenlabs: { apiKey: MODEL_KEY } } } });
    const { voice } = await set(api, { voice: { use: "elevenlabs", voices: { elevenlabs: "Ann", gemini: "Puck" }, model: "gemini/gemini-3.6-flash" } });
    assert.deepEqual([voice.use, voice.services.find(({ id }) => id === "elevenlabs")!.voice], ["elevenlabs", "Ann"]);
    assert.match(voice.modelProblem!, /gemini/i, "there is no key for that model");
    await set(api, { voice: { voices: { gemini: null }, model: null } });
    assert.deepEqual((await config()).voice, { use: "elevenlabs", voices: { elevenlabs: "Ann" } });
    await set(api, { voice: { use: null, voices: { elevenlabs: null } } });
    assert.equal((await config()).voice, undefined);
    for (const [wrong, words] of [[{ use: "somebody" }, /use/], [{ voices: { somebody: "Ann" } }, /somebody/], [{ apiKey: "k" }, /apiKey/]] as const) await assert.rejects(set(api, { voice: wrong }), refusal(words));
  });

  test("a config that can't be read is said so, without quoting it, and never written over", async (t) => {
    const { api, mine } = await scene(t, { secrets: [MODEL_KEY], config: {} });
    const file = join(mine, "config.json");
    await writeFile(file, `{ "providers": { "mimo": { "apiKey": "${MODEL_KEY}" } } oops`);
    await assert.rejects(api.call("config.get"), refusal(/isn't valid JSON/));
    await assert.rejects(set(api, { thinking: "high" }), refusal(/isn't valid JSON/));
    await assert.rejects(api.call("setup.get"), refusal(/isn't valid JSON/));
    await assert.rejects(api.call("permissions.set", { edit: "ask" }), refusal(/isn't valid JSON/));
  });

  test("the file stays the person's alone", async (t) => {
    const { api, mine } = await scene(t, { config: { providers: { mimo: { apiKey: MODEL_KEY } } } });
    await chmod(join(mine, "config.json"), 0o644);
    await set(api, { thinking: "low" });
    assert.equal((await stat(join(mine, "config.json"))).mode & 0o777, 0o600);
  });
});
