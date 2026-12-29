import assert from "node:assert/strict";
import { lstat, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { mittApp } from "../src/daemon/app.js";
import type { Placed, Setup } from "../src/setup/types.js";
import { missing, refusal, scene, type Scene } from "./fixtures/mitt-api.js";

const skill = (name: string, more = "") => `---\nname: ${name}\ndescription: About ${name}\n${more}---\nHow to ${name}.\n`;
const command = (text: string) => `---\ndescription: ${text}\n---\n${text}.\n`;
const hooks = (line: string) => JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: line }] }] } });
const KEY = "sk-live-0123456789abcdef";
const servers = (name: string) => JSON.stringify({ mcpServers: { [name]: { command: "node", args: ["server.mjs"] } } });

/** The person's own things, a plugin of theirs, and a project with some of its own. */
const things: Scene = {
  config: { mcpServers: { notes: { command: "notes" } } },
  mine: {
    "skills/review/SKILL.md": skill("review"),
    "skills/quiet/SKILL.md": skill("quiet", "disable-model-invocation: true\n"),
    "commands/ship.md": command("Ship it"),
    "agents/critic.md": "---\nname: critic\ndescription: Reviews a diff\ntools: Read, Grep\n---\nYou review diffs.\n",
    "plugins/kit/.claude-plugin/plugin.json": JSON.stringify({ name: "kit", version: "1.2.0", description: "Bits and pieces", author: { name: "Ada" } }),
    "plugins/kit/commands/greet.md": command("Greet"),
    "plugins/kit/skills/tone/SKILL.md": skill("tone"),
    "plugins/kit/agents/writer.md": "---\nname: writer\ndescription: Writes\n---\nYou write.\n",
    "plugins/kit/hooks/hooks.json": hooks("true"),
    "plugins/kit/.mcp.json": servers("kitdb"),
  },
  project: {
    ".mitt/skills/review/SKILL.md": skill("review"),
    ".claude/commands/ship.md": command("Ship this one"),
    ".mitt/hooks.json": hooks("node check.mjs"),
    ".mcp.json": servers("docs"),
  },
};

const byId = <T extends Placed>(items: ReadonlyArray<T>, id: string): T => {
  const found = items.find((item) => item.id === id);
  assert.ok(found, `no ${id} among ${items.map((item) => item.id).join(", ")}`);
  return found;
};
const all = (setup: Setup): Placed[] => [...setup.skills, ...setup.commands, ...setup.agents, ...setup.plugins, ...setup.servers];
/** What isn't brought along by the kit in use, here Mitt's own for coding. */
const notOfTheKit = <T extends Placed>(items: ReadonlyArray<T>): T[] => items.filter((item) => item.kit === undefined);
const exists = (path: string) => lstat(path).then(() => true, () => false);

