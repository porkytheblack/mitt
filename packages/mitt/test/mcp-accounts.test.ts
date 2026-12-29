import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import type { McpAccount, McpServerSpec, McpServerTools, SignInState } from "mitt-daemon/plugins/mcp";
import { fakeService, type FakeServiceOptions } from "../../mitt-daemon/test/fixtures/fake-service.js";
import type { Host } from "../agents/coder/host.js";
import { LiveSettings } from "../agents/coder/live.js";
import { mcpTools } from "../agents/coder/tools/mcp.js";
import { parseMcpServers } from "../src/project/plugins.js";
import { accountSpec, takesAccounts } from "../src/project/plugins/accounts.js";
import { makeRedactor } from "../src/project/redact.js";
import type { SignInAnswer } from "../src/setup/accounts.js";
import { serviceAt } from "../src/setup/services.js";
import type { ServerView, Setup } from "../src/setup/types.js";
import { refusal, scene } from "./fixtures/mitt-api.js";

describe("signing in to a server from the settings", () => {
  /** The person's Mitt with one server, `lamp`, that wants a sign-in. */
  async function withLamp(t: TestContext, service: FakeServiceOptions = {}, secrets: string[] = []) {
    const fake = await fakeService(service);
    t.after(() => fake.close());
    const place = await scene(t, { config: { mcpServers: { lamp: { url: fake.url } } }, secrets: ["access-", "refresh-", ...secrets] });
    const { api } = place;
    const check = () => api.call<ServerView>("mcp.check", { name: "lamp" });
    const begin = (more: object = {}) => api.call<SignInAnswer>("mcp.signIn", { name: "lamp", ...more });
    return {
      ...place,
      fake,
      check,
      begin,
      signIn: async (who: string, more: object = {}) => {
        const start = await begin(more);
        assert.ok("id" in start);
        await fake.signIn(start.url, who);
        const now = await api.call<SignInState>("mcp.signInState", { id: start.id, waitMs: 5_000 });
        assert.ok(now.state === "done", JSON.stringify(now));
        return now.account;
      },
      names: (view: ServerView) => view.accounts!.map(({ name, state }) => `${name}: ${state}`),
    };
  }

  test("a server that wants one says so, and has its tools for every account after it", async (t) => {
    const { check, signIn, names, fake, api } = await withLamp(t);
    const before = await check();
    assert.deepEqual([before.state, before.problem, before.takesAccounts, before.accounts], ["sign-in", "It wants you to sign in.", true, []]);

    const work = await signIn("ada", { as: "Work" });
    const after = await check();
    assert.deepEqual([after.state, after.problem, names(after)], ["connected", undefined, ["Work: connected"]]);
    assert.deepEqual(after.tools!.map(({ name, readOnly }) => [name, readOnly]), [["whoami", true]]);

    await signIn("bea", { as: "Home" });
    fake.expire(true);
    assert.deepEqual(names(await check()), ["Work: sign-in", "Home: sign-in"]);
    await signIn("ada", { account: work.id });
    const again = await check();
    assert.deepEqual([again.state, names(again)], ["connected", ["Work: connected", "Home: sign-in"]], "it works while one of them does");
    await assert.rejects(api.call("mcp.signIn", { name: "lamp", as: "home" }), refusal(/already/));
  });

  test("an account gets another name, is signed out, and is still found when its server is gone", async (t) => {
    const { signIn, names, api } = await withLamp(t);
    const [work, home] = [await signIn("ada", { as: "Work" }), await signIn("bea", { as: "Home" })];
    assert.deepEqual(names(await api.call("mcp.renameAccount", { name: "lamp", account: work.id, as: "Office" })), ["Office: idle", "Home: idle"]);
    assert.deepEqual(names(await api.call("mcp.signOut", { name: "lamp", account: home.id })), ["Office: idle"]);
    await assert.rejects(api.call("mcp.signOut", { name: "lamp", account: home.id }), refusal(/no such account/));

    assert.deepEqual((await api.call<Setup>("setup.get")).unusedAccounts, []);
    const { unusedAccounts } = await api.call<Setup>("mcp.remove", { name: "lamp" });
    assert.deepEqual(unusedAccounts, [{ id: work.id, name: "Office", url: work.url }]);
    assert.deepEqual((await api.call<Setup>("mcp.signOutUnused", { account: work.id })).unusedAccounts, []);
  });

  test("an app of the person's own is kept in their config, and asked for once", async (t) => {
    const app = { id: "app-1", secret: "app-secret-0123456789" };
    const { begin, signIn, config, fake } = await withLamp(t, { registers: false, app }, [app.secret]);
    const start = await begin();
    assert.ok("needsClient" in start && /\/callback$/.test(start.redirectUrl));
    await signIn("ada", { client: { clientId: app.id, clientSecret: app.secret } });
    assert.deepEqual((await config()).mcpClients, { [fake.url]: { clientId: app.id, clientSecret: app.secret } });
    const second = await begin();
    assert.ok("id" in second && second.byOwnApp);
    await signIn("bea");
    assert.ok("needsClient" in (await begin({ client: null })), "until they want to change it");
  });

  test("only servers on the web that aren't given a key have accounts", async (t) => {
    const { api } = await scene(t, { config: { mcpServers: { keyed: { url: "http://127.0.0.1:9/mcp", headers: { Authorization: "Bearer k-0123456789" } }, here: { command: "node" } } } });
    await assert.rejects(api.call("mcp.signIn", { name: "keyed" }), refusal(/is given a key/));
    await assert.rejects(api.call("mcp.signIn", { name: "here" }), refusal(/runs on this computer/));
    assert.equal(takesAccounts({ http: { url: "https://a.example/mcp", headers: { "X-Region": "eu" } } }), true);
  });

  test("where to make an app is known for some services, by their host alone", () => {
    assert.ok("page" in serviceAt("https://mcp.slack.com/mcp")!);
    assert.ok("page" in serviceAt("https://gmailmcp.googleapis.com/mcp/v1")!);
    assert.ok("closed" in serviceAt("https://mcp.figma.com/mcp")!);
    assert.equal(serviceAt("https://evilgoogleapis.com/mcp"), undefined);
  });
});

