import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./from-leather.mjs", import.meta.url));
const homes = [];
let home;
let project;

const put = async (path, content, mode) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content), { mode });
};
const lines = (items) => items.map((item) => `${JSON.stringify(item)}\n`).join("");
const read = async (...parts) => JSON.parse(await readFile(join(home, ...parts), "utf8"));
const readLines = async (...parts) => (await readFile(join(home, ...parts), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const there = (...parts) => access(join(home, ...parts)).then(() => true, () => false);
const run = (...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
  return { status, text: stdout + stderr };
};

const OLD = join(".local", "share", "leather");
const NEW = join(".local", "share", "mitt");

/** A home with everything Leather kept that has its name in it. */
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "mitt-from-leather-"));
  homes.push(home);
  project = join(home, "work", "app");
  await put(join(home, ".config", "leather", "config.json"), { version: 1, model: "some/model" }, 0o600);
  await put(join(project, "leather.json"), { checks: ["pnpm test"] });
  await put(join(home, OLD, "daemon", "migrations.json"), { version: 1, owners: { app: { applied: [{ id: "transcripts-v2", at: "2026-12-25" }, { id: "projects-into-daemon", at: "2026-12-25" }] } } });
  await put(join(home, OLD, "daemon", "token"), "leather's own");
  await put(join(home, OLD, "daemon", "daemon.json"), { app: "leather", pid: 2 ** 30, url: "http://127.0.0.1:1" });
  await put(join(home, OLD, "models", "list.json"), { models: [] });
  await put(join(home, OLD, "daemon", "data", "foundry.json"), {
    version: 1,
    agents: [{ id: "project-a", definitionId: "leather", name: "leather things", context: { root: project } }],
    conversations: [{ id: "c1", agentId: "project-a", title: "about leather" }],
    approvals: [{ id: "p1", definitionId: "leather", toolInput: { command: "leather --help" } }],
    events: [{ id: "e1", definitionId: "leather", event: { source: "leather:person" } }],
  });
  await put(join(home, OLD, "daemon", "data", "transcripts", "c1.json"), { version: 2, turns: 1 });
  await put(
    join(home, OLD, "daemon", "data", "transcripts", "c1.messages.jsonl"),
    `${lines([
      { sender: "user", text: "why is it called leather? <b>leather</b>" },
      { sender: "agent", text: 'It wraps notes in <leather-note kind="checks">…</leather-note>.' },
      { sender: "user", text: '<leather-note kind="checks">\nleather.json says: 2 failed\n</leather-note>' },
    ])}{"cut off by a cra`,
  );
  await put(join(home, OLD, "daemon", "history", "runs.jsonl"), lines([{ id: "r1", agent: "leather", input: { message: "leather" } }]));
  await put(
    join(home, OLD, "daemon", "history", "events.jsonl"),
    lines([
      { type: "leather.kit.problem", agent: "leather", data: { definitionId: "leather", source: "leather:person" } },
      { type: "tool_use", agent: "leather", data: { input: { command: "leather --help" } } },
    ]),
  );
});
after(() => Promise.all(homes.map((path) => rm(path, { recursive: true, force: true }))));

test("without --copy it says what it would bring over, and changes nothing", async () => {
  const { status, text } = run();
  assert.equal(status, 0, text);
  assert.match(text, /This would copy:[\s\S]*your config[\s\S]*1 +sessions[\s\S]*leather\.json[\s\S]*Nothing has changed yet/);
  assert.equal(await there(".config", "mitt"), false);
  assert.equal(await there(NEW), false);
});

