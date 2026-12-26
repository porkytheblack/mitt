import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalogue, mcpTrustItems } from "../src/project/plugins.js";
import { readUserConfig } from "../src/project/config.js";
import { mittApp } from "../src/daemon/app.js";
import type { ServerView, Setup } from "../src/setup/types.js";
import { missing, refusal, scene, type MittApi } from "./fixtures/mitt-api.js";

const fixture = fileURLToPath(new URL("./fixtures/fake-mcp.mjs", import.meta.url));

const TOKEN = "env-token-0123456789abcdef";
const ARG_KEY = "arg-key-0123456789abcdef";
const HEADER = "Bearer header-token-0123456789";
const PASSWORD = "url-password-0123456789";
const secrets = [TOKEN, ARG_KEY, "header-token-0123456789", PASSWORD];

/** The fake server, as a client writes it. */
const fake = (more: { args?: string[]; env?: Record<string, string | true> } = {}) => ({
  command: process.execPath,
  args: [fixture, ...(more.args ?? [])],
  env: { FAKE_TOKEN: TOKEN, ...more.env },
});

const server = (setup: Setup, id: string): ServerView => {
  const found = setup.servers.find((item) => item.id === id);
  assert.ok(found, `no ${id} among ${setup.servers.map((item) => item.id).join(", ")}`);
  return found;
};
const save = (api: MittApi, params: object) => api.call<Setup>("mcp.save", params);
const check = (api: MittApi, name: string, projectId?: string) => api.call<ServerView>("mcp.check", { projectId, name });
const permit = (api: MittApi, params: object) => api.call<ServerView>("mcp.permit", params);
/** What each tool does when the agent calls it, and who said so. */
const decisions = (view: ServerView) => Object.fromEntries(view.tools!.map((tool) => [tool.name, tool.set ? `${tool.decision} (${tool.set})` : tool.decision]));

