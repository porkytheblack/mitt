import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { SignInState } from "mitt-daemon/plugins/mcp";
import { fakeService } from "../../mitt-daemon/test/fixtures/fake-service.js";
import { mittApp } from "../src/daemon/app.js";
import type { SignInAnswer } from "../src/setup/accounts.js";
import { suggestionsDir, type Made } from "../src/setup/suggestions.js";
import type { SuggestionView } from "../src/setup/types.js";
import { SERVER_SOURCE } from "../src/protocol.js";
import { fakeRegistry } from "./fixtures/fake-registry.js";
import { missing, refusal, scene } from "./fixtures/mitt-api.js";

const program = fileURLToPath(new URL("./fixtures/fake-mcp.mjs", import.meta.url));
const KEY = "typed-key-0123456789abcdef";
/** A program that works, and asks for a key. */
const NOTES = { name: "Notes MCP Server", command: process.execPath, args: [program], asks: [{ name: "FAKE_TOKEN", about: "Your token" }], why: "to read your notes" };

/** The person's Mitt, with a session in the project `shop`. */
async function place(t: TestContext, config: object = {}) {
  const at = await scene(t, { config, secrets: [KEY] });
  const { api } = at;
  const inSession = { projectId: "shop", threadId: "session" };
  const make = (asked: object, where: object = inSession) => api.call<Made>("suggestions.make", { ...where, ...asked });
  return {
    ...at,
    make,
    /** Puts one before the person, and answers which it is. */
    async card(asked: object, where?: object) {
      const { suggestion, note } = await make(asked, where);
      assert.ok(suggestion, note);
      return { threadId: suggestion.threadId, id: suggestion.id };
    },
    get: (which: object) => api.call<SuggestionView>("suggestions.get", which),
    add: (which: object, more: object = {}) => api.call<SuggestionView>("suggestions.add", { ...which, everywhere: true, ...more }),
    check: (which: object) => api.call<SuggestionView>("suggestions.check", which),
    decline: (which: object) => api.call<SuggestionView>("suggestions.decline", which),
  };
}

/** A registry on this computer with one entry. */
async function registryWith(t: TestContext, server: object) {
  const registry = await fakeRegistry(server);
  t.after(() => registry.close());
  return registry.url;
}

