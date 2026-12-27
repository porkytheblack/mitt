import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import type { DaemonPlugin } from "mitt-daemon";
import { thisComputer } from "mitt-daemon/computer";
import type { Address } from "../src/client/link.js";
import { webPlugin } from "../src/daemon/web/index.js";

const entry = fileURLToPath(new URL("./fixtures/fake-web-server.mjs", import.meta.url));
let home: string;
const plugins: DaemonPlugin[] = [];
/** The person's config: the computers whose Mitt it names. */
let remotes: Record<string, Address> = {};
const remote = async (name: string): Promise<Address> => {
  if (remotes[name]) return remotes[name];
  throw new Error(`Your config has no remote called "${name}".`);
};

before(async () => {
  home = await mkdtemp(join(tmpdir(), "mitt-web-plugin-"));
  process.env.FAKE_WEB_ARGS = join(home, "args.json");
});
after(async () => {
  for (const plugin of plugins) await plugin.stop?.();
  await rm(home, { recursive: true, force: true });
});

async function started(port = 47_151): Promise<DaemonPlugin & { call(method: string, params?: unknown): Promise<unknown> }> {
  const plugin = webPlugin({ daemonHome: "/the/daemon/home", port, remote, demo: "fix-sum", entry });
  plugins.push(plugin);
  await plugin.start!({ home, log: () => undefined, isTrusted: async () => false, computerOf: async () => thisComputer, emit: () => undefined });
  return Object.assign(plugin, { call: (method: string, params: unknown = {}) => plugin.methods![method]!(params, { signal: new AbortController().signal }) });
}

test("the daemon starts one web server however many ask, and says where it is", async () => {
  const web = await started();
  const [first, second] = await Promise.all([web.call("open"), web.call("open")]);
  assert.deepEqual(first, second);
  assert.equal((first as { url: string }).url, "http://127.0.0.1:47151");
  assert.deepEqual(JSON.parse(await readFile(join(home, "args.json"), "utf8")), ["--daemon-home", "/the/daemon/home", "--port", "47151", "--dev", "--demo", "fix-sum"]);
  assert.match(await readFile(join(home, "web.log"), "utf8"), /compiling…/);
  assert.deepEqual(await web.call("status"), { running: true, ...(first as object) });

  await web.call("close");
  assert.deepEqual(await web.call("status"), { running: false });
  // Asked again, it starts again, on the port asked for this time.
  assert.equal(((await web.call("open", { port: 47_152 })) as { url: string }).url, "http://127.0.0.1:47152");
  await web.stop!();
  assert.deepEqual(await web.call("status"), { running: false });
});

test("a server that can't listen says why", async () => {
  const web = await started(1);
  await assert.rejects(web.call("open"), /port 1 is in use/);
  assert.deepEqual(await web.call("status"), { running: false });
});

test("open's params are checked", async () => {
  const web = await started();
  await assert.rejects(web.call("open", { port: 70_000 }), /port must be a whole number/);
  await assert.rejects(web.call("open", { dev: "yes" }), /dev must be true or false/);
});

/** What the last web server that started was run with. */
const lastArgs = async (): Promise<Record<string, string>> => {
  const args = JSON.parse(await readFile(join(home, "args.json"), "utf8")) as string[];
  return Object.fromEntries(args.flatMap((arg, index) => (arg.startsWith("--") ? [[arg, args[index + 1] ?? ""]] : [])));
};
const urlOf = (opened: unknown) => (opened as { url: string }).url;
const mode = async (path: string) => ((await stat(path)).mode & 0o777).toString(8);

test("another computer's Mitt gets a page of its own, from a private folder that goes with it", async () => {
  remotes = { sandbox: { url: "https://sandbox.example.com/mitt", token: "the-token-there" } };
  const web = await started();
  const [first, second] = await Promise.all([web.call("open", { remote: "sandbox" }), web.call("open", { remote: "sandbox" })]);
  assert.deepEqual(first, second, "one server, however many ask");
  assert.equal(urlOf(first), "http://127.0.0.1:47152", "this computer's page keeps its own port");
  assert.deepEqual(await web.call("status"), { running: false }, "that is about this computer's page");

  const { "--daemon-home": folder, "--remote": name } = await lastArgs();
  assert.equal(name, "sandbox");
  assert.equal(JSON.parse(await readFile(join(folder!, "daemon.json"), "utf8")).url, "https://sandbox.example.com/mitt");
  assert.equal((await readFile(join(folder!, "token"), "utf8")).trim(), "the-token-there");
  assert.deepEqual([await mode(folder!), await mode(join(folder!, "token")), await mode(join(folder!, "daemon.json"))], ["700", "600", "600"]);

  assert.equal(urlOf(await web.call("open")), "http://127.0.0.1:47151", "both are open");
  await web.call("close");
  assert.deepEqual(await readdir(join(home, "remotes")), [], "and neither the address nor the token stays behind");
});

test("a remote whose token or address changed is served anew, and the old one isn't any more", async () => {
  remotes = { sandbox: { url: "https://one.example.com", token: "first" } };
  const web = await started();
  await web.call("open", { remote: "sandbox" });
  const before = (await lastArgs())["--daemon-home"]!;
  remotes = { sandbox: { url: "https://two.example.com", token: "second" } };
  await web.call("open", { remote: "sandbox", port: 47_160 });
  const after = (await lastArgs())["--daemon-home"]!;
  assert.notEqual(after, before);
  assert.equal((await readFile(join(after, "token"), "utf8")).trim(), "second");
  assert.deepEqual(await readdir(join(home, "remotes")), [after.split("/").at(-1)], "the first token is gone");
  await web.stop!();
});

test("what a daemon that was killed left of one, its token too, is gone when the next starts", async () => {
  const left = join(home, "remotes", "page-left");
  await mkdir(left, { recursive: true });
  await writeFile(join(left, "token"), "the-token-there");
  await started();
  await assert.rejects(stat(left), { code: "ENOENT" });
});

test("a remote the config doesn't name, or can't be called, opens nothing", async () => {
  remotes = {};
  const web = await started();
  await assert.rejects(web.call("open", { remote: "elsewhere" }), /no remote called "elsewhere"/);
  await assert.rejects(web.call("open", { remote: "" }));
  assert.deepEqual(await web.call("status"), { running: false });
});
