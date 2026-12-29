import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { hasExplorer, pluginSubagents, readableSkills, slashCommands, toolsFor } from "../agents/coder/plugins.js";
import { mittPrompt } from "../agents/coder/prompt.js";
import type { AnyTool } from "../agents/coder/tools/index.js";
import { expandCommand, frontmatter, loadCatalogue, mcpAllowed, mcpTrustItems, parseMcpServers, summarise } from "../src/project/plugins.js";
import { trustedKeys } from "../src/project/trust.js";
import { Workspace } from "../src/project/workspace.js";

let scratch: string;
let project: string;
let mine: string;

const write = async (path: string, text: string) => {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
};

before(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-plugins-")));
  process.env.XDG_CONFIG_HOME = join(scratch, "config");
  mine = join(scratch, "config", "mitt");
  project = join(scratch, "project");
  // The person's own command and skill, and two plugins of theirs.
  await write(join(mine, "commands", "ship.md"), "---\ndescription: Ship it\n---\nShip $ARGUMENTS.\n");
  await write(join(mine, "skills", "style", "SKILL.md"), "---\nname: style\ndescription: House style\n---\nShort sentences.\n");
  await write(join(mine, "plugins", "kit", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "kit" }));
  await write(join(mine, "plugins", "kit", "commands", "greet.md"), "Say hello to $1.\n");
  await write(join(mine, "plugins", "kit", "commands", "ship.md"), "Kit's ship.\n");
  await write(join(mine, "plugins", "kit", "commands", "lint.md"), "Kit's lint.\n");
  await write(join(mine, "plugins", "kit", "agents", "critic.md"), "---\nname: critic\ndescription: Reviews a diff\ntools: Read, Grep\n---\nYou review diffs.\n");
  await write(join(mine, "plugins", "kit", "skills", "tone", "SKILL.md"), "---\nname: tone\ndescription: Tone\n---\nPlain.\n");
  await write(join(mine, "plugins", "kit", ".mcp.json"), JSON.stringify({ mcpServers: { kitdb: { command: "${CLAUDE_PLUGIN_ROOT}/bin/db", args: ["--root", "${CLAUDE_PLUGIN_ROOT}"] } } }));
  await write(join(mine, "plugins", "other", "commands", "lint.md"), "Other's lint.\n");
  await write(join(mine, "plugins", "Bad Name!", "commands", "x.md"), "x\n");
  // The project's: a command that wins over the person's, an agent, a plugin, and a server.
  await write(join(project, ".claude", "commands", "ship.md"), "---\ndescription: Ship this project\nargument-hint: <version>\n---\nProject ship $1.\n");
  await write(join(project, ".mitt", "agents", "tester.md"), "---\ndescription: Runs tests\ntools:\n  - Bash\n  - Read\n---\nYou run tests.\n");
  await write(join(project, ".mitt", "plugins", "local", "commands", "deploy.md"), "Deploy.\n");
  await write(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { docs: { url: "https://example.test/mcp", headers: { Authorization: "Bearer abc123" } }, broken: { args: [] } } }));
});

after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

test("frontmatter reads key: value pairs and - lists, and leaves a file without it alone", () => {
  const { meta, body } = frontmatter("---\ndescription: \"Quoted\"\ntools:\n  - Read\n  - Bash\n---\n\nBody\n");
  assert.deepEqual(meta, { description: "Quoted", tools: ["Read", "Bash"] });
  assert.equal(body, "Body\n");
  assert.deepEqual(frontmatter("no fence\n"), { meta: {}, body: "no fence\n" });
});

test("a command's arguments fill $ARGUMENTS and $1…$9, or follow it", () => {
  assert.equal(expandCommand("Fix $ARGUMENTS now", "the login bug"), "Fix the login bug now");
  assert.equal(expandCommand("Move $1 to $2, not $3", "a.ts b.ts"), "Move a.ts to b.ts, not ");
  assert.equal(expandCommand("Review the diff.\n", "focus on auth"), "Review the diff.\n\nARGUMENTS: focus on auth");
  assert.equal(expandCommand("Review the diff.", ""), "Review the diff.");
});

