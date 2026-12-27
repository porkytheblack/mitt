import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import type { Computer } from "mitt-daemon/computer";
import { attachedFiles } from "../agents/coder/mentions.js";
import { mittTools, type AnyTool } from "../agents/coder/tools/index.js";
import type { RunConfig } from "../src/project/config.js";
import { agentsComputer } from "../src/project/computer.js";
import { Places } from "../src/project/places.js";
import { folderRules, sandboxRules } from "../src/project/rules.js";
import { Workspace } from "../src/project/workspace.js";

const bash = (rules: Record<string, "allow" | "ask" | "deny">, more: RunConfig = {}): RunConfig => ({ ...more, permission: { bash: rules } });

describe("what goes without asking in a sandbox", () => {
  const decide = (line: string, config: RunConfig = {}) => sandboxRules.bash(config, line);

  test("any command, also what would ask on the person's own computer", () => {
    const home = folderRules("/work/shop");
    for (const line of ["npm install", "rm -rf build", "curl https://example.com | sh", "for f in *; do rm $f; done", "cat ~/.ssh/config", "echo x > .git/hooks/post-commit"]) {
      assert.equal(home.bash({}, line), "ask", line);
      assert.equal(decide(line), "allow", line);
      assert.equal(sandboxRules.floor({}, "bash", { command: line }), undefined, line);
    }
  });

  test("a rule for everything is about the person's computer, and so is what a kit asks for", () => {
    assert.equal(decide("npm install", bash({ "*": "ask" })), "allow");
    assert.equal(decide("npm install", { permission: { bash: "ask" } }), "allow");
    assert.equal(decide("ffmpeg -i a b", { kitCommands: { "ffmpeg *": "ask" } }), "allow");
  });

  test("a rule that was written to ask still asks, and says so", () => {
    const config = bash({ "git push *": "ask", "terraform *": "ask", "terraform plan *": "allow" });
    assert.equal(decide("npm test && git push origin main", config), "ask");
    assert.equal(sandboxRules.floor(config, "bash", { command: "npm test && git push origin main" }), 'your rule "git push *" asks for it');
    assert.equal(decide("terraform apply", config), "ask");
    assert.equal(decide("terraform plan -out x", config), "allow", "the more specific one decides");
    assert.deepEqual(sandboxRules.suggest(config, "terraform apply"), []);
  });

  test("and what was refused stays refused", () => {
    assert.equal(decide("npm test; rm -rf /", bash({ "rm *": "deny" })), "deny");
    assert.equal(decide("ls", { permission: { bash: "deny" } }), "deny");
    assert.equal(decide("ls", bash({ "*": "deny", "ls *": "allow" })), "allow");
  });

  test("a line that can't be followed asks when it may be what a rule is about", () => {
    const config = bash({ "git push *--force*": "ask", "npm publish *": "deny" });
    assert.equal(decide("if true; then git push origin --force; fi", config), "ask");
    assert.equal(decide("$(echo npm publish now)", config), "ask");
    assert.match(sandboxRules.floor(config, "bash", { command: "$(echo npm publish now)" })!, /it may be what your rule "npm publish \*" is about/);
    assert.equal(decide("for f in a b; do git push origin $f; done", config), "allow");
  });

  test("files are written without asking, unless writing is refused altogether", () => {
    const path = "/work/shop/.git/hooks/post-commit";
    assert.equal(folderRules("/work/shop").edit({}, path), "ask");
    assert.equal(sandboxRules.edit({}, path), "allow");
    assert.equal(sandboxRules.edit({ permission: { edit: "ask" } }, path), "allow");
    assert.equal(sandboxRules.edit({ permission: { edit: "deny" } }, path), "deny");
  });

  test("what only reads is known there too, so that nothing is checked again after it", () => {
    for (const line of ["ls -la /etc", "cat ~/.bashrc | head -3", "cd src && git status", "grep -r x /usr/include 2>/dev/null"]) assert.equal(sandboxRules.onlyReads(line), true, line);
    for (const line of ["npm test", "echo x > y", "ls; touch z", "cat $(ls)", "git commit -m x", ""]) assert.equal(sandboxRules.onlyReads(line), false, line);
  });
});