describe("mcp.save", () => {
  test("a server for everywhere is in the person's config, and shows no value it was given", async (t) => {
    const { api, config, mine } = await scene(t, { secrets, config: { model: "mimo/mimo-v2.5" } });
    const setup = await save(api, { name: "notes", server: fake({ args: ["--api-key", ARG_KEY, `--token=${ARG_KEY}`, "--verbose"] }) });
    const view = server(setup, "server/user/notes");
    assert.deepEqual([view.transport, view.command, view.args, view.env], ["stdio", process.execPath, [fixture, "--api-key", "[redacted]", "--token=[redacted]", "--verbose"], ["FAKE_TOKEN"]]);
    assert.deepEqual([view.origin, view.editable, view.allowed, view.state, view.path], ["user", true, true, "idle", join(mine, "config.json")]);
    assert.deepEqual(await config(), { version: (await config()).version, model: "mimo/mimo-v2.5", mcpServers: { notes: { ...fake(), args: [fixture, "--api-key", ARG_KEY, `--token=${ARG_KEY}`, "--verbose"] } } });
  });

  test("a key inside a line for a shell, or in JSON, is masked too, and stays when the rest is saved again", async (t) => {
    const { api, config } = await scene(t, { secrets });
    const line = `export API_KEY=${ARG_KEY}; exec notes --config '{"token":"${TOKEN}"}'`;
    const { command, args } = server(await save(api, { name: "notes", server: { command: "bash", args: ["-c", line] } }), "server/user/notes");
    assert.deepEqual(args, ["-c", `export API_KEY=[redacted]; exec notes --config '{"token":"[redacted]"}'`]);
    await save(api, { name: "notes", server: { command, args: [...args!, "--more"] }, replace: "notes" });
    assert.deepEqual((await config()).mcpServers, { notes: { command: "bash", args: ["-c", line, "--more"] } });
  });

  test("a whole line written as the command can't start, and the reason doesn't say its key", async (t) => {
    const { api, config } = await scene(t, { secrets });
    const command = `no-such-server --api-key ${ARG_KEY}`;
    const shown = server(await save(api, { name: "notes", server: { command } }), "server/user/notes").command;
    assert.equal(shown, "no-such-server --api-key [redacted]");
    const failed = await check(api, "notes");
    assert.equal(failed.state, "failed");
    assert.match(failed.problem!, /no-such-server --api-key \[redacted\]/);
    await save(api, { name: "notes", server: { command: shown, args: ["x"] }, replace: "notes" });
    assert.deepEqual((await config()).mcpServers, { notes: { command, args: ["x"] } });
  });

  test("an http server shows its address without what is secret in it, and its headers' names", async (t) => {
    const { api } = await scene(t, { secrets });
    const setup = await save(api, { name: "remote", server: { url: `https://me:${PASSWORD}@example.test/mcp?token=${ARG_KEY}&team=web`, headers: { Authorization: HEADER } } });
    const view = server(setup, "server/user/remote");
    assert.deepEqual([view.transport, view.url, view.headers], ["http", "https://me:[redacted]@example.test/mcp?token=[redacted]&team=web", ["Authorization"]]);
    for (const url of ["example.test/mcp", "ftp://example.test", "https://"]) await assert.rejects(save(api, { name: "bad", server: { url } }), refusal(/whole address/));
  });

  test("one for a project is there and nowhere else, needs no allowing, and is never written into the repository", async (t) => {
    const { api, config, root, dir } = await scene(t, { secrets });
    const setup = await save(api, { projectId: "shop", name: "db", server: fake() });
    const view = server(setup, "server/project/db");
    assert.deepEqual([view.origin, view.editable, view.allowed, view.trustKey, view.state], ["project", true, true, undefined, "idle"]);
    assert.deepEqual((await config()).projects, { [root]: { mcpServers: { db: fake() } } });
    assert.deepEqual(await readdir(root), [], "the project is shared, and the server may carry keys");
    assert.deepEqual((await api.call<Setup>("setup.get", { projectId: "other" })).servers, []);
    assert.deepEqual((await api.call<Setup>("setup.get")).servers, []);
    // Nor does it wait in the trust list; and a worktree of the project has it too.
    assert.deepEqual(await mittApp.trustItems!(await api.instance("shop")), []);
    const worktree = await loadCatalogue(join(dir, "other"), await readUserConfig(), { project: root });
    assert.deepEqual([worktree.mcp.map(({ name }) => name), mcpTrustItems(worktree)], [["db"], []]);
  });

  test("values and masks sent back as they were shown stay what they were", async (t) => {
    const { api, config } = await scene(t, { secrets });
    const first = await save(api, { name: "notes", server: fake({ args: ["--api-key", ARG_KEY], env: { MODE: "old" } }) });
    const { args, command } = server(first, "server/user/notes");
    await save(api, { name: "notes", server: { command, args: [...args!, "--more"], env: { FAKE_TOKEN: true, MODE: "new" } }, replace: "notes" });
    assert.deepEqual((await config()).mcpServers, { notes: { command, args: [fixture, "--api-key", ARG_KEY, "--more"], env: { FAKE_TOKEN: TOKEN, MODE: "new" } } });
    // Leaving one out takes it away.
    await save(api, { name: "notes", server: { command, args: [fixture] }, replace: "notes" });
    assert.deepEqual((await config()).mcpServers, { notes: { command, args: [fixture] } });
    await assert.rejects(save(api, { name: "notes", server: { command, env: { FAKE_TOKEN: true } }, replace: "notes" }), refusal(/FAKE_TOKEN has no value yet/));
    await assert.rejects(save(api, { name: "new", server: { command, args: ["--key", "[redacted]"] } }), refusal(/can't tell which value/));
  });

  test("a new name takes what was decided about the server along", async (t) => {
    const { api, config } = await scene(t, { secrets });
    await save(api, { name: "notes", server: fake() });
    await permit(api, { server: "notes", tool: "echo", decision: "deny" });
    await permit(api, { projectId: "shop", server: "notes", tool: "peek", decision: "ask" });
    await api.call("setup.toggle", { id: "server/user/notes", on: false });
    const setup = await save(api, { projectId: "shop", name: "memos", server: fake(), replace: "notes" });
    assert.deepEqual(setup.servers.map((item) => [item.id, item.on]), [["server/user/memos", false]], "still the person's, for every project, and still off");
    const { permission, off } = await config();
    assert.deepEqual([permission, off], [{ mcp: { memos: { echo: "deny" } } }, { servers: ["memos"] }]);
    assert.deepEqual(api.project("shop").settings, { mcpPermissions: { memos: { peek: "ask" } } });
  });

  test("a name must be one its tools can carry, and nobody else's", async (t) => {
    const { api } = await scene(t, { secrets, project: { ".mcp.json": JSON.stringify({ mcpServers: { docs: { command: "node" } } }) } });
    for (const name of ["", "my server", "a__b", "_a", "a_", "../x", "a/b", "é", "a".repeat(65)]) await assert.rejects(save(api, { name, server: fake() }), refusal(/can't be a server's name/), name);
    await save(api, { name: "notes", server: fake() });
    await assert.rejects(save(api, { name: "notes", server: fake() }), refusal(/already have an MCP server called notes/));
    await assert.rejects(save(api, { name: "x", server: { command: "node", url: "https://example.test" } }), refusal(/A server is/));
    await assert.rejects(save(api, { name: "x", server: { command: "node", env: { A: false } } }), refusal(/A server is/));
    await assert.rejects(save(api, { name: "y", server: fake(), replace: "nothing" }), missing);
    // The project's own file is only ever read.
    await assert.rejects(save(api, { projectId: "shop", name: "docs", server: fake(), replace: "docs" }), refusal(/is defined in .*\.mcp\.json/));
    await assert.rejects(api.call("mcp.remove", { projectId: "shop", name: "docs" }), refusal(/is defined in .*\.mcp\.json/));
    // The person may put one of theirs in its place.
    const setup = await save(api, { projectId: "shop", name: "docs", server: fake() });
    assert.deepEqual(setup.servers.filter((item) => item.name === "docs").map((item) => [item.editable, item.shadowed]), [[true, undefined], [false, true]]);
  });
});

describe("mcp.remove", () => {
  test("takes the server out with what was decided about it, for the project first", async (t) => {
    const { api, config } = await scene(t, { secrets });
    await save(api, { name: "notes", server: fake() });
    await save(api, { projectId: "shop", name: "notes", server: fake({ args: ["--here"] }) });
    await permit(api, { projectId: "shop", server: "notes", decision: "allow" });
    await permit(api, { server: "notes", decision: "ask" });
    const setup = await api.call<Setup>("mcp.remove", { projectId: "shop", name: "notes" });
    assert.deepEqual(setup.servers.map((item) => item.id), ["server/user/notes"]);
    assert.deepEqual([api.project("shop").settings, (await config()).projects], [{}, undefined]);
    assert.deepEqual((await config()).permission, { mcp: { notes: "ask" } }, "what was decided for the other one stays");
    await api.call("mcp.remove", { projectId: "shop", name: "notes" });
    assert.deepEqual([(await config()).mcpServers, (await config()).permission], [undefined, undefined]);
    await assert.rejects(api.call("mcp.remove", { name: "notes" }), missing);
  });
});

describe("mcp.check", () => {
  test("connects the server and answers its tools, with what each does", async (t) => {
    const { api, open } = await scene(t, { secrets });
    const setup = await save(api, { name: "notes", server: fake() });
    assert.equal(server(setup, "server/user/notes").tools, undefined, "nobody has asked it yet");
    const view = await check(api, "notes");
    assert.deepEqual([view.id, view.state, view.problem], ["server/user/notes", "connected", undefined]);
    assert.deepEqual(view.tools, [
      { name: "peek", description: "Says what token this server was started with.", readOnly: true, decision: "allow" },
      { name: "echo", description: "Echoes the text back.", readOnly: false, decision: "ask" },
      { name: "drop_all", description: "Drops everything [redacted] can reach.", readOnly: false, destructive: true, decision: "ask" },
    ]);
    // What it said is kept on disk: the daemon started again knows it without starting the server.
    await api.stop();
    const again = await open();
    t.after(() => again.stop());
    const known = server(await again.call<Setup>("setup.get", { projectId: "shop" }), "server/user/notes");
    assert.deepEqual([known.state, known.tools], ["idle", view.tools]);
  });

  test("a server that fails is an answer, with the reason and none of its secrets", async (t) => {
    const { api } = await scene(t, { secrets });
    await save(api, { name: "broken", server: fake({ args: ["--api-key", ARG_KEY], env: { FAKE_FAIL: "1" } }) });
    await save(api, { name: "nothing", server: { command: "/nowhere/at/all" } });
    const broken = await check(api, "broken");
    assert.equal(broken.state, "failed");
    assert.match(broken.problem!, /Bad credentials \(token \[redacted\], --api-key \[redacted\]\)/);
    assert.equal((await check(api, "nothing")).state, "failed");
    assert.equal(server(await api.call<Setup>("setup.get"), "server/user/broken").state, "failed", "until it is asked again");
    await assert.rejects(check(api, "no-such"), missing);
  });

  test("the project's own isn't started before the person allows it, nor one that is off", async (t) => {
    const { api, dir, root } = await scene(t, { secrets });
    const starts = join(dir, "starts");
    await writeFile(starts, "");
    const started = async () => (await readFile(starts, "utf8")).split("\n").length - 1;
    await writeFile(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { docs: fake({ env: { FAKE_STARTS: starts } }) } }));
    const waiting = await check(api, "docs", "shop");
    assert.deepEqual([waiting.state, waiting.allowed, await started()], ["waiting", false, 0]);
    api.project("shop").trusted = [waiting.trustKey!];
    assert.deepEqual([(await check(api, "docs", "shop")).state, await started()], ["connected", 1]);

    await save(api, { name: "notes", server: fake({ env: { FAKE_STARTS: starts } }) });
    await api.call("setup.toggle", { projectId: "shop", id: "server/user/notes", on: false });
    assert.deepEqual([(await check(api, "notes", "shop")).state, await started()], ["off", 1]);
  });
});

