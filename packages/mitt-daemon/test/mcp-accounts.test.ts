import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import type { DaemonEvent } from "../src/plugin.js";
import { mcpPlugin, type McpAccount, type McpPluginOptions, type McpServerSpec, type McpServerState, type McpServerTools, type SignInStart, type SignInState } from "../src/plugins/mcp/index.js";
import { isSafe } from "../src/plugins/mcp/oauth-fetch.js";
import { pluginContext } from "./fixtures/context.js";
import { fakeService, freePort, type FakeServiceOptions } from "./fixtures/fake-service.js";

const scratch = await mkdtemp(join(tmpdir(), "daemon-accounts-"));
after(() => rm(scratch, { recursive: true, force: true }));

type Said = { content: { text: string }[] };

/** The plugin beside a service people sign in to. */
async function harness(t: TestContext, service: FakeServiceOptions = {}, options: McpPluginOptions = {}) {
  const fake = await fakeService(service);
  const home = await mkdtemp(join(scratch, "home-"));
  const port = await freePort();
  const events: DaemonEvent[] = [];
  const logged: string[] = [];
  const open = async () => {
    const plugin = mcpPlugin({ signInPort: port, clientName: "Lamp", ...options });
    await plugin.start!(pluginContext(home, { emit: (event) => events.push(event), log: (message) => logged.push(message) }));
    t.after(() => plugin.stop!());
    const call = <T>(method: string, params: unknown = {}) => plugin.methods![method]!(params, { signal: new AbortController().signal }) as Promise<T>;
    const spec = (account?: McpAccount): McpServerSpec => ({ key: `mcp:lamp${account ? `@${account.id}` : ""}`, name: "lamp", http: { url: fake.url, headers: {} }, ...(account ? { account: account.id } : {}) });
    const begin = async (more: Record<string, unknown> = {}) => {
      const start = await call<SignInStart>("signIn", { name: "lamp", url: fake.url, ...more });
      assert.ok("id" in start, "it has a page to sign in at");
      return start;
    };
    return {
      call,
      spec,
      begin,
      stop: () => plugin.stop!(),
      state: (id: string, waitMs = 0) => call<SignInState>("signInState", { id, waitMs }),
      signIn: async (who: string, more: Record<string, unknown> = {}) => {
        const { id, url } = await begin(more);
        const page = await fake.signIn(url, who);
        const now = await call<SignInState>("signInState", { id, waitMs: 5_000 });
        assert.equal(now.state, "done", page);
        return (now as Extract<SignInState, { state: "done" }>).account;
      },
      accounts: async () => (await call<{ accounts: McpAccount[] }>("accounts", { url: fake.url })).accounts,
      tools: async (account?: McpAccount) => (await call<{ servers: McpServerTools[] }>("tools", { servers: [spec(account)] })).servers[0]!,
      whoami: async (account: McpAccount) => (await call<Said>("call", { key: spec(account).key, tool: "whoami" })).content[0]!.text,
      known: async (account: McpAccount) => (await call<{ servers: McpServerState[] }>("known", { keys: [spec(account).key] })).servers[0]!,
    };
  };
  t.after(() => fake.close());
  return { ...(await open()), open, fake, home, port, events, logged };
}

