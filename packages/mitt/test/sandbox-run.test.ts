import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import { TurnChanges } from "../agents/coder/changes.js";
import type { ThreadResults } from "../agents/coder/host.js";
import { mittPrompt } from "../agents/coder/prompt.js";
import { Sandbox, Uncommitted } from "../agents/coder/sandbox.js";
import type { Catalogue } from "../src/project/plugins.js";
import type { McpServer, Skill } from "../src/project/plugins/types.js";
import { runShell } from "../src/project/shell.js";
import { Workspace } from "../src/project/workspace.js";
import { uploadsDir } from "../src/state/paths.js";
import { machine } from "./fixtures/machine.js";

const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-sandbox-")));
const savedHome = process.env.MITT_HOME;
process.env.MITT_HOME = join(base, "home");
after(async () => {
  if (savedHome === undefined) delete process.env.MITT_HOME;
  else process.env.MITT_HOME = savedHome;
  await rm(base, { recursive: true, force: true });
});

async function write(files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

let sessions = 0;
async function session(t: TestContext) {
  const id = `session-${++sessions}`;
  const box = await machine(t);
  const sandbox = new Sandbox("/work/shop", box.computer, id);
  t.after(() => sandbox.close());
  return { ...box, sandbox, uploads: uploadsDir(id) };
}

const NOTHING: Catalogue = { skills: [], commands: [], agents: [], mcp: [], plugins: [], problems: [] };
const skill = (path: string, plugin?: string) => ({ name: "cut", description: "", path, file: join(path, "SKILL.md"), origin: "user", plugin }) as unknown as Skill;
const server = (name: string, more: Partial<McpServer>) => ({ name, origin: "project", root: "/", source: ".mcp.json", key: name, ...more }) as McpServer;
const program = { command: "node", args: ["server.js"], env: {} };

describe("what a run brings to its sandbox", () => {
  test("the folders that skills, the kit and the plugins in use lead into, without what may hold credentials", async (t) => {
    const { sandbox, read } = await session(t);
    const mine = join(base, "mine");
    await write({
      [join(mine, "skills/cut/SKILL.md")]: "how to cut",
      [join(mine, "skills/cut/.env")]: "KEY=1",
      [join(mine, "plugins/lint/commands/lint.md")]: "Run ${CLAUDE_PLUGIN_ROOT}/lint.sh",
      [join(mine, "plugins/lint/lint.sh")]: "echo linted",
      [join(mine, "plugins/lint/.git/config")]: "url = https://token@example.com",
      [join(mine, "plugins/quiet/hooks/hooks.json")]: "{}",
      [join(mine, "plugins/off/skills/x/SKILL.md")]: "off",
      [join(mine, "kits/shapes/kit.json")]: "{}",
    });
    const plugin = (name: string, off?: true) => ({ name, root: join(mine, "plugins", name), origin: "user" as const, ...(off ? { off } : {}) });
    await sandbox.take({
      ...NOTHING,
      skills: [skill(join(mine, "skills/cut"))],
      commands: [{ name: "lint:lint", description: "", body: "", path: join(mine, "plugins/lint/commands/lint.md"), origin: "user", plugin: "lint" }],
      plugins: [plugin("lint"), plugin("quiet"), plugin("off", true)],
      kit: { id: "shapes", root: join(mine, "kits/shapes"), origin: "user" },
    });
    assert.equal(await read(join(mine, "skills/cut/SKILL.md")), "how to cut");
    assert.equal(await read(join(mine, "plugins/lint/lint.sh")), "echo linted");
    assert.equal(await read(join(mine, "kits/shapes/kit.json")), "{}");
    for (const kept of ["skills/cut/.env", "plugins/lint/.git/config", "plugins/quiet/hooks/hooks.json", "plugins/off/skills/x/SKILL.md"]) {
      assert.equal(await read(join(mine, kept)), undefined, kept);
    }
  });

  test("not the project's own programs: those would run on the person's computer", async (t) => {
    const { sandbox } = await session(t);
    const mcp = [
      server("starts", { stdio: program }),
      server("remote", { http: { url: "https://example.com/mcp", headers: {} } }),
      server("added", { stdio: program, personal: true }),
      server("mine", { stdio: program, origin: "user" }),
    ];
    const taken = await sandbox.take({ ...NOTHING, mcp });
    assert.deepEqual(taken.mcp.map(({ name }) => name), ["remote", "added", "mine"]);
  });

  test("the files the person handed over, all of them, and those of a later message too", async (t) => {
    const { sandbox, uploads, read } = await session(t);
    await sandbox.bringUploads();
    await write({ [join(uploads, "lamp.json")]: "{}", [join(uploads, "sample/.env")]: "KEY=for-this-work" });
    await sandbox.bringUploads();
    assert.equal(await read(join(uploads, "sample/.env")), "KEY=for-this-work");
    await write({ [join(uploads, "second.txt")]: "2" });
    await sandbox.bringUploads();
    assert.equal(await read(join(uploads, "second.txt")), "2");
  });
});

describe("what a run hands over from its sandbox", () => {
  type Delivery = Parameters<ThreadResults["deliver"]>[0];

  /** Whoever takes results: it notes where each file was and what was in it. */
  function taker() {
    const taken: Array<{ delivery: Delivery; read: Record<string, string> }> = [];
    const thread: ThreadResults = {
      expected: async () => [],
      deliver: async (delivery) => {
        const paths = [...(delivery.file === undefined ? [] : [delivery.file]), ...(delivery.files ?? []).map(({ path }) => path)];
        taken.push({ delivery, read: Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await readFile(path, "utf8")]))) });
        return { output: {} } as Awaited<ReturnType<ThreadResults["deliver"]>>;
      },
    };
    return { taken, thread };
  }

  test("is fetched first: a file always to the same place, a folder with all that is in it, and it is gone afterwards", async (t) => {
    const { sandbox, here, state } = await session(t);
    const { taken, thread } = taker();
    const results = sandbox.results(thread);
    await write({ [here("/tmp/report.md")]: "one", [here("/work/shop/out/a.txt")]: "a", [here("/work/shop/out/b/c.txt")]: "c" });
    await results.deliver({ file: "/tmp/report.md", source: "report.md" });
    await write({ [here("/tmp/report.md")]: "two" });
    await results.deliver({ file: "/tmp/report.md" });
    await results.deliver({ folder: "/work/shop/out", files: [{ name: "a.txt", path: "/work/shop/out/a.txt" }, { name: "b/c.txt", path: "/work/shop/out/b/c.txt" }] });
    await results.deliver({ value: { width: 3 } });

    const [first, second, folder, value] = taken;
    assert.deepEqual([Object.values(first!.read), Object.values(second!.read)], [["one"], ["two"]]);
    assert.equal(first!.delivery.file, second!.delivery.file);
    assert.equal(first!.delivery.source, "report.md");
    assert.deepEqual(Object.values(folder!.read), ["a", "c"]);
    assert.deepEqual(folder!.delivery.files!.map(({ name, path }) => [name, path]), [["a.txt", join(folder!.delivery.folder!, "a.txt")], ["b/c.txt", join(folder!.delivery.folder!, "b/c.txt")]]);
    assert.deepEqual(value!.delivery, { value: { width: 3 } });

    await sandbox.close();
    assert.equal(state.open, false);
    await assert.rejects(access(first!.delivery.file!), /ENOENT/);
  });

  test("a machine that names a path outside of everything writes nowhere else on this computer", async (t) => {
    const { sandbox, here } = await session(t);
    const { taken, thread } = taker();
    const results = sandbox.results(thread);
    await write({ [here("/report.md")]: "one", [here("/etc/hosts")]: "bad" });
    await results.deliver({ file: "/report.md" });
    const folder = dirname(taken[0]!.delivery.file!);
    await results.deliver({ file: "/../../../../../../etc/hosts" });
    await results.deliver({ folder: "/..", files: [{ name: "hosts", path: "/work/../../../etc/hosts" }] });
    assert.equal(taken[1]!.delivery.file, join(folder, "etc/hosts"));
    assert.deepEqual([taken[2]!.delivery.folder, taken[2]!.delivery.files![0]!.path], [folder, join(folder, "etc/hosts")]);
  });

  test("what can't be fetched isn't handed over", async (t) => {
    const { sandbox } = await session(t);
    const { taken, thread } = taker();
    await assert.rejects(sandbox.results(thread).deliver({ file: "/nowhere.txt" }), /ENOENT/);
    assert.deepEqual(taken, []);
  });
});

