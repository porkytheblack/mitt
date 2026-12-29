import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import type { DaemonEvent } from "../src/plugin.js";
import { mcpPlugin, type McpPluginOptions, type McpServerSpec, type McpServerState, type McpServerTools } from "../src/plugins/mcp/index.js";
import { pluginContext } from "./fixtures/context.js";

const fixture = fileURLToPath(new URL("./fixtures/fake-mcp.mjs", import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), "daemon-mcp-"));
after(() => rm(scratch, { recursive: true, force: true }));

const PEEK = { name: "peek", description: "Looks.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } };
const POKE = { name: "poke", description: "Pokes.", inputSchema: { type: "object", properties: { secret: { type: "string" } } } };

/** A plugin over a home, and a fake server whose answers the test writes. */
async function harness(name: string, options: McpPluginOptions = {}) {
  const dir = join(scratch, name);
  await mkdir(dir, { recursive: true });
  const state = join(dir, "state.json");
  const starts = join(dir, "starts");
  const home = join(dir, "home");
  const says = (value: Record<string, unknown>) => writeFile(state, JSON.stringify(value));
  await says({ tools: [PEEK, POKE] });
  await writeFile(starts, "");
  const server: McpServerSpec = {
    key: `mcp:${name}`,
    name: "fake",
    stdio: { command: process.execPath, args: [fixture], env: { FAKE_STATE: state, FAKE_STARTS: starts, FAKE_TOKEN: "tok-123456789" } },
  };
  const events: DaemonEvent[] = [];
  const open = async (more: McpPluginOptions = {}) => {
    const plugin = mcpPlugin({ ...options, ...more });
    await plugin.start!(pluginContext(home, { emit: (event) => events.push(event) }));
    const call = <T>(method: string, params: unknown) => plugin.methods![method]!(params, { signal: new AbortController().signal }) as Promise<T>;
    return {
      stop: () => plugin.stop!(),
      call,
      tools: async () => (await call<{ servers: McpServerTools[] }>("tools", { servers: [server] })).servers[0]!,
      check: () => call<McpServerTools>("check", { server }),
      known: async (key = server.key) => (await call<{ servers: McpServerState[] }>("known", { keys: [key] })).servers[0]!,
    };
  };
  return { ...(await open()), open, home, server, says, events, starts: async () => (await readFile(starts, "utf8")).split("\n").filter(Boolean).length };
}

const names = (tools: McpServerTools | McpServerState): string[] => ("tools" in tools && tools.tools ? tools.tools.map((tool) => tool.name) : []);

test("what a server listed is known without starting it, and still is after a restart", async () => {
  const fake = await harness("kept");
  assert.deepEqual(await fake.known(), { key: "mcp:kept", connected: false }, "nothing is known of one that never ran");
  assert.equal(await fake.starts(), 0, "asking what is known starts nothing");

  assert.deepEqual(names(await fake.tools()), ["peek", "poke"]);
  const known = await fake.known();
  assert.equal(known.connected, true);
  assert.deepEqual(known.tools, [
    { name: "peek", description: "Looks.", annotations: { readOnlyHint: true } },
    { name: "poke", description: "Pokes." },
  ], "what a client shows, without the schemas");
  assert.ok(Date.now() - Date.parse(known.listedAt!) < 10_000);
  await fake.stop();

  const again = await fake.open();
  const after = await again.known();
  assert.equal(after.connected, false);
  assert.deepEqual(names(after), ["peek", "poke"]);
  assert.equal(await fake.starts(), 1);
  // Kept where only its owner reads it, under a name that says nothing.
  const [file] = await readdir(join(fake.home, "servers"));
  assert.match(file!, /^[0-9a-f]{32}\.json$/);
  assert.equal((await stat(join(fake.home, "servers", file!))).mode & 0o777, 0o600);
  assert.ok(!(await readFile(join(fake.home, "servers", file!), "utf8")).includes("tok-123456789"));
  await again.stop();
});

test("check asks a running server again, and connects one that isn't", async () => {
  const fake = await harness("check");
  assert.deepEqual(names(await fake.check()), ["peek", "poke"]);
  await fake.says({ tools: [PEEK] });
  assert.deepEqual(names(await fake.check()), ["peek"]);
  assert.equal(await fake.starts(), 1, "over the connection it has");
  assert.deepEqual(names(await fake.known()), ["peek"]);
  await fake.stop();
});

test("a server that says its tools changed is listed again", async () => {
  const fake = await harness("changed");
  await fake.tools();
  await fake.says({ tools: [POKE] });
  for (let i = 0; i < 1000 && names(await fake.known()).length !== 1; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(names(await fake.known()), ["poke"]);
  assert.deepEqual(names(await fake.tools()), ["poke"]);
  await fake.stop();
});

test("why a server failed is kept beside the tools it had, until it answers again, and never holds a value it was given", async () => {
  const fake = await harness("fails");
  await fake.tools();
  await fake.says({ tools: [], fail: "bad token tok-123456789 for this server" });
  const failed = await fake.check();
  assert.ok("error" in failed);
  assert.match(failed.error, /bad token \[redacted\] for this server/);
  assert.equal(await fake.starts(), 2, "one that no longer answers is started again before it is given up on");
  const known = await fake.known();
  assert.match(known.problem!, /bad token \[redacted\]/);
  assert.deepEqual(names(known), ["peek", "poke"], "a server that is down still has the tools it had");

  await fake.says({ tools: [PEEK] });
  assert.deepEqual(names(await fake.check()), ["peek"]);
  assert.equal((await fake.known()).problem, undefined);
  await fake.stop();
});

test("a server that doesn't start says so, and the next check tries again", async () => {
  const fake = await harness("down");
  await fake.says({ tools: [PEEK], fail: "at start" });
  const failed = await fake.check();
  assert.ok("error" in failed);
  assert.equal((await fake.known()).connected, false);
  assert.ok((await fake.known()).problem);
  await fake.says({ tools: [PEEK] });
  assert.deepEqual(names(await fake.check()), ["peek"]);
  await fake.stop();
});

test("a server on the web that can't be reached says why, in words", async () => {
  const web = createServer();
  await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
  const { port } = web.address() as AddressInfo;
  await new Promise((resolve) => web.close(resolve));
  const fake = await harness("gone");
  const failed = await fake.call<McpServerTools>("check", { server: { key: "mcp:gone", name: "gone", http: { url: `http://127.0.0.1:${port}/mcp`, headers: {} } } });
  assert.ok("error" in failed);
  assert.equal(failed.error, "Its address can't be reached: nothing listens there.");
  await fake.stop();
});

test("a server that stopped on its own isn't called connected, and starts again when it is next wanted", async () => {
  const fake = await harness("dies");
  await fake.tools();
  await assert.rejects(fake.call("call", { key: fake.server.key, tool: "die" }));
  for (let i = 0; i < 1000 && (await fake.known()).connected; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await fake.known()).connected, false);
  assert.deepEqual(fake.events.map((event) => event.type), ["mcp.started", "mcp.closed"]);
  assert.deepEqual(names(await fake.tools()), ["peek", "poke"]);
  assert.equal(await fake.starts(), 2);
  await fake.stop();
});

test("check doesn't wait long for a connected server that has stopped answering", async () => {
  const fake = await harness("hangs", { checkMs: 200 });
  await fake.tools();
  await fake.says({ tools: [PEEK], hang: true });
  const checking = fake.check();
  // The connection it had is given up on; the new one finds the server well again.
  for (let i = 0; i < 1000 && (await fake.starts()) < 2; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  await fake.says({ tools: [PEEK] });
  await fake.stop();
  await checking;
  assert.equal(await fake.starts(), 2);
});

test("what is known of a definition nobody uses any more is dropped in time", async () => {
  const fake = await harness("old");
  await fake.tools();
  await fake.stop();
  const file = join(fake.home, "servers", (await readdir(join(fake.home, "servers")))[0]!);
  const month = 30 * 24 * 60 * 60_000;
  await utimes(file, new Date(), new Date(Date.now() - 2 * month));
  await (await fake.open()).stop();
  await stat(file);
  await utimes(file, new Date(), new Date(Date.now() - 4 * month));
  await (await fake.open()).stop();
  await assert.rejects(stat(file));
});

test("params from outside are checked", async () => {
  const fake = await harness("params");
  await assert.rejects(fake.call("known", { keys: "mcp:params" }), /keys must be a list/);
  await assert.rejects(fake.call("check", {}), /needs a key and a name/);
  await assert.rejects(fake.call("check", { server: { key: "k", name: "n" } }), /neither a command nor a URL/);
  assert.deepEqual(await fake.known("../../../etc/passwd"), { key: "../../../etc/passwd", connected: false }, "a key is never a path");
  await fake.stop();
});

test("a server that wants a sign-in is asked once, not by every run, until someone checks it", async () => {
  let asked = 0;
  let answers = 401;
  const web = createServer((_request, response) => {
    asked++;
    response.writeHead(answers, { "content-type": "application/json", "www-authenticate": "Bearer" }).end("{}");
  });
  await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
  after(() => web.close());
  const server: McpServerSpec = { key: "mcp:web", name: "web", http: { url: `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp`, headers: {} } };
  const fake = await harness("sign-in");
  const tools = async (on: Pick<typeof fake, "call">) => (await on.call<{ servers: McpServerTools[] }>("tools", { servers: [server] })).servers[0]! as { error?: string; signIn?: true };

  assert.equal((await tools(fake)).signIn, true);
  const before = asked;
  assert.equal((await tools(fake)).signIn, true);
  assert.equal(asked, before, "the second run didn't ask it");
  assert.ok((await fake.known("mcp:web")).signInAt);

  await fake.stop();
  const again = await fake.open();
  assert.equal((await tools(again)).signIn, true, "it is remembered over a restart");
  assert.equal(asked, before);
  // Any other failure is no sign-in, and is tried again each time.
  answers = 500;
  assert.equal((await again.call<{ signIn?: true }>("check", { server })).signIn, undefined);
  assert.ok(asked > before, "whoever checks it asks it");
  assert.equal((await again.known("mcp:web")).signInAt, undefined);
  await again.stop();

  answers = 401;
  const soon = await fake.open({ signInMs: 0 });
  await tools(soon);
  const count = asked;
  await tools(soon);
  assert.ok(asked > count, "and in time a run tries it again by itself");
  await soon.stop();
});