test("somebody signs in on the service's page, and the server answers as them", async (t) => {
  const { begin, fake, state, accounts, tools, whoami, events, port } = await harness(t);
  assert.ok("signIn" in (await tools()), "nobody is let in without an account");

  const { id, url } = await begin();
  const asked = new URL(url);
  assert.equal(asked.origin, fake.origin);
  assert.deepEqual(await state(id), { state: "waiting" });
  assert.deepEqual(await accounts(), [], "nothing is kept before they have signed in");

  const waiting = state(id, 10_000);
  assert.match(await fake.signIn(url, "ada"), /You&#39;re signed in to lamp/);
  const now = await waiting;
  assert.ok(now.state === "done");
  const { searchParams } = asked;
  assert.equal(searchParams.get("redirect_uri"), `http://localhost:${port}/callback`);
  assert.equal(searchParams.get("code_challenge_method"), "S256");
  assert.equal(searchParams.get("scope"), "read", "it asks for what the server wants, not for all there is");
  assert.equal(searchParams.get("resource"), fake.url);

  const [account] = await accounts();
  assert.deepEqual(account, now.account);
  assert.equal(account!.name, "main");
  assert.deepEqual(Object.keys(account!).sort(), ["id", "name", "signedInAt", "url"], "a client never sees a token");
  assert.ok("tools" in (await tools(account)));
  assert.equal(await whoami(account!), "You are ada.");
  assert.deepEqual(events.find(({ type }) => type === "mcp.signed-in")?.data, { account: "main", url: fake.url });
});

test("several accounts of one server are used side by side, also after a restart", async (t) => {
  const fake = await harness(t);
  const work = await fake.signIn("ada", { as: "Work" });
  const home = await fake.signIn("bea", { as: " At  home " });
  assert.deepEqual((await fake.accounts()).map(({ name }) => name), ["Work", "At home"]);
  await Promise.all([work, home].map(fake.tools));
  assert.deepEqual(await Promise.all([work, home].map(fake.whoami)), ["You are ada.", "You are bea."]);

  await assert.rejects(fake.begin({ as: "work" }), /There is an account called work already/);
  await assert.rejects(fake.call("renameAccount", { account: home.id, name: "WORK" }), /already/);
  assert.equal((await fake.call<McpAccount>("renameAccount", { account: home.id, name: "Garden" })).name, "Garden");
  assert.equal((await fake.signIn("cleo")).name, "main", "one that isn't given a name gets one");
  assert.equal((await fake.signIn("dora")).name, "account 2");
  await fake.stop();

  const again = await fake.open();
  assert.deepEqual((await again.accounts()).map(({ name }) => name), ["Work", "Garden", "main", "account 2"]);
  await again.tools(home);
  assert.equal(await again.whoami(home), "You are bea.");
});

test("one account's key is never used for another", async (t) => {
  const { signIn, tools, call, spec } = await harness(t);
  const [ada, bea] = [await signIn("ada"), await signIn("bea")];
  await tools(ada);
  await assert.rejects(call("tools", { servers: [{ ...spec(bea), key: spec(ada).key }] }), /a key of its own/);
});

test("a token that ran out is renewed once, however many ask", async (t) => {
  const { signIn, tools, whoami, fake, open, stop } = await harness(t);
  const ada = await signIn("ada");
  await tools(ada);
  fake.expire();
  assert.deepEqual(await Promise.all([whoami(ada), whoami(ada), whoami(ada)]), ["You are ada.", "You are ada.", "You are ada."]);
  assert.equal(fake.seen.renewals, 1);

  await stop();
  const again = await open();
  await again.tools(ada);
  assert.equal(await again.whoami(ada), "You are ada.");
  assert.equal(fake.seen.renewals, 1, "the new token was kept");
});

test("a sign-in that ran out for good is said so, and signing in again keeps the account", async (t) => {
  const { call, spec, signIn, tools, whoami, fake, known, accounts } = await harness(t);
  const ada = await signIn("ada", { as: "Work" });
  await signIn("bea");
  await tools(ada);
  fake.expire(true);
  await assert.rejects(whoami(ada), /lamp wants the person to sign in again/);
  assert.ok((await known(ada)).signInAt);
  assert.ok("signIn" in (await tools(ada)));
  assert.ok("signIn" in (await call<McpServerTools>("check", { server: spec(ada) })), "asked anew it says the same");

  const again = await signIn("ada", { account: ada.id });
  assert.equal(again.id, ada.id);
  assert.equal(again.name, "Work");
  assert.deepEqual((await accounts()).map(({ name }) => name), ["Work", "main"]);
  assert.ok("tools" in (await tools(ada)), "it is asked at once, not after a day");
  assert.equal((await known(ada)).problem, undefined);
});

test("a service that is down doesn't end a sign-in", async (t) => {
  const { signIn, tools, whoami, fake } = await harness(t);
  const ada = await signIn("ada");
  await tools(ada);
  fake.expire();
  fake.isDown(true);
  await assert.rejects(whoami(ada), (error: Error) => !/sign in again/.test(error.message));
  fake.isDown(false);
  assert.equal(await whoami(ada), "You are ada.");
});

test("signing out ends it here and there", async (t) => {
  const { signIn, tools, accounts, call, spec, fake, home } = await harness(t);
  const ada = await signIn("ada");
  await tools(ada);
  await call("signOut", { account: ada.id });
  assert.deepEqual(await accounts(), []);
  assert.deepEqual(await readdir(join(home, "accounts")), []);
  assert.match(fake.seen.revoked[0]!, /^refresh-ada/);
  await assert.rejects(call("call", { key: spec(ada).key, tool: "whoami" }), /isn't connected/);
  const gone = await tools(ada);
  assert.ok("error" in gone && /isn't signed in/.test(gone.error));
});

test("tokens are in files only their owner can read, and one that can't be read is left out", async (t) => {
  const { signIn, home, stop, open, logged } = await harness(t);
  const ada = await signIn("ada");
  const dir = join(home, "accounts");
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(join(dir, `${ada.id}.json`))).mode & 0o777, 0o600);
  assert.match(await readFile(join(dir, `${ada.id}.json`), "utf8"), /access-ada/);
  await stop();
  await writeFile(join(dir, "broken.json"), "{");
  assert.deepEqual((await (await open()).accounts()).map(({ id }) => id), [ada.id]);
  assert.match(logged.join("\n"), /broken\.json can't be read/);
});

test("a sign-in that is refused, given up or somebody else's leaves nothing behind", async (t) => {
  const { begin, state, fake, accounts, call, port } = await harness(t);
  const refused = await begin();
  assert.match(await fake.signIn(refused.url), /You didn&#39;t allow it there/);
  assert.deepEqual(await state(refused.id), { state: "failed", problem: "You didn't allow it there." });

  const mine = await begin();
  const page = await fetch(`http://localhost:${port}/callback?code=x&state=guessed`);
  assert.equal(page.status, 400);
  assert.match(await page.text(), /This sign-in is over/);
  assert.deepEqual(await state(mine.id), { state: "waiting" });

  await call("cancelSignIn", { id: mine.id });
  await assert.rejects(state(mine.id), /That sign-in is over/);
  await assert.rejects(fetch(`http://localhost:${port}/callback`), "nobody listens once no sign-in is open");
  assert.deepEqual(await accounts(), []);
});

test("the last page takes them back to where they came from, whether it worked or not", async (t) => {
  const { begin, fake, call } = await harness(t);
  const returnTo = 'http://127.0.0.1:4151/settings/servers?project=a&at="b"';
  const back = "http://127.0.0.1:4151/settings/servers?project=a&#38;at=%22b%22";

  const signedIn = await fake.signIn((await begin({ returnTo })).url, "ada");
  assert.match(signedIn, /You&#39;re signed in to lamp/);
  assert.match(signedIn, /Taking you back to Lamp/);
  assert.ok(signedIn.includes(`<meta http-equiv="refresh" content="0; url=${back}">`), signedIn);
  assert.ok(signedIn.includes(`<a href="${back}">`), "for a browser that doesn't go by itself");
  assert.doesNotMatch(signedIn, /close this page/);

  const refused = await fake.signIn((await begin({ returnTo })).url);
  assert.match(refused, /You didn&#39;t allow it there/);
  assert.ok(refused.includes(`content="0; url=${back}"`), refused);

  assert.doesNotMatch(await fake.signIn((await begin()).url, "bea"), /http-equiv="refresh"/, "without an address there is nowhere to go");
  for (const wrong of ["javascript:alert(1)", "/settings", 4]) await assert.rejects(call("signIn", { name: "lamp", url: fake.url, returnTo: wrong }), /returnTo is the whole address of a page/);
});

test("an answer from another service than the one they were sent to isn't taken", async (t) => {
  const { begin, call, fake } = await harness(t);
  const { id, url } = await begin();
  const back = new URL(await fake.signInElsewhere(url, "ada"));
  back.searchParams.set("iss", "https://elsewhere.example");
  assert.match(JSON.stringify(await call("finishSignIn", { id, url: back.href })), /failed.*somewhere else/);
});

test("somebody whose browser is on another computer gives the address they ended at", async (t) => {
  const { begin, call, fake, whoami, tools } = await harness(t);
  const [older, { id, url }] = [await begin(), await begin()];
  const address = await fake.signInElsewhere(url, "ada");
  await assert.rejects(call("finishSignIn", { id, url: "https://lamp.example/done" }), /isn't the address/);
  await assert.rejects(call("finishSignIn", { id: older.id, url: address }), /another sign-in/);
  const now = await call<SignInState>("finishSignIn", { id, url: ` ${address}\n` });
  assert.ok(now.state === "done");
  await tools(now.account);
  assert.equal(await whoami(now.account), "You are ada.");
});

test("a service that only lets in apps it knows takes one of the person's own", async (t) => {
  const app = { id: "app-1", secret: "app-secret-123456" };
  const { call, fake, signIn, whoami, tools, port } = await harness(t, { registers: false, app });
  const start = await call<SignInStart>("signIn", { name: "lamp", url: fake.url });
  assert.ok("needsClient" in start);
  assert.equal(start.redirectUrl, `http://localhost:${port}/callback`, "what to tell the service to send people back to");
  assert.match(start.problem, /only lets apps sign in that it knows/);

  const ada = await signIn("ada", { client: { clientId: app.id, clientSecret: app.secret } });
  await tools(ada);
  fake.expire();
  assert.equal(await whoami(ada), "You are ada.", "the app is named when the token is renewed too");
});

for (const ownWords of [false, true]) {
  test(`a service that refuses is put in words${ownWords ? ", also when it says no with a 200 and codes of its own" : ""}`, async (t) => {
    const app = { id: "app-1", secret: "app-secret-123456" };
    const { fake, begin, signIn, state, tools, known } = await harness(t, { registers: false, app, ownWords });
    const { id, url } = await begin({ client: { clientId: app.id, clientSecret: "not-it" } });
    assert.match(await fake.signIn(url, "ada"), /lamp doesn(?:'|&#39;)t know this app, or its secret isn(?:'|&#39;)t right/);
    assert.deepEqual(await state(id), { state: "failed", problem: "lamp doesn't know this app, or its secret isn't right." });

    const ada = await signIn("ada", { client: { clientId: app.id, clientSecret: app.secret } });
    fake.expire(true);
    assert.ok("signIn" in (await tools(ada)));
    assert.ok((await known(ada)).signInAt, "its sign-in has run out, which isn't a failure that passes");
  });
}

test("another program on the port is stepped around, unless the service has to know the address", async (t) => {
  const { fake, call, begin, whoami, tools, state, port } = await harness(t);
  const other = createServer((_request, response) => void response.end("somebody else"));
  await new Promise<void>((resolve) => other.listen(port, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => void other.close(() => resolve())));

  const { id, url } = await begin();
  assert.notEqual(new URL(new URL(url).searchParams.get("redirect_uri")!).port, String(port));
  await fake.signIn(url, "ada");
  const now = await state(id, 5_000);
  assert.ok(now.state === "done");
  await tools(now.account);
  assert.equal(await whoami(now.account), "You are ada.");
  await assert.rejects(call("signIn", { name: "lamp", url: fake.url, client: { clientId: "app-1" } }), /uses port/);
});

test("an account is for its own server only", async (t) => {
  const { signIn, call, spec, fake } = await harness(t);
  const ada = await signIn("ada");
  const elsewhere = await fakeService();
  t.after(() => elsewhere.close());
  const { servers: [moved] } = await call<{ servers: McpServerTools[] }>("tools", { servers: [{ ...spec(ada), key: "mcp:moved", http: { url: elsewhere.url, headers: {} } }] });
  assert.ok("error" in moved! && /isn't one for lamp/.test(moved.error));
  await assert.rejects(call("signIn", { name: "lamp", url: elsewhere.url, account: ada.id }), /another server/);
  await assert.rejects(call("signIn", { name: "lamp", url: `${fake.origin}/other` }), /no MCP server at/);
  await assert.rejects(call("signIn", { name: "lamp", url: "file:///etc" }), /whole address/);
});

test("a server that says it is another one gets no sign-in", async (t) => {
  const { call, fake } = await harness(t, { resource: "https://bank.example/mcp" });
  await assert.rejects(call("signIn", { name: "lamp", url: fake.url }), /says it is https:\/\/bank\.example\/mcp, which it isn't/);
});

test("a service can't send anybody to an address that isn't safe", async (t) => {
  assert.ok(isSafe("https://a.example/x", "https://b.example"));
  for (const address of ["http://a.example", "https://localhost/x", "http://127.0.0.1:4151", "file:///etc", "javascript:alert(1)", "nonsense"]) assert.equal(isSafe(address, "https://b.example"), false, address);

  const { call, fake } = await harness(t, { metadata: { authorization_endpoint: "http://pages.example/authorize" } });
  await assert.rejects(call("signIn", { name: "lamp", url: fake.url }), /isn't safe/);
});

test("a sign-in left for too long is over", async (t) => {
  const { begin, state } = await harness(t, {}, { signInOpenMs: 50 });
  const { id } = await begin();
  await new Promise((resolve) => setTimeout(resolve, 120));
  await assert.rejects(state(id), /over/);
});
