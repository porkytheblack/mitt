import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { DaemonEvent, DaemonPlugin, ProvisionedWorkspace, Workspace } from "../src/plugin.js";
import { worktreesPlugin, type WorktreeSummary } from "../src/plugins/worktrees/index.js";
import { pluginContext } from "./fixtures/context.js";

// Neither these tests' git nor the plugin's may read the person's own git config.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

const THREAD = "conversation_3f9a1c2e-0000-4000-8000-000000000001";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function folder(name: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), `mitt-worktrees-${name}-`));
  folders.push(path);
  return path;
}

function run(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8" }).trim();
}

/** A git repository on branch main with one commit. */
async function repository(): Promise<string> {
  const root = await folder("project");
  run(root, "init", "--quiet", "--initial-branch=main");
  await writeFile(join(root, "README.md"), "hello\n");
  run(root, "add", "--all");
  run(root, "commit", "--quiet", "-m", "start");
  return root;
}

interface Harness {
  readonly plugin: DaemonPlugin;
  readonly events: DaemonEvent[];
  readonly logs: string[];
  provision(projectRoot: string, options?: { kind?: string; title?: string; threadId?: string }): Promise<ProvisionedWorkspace | undefined>;
  release(projectRoot: string, root: string, threadId?: string): Promise<void>;
  call(method: string, params: unknown): Promise<unknown>;
}

async function harness(): Promise<Harness> {
  const plugin = worktreesPlugin();
  const events: DaemonEvent[] = [];
  const logs: string[] = [];
  await plugin.start!(pluginContext(await folder("home"), { log: (message) => logs.push(message), emit: (event) => events.push(event) }));
  const project = (projectRoot: string): Workspace => ({ instanceId: "instance_1", projectRoot, root: projectRoot });
  return {
    plugin,
    events,
    logs,
    provision: (projectRoot, { kind = "worktree", title, threadId = THREAD } = {}) =>
      plugin.provision!({ project: project(projectRoot), threadId, kind, title }),
    release: (projectRoot, root, threadId = THREAD) => plugin.release!({ ...project(projectRoot), root, threadId }),
    call: (method, params) => plugin.methods![method]!(params, { signal: new AbortController().signal }),
  };
}