test("MCP servers: stdio and http, the plugin root filled in, nothing read from the environment", () => {
  const problems: string[] = [];
  const [stdio, http] = parseMcpServers({
    mcpServers: {
      "my server": { command: "${CLAUDE_PLUGIN_ROOT}/run", args: ["${HOME}"], env: { TOKEN: "t-${MITT_PLUGIN_ROOT}" } },
      web: { type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer k" } },
      odd: { type: "ws", url: "ws://x" },
    },
  }, "/p/.mcp.json", "project", "/p", problems);
  assert.equal(stdio!.name, "my_server");
  assert.deepEqual(stdio!.stdio, { command: "/p/run", args: ["${HOME}"], env: { TOKEN: "t-/p" } });
  assert.deepEqual(http!.http, { url: "https://x.test/mcp", headers: { Authorization: "Bearer k" } });
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /"odd" needs a "command"/);
  const [changed] = parseMcpServers({ mcpServers: { "my server": { command: "${CLAUDE_PLUGIN_ROOT}/run", args: ["--other"] } } }, "/p/.mcp.json", "project", "/p", []);
  assert.notEqual(changed!.key, stdio!.key);
});

test("the catalogue gathers the person's and the project's plugins", async () => {
  const catalogue = await loadCatalogue(project, {});
  const commands = new Map(catalogue.commands.map((command) => [command.name, command]));
  // The project's /ship wins over the person's; kit's ship stays reachable by its full name.
  assert.equal(commands.get("ship")!.body.trim(), "Project ship $1.");
  assert.equal(commands.get("ship")!.argumentHint, "<version>");
  assert.equal(commands.get("kit:ship")!.body.trim(), "Kit's ship.");
  // A plugin's command gets its short name when nothing else has it.
  assert.equal(commands.get("greet")!.body.trim(), "Say hello to $1.");
  assert.equal(commands.get("deploy")!.origin, "project");
  // Two plugins with /lint: only the full names.
  assert.ok(commands.has("kit:lint") && commands.has("other:lint") && !commands.has("lint"));
  assert.deepEqual(catalogue.skills.map((skill) => skill.name).sort(), ["kit:tone", "style"]);
  const agents = new Map(catalogue.agents.map((agent) => [agent.name, agent]));
  assert.deepEqual(agents.get("critic")!.tools, ["Read", "Grep"]);
  assert.deepEqual(agents.get("tester")!.tools, ["Bash", "Read"]);
  assert.equal(agents.get("tester")!.origin, "project");
  const servers = new Map(catalogue.mcp.map((server) => [server.name, server]));
  assert.equal(servers.get("kitdb")!.origin, "user");
  assert.equal(servers.get("kitdb")!.stdio!.command, join(mine, "plugins", "kit", "bin", "db"));
  assert.equal(servers.get("docs")!.origin, "project");
  assert.ok(catalogue.problems.some((problem) => problem.includes("Bad Name!")));
  assert.ok(catalogue.problems.some((problem) => problem.includes('"broken"')));
  const summary = summarise(catalogue);
  assert.equal(summary.mcp.find((server) => server.name === "docs")!.runs, "https://example.test/mcp");
  assert.ok(!JSON.stringify(summary).includes("abc123"), "the summary carries no header values");
});

test("the person's servers start; a project's only once its key is allowed", async () => {
  const catalogue = await loadCatalogue(project, {});
  const { mcp } = catalogue;
  const docs = mcp.find((server) => server.name === "docs")!;
  const kitdb = mcp.find((server) => server.name === "kitdb")!;
  assert.equal(mcpAllowed(kitdb, trustedKeys({})), true);
  assert.equal(mcpAllowed(docs, trustedKeys({})), false);
  assert.equal(mcpAllowed(docs, trustedKeys({ trusted: [docs.key] })), true);
  // Only the project's servers wait for the person. One that is reached rather than started serves a sandbox too.
  assert.deepEqual(mcpTrustItems(catalogue).map(({ key, onlyHere }) => [key, onlyHere]), [[docs.key, undefined]]);
});

