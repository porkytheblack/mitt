import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { DaemonClient } from "mitt-daemon/client";
import { Folders } from "../src/mcp/folders.js";
import { rootsHere, rootsThere } from "../src/mcp/roots.js";

/*
 * A person's computer: their home with a repository (`work/lamp`) and a folder
 * of notes in it, a temporary folder, and a disk beside them.
 */
let computer: string;
let home: string;
let lamp: string;
let scratch: string;
let disk: string;
const environment = { HOME: process.env.HOME, MITT_HOME: process.env.MITT_HOME };

const file = async (path: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "");
};

before(async () => {
  computer = await realpath(await mkdtemp(join(tmpdir(), "mitt-folders-")));
  [home, scratch, disk] = [join(computer, "home"), join(computer, "tmp"), join(computer, "disk")];
  lamp = join(home, "work", "lamp");
  for (const folder of [join(lamp, "parts"), join(home, "notes"), scratch, disk]) await mkdir(folder, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: lamp });
  for (const path of ["README.md", "parts/shade.scad", ".env", "certs/server.pem", ".github/workflows/ci.yml"]) await file(join(lamp, path));
  for (const path of [join(home, "notes", "plan.md"), join(home, ".ssh", "id_ed25519"), join(scratch, "chart.svg")]) await file(path);
  await symlink(join(home, "notes"), join(lamp, "notes"));
  await symlink(join(home, ".ssh", "id_ed25519"), join(lamp, "innocent.txt"));
  process.env.HOME = home;
  process.env.MITT_HOME = join(home, ".local", "share", "mitt");
});

after(async () => {
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(computer, { recursive: true, force: true });
});

const from = (folder: string) => Folders.from(folder, [scratch]);

