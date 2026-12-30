import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { mittPrompt } from "../agents/coder/prompt.js";
import { mittTools } from "../agents/coder/tools/index.js";
import { ImageViewer } from "../agents/coder/tools/vision.js";
import { ConfigDocument } from "../src/project/config.js";
import { hooksTrustItem, loadHooks } from "../src/project/hooks.js";
import { allKits, builtInKitsDir, chooseKit } from "../src/project/kits/find.js";
import { readKit } from "../src/project/kits/format.js";
import { lookForNeeds } from "../src/project/kits/needs.js";
import { isUsable, type Kit } from "../src/project/kits/types.js";
import { loadProject } from "../src/project/load.js";
import { bashDecision, bashFloor, suggestAllowed } from "../src/project/permissions.js";
import { Places } from "../src/project/places.js";
import { hookSources, mcpTrustItems, summarise } from "../src/project/plugins.js";
import { Workspace } from "../src/project/workspace.js";
import { kitContents } from "../src/setup/contents.js";
import type { KitList, PermissionsView, Setup } from "../src/setup/types.js";
import { missing, refusal, scene } from "./fixtures/mitt-api.js";

type Files = Readonly<Record<string, string>>;

/** A kit's files: a small one that can be used, with `kit` over its kit.json. */
const kitFiles = (kit: object = {}, more: Files = {}): Files => ({
  "kit.json": JSON.stringify({ title: "Film", description: "Cuts film", icon: "film", color: "orange", ...kit }),
  "ROLE.md": "You cut film.\n",
  ...more,
});

/** One that brings something of every kind. */
const filled = kitFiles(
  {
    starters: ["Cut the rushes"],
    tools: { off: ["lsp"] },
    defaults: {
      permission: { bash: { "node ${KIT_ROOT}/cut.mjs *": "allow", "ffmpeg *": "ask" }, mcp: { reels: "allow" } },
      web: { allow: ["film.test"] },
      checks: { cut: "node ${KIT_ROOT}/check.mjs" },
    },
    needs: [{ command: "node", for: "cutting" }, { command: "no-such-program", for: "grain", optional: true, install: "https://film.test/get" }],
  },
  {
    "ROLE.md": "You cut film with ${KIT_ROOT}/cut.mjs.\n",
    "commands/cut.md": "---\ndescription: Cut it\n---\nRun ${KIT_ROOT}/cut.mjs.\n",
    "commands/ship.md": "Ship the film.\n",
    "skills/grain/SKILL.md": "---\nname: grain\ndescription: Film grain\n---\nRun ${CLAUDE_SKILL_DIR}/grain.mjs, or ${KIT_ROOT}/cut.mjs.\n",
    "agents/critic.md": "---\nname: critic\ndescription: Watches a cut\n---\nYou watch.\n",
    "hooks/hooks.json": JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node ${KIT_ROOT}/after.mjs" }] }] } }),
    ".mcp.json": JSON.stringify({ mcpServers: { reels: { command: "node", args: ["${KIT_ROOT}/reels.mjs"] } } }),
  },
);

const under = (folder: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text]));

async function write(folder: string, files: Files): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

/** A person's Mitt folder and a project, made for one test. */
async function place(t: TestContext, { mine = {}, project = {} }: { readonly mine?: Files; readonly project?: Files } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "mitt-kits-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.XDG_CONFIG_HOME = join(dir, "config");
  const folder = join(dir, "config", "mitt");
  const root = join(dir, "project");
  await mkdir(root);
  await write(folder, mine);
  await write(root, project);
  return { dir, mine: folder, root };
}

const usable = async (root: string): Promise<Kit> => {
  const kit = await readKit(root, "user");
  assert.ok(isUsable(kit), "problem" in kit ? kit.problem : "");
  return kit;
};