test("a project's server keeps its trust key wherever the project sits", async () => {
  const copy = await realpath(await mkdtemp(join(tmpdir(), "mitt-moved-")));
  try {
    await cp(project, copy, { recursive: true });
    const here = (await loadCatalogue(project, {})).mcp.find((server) => server.name === "docs")!;
    const there = (await loadCatalogue(copy, {})).mcp.find((server) => server.name === "docs")!;
    assert.equal(there.key, here.key);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
});

test("/command puts the command's instructions in front of the model with the arguments", async () => {
  const catalogue = await loadCatalogue(project, {});
  const commands = slashCommands(catalogue);
  assert.equal(commands.get("ship")!("2.1.0"), "The person ran /ship 2.1.0. Its instructions:\n\nProject ship 2.1.0.");
  assert.equal(
    commands.get("style")!(""),
    `The person asked you to use the style skill.\n\nBase directory for this skill: ${join(mine, "skills", "style")}\n\nShort sentences.\n`,
  );
});

test("without a project there are only the person's own things", async () => {
  const catalogue = await loadCatalogue(undefined, {});
  const parts = [...catalogue.commands, ...catalogue.skills, ...catalogue.agents, ...catalogue.mcp, ...catalogue.plugins];
  assert.ok(parts.length > 5 && parts.every((part) => part.origin === "user"));
  assert.equal(catalogue.commands.find((command) => command.name === "ship")!.body, "Ship $ARGUMENTS.\n");
});

test("what is switched off isn't there, everywhere or in one project, and the next of its name takes its place", async () => {
  const everywhere = await loadCatalogue(project, { off: { commands: ["ship"] } });
  assert.ok(!everywhere.commands.some((command) => command.name === "ship" && command.origin === "project"));
  assert.equal(everywhere.commands.find((command) => command.name === "ship")!.body, "Kit's ship.\n", "/ship is the one plugin's that has it");
  const here = await loadCatalogue(project, {}, { off: { agents: ["tester"], servers: ["docs"] } });
  assert.deepEqual([here.agents.map((agent) => agent.name).sort(), here.mcp.map((server) => server.name)], [["critic", "explorer"], ["kitdb"]]);
  assert.deepEqual(mcpTrustItems(here), [], "and isn't asked about");
});

test("a plugin that is off takes everything it came with, in either place", async () => {
  for (const catalogue of [await loadCatalogue(project, { off: { plugins: ["kit"] } }), await loadCatalogue(project, {}, { off: { plugins: ["kit"] } })]) {
    assert.ok(![...catalogue.commands, ...catalogue.skills, ...catalogue.agents, ...catalogue.mcp].some((part) => part.plugin === "kit"));
    assert.equal(catalogue.plugins.find((plugin) => plugin.name === "kit")!.off, true);
    assert.ok(catalogue.commands.some((command) => command.name === "lint"), "the other plugin's /lint has the short name to itself now");
  }
});

test("the explorer is listed and switched off like any other agent, and the prompt follows", async () => {
  const ws = await Workspace.open(project);
  const on = await loadCatalogue(project, {});
  const off = await loadCatalogue(project, {}, { off: { agents: ["explorer"] } });
  assert.deepEqual([hasExplorer(on), hasExplorer(off)], [true, false]);
  // It is Mitt's own to build, so it isn't among the ones made from files.
  assert.deepEqual(pluginSubagents(on, ws, []).map((agent) => agent.name).sort(), ["critic", "tester"]);
  assert.match(await mittPrompt(ws, {}, "build", { explorer: true }), /explorer subagent/);
  assert.doesNotMatch(await mittPrompt(ws, {}, "build", { explorer: false }), /explorer/);
  // A server can be put before the person only where there is a daemon to add it.
  assert.match(await mittPrompt(ws, {}, "build", { suggests: true, signIns: ["lamp"] }), /find_servers[^]*sign in, so their tools are missing: lamp\. If the work needs one, put it before them with suggest_server/);
  assert.doesNotMatch(await mittPrompt(ws, {}, "build", { signIns: ["lamp"] }), /suggest_server|find_servers/);
});

test("a skill can be for the person alone, or for the agent alone", async () => {
  await write(join(mine, "skills", "launch", "SKILL.md"), "---\nname: launch\ndescription: Launch\ndisable-model-invocation: true\n---\nGo.\n");
  await write(join(mine, "skills", "lore", "SKILL.md"), "---\nname: lore\ndescription: Background\nuser-invocable: false\n---\nOnce.\n");
  const catalogue = await loadCatalogue(project, {});
  const slash = summarise(catalogue).commands.map((command) => command.name);
  assert.deepEqual([slash.includes("launch"), slash.includes("lore")], [true, false]);
  const hidden = new Map(readableSkills(catalogue).map((skill) => [skill.name, skill.hidden === true]));
  assert.deepEqual([hidden.get("launch"), hidden.get("lore")], [true, false]);
});

test("an agent file's tool list maps Claude Code's names to Mitt's", () => {
  const tools = ["read_file", "grep", "list", "bash", "run_checks", "edit_file", "write_file"].map((name) => ({ name }) as AnyTool);
  assert.deepEqual(toolsFor({ tools: ["Read", "Grep", "Glob"] }, tools).map((tool) => tool.name), ["read_file", "grep", "list"]);
  assert.deepEqual(toolsFor({ tools: ["Bash", "edit_file", "WebFetch"] }, tools).map((tool) => tool.name), ["bash", "run_checks", "edit_file"]);
  assert.equal(toolsFor({}, tools).length, tools.length);
});
