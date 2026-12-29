import { spawn } from "node:child_process";
import { statfs } from "node:fs/promises";

/** So many paths are measured by one `du`: a command line has a limit. */
const AT_ONCE = 200;

export interface Disk {
  /** What is left on it for this user, in bytes. */
  readonly free: number;
  readonly total: number;
}

/** The disk that has this path. */
export async function diskOf(path: string): Promise<Disk> {
  const { bsize, bavail, blocks } = await statfs(path);
  return { free: bsize * bavail, total: bsize * blocks };
}

/**
 * How much each of these takes on the disk, in bytes, a folder with all that
 * is in it. None of them may be in another one. What isn't there has no size,
 * and neither has what can't be measured.
 */
export async function sizesOf(paths: ReadonlyArray<string>, signal?: AbortSignal): Promise<ReadonlyMap<string, number>> {
  const all = [...new Set(paths)];
  const sizes = new Map<string, number>();
  for (let i = 0; i < all.length; i += AT_ONCE) {
    for (const line of (await du(all.slice(i, i + AT_ONCE), signal)).split("\n")) {
      const [, kilobytes, path] = /^(\d+)\s+(\/.*)$/.exec(line) ?? [];
      if (path) sizes.set(path, Number(kilobytes) * 1024);
    }
  }
  return sizes;
}

/** `du` knows what files share and what a disk really gives them, and is far quicker than walking a folder of packages from here. */
function du(paths: ReadonlyArray<string>, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("du", ["-sk", ...paths], { stdio: ["ignore", "pipe", "ignore"], ...(signal ? { signal } : {}) });
    let said = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (said += text));
    child.once("error", reject);
    // It complains of what isn't there, or isn't ours to read, and measures the rest.
    child.once("close", () => resolve(said));
  });
}
