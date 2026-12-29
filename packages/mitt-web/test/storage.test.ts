import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { bytesText } from "../lib/bytes";
import { archiveIn, deleteAll, foldersIn, totalOf, type Stored, type StorageReport, type StoredProject, type StoredSession } from "../lib/storage";

const MB = 1024 * 1024;
const NONE: ReadonlySet<string> = new Set();

const session = (id: string, bytes: number, more: Partial<StoredSession> = {}): StoredSession => {
  const at = "2026-12-29T09:00:00.000Z";
  return { id, instanceId: "p", title: id, createdAt: at, updatedAt: at, workspace: { kind: "project", root: "/work" }, settings: { archived: true }, running: false, bytes, ...more };
};
const project = (id: string, bytes: number, threads: ReadonlyArray<StoredSession>, more: Partial<StoredProject> = {}): StoredProject => ({ id, name: id, root: `/work/${id}`, ownsFolder: false, bytes, threads, ...more });
const made = { made: true as const, ownsFolder: true };
const report = (...projects: StoredProject[]): StorageReport => ({ disk: { free: 1, total: 2 }, bytes: 3, projects });
const here = { settings: {} };

/** What each is, in a few words. */
const inWords = (all: ReadonlyArray<Stored>) => all.map(({ kind, id, bytes, folder }) => `${kind} ${id} ${bytes}${folder ? ` with ${folder}` : ""}`);

test("a folder made for sessions goes with them once they are all archived", () => {
  const archive = archiveIn(
    report(
      project("lamp", 100, [session("a shade", 5)], made),
      project("kite", 200, [session("a tail", 7), session("a string", 8, here)], made),
      project("shop", 300, [session("a till", 9), session("a sign", 1, here)]),
      project("copy", 400, [session("a fix", 2)], { ownsFolder: true }),
    ),
    NONE,
  );
  assert.deepEqual(inWords(archive), ["project lamp 105 with /work/lamp", "session a till 9", "session a tail 7", "session a fix 2"]);
  assert.deepEqual(archive.map(({ name }) => name), ["a shade", "a till", "a tail", "a fix"]);
});

test("an archived session where something goes on isn't in the archive", () => {
  const all = report(project("shop", 0, [session("works", 1, { running: true }), session("waits", 1), session("rests", 1)]), project("lamp", 9, [session("asks", 1)], made));
  assert.deepEqual(inWords(archiveIn(all, new Set(["waits", "asks"]))), ["session rests 1"]);
});

test("folders are told apart by whose they are, the largest first", () => {
  const { made: ours, own } = foldersIn(
    report(
      project("shop", 1, [session("one", 2, here), session("two", 3)]),
      project("copy", 50, [], { ownsFolder: true, unsaved: "commits that weren't sent" }),
      project("lamp", 60, [session("three", 1, { unsaved: "changes that aren't committed" })], made),
      project("kite", 10, [session("four", 1, { running: true })], made),
    ),
    NONE,
  );
  assert.deepEqual(inWords(own), ["project shop 6"]);
  assert.deepEqual(inWords(ours), ["project lamp 61 with /work/lamp", "project copy 50 with /work/copy", "project kite 11 with /work/kite"]);
  assert.deepEqual(ours.map(({ busy }) => busy), [false, false, true]);
  assert.deepEqual(ours.map(({ unsaved }) => unsaved), ["changes that aren't committed", "commits that weren't sent", undefined]);
  assert.equal(foldersIn(report(project("shop", 1, [session("asks", 1)])), new Set(["asks"])).own[0]!.busy, true);
  assert.equal(totalOf(ours), 122);
});

const { fetch: usual } = globalThis;
afterEach(() => {
  globalThis.fetch = usual;
});

test("deleting goes on past what can't go, and says what that is", async () => {
  const asked: string[] = [];
  globalThis.fetch = async (path, init) => {
    asked.push(`${init?.method} ${String(path).replace(/^.*(?=\/daemon\/)/, "")}`);
    if (String(path).endsWith("busy")) return Response.json({ error: "It is at work. Stop it first." }, { status: 400 });
    if (String(path).endsWith("gone")) return Response.json({ error: "No thread gone." }, { status: 404 });
    return Response.json({});
  };
  const stored = (kind: Stored["kind"], id: string): Stored => ({ kind, id, name: `The ${id} one`, about: "", bytes: 1, busy: false });
  const done: number[] = [];
  const left = await deleteAll([stored("session", "busy"), stored("session", "gone"), stored("project", "lamp")], (count) => done.push(count));
  assert.deepEqual(asked, ["DELETE /daemon/threads/busy", "DELETE /daemon/threads/gone", "DELETE /daemon/instances/lamp"]);
  assert.deepEqual(left, ["The busy one: It is at work. Stop it first."]);
  assert.deepEqual(done, [1, 2, 3]);
});

test("sizes are said in the largest unit that fits", () => {
  assert.deepEqual([999, 1000, 5 * MB, 250 * MB, 1000 * MB, 460 * 1024 * MB].map(bytesText), ["999 bytes", "1 KB", "5.0 MB", "250 MB", "1.0 GB", "460 GB"]);
});
