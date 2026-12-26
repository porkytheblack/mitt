import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { approvalFloor, isSecretPath } from "../src/project/permissions.js";
import { Places } from "../src/project/places.js";
import { makeRedactor } from "../src/project/redact.js";
import { OutsideWorkspaceError, Workspace } from "../src/project/workspace.js";
import { readOnlyTools } from "../agents/coder/tools/index.js";

/*
 * Where the agent reads: a project, the folders beside it that are the
 * session's own, and nowhere else; and which of what is there is the person's
 * to say, whatever it is called or reached through.
 */

const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-places-")));
const saved = process.env.XDG_CONFIG_HOME;
process.env.XDG_CONFIG_HOME = join(base, "config");
after(async () => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
  await rm(base, { recursive: true, force: true });
});
const write = async (path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await writeFile(join(base, path), text);
};
const link = async (target: string, path: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await symlink(join(base, target), join(base, path));
};

await write("project/src/app.ts", "const needle = 1;\n");
await write("project/src/.env.local", "API_KEY=needle\n");
await write("project/certs/server.pem", "needle\n");
await write("project/été notes.txt", "needle\n");
await write("project/.env", "API_KEY=needle\n");
await write("elsewhere/private.txt", "needle\n");
await write("scratch/dump.csv", "needle,1\n");
await write("scratch/out/deep.txt", "needle\n");
await write("uploads/lamp.json", '{ "needle": true }\n');
await write("config/mitt/config.json", "{}");
await write("config/mitt/skills/print/notes.md", "needle\n");
await link("project/.env", "project/src/settings.ts");
await link("elsewhere/private.txt", "project/out.txt");
await link("elsewhere", "scratch/elsewhere");
await link("project/src/app.ts", "scratch/app.ts");
await link("scratch", "scratch-link");

const root = join(base, "project");
const ws = await Workspace.open(root);
const places = new Places(ws, [join(base, "scratch"), join(base, "uploads")]);

describe("where the agent reads", () => {
  test("the project, by relative path, and the folders beside it, by absolute path", async () => {
    assert.equal(places.display(await places.resolve("src/app.ts")), "src/app.ts");
    assert.equal(places.display(await places.resolve(join(root, "src"))), "src");
    const dump = join(base, "scratch", "dump.csv");
    assert.equal(places.display(await places.resolve(dump)), dump);
    // Not there yet, and a place that isn't: that is for whoever reads to find out.
    assert.equal(await places.resolve(join(base, "uploads", "later.txt")), join(base, "uploads", "later.txt"));
  });

  test("a link inside them may lead from one to another, and nowhere else", async () => {
    await places.resolve(join(base, "scratch", "app.ts"));
    for (const path of ["out.txt", join(base, "scratch", "elsewhere", "private.txt"), "../elsewhere/private.txt", join(base, "scratch", "..", "elsewhere", "private.txt"), "/etc/hosts", join(base, "scratch-other")]) {
      await assert.rejects(places.resolve(path), OutsideWorkspaceError, path);
    }
  });

  test("a folder reached through a link counts by either name", async () => {
    const linked = new Places(ws, [join(base, "scratch-link")]);
    await linked.resolve(join(base, "scratch-link", "dump.csv"));
    await linked.resolve(join(base, "scratch", "dump.csv"));
  });

  test("a file is a secret by what it leads to, and beside Mitt's config only by its own name", () => {
    assert.ok(places.isSecret("src/settings.ts"));
    assert.ok(!places.isSecret("src/app.ts"));
    // What can't be read at all is refused without asking anyone.
    assert.ok(places.isSecret("../elsewhere/.env") && !places.asks("../elsewhere/.env"));
    const skill = join(base, "config", "mitt", "skills", "print");
    assert.ok(isSecretPath(join(skill, "notes.md")));
    assert.ok(!isSecretPath(join(skill, "notes.md"), [skill]));
    assert.ok(isSecretPath(join(skill, ".env"), [skill]));
    assert.ok(isSecretPath(join(base, "config", "mitt", "config.json"), [skill]));
    // Nobody can open the whole of the folder the keys are in.
    assert.ok(isSecretPath(join(base, "config", "mitt", "config.json"), [join(base, "config", "mitt")]));
  });
});

for (const git of [false, true]) {
  describe(`the tools that read, ${git ? "in a git repository" : "in a plain folder"}`, () => {
    const tools = readOnlyTools(places, makeRedactor([]));
    const tool = (name: string) => tools.find((candidate) => candidate.name === name)!;
    const asks = async (name: string, input: unknown) => {
      const gate = tool(name).requiresPermission;
      return typeof gate === "function" ? gate(input) : Boolean(gate);
    };
    const run = async (name: string, input: unknown) => {
      if (git) execFileSync("git", ["init", "-q"], { cwd: root });
      const result = await tool(name).do(input, undefined as never, undefined as never);
      return String(result.status === "success" ? result.data : result.message);
    };

    test("a link to a file that may hold credentials asks as that file does", async () => {
      for (const path of [".env", "src/settings.ts"]) {
        for (const name of ["read_file", "grep", "list"]) assert.equal(await asks(name, { path, pattern: "x" }), true, `${name} ${path}`);
      }
      assert.equal(await asks("read_file", { path: "src/app.ts" }), false);
      assert.equal(await asks("grep", { pattern: "x" }), false);
      assert.equal(await asks("list", {}), false);
      for (const name of ["read_file", "grep", "list"]) assert.ok(approvalFloor({}, name, { path: "src/settings.ts" }, root), "and it is the person's to answer, not a reviewer's");
    });

    test("a search says which files it left out for what they may hold", async () => {
      const found = await run("grep", { pattern: "needle" });
      assert.match(found, /src\/app\.ts:1:const needle = 1;/);
      assert.match(found, /été notes\.txt:1:needle/);
      assert.doesNotMatch(found, /API_KEY|server\.pem:\d/);
      assert.match(found, /\(Left out, since they may hold credentials: [^)]*certs\/server\.pem/);
      assert.match(await run("grep", { pattern: "BEGIN PRIVATE", path: "certs" }), /^No matches\.$/);
      // The person let it look in this one.
      assert.match(await run("grep", { pattern: "needle", path: "certs/server.pem" }), /server\.pem:1:needle/);
    });

    test("the folders beside the project are read whole, whatever git would ignore", async () => {
      assert.match(await run("read_file", { path: join(base, "scratch", "dump.csv") }), /dump\.csv\n1\| needle,1/);
      const listed = await run("list", { path: join(base, "scratch") });
      assert.ok(listed.includes(join(base, "scratch", "out", "deep.txt")), listed);
      const found = await run("grep", { pattern: "needle", path: join(base, "scratch") });
      assert.ok(found.includes(`${join(base, "scratch", "out", "deep.txt")}:1:needle`), found);
      assert.ok(!found.includes("private.txt"), "not what a link there leads to");
      assert.match(await run("grep", { pattern: "needle", path: join(base, "uploads") }), /lamp\.json:1:/);
      assert.match(await run("read_file", { path: join(base, "elsewhere", "private.txt") }), /is outside the project\. Mitt reads in/);
    });
  });
}
