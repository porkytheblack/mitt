import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DaemonEvent, DaemonPlugin, Workspace } from "../src/plugin.js";
import { lspPlugin, type LspPluginOptions, type LspServerConfig, type RunningServer } from "../src/plugins/lsp/index.js";
import { encodeMessage, ErrorCode, FrameDecoder, JsonRpcConnection, RpcError } from "../src/plugins/lsp/jsonrpc.js";
import { errorNotes } from "../src/plugins/lsp/notes.js";
import { answerServerRequest, type Diagnostic } from "../src/plugins/lsp/protocol.js";
import { findExecutable } from "../src/which.js";
import { pluginContext } from "./fixtures/context.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/fake-lsp.mjs", import.meta.url));

let scratch: string;
let counter = 0;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "mitt-lsp-"));
});

after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A fresh folder under the scratch directory. */
async function folder(name: string): Promise<string> {
  const path = join(scratch, `${name}-${++counter}`);
  await mkdir(path, { recursive: true });
  return path;
}

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

async function waitFor(what: string, condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ── Framing and JSON-RPC ─────────────────────────────────────────────────────

test("the decoder reads a message split into single bytes, multibyte text included", () => {
  const message = { jsonrpc: "2.0" as const, method: "note", params: { text: "héllo ✓ 🎉" } };
  const bytes = encodeMessage(message);
  const decoder = new FrameDecoder();
  const bodies: string[] = [];
  for (let index = 0; index < bytes.length; index++) bodies.push(...decoder.push(bytes.subarray(index, index + 1)));
  assert.deepEqual(bodies.map((body) => JSON.parse(body)), [message]);
});

test("the decoder reads several messages from one chunk, and a body that comes after its header", () => {
  const messages = [1, 2, 3].map((id) => ({ jsonrpc: "2.0" as const, id, result: { id } }));
  const decoder = new FrameDecoder();
  assert.deepEqual(decoder.push(Buffer.concat(messages.map(encodeMessage))).map((body) => JSON.parse(body)), messages);

  const one = encodeMessage(messages[0]!);
  const headerEnd = one.indexOf("\r\n\r\n") + 4;
  assert.deepEqual(decoder.push(one.subarray(0, headerEnd)), []);
  // The rest of the first message and the start of the next, in one chunk.
  const two = encodeMessage(messages[1]!);
  assert.deepEqual(decoder.push(Buffer.concat([one.subarray(headerEnd), two.subarray(0, 5)])).map((body) => JSON.parse(body)), [messages[0]]);
  assert.deepEqual(decoder.push(two.subarray(5)).map((body) => JSON.parse(body)), [messages[1]]);
});

test("the decoder skips other headers and refuses a stream without Content-Length", () => {
  const body = JSON.stringify({ jsonrpc: "2.0", method: "x" });
  const framed = `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: ${body.length}\r\n\r\n${body}`;
  assert.deepEqual(new FrameDecoder().push(Buffer.from(framed)), [body]);
  assert.throws(() => new FrameDecoder().push(Buffer.from("Hello: there\r\n\r\n{}")), /Content-Length/);
  assert.throws(() => new FrameDecoder().push(Buffer.alloc(5_000, "x")), /no message header/);
});

test("a connection pairs answers with requests, answers the peer, and gives up on silence", async () => {
  const toPeer = new PassThrough();
  const fromPeer = new PassThrough();
  const connection = new JsonRpcConnection(fromPeer, toPeer, {
    onRequest: (method) => {
      if (method === "ask") return 42;
      throw new RpcError(ErrorCode.MethodNotFound, `no ${method}`);
    },
    onNotification: () => undefined,
  });
  const decoder = new FrameDecoder();
  const received: Array<Record<string, unknown>> = [];
  toPeer.on("data", (chunk: Buffer) => {
    for (const body of decoder.push(chunk)) {
      const message = JSON.parse(body) as Record<string, unknown>;
      received.push(message);
      if (message.method === "echo") fromPeer.write(encodeMessage({ jsonrpc: "2.0", id: message.id as number, result: message.params }));
      if (message.method === "fail") {
        fromPeer.write(encodeMessage({ jsonrpc: "2.0", id: message.id as number, error: { code: -32000, message: "nope" } }));
      }
    }
  });

  assert.deepEqual(await connection.request("echo", { a: 1 }, 1_000), { a: 1 });
  await assert.rejects(connection.request("fail", null, 1_000), (error: unknown) => error instanceof RpcError && error.code === -32000);
  await assert.rejects(connection.request("silence", null, 50), /silence got no answer in 50 ms/);

  fromPeer.write(encodeMessage({ jsonrpc: "2.0", id: 7, method: "ask" }));
  fromPeer.write(encodeMessage({ jsonrpc: "2.0", id: 8, method: "other" }));
  await waitFor("answers to the peer", () => received.filter((message) => message.id === 7 || message.id === 8).length === 2);
  assert.deepEqual(received.find((message) => message.id === 7)?.result, 42);
  assert.equal((received.find((message) => message.id === 8)?.error as { code: number }).code, ErrorCode.MethodNotFound);

  const pending = connection.request("never", null, 10_000);
  fromPeer.end();
  await assert.rejects(pending, /closed the stream/);
});

test("requests servers make of their client get answers", () => {
  assert.deepEqual(answerServerRequest("/p", "workspace/configuration", { items: [{}, {}, {}] }), [null, null, null]);
  assert.equal(answerServerRequest("/p", "client/registerCapability", { registrations: [] }), null);
  assert.equal(answerServerRequest("/p", "window/workDoneProgress/create", { token: 1 }), null);
  assert.deepEqual(answerServerRequest("/p", "workspace/workspaceFolders", null), [{ uri: "file:///p", name: "p" }]);
  assert.throws(
    () => answerServerRequest("/p", "window/showDocument", {}),
    (error: unknown) => error instanceof RpcError && error.code === ErrorCode.MethodNotFound,
  );
});

// ── Notes ────────────────────────────────────────────────────────────────────

function diagnostic(line: number, character: number, message: string, severity = 1, source?: string): Diagnostic {
  return { range: { start: { line, character }, end: { line, character: character + 1 } }, severity, message, source };
}

test("notes list each file's errors by position, one line each, without warnings", () => {
  const notes = errorNotes("/repo", [
    {
      path: "/repo/src/a.ts",
      diagnostics: [
        diagnostic(20, 0, "Unused variable", 2, "ts"),
        diagnostic(11, 4, "Type 'string' is not assignable to type 'number'.\n  It really isn't.", 1, "ts"),
        diagnostic(2, 0, "Cannot find name 'x'.", 1),
      ],
    },
    { path: "/repo/b.ts", diagnostics: [diagnostic(0, 0, "Only a warning", 2)] },
    { path: "/elsewhere/c.ts", diagnostics: [diagnostic(0, 0, "Outside", 1)] },
  ]);
  assert.deepEqual(notes, [
    "src/a.ts: 2 errors\n  3:1 Cannot find name 'x'.\n  12:5 Type 'string' is not assignable to type 'number'. It really isn't. (ts)",
    "/elsewhere/c.ts: 1 error\n  1:1 Outside",
  ]);
  assert.deepEqual(errorNotes("/repo", [{ path: "/repo/a.ts", diagnostics: [] }]), []);
});

test("notes list at most 10 errors a file and 30 in all, and say how many more there are", () => {
  const many = Array.from({ length: 12 }, (_, line) => diagnostic(line, 0, `error ${line + 1}`));
  const notes = errorNotes("/repo", ["a", "b", "c", "d"].map((name) => ({ path: `/repo/${name}.ts`, diagnostics: many })));
  const listed = notes.map((note) => note.split("\n").filter((line) => /^ {2}\d+:\d+ /.test(line)).length);
  assert.deepEqual(listed, [10, 10, 10, 0]);
  assert.ok(notes[0]!.startsWith("a.ts: 12 errors\n  1:1 error 1\n"));
  assert.ok(notes[0]!.endsWith("\n  10:1 error 10\n  … 2 more"));
  assert.equal(notes[3], "d.ts: 12 errors\n  … 12 more");
});

// ── Finding programs ─────────────────────────────────────────────────────────

test("programs are found on PATH or by path, only when executable", async () => {
  const bin = await folder("bin");
  const empty = await folder("empty");
  await write(join(bin, "tool"), "#!/bin/sh\n");
  await chmod(join(bin, "tool"), 0o755);
  await write(join(bin, "notes"), "not a program\n");
  await mkdir(join(bin, "dir"));
  const path = `${empty}::${bin}`;
  assert.equal(await findExecutable("tool", path), join(bin, "tool"));
  assert.equal(await findExecutable("notes", path), undefined);
  assert.equal(await findExecutable("dir", path), undefined);
  assert.equal(await findExecutable("missing", path), undefined);
  assert.equal(await findExecutable(join(bin, "tool"), ""), join(bin, "tool"));
  assert.equal(await findExecutable(process.execPath, ""), process.execPath);
});

// ── The plugin, against the fake server ──────────────────────────────────────

interface Harness {
  readonly plugin: DaemonPlugin;
  readonly logs: string[];
  readonly events: DaemonEvent[];
  /** `instanceId` and key pairs the person allowed. */
  readonly allowed: Set<string>;
}

async function startPlugin(t: TestContext, options: LspPluginOptions): Promise<Harness> {
  const logs: string[] = [];
  const events: DaemonEvent[] = [];
  const allowed = new Set<string>();
  const plugin = lspPlugin(options);
  await plugin.start?.(
    pluginContext(await folder("home"), {
      log: (message) => logs.push(message),
      isTrusted: async (instanceId, key) => allowed.has(`${instanceId} ${key}`),
      emit: (event) => events.push(event),
    }),
  );
  t.after(() => plugin.stop?.());
  return { plugin, logs, events, allowed };
}

function fakeServer(logFile: string, ...extra: string[]): LspServerConfig {
  return {
    name: "fake",
    command: process.execPath,
    args: [FIXTURE, "--log", logFile, ...extra],
    extensions: [".fake"],
    rootMarkers: ["fake.json"],
    languageId: "fakelang",
  };
}

function workspaceAt(root: string, projectRoot = root): Workspace {
  return { instanceId: "instance-1", projectRoot, root };
}

/** Allows every server the plugin offers for the workspace. */
async function trustAll(harness: Harness, workspace: Workspace): Promise<void> {
  for (const item of (await harness.plugin.trustItems?.(workspace)) ?? []) harness.allowed.add(`${workspace.instanceId} ${item.key}`);
}

function changed(harness: Harness, workspace: Workspace, files: string[], signal = new AbortController().signal) {
  return harness.plugin.onFilesChanged!({ runId: "run-1", threadId: "thread-1", workspace, files, signal });
}

function call(harness: Harness, method: string, params: unknown): Promise<unknown> {
  return harness.plugin.methods![method]!(params, { signal: new AbortController().signal });
}

async function serverLog(logFile: string): Promise<Array<Record<string, unknown>>> {
  const text = await readFile(logFile, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

const ofType = (harness: Harness, type: string) => harness.events.filter((event) => event.type === type);

test("trust items name the servers a workspace would run, keyed by what runs for which project", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const byMarker = await folder("marker");
  await write(join(byMarker, "fake.json"), "{}");
  const byFile = await folder("nested");
  await write(join(byFile, "src", "main.fake"), "");
  const tooDeep = await folder("deep");
  await write(join(tooDeep, "a", "b", "main.fake"), "");

  const fakeItems = async (workspace: Workspace) =>
    ((await harness.plugin.trustItems!(workspace)) ?? []).filter((item) => item.title === "fake");
  const [item] = await fakeItems(workspaceAt(byMarker));
  assert.deepEqual({ ...item, key: undefined }, {
    key: undefined,
    kind: "lsp",
    title: "fake",
    detail: `${process.execPath} ${FIXTURE} --log ${logFile}`,
    source: "your config",
    onlyHere: true,
    delegable: true,
  });
  assert.match(item!.key, /^lsp:[0-9a-f]{16}$/);
  assert.equal((await fakeItems(workspaceAt(byFile))).length, 1);
  assert.equal((await fakeItems(workspaceAt(tooDeep))).length, 0);

  // A thread's worktree shares its project's key; another project, or other arguments, don't.
  const worktree = await folder("worktree");
  await write(join(worktree, "fake.json"), "{}");
  assert.equal((await fakeItems(workspaceAt(worktree, byMarker)))[0]?.key, item!.key);
  assert.notEqual((await fakeItems(workspaceAt(byFile)))[0]?.key, item!.key);
  const other = await startPlugin(t, { servers: [fakeServer(logFile, "--verbose")] });
  assert.notEqual((await other.plugin.trustItems!(workspaceAt(byMarker))).find((entry) => entry.title === "fake")?.key, item!.key);
});

test("a configured server replaces the built-in of its name, and one that isn't installed is logged once and left out", async (t) => {
  const harness = await startPlugin(t, {
    servers: [
      { name: "typescript-language-server", command: process.execPath, args: [FIXTURE], extensions: [".ts"] },
      { name: "ghost", command: "mitt-test-no-such-server", extensions: [".ghost"] },
    ],
  });
  const root = await folder("ts");
  await write(join(root, "index.ts"), "");
  await write(join(root, "x.ghost"), "");
  const items = await harness.plugin.trustItems!(workspaceAt(root));
  const typescript = items.filter((item) => item.title === "typescript-language-server");
  assert.equal(typescript.length, 1);
  assert.equal(typescript[0]!.source, "your config");
  assert.equal(typescript[0]!.detail, `${process.execPath} ${FIXTURE}`);
  assert.equal(items.some((item) => item.title === "ghost"), false);
  assert.equal(harness.logs.filter((line) => line.includes("ghost")).length, 1);
});

test("a server the person hasn't allowed is never started", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("untrusted");
  await write(join(root, "a.fake"), "ERROR");
  assert.deepEqual(await changed(harness, workspaceAt(root), [join(root, "a.fake")]), []);
  assert.deepEqual(await call(harness, "status", {}), []);
  assert.equal(ofType(harness, "lsp.started").length, 0);
  assert.deepEqual(await serverLog(logFile), []);
});

test("an allowed server checks changed files and its errors come back as notes", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("trusted");
  const workspace = workspaceAt(root);
  await write(join(root, "fake.json"), "{}");
  await trustAll(harness, workspace);
  const file = join(root, "src", "a.fake");
  const uri = pathToFileURL(file).href;

  await write(file, "fine\n  ERROR here\nWARN\n");
  assert.deepEqual(await changed(harness, workspace, [file]), ["src/a.fake: 1 error\n  2:3 found ERROR (fake)"]);
  assert.deepEqual(ofType(harness, "lsp.started").map((event) => event.data), [{ name: "fake", root }]);

  await write(file, "fine now\nWARN\n");
  assert.deepEqual(await changed(harness, workspace, [file]), []);

  // Files outside the root, and files no server handles, start nothing and say nothing.
  const outside = join(scratch, "outside.fake");
  await write(outside, "ERROR");
  await write(join(root, "notes.txt"), "ERROR");
  assert.deepEqual(await changed(harness, workspace, [outside, join(root, "notes.txt")]), []);

  await rm(file);
  assert.deepEqual(await changed(harness, workspace, [file]), []);
  // didClose is a notification: nothing to wait for but the server's own log.
  await waitFor("didClose", async () => (await serverLog(logFile)).some((entry) => entry.event === "didClose"));

  const log = await serverLog(logFile);
  const events = log.map((entry) => entry.event);
  assert.deepEqual(events.filter((event) => ["initialize", "initialized", "didOpen", "didChange", "didClose"].includes(event as string)), [
    "initialize",
    "initialized",
    "didOpen",
    "didChange",
    "didClose",
  ]);
  const initialize = log.find((entry) => entry.event === "initialize")!;
  assert.equal(initialize.rootUri, pathToFileURL(root).href);
  assert.deepEqual(log.find((entry) => entry.event === "didOpen"), { pid: initialize.pid, event: "didOpen", uri, languageId: "fakelang", version: 1 });
  assert.equal(log.find((entry) => entry.event === "didChange")?.version, 2);
  assert.equal(log.filter((entry) => entry.event === "didSave").length, 2);
  assert.equal(new Set(log.map((entry) => entry.pid)).size, 1);

  const replies = Object.fromEntries(log.filter((entry) => entry.event === "reply").map((entry) => [entry.method, entry]));
  assert.deepEqual(replies["workspace/configuration"]?.result, [null, null]);
  assert.equal(replies["client/registerCapability"]?.result, null);
  assert.equal(replies["window/workDoneProgress/create"]?.result, null);
  assert.equal((replies["fake/unknown"]?.error as { code: number }).code, ErrorCode.MethodNotFound);
});