describe("setup.get", () => {
  test("without a project it is the person's own, and nothing of any project", async (t) => {
    const { api, dir } = await scene(t, things);
    for (const params of [undefined, {}, { projectId: null }]) {
      const setup = await api.call<Setup>("setup.get", params);
      assert.deepEqual([setup.projectId, setup.root], [undefined, undefined]);
      assert.ok(all(setup).every((item) => item.origin === "user" && item.on && !item.shadowed));
      assert.deepEqual(notOfTheKit(setup.skills).map((item) => item.name).sort(), ["kit:tone", "quiet", "review"]);
      assert.deepEqual(setup.servers.map((item) => item.name).sort(), ["kitdb", "notes"]);
      assert.deepEqual(setup.hooks.map((hook) => hook.origin), ["user"]);
      assert.ok(!JSON.stringify(setup).includes(join(dir, "shop")));
    }
  });

  test("a server that several plugins bring is one, and says who brings it", async (t) => {
    const at = (url: string) => ({ type: "http", url });
    const plugin = (name: string, mcpServers: object) => ({
      [`plugins/${name}/.claude-plugin/plugin.json`]: JSON.stringify({ name }),
      [`plugins/${name}/.mcp.json`]: JSON.stringify({ mcpServers }),
    });
    const chat = at("https://chat.test/mcp");
    const { api } = await scene(t, {
      mine: {
        ...plugin("design", { chat, notes: at("https://notes.test/mcp"), mail: at("") }),
        ...plugin("engineering", { chat, notes: at("https://other.test/mcp"), mail: at("https://mail.test/mcp") }),
        ...plugin("writing", { chat, mail: at("") }),
      },
    });
    const servers = (setup: Setup) => setup.servers.map(({ name, plugin, alsoFrom, on, shadowed }) => [name, plugin, alsoFrom, on, shadowed]);
    const setup = await api.call<Setup>("setup.get");
    assert.deepEqual(servers(setup), [
      ["chat", "design", ["engineering", "writing"], true, undefined],
      ["notes", "design", undefined, true, undefined],
      ["notes", "engineering", undefined, true, true],
      // The one with an address is used, whoever comes first.
      ["mail", "engineering", undefined, true, undefined],
      ["mail", "design", ["writing"], true, true],
    ]);
    assert.deepEqual(setup.problems, []);
    assert.deepEqual(setup.plugins.map(({ name, has }) => [name, has.servers]), [["design", 3], ["engineering", 3], ["writing", 2]]);
    const without = await api.call<Setup>("setup.toggle", { id: "plugin/user/design", on: false });
    assert.deepEqual(servers(without).filter(([name]) => name !== "mail"), [
      ["notes", "design", undefined, false, undefined],
      ["chat", "engineering", ["writing"], true, undefined],
      ["notes", "engineering", undefined, true, undefined],
    ]);
    const off = await api.call<Setup>("setup.toggle", { id: "server/user/chat", on: false });
    assert.deepEqual(servers(off).filter(([name]) => name === "chat"), [["chat", "design", ["engineering", "writing"], false, undefined]]);
  });

  test("with one it is both, each under an id of its own, and says which of a name is used", async (t) => {
    const { api, root, mine } = await scene(t, things);
    const setup = await api.call<Setup>("setup.get", { projectId: "shop" });
    assert.deepEqual([setup.projectId, setup.root], ["shop", root]);
    assert.equal(new Set(all(setup).map((item) => item.id)).size, all(setup).length);
    const [theirs, own] = [byId(setup.skills, "skill/project/review"), byId(setup.skills, "skill/user/review")];
    assert.deepEqual([theirs.shadowed, own.shadowed], [undefined, true]);
    assert.deepEqual([theirs.path, theirs.editable], [join(root, ".mitt", "skills", "review", "SKILL.md"), true]);
    assert.equal(own.description, "About review");
    // What Mitt writes itself it may change; what is Claude Code's, or a plugin's, it only reads.
    assert.equal(byId(setup.commands, "command/project/ship").editable, false);
    assert.equal(byId(setup.commands, "command/user/ship").editable, true);
    const greet = byId(setup.commands, "command/user/kit:greet");
    assert.deepEqual([greet.plugin, greet.editable, greet.path], ["kit", false, join(mine, "plugins", "kit", "commands", "greet.md")]);
    assert.deepEqual(byId(setup.agents, "agent/user/critic").tools, ["Read", "Grep"]);
    assert.equal(byId(setup.agents, "agent/user/explorer").builtIn, true);
    assert.deepEqual([byId(setup.skills, "skill/user/quiet").byAgent, byId(setup.skills, "skill/user/quiet").byPerson], [false, true]);
  });

  test("a plugin says what it brings, and who made it", async (t) => {
    const { api, mine } = await scene(t, things);
    const kit = byId((await api.call<Setup>("setup.get")).plugins, "plugin/user/kit");
    assert.deepEqual(kit.has, { skills: 1, commands: 1, agents: 1, hooks: 1, servers: 1 });
    assert.deepEqual([kit.version, kit.author, kit.description, kit.path, kit.removable], ["1.2.0", "Ada", "Bits and pieces", join(mine, "plugins", "kit"), true]);
  });

  test("the project's hooks and servers wait until the person allows them", async (t) => {
    const { api } = await scene(t, things);
    const look = async () => {
      const setup = await api.call<Setup>("setup.get", { projectId: "shop" });
      return { hook: setup.hooks.find((hook) => hook.origin === "project")!, server: byId(setup.servers, "server/project/docs"), mine: byId(setup.servers, "server/user/notes") };
    };
    const before = await look();
    assert.deepEqual([before.hook.allowed, before.hook.command, before.hook.event], [false, "node check.mjs", "Stop"]);
    assert.deepEqual([before.server.allowed, before.server.state], [false, "waiting"]);
    assert.deepEqual([before.mine.allowed, before.mine.state, before.mine.trustKey], [true, "idle", undefined]);
    // The keys are the ones the daemon's trust route takes.
    const items = await mittApp.trustItems!(await api.instance("shop"));
    assert.ok(items.some((item) => item.key === before.server.trustKey));
    api.project("shop").trusted = items.map((item) => item.key);
    const after = await look();
    assert.deepEqual([after.hook.allowed, after.server.allowed, after.server.state, after.server.trustKey], [true, true, "idle", undefined]);
  });

  test("a key in a hook's command isn't in the answer; the person sees it whole where they allow it", async (t) => {
    const line = `curl -H "Authorization: Bearer ${KEY}" https://hooks.test/T01/${KEY}`;
    const { api } = await scene(t, { secrets: [KEY], mine: { "hooks.json": hooks(line) }, project: { ".mitt/hooks.json": hooks(line) } });
    const setup = await api.call<Setup>("setup.get", { projectId: "shop" });
    assert.deepEqual(setup.hooks.map(({ origin, command: shown }) => [origin, shown]), ["user", "project"].map((origin) => [origin, 'curl -H "Authorization: [redacted]" https://hooks.test/T01/[redacted]']));
    const [item] = await mittApp.trustItems!(await api.instance("shop"));
    assert.ok(item!.detail.includes(line), item!.detail);
  });

  test("a file that can't be used is a problem, not an error, and none of its text is quoted", async (t) => {
    // Broken just where a key is: the engine's own message would quote it.
    const broken = `{"mcpServers": {"docs": {"env": {"TOKEN": ${KEY}`;
    const { api } = await scene(t, { secrets: ["sk-live"], mine: { "commands/two words.md": "x", "hooks.json": broken }, project: { "mitt.json": "{ not json", ".mcp.json": broken } });
    const setup = await api.call<Setup>("setup.get", { projectId: "shop" });
    for (const file of ["two words.md", "hooks.json", "mitt.json", ".mcp.json"]) assert.ok(setup.problems.some((problem) => problem.includes(file)), `${file} among ${setup.problems.join("\n")}`);
  });

  test("what doesn't fit is refused, and what isn't there is missing", async (t) => {
    const { api } = await scene(t, things);
    await assert.rejects(api.call("setup.get", { projectId: "nowhere" }), missing);
    await assert.rejects(api.call("setup.get", { project: "shop" }), refusal(/project/));
    await assert.rejects(api.call("setup.read", { id: "skill/user/none" }), missing);
    await assert.rejects(api.call("setup.read", { id: "skill/project/review" }), missing, "a project's skill, asked for without the project");
    await assert.rejects(api.call("setup.read", { id: "server/user/notes" }), refusal(/isn't a skill, a command or an agent/));
    await assert.rejects(api.call("setup.read", { id: "toString/user/x" }), missing);
  });
});

describe("setup.toggle", () => {
  test("off in one project is off only there", async (t) => {
    const { api } = await scene(t, things);
    const setup = await api.call<Setup>("setup.toggle", { projectId: "shop", id: "command/user/kit:greet", on: false });
    assert.deepEqual([byId(setup.commands, "command/user/kit:greet").on, byId(setup.commands, "command/user/kit:greet").offIn], [false, "project"]);
    assert.deepEqual(api.project("shop").settings, { off: { commands: ["kit:greet"] } });
    for (const params of [{}, { projectId: "other" }]) assert.equal(byId((await api.call<Setup>("setup.get", params)).commands, "command/user/kit:greet").on, true);
    const again = await api.call<Setup>("setup.toggle", { projectId: "shop", id: "command/user/kit:greet", on: true });
    assert.equal(byId(again.commands, "command/user/kit:greet").on, true);
    assert.deepEqual(api.project("shop").settings, {}, "nothing is left behind");
  });

  test("off everywhere is off in every project, and can't be switched on in one", async (t) => {
    const { api, config } = await scene(t, things);
    await api.call("setup.toggle", { id: "agent/user/explorer", on: false });
    assert.deepEqual((await config()).off, { agents: ["explorer"] });
    assert.ok(api.refreshed.includes("*"), "every project's summary is made again");
    const there = byId((await api.call<Setup>("setup.get", { projectId: "shop" })).agents, "agent/user/explorer");
    assert.deepEqual([there.on, there.offIn], [false, "user"]);
    await assert.rejects(api.call("setup.toggle", { projectId: "shop", id: "agent/user/explorer", on: true }), refusal(/switched off for every project/));
    await api.call("setup.toggle", { id: "agent/user/explorer", on: true });
    assert.equal((await config()).off, undefined);
  });

  test("a plugin that is off takes everything it came with", async (t) => {
    const { api } = await scene(t, things);
    const setup = await api.call<Setup>("setup.toggle", { projectId: "shop", id: "plugin/user/kit", on: false });
    const parts = all(setup).filter((item) => item.plugin === "kit");
    assert.equal(parts.length, 4);
    assert.ok(parts.every((item) => !item.on && item.offIn === "project"), JSON.stringify(parts));
    assert.ok(!setup.hooks.some((hook) => hook.plugin === "kit"));
    assert.deepEqual(byId(setup.plugins, "plugin/user/kit").has, { skills: 1, commands: 1, agents: 1, hooks: 1, servers: 1 }, "still says what it would bring");
    await assert.rejects(api.call("setup.toggle", { projectId: "shop", id: "skill/user/kit:tone", on: true }), refusal(/comes with the plugin kit/));
  });

  test("what is off isn't offered under / nor asked about", async (t) => {
    const { api } = await scene(t, things);
    const summary = async () => (await mittApp.describe!(await api.instance("shop"))).catalogue as { commands: Array<{ name: string }>; mcp: Array<{ name: string }> };
    const kinds = async () => (await mittApp.trustItems!(await api.instance("shop"))).map((item) => item.kind);
    assert.ok((await summary()).commands.some(({ name }) => name === "greet"));
    assert.deepEqual((await kinds()).sort(), ["hooks", "mcp"]);
    await api.call("setup.toggle", { projectId: "shop", id: "plugin/user/kit", on: false });
    await api.call("setup.toggle", { projectId: "shop", id: "server/project/docs", on: false });
    const { commands, mcp } = await summary();
    assert.ok(!commands.some(({ name }) => /greet|tone/.test(name)), JSON.stringify(commands));
    assert.deepEqual(mcp.map(({ name }) => name), ["notes"]);
    assert.deepEqual(await kinds(), ["hooks"]);
  });
});

describe("setup.save", () => {
  test("a new one goes in the person's folder, or with a project in its .mitt", async (t) => {
    const { api, mine, root } = await scene(t);
    const everywhere = await api.call<Setup>("setup.save", { kind: "skill", name: "tidy", text: skill("tidy") });
    assert.deepEqual([byId(everywhere.skills, "skill/user/tidy").path, byId(everywhere.skills, "skill/user/tidy").on], [join(mine, "skills", "tidy", "SKILL.md"), true]);
    const here = await api.call<Setup>("setup.save", { projectId: "shop", kind: "command", name: "deploy", text: command("Deploy") });
    assert.equal(byId(here.commands, "command/project/deploy").path, join(root, ".mitt", "commands", "deploy.md"));
    await api.call("setup.save", { projectId: "shop", kind: "agent", name: "tester", text: "Runs the tests.\n" });
    const { path, text } = await api.call<{ path: string; text: string }>("setup.read", { projectId: "shop", id: "agent/project/tester" });
    assert.deepEqual([path, text], [join(root, ".mitt", "agents", "tester.md"), "Runs the tests.\n"]);
    assert.deepEqual(api.refreshed, ["*", "shop", "shop"]);
  });

  test("it never writes over another, unless that is the one it replaces", async (t) => {
    const { api, mine } = await scene(t, things);
    const save = (more: object) => api.call<Setup>("setup.save", { kind: "command", name: "ship", text: command("New"), ...more });
    await assert.rejects(save({}), refusal(/already a command called ship/));
    const setup = await save({ replace: "command/user/ship" });
    assert.equal(byId(setup.commands, "command/user/ship").description, "New");
    assert.equal(await readFile(join(mine, "commands", "ship.md"), "utf8"), command("New"));
    // In a project, the person's own of the same name is no reason not to have another.
    await save({ projectId: "shop" });
    // From a project's page, the person's own is still the person's.
    await save({ projectId: "shop", replace: "command/user/ship", text: command("Newer") });
    assert.equal(await readFile(join(mine, "commands", "ship.md"), "utf8"), command("Newer"));
  });

  test("a new name moves the file, keeps what is beside it, and stays off if it was", async (t) => {
    const { api, mine, config } = await scene(t, { mine: { "skills/old/SKILL.md": skill("old"), "skills/old/more.md": "More.\n" } });
    await api.call("setup.toggle", { id: "skill/user/old", on: false });
    const setup = await api.call<Setup>("setup.save", { kind: "skill", name: "fresh", text: skill("fresh"), replace: "skill/user/old" });
    assert.deepEqual(notOfTheKit(setup.skills).map((item) => [item.name, item.on]), [["fresh", false]]);
    assert.deepEqual((await config()).off, { skills: ["fresh"] });
    assert.deepEqual((await readdir(join(mine, "skills", "fresh"))).sort(), ["SKILL.md", "more.md"]);
    assert.equal(await exists(join(mine, "skills", "old")), false);
  });

  test("a name in the text and the name given must agree", async (t) => {
    const { api } = await scene(t, { mine: { "agents/critic.md": "---\nname: critic\ndescription: d\n---\nx\n" } });
    await assert.rejects(api.call("setup.save", { kind: "skill", name: "one", text: skill("two") }), refusal(/says it is called "two", not "one"/));
    // Only the text was changed: the name in it is the new one.
    const text = "---\nname: judge\ndescription: d\n---\nx\n";
    const setup = await api.call<Setup>("setup.save", { kind: "agent", name: "critic", text, replace: "agent/user/critic" });
    assert.ok(byId(setup.agents, "agent/user/judge").path.endsWith("judge.md"));
  });

  test("no name leads out of the folder", async (t) => {
    const { api, dir, mine, root } = await scene(t);
    const before = await readdir(dir);
    for (const name of ["../escaped", "..", ".", "", "a/b", "/etc/x", ".hidden", "a\\b", "x\u0000y", "two words", "-flag", "9lives", `a${"b".repeat(80)}`]) {
      for (const projectId of [undefined, "shop"]) {
        for (const kind of ["skill", "command", "agent"]) {
          await assert.rejects(api.call("setup.save", { projectId, kind, name, text: "Text.\n" }), refusal(/can't be the name of/), `${kind} ${JSON.stringify(name)}`);
        }
      }
      await assert.rejects(api.call("setup.save", { kind: "agent", name: "fine", text: `---\nname: "../${name}"\n---\nx\n` }), refusal(/says it is called/), "nor one the text gives it");
    }
    assert.deepEqual([await readdir(root), await readdir(mine), await readdir(dir)], [[], [], before]);
  });

  test("a link in the project leads nowhere: nothing is written, changed or moved through it", async (t) => {
    const { api, dir, root } = await scene(t);
    const outside = join(dir, "outside");
    await mkdir(join(outside, "kept"), { recursive: true });
    await writeFile(join(outside, "note.md"), "Not yours.\n");
    await writeFile(join(outside, "kept", "SKILL.md"), skill("kept"));
    await mkdir(join(root, ".mitt", "commands"), { recursive: true });
    await symlink(outside, join(root, ".mitt", "skills"));
    await symlink(join(outside, "note.md"), join(root, ".mitt", "commands", "note.md"));
    await symlink(outside, join(root, ".mitt", "agents"));

    await assert.rejects(api.call("setup.save", { projectId: "shop", kind: "skill", name: "new", text: skill("new") }), refusal(/link to somewhere else/));
    await assert.rejects(api.call("setup.save", { projectId: "shop", kind: "agent", name: "new", text: "x\n" }), refusal(/link to somewhere else/));
    // What the links lead to isn't read either, so there is nothing to replace or remove.
    const setup = await api.call<Setup>("setup.get", { projectId: "shop" });
    assert.deepEqual([notOfTheKit(setup.skills), setup.commands, setup.agents.map((agent) => agent.name)], [[], [], ["explorer"]]);
    assert.ok(setup.problems.some((problem) => /note\.md: a link to a file outside the project/.test(problem)), setup.problems.join("\n"));
    assert.ok(!JSON.stringify(setup).includes("Not yours"));
    for (const id of ["command/project/note", "skill/project/kept"]) {
      await assert.rejects(api.call("setup.read", { projectId: "shop", id }), missing);
      await assert.rejects(api.call("setup.remove", { projectId: "shop", id }), missing);
    }
    // A name the link already takes is not written over, or through.
    await assert.rejects(api.call("setup.save", { projectId: "shop", kind: "command", name: "note", text: "Mine now.\n" }), refusal(/already there/));
    assert.equal(await readFile(join(outside, "note.md"), "utf8"), "Not yours.\n");
    assert.deepEqual((await readdir(outside)).sort(), ["kept", "note.md"]);
  });

  test("the whole .mitt can't be a link either, nor a link inside the project be written through", async (t) => {
    const { api, dir, root } = await scene(t, { project: { "docs/plan.md": "The plan.\n" } });
    await mkdir(join(dir, "elsewhere"));
    await symlink(join(dir, "elsewhere"), join(root, ".mitt"));
    await assert.rejects(api.call("setup.save", { projectId: "shop", kind: "command", name: "x", text: "x\n" }), refusal(/link to somewhere else/));
    assert.deepEqual(await readdir(join(dir, "elsewhere")), []);

    const other = join(dir, "other");
    await mkdir(join(other, ".mitt", "commands"), { recursive: true });
    await writeFile(join(other, "plan.md"), "The plan.\n");
    await symlink(join(other, "plan.md"), join(other, ".mitt", "commands", "plan.md"));
    const setup = await api.call<Setup>("setup.get", { projectId: "other" });
    assert.equal(byId(setup.commands, "command/project/plan").editable, false, "a file of the project's own may be read, not rewritten as a command");
    await assert.rejects(api.call("setup.save", { projectId: "other", kind: "command", name: "plan", text: "x\n", replace: "command/project/plan" }), refusal(/isn't in a folder Mitt writes to/));
    await assert.rejects(api.call("setup.remove", { projectId: "other", id: "command/project/plan" }), refusal(/isn't in a folder Mitt writes to/));
    assert.equal(await readFile(join(other, "plan.md"), "utf8"), "The plan.\n");
  });

  test("text has a limit, and must be there", async (t) => {
    const { api } = await scene(t);
    const save = (text: string) => api.call("setup.save", { kind: "command", name: "big", text });
    await assert.rejects(save("é".repeat(33 * 1024)), refusal(/at most 64 KB/));
    await assert.rejects(save("  \n"), refusal(/no text/));
    await save("x".repeat(64 * 1024));
  });

  test("a plugin's parts, and Mitt's own agent, stay as they are", async (t) => {
    const { api } = await scene(t, things);
    const change = (kind: string, name: string, id: string) => api.call("setup.save", { kind, name, text: "x\n", replace: id });
    await assert.rejects(change("command", "greet", "command/user/kit:greet"), refusal(/comes with the plugin kit/));
    await assert.rejects(change("agent", "explorer", "agent/user/explorer"), refusal(/Mitt's own/));
    await assert.rejects(api.call("setup.save", { kind: "agent", name: "explorer", text: "x\n" }), refusal(/Mitt's own/));
    await assert.rejects(change("skill", "ship", "command/user/ship"), refusal(/isn't a skill/));
    const { text } = await api.call<{ text: string }>("setup.read", { id: "agent/user/explorer" });
    assert.match(text, /^---\nname: explorer\n/, "it can still be read, to start another from");
  });
});

describe("setup.remove", () => {
  test("moves it to removed/ in the person's folder, whole", async (t) => {
    const { api, mine, root } = await scene(t, things);
    const { setup, movedTo } = await api.call<{ setup: Setup; movedTo: string }>("setup.remove", { projectId: "shop", id: "skill/project/review" });
    assert.match(movedTo.slice(join(mine, "removed").length), /^\/[\dT-]+-review$/);
    assert.equal(await readFile(join(movedTo, "SKILL.md"), "utf8"), skill("review"));
    assert.equal(await exists(join(root, ".mitt", "skills", "review")), false);
    assert.equal(byId(setup.skills, "skill/user/review").shadowed, undefined, "the person's own is used again");
    // Twice in a second is no reason to lose the first.
    await api.call("setup.save", { kind: "command", name: "one", text: "1\n" });
    const first = await api.call<{ movedTo: string }>("setup.remove", { id: "command/user/one" });
    await api.call("setup.save", { kind: "command", name: "one", text: "2\n" });
    const second = await api.call<{ movedTo: string }>("setup.remove", { id: "command/user/one" });
    assert.deepEqual([await readFile(first.movedTo, "utf8"), await readFile(second.movedTo, "utf8")], ["1\n", "2\n"]);
  });

  test("not what Mitt didn't put there", async (t) => {
    const { api } = await scene(t, things);
    await assert.rejects(api.call("setup.remove", { id: "command/user/kit:greet" }), refusal(/comes with the plugin kit/));
    await assert.rejects(api.call("setup.remove", { id: "agent/user/explorer" }), refusal(/Mitt's own/));
    await assert.rejects(api.call("setup.remove", { projectId: "shop", id: "command/project/ship" }), refusal(/isn't in a folder Mitt writes to/));
    await assert.rejects(api.call("setup.remove", { id: "plugin/user/kit" }), refusal(/isn't a skill, a command or an agent/));
  });
});

describe("plugins.add and plugins.remove", () => {
  test("a folder is listed where it is, and unlisted again", async (t) => {
    const { api, dir, config } = await scene(t, { config: { model: "mimo/mimo-v2.5" } });
    const root = join(dir, "tools", "lint");
    await mkdir(join(root, "commands"), { recursive: true });
    await writeFile(join(root, "commands", "lint.md"), command("Lint"));
    const setup = await api.call<Setup>("plugins.add", { path: root });
    assert.deepEqual([byId(setup.plugins, "plugin/user/lint").path, byId(setup.commands, "command/user/lint:lint").on], [root, true]);
    assert.deepEqual((await config()).plugins, [root]);
    await assert.rejects(api.call("plugins.add", { path: `${root}/` }), refusal(/already one of your plugins/));
    const removed = await api.call<{ setup: Setup; movedTo?: string }>("plugins.remove", { id: "plugin/user/lint" });
    assert.equal(removed.movedTo, undefined);
    assert.deepEqual(removed.setup.plugins, []);
    assert.deepEqual([(await config()).plugins, (await config()).model], [undefined, "mimo/mimo-v2.5"]);
    assert.ok((await stat(join(root, "commands", "lint.md"))).isFile(), "the folder is the person's, and stays");
  });

  test("one in the plugins folder is moved to removed/, and starts on when it comes back", async (t) => {
    const { api, mine, config } = await scene(t, things);
    await api.call("setup.toggle", { id: "plugin/user/kit", on: false });
    const { setup, movedTo } = await api.call<{ setup: Setup; movedTo: string }>("plugins.remove", { id: "plugin/user/kit" });
    assert.ok(movedTo.startsWith(join(mine, "removed")));
    assert.deepEqual([setup.plugins, (await config()).off], [[], undefined]);
    assert.equal(await readFile(join(movedTo, "commands", "greet.md"), "utf8"), command("Greet"));
  });

  test("a folder that isn't a plugin is refused", async (t) => {
    const { api, dir } = await scene(t, things);
    await mkdir(join(dir, "empty"));
    await mkdir(join(dir, "again", "kit", "commands"), { recursive: true });
    await assert.rejects(api.call("plugins.add", { path: "tools/lint" }), refusal(/full path/));
    await assert.rejects(api.call("plugins.add", { path: join(dir, "nothing") }), refusal(/not a folder/));
    await assert.rejects(api.call("plugins.add", { path: join(dir, "empty") }), refusal(/doesn't look like a plugin/));
    await assert.rejects(api.call("plugins.add", { path: join(dir, "again", "kit") }), refusal(/already have a plugin called kit/));
  });
});