describe("a kit's folder", () => {
  test("every kit Mitt comes with can be used, and so can the one to start from", async (t) => {
    await place(t);
    const kits = await allKits({});
    assert.deepEqual(kits.map(({ id }) => id), ["coding", "3d-modelling", "research"]);
    for (const { root } of [...kits, { root: join(builtInKitsDir, "coding", "skills", "make-a-kit", "template") }]) {
      const kit = await usable(root);
      assert.deepEqual((await kitContents(kit)).problems, []);
      assert.ok(kit.starters.length > 0 && !kit.role.includes("${"), `${kit.id} has its folder written out`);
    }
  });

  test("a folder that can't be used says all that is wrong with it", async (t) => {
    const { dir } = await place(t);
    const problemOf = async (name: string, files: Files) => {
      await write(join(dir, name), files);
      const kit = await readKit(join(dir, name), "user");
      return isUsable(kit) ? "" : kit.problem;
    };
    assert.match(await problemOf("empty", { "notes.txt": "" }), /isn't a kit: there is no kit\.json in it/);
    assert.match(await problemOf("file", { "kit.json": "{ title" }), /kit\.json/);
    assert.match(await problemOf("fields", { ...kitFiles({ icon: "camera", sound: true }) }), /icon[\s\S]*sound|sound[\s\S]*icon/);
    assert.match(await problemOf("roleless", { "kit.json": kitFiles()["kit.json"]! }), /ROLE\.md is missing or empty/);
    assert.match(await problemOf("outside", kitFiles({ role: "../elsewhere.md" })), /outside the kit's folder/);
    assert.match(await problemOf("long", kitFiles({}, { "ROLE.md": "word ".repeat(6_000) })), /into a skill/);
    assert.match(await problemOf("bad name!", kitFiles()), /can't be a kit's name/);
    assert.match(await problemOf("open", kitFiles({ defaults: { permission: { bash: { "* *": "allow" } } } })), /can't let every command run/);
    assert.equal(await problemOf("careful", kitFiles({ defaults: { permission: { bash: { "*": "ask", "ls *": "allow" } } } })), "");
    assert.match((await readKit(join(dir, "gone"), "user") as { problem: string }).problem, /isn't a folder/);
  });

  test("a title, a description and a role are enough", async (t) => {
    const { dir } = await place(t);
    await write(join(dir, "poems"), { "kit.json": JSON.stringify({ title: "Poems", description: "Writes poems" }), "ROLE.md": "You write poems.\n" });
    const { icon, color, starters, needs, off, defaults, role } = await usable(join(dir, "poems"));
    assert.deepEqual({ icon, color, starters, needs, off, defaults, role }, { icon: "wrench", color: "graphite", starters: [], needs: [], off: [], defaults: {}, role: "You write poems." });
  });

  test("its folder is written out in its role, its rules and its checks", async (t) => {
    const { dir } = await place(t);
    // A `$&` in a folder's name is no pattern for what is filled in.
    const root = join(dir, "$& films", "film");
    await write(root, filled);
    const { role, defaults } = await usable(root);
    assert.equal(role, `You cut film with ${root}/cut.mjs.`);
    assert.deepEqual(Object.keys(defaults.permission!.bash!), [`node ${root}/cut.mjs *`, "ffmpeg *"]);
    assert.deepEqual(defaults.checks, { cut: `node ${root}/check.mjs` });
  });

  test("its programs are looked for on the PATH, then where it says they may be", async (t) => {
    const { dir } = await place(t);
    const elsewhere = join(dir, "Blender");
    await writeFile(elsewhere, "#!/bin/sh\n", { mode: 0o755 });
    const need = (command: string, at: string[] = []) => ({ command, for: "it", optional: false, at });
    const found = await lookForNeeds([need("node"), need("no-such-program"), need("no-such-program", [join(dir, "nothing"), elsewhere])]);
    assert.ok(found[0]!.path);
    assert.deepEqual(found.slice(1).map(({ path }) => path), [undefined, elsewhere]);
  });
});

describe("the kit in use", () => {
  test("is the session's, else the project's as the person set it, mitt.json's, their config's, or coding", async (t) => {
    const names = ["session", "here", "named", "mine"];
    const { root } = await place(t, { mine: Object.assign({}, ...names.map((name) => under(`kits/${name}`, kitFiles()))) as Files });
    const config = { kit: "mine" };
    const chosen = async (...args: Parameters<typeof chooseKit>) => {
      const { kit, set, problem } = await chooseKit(...args);
      return [kit.id, set, problem];
    };
    assert.deepEqual(await chosen(config, { session: "session", here: "here", project: "named" }), ["session", "session", undefined]);
    assert.deepEqual(await chosen(config, { here: "here", project: "named" }), ["here", "here", undefined]);
    assert.deepEqual(await chosen(config, { project: "named" }), ["named", "mitt.json", undefined]);
    assert.deepEqual(await chosen(config, {}), ["mine", "config", undefined]);
    assert.deepEqual(await chosen({}, {}), ["coding", "default", undefined]);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ kit: "named" }));
    assert.equal((await loadProject(root)).kit.kit.id, "named");
    assert.equal((await loadProject(root, { settings: { kit: "here" }, session: { kit: "session" } })).kit.kit.id, "session");
  });

  test("one that is gone or broken doesn't stop the work: coding takes its place, and says why", async (t) => {
    await place(t, { mine: under("kits/broken", { "kit.json": "{}" }) });
    const gone = await chooseKit({}, { session: "gone" });
    assert.deepEqual([gone.kit.id, gone.set], ["coding", "session"]);
    assert.match(gone.problem!, /no kit called "gone"\. Coding is used instead/);
    const broken = await chooseKit({ kit: "broken" });
    assert.equal(broken.kit.id, "coding");
    assert.match(broken.problem!, /"broken" can't be used: [\s\S]*Coding is used instead/);
  });

  test("a person's kit takes the place of Mitt's of that name, and one that breaks falls back to Mitt's", async (t) => {
    const { mine } = await place(t, { mine: under("kits/coding", kitFiles({ title: "Mine" })) });
    assert.equal((await chooseKit({})).kit.title, "Mine");
    await writeFile(join(mine, "kits", "coding", "kit.json"), "{");
    const { kit, problem } = await chooseKit({});
    assert.deepEqual([kit.title, kit.origin], ["Coding", "built-in"]);
    assert.match(problem!, /"coding" can't be used/);
  });
});

describe("what a kit brings", () => {
  test("is there under its own names while the kit is in use, with its folders written out", async (t) => {
    const { mine, root } = await place(t, { mine: under("kits/film", filled) });
    const folder = join(mine, "kits", "film");
    const { catalogue, config } = await loadProject(root, { settings: { kit: "film" } });
    const summary = summarise(catalogue);
    assert.deepEqual(summary.commands.map(({ name }) => name).sort(), ["cut", "grain", "ship"]);
    assert.equal(catalogue.commands.find(({ name }) => name === "cut")!.body, `Run ${folder}/cut.mjs.\n`);
    const skill = catalogue.skills.find(({ name }) => name === "grain")!;
    assert.equal(skill.content, `Base directory for this skill: ${folder}/skills/grain\n\nRun ${folder}/skills/grain/grain.mjs, or ${folder}/cut.mjs.\n`);
    assert.deepEqual(catalogue.agents.map(({ name }) => name).sort(), ["critic", "explorer"]);
    assert.deepEqual(catalogue.mcp[0]!.stdio, { command: "node", args: [`${folder}/reels.mjs`], env: {} });
    const { hooks } = await loadHooks(root, hookSources(catalogue));
    assert.deepEqual(hooks.map(({ command, origin, kit }) => [command, origin, kit]), [[`node ${folder}/after.mjs`, "user", "film"]]);
    // The person's, so nothing waits for them, and the agent may read the skill's files where they are.
    assert.deepEqual(mcpTrustItems(catalogue), []);
    assert.deepEqual(config.skillFolders, [`${folder}/skills/grain`]);

    const other = await loadProject(root);
    assert.ok(!JSON.stringify(other.catalogue).includes(folder), "another kit has none of it");
  });

  test("gives way to the person's and the project's of the same name, and can be switched off by it", async (t) => {
    const { root } = await place(t, {
      mine: { ...under("kits/film", filled), "agents/critic.md": "---\nname: critic\ndescription: Mine\n---\nMine.\n" },
      project: { ".mitt/commands/ship.md": "Ship the project.\n", ".mcp.json": JSON.stringify({ mcpServers: { reels: { command: "theirs" } } }) },
    });
    const { catalogue } = await loadProject(root, { settings: { kit: "film" } });
    assert.equal(catalogue.commands.find(({ name }) => name === "ship")!.body, "Ship the project.\n");
    assert.equal(catalogue.agents.find(({ name }) => name === "critic")!.description, "Mine");
    // A server runs a program: a project can't put its own in the place of the kit's.
    assert.deepEqual(catalogue.mcp.map(({ name, kit }) => [name, kit]), [["reels", "film"]]);
    const off = await loadProject(root, { settings: { kit: "film", off: { commands: ["cut"], servers: ["reels"] } } });
    assert.ok(!off.catalogue.commands.some(({ name }) => name === "cut"));
    assert.ok(off.catalogue.mcp.every(({ kit }) => kit === undefined));
  });

  test("its settings count only where neither the person nor the project says anything", async (t) => {
    const { mine, root } = await place(t, { mine: under("kits/film", filled) });
    const cut = `node ${join(mine, "kits", "film")}/cut.mjs a.mov`;
    const settings = { kit: "film" };
    const decide = async (line: string, config?: object, project?: object) => {
      await writeFile(join(mine, "config.json"), JSON.stringify(config ?? {}));
      await writeFile(join(root, "mitt.json"), JSON.stringify(project ?? {}));
      return bashDecision((await loadProject(root, { settings })).config, line, root);
    };
    // The kit is in the folder of the person's keys, and only its skills are open to a command.
    assert.equal(await decide(cut), "ask");
    const listed = join(dirname(root), "film");
    await write(listed, filled);
    const line = `node ${listed}/cut.mjs a.mov`;
    const kits = { kits: [listed] };
    await rm(join(mine, "kits"), { recursive: true });
    assert.equal(await decide(line, kits), "allow");
    assert.equal(await decide(`${line} && rm a.mov`, kits), "ask", "each command of a line is decided on its own");
    assert.equal(await decide(line, { ...kits, permission: { bash: { "node *": "deny" } } }), "deny", "a rule of theirs decides, however short");
    assert.equal(await decide(line, { ...kits, permission: { bash: { "*": "ask" } } }), "ask");
    assert.equal(await decide(line, { ...kits, permission: { bash: "ask" } }), "ask");
    assert.equal(await decide(line, kits, { permission: { bash: { "node *": "ask" } } }), "ask");
    assert.equal(await decide("ffmpeg -i a.mov b.mov", { ...kits, permission: { bash: { "ffmpeg *": "allow" } } }), "allow");

    await writeFile(join(mine, "config.json"), JSON.stringify({ ...kits, web: { allow: ["mine.test"] }, checks: { cut: "mine" } }));
    const { config } = await loadProject(root, { settings });
    assert.deepEqual(config.web!.allow, ["mine.test", "film.test"]);
    assert.deepEqual(config.checks, { cut: "mine" });
    assert.match(bashFloor(config, "ffmpeg -i a.mov b.mov", root)!, /the kit's rule "ffmpeg \*" asks for it/);
    assert.deepEqual(suggestAllowed(config, "ffmpeg -i a.mov b.mov", root), ["ffmpeg *"]);
  });

  test("the tools it goes without aren't there, whatever the project's checks", async (t) => {
    const { root } = await place(t, { mine: under("kits/quiet", kitFiles({ tools: { off: ["shell", "checks", "web", "vision", "explorer"] } })), project: { "mitt.json": JSON.stringify({ checks: { test: "true" } }) } });
    const names = async (kit?: string) => {
      const { config, catalogue, kit: { kit: { off } } } = await loadProject(root, { settings: kit ? { kit } : {}, trusted: new Set() });
      const places = new Places(await Workspace.open(root), []);
      const viewer = new ImageViewer(async () => "image");
      return { tools: mittTools({ places, config: { ...config, web: { ...config.web, allow: ["film.test"] } }, redact: (text) => text, viewer, off }).map(({ name }) => name), agents: catalogue.agents.length };
    };
    assert.deepEqual(await names("quiet"), { tools: ["read_file", "list", "grep", "write_file", "edit_file"], agents: 0 });
    const coding = await names();
    assert.ok(["bash", "view_image", "web_fetch"].every((name) => coding.tools.includes(name)) && coding.agents === 1, coding.tools.join(" "));
  });
});

describe("a kit kept where the agent works", () => {
  test("waits for the person like anything else in the project, and is the person's in any other", async (t) => {
    const { dir, mine, root } = await place(t, { project: under("kits/film", filled) });
    const folder = join(root, "kits", "film");
    await write(mine, { "config.json": JSON.stringify({ kits: [folder] }) });
    const settings = { kit: "film" };
    const { catalogue, config, kit } = await loadProject(root, { settings });
    assert.equal(kit.kit.role, `You cut film with ${folder}/cut.mjs.`, "it can still be tried out");
    assert.deepEqual(mcpTrustItems(catalogue).map(({ title, onlyHere }) => [title, onlyHere]), [["reels", true]]);
    assert.ok(hooksTrustItem(await loadHooks(root, hookSources(catalogue)))?.onlyHere, "its hooks wait too, and run on this computer as well");
    assert.equal(bashDecision(config, `node ${folder}/cut.mjs a.mov`, root), "ask");
    assert.deepEqual([config.web?.allow, config.checks, config.skillFolders], [undefined, {}, []]);
    assert.equal(config.kitCommands!["ffmpeg *"], "ask", "what it wants asked is still asked");

    const elsewhere = join(dir, "elsewhere");
    await mkdir(elsewhere);
    const there = await loadProject(elsewhere, { settings });
    assert.deepEqual([mcpTrustItems(there.catalogue).length, bashDecision(there.config, `node ${folder}/cut.mjs a.mov`, elsewhere)], [0, "allow"]);
  });

  test("and so does one the project is inside of, or only links to", async (t) => {
    const { dir, mine, root } = await place(t, { project: under("real/film", filled) });
    await symlink(join(root, "real", "film"), join(dir, "film"));
    await write(mine, { "config.json": JSON.stringify({ kits: [join(dir, "film")] }) });
    assert.equal(mcpTrustItems((await loadProject(root, { settings: { kit: "film" } })).catalogue).length, 1);
    const inner = join(root, "real", "film", "skills");
    assert.equal(mcpTrustItems((await loadProject(inner, { settings: { kit: "film" } })).catalogue).length, 1);
  });
});

describe("the prompt", () => {
  const of = async (t: TestContext, id: string, more: Parameters<typeof mittPrompt>[3] = {}) => {
    const { root } = await place(t);
    const { kit: { kit }, config } = await loadProject(root, { settings: { kit: id } });
    return mittPrompt(await Workspace.open(root), config, "build", { kit: { role: kit.role, off: kit.off, needs: await lookForNeeds(kit.needs) }, ...more });
  };

  test("tells the agent what its kit does, between what is true of any work", async (t) => {
    const coding = await of(t, "coding");
    assert.match(coding, /^You are Mitt, an agent [^\n]*\n\nYou are a coding agent\.[\s\S]*Before you act on a request:[\s\S]*In any work:/);
    assert.match(coding, /Never commit, push/);
    assert.doesNotMatch(coding, /Programs this work uses/);
    const modelling = await of(t, "3d-modelling");
    assert.match(modelling, /You make 3D models/);
    assert.doesNotMatch(modelling, /coding agent|run_checks/);
    assert.match(modelling, /- node \(building[^)]*\): \/[^\n]+\n- blender \([^)]*\): /);
  });

  test("doesn't speak of tools the kit goes without", async (t) => {
    const { root } = await place(t);
    const ws = await Workspace.open(root);
    const prompt = await mittPrompt(ws, {}, "build", { kit: { role: "You write.", off: ["vision", "shell"], needs: [] }, browser: true, explorer: false });
    assert.doesNotMatch(prompt, /view_image shows|with bash|explorer|Screenshots:/);
    assert.match(prompt, /browser_screenshot/);
  });
});

describe("kits from a client", () => {
  const Film = { mine: under("kits/film", filled) };
  const byId = ({ kits }: KitList, id: string) => kits.find((kit) => kit.id === id);

  test("kits.list says what there is, what each brings and needs, and which is in use and why", async (t) => {
    const { api, mine } = await scene(t, { mine: { ...Film.mine, ...under("kits/broken", { "kit.json": "{}" }) }, project: { "mitt.json": JSON.stringify({ kit: "film" }) } });
    const everywhere = await api.call<KitList>("kits.list");
    assert.deepEqual(everywhere.kits.map(({ id }) => id), ["coding", "3d-modelling", "research", "broken", "film"]);
    assert.deepEqual([everywhere.current, everywhere.set], ["coding", "default"]);
    assert.match(byId(everywhere, "broken")!.problem!, /title/);
    assert.deepEqual(byId(everywhere, "film"), {
      id: "film", title: "Film", description: "Cuts film", icon: "film", color: "orange", origin: "user", path: join(mine, "kits", "film"),
      starters: ["Cut the rushes"], off: ["lsp"],
      has: { skills: 1, commands: 2, agents: 1, hooks: 1, servers: 1 },
      needs: [
        { command: "node", for: "cutting", optional: false, found: true },
        { command: "no-such-program", for: "grain", optional: true, install: "https://film.test/get", found: false },
      ],
    });
    const here = await api.call<KitList>("kits.list", { projectId: "shop" });
    assert.deepEqual([here.current, here.set], ["film", "mitt.json"]);
  });

  test("kits.use chooses one for a project or for all, and null goes back", async (t) => {
    const { api, config } = await scene(t, { ...Film, config: { model: "a/b" } });
    const now = async (method: string, params: object) => {
      const { current, set } = await api.call<KitList>(method, params);
      return [current, set];
    };
    assert.deepEqual(await now("kits.use", { projectId: "shop", kit: "3d-modelling" }), ["3d-modelling", "here"]);
    assert.deepEqual(await now("kits.list", { projectId: "other" }), ["coding", "default"]);
    assert.deepEqual(await now("kits.use", { kit: "film" }), ["film", "config"]);
    assert.equal((await config()).kit, "film");
    assert.deepEqual(await now("kits.list", { projectId: "shop" }), ["3d-modelling", "here"]);
    assert.deepEqual(await now("kits.use", { projectId: "shop", kit: null }), ["film", "config"]);
    assert.deepEqual(await now("kits.use", { kit: null }), ["coding", "default"]);
    assert.deepEqual(await config(), { version: ConfigDocument.latest, model: "a/b" });
    assert.ok(api.refreshed.length > 0, "the projects' summaries are made again");
    await assert.rejects(api.call("kits.use", { kit: "gone" }), refusal(/no kit called "gone"/));
  });

  test("one that can't be used can't be chosen", async (t) => {
    const { api } = await scene(t, { mine: under("kits/broken", { "kit.json": "{}" }) });
    await assert.rejects(api.call("kits.use", { projectId: "shop", kit: "broken" }), refusal(/can't be used/));
  });

  test("kits.add lists a folder where it is; kits.remove takes it off the list, or puts it away", async (t) => {
    const { dir, mine, api, config } = await scene(t, Film);
    const poems = join(dir, "poems");
    await write(poems, kitFiles({ title: "Poems" }));
    const added = await api.call<KitList>("kits.add", { path: `${poems}/` });
    assert.equal(byId(added, "poems")!.path, poems);
    assert.deepEqual((await config()).kits, [poems]);
    await assert.rejects(api.call("kits.add", { path: poems }), refusal(/already one of your kits/));
    await cp(poems, join(dir, "more", "film"), { recursive: true });
    await assert.rejects(api.call("kits.add", { path: join(dir, "more", "film") }), refusal(/already have a kit called film/));
    await assert.rejects(api.call("kits.add", { path: "poems" }), refusal(/full path/));
    await assert.rejects(api.call("kits.add", { path: dir }), refusal(/no kit\.json/));

    await api.call("kits.use", { kit: "poems" });
    const removed = await api.call<KitList>("kits.remove", { id: "poems" });
    assert.deepEqual([byId(removed, "poems"), removed.current, removed.problem], [undefined, "coding", undefined]);
    assert.deepEqual(await config(), { version: ConfigDocument.latest }, "neither listed nor in use");
    assert.deepEqual((await readdir(poems)).sort(), ["ROLE.md", "kit.json"], "the folder is the person's, and stays");

    assert.equal(byId(await api.call<KitList>("kits.remove", { id: "film" }), "film"), undefined);
    const [away] = await readdir(join(mine, "removed"));
    assert.match(away!, /film$/);
    await assert.rejects(api.call("kits.remove", { id: "coding" }), refusal(/comes with Mitt/));
    await assert.rejects(api.call("kits.remove", { id: "gone" }), missing);
  });

  test("the setup shows a kit's parts as its own, which can be switched off but not changed", async (t) => {
    const { api } = await scene(t, Film);
    await api.call("kits.use", { projectId: "shop", kit: "film" });
    const { commands, skills, servers, hooks } = await api.call<Setup>("setup.get", { projectId: "shop" });
    const cut = commands.find(({ name }) => name === "cut")!;
    assert.deepEqual([cut.kit, cut.origin, cut.editable, cut.on], ["film", "user", false, true]);
    assert.deepEqual([skills.find(({ name }) => name === "grain")!.kit, servers[0]!.kit, hooks[0]!.kit], ["film", "film", "film"]);
    assert.ok(!(await api.call<Setup>("setup.get")).commands.some(({ kit }) => kit === "film"), "only where it is in use");
    await assert.rejects(api.call("setup.remove", { projectId: "shop", id: cut.id }), refusal(/comes with the kit film/));
    const off = await api.call<Setup>("setup.toggle", { projectId: "shop", id: cut.id, on: false });
    assert.equal(off.commands.find(({ name }) => name === "cut")!.on, false);
  });

  test("permissions.get lists a kit's rules, which aren't there to take away", async (t) => {
    const { api, mine } = await scene(t, Film);
    await api.call("kits.use", { projectId: "shop", kit: "film" });
    const { commands } = await api.call<PermissionsView>("permissions.get", { projectId: "shop" });
    assert.deepEqual(commands, [
      { pattern: `node ${join(mine, "kits", "film")}/cut.mjs *`, decision: "allow", from: "kit", removable: false },
      { pattern: "ffmpeg *", decision: "ask", from: "kit", removable: false },
    ]);
  });
});
