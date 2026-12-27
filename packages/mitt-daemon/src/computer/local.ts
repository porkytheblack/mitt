import * as files from "node:fs/promises";
import { homedir, platform, release, tmpdir } from "node:os";
import type { Computer } from "./computer.js";
import { changedEnv, startProcess } from "./process.mjs";

/** This computer. `env` is what programs find in their environment before `start` changes it. */
export const localComputer = (env: () => NodeJS.ProcessEnv = () => process.env): Computer => ({
  files,
  start: (command, args, { cwd, env: changes = {}, input = false } = {}) => startProcess(command, args, { cwd, env: changedEnv(env(), changes), input }),
  tmp: tmpdir(),
  home: homedir(),
  platform: platform(),
  release: release(),
});

/** This computer, with programs that find the environment this process has. */
export const thisComputer: Computer = localComputer();
