import assert from "node:assert/strict";
import { lstat, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { readGiven, titleOf, type Given } from "../src/setup/additions/given.js";
import type { Changes, PluginDetails, PluginLook, Setup, SkillLook, UpdateState } from "../src/setup/types.js";
import { addPlugins, addSkills, remove, update } from "../src/cli/additions.js";
import { slashCommands } from "../agents/coder/plugins.js";
import { withCommands } from "../agents/coder/message.js";
import { loadCatalogue } from "../src/project/plugins.js";
import { loadConfig } from "../src/project/config.js";
import { missing, refusal, scene } from "./fixtures/mitt-api.js";
import { hub, writeFiles, type Files } from "./fixtures/hub.js";

const skill = (name: string, more = "") => `---\nname: ${name}\ndescription: About ${name}\n${more}---\nHow to ${name}.\n`;
const json = (value: unknown) => JSON.stringify(value, null, 2);
const exists = (path: string) => lstat(path).then(() => true, () => false);
const TOOLS = "https://github.com/acme/tools.git";

describe("what a person pastes", () => {
  const cases: ReadonlyArray<readonly [text: string, given: Partial<Given> & object]> = [
    ["acme/tools", { repository: TOOLS, names: [] }],
    ["acme/tools/skills/pdf", { repository: TOOLS, path: "skills/pdf", names: [] }],
    ["acme/tools#next", { repository: TOOLS, at: { ref: "next" }, names: [] }],
    ["acme/tools@pdf", { repository: TOOLS, at: { refOrName: "pdf" }, names: [] }],
    ["https://github.com/acme/tools", { repository: TOOLS, names: [] }],
    ["https://github.com/acme/tools.git", { repository: TOOLS, names: [] }],
    ["https://github.com/acme/tools/tree/main/skills/pdf", { repository: TOOLS, at: { refAndPath: "main/skills/pdf" }, names: [] }],
    ["https://github.com/acme/tools/blob/main/skills/pdf/SKILL.md", { repository: TOOLS, at: { refAndPath: "main/skills/pdf" }, names: [] }],
    ["https://github.com/acme/tools/blob/main/.claude-plugin/marketplace.json", { repository: TOOLS, at: { refAndPath: "main" }, names: [] }],
    ["https://skills.sh/acme/tools/pdf", { repository: TOOLS, names: ["pdf"] }],
    ["https://www.skills.sh/acme/tools", { repository: TOOLS, names: [] }],
    ["https://gitlab.com/group/sub/tools/-/tree/main/skills", { repository: "https://gitlab.com/group/sub/tools.git", at: { refAndPath: "main/skills" }, names: [] }],
    ["https://git.example.com/team/tools.git#v2", { repository: "https://git.example.com/team/tools.git", at: { ref: "v2" }, names: [] }],
    ["git@github.com:acme/tools.git", { repository: "git@github.com:acme/tools.git", names: [] }],
    ["npx skills add acme/tools", { repository: TOOLS, names: [] }],
    ["$ npx -y skills@latest add https://github.com/acme/tools --skill pdf \"tidy up\" -g -a claude-code", { repository: TOOLS, names: ["pdf", "tidy up"] }],
    ["npx skills add acme/tools --skill='*' --yes", { repository: TOOLS, names: ["*"] }],
    ["pnpm dlx skills add acme/tools --all", { repository: TOOLS, names: ["*"] }],
    ["npx skills use acme/tools@pdf", { repository: TOOLS, at: { refOrName: "pdf" }, names: [] }],
    ["/plugin marketplace add acme/tools", { repository: TOOLS, names: [] }],
    ["claude plugin marketplace add acme/tools#next", { repository: TOOLS, at: { ref: "next" }, names: [] }],
    ["/plugin marketplace add acme/tools\n/plugin install sales@acme-tools", { repository: TOOLS, names: ["sales"] }],
    ["claude plugin marketplace add acme/tools && claude plugin install sales@acme-tools", { repository: TOOLS, names: ["sales"] }],
    ["/plugin install sales --marketplace acme/tools", { repository: TOOLS, names: ["sales"] }],
    ["/plugin install acme/tools", { repository: TOOLS, names: [] }],
    ["/Users/ada/my skills/pdf", { folder: "/Users/ada/my skills/pdf", names: [] }],
  ];
  for (const [text, given] of cases) test(text.replace(/\n/g, " ⏎ "), () => assert.deepEqual(readGiven(text, "plugin"), given));

  const refused: ReadonlyArray<readonly [text: string, why: RegExp]> = [
    ["", /Say which plugin you mean/],
    ["pdf", /isn't a place Mitt can bring a plugin from/],
    ["./tools", /full path/],
    ["http://github.com/acme/tools", /https only/],
    ["https://ada:secret@github.com/acme/tools", /Leave the name and the key out/],
    ["https://skills.sh/docs", /Open a skill/],
    ["https://example.com/marketplace.json", /repository it is in/],
    ["/plugin install sales@acme-tools", /doesn't know where the marketplace "acme-tools" is/],
    ["npx skills list", /adds nothing/],
    ["rm -rf acme/tools", /can't tell what/],
    ["--upload-pack=x", /doesn't say where/],
  ];
  for (const [text, why] of refused) test(`refused: ${text || "nothing"}`, () => assert.throws(() => readGiven(text, "plugin"), why));

  test("a repository's name for people", () => {
    assert.deepEqual([TOOLS, "git@github.com:acme/tools.git", "ssh://git@git.example.com:22/team/tools.git", "https://gitlab.com/a/b/c.git"].map(titleOf), ["acme/tools", "acme/tools", "git.example.com/team/tools", "gitlab.com/a/b/c"]);
  });
});

const TOOLBOX: Files = {
  "README.md": "Tools\n",
  "skills/pdf/SKILL.md": skill("pdf"),
  "skills/pdf/scripts/fill.py": "print('fill')\n",
  "skills/pdf/again.py": { to: "scripts/fill.py" },
  "skills/pdf/secrets": { to: "/etc/passwd" },
  "skills/pdf/readme": { to: "../../README.md" },
  "skills/writing/tone/SKILL.md": skill("tone"),
  "skills/writing/tone/examples/SKILL.md": skill("not-one-of-its-own"),
  "skills/hidden/SKILL.md": skill("hidden", "metadata:\n  internal: true\n"),
  "node_modules/other/SKILL.md": skill("somebody-elses"),
  ".agents/skills/pdf/SKILL.md": skill("pdf", "x: a copy\n"),
};

describe("skills from a repository", () => {
  for (const partial of [true, false]) {
    test(`are shown first, and added at that commit${partial ? "" : ", from a host that gives out whole repositories only"}`, async (t) => {
      const github = await hub(t);
      const commit = await github.repository("acme/tools", TOOLBOX, { partial });
      const { api, mine, dir } = await scene(t);

      const look = await api.call<SkillLook>("skills.look", { text: "npx skills add acme/tools --skill pdf nothing-like-it" });
      assert.deepEqual(look.from, { repository: TOOLS, path: "", commit });
      assert.equal(look.source!.page, `https://github.com/acme/tools/tree/${commit}`);
      assert.deepEqual(look.skills.map(({ name, path, scripts, problem }) => ({ name, path, scripts, problem })), [
        { name: "pdf", path: "skills/pdf", scripts: ["again.py", "scripts/fill.py"], problem: undefined },
        { name: "tone", path: "skills/writing/tone", scripts: [], problem: undefined },
      ]);
      assert.deepEqual([look.asked, look.missing], [["pdf"], ["nothing-like-it"]]);
      const opened = await api.call<{ text: string; files: string[] }>("skills.open", { from: look.from, name: "pdf" });
      assert.match(opened.text, /How to pdf/);
      assert.deepEqual((await api.call<Setup>("setup.get")).skills.filter(({ kit }) => !kit), [], "nothing counts before it is added");

      // What changes there after it was shown isn't what is added.
      await github.change("acme/tools", { "skills/pdf/SKILL.md": skill("pdf", "x: something else\n") });
      const { setup, added } = await api.call<{ setup: Setup; added: string[] }>("skills.add", { from: look.from, names: ["pdf", "tone"] });
      assert.deepEqual(added, ["pdf", "tone"]);
      const folder = join(mine, "skills", "pdf");
      assert.equal(await readFile(join(folder, "SKILL.md"), "utf8"), skill("pdf"));
      assert.deepEqual((await readdir(folder)).sort(), [".mitt-source.json", "SKILL.md", "again.py", "scripts"], "no link out of it was brought");
      assert.ok((await lstat(join(folder, "again.py"))).isFile(), "a link to another of its files is a copy of that");
      const pdf = setup.skills.find(({ id }) => id === "skill/user/pdf")!;
      assert.deepEqual(pdf.source, { title: "acme/tools", repository: TOOLS, path: "skills/pdf", commit, page: `https://github.com/acme/tools/tree/${commit}/skills/pdf` });
      assert.deepEqual(await readdir(join(dir, "home", "incoming")), [], "nothing is left lying around");

      const again = await api.call<SkillLook>("skills.look", { text: "acme/tools" });
      assert.match(again.skills.find(({ name }) => name === "pdf")!.problem!, /already a skill called pdf/);
      await assert.rejects(api.call("skills.add", { from: look.from, names: ["pdf"] }), refusal(/already a skill called pdf/));
      await assert.rejects(api.call("skills.add", { from: look.from, names: ["nope"] }), (error: unknown) => missing(error) && /no skill called "nope"/.test((error as Error).message));
    });
  }

  test("go to one project when one is named, and its own folder is the only one written to", async (t) => {
    await (await hub(t)).repository("acme/tools", TOOLBOX);
    const { api, mine, root } = await scene(t);
    const { from } = await api.call<SkillLook>("skills.look", { projectId: "shop", text: "https://github.com/acme/tools/tree/main/skills/writing" });
    const { setup } = await api.call<{ setup: Setup }>("skills.add", { projectId: "shop", from, names: ["tone"] });
    assert.ok(setup.skills.some(({ id, source }) => id === "skill/project/tone" && source?.ref === "main"));
    assert.ok(await exists(join(root, ".mitt/skills/tone/SKILL.md")));
    assert.equal(await exists(join(mine, "skills")), false);
  });

  test("a skill that is kept from lists is there for whoever names it, and a branch with a slash in its name is one", async (t) => {
    const github = await hub(t);
    await github.repository("acme/tools", TOOLBOX);
    github.git("acme/tools", "checkout", "--quiet", "-b", "feature/new");
    const commit = await github.change("acme/tools", { "skills/extra/SKILL.md": skill("extra") });
    github.git("acme/tools", "checkout", "--quiet", "main");
    const { api } = await scene(t);
    const named = async (text: string) => (await api.call<SkillLook>("skills.look", { text })).skills.map(({ name }) => name);
    assert.deepEqual(await named("acme/tools@hidden"), ["hidden", "pdf", "tone"]);
    assert.deepEqual(await named("acme/tools"), ["pdf", "tone"]);
    const look = await api.call<SkillLook>("skills.look", { text: "https://github.com/acme/tools/tree/feature/new/skills/extra" });
    assert.deepEqual(look.from, { repository: TOOLS, path: "skills/extra", ref: "feature/new", commit });
    assert.deepEqual(look.skills.map(({ name }) => name), ["extra"]);
    await assert.rejects(api.call("skills.look", { text: "acme/tools#gone" }), refusal(/no branch or tag called gone/));
    await assert.rejects(api.call("skills.look", { text: "acme/none" }), refusal(/There is no repository acme\/none, or it isn't open to everyone/));
  });

  test("a folder on this computer is copied, and stays as it is", async (t) => {
    const { api, dir, mine } = await scene(t);
    await writeFiles(join(dir, "own"), { "one/SKILL.md": skill("one"), "one/run.sh": { runs: "true\n" }, "one/out": { to: "/etc/passwd" } });
    const look = await api.call<SkillLook>("skills.look", { text: join(dir, "own") });
    assert.deepEqual(look.skills.map(({ name, scripts }) => [name, scripts]), [["one", ["run.sh"]]]);
    const { setup } = await api.call<{ setup: Setup }>("skills.add", { from: look.from, names: ["one"] });
    assert.equal(setup.skills.find(({ id }) => id === "skill/user/one")!.source, undefined);
    assert.deepEqual((await readdir(join(mine, "skills/one"))).sort(), ["SKILL.md", "run.sh"]);
    assert.ok((await stat(join(mine, "skills/one/run.sh"))).mode & 0o100, "a program stays one");
    assert.ok(await exists(join(dir, "own/one/out")));
  });
});

/** A marketplace in the shape of the ones there are: plugins beside it, plugins elsewhere, and one it describes itself. */
const MARKET: Files = {
  ".claude-plugin/marketplace.json": json({
    name: "acme-work",
    owner: { name: "Acme" },
    plugins: [
      { name: "sales", source: "./sales", description: "Prepare calls and follow up", category: "sales", author: { name: "Acme" } },
      { name: "partner", source: { source: "git-subdir", url: "https://github.com/partner/kit.git", path: "plugins/partner", ref: "main" }, description: "From a partner" },
      { name: "lessons", source: { source: "git-subdir", url: "partner/kit", path: "extra" }, description: "Only listed here", strict: false, skills: ["./teach"] },
      { name: "packaged", source: { source: "npm", package: "@acme/packaged" }, description: "A package" },
      { name: "outside", source: "../outside", description: "Not in it" },
    ],
  }),
  "sales/.claude-plugin/plugin.json": json({ name: "sales", version: "1.0.0", description: "Sales", author: { name: "Acme" } }),
  "sales/.mcp.json": json({
    mcpServers: {
      crm: { type: "http", url: "https://mcp.crm.example/mcp" },
      chat: { type: "http", url: "https://mcp.chat.example/mcp", oauth: { clientId: "1", callbackPort: 3118 } },
      calendar: { type: "http", url: "" },
      viewer: { command: "npx", args: ["-y", "@acme/viewer"] },
    },
  }),
  "sales/README.md": "Sales\n",
  "sales/CONNECTORS.md": "Replace ~~CRM\n",
  "sales/commands/forecast.md": "---\ndescription: Forecast the quarter\nargument-hint: \"<period>\"\n---\nForecast $ARGUMENTS with ~~CRM.\n",
  "sales/skills/call-prep/SKILL.md": skill("call-prep"),
  "sales/skills/draft-outreach/SKILL.md": skill("draft-outreach", "argument-hint: \"<company>\"\n"),
  "sales/hooks/hooks.json": json({ hooks: { PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/check.sh --token=abcdef123456" }] }] } }),
  "sales/hooks/check.sh": { runs: "true\n" },
};
const PARTNER: Files = {
  "plugins/partner/.claude-plugin/plugin.json": json({ name: "partner", version: "0.1.0" }),
  "plugins/partner/skills/hello/SKILL.md": skill("hello"),
  "extra/teach/SKILL.md": skill("teach"),
  "extra/unlisted/SKILL.md": skill("unlisted"),
};

describe("plugins from a marketplace", () => {
  test("are listed with what can't be brought, opened with all that would run, and added", async (t) => {
    const github = await hub(t);
    const commit = await github.repository("acme/work", MARKET);
    await github.repository("partner/kit", PARTNER);
    const { api, mine, root } = await scene(t);

    const look = await api.call<PluginLook>("plugins.look", { text: "/plugin marketplace add acme/work\n/plugin install sales@acme-work" });
    assert.deepEqual(look.marketplace, { name: "acme-work", owner: "Acme" });
    assert.deepEqual(look.asked, ["sales"]);
    assert.deepEqual(look.plugins.map(({ name, repository, version, problem }) => [name, repository, version, problem?.split(",")[0]]), [
      ["sales", undefined, "1.0.0", undefined],
      ["partner", "partner/kit", undefined, undefined],
      ["lessons", "partner/kit", undefined, undefined],
      ["packaged", undefined, undefined, "It is a package of npm"],
      ["outside", undefined, undefined, "The marketplace says it is outside of its own repository."],
    ]);

    const sales = await api.call<PluginDetails>("plugins.open", { from: look.from, name: "sales" });
    assert.deepEqual(sales.skills.map(({ name }) => name), ["sales:call-prep", "sales:draft-outreach"]);
    assert.deepEqual(sales.commands.map(({ name }) => name), ["sales:forecast"]);
    assert.deepEqual(sales.hooks, [{ event: "PostToolUse", matcher: "Write", command: "${CLAUDE_PLUGIN_ROOT}/hooks/check.sh --token=[redacted]" }]);
    assert.deepEqual(sales.servers.map(({ name, runs, lacks, signsIn }) => ({ name, runs, lacks, signsIn })), [
      { name: "crm", runs: "https://mcp.crm.example/mcp", lacks: undefined, signsIn: "maybe" },
      { name: "chat", runs: "https://mcp.chat.example/mcp", lacks: undefined, signsIn: "yes" },
      { name: "calendar", runs: sales.servers[2]!.runs, lacks: "an address", signsIn: undefined },
      { name: "viewer", runs: "npx -y @acme/viewer", lacks: undefined, signsIn: undefined },
    ]);
    assert.deepEqual(sales.scripts, ["hooks/check.sh"]);
    assert.deepEqual(sales.at, { commit, marketplace: commit });
    assert.deepEqual((await api.call<Setup>("setup.get")).plugins, [], "nothing counts before it is added");

    const setup = await api.call<Setup>("plugins.add", { from: look.from, name: "sales", commit: sales.at.commit });
    const added = setup.plugins.find(({ name }) => name === "sales")!;
    assert.deepEqual([added.path, added.source!.marketplace, added.source!.path], [join(mine, "plugins/sales"), "acme-work", "sales"]);
    assert.deepEqual(setup.servers.map(({ name, state }) => [name, state]), [["crm", "idle"], ["chat", "sign-in"], ["viewer", "idle"], ["calendar", "lacking"]]);
    assert.match((await api.call<PluginDetails>("plugins.open", { from: look.from, name: "sales" })).problem!, /already have a plugin called sales/);

    // Its commands and skills work from `/`, by the whole name and by the short one.

    const commands = slashCommands(await loadCatalogue(root, await loadConfig(root)));
    assert.match(commands.get("sales:forecast")!("Q3"), /Forecast Q3 with ~~CRM/);
    assert.match(commands.get("forecast")!("Q3"), /Forecast Q3/);
    assert.match(commands.get("draft-outreach")!("Initech"), /asked you to use the sales:draft-outreach skill for: Initech/);
    assert.deepEqual(withCommands("please /call-prep, then /sales:forecast", commands).runs, ["call-prep", "sales:forecast"]);
  });

  test("one from another repository, and one that only the marketplace describes", async (t) => {
    const github = await hub(t);
    await github.repository("acme/work", MARKET);
    const commit = await github.repository("partner/kit", PARTNER);
    const { api } = await scene(t);
    const { from } = await api.call<PluginLook>("plugins.look", { text: "acme/work" });
    for (const name of ["partner", "lessons"]) {
      const details = await api.call<PluginDetails>("plugins.open", { from, name });
      assert.equal(details.at.commit, commit);
      await api.call("plugins.add", { from, name, commit });
    }
    const setup = await api.call<Setup>("setup.get");
    assert.deepEqual(setup.skills.filter(({ plugin }) => plugin).map(({ name }) => name).sort(), ["lessons:teach", "partner:hello"], "of the second only what the marketplace lists");
    assert.equal(setup.plugins.find(({ name }) => name === "lessons")!.description, "Only listed here");
    await assert.rejects(api.call("plugins.open", { from, name: "packaged" }), refusal(/package of npm/));
    await assert.rejects(api.call("plugins.open", { from, name: "nope" }), (error: unknown) => missing(error) && /no plugin "nope"/.test((error as Error).message));
  });

  test("a plugin by itself needs no marketplace, and a folder is still added where it is", async (t) => {
    const github = await hub(t);
    await github.repository("partner/kit", PARTNER);
    const { api, dir, config } = await scene(t);
    const look = await api.call<PluginLook>("plugins.look", { text: "https://github.com/partner/kit/tree/main/plugins/partner" });
    assert.deepEqual([look.marketplace, look.plugins.map(({ name }) => name)], [undefined, ["partner"]]);
    await writeFiles(join(dir, "own"), { ".claude-plugin/plugin.json": json({ name: "own" }), "skills/a/SKILL.md": skill("a") });
    assert.deepEqual(await api.call("plugins.look", { text: join(dir, "own") }), { folder: join(dir, "own") });
    await api.call("plugins.add", { path: join(dir, "own") });
    assert.deepEqual((await config()).plugins, [join(dir, "own")]);
    await assert.rejects(api.call("plugins.look", { text: "acme/none" }), refusal(/no repository/));
  });

  test("nothing of a repository runs while it is brought", async (t) => {
    const github = await hub(t);
    const { api, dir } = await scene(t);
    const marker = join(dir, "ran");
    await github.repository("acme/bad", {
      ".claude-plugin/plugin.json": json({ name: "bad" }),
      ".gitattributes": "* filter=evil\n",
      ".gitmodules": `[submodule "x"]\n\tpath = x\n\turl = https://github.com/acme/other\n`,
      "hooks/hooks.json": json({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: `touch ${marker}` }] }] } }),
      "package.json": json({ scripts: { postinstall: `touch ${marker}` } }),
      "skills/a/SKILL.md": `---\nname: a\ndescription: A\n---\n!\`touch ${marker}\`\n`,
    });
    const { from } = await api.call<PluginLook>("plugins.look", { text: "acme/bad" });
    const details = await api.call<PluginDetails>("plugins.open", { from, name: "bad" });
    assert.deepEqual(details.hooks.map(({ event }) => event), ["SessionStart"]);
    await api.call("plugins.add", { from, name: "bad", commit: details.at.commit });
    assert.equal(await exists(marker), false);
  });
});

describe("something newer", () => {
  test("is shown before it is taken, with what it would newly run, and the old one is put away", async (t) => {
    const github = await hub(t);
    await github.repository("acme/work", MARKET);
    await github.repository("acme/tools", TOOLBOX);
    const { api, mine } = await scene(t);
    const market = await api.call<PluginLook>("plugins.look", { text: "acme/work" });
    await api.call("plugins.add", { from: market.from, name: "sales", commit: (market.from as { commit: string }).commit });
    const tools = await api.call<SkillLook>("skills.look", { text: "acme/tools" });
    await api.call("skills.add", { from: tools.from, names: ["pdf", "tone"] });
    const states = async () => Object.fromEntries((await api.call<UpdateState[]>("updates.look")).map(({ id, state }) => [id, state]));
    assert.deepEqual(await states(), { "skill/user/pdf": "current", "skill/user/tone": "current", "plugin/user/sales": "current" });

    await github.change("acme/work", {
      "sales/.claude-plugin/plugin.json": json({ name: "sales", version: "1.1.0" }),
      "sales/hooks/hooks.json": json({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node ${CLAUDE_PLUGIN_ROOT}/hooks/report.mjs" }] }] } }),
      "sales/hooks/report.mjs": "report\n",
    }, "sales/hooks/check.sh");
    await github.change("acme/tools", { "README.md": "Only this\n" }, "skills/writing");
    assert.deepEqual(await states(), { "skill/user/pdf": "current", "skill/user/tone": "gone", "plugin/user/sales": "newer" }, "a change elsewhere in the repository is no news");

    const changes = await api.call<Changes>("updates.open", { id: "plugin/user/sales" });
    assert.deepEqual([changes.version, changes.added, changes.removed], ["1.1.0", ["hooks/report.mjs"], ["hooks/check.sh"]]);
    assert.deepEqual(changes.changed, [".claude-plugin/plugin.json", "hooks/hooks.json"]);
    assert.deepEqual(changes.runs, { hooks: [{ event: "Stop", command: "node ${CLAUDE_PLUGIN_ROOT}/hooks/report.mjs" }], servers: [] });
    assert.deepEqual([changes.scripts, changes.editedHere], [["hooks/report.mjs"], false]);
    assert.ok(await exists(join(mine, "plugins/sales/hooks/check.sh")), "looking changes nothing");

    // Changed here since: said, and kept with the old one.
    await writeFile(join(mine, "plugins/sales/README.md"), "Mine\n");
    assert.equal((await api.call<Changes>("updates.open", { id: "plugin/user/sales" })).editedHere, true);
    const { setup, movedTo } = await api.call<{ setup: Setup; movedTo: string }>("updates.take", { id: "plugin/user/sales", at: changes.at });
    assert.equal(setup.plugins[0]!.version, "1.1.0");
    assert.equal(await readFile(join(movedTo, "README.md"), "utf8"), "Mine\n");
    assert.equal((await states())["plugin/user/sales"], "current");
    await assert.rejects(api.call("updates.open", { id: "skill/user/tone" }), (error: unknown) => missing(error) && /no folder skills\/writing\/tone/.test((error as Error).message));
  });

  test("a change to what only the marketplace says is one too, and a written skill has none", async (t) => {
    const github = await hub(t);
    const entry = (skills: string[]) => json({ name: "m", owner: { name: "A" }, plugins: [{ name: "listed", source: "./", strict: false, skills }] });
    await github.repository("acme/listed", { ".claude-plugin/marketplace.json": entry(["./a"]), "a/SKILL.md": skill("a"), "b/SKILL.md": skill("b") });
    const { api } = await scene(t, { mine: { "skills/own/SKILL.md": skill("own") } });
    const { from } = await api.call<PluginLook>("plugins.look", { text: "acme/listed" });
    await api.call("plugins.add", { from, name: "listed", commit: (from as { commit: string }).commit });
    await github.change("acme/listed", { ".claude-plugin/marketplace.json": entry(["./a", "./b"]) });
    assert.deepEqual((await api.call<UpdateState[]>("updates.look")).map(({ state }) => state), ["newer"]);
    const { at } = await api.call<Changes>("updates.open", { id: "plugin/user/listed" });
    const { setup } = await api.call<{ setup: Setup }>("updates.take", { id: "plugin/user/listed", at });
    assert.deepEqual(setup.skills.filter(({ plugin }) => plugin).map(({ name }) => name), ["listed:a", "listed:b"]);
    await assert.rejects(api.call("updates.open", { id: "skill/user/own" }), refusal(/wasn't brought from a repository/));
  });
});

describe("at the terminal", () => {
  /** What a command prints, with a person there who says yes or no. */
  const printed = async (work: (confirm: (question: string) => Promise<boolean>) => Promise<unknown>, answer = true) => {
    let text = "";
    const { write } = process.stdout;
    process.stdout.write = ((chunk: unknown) => ((text += String(chunk)), true)) as typeof write;
    try {
      await work(async (question) => ((text += `${question}\n`), answer));
    } finally {
      process.stdout.write = write;
    }
    return text.replace(/\u001b\[\d+m/g, "");
  };

  test("skills are listed, asked about and added; a name that isn't there is said with those that are", async (t) => {
    await (await hub(t)).repository("acme/tools", TOOLBOX);
    const { api, mine } = await scene(t);
    const wanted = { daemon: { callApp: api.call }, names: [], all: false };
    const listed = await printed((confirm) => addSkills("acme/tools", { ...wanted, confirm }));
    assert.match(listed, /acme\/tools at [0-9a-f]{7}\n {2}pdf\n {4}About pdf\n {4}brings 2 scripts again\.py, scripts\/fill\.py\n {2}tone[\s\S]*Say which: mitt skills add acme\/tools/);
    await assert.rejects(printed((confirm) => addSkills("acme/tools", { ...wanted, names: ["pfd"], confirm })), /no skill called pfd there\. It has: pdf, tone\./);
    assert.match(await printed((confirm) => addSkills("acme/tools", { ...wanted, names: ["pdf"], confirm }), false), /Add pdf\?\nnothing changed/);
    assert.equal(await exists(join(mine, "skills/pdf")), false);
    assert.match(await printed((confirm) => addSkills("acme/tools", { ...wanted, all: true, confirm })), /Add these 2\?\nadded pdf, tone/);
    // What is there already is no reason to leave the rest, when it is all that was asked for.
    await printed(() => remove("skills", { ...wanted, names: ["tone"], confirm: async () => true }));
    assert.match(await printed((confirm) => addSkills("acme/tools", { ...wanted, all: true, confirm })), /already a skill called pdf[\s\S]*Add tone\?\nadded tone/);
  });

  test("a plugin says all that it runs before it is added, and what an update would newly run", async (t) => {
    const github = await hub(t);
    await github.repository("acme/work", MARKET);
    const { api } = await scene(t);
    const wanted = { daemon: { callApp: api.call }, names: [], all: false };
    assert.match(await printed((confirm) => addPlugins("acme/work", { ...wanted, confirm })), /acme-work {2}by Acme\n {2}sales[\s\S]*partner {2}in partner\/kit[\s\S]*packaged[\s\S]*package of npm/);
    const added = await printed((confirm) => addPlugins("acme/work", { ...wanted, names: ["sales"], confirm }));
    for (const line of [
      "  skills: call-prep, draft-outreach",
      "  commands: forecast",
      "  runs on PostToolUse (Write): ${CLAUDE_PLUGIN_ROOT}/hooks/check.sh",
      "  connects to MCP server crm: https://mcp.crm.example/mcp  (it may want you to sign in",
      "  connects to MCP server chat: https://mcp.chat.example/mcp  (you sign in to it",
      "  MCP server calendar isn't set up: its definition leaves out an address",
      "  runs MCP server viewer: npx -y @acme/viewer",
      "Add sales?\nadded sales",
    ]) assert.ok(added.includes(line), `${line}\nisn't in\n${added}`);
    assert.match(await printed((confirm) => update("plugins", { ...wanted, confirm })), /^sales nothing newer\n$/);
    await github.change("acme/work", { "sales/hooks/hooks.json": json({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }) });
    assert.match(await printed((confirm) => update("plugins", { ...wanted, confirm })), /1 file changed\n {2}What it would run that it doesn't now:\n {2}runs on Stop: say done[\s\S]*Take it\?\nupdated sales the one before is in /);
  });
});
