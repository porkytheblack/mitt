import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { bringFolder, copyFile, thisComputer, type Computer, type ComputerFiles, type Process } from "../src/computer/index.js";

/** Another computer, whose whole disk is a folder here. What was started there is written down. */
async function another(t: TestContext) {
  const disk = await mkdtemp(join(tmpdir(), "mitt-copy-"));
  t.after(() => rm(disk, { recursive: true, force: true }));
  const there = (part: unknown) => (typeof part === "string" && part.startsWith("/") ? join(disk, part) : part);
  const started: string[] = [];
  const files = Object.fromEntries(
    Object.entries(thisComputer.files).map(([name, work]) => [name, (...asked: unknown[]) => (work as (...asked: unknown[]) => unknown)(...asked.map(there))]),
  ) as unknown as ComputerFiles;
  const computer: Computer = {
    ...thisComputer,
    files,
    start: (command, args, options) => {
      started.push(command);
      return thisComputer.start(command, args.map((arg) => there(arg) as string), options);
    },
  };
  return { computer, disk, started, has: (path: string) => readFile(join(disk, path), "utf8").catch(() => undefined) };
}

const minutesAgo = (minutes: number) => Date.now() / 1000 - minutes * 60;

test("a file is copied whole, with what may be done with it, into folders that weren't there", async (t) => {
  const [one, two] = [await another(t), await another(t)];
  const large = Buffer.alloc(3_000_001, "x");
  await writeFile(join(one.disk, "run me.sh"), large, { mode: 0o750 });
  await copyFile({ computer: one.computer, path: "/run me.sh" }, { computer: two.computer, path: "/deep/er/run me.sh" });
  assert.ok(large.equals(await readFile(join(two.disk, "deep/er/run me.sh"))));
  assert.equal((await stat(join(two.disk, "deep/er/run me.sh"))).mode & 0o777, 0o750);
  assert.deepEqual(await readdir(join(two.disk, "deep/er")), ["run me.sh"]);
});

test("a copy is whole also when all of the file was read before there was anywhere to write it", async (t) => {
  const [one, two] = [await another(t), await another(t)];
  await writeFile(join(one.disk, "short"), "said and gone");
  let reader: Process | undefined;
  const quick: Computer = { ...one.computer, start: async (...asked) => (reader = await one.computer.start(...asked)) };
  const slow: Computer = {
    ...two.computer,
    async start(...asked) {
      await reader!.exited;
      return two.computer.start(...asked);
    },
  };
  await copyFile({ computer: quick, path: "/short" }, { computer: slow, path: "/short" });
  assert.equal(await two.has("short"), "said and gone");
});

test("a copy that fails leaves what was there, and nothing else", async (t) => {
  const [one, two] = [await another(t), await another(t)];
  await writeFile(join(one.disk, "new"), "x".repeat(2_000_000));
  await writeFile(join(two.disk, "old"), "as it was");
  const [from, to] = [{ computer: one.computer, path: "/new" }, { computer: two.computer, path: "/old" }];
  await assert.rejects(copyFile(from, to, { maxBytes: 1024 ** 2 }), /larger than 1 MB/);
  await assert.rejects(copyFile(from, to, { signal: AbortSignal.abort(new Error("enough")) }), /enough|abort/i);
  await assert.rejects(copyFile({ ...from, path: "/nowhere" }, to), /ENOENT/);
  await mkdir(join(one.disk, "folder"));
  await assert.rejects(copyFile({ ...from, path: "/folder" }, to), /Couldn't read \/folder: /);
  assert.deepEqual(await readdir(two.disk), ["old"]);
  assert.equal(await two.has("old"), "as it was");
});

test("a folder is brought to the same place: what isn't there, and what changed here since", async (t) => {
  const [here, there] = [await another(t), await another(t)];
  await mkdir(join(here.disk, "skills/cut/scripts"), { recursive: true });
  await writeFile(join(here.disk, "skills/cut/SKILL.md"), "how to cut");
  await writeFile(join(here.disk, "skills/cut/scripts/cut.sh"), "cut", { mode: 0o755 });
  const bring = () => bringFolder("/skills/cut", here.computer, there.computer, { leaveOut: (name) => name === ".env" || name === ".git" });
  await bring();
  assert.deepEqual([await there.has("skills/cut/SKILL.md"), await there.has("skills/cut/scripts/cut.sh")], ["how to cut", "cut"]);
  assert.equal((await stat(join(there.disk, "skills/cut/scripts/cut.sh"))).mode & 0o777, 0o755);

  // Changed there, and later here as well.
  there.started.length = 0;
  await writeFile(join(there.disk, "skills/cut/SKILL.md"), "with a note of mine");
  await bring();
  assert.equal(await there.has("skills/cut/SKILL.md"), "with a note of mine");
  assert.deepEqual(there.started, [], "nothing was copied");
  await utimes(join(there.disk, "skills/cut/SKILL.md"), minutesAgo(5), minutesAgo(5));
  await writeFile(join(here.disk, "skills/cut/SKILL.md"), "how to cut better");
  await bring();
  assert.equal(await there.has("skills/cut/SKILL.md"), "how to cut better");
});

test("what is to stay here stays, and so does what a link leads to", async (t) => {
  const [here, there] = [await another(t), await another(t)];
  await mkdir(join(here.disk, "kit/.git"), { recursive: true });
  await writeFile(join(here.disk, "kit/.git/config"), "url = with a password");
  await writeFile(join(here.disk, "kit/.env"), "KEY=1");
  await writeFile(join(here.disk, "kit/read.md"), "read");
  await writeFile(join(here.disk, "private"), "mine");
  await symlink(join(here.disk, "private"), join(here.disk, "kit/link"));
  await bringFolder("/kit", here.computer, there.computer, { leaveOut: (name) => name === ".env" || name === ".git" });
  assert.deepEqual(await readdir(join(there.disk, "kit")), ["read.md"]);
  await bringFolder("/never made", here.computer, there.computer);
  await assert.rejects(stat(join(there.disk, "never made")), /ENOENT/);
});

test("a folder that can't be read says so", { skip: process.getuid?.() === 0 && "root may read anything" }, async (t) => {
  const [here, there] = [await another(t), await another(t)];
  await mkdir(join(here.disk, "locked"));
  await chmod(join(here.disk, "locked"), 0o000);
  try {
    await assert.rejects(bringFolder("/locked", here.computer, there.computer), /EACCES/);
  } finally {
    await chmod(join(here.disk, "locked"), 0o700);
  }
});
