#!/usr/bin/env node
// Until 26 December 2026 Mitt was called Leather. This brings what Leather
// kept on this computer over to Mitt: your config, your sessions and their
// history. It only ever copies: Leather's own folders stay as they are, so
// going back is running Leather again.
//
//   node scripts/from-leather.mjs           says what it would bring over
//   node scripts/from-leather.mjs --copy    brings it over
//
// It is for one move, of the formats Leather had on its last day. Mitt begins
// with those formats, so its own migrations (`mitt migrate`) take the copies
// from there.

import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const configs = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const datas = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
const leather = { config: join(configs, "leather"), data: join(datas, "leather") };
const mitt = { config: join(configs, "mitt"), data: join(datas, "mitt") };

/** Of a daemon's home, what is worth bringing. Its token, lock, log and address belong to the daemon that made them. */
const DAEMON_PARTS = ["data", "history", join("plugins", "checkpoints"), join("plugins", "uploads"), join("plugins", "outputs"), join("plugins", "browser")];

const exists = (path) => stat(path).then(() => true, () => false);
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const tilde = (path) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);

/** Leather's own migrations, which all ran if its data is in the last format it had. */
const LAST_FORMAT = ["transcripts-v2", "projects-into-daemon"];

class Stop extends Error {}

/** What there is to bring, or a `Stop` that says why nothing can be. */
async function look() {
  if (!(await exists(leather.config)) && !(await exists(leather.data))) throw new Stop("There is nothing of Leather's on this computer.");
  for (const folder of [mitt.config, mitt.data]) {
    const inside = await readdir(folder).catch(() => []);
    if (inside.length) throw new Stop(`Mitt already keeps something in ${tilde(folder)}. This only fills an empty Mitt, it never merges two: move that folder aside first.`);
  }
  const pid = await json(join(leather.data, "daemon", "daemon.json")).then((info) => info.pid, () => undefined);
  if (pid && alive(pid)) throw new Stop("Leather's daemon is running, and still writing what this would copy. Stop it first: leather daemon stop");
  if (await exists(join(leather.data, "daemon", "data"))) {
    const ledger = await json(join(leather.data, "daemon", "migrations.json")).catch(() => ({}));
    const ran = new Set((ledger.owners?.app?.applied ?? []).map((migration) => migration.id));
    if (!LAST_FORMAT.every((id) => ran.has(id))) throw new Stop("Leather's data is in an older format than it had at the end. Start the latest Leather once, which brings it up to date: leather daemon start");
  }
  const worktrees = await worktreesOf(join(leather.data, "daemon", "plugins", "worktrees"));
  if (worktrees.length) {
    throw new Stop(`These sessions have a git worktree of their own, which can't be in two places. Merge or remove them in Leather first:\n${worktrees.map((path) => `  ${tilde(path)}`).join("\n")}`);
  }
  const store = await json(join(leather.data, "daemon", "data", "foundry.json")).catch(() => ({}));
  const roots = [...new Set((store.agents ?? []).map((agent) => agent.context?.root).filter((root) => typeof root === "string"))];
  return { config: await exists(leather.config), sessions: store.conversations?.length ?? 0, projects: roots, renames: await projectFiles(roots) };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** The worktree folders under the plugin's home: `<project>/<thread>/`, each beside its record. */
async function worktreesOf(home) {
  const found = [];
  for (const project of await readdir(home, { withFileTypes: true }).catch(() => [])) {
    if (!project.isDirectory()) continue;
    for (const entry of await readdir(join(home, project.name), { withFileTypes: true })) {
      if (entry.isDirectory()) found.push(join(home, project.name, entry.name));
    }
  }
  return found;
}

/** A project's own settings, under the names Mitt reads: only where the project has none under them yet. */
async function projectFiles(roots) {
  const renames = [];
  for (const root of roots) {
    for (const [from, to] of [["leather.json", "mitt.json"], [".leather", ".mitt"]]) {
      if ((await exists(join(root, from))) && !(await exists(join(root, to)))) renames.push([join(root, from), join(root, to)]);
    }
  }
  return renames;
}

async function copy({ renames }) {
  // Everything is made beside its place and moved there whole, so a copy that stops half way leaves Mitt empty.
  const made = [];
  try {
    if (await exists(leather.config)) {
      const next = `${mitt.config}.next`;
      made.push([next, mitt.config]);
      await cp(leather.config, next, { recursive: true, preserveTimestamps: true });
    }
    if (await exists(join(leather.data, "daemon", "data"))) {
      const next = `${mitt.data}.next`;
      made.push([next, mitt.data]);
      await mkdir(next, { recursive: true, mode: 0o700 });
      if (await exists(join(leather.data, "models"))) await cp(join(leather.data, "models"), join(next, "models"), { recursive: true });
      for (const part of DAEMON_PARTS) {
        const from = join(leather.data, "daemon", part);
        if (await exists(from)) await cp(from, join(next, "daemon", part), { recursive: true, preserveTimestamps: true });
      }
      await renameInside(join(next, "daemon"));
    }
    for (const [next, place] of made) await rename(next, place);
  } catch (error) {
    for (const [next] of made) await rm(next, { recursive: true, force: true });
    throw error;
  }
  for (const [from, to] of renames) await cp(from, to, { recursive: true });
}

/** The old name where the data uses it as an identity. What people and models wrote stays as they wrote it. */
async function renameInside(daemon) {
  const source = (value) => (value === "leather:person" ? "mitt:person" : value);
  const route = (value) => (value === "leather" ? "coder" : value);

  const store = join(daemon, "data", "foundry.json");
  if (await exists(store)) {
    const data = await json(store);
    for (const list of ["agents", "approvals", "events", "subscriptions", "activations"]) {
      for (const item of data[list] ?? []) if (item.definitionId) item.definitionId = route(item.definitionId);
    }
    for (const item of data.events ?? []) if (item.event?.source) item.event.source = source(item.event.source);
    await write(store, `${JSON.stringify(data, null, 2)}\n`);
  }

  await eachLine(join(daemon, "history", "runs.jsonl"), (run) => ({ ...run, agent: route(run.agent) }));
  await eachLine(join(daemon, "history", "events.jsonl"), (event) => {
    const { data } = event;
    return {
      ...event,
      ...(event.type ? { type: event.type.replace(/^leather\./, "mitt.") } : {}),
      ...(event.agent ? { agent: route(event.agent) } : {}),
      ...(data && typeof data === "object" && !Array.isArray(data)
        ? { data: { ...data, ...(data.definitionId ? { definitionId: route(data.definitionId) } : {}), ...(data.source ? { source: source(data.source) } : {}) } }
        : {}),
    };
  });

  // What the harness itself says in a conversation is a user message in tags, which is how the page tells it from yours.
  const transcripts = join(daemon, "data", "transcripts");
  for (const name of await readdir(transcripts).catch(() => [])) {
    if (!name.endsWith(".messages.jsonl")) continue;
    await eachLine(join(transcripts, name), (message) => {
      if (message.sender !== "user" || typeof message.text !== "string" || !message.text.includes("<leather-note ")) return message;
      return { ...message, text: message.text.replace(/<leather-note (kind="[^"]*">[\s\S]*?)<\/leather-note>/g, "<mitt-note $1</mitt-note>") };
    });
  }

  // The snapshots around each turn are kept from git's clean-up by refs under the program's name.
  const checkpoints = join(daemon, "plugins", "checkpoints");
  for (const project of await readdir(checkpoints).catch(() => [])) {
    const dir = join(checkpoints, project, "git");
    if (!(await exists(dir))) continue;
    const git = (args, input) => execFileSync("git", [`--git-dir=${dir}`, ...args], { encoding: "utf8", ...(input === undefined ? {} : { input }) });
    const refs = git(["for-each-ref", "--format=%(refname) %(objectname)", "refs/leather/"]).split("\n").filter(Boolean).map((line) => line.split(" "));
    if (refs.length === 0) continue;
    git(["update-ref", "--stdin"], refs.map(([name, commit]) => `create ${name.replace("refs/leather/", "refs/mitt/")} ${commit}\ndelete ${name} ${commit}\n`).join(""));
  }
}

/** Rewrites a file of JSON lines. A line that can't be read stays as it is: so does the reader's way with it. */
async function eachLine(file, change) {
  if (!(await exists(file))) return;
  const lines = (await readFile(file, "utf8")).split("\n");
  await write(
    file,
    lines
      .map((line) => {
        if (!line) return line;
        try {
          return JSON.stringify(change(JSON.parse(line)));
        } catch {
          return line;
        }
      })
      .join("\n"),
  );
}

async function write(file, text) {
  const { mode } = await stat(file);
  await writeFile(`${file}.tmp`, text, { mode });
  await rename(`${file}.tmp`, file);
}

try {
  const found = await look();
  const go = process.argv.includes("--copy");
  if (go) await copy(found);
  const lines = [
    ...(found.config ? [`your config       ${tilde(leather.config)} → ${tilde(mitt.config)}`] : []),
    ...(found.sessions ? [`${String(found.sessions).padEnd(3)} sessions      in ${found.projects.length} projects: ${tilde(leather.data)} → ${tilde(mitt.data)}`] : []),
    ...found.renames.map(([from, to]) => `project settings  ${tilde(from)} → ${tilde(to)}`),
  ];
  console.log(`${go ? "Copied:" : "This would copy:"}\n${lines.map((line) => `  ${line}`).join("\n")}\n${go ? "Leather's folders are as they were." : "Nothing has changed yet: add --copy to do it."}`);
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