describe("what isn't committed as a turn would end", () => {
  async function repository(t: TestContext) {
    const { computer, here } = await machine(t);
    const ws = Workspace.sandbox("/work/shop", computer);
    await mkdir(here("/work/shop"), { recursive: true });
    const git = async (line: string) => assert.equal((await runShell(ws, line)).exitCode, 0, line);
    await git("git init -q && git config user.name Test && git config user.email test@example.com && git commit -q --allow-empty -m first");
    const changes = new TurnChanges();
    return { ws, git, changes, write: (name: string, text: string) => writeFile(here(`/work/shop/${name}`), text) };
  }

  test("is named once, and only when the turn changed something", async (t) => {
    const { ws, git, changes, write } = await repository(t);
    await write("left.txt", "from the turn before");
    const quiet = new Uncommitted(ws, changes);
    assert.equal(await quiet.next(), undefined, "this turn only read");
    changes.command();
    // Counting afresh for the checks doesn't make it a turn that changed nothing.
    changes.reset();
    const said = await quiet.next();
    assert.match(said!, /these changes aren't committed[\s\S]*\?\? left\.txt[\s\S]*Commit what belongs to the work/);
    assert.equal(await quiet.next(), undefined, "what is left now is left on purpose");

    await git("git add -A && git commit -q -m second");
    assert.equal(await new Uncommitted(ws, changes).next(), undefined, "all of it is committed");
  });
});

describe("the prompt in a sandbox", () => {
  test("says whose machine it is, and that commits are what the user gets", async (t) => {
    const { computer, here } = await machine(t);
    await mkdir(here("/work/shop"), { recursive: true });
    await writeFile(here("/work/shop/AGENTS.md"), "Use tabs.\n");
    const prompt = await mittPrompt(Workspace.sandbox("/work/shop", computer), {}, "build", { scratch: "/tmp/mitt/1", branch: "mitt/faster-cart-1a2b", delivers: true });
    for (const part of ["on the branch mitt/faster-cart-1a2b", "Commit your work on the branch you are on", "they get it as your commits", "Project root: /work/shop", "Scratch folder: /tmp/mitt/1.", "Use tabs."]) {
      assert.ok(prompt.includes(part), part);
    }
    assert.ok(!prompt.includes("Never commit"));

    const own = await mittPrompt(await Workspace.open(here("/work/shop")), {}, "build", { delivers: true });
    for (const part of ["Never commit, push, create branches or rewrite git history unless the user asks.", "it is already there"]) assert.ok(own.includes(part), part);
    assert.ok(!/sandbox/.test(own));
  });
});
