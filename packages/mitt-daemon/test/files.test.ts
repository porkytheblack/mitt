import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { filesPlugin, type FileSearch } from "../src/plugins/files/index.js";

process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

let base: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });

/** A fresh plugin each time, so no listing is left from the search before. */
const search = (root: string, query: string, limit?: number) =>
  filesPlugin().methods!.search!({ root, query, ...(limit === undefined ? {} : { limit }) }, { signal: new AbortController().signal }) as Promise<FileSearch>;
/** `src/` for a folder, `a.ts` for a file. */
const found = (result: FileSearch) => result.matches.map(({ path, kind }) => (kind === "folder" ? `${path}/` : path));

async function write(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "daemon-files-")));
});
after(() => rm(base, { recursive: true, force: true }));

test("the best match comes first: the name before its folders, its start before its middle, letters in order last", async () => {
  const root = join(base, "ranked");
  await write(root, {
    "docs/app/intro.md": "",
    "src/app.ts": "",
    "src/webapp.ts": "",
    "src/App.test.ts": "",
    "app": "",
    "lib/a-plain-path.ts": "",
    "lib/other.ts": "",
  });
  assert.deepEqual(found(await search(root, "app")), [
    "app", // the name itself
    "docs/app/",
    "src/app.ts", // starts with it
    "src/App.test.ts",
    "src/webapp.ts", // has it
    "docs/app/intro.md", // is in a folder that has it
    "lib/a-plain-path.ts", // has its letters, in order
  ]);
  assert.deepEqual(found(await search(root, "wbp")), ["src/webapp.ts"], "letters in order");
  assert.deepEqual(found(await search(root, "src/w")), ["src/webapp.ts"], "a query with a folder in it matches the path");
  assert.deepEqual(found(await search(root, "./src/w")), ["src/webapp.ts"]);
  assert.deepEqual(await search(root, "nothing-like-it"), { matches: [] });
});

test("in a git repository: what it tracks or would track, never what it ignores or what is gone", async () => {
  const root = join(base, "repo");
  await write(root, { ".gitignore": "secret.log\nout/\n", "src/kept.log.ts": "", "src/gone.ts": "", "with space/añ.txt": "" });
  git(root, "init", "--quiet", "--initial-branch=main");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  await write(root, { "secret.log": "", "out/built.ts": "", "src/new.ts": "", "deep/er/still.ts": "" });
  await rm(join(root, "src/gone.ts"));
  assert.deepEqual(found(await search(root, "log")), ["src/kept.log.ts"]);
  assert.deepEqual(found(await search(root, "gone")), []);
  assert.deepEqual(found(await search(root, "new")), ["src/new.ts"], "a file nobody has added yet");
  assert.deepEqual(found(await search(root, "built")), []);
  assert.deepEqual(found(await search(root, "añ")), ["with space/añ.txt"], "names come as they are");
  assert.deepEqual(found(await search(root, "deep")), ["deep/", "deep/er/", "deep/er/still.ts"], "folders are found by the files in them");
  // A project inside a repository finds only its own, by its own paths.
  assert.deepEqual(found(await search(join(root, "src"), "")), ["new.ts", "kept.log.ts"]);
  // A repository inside it, which git doesn't look into, is a folder.
  await write(join(root, "vendor"), { "lib.ts": "" });
  git(join(root, "vendor"), "init", "--quiet");
  git(join(root, "vendor"), "add", ".");
  git(join(root, "vendor"), "commit", "--quiet", "-m", "theirs");
  assert.deepEqual(found(await search(root, "vendor")), ["vendor/"]);
});

test("a folder its repository ignores is searched as a plain one", async () => {
  const root = join(base, "outer");
  await write(root, { ".gitignore": "scratch/\n", "scratch/notes.md": "" });
  git(root, "init", "--quiet", "--initial-branch=main");
  assert.deepEqual(found(await search(join(root, "scratch"), "notes")), ["notes.md"]);
});

test("in a plain folder: a walk that leaves out what was installed or built, and doesn't follow links", async () => {
  const root = join(base, "plain");
  await write(root, { "notes/plan.md": "", "node_modules/plan/index.js": "", "dist/plan.js": "", ".github/plan.yml": "" });
  await symlink(root, join(root, "notes", "loop-plan"));
  assert.deepEqual(found(await search(root, "plan")).sort(), [".github/plan.yml", "notes/loop-plan/", "notes/plan.md"]);
});

test("nothing typed: the files changed last, then the folders at the top", async () => {
  const root = join(base, "latest");
  await write(root, { "a.ts": "", "src/b.ts": "", "src/deep/c.ts": "", "lib/d.ts": "", "e.ts": "" });
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  for (const [path, minutes] of Object.entries({ "a.ts": 50, "src/b.ts": 10, "src/deep/c.ts": 30, "lib/d.ts": 20, "e.ts": 40 })) await utimes(join(root, path), at(minutes), at(minutes));
  assert.deepEqual(found(await search(root, "")), ["src/b.ts", "lib/d.ts", "src/deep/c.ts", "e.ts", "a.ts", "lib/", "src/"]);
  const few = await search(root, "", 3);
  assert.deepEqual(found(few), ["src/b.ts", "lib/d.ts", "lib/"], "both kinds have a place in a short answer");
  assert.equal(few.truncated, true);
});

test("an answer holds 20, or as many as asked up to 100, and says when more matched", async () => {
  const root = join(base, "many");
  await write(root, Object.fromEntries(Array.from({ length: 130 }, (_, index) => [`file-${String(index).padStart(3, "0")}.txt`, ""])));
  const usual = await search(root, "file");
  assert.equal(usual.matches.length, 20);
  assert.equal(usual.truncated, true);
  assert.equal((await search(root, "file", 1_000)).matches.length, 100);
  assert.deepEqual(await search(root, "file-007"), { matches: [{ path: "file-007.txt", kind: "file" }] });
});

test("params from outside are checked", async () => {
  await assert.rejects(search("relative", "x"), /absolute path/);
  await assert.rejects(search(join(base, "missing"), "x"), /isn't a folder/);
  await assert.rejects(search(base, "x", 0), /whole number above 0/);
  const plugin = filesPlugin();
  await assert.rejects(plugin.methods!.search!({ root: base }, { signal: new AbortController().signal }), /"query" must be a string/);
});
