import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gitPlugin, type RepoStatus } from "../src/plugins/git/index.js";

process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

let base: string;
const plugin = gitPlugin();
const status = (root: string) => plugin.methods!.status!({ root }, { signal: new AbortController().signal }) as Promise<RepoStatus>;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "daemon-git-")));
});
after(() => rm(base, { recursive: true, force: true }));

test("a repository's branch and uncommitted files, with their lines, staged or not", async () => {
  const repo = join(base, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "keep.txt"), "a\nb\nc\n");
  await writeFile(join(repo, "gone.txt"), "x\n");
  await writeFile(join(repo, "old name.txt"), "moved\n");
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "start");

  await writeFile(join(repo, "keep.txt"), "a\nB\nc\nd\n");
  await rm(join(repo, "gone.txt"));
  await writeFile(join(repo, "src", "new file.ts"), "one\ntwo");
  await writeFile(join(repo, "staged.txt"), "s\n");
  git(repo, "add", "staged.txt");
  git(repo, "mv", "old name.txt", "new name.txt");

  const result = await status(join(repo, "src"));
  assert.equal(result.repository, true);
  assert.equal(result.branch, "main");
  assert.equal(result.upstream, undefined);
  assert.deepEqual(result.files, [
    { path: "gone.txt", change: "deleted", added: 0, removed: 1 },
    { path: "keep.txt", change: "modified", added: 2, removed: 1 },
    { path: "new name.txt", change: "added", added: 1, removed: 0 },
    { path: "old name.txt", change: "deleted", added: 0, removed: 1 },
    { path: "src/new file.ts", change: "untracked", added: 2, removed: 0 },
    { path: "staged.txt", change: "added", added: 1, removed: 0 },
  ]);
});

test("a repository with no commit yet, and a folder that isn't one", async () => {
  const fresh = join(base, "fresh");
  await mkdir(fresh);
  git(fresh, "init", "--quiet", "--initial-branch=trunk");
  await writeFile(join(fresh, "a.txt"), "1\n");
  git(fresh, "add", "a.txt");
  const result = await status(fresh);
  assert.equal(result.branch, "trunk");
  assert.deepEqual(result.files, [{ path: "a.txt", change: "added", added: 1, removed: 0 }]);

  const plain = join(base, "plain");
  await mkdir(plain);
  assert.deepEqual(await status(plain), { repository: false, ahead: 0, behind: 0, files: [] });
});

test("reading the status leaves the index alone", async () => {
  const repo = join(base, "repo");
  const index = () => execFileSync("git", ["ls-files", "--stage"], { cwd: repo, encoding: "utf8" });
  const before = index();
  await status(repo);
  assert.equal(index(), before);
});

test("the root must be an absolute path", async () => {
  await assert.rejects(status("relative"), /must be an absolute path/);
});
