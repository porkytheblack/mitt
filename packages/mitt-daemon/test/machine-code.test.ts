import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { thisComputer, type Computer } from "../src/computer/index.js";
import { carryCommits, ProjectRepo } from "../src/git/index.js";
import { ThreadCode, withoutSignIn } from "../src/plugins/machines/code.js";
import { commit, folder, repository, run } from "./fixtures/git.js";

const { signal } = new AbortController();
const BRANCH = "mitt/fix-login-3f9a";

/** A thread of a project, whose machines are folders. */
async function thread(t: TestContext, projectRoot: string) {
  const base = run(projectRoot, "rev-parse", "HEAD");
  const repo = new ProjectRepo(projectRoot, await folder(t, "no-hooks"));
  const { baseBranch } = await repo.head();
  const at = (top: string) => new ThreadCode(repo, { threadId: "conversation_1", branch: BRANCH, base, baseBranch, top });
  await at("").begin();
  return {
    base,
    code: at(""),
    /** A machine that has nothing yet, with the thread's code put into it. */
    async machine() {
      const top = join(await folder(t, "machine"), "work", "project");
      const code = at(top);
      await code.send(thisComputer, signal);
      return {
        top,
        send: () => code.send(thisComputer, signal),
        collect: async (computer: Computer = thisComputer) => {
          await code.collect(computer, signal);
          await code.land();
        },
      };
    },
  };
}

const files = async (root: string) => Object.fromEntries(await Promise.all((await readdir(root)).filter((name) => name !== ".git").map(async (name) => [name, await readFile(join(root, name), "utf8")])));
const branches = (root: string) => run(root, "branch", "--format=%(refname:short)").split("\n");

test("a machine gets the code as it was committed, on the thread's branch", async (t) => {
  const project = await repository(t);
  run(project, "config", "user.name", "Ada");
  run(project, "config", "user.email", "ada@example.com");
  run(project, "remote", "add", "origin", "https://ada:secret@example.com/ada/project.git");
  await writeFile(join(project, "README.md"), "not committed\n");
  const { machine, base } = await thread(t, project);
  const { top } = await machine();

  assert.deepEqual(await files(top), { "README.md": "hello\n" });
  assert.equal(run(top, "branch", "--show-current"), BRANCH);
  assert.deepEqual(branches(top), ["main", BRANCH]);
  assert.equal(run(top, "rev-parse", "main"), base);
  assert.equal(run(top, "status", "--porcelain"), "");
  assert.equal(run(top, "config", "--local", "user.name"), "Ada");
  assert.equal(run(top, "remote", "get-url", "origin"), "https://example.com/ada/project.git");
  assert.deepEqual(branches(project), ["main"], "nothing shows in the project before there is anything to show");
});

test("commits can be made there also when the person's git doesn't know who they are", async (t) => {
  const { machine } = await thread(t, await repository(t));
  const { top } = await machine();
  execFileSync("git", ["commit", "--quiet", "--allow-empty", "--message", "mine"], { cwd: top });
  assert.equal(run(top, "log", "-1", "--format=%an <%ae>"), "Mitt <mitt@localhost>");
});

test("commits come home on the thread's branch, and the next machine goes on from them", async (t) => {
  const project = await repository(t);
  const { machine, code } = await thread(t, project);
  const first = await machine();
  await first.collect();
  assert.deepEqual(await code.progress(), { branch: BRANCH, revision: run(project, "rev-parse", "--short=12", "main"), commits: 0, files: 0, added: 0, removed: 0, uncommitted: false });
  assert.deepEqual(branches(project), ["main"]);

  await writeFile(join(first.top, "login.ts"), "one\ntwo\n");
  const head = commit(first.top, "Fix the login");
  await first.collect();
  assert.equal(run(project, "rev-parse", BRANCH), head);
  assert.equal(run(project, "log", "-1", "--format=%an: %s", BRANCH), "Test: Fix the login");
  assert.deepEqual(await code.progress(), { branch: BRANCH, revision: BRANCH, commits: 1, files: 1, added: 2, removed: 0, uncommitted: false });
  assert.equal(run(project, "status", "--porcelain"), "", "the project's own files are as they were");

  const second = await machine();
  assert.equal(run(second.top, "rev-parse", "HEAD"), head);
  assert.deepEqual(await files(second.top), { "README.md": "hello\n", "login.ts": "one\ntwo\n" });
});

