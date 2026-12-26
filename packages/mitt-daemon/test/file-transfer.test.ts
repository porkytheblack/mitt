import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { daemonPaths, startDaemon, type Daemon, type DaemonApp, type DaemonPlugin } from "../src/index.js";
import { DaemonClient, DaemonError } from "../src/client/index.js";
import { outputsPlugin, type Delivered } from "../src/plugins/outputs/index.js";
import { uploadsFolder, uploadsPlugin, type Upload } from "../src/plugins/uploads/index.js";

const app: DaemonApp = { name: "Fixture", foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) }, route: "waiter" };
const MB = 1024 * 1024;
const THREAD = "thread-1";

let base: string;
let home: string;
let daemon: Daemon;
let client: DaemonClient;

/** Serves whatever path it is asked for, as whatever it is said to be. */
const shelf: DaemonPlugin = {
  name: "shelf",
  files: { read: async ({ path = "", name = "file", type = "text/plain" }) => ({ path, name, mediaType: type }) },
};

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "file-transfer-")));
  home = join(base, "home");
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  daemon = await startDaemon({ home, app, plugins: [shelf, outputsPlugin(), uploadsPlugin({ maxBytes: 3 * MB })], log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const put = async (name: string, content: string | Uint8Array): Promise<string> => {
  const path = join(base, name);
  await writeFile(path, content);
  return path;
};
const header = (response: Response, name: string) => response.headers.get(name);
const url = (path: string) => `${daemon.url}/daemon/files/${path}`;
const asked = (path: string, init: RequestInit = {}) => fetch(url(path), { ...init, headers: { authorization: `Bearer ${daemon.token}`, ...init.headers } });

describe("reading a file", () => {
  test("whole, with what it is and what to call it", async () => {
    const path = await put("a.txt", "héllo");
    const response = await client.file("shelf.read", { path, name: "notes/résumé \"1\".txt" });
    assert.equal(response.status, 200);
    assert.equal(header(response, "content-type"), "text/plain; charset=utf-8");
    assert.equal(header(response, "content-length"), "6");
    assert.equal(header(response, "accept-ranges"), "bytes");
    assert.equal(header(response, "cache-control"), "no-store");
    assert.equal(header(response, "content-disposition"), "inline; filename=\"r_sum_ _1_.txt\"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%221%22.txt");
    assert.equal(await response.text(), "héllo");
    const saved = await client.file("shelf.read", { path, name: "a.txt", download: 1 });
    assert.match(header(saved, "content-disposition") ?? "", /^attachment; /);
  });

  test("in part, as a player or a preview asks for it", async () => {
    const path = await put("digits", "0123456789");
    const part = async (range: string) => {
      const response = await client.file("shelf.read", { path }, { range });
      return [response.status, header(response, "content-range"), await response.text()];
    };
    assert.deepEqual(await part("bytes=0-3"), [206, "bytes 0-3/10", "0123"]);
    assert.deepEqual(await part("bytes=7-"), [206, "bytes 7-9/10", "789"]);
    assert.deepEqual(await part("bytes=-2"), [206, "bytes 8-9/10", "89"]);
    assert.deepEqual(await part("bytes=0-99999"), [206, "bytes 0-9/10", "0123456789"]);
    // What can't be read as one part is the whole file.
    assert.deepEqual(await part("bytes=0-1,4-5"), [200, null, "0123456789"]);
    assert.deepEqual(await part("lines=1-2"), [200, null, "0123456789"]);
    assert.deepEqual(await part("bytes=5-2"), [200, null, "0123456789"]);

    const beyond = await asked(`shelf.read?path=${encodeURIComponent(path)}`, { headers: { range: "bytes=10-" } });
    assert.deepEqual([beyond.status, header(beyond, "content-range")], [416, "bytes */10"]);
  });

  test("an empty one, and one that is only asked about", async () => {
    const empty = await put("empty", "");
    const response = await client.file("shelf.read", { path: empty });
    assert.deepEqual([response.status, header(response, "content-length"), await response.text()], [200, "0", ""]);
    assert.equal((await asked(`shelf.read?path=${empty}`, { headers: { range: "bytes=0-99" } })).status, 416);

    const about = await asked(`shelf.read?path=${await put("a.bin", Buffer.alloc(5_000))}`, { method: "HEAD" });
    assert.deepEqual([about.status, header(about, "content-length"), await about.text()], [200, "5000", ""]);
  });

  test("nothing in one can run as part of a page, not even an error", async () => {
    const page = await put("page.html", "<script>alert(1)</script>");
    const answers = [
      await asked(`shelf.read?path=${page}&type=text/html`),
      await asked(`shelf.read?path=${page}&type=image/svg%2Bxml`),
      await asked(`shelf.read?path=${page}`, { method: "HEAD" }),
      await asked(`shelf.read?path=${page}&type=${encodeURIComponent("text/html\r\nx-other: 1")}`),
      await asked("shelf.read?path=/nowhere"),
      await asked("shelf.gone"),
      await asked("shelf.read", { method: "PUT", body: "x" }),
    ];
    assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200, 200, 404, 404, 404]);
    for (const answer of answers) {
      assert.equal(header(answer, "x-content-type-options"), "nosniff");
      assert.match(header(answer, "content-security-policy") ?? "", /^sandbox; default-src 'none';/);
    }
    assert.equal(header(answers[3]!, "content-type"), "application/octet-stream");
    assert.equal(header(answers[3]!, "x-other"), null);
  });

  test("needs the token, and says what is wrong as every call does", async () => {
    assert.equal((await fetch(url("shelf.read"))).status, 401);
    await assert.rejects(client.file("shelf.read", { path: join(base, "gone"), name: "gone.txt" }), (error: unknown) => error instanceof DaemonError && error.status === 404 && /gone\.txt is no longer there/.test(error.message));
    await assert.rejects(client.file("shelf.constructor", {}), /shelf\.constructor/);
    await assert.rejects(client.file("shelf.read", { path: base, name: "a folder" }), /a folder isn't a file/);
  });

  test("a result: its latest version is asked for again, an exact one is kept for good", async () => {
    const source = await put("lamp.svg", "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    const { output } = await client.call<Delivered>("outputs.deliver", { threadId: THREAD, runId: "run-1", file: source, source: "lamp.svg" });
    const latest = await client.file("outputs.file", { threadId: THREAD, id: output.id });
    const exact = await client.file("outputs.file", { threadId: THREAD, id: output.id, version: 1 });
    assert.equal(header(latest, "cache-control"), "no-store");
    assert.equal(header(exact, "cache-control"), "private, max-age=31536000, immutable");
    assert.equal(header(exact, "content-type"), "image/svg+xml");
    assert.match(header(exact, "content-security-policy") ?? "", /^sandbox;/);
    assert.equal(await exact.text(), await readFile(source, "utf8"));
    for (const query of [{ threadId: THREAD, id: output.id, version: 2 }, { threadId: THREAD, id: "../../token" }, { threadId: "other", id: output.id }]) {
      await assert.rejects(client.file("outputs.file", query), (error: unknown) => error instanceof DaemonError && error.status === 404);
    }
    await assert.rejects(client.file("outputs.file", { threadId: "../outputs", id: output.id }), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });
});

describe("sending a file", () => {
  const folder = () => uploadsFolder(daemonPaths(home).plugins, THREAD);
  const send = (name: string, body: Parameters<DaemonClient["upload"]>[2], threadId = THREAD) => client.upload<Upload>("uploads.put", { threadId, name }, body);
  const left = async () => readdir(join(daemonPaths(home).plugins, "uploads", ".drafts"));

  test("puts it in the thread's folder, whatever it is sent as", async () => {
    const bytes = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(200_000, 1)]);
    const sent = await send("lamp.glb", bytes);
    assert.deepEqual(sent, { name: "lamp.glb", path: join(folder(), "lamp.glb"), bytes: bytes.length, mediaType: "model/gltf-binary" });
    assert.deepEqual(await readFile(sent.path), bytes);
    assert.equal((await send("a.csv", "a,b\n1,2")).mediaType, "text/csv");
    assert.equal((await send("b.txt", new Blob(["blob"]))).bytes, 4);
    assert.equal((await send("c.txt", Readable.from([Buffer.from("in "), Buffer.from("parts")]))).bytes, 8);
    assert.equal((await send("empty.txt", "")).bytes, 0);
    const { uploads } = await client.call<{ uploads: Upload[] }>("uploads.list", { threadId: THREAD });
    assert.deepEqual(uploads.map(({ name }) => name).sort(), ["a.csv", "b.txt", "c.txt", "empty.txt", "lamp.glb"]);
    assert.equal(uploads[0]!.name, "empty.txt");
    assert.deepEqual(await client.call("uploads.list", { threadId: "nothing-yet" }), { uploads: [] });
  });

  test("a name that is taken gets a number, also when several come at once", async () => {
    const thread = "thread-same";
    const sent = await Promise.all(["one", "two", "three"].map((body) => send("Lamp.tar.gz", body, thread)));
    assert.deepEqual(sent.map(({ name }) => name).sort(), ["Lamp (2).tar.gz", "Lamp (3).tar.gz", "Lamp.tar.gz"]);
    assert.deepEqual((await Promise.all(sent.map(({ path }) => readFile(path, "utf8")))).sort(), ["one", "three", "two"]);
    // Many disks take these for one name.
    assert.equal((await send("LAMP.TAR.GZ", "four", thread)).name, "LAMP (4).TAR.GZ");
  });

  test("a name never chooses where the file goes", async () => {
    const thread = "thread-names";
    const names = ["../../token", "/etc/passwd", "C:\\work\\plan.md", "..", ".", "", "a\u0000b.txt", "Cafe\u0301.txt", "ランプ 🪑.glb", ".env", "a/", `${"x".repeat(300)}.glb`];
    const sent = [];
    for (const name of names) sent.push((await send(name, "x", thread)).name);
    assert.deepEqual(sent.slice(0, 11), ["token", "passwd", "plan.md", "file", "file (2)", "file (3)", "a_b.txt", "Café.txt", "ランプ 🪑.glb", ".env", "a"]);
    assert.match(sent[11]!, /^x{196}\.glb$/);
    assert.deepEqual((await readdir(uploadsFolder(daemonPaths(home).plugins, thread))).map((name) => name.normalize("NFC")).sort(), [...sent].sort());
    await assert.rejects(send("a.txt", "x", "../plugins"), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });

  test("one that is too large is refused with why, though it was still being sent", async () => {
    let read = 0;
    const endless = Readable.from((function* () {
      for (; read < 40; read++) yield Buffer.alloc(MB);
    })());
    await assert.rejects(send("huge.bin", endless), (error: unknown) => error instanceof DaemonError && error.status === 400 && /too large: at most 3 MB/.test(error.message));
    assert.deepEqual(await left(), []);
    assert.ok(!(await readdir(folder())).includes("huge.bin"));
  });

  test("one that is cut off leaves nothing", async () => {
    const request = httpRequest(url(`uploads.put?threadId=${THREAD}&name=half.bin`), { method: "PUT", headers: { authorization: `Bearer ${daemon.token}`, "content-length": String(2 * MB) } });
    request.on("error", () => undefined);
    request.write(Buffer.alloc(MB));
    await until(async () => (await left()).length === 1);
    request.destroy();
    await until(async () => (await left()).length === 0);
    assert.ok(!(await readdir(folder())).includes("half.bin"));
  });

  test("goes to a plugin that takes files, and to nobody without the token", async () => {
    await assert.rejects(client.upload("shelf.read", {}, "x"), /shelf\.read/);
    const refused = await fetch(url(`uploads.put?threadId=${THREAD}&name=a.txt`), { method: "PUT", body: "x" });
    assert.equal(refused.status, 401);
  });
});

test("a call may carry as much as a message does", async () => {
  const value = "x".repeat(2 * MB);
  const { output } = await client.call<Delivered>("outputs.deliver", { threadId: THREAD, runId: "run-1", name: "long", value });
  assert.equal(output.bytes, value.length + 2);
  await assert.rejects(client.open(`/${value}`), /too large: at most 1 MB/);
});

async function until(done: () => Promise<boolean>): Promise<void> {
  for (let waited = 0; waited < 5_000; waited += 10) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("It never happened.");
}