test("lsp.diagnostics checks the files it's given and says how many errors each has", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("method");
  await write(join(root, "bad.fake"), "ERROR");
  await write(join(root, "good.fake"), "fine");
  await write(join(root, "fake.json"), "{}");
  await trustAll(harness, workspaceAt(root));

  await assert.rejects(call(harness, "diagnostics", { root, files: [] }), /lsp.diagnostics: instanceId/);
  await assert.rejects(call(harness, "diagnostics", { instanceId: "instance-1", root: "relative", files: [] }), /root must be an absolute path/);
  await assert.rejects(call(harness, "diagnostics", { instanceId: "instance-1", root, files: "bad.fake" }), /files must be an array/);
  await assert.rejects(call(harness, "diagnostics", []), /params must be an object/);

  const result = await call(harness, "diagnostics", { instanceId: "instance-1", root, files: ["bad.fake", join(root, "good.fake")] });
  assert.deepEqual(result, {
    notes: ["bad.fake: 1 error\n  1:1 found ERROR (fake)"],
    files: [{ path: join(root, "bad.fake"), errors: 1 }, { path: join(root, "good.fake"), errors: 0 }],
  });
});

test("lsp.status lists running servers, and lsp.stop stops a root's", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("status");
  const workspace = workspaceAt(root);
  await write(join(root, "fake.json"), "{}");
  await write(join(root, "a.fake"), "fine");
  await trustAll(harness, workspace);
  await changed(harness, workspace, [join(root, "a.fake")]);

  await assert.rejects(call(harness, "stop", {}), /lsp.stop: root must be an absolute path/);
  const [server, ...others] = (await call(harness, "status", null)) as RunningServer[];
  assert.deepEqual(others, []);
  assert.equal(server!.name, "fake");
  assert.equal(server!.root, root);
  assert.ok(isAlive(server!.pid));
  assert.ok(!Number.isNaN(Date.parse(server!.startedAt)) && !Number.isNaN(Date.parse(server!.lastUsedAt)));
  assert.deepEqual(await call(harness, "status", { root: join(root, "elsewhere") }), []);

  assert.deepEqual(await call(harness, "stop", { root }), [server]);
  assert.deepEqual(await call(harness, "status", {}), []);
  assert.equal(isAlive(server!.pid), false);
  assert.deepEqual(ofType(harness, "lsp.stopped").map((event) => event.data), [{ name: "fake", root }]);
  const events = (await serverLog(logFile)).map((entry) => entry.event);
  assert.deepEqual(events.slice(-2), ["shutdown", "exit"]);
});

