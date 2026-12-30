import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import type { Readable } from "node:stream";
import { after, beforeEach, describe, test } from "node:test";
import { DaemonError, UnreachableError, type DaemonClient, type ThreadState } from "mitt-daemon/client";
import type { Output } from "mitt-daemon/plugins/outputs";
import type { Upload } from "mitt-daemon/plugins/uploads";
import { driverOf, modeFor } from "../src/client/driver.js";
import { handIn, readyFiles, withFiles } from "../src/client/hand-in.js";
import { connect } from "../src/client/index.js";
import { Mitt } from "../src/client/mitt.js";
import type { Link } from "../src/client/link.js";
import { saveOutput } from "../src/client/save.js";
import { Session } from "../src/client/session.js";
import { unreadOf } from "../src/client/turn.js";
import type { Project, Thread } from "../src/client/project.js";
import { waitFor } from "../src/client/wait.js";

const scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-client-")));
after(() => rm(scratch, { recursive: true, force: true }));

/** A way to a daemon of the test's own, on another computer. */
const linkTo = (daemon: Partial<DaemonClient> | undefined, here = false): Link => ({
  here,
  connect: async () => daemon as DaemonClient,
  running: async () => daemon as DaemonClient | undefined,
});

const standing = (state: ThreadState["state"], more: Partial<ThreadState> = {}): ThreadState => ({ instanceId: "project", threadId: "session", root: "/work", state, approvals: [], ...more });
const asks = (id: string) => ({ id, runId: "run", tool: "bash", input: { command: "make" }, since: new Date().toISOString() });
const gone = () => new UnreachableError("The daemon can't be reached: nothing listens there.", false);

