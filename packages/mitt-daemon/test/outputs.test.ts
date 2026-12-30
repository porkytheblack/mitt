import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { inflateRawSync } from "node:zlib";
import type { DaemonEvent, DaemonPlugin } from "../src/index.js";
import { DELIVERED, EXPECTED, outputsPlugin, type Delivered, type ExpectationView, type Output, type Refused, type ResultList } from "../src/plugins/outputs/index.js";
import { pluginContext } from "./fixtures/context.js";

const signal = new AbortController().signal;
const THREAD = "thread-1";

let base: string;
let home: string;
let work: string;
let plugin: DaemonPlugin;
let events: DaemonEvent[];

const start = async (): Promise<DaemonPlugin> => {
  const started = outputsPlugin();
  await started.start!(pluginContext(home, { emit: (event) => events.push(event) }));
  return started;
};
const call = <T>(method: string, params: Record<string, unknown>) => plugin.methods![method]!({ threadId: THREAD, ...params }, { signal }) as Promise<T>;
const list = () => call<ResultList>("list", {});
const expect = async (expects: unknown, more: Record<string, unknown> = {}) => (await call<{ expects: ExpectationView[] }>("expect", { expects, ...more })).expects;
const handOver = (params: Record<string, unknown>) => call<Delivered | Refused>("deliver", { runId: "run-1", ...params });
const deliver = async (params: Record<string, unknown>): Promise<Delivered> => {
  const answer = await handOver(params);
  assert.ok("output" in answer, `refused: ${JSON.stringify(answer)}`);
  return answer;
};
/** What it was refused as, and why. */
const refusal = async (params: Record<string, unknown>): Promise<[expected: string, problem: string]> => {
  const answer = await handOver(params);
  assert.ok("refused" in answer, `taken: ${JSON.stringify(answer)}`);
  return [answer.refused.expected, answer.refused.problem];
};
/** Puts a file in the project, and answers with its path. */
const put = async (name: string, content: string | Uint8Array = name): Promise<string> => {
  const path = join(work, name);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
  return path;
};
const file = async (name: string, content?: string | Uint8Array) => ({ file: await put(name, content), source: name });
const read = async ({ id }: Output, version?: number) => {
  const served = await plugin.files!.file!({ threadId: THREAD, id, ...(version ? { version: String(version) } : {}) }, { signal });
  return { ...served, content: await readFile(served.path, "utf8") };
};
/** Everything the plugin keeps, but the folder it works in. */
const kept = async () => (await readdir(home, { recursive: true })).filter((path) => !path.startsWith(".drafts")).sort();

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "outputs-")));
  home = join(base, "home");
  work = join(base, "project");
  await mkdir(work, { recursive: true });
  events = [];
  plugin = await start();
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("handing something over", () => {
  test("a file is kept as it was, with what it is", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGP4z8AAQhAKAAAp8gP9H0f0GQAAAABJRU5ErkJggg==", "base64");
    const { output } = await deliver({ ...(await file("renders/front.png", png)), title: "The front", note: "From the left.", callUid: "call-1" });
    assert.equal(output.name, "front.png");
    assert.deepEqual([output.kind, output.mediaType, output.bytes, output.size, output.version], ["file", "image/png", png.length, { width: 2, height: 3 }, 1]);
    assert.deepEqual([output.title, output.note, output.callUid, output.runId, output.source], ["The front", "From the left.", "call-1", "run-1", "renders/front.png"]);

    await writeFile(join(work, "renders/front.png"), "changed since");
    const served = await plugin.files!.file!({ threadId: THREAD, id: output.id }, { signal });
    assert.deepEqual(await readFile(served.path), png);
    assert.equal((await stat(served.path)).mode & 0o777, 0o600);
  });

  test("the same file again is a new version, and every version stays", async () => {
    const first = await deliver(await file("report.md", "# One"));
    const second = await deliver({ ...(await file("report.md", "# Two, longer")), runId: "run-2" });
    assert.equal(second.output.id, first.output.id);
    assert.equal(second.output.version, 2);
    const { outputs } = await list();
    assert.equal(outputs.length, 1);
    assert.deepEqual(outputs[0]!.versions!.map(({ version, bytes, runId }) => [version, bytes, runId]), [[2, 13, "run-2"], [1, 5, "run-1"]]);
    assert.equal((await read(first.output, 1)).content, "# One");
    assert.equal((await read(first.output)).content, "# Two, longer");
    // Only an exact version is the same for ever.
    assert.equal((await read(first.output, 1)).lasting, true);
    assert.equal((await read(first.output)).lasting, false);
    await assert.rejects(read(first.output, 3), /has no version 3/);
  });

  test("two files of the same name are two results, told apart by their folders", async () => {
    await deliver(await file("site/index.html"));
    const other = await deliver(await file("docs/index.html"));
    assert.equal(other.output.name, "docs/index.html");
    const again = await deliver(await file("site/index.html", "newer"));
    assert.deepEqual([again.output.name, again.output.version], ["index.html", 2]);
    assert.equal((await list()).outputs.length, 2);
  });

  test("two runs handing over the same name at once make two versions", async () => {
    const both = await Promise.all([
      deliver({ ...(await file("a/lamp.glb", "from run a")), name: "lamp.glb", runId: "run-a" }),
      deliver({ ...(await file("b/lamp.glb", "from run b")), name: "lamp.glb", runId: "run-b" }),
    ]);
    assert.deepEqual(both.map(({ output }) => output.version).sort(), [1, 2]);
    const [result, ...others] = (await list()).outputs;
    assert.equal(others.length, 0);
    for (const { version, runId } of result!.versions!) assert.equal((await read(result!, version)).content, `from ${runId.replace("-", " ")}`);
  });

  test("newest first, also when all were handed over within one millisecond", async () => {
    for (const name of ["a.txt", "b.txt", "c.txt"]) await deliver(await file(name));
    await deliver(await file("a.txt", "again"));
    assert.deepEqual((await list()).outputs.map(({ name }) => name), ["a.txt", "c.txt", "b.txt"]);
  });

  test("JSON is kept as a value, and read as a file when it is long", async () => {
    const small = await deliver({ name: "stats", value: { triangles: 1204, parts: ["base", "shade"] } });
    assert.deepEqual([small.output.kind, small.output.mediaType, small.output.value], ["json", "application/json", { triangles: 1204, parts: ["base", "shade"] }]);
    const served = await read(small.output);
    assert.equal(served.name, "stats.json");
    assert.deepEqual(JSON.parse(served.content), small.output.value);

    const long = await deliver({ name: "points.json", value: Array.from({ length: 20_000 }, (_, index) => index) });
    assert.equal(long.output.name, "points");
    assert.equal(long.output.value, undefined);
    assert.equal(JSON.parse((await read(long.output)).content).length, 20_000);
    const nothing = await deliver({ name: "nothing", value: null });
    assert.equal(nothing.output.value, null);
    await assert.rejects(deliver({ value: 3 }), /Give the value a name/);
  });

  test("a value of some length stays out of the events", async () => {
    await deliver({ name: "short", value: "a" });
    await deliver({ name: "long", value: "a".repeat(10_000) });
    const [short, long] = events.filter(({ type }) => type === DELIVERED).map(({ data }) => (data as { output: Output }).output);
    assert.equal(short!.value, "a");
    assert.equal(long!.value, undefined);
    assert.equal((await list()).outputs[0]!.value, "a".repeat(10_000));
  });

  test("text that is nowhere on disk is a file like any other", async () => {
    const { output } = await deliver({ name: "plan.md", text: "# Plan" });
    assert.deepEqual([output.kind, output.mediaType, output.name], ["file", "text/markdown", "plan.md"]);
    await assert.rejects(deliver({ text: "# Plan" }), /Give the text a name/);
  });

  test("what isn't a file, isn't there or isn't clear is refused, and nothing is kept", async () => {
    const real = await put("real.txt");
    await symlink(real, join(work, "link.txt"));
    await assert.rejects(deliver({ file: join(work, "gone.txt"), source: "gone.txt" }), /gone\.txt isn't there/);
    await assert.rejects(deliver({ file: work, source: "." }), /isn't a file/);
    await assert.rejects(deliver({ file: join(work, "link.txt"), source: "link.txt" }), /isn't a file/);
    await assert.rejects(deliver({ file: "real.txt" }), /absolute path/);
    await assert.rejects(deliver({ file: real, value: 1 }), /takes one of/);
    await assert.rejects(deliver({}), /takes one of/);
    await assert.rejects(call("deliver", { file: real }), /"runId" is required/);
    await assert.rejects(call("deliver", { threadId: "../other", runId: "run-1", file: real }), /"threadId" must be/);
    assert.deepEqual(await kept(), []);
    assert.deepEqual(await readdir(join(home, ".drafts")), []);
  });
});

describe("names of results", () => {
  const named = async (name: string) => (await deliver({ ...(await file("lamp.glb")), name })).output.name;

  test("may hold folders, spaces and letters of any script, and get the file's ending", async () => {
    assert.equal(await named("models/desk lamp"), "models/desk lamp.glb");
    assert.equal(await named("\\models\\ランプ.glb"), "models/ランプ.glb");
    assert.equal(await named("  /a//b/lamp.glb/ "), "a/b/lamp.glb");
    assert.equal(await named("v1.2/lamp"), "v1.2/lamp.glb");
    assert.equal(await named("lamp v1.2"), "lamp v1.2.glb");
    assert.equal(await named("lamp.png"), "lamp.png");
    assert.equal(await named('a<b>:"c"\u0000\u202e.glb'), "a_b___c___.glb");
  });

  test("never lead out of the folder someone saves them in", async () => {
    for (const name of ["../lamp.glb", "a/../../lamp.glb", "..", ".", "a/./b.glb", "..\\lamp.glb"]) await assert.rejects(named(name), /can't hold "\." or "\.\."/, name);
    await assert.rejects(named("///"), /can't be empty/);
    await assert.rejects(named("a/".repeat(190) + "lamp.glb".repeat(5)), /at most 400 characters/);
  });

  test("are the same whatever their capitals, and however their letters were composed", async () => {
    await named("Café.glb");
    await deliver({ ...(await file("other.glb", "other")), name: "cafe\u0301.GLB" });
    const { outputs } = await list();
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0]!.version, 2);
  });

  test("a very long one is cut to what a disk takes, its ending kept", async () => {
    const name = await named(`${"é".repeat(190)}.glb`);
    assert.ok(Buffer.byteLength(name) <= 200, name);
    assert.match(name, /^é+\.glb$/);
  });
});

describe("folders", () => {
  test("become one zip with every file in it", async () => {
    const files = [
      { name: "index.html", path: await put("site/index.html", "<h1>Hi</h1>") },
      { name: "img/été.txt", path: await put("site/img/été.txt", "sun ".repeat(10_000)) },
      { name: "empty", path: await put("site/empty", "") },
    ];
    const { output } = await deliver({ files, folder: join(work, "site"), source: "site" });
    assert.deepEqual([output.name, output.kind, output.mediaType, output.entries], ["site.zip", "file", "application/zip", 3]);
    const served = await plugin.files!.file!({ threadId: THREAD, id: output.id }, { signal });
    const entries = unzip(await readFile(served.path));
    assert.deepEqual(entries.map(({ name }) => name), files.map(({ name }) => name));
    for (const [index, { path }] of files.entries()) assert.equal(entries[index]!.content.toString("utf8"), await readFile(path, "utf8"));
    assert.ok(output.bytes < 1_000, `${output.bytes} bytes: it is packed`);
    // A folder is a zip whatever it is called.
    assert.equal((await deliver({ files, folder: join(work, "site"), name: "site.html" })).output.name, "site.html.zip");
  });

  test("open with what this computer opens zips with", { skip: process.platform === "win32" }, async (t) => {
    const { output } = await deliver({ files: [{ name: "a b/c.txt", path: await put("c.txt", "hello") }], folder: work });
    const served = await plugin.files!.file!({ threadId: THREAD, id: output.id }, { signal });
    const said = await new Promise<string>((resolve) => execFile("unzip", ["-t", served.path], (error, stdout) => resolve(error?.code === "ENOENT" ? "" : stdout)));
    if (!said) return t.skip("no unzip here");
    assert.match(said, /No errors detected/);
  });

  test("with a web page at the top are that page, with all it came with", async () => {
    const site = async (...names: ReadonlyArray<string>) => Promise.all(names.map(async (name) => ({ name, path: await put(`site/${name}`, `this is ${name}`) })));
    const served = async (id: string, path?: string, version?: string) => {
      const found = await plugin.files!.page!({ threadId: THREAD, id, ...(path === undefined ? {} : { path }), ...(version ? { version } : {}) }, { signal });
      return { ...found, content: await readFile(found.path, "utf8") };
    };
    const { output } = await deliver({ files: await site("index.html", "styles.css", "js/app.js", "about/index.html"), folder: join(work, "site"), source: "site" });
    assert.deepEqual([output.page, output.name, (await list()).outputs[0]!.page], ["index.html", "site.zip", "index.html"]);
    for (const [path, name, mediaType] of [[undefined, "index.html", "text/html"], ["styles.css", "styles.css", "text/css"], ["/js/app.js", "js/app.js", "text/javascript"], ["about/", "about/index.html", "text/html"], ["../../index.html", "index.html", "text/html"]] as const) {
      const found = await served(output.id, path);
      assert.deepEqual([found.name, found.mediaType, found.content, found.lasting], [name, mediaType, `this is ${name}`, false], path);
    }
    for (const path of ["nothing.css", "js", "../index.json", "js/../../1.zip", "a\\b", "\0"]) await assert.rejects(served(output.id, path), /The page has no/, path);

    // The next version is the next page, and the one before stays as it was.
    await put("site/index.html", "changed");
    const next = await deliver({ files: [{ name: "index.html", path: join(work, "site/index.html") }], folder: join(work, "site"), source: "site" });
    assert.deepEqual([next.output.version, (await served(output.id)).content, (await served(output.id, "", "1")).content], [2, "changed", "this is index.html"]);
    await assert.rejects(served(output.id, "styles.css"), /The page has no "styles\.css"/);

    assert.equal((await deliver({ files: await site("tour.html", "a.css"), folder: work, name: "tour" })).output.page, "tour.html", "the only page there is");
    assert.equal((await deliver({ files: await site("one.html", "two.html"), folder: work, name: "two" })).output.page, undefined, "which of them isn't known");
    assert.equal((await deliver({ files: await site("deep/index.html"), folder: work, name: "deep" })).output.page, undefined);
    const alone = (await deliver(await file("alone.html", "<h1>Hi</h1>"))).output;
    assert.equal((await served(alone.id)).content, "<h1>Hi</h1>");
    await assert.rejects(served(alone.id, "styles.css"), /alone\.html came without "styles\.css"/);
    await assert.rejects(served((await deliver(await file("notes.md"))).output.id), /notes\.md is no web page/);
  });

  test("take only files, under names that stay inside whatever folder they are unpacked in", async () => {
    const path = await put("a.txt");
    for (const name of ["../a.txt", "/a.txt", "a//b.txt", "a/../b.txt", "a\\b.txt", ""]) {
      await assert.rejects(deliver({ files: [{ name, path }], folder: work }), /relative "name"/, name);
    }
    await symlink(path, join(work, "link.txt"));
    await assert.rejects(deliver({ files: [{ name: "link.txt", path: join(work, "link.txt") }], folder: work }));
    await assert.rejects(deliver({ files: [{ name: "a.txt", path }] }), /"folder"/);
    assert.deepEqual(await kept(), []);
    assert.deepEqual(await readdir(join(home, ".drafts")), []);
  });
});

describe("what is expected", () => {
  const states = (expects: ReadonlyArray<ExpectationView>) => expects.map(({ name, met, have }) => [name, met, have]);

  test("is met by what goes by its name, or by the only one a name fits", async () => {
    await expect([{ name: "model", kind: "file", match: ["*.glb", "*.gltf"] }, { name: "report", kind: "file" }, { name: "stats", kind: "json" }]);
    assert.equal((await deliver(await file("out/lamp.GLB"))).output.meets, "model");
    assert.equal((await deliver(await file("Report.pdf"))).output.meets, "report");
    const { output, expects } = await deliver({ value: { triangles: 3 } });
    assert.deepEqual([output.name, output.meets], ["stats", "stats"]);
    assert.deepEqual(states(expects), [["model", true, 1], ["report", true, 1], ["stats", true, 1]]);
    assert.equal((await deliver(await file("notes.txt"))).output.meets, undefined);
  });

  test("says when a name could be several, and takes whichever is said", async () => {
    await expect([{ name: "front", kind: "file", match: ["*.png"] }, { name: "side", kind: "file", match: ["*.png"] }]);
    const unclear = await deliver(await file("render-1.png"));
    assert.deepEqual([unclear.output.meets, unclear.unsure], [undefined, ["front", "side"]]);
    const said = await deliver({ ...(await file("render-1.png")), expected: "Front" });
    assert.deepEqual([said.output.meets, said.output.version, said.unsure], ["front", 2, undefined]);
    // Only one is still wanted, so the next picture is that one.
    assert.equal((await deliver(await file("render-2.png"))).output.meets, "side");
    // And what was the front before still is.
    assert.equal((await deliver(await file("render-1.png", "better"))).output.meets, "front");
    await assert.rejects(deliver({ ...(await file("render-3.png")), expected: "back" }), /Nothing called "back" is expected\. What is: "front", "side"/);
  });

  test("a file that doesn't fit is refused with why, and nothing is kept of it", async () => {
    await expect([{ name: "model", kind: "file", match: ["*.glb"] }, { name: "stats", kind: "json", schema: { type: "object", required: ["triangles"], properties: { triangles: { type: "integer", minimum: 1 } } } }]);
    const before = await kept();
    assert.deepEqual(await refusal({ ...(await file("lamp.stl")), expected: "model" }), ["model", "it must be called *.glb, not lamp.stl"]);
    assert.deepEqual(await refusal({ value: { triangles: "many" } }), ["stats", 'triangles must be a whole number, not "many"']);
    assert.deepEqual(await refusal({ value: {}, expected: "Model" }), ["model", "it must be a file, not a value"]);
    await assert.rejects(deliver({ ...(await file("lamp.glb")), expected: "stats" }), /lamp\.glb isn't JSON/);
    assert.deepEqual(await kept(), before);
    // The same name with another ending is something else, and welcome.
    assert.equal((await deliver(await file("model.stl"))).output.meets, undefined);
  });

  test("a .json file can be the value that was asked for", async () => {
    await expect([{ name: "stats", kind: "json", schema: { required: ["parts"] } }]);
    assert.deepEqual(await refusal(await file("out/stats.json", '{ "triangles": 1 }')), ["stats", "parts is missing"]);
    const { output } = await deliver(await file("out/stats.json", '{ "parts": 2 }'));
    assert.deepEqual([output.kind, output.name, output.value, output.meets], ["json", "stats", { parts: 2 }, "stats"]);
    // Nothing asked for it, so it is the file it looks like.
    assert.equal((await deliver(await file("package.json", "{}"))).output.kind, "file");
  });

  test("several are wanted: each result counts once, however often it is made again", async () => {
    await expect([{ name: "renders", kind: "file", match: ["*.png"], atLeast: 2 }]);
    await deliver(await file("a.png"));
    const again = await deliver(await file("a.png", "again"));
    assert.deepEqual(states(again.expects), [["renders", false, 1]]);
    assert.deepEqual(states((await deliver(await file("b.png"))).expects), [["renders", true, 2]]);
  });

  test("a new list keeps what is still on it, and asks afresh when told to", async () => {
    await deliver(await file("report.md", "from before"));
    await expect([{ name: "report", kind: "file" }, { name: "model", kind: "file", match: ["*.glb"] }]);
    // What was there before anything was asked for doesn't count.
    assert.deepEqual(states((await list()).expects), [["report", false, 0], ["model", false, 0]]);
    await deliver(await file("report.md", "newer"));
    await deliver(await file("lamp.glb"));

    const more = await expect([{ name: "Report", kind: "file" }, { name: "model", kind: "file", match: ["*.gltf"] }, { name: "stats", kind: "json" }]);
    // A .glb is no longer what is wanted.
    assert.deepEqual(states(more), [["Report", true, 1], ["model", false, 0], ["stats", false, 0]]);
    assert.equal((await list()).outputs.find(({ name }) => name === "report.md")!.meets, "Report");
    assert.deepEqual(states(await expect([{ name: "report", kind: "file" }], { anew: true })), [["report", false, 0]]);
    assert.deepEqual(await expect([]), []);
  });

  test("clients hear of it only when something about it changed", async () => {
    const heard = () => events.filter(({ type }) => type === EXPECTED).map(({ data, conversationId, runId }) => [conversationId, runId, (data as { threadId: string }).threadId, states((data as { expects: ExpectationView[] }).expects)]);
    await expect([{ name: "report", kind: "file" }]);
    await expect([{ name: "report", kind: "file" }]);
    await deliver(await file("other.txt"));
    await deliver(await file("report.md"));
    await deliver(await file("report.md", "again"));
    assert.deepEqual(heard(), [
      [THREAD, undefined, THREAD, [["report", false, 0]]],
      [THREAD, "run-1", THREAD, [["report", true, 1]]],
    ]);
  });

  test("what can't be asked for is refused before any work is done", async () => {
    const refused = async (expects: unknown, why: RegExp) => assert.rejects(expect(expects), why);
    await refused({ name: "a" }, /must be a list/);
    await refused([{ kind: "file" }], /expects\[0\]: "name" must be/);
    await refused([{ name: "a", kind: "picture" }], /"kind" must be "file", "json" or "place"/);
    await refused([{ name: "a", kind: "file" }, { name: "A", kind: "json" }], /names "A" twice/);
    await refused([{ name: "a", kind: "json", match: ["*.json"] }], /are for files/);
    await refused([{ name: "a", kind: "file", schema: {} }], /is for JSON/);
    await refused([{ name: "a", kind: "file", match: [] }], /"match" must be a list/);
    await refused([{ name: "a", kind: "file", atLeast: 0 }], /"atLeast" must be/);
    await refused([{ name: "a", kind: "json", schema: { type: "thing" } }], /"type" must be one of/);
    await refused([{ name: "a", kind: "json", schema: { $ref: "https://example.com/a.json" } }], /can only name a part of the same schema/);
    await refused([{ name: "a", kind: "json", schema: { $ref: "#" } }], /refers to itself without end/);
    await refused([{ name: "a", kind: "json", schema: { description: "x".repeat(70_000) } }], /at most 64 KB/);
    assert.deepEqual((await list()).expects, []);
  });
});

describe("something that is somewhere", () => {
  const site = { what: "site", url: "https://lamps.example" };
  const code = { what: "repository", url: "https://git.example/acme/lamps.git", branch: "main", commit: "0123abc", unpushed: 0 };
  const at = (...places: ReadonlyArray<Record<string, unknown>>) => ({ where: { places } });

  test("is kept with where it is and what to know of it, and read as a file too", async () => {
    const where = { places: [site, code, { what: "folder", folder: "/work/lamps/", uncommitted: 2 }], facts: { " deploy ": "npm run deploy", "settings it needs": "MAIL_FROM" }, carryOn: " The form is in contact.html. " };
    const { output } = await deliver({ where, title: "The lamp shop" });
    const kept = {
      places: [{ what: "site", url: "https://lamps.example/" }, { what: "repository", url: "https://git.example/acme/lamps.git", branch: "main", commit: "0123abc" }, { what: "folder", folder: "/work/lamps", uncommitted: 2 }],
      facts: { deploy: "npm run deploy", "settings it needs": "MAIL_FROM" },
      carryOn: "The form is in contact.html.",
    };
    assert.deepEqual([output.kind, output.name, output.title, output.mediaType, output.value], ["place", "lamps.example", "The lamp shop", "application/json", undefined]);
    assert.deepEqual(output.where, kept);
    assert.deepEqual((events[0]!.data as { output: Output }).output.where, kept);
    assert.deepEqual((await list()).outputs[0]!.where, kept);
    const served = await read(output);
    assert.equal(served.name, "lamps.example.json");
    assert.deepEqual(JSON.parse(served.content), kept);
  });

  test("goes by its first place, and is the same result while it is there", async () => {
    const names = [];
    for (const place of [{ what: "site", url: "https://lamps.example/shop/" }, code, { what: "pull-request", url: "https://git.example/acme/lamps/pull/12" }, { what: "folder", folder: "/work/lamps" }]) names.push((await deliver(at(place))).output.name);
    assert.deepEqual(names, ["lamps.example/shop", "acme/lamps", "acme/lamps/pull/12", "lamps"]);
    const again = await deliver(at({ ...code, commit: "4567def" }));
    assert.deepEqual([again.output.name, again.output.version], ["acme/lamps", 2]);
    const moved = await deliver({ ...at({ what: "site", url: "https://new.lamps.example" }), name: "lamps.example/shop" });
    assert.deepEqual([moved.output.version, moved.output.where!.places[0]!.url], [2, "https://new.lamps.example/"]);
    // What it was before is still there to be read.
    assert.equal(JSON.parse((await read(moved.output, 1)).content).places[0].url, "https://lamps.example/shop/");
  });

  test("can be asked for, by what has to be there", async () => {
    await expect([{ name: "shop", kind: "place", what: "site" }, { name: "code", kind: "place", what: "repository" }, { name: "plan", kind: "file" }]);
    assert.deepEqual(await refusal({ ...at(code), expected: "shop" }), ["shop", "one of its places must be a site, and it has a repository"]);
    assert.deepEqual(await refusal({ ...(await file("a.html")), expected: "shop" }), ["shop", "it must be a place, where something is, not a file"]);
    assert.deepEqual(await refusal({ ...at(site), expected: "plan" }), ["plan", "it must be a file, not a place"]);
    // It could be either, and nobody said which.
    assert.deepEqual((await deliver({ ...at({ what: "site", url: "https://old.lamps.example" }, code), name: "all of it" })).unsure, ["shop", "code"]);
    assert.deepEqual((({ output }) => [output.name, output.meets])(await deliver(at(site))), ["shop", "shop"]);
    // Only the code is still wanted.
    const { output, expects } = await deliver(at(code, site));
    assert.deepEqual([output.name, output.meets, expects.map(({ met }) => met)], ["code", "code", [true, true, false]]);
    // Asked for something else, it is still there, but not what is wanted.
    assert.deepEqual((await expect([{ name: "shop", kind: "place", what: "package" }])).map(({ met }) => met), [false]);
    assert.equal((await list()).outputs.find(({ name }) => name === "shop")!.meets, undefined);
  });

  test("any place will do where nothing is said of it", async () => {
    await expect([{ name: "result", kind: "place" }]);
    assert.equal((await deliver({ ...at(site), name: "the shop" })).output.meets, "result");
    for (const [wrong, why] of [[{ what: "house" }, /"what" must be one of site/], [{ match: ["*"] }, /aren't for a place/], [{ schema: {} }, /aren't for a place/]] as const) {
      await assert.rejects(expect([{ name: "a", kind: "place", ...wrong }]), why);
    }
    await assert.rejects(expect([{ name: "a", kind: "file", what: "site" }]), /"what" is for a place/);
  });

  test("is refused when nobody else could get there, or it says too much", async () => {
    const refused = async (where: unknown, why: RegExp) => assert.rejects(deliver({ where }), why);
    const url = async (address: unknown, why: RegExp) => refused(at({ what: "site", url: address }).where, why);
    for (const host of ["localhost:3000", "app.localhost", "127.0.0.1:8080", "127.1", "0.0.0.0:80", "[::1]:3000", "[::ffff:127.0.0.1]", "2130706433"]) await url(`http://${host}/`, /leads whoever opens it to their own computer/);
    await url("https://me:secret@lamps.example", /has a name or a password in it/);
    for (const address of ["lamps.example", "javascript:alert(1)", "file:///etc/hosts", "ftp://lamps.example", "https://", 3, ""]) await url(address, /must be (a whole address|an address)/);
    await url(`https://lamps.example/${"a".repeat(2_000)}`, /at most 2000 characters/);
    await refused([], /"where" must be an object/);
    await refused({ places: [] }, /"where\.places" must be a list of 1 to 12/);
    await refused({ places: [site], secret: 1 }, /"where" has no "secret"/);
    await refused({ places: [{ ...site, password: "x" }] }, /"where\.places\[0\]" has no "password"/);
    await refused({ places: [{ what: "site" }] }, /either a "url" or a "folder"/);
    await refused({ places: [{ ...site, folder: "/work" }] }, /either a "url" or a "folder"/);
    await refused({ places: [{ what: "folder", url: site.url }] }, /takes "folder", not "url"/);
    await refused({ places: [{ what: "folder", folder: "lamps" }] }, /must be an absolute path/);
    await refused({ places: [{ what: "shop", url: site.url }] }, /must be one of site, repository/);
    await refused({ places: [{ ...code, commit: "HEAD" }] }, /must be a commit's hash/);
    await refused({ places: [site, { ...site, label: "again" }] }, /names https:\/\/lamps\.example\/ twice/);
    await refused({ places: [site], facts: { host: 3 } }, /"where\.facts\.host" must be text/);
    await refused({ places: [site], facts: { host: " " } }, /is empty\. Leave it out/);
    await refused({ places: [site], facts: Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`fact ${index}`, "x".repeat(900)])) }, /at most 8 KB/);
    assert.deepEqual(await kept(), []);
  });
});

describe("a daemon that stopped", () => {
  test("half way through a write has lost nothing, and leaves nothing behind", async () => {
    const { output } = await deliver(await file("report.md", "# One"));
    // As it was cut off: a draft half written, and a copy in place that the index doesn't name yet.
    await writeFile(join(home, ".drafts", "half"), "# Tw");
    await writeFile(join(home, THREAD, output.id, "2.md"), "# Tw");

    plugin = await start();
    assert.deepEqual(await readdir(join(home, ".drafts")), []);
    assert.deepEqual((await list()).outputs.map(({ name, version }) => [name, version]), [["report.md", 1]]);
    const { output: next } = await deliver(await file("report.md", "# Two"));
    assert.equal(next.version, 2);
    assert.equal((await read(next, 2)).content, "# Two");
  });

  test("finds what is expected as it was", async () => {
    await expect([{ name: "report", kind: "file", description: "What you found." }]);
    plugin = await start();
    assert.deepEqual((await list()).expects, [{ name: "report", kind: "file", description: "What you found.", met: false, have: 0 }]);
  });

  test("an index that can't be read is never written over", async () => {
    await deliver(await file("report.md"));
    const index = join(home, THREAD, "index.json");
    await writeFile(index, '{ "version": 2, "results": {} }');
    await assert.rejects(list(), /isn't a list of results/);
    await assert.rejects(deliver(await file("other.md")), /isn't a list of results/);
    assert.equal(await readFile(index, "utf8"), '{ "version": 2, "results": {} }');
  });
});

/** Reads a zip by its directory, as programs do. */
function unzip(archive: Buffer): Array<{ name: string; content: Buffer }> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  return Array.from({ length: count }, () => {
    const [packed, size, nameLength] = [archive.readUInt32LE(at + 20), archive.readUInt32LE(at + 24), archive.readUInt16LE(at + 28)];
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const local = archive.readUInt32LE(at + 42);
    const from = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const content = inflateRawSync(archive.subarray(from, from + packed));
    assert.equal(content.length, size);
    at += 46 + nameLength;
    return { name, content };
  });
}