test("a server left idle is shut down", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)], idleMs: 150 });
  const root = await folder("idle");
  const workspace = workspaceAt(root);
  await write(join(root, "a.fake"), "fine");
  await trustAll(harness, workspace);
  await changed(harness, workspace, [join(root, "a.fake")]);
  const [server] = (await call(harness, "status", {})) as RunningServer[];

  await waitFor("the idle server to stop", () => ofType(harness, "lsp.stopped").length === 1);
  assert.deepEqual(await call(harness, "status", {}), []);
  assert.equal(isAlive(server!.pid), false);
  assert.deepEqual((await serverLog(logFile)).map((entry) => entry.event).slice(-2), ["shutdown", "exit"]);
});

test("a server that won't shut down is killed after two seconds", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile, "--ignore-shutdown")] });
  const root = await folder("stubborn");
  const workspace = workspaceAt(root);
  await write(join(root, "a.fake"), "fine");
  await trustAll(harness, workspace);
  await changed(harness, workspace, [join(root, "a.fake")]);
  const [server] = (await call(harness, "status", {})) as RunningServer[];

  const started = Date.now();
  await harness.plugin.stop!();
  const took = Date.now() - started;
  assert.ok(took >= 1_900 && took < 4_000, `stop took ${took} ms`);
  assert.equal(isAlive(server!.pid), false);
});

