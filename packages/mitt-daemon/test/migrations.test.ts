import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { FoundryRuntime } from "glove-foundry";
import {
  DocumentShapeError,
  MigrationFailedError,
  NewerDataError,
  NewerVersionError,
  RetiredVersionError,
  Versioned,
  ledgerFile,
  migrationStatus,
  runMigrations,
  type Migration,
  type MigrationOwner,
  type Schema,
} from "../src/index.js";

/** A schema of our own: the object's keys must be exactly these, with values of these types. */
function shape<T>(fields: Record<string, "string" | "number" | "boolean" | "object">): Schema<T> {
  return {
    parse(value) {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) if (!(key in fields)) throw new Error(`unknown key ${key}`);
      for (const [key, type] of Object.entries(fields)) if (typeof record[key] !== type) throw new Error(`${key} must be a ${type}`);
      return value as T;
    },
  };
}

interface V1 { readonly name: string; readonly checks: string }
interface V2 { readonly name: string; readonly checks: { readonly command: string } }
interface V3 { readonly title: string; readonly checks: { readonly command: string }; readonly strict: boolean }

const Settings = Versioned.of<V1>({ name: "settings", first: { version: 1, note: "a name and a check command", schema: shape({ name: "string", checks: "string" }) } })
  .then<V2>(2, { note: "checks became an object", schema: shape({ name: "string", checks: "object" }), up: (v1) => ({ name: v1.name, checks: { command: v1.checks } }) })
  .then<V3>(3, { note: "name became title; strict added", schema: shape({ title: "string", checks: "object", strict: "boolean" }), up: (v2) => ({ title: v2.name, checks: v2.checks, strict: false }) });

