import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, resolve } from "node:path";

/**
 * Finds a program the way a shell would, without starting one: a command
 * with a slash in it is a path, a bare name is looked up in each PATH
 * directory in turn. Returns an absolute path, or undefined when nothing
 * executable is there.
 */
export async function findExecutable(command: string, searchPath = process.env.PATH ?? ""): Promise<string | undefined> {
  if (command.includes("/")) {
    const path = resolve(command);
    return (await isExecutableFile(path)) ? path : undefined;
  }
  // An empty entry means the current directory to a shell; the daemon's has nothing to do with any project.
  for (const dir of searchPath.split(delimiter).filter(Boolean)) {
    const path = resolve(dir, command);
    if (await isExecutableFile(path)) return path;
  }
  return undefined;
}

async function isExecutableFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