function branches(root: string): string[] {
  return run(root, "branch", "--format=%(refname:short)").split("\n");
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

test("provisions a worktree on a new branch from the project's last commit", async () => {
  const projectRoot = await repository();
  await writeFile(join(projectRoot, "README.md"), "uncommitted\n");
  const { provision, call, events } = await harness();

  const workspace = await provision(projectRoot, { title: "Fix the login bug!" });

  assert.ok(workspace);
  assert.deepEqual(workspace.detail, {
    branch: "mitt/fix-the-login-bug-3f9a",
    base: run(projectRoot, "rev-parse", "HEAD"),
    note: "Starts from the last commit: uncommitted changes in the project aren't in it.",
  });
  assert.equal(await readFile(join(workspace.root, "README.md"), "utf8"), "hello\n");
  assert.equal(run(workspace.root, "branch", "--show-current"), "mitt/fix-the-login-bug-3f9a");
  assert.deepEqual(await call("list", { projectRoot }), [
    { root: workspace.root, branch: "mitt/fix-the-login-bug-3f9a", threadId: THREAD },
  ] satisfies WorktreeSummary[]);
  assert.equal(events[0]!.type, "worktrees.created");
  assert.equal(events[0]!.conversationId, THREAD);
});

test("gives a thread back the worktree it already has", async () => {
  const projectRoot = await repository();
  const { provision } = await harness();

  const first = await provision(projectRoot, { title: "Same thread" });
  const again = await provision(projectRoot, { title: "Same thread" });

  assert.deepEqual(again, first);
});

test("a thread's commits can be asked for, for as long as its branch is there", async () => {
  const projectRoot = await repository();
  const { plugin, provision } = await harness();
  const { root } = (await provision(projectRoot, { title: "Fix it" }))!;
  const branchOf = (at: string) => plugin.branchOf!({ instanceId: "instance_1", projectRoot, root: at, threadId: THREAD });
  const base = run(projectRoot, "rev-parse", "HEAD");
  const known = { branch: "mitt/fix-it-3f9a", base, baseBranch: "refs/heads/main" };
  assert.deepEqual(await branchOf(root), { ...known, commit: base, uncommitted: false });
  await writeFile(join(root, "new.txt"), "new\n");
  assert.deepEqual(await branchOf(root), { ...known, commit: base, uncommitted: true });
  run(root, "add", "-A");
  run(root, "commit", "--quiet", "-m", "more");
  assert.deepEqual(await branchOf(root), { ...known, commit: run(root, "rev-parse", "HEAD"), uncommitted: false });
  assert.equal(await branchOf(projectRoot), undefined, "the project's own folder is no thread's");
  run(root, "checkout", "--quiet", "--detach");
  run(projectRoot, "branch", "-D", known.branch);
  assert.equal(await branchOf(root), undefined);
});

test("names the branch after the thread when it has no title, and avoids taken names", async () => {
  const projectRoot = await repository();
  run(projectRoot, "branch", "mitt/thread-3f9a");
  const { provision } = await harness();

  const workspace = await provision(projectRoot);

  assert.equal(workspace!.detail!.branch, "mitt/thread-3f9a1c2e");
});

test("doesn't run the project's git hooks", async () => {
  const projectRoot = await repository();
  const marker = join(projectRoot, "hook-ran");
  await mkdir(join(projectRoot, ".githooks"));
  await writeFile(join(projectRoot, ".githooks", "post-checkout"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  run(projectRoot, "config", "core.hooksPath", join(projectRoot, ".githooks"));
  const { provision } = await harness();

  await provision(projectRoot);

  assert.equal(await exists(marker), false);
});

test("leaves kinds other than worktree to other plugins", async () => {
  const projectRoot = await repository();
  const { provision } = await harness();

  assert.equal(await provision(projectRoot, { kind: "container" }), undefined);
});

test("needs a git repository with a commit", async () => {
  const plain = await folder("plain");
  const empty = await folder("empty");
  run(empty, "init", "--quiet");
  const { provision } = await harness();

  await assert.rejects(provision(plain), /isn't a git repository/);
  await assert.rejects(provision(empty), /has no commits yet/);
});

test("a project inside a larger repository works in the same folder of the worktree", async () => {
  const repo = await repository();
  const projectRoot = join(repo, "packages", "app");
  await mkdir(projectRoot, { recursive: true });
  await writeFile(join(projectRoot, "index.ts"), "export {};\n");
  run(repo, "add", "--all");
  run(repo, "commit", "--quiet", "-m", "app");
  const { provision, release } = await harness();

  const workspace = (await provision(projectRoot))!;

  assert.match(workspace.root, /\/packages\/app$/);
  assert.equal(await readFile(join(workspace.root, "index.ts"), "utf8"), "export {};\n");
  await release(projectRoot, workspace.root);
  assert.equal(await exists(workspace.root), false);
  assert.deepEqual(branches(repo), ["main"]);
});

test("release removes the worktree and a branch with nothing new on it", async () => {
  const projectRoot = await repository();
  const { provision, release, call, events } = await harness();
  const workspace = (await provision(projectRoot, { title: "Done" }))!;

  await release(projectRoot, workspace.root);

  assert.equal(await exists(workspace.root), false);
  assert.deepEqual(branches(projectRoot), ["main"]);
  assert.deepEqual(await call("list", { projectRoot }), []);
  assert.equal(events.at(-1)!.type, "worktrees.removed");
  assert.deepEqual(events.at(-1)!.data, { threadId: THREAD, projectRoot, root: workspace.root, branch: "mitt/done-3f9a", branchKept: false });
});

test("release keeps a branch with commits its base doesn't have", async () => {
  const projectRoot = await repository();
  const { provision, release, logs } = await harness();
  const workspace = (await provision(projectRoot, { title: "Unfinished" }))!;
  await writeFile(join(workspace.root, "work.txt"), "work in progress\n");
  run(workspace.root, "add", "--all");
  run(workspace.root, "commit", "--quiet", "-m", "work");

  await release(projectRoot, workspace.root);

  assert.equal(await exists(workspace.root), false);
  assert.deepEqual(branches(projectRoot), ["main", "mitt/unfinished-3f9a"]);
  assert.deepEqual(logs, ["Kept branch mitt/unfinished-3f9a: it has commits that aren't in main."]);
});

test("release deletes a branch once its commits are merged into its base", async () => {
  const projectRoot = await repository();
  const { provision, release } = await harness();
  const workspace = (await provision(projectRoot, { title: "Merged" }))!;
  await writeFile(join(workspace.root, "feature.txt"), "feature\n");
  run(workspace.root, "add", "--all");
  run(workspace.root, "commit", "--quiet", "-m", "feature");
  run(projectRoot, "merge", "--quiet", "--ff-only", "mitt/merged-3f9a");

  await release(projectRoot, workspace.root);

  assert.deepEqual(branches(projectRoot), ["main"]);
});

test("remove works like release, is safe once gone, and touches only its own worktrees", async () => {
  const projectRoot = await repository();
  const { provision, release, call } = await harness();
  const workspace = (await provision(projectRoot))!;

  await release(projectRoot, projectRoot);
  assert.equal(await exists(workspace.root), true, "the project's own workspace isn't the plugin's to remove");

  assert.deepEqual(await call("remove", { root: workspace.root }), { removed: true, branch: "mitt/thread-3f9a", branchKept: false });
  assert.deepEqual(await call("remove", { root: workspace.root }), { removed: false });
  await release(projectRoot, workspace.root);
  await assert.rejects(call("remove", { root: projectRoot }), /isn't a worktree the worktrees plugin made/);
  await assert.rejects(call("remove", { root: "relative" }), /worktrees\.remove: "root" must be an absolute path/);
  await assert.rejects(call("list", {}), /worktrees\.list: "projectRoot" must be an absolute path/);
});

test("release cleans up after a worktree folder someone deleted", async () => {
  const projectRoot = await repository();
  const { provision, release } = await harness();
  const workspace = (await provision(projectRoot))!;
  await rm(workspace.root, { recursive: true, force: true });

  await release(projectRoot, workspace.root);

  assert.equal(run(projectRoot, "worktree", "list", "--porcelain").match(/^worktree /gm)!.length, 1);
  assert.deepEqual(branches(projectRoot), ["main"]);
});