describe("whoever drives a session", () => {
  test("has a name that can be shown, and may answer for the person only when told so", () => {
    assert.deepEqual(driverOf({}), { name: "a program", approve: false });
    assert.equal(driverOf({ name: "  Claude\u001b[31m\n\tCode \u202e" }).name, "Claude[31m Code");
    assert.equal(driverOf({ name: "\u0007\n" }).name, "a program");
    assert.equal(driverOf({ name: "x".repeat(500) }).name.length, 80);
  });

  test("uses auto mode only if it may answer for the person", () => {
    for (const mode of ["build", "plan"] as const) assert.equal(modeFor(driverOf({}), mode), mode);
    assert.throws(() => modeFor(driverOf({}), "auto"), /Auto mode is for a driver that may answer for the person/);
    assert.equal(modeFor(driverOf({ approve: true }), "auto"), "auto");
  });

  test("connects by a remote's name or an address with its token, never by half of either", async () => {
    await assert.rejects(connect({ remote: "sandbox", url: "https://sandbox" }), /Give a remote's name or an address, not both/);
    await assert.rejects(connect({ url: "https://sandbox" }), /An address goes with the token of the daemon there/);
    await assert.rejects(connect({ url: "sandbox:4150", token: "x" }), /begins with https:\/\/ or http:\/\//);
  });

  test("is told a computer that isn't there apart from one that isn't Mitt's", async (t) => {
    const other = createServer((_request, response) => void response.end("{}"));
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    t.after(() => other.close());
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    await assert.rejects(connect({ url, token: "x" }), (error) => !(error instanceof UnreachableError) && /What answers there isn't Mitt/.test(String(error)));
    await new Promise((resolve) => other.close(resolve));
    await assert.rejects(connect({ url, token: "x" }), UnreachableError);
  });

  test("answers only if it may, and doesn't ask the daemon else", async () => {
    const answered: unknown[] = [];
    const link = linkTo({ answer: async (...given) => (answered.push(given), { status: "approved" }) });
    await assert.rejects(new Session(link, driverOf({}), "session").answer("one", "deny"), /may not answer for the person/);
    assert.deepEqual(answered, []);
    await new Session(link, driverOf({ approve: true }), "session").answer("one", "approve");
    assert.deepEqual(answered, [["session", { approvalId: "one", decision: "approve" }]]);
  });
});

describe("waiting for a session", () => {
  /** A daemon whose state is what each step says, one after another; the last one stays. */
  const telling = (...steps: ReadonlyArray<ThreadState | Error>) => {
    const asked: unknown[] = [];
    const state: DaemonClient["state"] = async (_id, options) => {
      const step = steps[Math.min(asked.push(options) - 1, steps.length - 1)]!;
      if (step instanceof Error) throw step;
      return step;
    };
    return { asked, link: linkTo({ state }) };
  };

  test("goes on past a daemon that starts again, and one behind something that answers for it", async () => {
    const { asked, link } = telling(gone(), new DaemonError("Bad gateway", 502), standing("done"));
    assert.equal((await waitFor(link, "session")).state, "done");
    assert.equal(asked.length, 3);
  });

  test("asks for as long as was said and no longer, and answers with how it stands then", async () => {
    const { asked, link } = telling(standing("working"));
    const began = Date.now();
    assert.equal((await waitFor(link, "session", { seconds: 0.2 })).state, "working");
    assert.ok(Date.now() - began < 2_000);
    assert.ok((asked[0] as { wait: number }).wait <= 0.2);
    await assert.rejects(waitFor(telling(gone()).link, "session", { seconds: 0.2 }), /nothing listens there/);
  });

  test("gives up at once on what another try won't change", async () => {
    const { asked, link } = telling(new DaemonError("No thread session.", 404), standing("done"));
    await assert.rejects(waitFor(link, "session"), /No thread session/);
    assert.equal(asked.length, 1);
    await assert.rejects(waitFor(linkTo(undefined, true), "session", { seconds: 0.1 }), /Mitt isn't running here, so no session is at work/);
  });

  test("goes on past calls that whoever waits knows of, until there is another", async () => {
    const both = standing("waiting", { approvals: [asks("one"), asks("two")] });
    const { asked, link } = telling(standing("waiting", { approvals: [asks("one")] }), both);
    assert.deepEqual((await waitFor(link, "session", { known: ["one"] })).approvals.map(({ id }) => id), ["one", "two"]);
    assert.equal(asked.length, 2);
  });

  test("ends when nobody waits any more", async () => {
    const { link } = telling(gone());
    const signal = AbortSignal.timeout(100);
    await assert.rejects(waitFor(link, "session", { signal }), (error: Error) => signal.aborted && /abort/i.test(error.name + error.message));
  });
});

describe("files handed in", () => {
  test("are looked at first: a file that is one, under its own name or another", async () => {
    await mkdir(join(scratch, "in"), { recursive: true });
    const path = join(scratch, "in", "chart.svg");
    await writeFile(path, "<svg/>");
    const ready = await readyFiles([path, { name: "last week/chart.svg", path }, { name: "note.md", data: "Hello" }]);
    assert.deepEqual(ready.map(({ name }) => name), ["chart.svg", "last week/chart.svg", "note.md"]);
    assert.deepEqual([await text(ready[0]!.open() as Readable), ready[2]!.open()], ["<svg/>", "Hello"]);
    await assert.rejects(readyFiles([path, join(scratch, "nowhere")]), /There is no file at .*nowhere\./);
    await assert.rejects(readyFiles([scratch]), /isn't a file\. A folder can be handed in as a zip of it/);
  });

  test("go one after another to the session, and are named after its words, whatever is in a name", async () => {
    const sent: unknown[] = [];
    const daemon = {
      upload: async (method: string, params: { readonly name: string }) => {
        sent.push([method, params]);
        return { name: params.name, path: `/uploads/${params.name}`, mediaType: "text/plain", bytes: 5 } as Upload;
      },
    } as unknown as DaemonClient;
    const uploads = await handIn(daemon, "session", await readyFiles([{ name: 'a"><b & c.txt', data: "Hello" }]));
    assert.deepEqual(sent, [["uploads.put", { threadId: "session", name: 'a"><b & c.txt' }]]);
    assert.deepEqual(withFiles("Look at this.", uploads), [
      { type: "text", text: "Look at this." },
      { type: "text", text: '<attachment name="a&quot;>&lt;b &amp; c.txt" path="/uploads/a&quot;>&lt;b &amp; c.txt" type="text/plain" bytes="5" />' },
    ]);
    assert.equal(withFiles("Nothing to look at.", []), "Nothing to look at.");
  });

  test("a mistake in one leaves no empty session behind, and one that has no message yet is named", async () => {
    const started: unknown[] = [];
    const daemon = {
      start: async (request: object) => (started.push(request), { thread: { id: "session" } }),
      upload: async () => { throw new DaemonError("Too large.", 413); },
    } as unknown as DaemonClient;
    const mitt = new Mitt(linkTo(daemon), driverOf({ name: "a script" }));
    const work = { project: "/work", message: "Look at this." };
    await assert.rejects(mitt.start({ ...work, files: [join(scratch, "nowhere")] }), /There is no file at/);
    await assert.rejects(mitt.start({ ...work, mode: "auto" }), /Auto mode is for a driver/);
    assert.deepEqual(started, []);
    await assert.rejects(mitt.start({ ...work, files: [{ name: "a", data: "b" }] }), /^Error: Session session was made, but it has no message yet: Too large\.$/);
    assert.equal((started[0] as { message?: string }).message, undefined);
    assert.deepEqual((started[0] as { settings: unknown }).settings, { mode: "build", from: { name: "a script" } });
    await assert.rejects(new Mitt(linkTo(daemon), driverOf({ name: "Mitt", thread: "conversation" })).start({ ...work, files: [{ name: "a", data: "b" }] }));
    assert.deepEqual((started[1] as { settings: { from: unknown } }).settings.from, { name: "Mitt", thread: "conversation" }, "one of its own agents says which conversation it was");
  });
});

describe("going on from what other sessions handed over", () => {
  const from = [{ session: "earlier", result: "shop" }];
  const going = (project: object | undefined) => {
    const asked: unknown[] = [];
    const daemon = {
      callApp: async (method: string, params: object) => {
        asked.push([method, params]);
        return method === "results.find" ? { results: [], ...(project ? { project } : {}) } : { beside: ["<handed-over>the shop</handed-over>"] };
      },
      start: async (request: object) => (asked.push(["start", request]), { thread: { id: "session" } }),
      say: async (id: string, request: object) => (asked.push(["say", id, request]), {}),
    } as unknown as DaemonClient;
    return { asked, mitt: new Mitt(linkTo(daemon), driverOf({ name: "a script" })) };
  };

  test("starts where they have their code, unless another project is named, and is told of them after its message", async () => {
    const { asked, mitt } = going({ id: "p", name: "lamps", root: "/work/lamps" });
    await mitt.start({ message: "Add a contact form.", from });
    assert.deepEqual(asked.map((one) => (one as unknown[])[0]), ["results.find", "start", "results.handOn", "say"]);
    assert.equal((asked[1] as [string, { root?: string }])[1].root, "/work/lamps");
    assert.deepEqual(asked[2], ["results.handOn", { threadId: "session", from }]);
    assert.deepEqual((asked[3] as [string, string, { message: unknown }])[2].message, [{ type: "text", text: "Add a contact form." }, { type: "text", text: "<handed-over>the shop</handed-over>" }]);
    const other = going({ id: "p", name: "lamps", root: "/work/lamps" });
    await other.mitt.start({ project: "/work/chairs", message: "Do the same here.", from });
    assert.equal((other.asked[1] as [string, { root?: string }])[1].root, "/work/chairs");
  });

  test("one that isn't there makes no session", async () => {
    const { asked, mitt } = going(undefined);
    const daemon = { callApp: async () => { throw new DaemonError('That session handed over nothing called "shop".', 400); }, start: async () => assert.fail("nothing is made") } as unknown as DaemonClient;
    await assert.rejects(new Mitt(linkTo(daemon), driverOf({})).start({ message: "Go on.", from }), /handed over nothing called "shop"/);
    await mitt.start({ message: "Go on.", from });
    assert.equal("root" in (asked[1] as [string, object])[1], false, "without a place it says, a folder is made for it");
  });
});

describe("a result saved", () => {
  const folder = join(scratch, "saved");
  beforeEach(() => rm(folder, { recursive: true, force: true }));
  const output = (name: string, bytes: number, more: Partial<Output> = {}): Output => ({ id: "result", name, kind: "file", mediaType: "text/plain", bytes, version: 1, createdAt: "", updatedAt: "", versions: [], ...more }) as unknown as Output;
  /** Saves it from a daemon that sends `body` for it. */
  const save = (name: string, { body = "Hello", bytes = body.length, ...more }: Partial<Output> & { readonly body?: string } = {}) =>
    saveOutput({ file: async () => new Response(body) } as unknown as DaemonClient, "session", output(name, bytes, more), folder);

  test("has its name, or the next that is free, and replaces nothing", async () => {
    assert.equal(await save("lamp.glb"), join(folder, "lamp.glb"));
    assert.equal(await save("lamp.glb", { body: "Another" }), join(folder, "lamp (2).glb"));
    assert.deepEqual([await readFile(join(folder, "lamp.glb"), "utf8"), await readFile(join(folder, "lamp (2).glb"), "utf8")], ["Hello", "Another"]);
    assert.equal(await save("models/lamp.glb"), join(folder, "models", "lamp.glb"));
    assert.equal(await save("Größe 灯.txt"), join(folder, "Größe 灯.txt"));
    assert.equal(await save("stats", { kind: "json" }), join(folder, "stats.json"));
  });

  test("stays in there whatever it is called, and is neither hidden nor what a program reads as settings", async () => {
    const saved = { "/etc/passwd": "etc/passwd", "~/evil": "~/evil", ".git/hooks/pre-commit": "git/hooks/pre-commit", ".env": "env", "C:\\evil": "C_/evil", "con\u0000trol\u001b[2J": "con_trol_[2J" };
    for (const [name, path] of Object.entries(saved)) assert.equal(await save(name), join(folder, path));
    for (const name of ["../../evil", "a/../../evil", "..", "."]) await assert.rejects(save(name), /can't be a name/, name);
  });

  test("isn't put where a link leads out of the folder", async () => {
    const outside = join(scratch, "outside");
    await mkdir(outside, { recursive: true });
    await mkdir(folder);
    await symlink(outside, join(folder, "models"));
    await assert.rejects(save("models/lamp.glb"), /isn't saved: a link in .* leads elsewhere/);
    assert.deepEqual(await readdir(outside), []);
    // A file that is a link is there already, so it isn't written through.
    await symlink(join(outside, "new.txt"), join(folder, "notes.txt"));
    assert.equal(await save("notes.txt"), join(folder, "notes (2).txt"));
    assert.deepEqual(await readdir(outside), []);
  });

  test("is all of it or nothing", async () => {
    await assert.rejects(save("short.txt", { bytes: 10 }), /didn't come as it was announced: fewer than 10 bytes/);
    await assert.rejects(save("long.txt", { bytes: 2 }), /didn't come as it was announced: more than 2 bytes/);
    assert.deepEqual(await readdir(folder), []);
    assert.equal(await save("empty.txt", { body: "" }).then((path) => readFile(path, "utf8")), "");
  });
});

describe("messages a stopped turn never read", () => {
  test("are those that aren't in the session", async () => {
    const asked: unknown[] = [];
    const messages = [{ sender: "user", text: "And test it.\n\nThen [invoked_extension__skill_review] it." }, { sender: "agent", text: "I will." }];
    const daemon = { foundry: { conversationTranscript: async (...given: unknown[]) => (asked.push(given), { messages }) } };
    const project = { id: "project", daemon } as unknown as Project;
    assert.deepEqual(await unreadOf(project, { id: "session" } as Thread, []), []);
    assert.deepEqual(asked, [], "nothing was sent, so nothing is looked up");
    assert.deepEqual(await unreadOf(project, { id: "session" } as Thread, ["And test it.", "Then /review it.", "Never mind."]), ["Never mind."]);
  });
});