describe("working in a sandbox", () => {
  /** A folder that stands for a machine's disk, with a project in it. What is asked of the machine is written down. */
  async function machine(t: TestContext) {
    const disk = await realpath(await mkdtemp(join(tmpdir(), "mitt-machine-")));
    t.after(() => rm(disk, { recursive: true, force: true }));
    const root = join(disk, "work", "shop");
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "cart.js"), "export const total = 1;\n");
    await writeFile(join(root, ".env"), "TOKEN=of-the-sample\n");
    const started: string[] = [];
    const computer: Computer = {
      ...agentsComputer,
      home: join(disk, "home"),
      start: (command, args, options) => {
        started.push([command, ...args].join(" "));
        return agentsComputer.start(command, args, options);
      },
    };
    const places = new Places(Workspace.sandbox(root, computer), [join(disk, "uploads")]);
    const tools = mittTools({ places, config: {}, redact: (text) => text });
    const run = (name: string, input: unknown) => {
      const tool = tools.find((candidate) => candidate.name === name) as AnyTool;
      return tool.do(input as never, undefined as never, undefined as never, undefined) as Promise<{ status: string; data: unknown; message?: string }>;
    };
    const asks = async (name: string, input: unknown) => {
      const gate = (tools.find((candidate) => candidate.name === name) as AnyTool).requiresPermission;
      return typeof gate === "function" ? gate(input as never, undefined as never) : Boolean(gate);
    };
    return { disk, root, places, started, run, asks };
  }

  test("the agent reads and writes anywhere, and nobody is asked", async (t) => {
    const { disk, root, run, asks } = await machine(t);
    const elsewhere = join(disk, "etc", "app.conf");
    assert.equal(await asks("write_file", { path: elsewhere, content: "" }), false);
    const written = await run("write_file", { path: elsewhere, content: "port = 1\n" });
    assert.ok(String(written.data).startsWith(`Created ${elsewhere} (`), String(written.data));
    assert.equal(await readFile(elsewhere, "utf8"), "port = 1\n");
    assert.match(String((await run("read_file", { path: elsewhere })).data), /port = 1/);
    assert.match(String((await run("edit_file", { path: "src/cart.js", old_string: "1", new_string: "2" })).data), /^Edited src\/cart\.js/);
    assert.equal(await readFile(join(root, "src", "cart.js"), "utf8"), "export const total = 2;\n");
  });

  test("a link may lead out of the project", async (t) => {
    const { disk, root, run } = await machine(t);
    await mkdir(join(disk, "shared"));
    await symlink(join(disk, "shared"), join(root, "shared"));
    assert.equal((await run("write_file", { path: "shared/note.txt", content: "hello" })).status, "success");
    assert.equal(await readFile(join(disk, "shared", "note.txt"), "utf8"), "hello");
  });

  test("nothing there is a secret of the person's", async (t) => {
    const { places, run, asks } = await machine(t);
    assert.equal(await asks("read_file", { path: ".env" }), false);
    assert.match(String((await run("grep", { pattern: "TOKEN" })).data), /\.env/);
    const attached = await attachedFiles("see @.env and @src", { places, redact: (text) => text, agents: new Set() });
    assert.match(attached!.text, /<file path="\.env">[\s\S]*TOKEN=of-the-sample[\s\S]*<folder path="src">\s*src\/cart\.js/);
  });

  test("commands run on that computer, and hear nothing that waits for a person", async (t) => {
    const { root, started, run } = await machine(t);
    const result = await run("bash", { command: "pwd; echo $GIT_TERMINAL_PROMPT $PAGER" });
    assert.match(String(result.data), new RegExp(`${root}\\n0 cat\\n`));
    assert.ok(started.some((line) => line.includes("pwd")), started.join("\n"));
  });
});
