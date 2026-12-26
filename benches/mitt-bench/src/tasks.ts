import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { UsageError } from "./args.js";
import type { CheckSpec } from "./check.js";
import { TASKS_DIR } from "./paths.js";

export type TaskKind = "bugfix" | "feature" | "refactor" | "question" | "false-green";
export type Difficulty = "easy" | "medium" | "hard";

/** What a task's `task.ts` exports by default. The prompt is its `prompt.md`. */
export interface TaskSpec {
  title: string;
  kind: TaskKind;
  difficulty: Difficulty;
  /** Minutes an attempt may run before Mitt's process tree is killed (default 15). */
  timeoutMinutes?: number;
  check: CheckSpec;
}

/** A task as the bench runs it: its spec, prompt and directories. */
export interface Task extends Omit<TaskSpec, "timeoutMinutes"> {
  id: string;
  prompt: string;
  timeoutMinutes: number;
  /** The repository the agent works on, copied fresh for every attempt. */
  fixtureDir: string;
  /** Files only the check sees, laid over the result before its commands run. */
  hiddenDir?: string;
  /** A reference solution, laid over the fixture by --dry to prove the check can pass. */
  solutionDir: string;
}

const DEFAULT_TIMEOUT_MINUTES = 15;
const DIFFICULTY_ORDER: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** Every task under tasks/, easiest first. */
export async function loadTasks(): Promise<Task[]> {
  const entries = await readdir(TASKS_DIR, { withFileTypes: true });
  const tasks = await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => loadTask(entry.name)));
  return tasks.sort((a, b) => DIFFICULTY_ORDER[a.difficulty] - DIFFICULTY_ORDER[b.difficulty] || a.id.localeCompare(b.id));
}

/** The tasks named by --tasks, in suite order; all of them when none are named. */
export function selectTasks(all: readonly Task[], ids: readonly string[] | undefined): Task[] {
  if (!ids) return [...all];
  const unknown = ids.filter((id) => !all.some((task) => task.id === id));
  if (unknown.length) throw new UsageError(`no task ${unknown.join(", ")}; the tasks are ${all.map((task) => task.id).join(", ")}`);
  return all.filter((task) => ids.includes(task.id));
}

async function loadTask(id: string): Promise<Task> {
  const dir = join(TASKS_DIR, id);
  for (const required of ["task.ts", "prompt.md", "fixture", "solution"]) {
    if (!existsSync(join(dir, required))) throw new Error(`tasks/${id} has no ${required}`);
  }
  const { default: spec } = (await import(pathToFileURL(join(dir, "task.ts")).href)) as { default: TaskSpec };
  const hiddenDir = join(dir, "hidden");
  return {
    ...spec,
    id,
    prompt: (await readFile(join(dir, "prompt.md"), "utf8")).trim(),
    timeoutMinutes: spec.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
    fixtureDir: join(dir, "fixture"),
    hiddenDir: existsSync(hiddenDir) ? hiddenDir : undefined,
    solutionDir: join(dir, "solution"),
  };
}