describe("a server with accounts, as the agent has it", () => {
  const URL_AT = "https://mcp.lamp.example/mcp";
  const [lamp] = parseMcpServers({ mcpServers: { lamp: { url: URL_AT } } }, "/me/config.json", "user", "/me", []);
  const account = (id: string, name: string): McpAccount => ({ id, name, url: URL_AT, signedInAt: "2026-12-29T00:00:00.000Z" });
  const LIST = { name: "list", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, annotations: { readOnlyHint: true } };
  const PAY = { name: "pay", inputSchema: { type: "object", properties: { account: { type: "string" } }, additionalProperties: false } };

  type Answer = Pick<Extract<McpServerTools, { tools: unknown }>, "tools"> | { readonly error: string; readonly signIn?: true };
  async function offered(answers: Readonly<Record<string, Answer>>) {
    const accounts = Object.keys(answers).map((name) => account(name.toLowerCase(), name));
    const calls: unknown[] = [];
    const events: unknown[] = [];
    const host = {
      keepsMcp: true,
      mcpAccounts: async () => [...accounts, { ...account("else", "Elsewhere"), url: "https://other.example/mcp" }],
      mcpTools: async (specs: ReadonlyArray<McpServerSpec>) => specs.map((spec) => ({ key: spec.key, name: spec.name, ...answers[accounts.find(({ id }) => id === spec.account)?.name ?? ""]! })),
      mcpCall: async (key: string, tool: string, input: unknown) => (calls.push([accounts.find((one) => accountSpec(lamp!, one).key === key)?.name, tool, input]), { content: [{ type: "text" as const, text: "done" }] }),
    } as unknown as Host;
    const live = new LiveSettings({ mode: "build", config: {} }, async () => undefined);
    const mcp = await mcpTools({ servers: [lamp!], trusted: new Set(), live, mode: "build", redact: makeRedactor([]), host, emit: (event) => events.push(event.data) });
    return {
      ...mcp,
      calls,
      events,
      schema: (name: string) => mcp.tools.find((tool) => tool.name === name)!.jsonSchema as { properties: Record<string, { enum?: string[] }>; required: string[] },
      call: (name: string, input: object) => mcp.tools.find((tool) => tool.name === name)!.do(input, undefined as never, undefined as never),
    };
  }

  test("with one account its tools are as they are", async () => {
    const run = await offered({ Work: { tools: [LIST] } });
    assert.deepEqual(run.schema("mcp__lamp__list"), LIST.inputSchema);
    await run.call("mcp__lamp__list", { query: "x" });
    assert.deepEqual([run.calls, run.accounts], [[["Work", "list", { query: "x" }]], []]);
  });

  test("with several each tool is there once, and a call says whose account it is for", async () => {
    const run = await offered({ Work: { tools: [LIST, PAY] }, Home: { tools: [LIST] } });
    assert.deepEqual(run.tools.map(({ name }) => name), ["mcp__lamp__list", "mcp__lamp__pay"]);
    assert.deepEqual(run.accounts, [{ server: "lamp", names: ["Work", "Home"] }]);
    const { properties, required } = run.schema("mcp__lamp__list");
    assert.deepEqual([properties.account!.enum, required], [["Work", "Home"], ["account", "query"]]);

    await run.call("mcp__lamp__list", { account: "Home", query: "x" });
    assert.deepEqual(run.calls, [["Home", "list", { query: "x" }]], "the server isn't told what Mitt calls the account");
    for (const input of [{ query: "x" }, { account: "home", query: "x" }]) {
      const refused = await run.call("mcp__lamp__list", input);
      assert.ok(refused.status === "error" && /account must be one of: Work, Home/.test(refused.message!));
    }
    assert.equal(run.calls.length, 1, "nobody is guessed");
  });

  test("a tool's own account field stays its own, and only those who have a tool are offered", async () => {
    const run = await offered({ Work: { tools: [LIST, PAY] }, Home: { tools: [LIST] } });
    const { properties, required } = run.schema("mcp__lamp__pay");
    assert.deepEqual([Object.keys(properties), properties.signed_in_as!.enum, required], [["signed_in_as", "account"], ["Work"], ["signed_in_as"]]);
    await run.call("mcp__lamp__pay", { signed_in_as: "Work", account: "savings" });
    assert.deepEqual(run.calls, [["Work", "pay", { account: "savings" }]]);
  });

  test("an account whose sign-in has run out is named, and the others work on, still by name", async () => {
    const run = await offered({ Work: { error: "no", signIn: true }, Home: { tools: [LIST] }, Club: { error: "It is down." } });
    assert.deepEqual(run.signIns, ["lamp (Work)"]);
    assert.deepEqual(run.events, [{ name: "lamp (Club)", message: "It is down." }]);
    assert.deepEqual(run.schema("mcp__lamp__list").properties.account!.enum, ["Home"]);
    assert.deepEqual(run.accounts, [{ server: "lamp", names: ["Home"] }]);
  });
});
