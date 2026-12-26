import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** This package: its tasks, and the default place runs are written. */
export const BENCH_DIR = fileURLToPath(new URL("..", import.meta.url));

/** The monorepo checkout whose Mitt is measured. */
export const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

export const TASKS_DIR = join(BENCH_DIR, "tasks");

/** Mitt's CLI, run from source the way a user of this checkout runs it. */
export const MITT_BIN = join(REPO_ROOT, "packages", "mitt", "bin", "mitt.mjs");