describe("mcp.permit", () => {
  test("a choice for one project holds there; one for everywhere, everywhere else", async (t) => {
    const { api, config } = await scene(t, { secrets });
    await save(api, { name: "notes", server: fake() });
    await check(api, "notes");
    assert.deepEqual(decisions(await permit(api, { server: "notes", tool: "echo", decision: "deny" })), { peek: "allow", echo: "deny (user)", drop_all: "ask" });
    assert.deepEqual((await config()).permission, { mcp: { notes: { echo: "deny" } } });
    assert.deepEqual(decisions(await permit(api, { projectId: "shop", server: "notes", tool: "drop_all", decision: "allow" })), { peek: "allow", echo: "deny (user)", drop_all: "allow (project)" });
    assert.deepEqual(api.project("shop").settings, { mcpPermissions: { notes: { drop_all: "allow" } } });
    const elsewhere = server(await api.call<Setup>("setup.get", { projectId: "other" }), "server/user/notes");
    assert.deepEqual(decisions(elsewhere), { peek: "allow", echo: "deny (user)", drop_all: "ask" });
  });

  test("for the whole server, with its tools' own choices kept; null puts the default back", async (t) => {
    const { api } = await scene(t, { secrets });
    await save(api, { name: "notes", server: fake() });
    await check(api, "notes");
    await permit(api, { projectId: "shop", server: "notes", tool: "drop_all", decision: "deny" });
    const all = await permit(api, { projectId: "shop", server: "notes", decision: "allow" });
    assert.deepEqual([all.decision, decisions(all)], ["allow", { peek: "allow (project)", echo: "allow (project)", drop_all: "deny (project)" }]);
    const none = await permit(api, { projectId: "shop", server: "notes", decision: null });
    assert.deepEqual([none.decision, decisions(none)], [undefined, { peek: "allow", echo: "ask", drop_all: "deny (project)" }]);
    await permit(api, { projectId: "shop", server: "notes", tool: "drop_all", decision: null });
    assert.deepEqual(api.project("shop").settings, {});
  });

  test("a change that would make no difference is refused, and says who decides", async (t) => {
    const { api, root } = await scene(t, { secrets });
    await writeFile(join(root, "mitt.json"), JSON.stringify({ permission: { mcp: { notes: { drop_all: "deny" } } } }));
    await save(api, { name: "notes", server: fake() });
    await permit(api, { server: "notes", tool: "echo", decision: "deny" });
    await assert.rejects(permit(api, { projectId: "shop", server: "notes", tool: "drop_all", decision: "allow" }), refusal(/refused by this project's mitt\.json/));
    await assert.rejects(permit(api, { projectId: "shop", server: "notes", tool: "echo", decision: "allow" }), refusal(/refused by your own config, for every project/));
    await assert.rejects(permit(api, { projectId: "shop", server: "notes", tool: "echo", decision: null }), refusal(/follows your own config/));
    assert.deepEqual(api.project("shop").settings, {});
    // Nor is a pattern taken for a tool's name, nor a server that isn't there.
    await assert.rejects(permit(api, { server: "notes", tool: "*", decision: "allow" }), refusal(/name of one tool/));
    await assert.rejects(permit(api, { server: "gone", tool: "x", decision: "allow" }), missing);
  });

  test("a project's own allow waits for the person, and its refusal doesn't", async (t) => {
    const rules = { permission: { mcp: { notes: { echo: "allow", peek: "deny" } } } };
    const { api } = await scene(t, { secrets, project: { "mitt.json": JSON.stringify(rules) } });
    await save(api, { name: "notes", server: fake() });
    const before = await check(api, "notes", "shop");
    assert.deepEqual(decisions(before), { peek: "deny (project)", echo: "ask", drop_all: "ask" });
    const [item] = await mittApp.trustItems!(await api.instance("shop"));
    assert.deepEqual([item!.kind, item!.detail], ["settings", "tools of the MCP server notes matching echo run without asking"]);
    api.project("shop").trusted = [item!.key];
    assert.deepEqual(decisions(await check(api, "notes", "shop")), { peek: "deny (project)", echo: "allow (project)", drop_all: "ask" });
  });
});