test("a server that crashed starts again on next use", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("crash");
  const workspace = workspaceAt(root);
  const file = join(root, "a.fake");
  await write(file, "ERROR");
  await trustAll(harness, workspace);
  await changed(harness, workspace, [file]);
  const [first] = (await call(harness, "status", {})) as RunningServer[];

  process.kill(first!.pid, "SIGKILL");
  await waitFor("the crash to be noticed", () => ofType(harness, "lsp.stopped").length === 1);
  assert.ok(harness.logs.some((line) => line.includes("was killed by SIGKILL")));

  assert.deepEqual(await changed(harness, workspace, [file]), ["a.fake: 1 error\n  1:1 found ERROR (fake)"]);
  const [second] = (await call(harness, "status", {})) as RunningServer[];
  assert.notEqual(second!.pid, first!.pid);
});

test("a server that keeps crashing is left alone until lsp.stop", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const root = await folder("crashloop");
  const workspace = workspaceAt(root);
  const file = join(root, "a.fake");
  await write(file, "CRASH");
  await trustAll(harness, workspace);

  // The first start and three restarts, each crashing on the file.
  for (let run = 1; run <= 4; run++) {
    assert.deepEqual(await changed(harness, workspace, [file]), []);
    await waitFor(`crash ${run}`, () => ofType(harness, "lsp.stopped").length === run);
  }
  assert.deepEqual(await changed(harness, workspace, [file]), []);
  assert.equal(ofType(harness, "lsp.started").length, 4);
  assert.equal(harness.logs.filter((line) => line.includes("kept crashing")).length, 1);

  await call(harness, "stop", { root });
  await write(file, "ERROR");
  assert.deepEqual(await changed(harness, workspace, [file]), ["a.fake: 1 error\n  1:1 found ERROR (fake)"]);
  assert.equal(ofType(harness, "lsp.started").length, 5);
});

test("stopping the plugin stops every server, and an aborted change starts none", async (t) => {
  const logFile = join(await folder("logs"), "fake.log");
  const harness = await startPlugin(t, { servers: [fakeServer(logFile)] });
  const roots = [await folder("one"), await folder("two")];
  for (const root of roots) {
    await write(join(root, "a.fake"), "fine");
    await trustAll(harness, workspaceAt(root));
  }

  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await changed(harness, workspaceAt(roots[0]!), [join(roots[0]!, "a.fake")], aborted.signal), []);
  assert.deepEqual(await call(harness, "status", {}), []);

  for (const root of roots) await changed(harness, workspaceAt(root), [join(root, "a.fake")]);
  const running = (await call(harness, "status", {})) as RunningServer[];
  assert.equal(running.length, 2);

  await harness.plugin.stop!();
  assert.deepEqual(running.filter((server) => isAlive(server.pid)), []);
  assert.equal(ofType(harness, "lsp.stopped").length, 2);
  await assert.rejects(call(harness, "status", {}), /not started/);
});