describe("the folders a driver may name", () => {
  test("are the one it was started in, its repository and the temporary one", async () => {
    const folders = await from(join(lamp, "parts"));
    assert.equal(folders.start, join(lamp, "parts"));
    assert.equal(folders.told, `in ${join(lamp, "parts")}, or in ${lamp}, or in the temporary folder (${scratch})`);
    for (const folder of [lamp, join(lamp, "parts"), join(lamp, "parts", "new", "one"), join(scratch, "lamp")]) assert.ok(folders.mayWorkIn(folder), folder);
    for (const folder of [home, computer, "/", disk, join(home, "notes"), `${lamp}-2`]) assert.ok(!folders.mayWorkIn(folder), folder);
  });

  test("for work, not the temporary one as a whole, nor what has a hidden name or leads out", async () => {
    const folders = await from(lamp);
    for (const folder of [scratch, join(lamp, ".git", "hooks"), join(lamp, ".github"), join(scratch, ".X11-unix"), join(lamp, "notes")]) assert.ok(!folders.mayWorkIn(folder), folder);
  });

  test("never the whole home folder, though it was started there or that is a repository", async () => {
    const folders = await from(home);
    assert.equal(folders.start, undefined);
    assert.equal(folders.told, `in the temporary folder (${scratch})`);
    for (const folder of [home, lamp, join(home, "notes")]) assert.ok(!folders.mayWorkIn(folder), folder);
    assert.throws(() => folders.absolute("notes"), /Give the whole path of notes: this server wasn't started in a folder of its own/);
    assert.equal((await from("/")).start, undefined);

    execFileSync("git", ["init", "-q"], { cwd: home });
    try {
      const notes = await from(join(home, "notes"));
      assert.ok(notes.mayWorkIn(join(home, "notes")));
      for (const folder of [home, lamp]) assert.ok(!notes.mayWorkIn(folder), folder);
    } finally {
      await rm(join(home, ".git"), { recursive: true });
    }
  });

  test("nor Mitt's own, where its token and every session are", async () => {
    const own = process.env.MITT_HOME!;
    await mkdir(join(own, "daemon"), { recursive: true });
    const folders = await from(own);
    assert.ok(!folders.mayWorkIn(own));
    assert.throws(() => folders.file("daemon/token"), /isn't handed in: a file is taken only in/);
    assert.throws(() => folders.folder("daemon"), /Nothing is saved in daemon/);
  });

  test("there must be one", async () => {
    await assert.rejects(from(join(computer, "nowhere")), /There is no folder at .*nowhere\./);
  });
});

describe("files", () => {
  test("are handed in from there, under the name they were given by", async () => {
    const folders = await from(lamp);
    assert.deepEqual(folders.file("parts/shade.scad"), { name: "shade.scad", path: join(lamp, "parts", "shade.scad") });
    assert.deepEqual(folders.file(join(scratch, "chart.svg")), { name: "chart.svg", path: join(scratch, "chart.svg") });
    for (const path of [join(home, "notes", "plan.md"), "~/notes/plan.md", "../../notes/plan.md", "notes/plan.md", "/etc/hosts"]) {
      assert.throws(() => folders.file(path), /isn't handed in: a file is taken only in/, path);
    }
  });

  test("not when they may hold credentials, by their own name or behind a link", async () => {
    const folders = await from(lamp);
    for (const path of [".env", "certs/server.pem"]) assert.throws(() => folders.file(path), /it may hold credentials/, path);
    assert.throws(() => folders.file("innocent.txt"), /isn't handed in/);
    await symlink(join(lamp, ".env"), join(lamp, "settings.txt"));
    assert.throws(() => folders.file("settings.txt"), /it may hold credentials/);
  });

  test("are saved there, but nowhere other programs take their orders from", async () => {
    const folders = await from(lamp);
    assert.equal(folders.folder("models"), join(lamp, "models"));
    assert.equal(folders.folder(scratch), scratch);
    for (const path of [home, "..", "notes", disk]) assert.throws(() => folders.folder(path), /a result is saved only in/, path);
    for (const path of [".git/hooks", ".github/workflows", ".vscode"]) assert.throws(() => folders.folder(path), /other programs go by what is in there/, path);
  });

  test("nobody said where to save go to a folder of the server's own", async () => {
    const folders = await from(home);
    const folder = await folders.temporary();
    try {
      assert.equal(await folders.temporary(), folder);
      assert.equal((await stat(folder)).mode & 0o777, 0o700);
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});

describe("where a driver has work done", () => {
  /** A daemon that knows these projects. */
  const knowing = (...roots: string[]) => ({ instances: async () => roots.map((root) => ({ root })) }) as unknown as DaemonClient;

  test("on this computer: its own folders, by the repository they are in", async () => {
    const { choose, told } = rootsHere(await from(join(lamp, "parts")), false);
    assert.deepEqual(await choose(knowing(), "."), { root: lamp, create: undefined });
    assert.deepEqual(await choose(knowing(join(lamp, "parts")), "."), { root: join(lamp, "parts"), create: undefined }, "that very folder once it is a project");
    assert.deepEqual(await choose(knowing(), "new", true), { root: join(lamp, "parts", "new"), create: true });
    assert.match(told, /^mitt_start takes the projects Mitt knows, and a folder in .*parts, or in .*lamp, or in the temporary folder/);
    assert.match(told, /your user opens it in Mitt once, which makes it a project, or starts this server with --approve\.$/);
  });

  test("anywhere else only a project the daemon knows, and it makes nothing there", async () => {
    const { choose } = rootsHere(await from(lamp), false);
    for (const folder of [home, "~", "~/notes", disk, "/", "notes", ".git/hooks"]) {
      const { root, ...opening } = await choose(knowing(disk), folder, true);
      assert.deepEqual(opening, { knownOnly: true }, `${folder} (${root})`);
    }
  });

  test("any folder for one that may answer for the person", async () => {
    const { choose, told } = rootsHere(await from(home), true);
    assert.deepEqual(await choose(knowing(), "~"), { root: home, create: undefined });
    assert.deepEqual(await choose(knowing(), join(disk, "new"), true), { root: join(disk, "new"), create: true });
    assert.equal(told, "mitt_start takes any folder.");
  });

  test("on another computer: the folder the person named, what is known there, and what this makes", async () => {
    const { choose, told } = rootsThere("~/work/lamp", false);
    assert.deepEqual(await choose(knowing(), "~/work/lamp", true), { root: "~/work/lamp", create: true });
    assert.deepEqual(await choose(knowing(), "~/notes", true), { root: "~/notes", create: true, knownOnly: true });
    assert.match(told, /^mitt_start takes the projects Mitt knows, and ~\/work\/lamp, and with "create" a new folder, which it makes there\./);
    assert.deepEqual(await rootsThere(undefined, true).choose(knowing(), "~", false), { root: "~", create: false });
  });
});