test("everything arrives under Mitt's names; what people and models wrote stays as they wrote it", async () => {
  const { status, text } = run("--copy");
  assert.equal(status, 0, text);

  assert.deepEqual(await read(".config", "mitt", "config.json"), { version: 1, model: "some/model" });
  assert.equal((await stat(join(home, ".config", "mitt", "config.json"))).mode & 0o777, 0o600, "a file with keys stays readable by its owner only");
  assert.deepEqual(await read("work", "app", "mitt.json"), { checks: ["pnpm test"] });

  const store = await read(NEW, "daemon", "data", "foundry.json");
  assert.equal(store.agents[0].definitionId, "coder");
  assert.equal(store.agents[0].name, "leather things");
  assert.equal(store.approvals[0].definitionId, "coder");
  assert.equal(store.approvals[0].toolInput.command, "leather --help");
  assert.deepEqual(store.events[0], { id: "e1", definitionId: "coder", event: { source: "mitt:person" } });
  assert.equal(store.conversations[0].title, "about leather");

  const transcript = await readFile(join(home, NEW, "daemon", "data", "transcripts", "c1.messages.jsonl"), "utf8");
  const [asked, answered, note] = transcript.split("\n").slice(0, 3).map((line) => JSON.parse(line).text);
  assert.equal(asked, "why is it called leather? <b>leather</b>");
  assert.equal(answered, 'It wraps notes in <leather-note kind="checks">…</leather-note>.');
  assert.equal(note, '<mitt-note kind="checks">\nleather.json says: 2 failed\n</mitt-note>');
  assert.ok(transcript.endsWith('{"cut off by a cra'), "a line a crash cut off is left for the reader to skip");

  assert.deepEqual(await readLines(NEW, "daemon", "history", "runs.jsonl"), [{ id: "r1", agent: "coder", input: { message: "leather" } }]);
  assert.deepEqual(await readLines(NEW, "daemon", "history", "events.jsonl"), [
    { type: "mitt.kit.problem", agent: "coder", data: { definitionId: "coder", source: "mitt:person" } },
    { type: "tool_use", agent: "coder", data: { input: { command: "leather --help" } } },
  ]);

  // The daemon that made these is another one, and Mitt keeps a ledger of its own.
  assert.deepEqual((await readdir(join(home, NEW, "daemon"))).sort(), ["data", "history"]);
  assert.deepEqual((await read(OLD, "daemon", "data", "foundry.json")).agents[0].definitionId, "leather", "Leather's own data is as it was");
  assert.equal(await there("work", "app", "leather.json"), true);
});

test("the snapshots around each turn keep their refs, under the new name", async () => {
  const git = (dir, ...args) => execFileSync("git", [`--git-dir=${dir}`, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
  const old = join(home, OLD, "daemon", "plugins", "checkpoints", "aaaa", "git");
  await mkdir(old, { recursive: true });
  git(old, "init", "--quiet", "--bare");
  const commit = git(old, "commit-tree", "-m", "before", git(old, "hash-object", "-t", "tree", "-w", "/dev/null"));
  git(old, "update-ref", "refs/leather/turns/run-1/before", commit);

  assert.equal(run("--copy").status, 0);
  const copied = join(home, NEW, "daemon", "plugins", "checkpoints", "aaaa", "git");
  assert.equal(git(copied, "for-each-ref", "--format=%(refname) %(objectname)"), `refs/mitt/turns/run-1/before ${commit}`);
  assert.equal(git(old, "for-each-ref", "--format=%(refname)"), "refs/leather/turns/run-1/before");
});

test("it copies nothing over what Mitt already has", async () => {
  await put(join(home, ".config", "mitt", "config.json"), { version: 1 });
  const { status, text } = run("--copy");
  assert.equal(status, 1);
  assert.match(text, /Mitt already keeps something in ~\/\.config\/mitt/);
  assert.equal(await there(NEW), false);
});

test("it waits for a Leather that is still running, for one in an older format, and for worktrees to be finished", async () => {
  await put(join(home, OLD, "daemon", "daemon.json"), { app: "leather", pid: process.pid });
  assert.match(run("--copy").text, /Leather's daemon is running/);
  await rm(join(home, OLD, "daemon", "daemon.json"));

  await mkdir(join(home, OLD, "daemon", "plugins", "worktrees", "aaaa", "thread-1"), { recursive: true });
  assert.match(run("--copy").text, /git worktree of their own[\s\S]*thread-1/);
  await rm(join(home, OLD, "daemon", "plugins", "worktrees"), { recursive: true });

  await put(join(home, OLD, "daemon", "migrations.json"), { version: 1, owners: { app: { applied: [{ id: "transcripts-v2", at: "2026-12-25" }] } } });
  assert.match(run("--copy").text, /Start the latest Leather once/);
  assert.equal(await there(NEW), false);
});

test("a computer that never had Leather has nothing to bring over", async () => {
  await rm(join(home, OLD), { recursive: true });
  await rm(join(home, ".config", "leather"), { recursive: true });
  const { status, text } = run("--copy");
  assert.equal(status, 1);
  assert.match(text, /nothing of Leather's/);
});
