import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shellQuote } from "../../src/text.js";

/** A GitHub that `gh.mjs` asks. */
interface Site {
  /** Who is signed in; nobody when it is empty. */
  readonly account: string;
  readonly token: string;
  readonly protocol: "https" | "ssh";
  readonly offline?: boolean;
  /** As its API describes them, last sent to first. */
  readonly repositories: ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** The branches of all of them, unless `folder` has the repositories themselves: `<folder>/acme/shop.git`. */
  readonly branches?: ReadonlyArray<string>;
  readonly folder?: string;
  readonly pulls: ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** What it answers instead, by request: `POST repos/acme/shop/pulls`. */
  readonly problems?: Readonly<Record<string, { readonly status: number; readonly body: unknown }>>;
}

interface Call {
  readonly args: ReadonlyArray<string>;
  readonly input?: string;
  /** It was told that nobody is there to be asked. */
  readonly alone: boolean;
}

/** A repository as GitHub's API describes it. */
export const described = (id: string, more: Readonly<Record<string, unknown>> = {}) => ({
  full_name: id,
  html_url: `https://github.com/${id}`,
  clone_url: `https://github.com/${id}.git`,
  ssh_url: `git@github.com:${id}.git`,
  default_branch: "main",
  description: null,
  private: false,
  archived: false,
  permissions: { admin: false, push: true, pull: true },
  pushed_at: "2026-12-01T10:00:00Z",
  size: 12,
  ...more,
});

/** GitHub's command line, and a GitHub of one's own behind it, both in a folder. */
export class PretendGitHub {
  private constructor(
    readonly program: string,
    private readonly file: string,
  ) {}

  static async open(folder: string, site: Partial<Site> = {}): Promise<PretendGitHub> {
    // A path with a space and a quote in it is still one word to git and the shell.
    const bin = join(folder, "someone's programs");
    await mkdir(bin, { recursive: true });
    const [program, file] = [join(bin, "gh"), join(folder, "github.json")];
    const script = fileURLToPath(new URL("./gh.mjs", import.meta.url));
    await writeFile(program, `#!/bin/sh\nexec ${[process.execPath, script, file].map(shellQuote).join(" ")} "$@"\n`);
    await chmod(program, 0o755);
    const github = new PretendGitHub(program, file);
    await writeFile(file, JSON.stringify({ account: "someone", token: "not-a-real-token", protocol: "https", repositories: [], pulls: [], ...site }));
    return github;
  }

  async change(change: Partial<Site>): Promise<void> {
    await writeFile(this.file, JSON.stringify({ ...JSON.parse(await readFile(this.file, "utf8")), ...change }));
  }

  /** What it was told since the last time this was asked. */
  async calls(): Promise<Call[]> {
    const log = `${this.file}.log`;
    const lines = await readFile(log, "utf8").catch(() => "");
    await writeFile(log, "");
    return lines.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call);
  }
}