test("what isn't committed comes along too, but never onto the branch", async (t) => {
  const project = await repository(t);
  await writeFile(join(project, ".gitignore"), "*.log\nkept.txt\n");
  await writeFile(join(project, "old.txt"), "old\n");
  await writeFile(join(project, "kept.txt"), "tracked, though it is ignored\n");
  run(project, "add", "--force", "kept.txt");
  commit(project, "more");
  const { machine, code, base } = await thread(t, project);
  const first = await machine();
  await writeFile(join(first.top, "README.md"), "changed\n");
  await writeFile(join(first.top, "staged.txt"), "staged\n");
  run(first.top, "add", "staged.txt");
  await writeFile(join(first.top, "staged.txt"), "and changed since\n");
  await writeFile(join(first.top, "new.txt"), "new\n");
  await writeFile(join(first.top, "a.log"), "ignored\n");
  await writeFile(join(first.top, "huge.bin"), Buffer.alloc(6 * 1024 * 1024));
  await rm(join(first.top, "old.txt"));
  const before = run(first.top, "status", "--porcelain");
  await first.collect();

  assert.equal(run(first.top, "status", "--porcelain"), before, "what is staged stays staged");
  assert.deepEqual(branches(project), ["main"]);
  const { files: changed, ...progress } = await code.progress();
  assert.equal(changed, 4);
  assert.deepEqual([progress.commits, progress.uncommitted], [0, true]);

  const second = await machine();
  assert.deepEqual(await files(second.top), {
    ".gitignore": "*.log\nkept.txt\n",
    "README.md": "changed\n",
    "kept.txt": "tracked, though it is ignored\n",
    "new.txt": "new\n",
    "staged.txt": "and changed since\n",
  });
  assert.equal(run(second.top, "rev-parse", "HEAD"), base, "it still isn't committed");

  // Committed or thrown away, it isn't kept as work any longer.
  commit(second.top, "all of it");
  await second.collect();
  assert.equal((await code.progress()).uncommitted, false);
  assert.equal(run(project, "for-each-ref", "--format=%(refname)", "refs/mitt/machines/conversation_1/work"), "");
});

test("the same state is the same commits, so nothing is carried again", async (t) => {
  const project = await repository(t);
  const { machine } = await thread(t, project);
  const { top, collect } = await machine();
  await writeFile(join(top, "new.txt"), "new\n");
  await collect();
  const refs = run(project, "for-each-ref");
  const bundles: string[] = [];
  await collect({ ...thisComputer, start: (command, args, options) => (args.includes("bundle") && bundles.push(command), thisComputer.start(command, args, options)) });
  assert.equal(run(project, "for-each-ref"), refs);
  assert.deepEqual(bundles, []);
});

test("commits that were changed or taken back move the branch with them", async (t) => {
  const project = await repository(t);
  const { machine, base, code } = await thread(t, project);
  const { top, collect } = await machine();
  await writeFile(join(top, "a"), "1\n");
  commit(top, "one");
  await collect();
  const amended = commit(top, "one, said better", "--amend", "--allow-empty");
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), amended);

  run(top, "reset", "--quiet", "--hard", base);
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), base);
  assert.equal((await code.progress()).commits, 0);
});

test("a branch that someone else moved, or works on, is left to them", async (t) => {
  const project = await repository(t);
  const { machine, code } = await thread(t, project);
  const { top, collect } = await machine();
  await writeFile(join(top, "a"), "1\n");
  const first = commit(top, "one");
  await collect();

  run(project, "switch", "--quiet", BRANCH);
  await writeFile(join(top, "a"), "2\n");
  const second = commit(top, "two");
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), first);
  assert.equal(run(project, "status", "--porcelain"), "");
  const { behind, revision } = await code.progress();
  assert.deepEqual([behind, revision], [`${BRANCH} is checked out in the project`, second.slice(0, 12)]);
  assert.equal(run(project, "log", "-1", "--format=%s", revision), "two", "whoever wants it now can have it by its commit");

  run(project, "switch", "--quiet", "main");
  assert.equal((await code.progress()).revision, revision, "nothing is in the way any more, but the branch isn't there yet");
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), second, "once it isn't in the way, though nothing is new");
  assert.deepEqual([(await code.progress()).behind, (await code.progress()).revision], [undefined, BRANCH]);

  run(project, "switch", "--quiet", BRANCH);
  await writeFile(join(project, "mine"), "mine\n");
  const theirs = commit(project, "the person's own");
  run(project, "switch", "--quiet", "main");
  await writeFile(join(top, "a"), "3\n");
  const third = commit(top, "three");
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), theirs);
  assert.equal((await code.progress()).behind, `${BRANCH} has commits in the project that this session doesn't have`);

  // It is home all the same, and comes back when the person has let go of the branch.
  run(project, "branch", "--quiet", "-D", BRANCH);
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), third);
});

