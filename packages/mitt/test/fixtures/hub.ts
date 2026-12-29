import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { commit, run } from "../../../mitt-daemon/test/fixtures/git.js";

/** Files by their path; `{ to }` is a link, `{ runs }` a program. */
export type Files = Readonly<Record<string, string | { readonly to: string } | { readonly runs: string }>>;

export async function writeFiles(folder: string, files: Files): Promise<void> {
  for (const [path, file] of Object.entries(files)) {
    const at = join(folder, path);
    await mkdir(dirname(at), { recursive: true });
    if (typeof file === "string") await writeFile(at, file);
    else if ("to" in file) await symlink(file.to, at);
    else {
      await writeFile(at, file.runs);
      await chmod(at, 0o755);
    }
  }
}

/**
 * Stands in for GitHub: repositories in a folder of the test's own, which
 * git finds at `https://github.com/<owner>/<name>`. Every other address leads
 * nowhere, so a test that asks for one fails instead of leaving this computer.
 */
export async function hub(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "mitt-hub-")));
  const config = join(root, "gitconfig");
  await writeFile(config, `[url "file://${root}/"]\n\tinsteadOf = https://github.com/\n[url "file://${root}/nowhere/"]\n\tinsteadOf = https://\n\tinsteadOf = ssh://\n`);
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  t.after(async () => {
    process.env.GIT_CONFIG_GLOBAL = before;
    await rm(root, { recursive: true, force: true });
  });
  const at = (id: string) => join(root, `${id}.git`);
  return {
    /** Makes a repository with these files in it, and answers its commit. */
    async repository(id: string, files: Files, { partial = true }: { readonly partial?: boolean } = {}): Promise<string> {
      await mkdir(at(id), { recursive: true });
      run(at(id), "init", "--quiet", "--initial-branch=main");
      // GitHub gives out a commit by its hash, and leaves out what it isn't asked for. Others may do neither.
      if (partial) run(at(id), "config", "uploadpack.allowFilter", "true");
      await writeFiles(at(id), files);
      return commit(at(id), "start");
    },
    /** Changes a repository: writes these files, removes those, and answers the new commit. */
    async change(id: string, files: Files, ...removed: string[]): Promise<string> {
      for (const path of removed) await rm(join(at(id), path), { recursive: true });
      await writeFiles(at(id), files);
      return commit(at(id), "change");
    },
    git: (id: string, ...args: string[]) => run(at(id), ...args),
  };
}
export type Hub = Awaited<ReturnType<typeof hub>>;