describe("versioned documents", () => {
  test("an older document comes up through every step; one without the field is the first version", () => {
    const read = Settings.read({ name: "app", checks: "pnpm test" }, "app.json");
    assert.deepEqual(read, { value: { title: "app", checks: { command: "pnpm test" }, strict: false }, from: 1, migrated: true });
    assert.equal(Settings.read({ version: 2, name: "app", checks: { command: "x" } }).from, 2);
    const latest = Settings.read({ version: 3, title: "app", checks: { command: "x" }, strict: true });
    assert.equal(latest.migrated, false);
    assert.deepEqual(latest.value, { title: "app", checks: { command: "x" }, strict: true }, "the version field isn't part of the value");
  });

  test("written with the latest version first", () => {
    const written = Settings.stamp({ title: "app", checks: { command: "x" }, strict: true });
    assert.deepEqual(Object.keys(written), ["version", "title", "checks", "strict"]);
    assert.equal(written.version, 3);
    assert.deepEqual(Settings.history.map((item) => item.version), [1, 2, 3]);
    assert.equal(Settings.latest, 3);
  });

  test("a newer document is refused, not misread", () => {
    assert.throws(() => Settings.read({ version: 4, title: "app" }, "app.json"), (error: unknown) => error instanceof NewerVersionError && error.version === 4 && error.latest === 3 && /app\.json is version 4/.test(error.message));
  });

  test("a document that doesn't match its version's schema says which file and version", () => {
    assert.throws(() => Settings.read({ version: 2, name: "app", checks: "not an object" }, "app.json"), (error: unknown) => error instanceof DocumentShapeError && error.version === 2 && /app\.json \(version 2\) doesn't match its format:\nchecks must be a object/.test(error.message));
    assert.throws(() => Settings.read({ version: "2" }), DocumentShapeError);
    assert.throws(() => Settings.read([1, 2]), DocumentShapeError);
  });

  test("a step that makes something the next version refuses is caught where it happens", () => {
    const Broken = Versioned.of<V1>({ name: "broken", first: { version: 1, note: "first", schema: shape({ name: "string", checks: "string" }) } })
      .then<V2>(2, { note: "a broken step", schema: shape({ name: "string", checks: "object" }), up: (v1) => ({ name: v1.name }) as unknown as V2 });
    assert.throws(() => Broken.read({ name: "a", checks: "b" }), (error: unknown) => error instanceof DocumentShapeError && /couldn't be upgraded to version 2 \(a broken step\)/.test(error.message));
  });

  test("versions retired from a reader are refused, so a data migration's job isn't done twice", () => {
    const State = Versioned.of<{ turns: number }>({ name: "state", first: { version: 2, note: "split", schema: shape({ turns: "number" }) }, unversioned: 1 });
    assert.equal(State.read({ version: 2, turns: 3 }).value.turns, 3);
    assert.throws(() => State.read({ turns: 3, messages: [] }), (error: unknown) => error instanceof RetiredVersionError && error.version === 1 && error.oldest === 2);
  });

  test("versions follow one another", () => {
    assert.throws(() => Settings.then(5, { note: "skips one", schema: shape({}), up: () => ({}) }), /version 5 must follow 3/);
  });
});

describe("data migrations", () => {
  let home: string;
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const order: string[] = [];

  before(async () => {
    home = await mkdtemp(join(tmpdir(), "mitt-daemon-migrations-"));
    await writeFile(join(home, "notes.json"), JSON.stringify({ notes: ["a"] }), { mode: 0o640 });
  });
  after(() => rm(home, { recursive: true, force: true }));

  const owner = (migrations: Migration[], name = "app"): MigrationOwner => ({ name, dir: home, migrations });
  const rename: Migration = {
    id: "notes-v2",
    note: "notes become items",
    async run(context) {
      order.push("notes-v2");
      const file = join(context.dir, "notes.json");
      const { notes } = JSON.parse(await readFile(file, "utf8")) as { notes: string[] };
      await context.write(file, JSON.stringify({ version: 2, items: notes }));
    },
  };
  const count: Migration = {
    id: "count",
    note: "a count of the items",
    async run(context) {
      order.push("count");
      const { items } = JSON.parse(await readFile(join(context.dir, "notes.json"), "utf8")) as { items: string[] };
      await context.write(join(context.dir, "count.txt"), String(items.length));
    },
  };
  const records: Migration = {
    id: "records",
    note: "a change made through the runtime",
    stage: "records",
    async run(context) {
      order.push(`records with ${context.runtime ? "a" : "no"} runtime`);
    },
  };

  test("pending migrations run in order, each recorded as it finishes, backing up what they change", async () => {
    const owners = [owner([rename, count, records])];
    assert.deepEqual((await migrationStatus(home, owners))[0]!.pending.map((item) => item.id), ["notes-v2", "count", "records"]);
    await runMigrations({ home, owners, stage: "files", log });
    assert.deepEqual(order, ["notes-v2", "count"], "the records stage waits for the runtime");
    assert.equal(await readFile(join(home, "count.txt"), "utf8"), "1");
    assert.equal((await stat(join(home, "notes.json"))).mode & 0o777, 0o640, "a rewritten file keeps its mode");
    assert.equal((await stat(join(home, "count.txt"))).mode & 0o777, 0o600, "a new one is owner-only");
    const [backup] = await readdir(join(home, "backups"));
    assert.match(backup!, /-app-notes-v2$/);
    assert.deepEqual(JSON.parse(await readFile(join(home, "backups", backup!, "notes.json"), "utf8")), { notes: ["a"] }, "the file as it was before");
    const status = (await migrationStatus(home, owners))[0]!;
    assert.deepEqual(status.applied.map((item) => item.id), ["notes-v2", "count"]);
    assert.deepEqual(status.pending.map((item) => item.id), ["records"]);
    assert.match(lines.join("\n"), /Migrated app: notes become items/);

    await runMigrations({ home, owners, stage: "records", runtime: {} as FoundryRuntime, log });
    assert.deepEqual(order.slice(2), ["records with a runtime"]);
    await runMigrations({ home, owners, stage: "files", log });
    await runMigrations({ home, owners, stage: "records", runtime: {} as FoundryRuntime, log });
    assert.equal(order.length, 3, "nothing runs twice");
    const ledger = JSON.parse(await readFile(ledgerFile(home), "utf8"));
    assert.equal(ledger.version, 1);
    assert.deepEqual(ledger.owners.app.applied.map((item: { id: string }) => item.id), ["notes-v2", "count", "records"]);
  });

  test("a migration that can't finish yet holds back the owner's later ones, not other owners'", async () => {
    let busy = true;
    const waits: Migration = { id: "waits", note: "waits for an older program", run: async () => (busy ? { retry: "an older program holds it" } : undefined) };
    const later: Migration = { id: "later", note: "builds on it", run: async () => void order.push("later") };
    const other: Migration = { id: "other", note: "someone else's", run: async () => void order.push("other") };
    const owners = [owner([rename, count, records, waits, later]), owner([other], "plugin:other")];
    await runMigrations({ home, owners, stage: "files", log });
    assert.deepEqual(order.slice(3), ["other"]);
    assert.match(lines.at(-2)!, /app\/waits will finish at a later start: an older program holds it/);
    busy = false;
    await runMigrations({ home, owners, stage: "files", log });
    assert.deepEqual(order.slice(4), ["later"]);
  });

  test("one that fails stops the rest and isn't recorded, with its backups named", async () => {
    const failing: Migration = {
      id: "fails",
      note: "fails halfway",
      async run(context) {
        await context.write(join(context.dir, "count.txt"), "half");
        throw new Error("disk full");
      },
    };
    const after: Migration = { id: "after-failure", note: "never reached", run: async () => void order.push("after-failure") };
    const owners = [owner([failing, after], "plugin:failing")];
    let backups = "";
    await assert.rejects(runMigrations({ home, owners, stage: "files", log }), (error: unknown) => {
      backups = (error as MigrationFailedError).backups;
      return error instanceof MigrationFailedError && error.id === "fails" && /disk full/.test(error.message) && error.message.includes(backups);
    });
    assert.deepEqual((await migrationStatus(home, owners))[0]!.pending.map((item) => item.id), ["fails", "after-failure"]);
    assert.ok(!order.includes("after-failure"));
    assert.equal(await readFile(join(backups, "count.txt"), "utf8"), "1", "what it changed can be put back");
    await writeFile(join(home, "count.txt"), "1");
  });

  test("a home migrated by a newer version is refused before anything runs", async () => {
    const owners = [owner([rename])];
    const before = order.length;
    await assert.rejects(runMigrations({ home, owners, stage: "files", log }), (error: unknown) => error instanceof NewerDataError && error.migrations.includes("app/count"));
    assert.equal(order.length, before);
    const status = await migrationStatus(home, owners);
    assert.deepEqual(status[0]!.unknown.slice(0, 2), ["count", "records"]);
    assert.ok(status.some((item) => item.name === "plugin:other"), "owners only a newer version has are listed too");
  });

  test("ids are checked: no two alike, no odd characters", async () => {
    await assert.rejects(migrationStatus(home, [owner([count, count])]), /two migrations are called "count"/);
    await assert.rejects(migrationStatus(home, [owner([{ ...count, id: "Has Spaces" }])]), /must be lowercase/);
  });
});