test("what a machine sends is looked at, and it can't name what isn't its own", async (t) => {
  const project = await repository(t);
  const { machine, base } = await thread(t, project);
  const { top, collect } = await machine();
  const refs = run(project, "for-each-ref");

  // A commit of the project's that the machine was never given.
  run(project, "switch", "--quiet", "--create", "private");
  await writeFile(join(project, "secret"), "secret\n");
  const secret = commit(project, "secret");
  run(project, "switch", "--quiet", "main");
  run(top, "fetch", "--quiet", project, "private");
  run(top, "reset", "--quiet", "--hard", "FETCH_HEAD");
  const silent: Computer = { ...thisComputer, start: (command, args, options) => (args.includes("rev-list") ? thisComputer.start("true", []) : thisComputer.start(command, args, options)) };
  await assert.rejects(collect(silent), /names a commit that it didn't send/);

  // A folder called .git, which would become the repository's own wherever it is checked out.
  run(top, "reset", "--quiet", "--hard", base);
  const input = { cwd: top, encoding: "utf8" as const };
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { ...input, input: "evil" }).trim();
  const inner = execFileSync("git", ["mktree"], { ...input, input: `100644 blob ${blob}\tconfig\n` }).trim();
  const tree = execFileSync("git", ["mktree"], { ...input, input: `040000 tree ${inner}\t.git\n` }).trim();
  run(top, "update-ref", "HEAD", run(top, "commit-tree", tree, "-p", base, "-m", "evil"));
  await assert.rejects(collect(), /git index-pack failed:[^]*hasDotgit/);
  assert.throws(() => run(project, "cat-file", "-e", tree), "nothing of it is kept");

  run(project, "branch", "--quiet", "-D", "private");
  assert.equal(run(project, "for-each-ref"), refs);
  assert.notEqual(secret, base);
});

test("what is looked at arrives whole, in whatever pieces it is read", async (t) => {
  const project = await repository(t);
  const other = await folder(t, "other");
  run(other, "clone", "--quiet", project, ".");
  await writeFile(join(other, "big"), randomBytes(300_000));
  const head = commit(other, "big");
  run(other, "update-ref", "refs/mitt/head", head);
  // First a byte at a time, so that every place in the heading is cut once.
  const inPieces = async function* (chunks: AsyncIterable<Buffer>) {
    let read = 0;
    for await (const chunk of chunks) {
      for (let at = 0, size; at < chunk.length; at += size, read += size) yield chunk.subarray(at, at + (size = read < 2_000 ? 1 : 10_000));
    }
  };
  const slow: Computer = {
    ...thisComputer,
    async start(command, args, options) {
      const program = await thisComputer.start(command, args, options);
      return command === "cat" ? { ...program, stdout: Readable.from(inPieces(program.stdout)) } : program;
    },
  };
  const from = { computer: thisComputer, root: other, refs: "refs/mitt/" };
  const inner = join(project, "packages", "app");
  await mkdir(inner, { recursive: true });
  await carryCommits(from, { computer: slow, root: inner, refs: "refs/arrived/" }, { names: ["head"], known: [run(project, "rev-parse", "HEAD")], inspect: true });
  assert.equal(run(project, "rev-parse", "refs/arrived/head"), head);
  run(project, "fsck", "--strict");
  assert.deepEqual(await readdir(inner), [], "it goes into the repository, not into the folder of it that git runs in");
});