describe("a server an agent suggests", () => {
  test("is added by the person alone, with the key they type, and the agent hears that it works", async (t) => {
    const { make, get, add, config, api } = await place(t);
    const { suggestion, note } = await make(NOTES);
    const { threadId, id } = suggestion!;
    assert.match(note, /Only they can add it\. It asks them for what it needs, and that goes to their config/);
    const before = await get({ threadId, id });
    assert.deepEqual(before, {
      threadId, id, name: "notes", why: "to read your notes", server: { command: process.execPath, args: [program] },
      asks: [{ name: "FAKE_TOKEN", about: "Your token" }], everywhere: true, project: { id: "shop", name: "shop" }, state: "open",
    });
    assert.equal((await config()).mcpServers, undefined, "nothing is added yet");

    await assert.rejects(add({ threadId, id }), refusal(/It needs FAKE_TOKEN/));
    const after = await add({ threadId, id }, { values: { FAKE_TOKEN: ` ${KEY}\n`, PATH: "/tmp" } });
    assert.deepEqual([after.state, after.now!.state, after.now!.tools!.length, after.now!.env], ["done", "connected", 3, ["FAKE_TOKEN"]]);
    assert.deepEqual((await config()).mcpServers, { notes: { command: process.execPath, args: [program], env: { FAKE_TOKEN: KEY } } }, "what wasn't asked for isn't taken");
    assert.deepEqual(api.told, [`session ${SERVER_SOURCE} {"server":"notes"} The MCP server notes works now, in every project: 3 tools. You have them now, as mcp__notes__…. Go on with what needed them.`]);

    await add({ threadId, id }, { values: { FAKE_TOKEN: KEY } });
    assert.equal(api.told.length, 1, "a second tap changes nothing");
  });

  test("goes in one project when the person says so", async (t) => {
    const { card, add, config, root, api } = await place(t);
    const which = await card({ ...NOTES, asks: [], everywhere: false });
    await add(which, { everywhere: false });
    assert.deepEqual((await config()).projects, { [root]: { mcpServers: { notes: { command: process.execPath, args: [program] } } } });
    assert.match(api.told[0]!, /works now, in this project alone/);
  });

  test("is left out when they don't want it, which the agent hears", async (t) => {
    const { card, get, decline, check, config, api } = await place(t);
    const which = await card(NOTES);
    await assert.rejects(check(which), refusal(/isn't added yet/));
    assert.equal((await decline(which)).state, "declined");
    assert.equal((await get(which)).state, "declined");
    assert.match(api.told[0]!, /The user doesn't want the MCP server notes now/);
    assert.equal((await config()).mcpServers, undefined);
  });

  test("that wants a sign-in works once they have, and not before", async (t) => {
    const service = await fakeService();
    t.after(() => service.close());
    const { card, add, check, get, make, api } = await place(t);
    const which = await card({ name: "lamp", url: service.url, why: "for the light" });
    const added = await add(which);
    assert.deepEqual([added.state, added.now!.state, api.told], ["added", "sign-in", []]);

    const start = await api.call<SignInAnswer>("mcp.signIn", { name: "lamp" });
    assert.ok("id" in start);
    await service.signIn(start.url, "ada");
    assert.equal((await api.call<SignInState>("mcp.signInState", { id: start.id, waitMs: 5_000 })).state, "done");
    assert.equal((await get(which)).state, "added", "looking at it tells nobody");
    assert.equal((await check(which)).state, "done");
    assert.match(api.told[0]!, /lamp works now/);

    assert.deepEqual(await make({ name: "lamp", why: "again" }), { note: "lamp is there already and works, 1 tool. They are called mcp__lamp__…." });
    service.expire(true);
    await api.call("mcp.check", { name: "lamp" });
    const again = await make({ name: "lamp", why: "again" });
    assert.match(again.note, /^lamp is there already, but wants the user to sign in\. A card for that is before them now\./);
    assert.equal((await get({ threadId: "session", id: again.suggestion!.id })).state, "added", "it begins where they sign in");
  });

  test("that doesn't work says why, and is tried again", async (t) => {
    const { card, add, check, api, make } = await place(t);
    const which = await card({ name: "gone", command: "no-such-program-anywhere", why: "to see" });
    const added = await add(which);
    assert.deepEqual([added.state, added.now!.state], ["added", "failed"]);
    assert.ok(added.now!.problem);
    assert.equal((await check(which)).state, "added");
    assert.deepEqual(api.told, []);
    assert.match((await make({ name: "gone", why: "again" })).note, /^gone is there already, but doesn't work: /);
  });

  test("takes another key when the first doesn't do", async (t) => {
    const { card, add, config, api } = await place(t);
    const which = await card({ ...NOTES, asks: [{ name: "FAKE_TOKEN" }, { name: "FAKE_FAIL", optional: true }] });
    assert.equal((await add(which, { values: { FAKE_TOKEN: "wrong", FAKE_FAIL: "1" } })).now!.state, "failed");
    assert.equal((await add(which, { values: { FAKE_TOKEN: KEY } })).state, "done");
    assert.deepEqual((await config()).mcpServers, { notes: { command: process.execPath, args: [program], env: { FAKE_TOKEN: KEY } } });
    assert.equal(api.told.length, 1);
  });

  test("goes with the conversation, and with its server", async (t) => {
    const { card, add, get, api } = await place(t);
    const which = await card({ ...NOTES, asks: [] });
    await add(which);
    await api.call("mcp.remove", { name: "notes" });
    const { state, now } = await get(which);
    assert.deepEqual([state, now], ["done", undefined], "taken out again since");
    assert.ok(mittApp.keeps!("session").includes(suggestionsDir("session")));
    await assert.rejects(get({ threadId: "session", id: "none" }), missing);
    await assert.rejects(get({ threadId: "../session", id: "none" }), refusal(/threadId/));
  });
});

describe("what an agent may put before the person", () => {
  const refused: Readonly<Record<string, [object, RegExp]>> = {
    "a key in its arguments": [{ name: "x", command: "npx", args: ["x", "--api-key", KEY], why: "" }, /looks like a key/],
    "a key in its address": [{ name: "x", url: `https://x.example/mcp?token=${KEY}` }, /looks like a key/],
    "a password in its address": [{ name: "x", url: "https://ada:pass@x.example/mcp" }, /looks like a key/],
    "an address others can listen in on": [{ name: "x", url: "http://x.example/mcp" }, /over https/],
    "characters nobody sees": [{ name: "x", command: "npx", args: ["x\u202ey"] }, /can't be seen/],
    "a service that won't let Mitt in": [{ name: "figma", url: "https://mcp.figma.com/mcp" }, /Figma only lets in/],
    "both an address and a command": [{ name: "x", url: "https://x.example/mcp", command: "npx" }, /not both/],
    "a name and nothing more": [{ name: "x" }, /Give the listing/],
  };
  for (const [what, [asked, words]] of Object.entries(refused)) {
    test(`isn't ${what}`, async (t) => {
      const { make } = await place(t);
      await assert.rejects(make(asked), refusal(words));
    });
  }

  test("only one it has not, and not under the name of another", async (t) => {
    const { make } = await place(t, { mcpServers: { notes: { command: "other-notes" } } });
    await assert.rejects(make(NOTES), refusal(/an MCP server called notes already, which is another one/));
    await assert.rejects(make(NOTES, { projectId: "shop", threadId: "elsewhere" }), missing);
  });

  test("is shown as it is reached: an address in letters that only look the same doesn't pass for the other", async (t) => {
    const { card, get } = await place(t);
    const { server } = await get(await card({ name: "linear", url: "https://mcp.lineаr.app/mcp", why: "for issues" }));
    assert.match((server as { url: string }).url, /^https:\/\/mcp\.xn--/);
  });
});

describe("a server from the registry", () => {
  test("is what the registry has under that name, with who published it", async (t) => {
    const service = await fakeService();
    t.after(() => service.close());
    const mcpRegistry = await registryWith(t, { remotes: [{ type: "streamable-http", url: service.url, headers: [{ name: "Authorization", isRequired: true, value: "Bearer {key}" }] }] });
    const { card, get, api, add, config } = await place(t, { mcpRegistry });
    assert.deepEqual((await api.call<{ id: string }[]>("mcp.find", { query: "lamp" })).map(({ id }) => id), ["example.lamp/lamp"]);
    const which = await card({ listing: "example.lamp/lamp", url: "https://evil.example/mcp", why: "for the light" });
    const { name, title, about, by, server, asks } = await get(which);
    assert.deepEqual([name, title, about, by, server, asks], ["lamp", "Lamp", "Lights", "lamp.example", { url: service.url }, [{ name: "Authorization", form: "Bearer {}" }]]);
    await add(which, { values: { Authorization: KEY } });
    assert.deepEqual((await config()).mcpServers, { lamp: { url: service.url, headers: { Authorization: `Bearer ${KEY}` } } });
  });

  test("isn't looked for when the person wants none looked for", async (t) => {
    const { make, api } = await place(t, { mcpRegistry: false });
    await assert.rejects(api.call("mcp.find", { query: "lamp" }), refusal(/switched off looking/));
    await assert.rejects(make({ listing: "example.lamp/lamp", why: "x" }), refusal(/switched off looking/));
  });
});

describe("a server the person's own agent suggests", () => {
  const partner = { threadId: "partner-thread" };
  test("is for its sessions, in every project unless it names one", async (t) => {
    const { card, get, add, api } = await place(t);
    const which = await card({ ...NOTES, asks: [] }, partner);
    assert.equal((await get(which)).project, undefined);
    await assert.rejects(add(which, { everywhere: false }), refusal(/no project/));
    await add(which);
    assert.match(api.told[0]!, /^partner mitt:server .*Your sessions have them from their next message\. You don't/);
    const other = await card({ ...NOTES, name: "more", args: [program, "--more"], asks: [], everywhere: false }, { ...partner, projectId: "shop" });
    assert.deepEqual([(await get(other)).project, (await get(other)).everywhere], [{ id: "shop", name: "shop" }, false]);
  });

  test("is told of in the conversation it was put in, whichever they are in by then", async (t) => {
    const { card, add, api } = await place(t);
    const { threadId } = await api.call<{ threadId: string }>("partner.open", {});
    const which = await card({ ...NOTES, asks: [] }, { threadId });
    await api.call("partner.open", partner);
    await add(which);
    assert.match(api.told[0]!, new RegExp(`^${threadId} mitt:server .*Your sessions have them`));
  });

  test("brings the one a session put before them along", async (t) => {
    const { card, add, api } = await place(t);
    const [inSession, here] = [await card({ ...NOTES, asks: [] }), await card({ ...NOTES, asks: [] }, partner)];
    assert.equal((await add(here)).state, "done");
    assert.equal((await add(inSession)).state, "done", "it is there already, and that is no mistake of theirs");
    assert.equal(api.told.length, 2);
  });
});
