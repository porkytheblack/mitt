import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./git.js";
import type { Task } from "./tasks.js";

/** Where one attempt happens. Everything is under `root`, which is removed afterwards. */
export interface Workspace {
  root: string;
  /** The task's repository: the fixture, committed, and the agent's working directory. */
  repo: string;
  /** MITT_HOME for this attempt, so no session, daemon or trust decision carries over. */
  home: string;
  /** The fixture's commit, which the agent's changes are diffed against. */
  base: string;
}

/** A fresh temporary git repository holding the task's fixture as its one commit. */
export async function createWorkspace(task: Task): Promise<Workspace> {
  // The real path: macOS's temp dir is behind a symlink, and Mitt resolves the project root.
  const root = await realpath(await mkdtemp(join(tmpdir(), `mitt-bench-${task.id}-`)));
  const repo = join(root, "repo");
  const home = join(root, "mitt-home");
  await cp(task.fixtureDir, repo, { recursive: true });
  await mkdir(home);
  await git(repo, ["init", "-q"]);
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-q", "-m", "fixture"]);
  const base = (await git(repo, ["rev-parse", "HEAD"])).trim();
  return { root, repo, home, base };
}

/** Lays the files under `dir` over the repository, as an agent's edits would. */
export async function overlay(workspace: Workspace, dir: string): Promise<void> {
  await cp(dir, workspace.repo, { recursive: true });
}

/**
 * Everything that differs from the fixture's commit (committed or not, new
 * files included) as a patch. A scratch index keeps the repository's own
 * index as the agent left it.
 */
export async function diffFromFixture(workspace: Workspace): Promise<string> {
  const env = { GIT_INDEX_FILE: join(workspace.root, "diff.index") };
  await git(workspace.repo, ["add", "-A"], env);
  return git(workspace.repo, ["diff", "--cached", "--binary", workspace.base], env);
}

export async function removeWorkspace(workspace: Workspace): Promise<void> {
  await rm(workspace.root, { recursive: true, force: true });
}