test("what was sent halfway is sent again", async (t) => {
  const project = await repository(t);
  const { machine } = await thread(t, project);
  const { top, send } = await machine();
  await rm(join(top, ".git", "HEAD"));
  await writeFile(join(top, "left.txt"), "left over\n");
  await send();
  assert.deepEqual(await files(top), { "README.md": "hello\n" });
});

test("a repository that is broken says so, and one without a commit on its branch doesn't matter", async (t) => {
  const project = await repository(t);
  const { machine, code } = await thread(t, project);
  const { top, collect } = await machine();
  run(top, "switch", "--quiet", "--orphan", "fresh");
  await writeFile(join(top, "only.txt"), "only\n");
  await collect();
  assert.equal((await code.progress()).uncommitted, true);
  assert.deepEqual(await files((await machine()).top), { "only.txt": "only\n" });

  await rm(join(top, ".git"), { recursive: true });
  await assert.rejects(collect(), /The repository in .* can't be read/);
});

test("a project that was cloned without its whole history can be worked on", async (t) => {
  const origin = await repository(t);
  await writeFile(join(origin, "b"), "b\n");
  commit(origin, "second");
  const project = join(await folder(t, "clone"), "project");
  run(origin, "clone", "--quiet", "--depth=1", `file://${origin}`, project);
  const { machine } = await thread(t, project);
  const { top, collect } = await machine();
  assert.equal(run(top, "log", "--oneline").split("\n").length, 1);
  assert.equal(run(top, "remote"), "", "its origin is a folder of this computer, which leads nowhere from there");
  await writeFile(join(top, "c"), "c\n");
  const head = commit(top, "third");
  await collect();
  assert.equal(run(project, "rev-parse", BRANCH), head);
});

test("a repository with long names for its commits works the same", async (t) => {
  const project = await repository(t, "--object-format=sha256");
  const { machine } = await thread(t, project);
  const { top, collect } = await machine();
  await writeFile(join(top, "a"), "a\n");
  const head = commit(top, "one");
  await collect();
  assert.equal(head.length, 64);
  assert.equal(run(project, "rev-parse", BRANCH), head);
});

test("neither side runs the other's hooks", async (t) => {
  const project = await repository(t);
  const marker = join(await folder(t, "marker"), "ran");
  const hook = async (root: string) => {
    await mkdir(join(root, ".git", "hooks"), { recursive: true });
    for (const name of ["post-checkout", "reference-transaction", "post-commit"]) {
      await writeFile(join(root, ".git", "hooks", name), `#!/bin/sh\ntouch "${marker}"\n`);
      await chmod(join(root, ".git", "hooks", name), 0o755);
    }
  };
  const { machine } = await thread(t, project);
  await hook(project);
  const { top, collect } = await machine();
  await writeFile(join(top, "a"), "a\n");
  commit(top, "one");
  await collect();
  assert.ok(branches(project).includes(BRANCH));
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("a thread that is gone leaves nothing, but for a branch that holds work", async (t) => {
  const project = await repository(t);
  const { machine, code } = await thread(t, project);
  const { top, collect } = await machine();
  await writeFile(join(top, "a"), "a\n");
  commit(top, "one");
  await collect();
  assert.equal(await code.forget(), "it has commits that aren't in main");
  assert.equal(run(project, "for-each-ref", "refs/mitt"), "");
  assert.deepEqual(branches(project), ["main", BRANCH]);

  run(project, "merge", "--quiet", "--ff-only", BRANCH);
  assert.equal(await code.forget(), undefined);
  assert.deepEqual(branches(project), ["main"]);
});

test("a repository's address leaves without what opens it", () => {
  assert.equal(withoutSignIn("https://x-access-token:abc@github.com/a/b.git"), "https://github.com/a/b.git");
  assert.equal(withoutSignIn("https://abc@github.com/a/b.git?token=abc"), "https://github.com/a/b.git");
  assert.equal(withoutSignIn("git@github.com:a/b.git"), "git@github.com:a/b.git");
  assert.equal(withoutSignIn("ssh://git:abc@example.com:2222/a/b.git"), "ssh://git@example.com:2222/a/b.git");
  for (const here of ["", "/Users/ada/project", "../project", "file:///Users/ada/project"]) assert.equal(withoutSignIn(here), undefined);
});
