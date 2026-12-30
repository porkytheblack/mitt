/**
 * Mitt driven by others, end to end and offline: by another agent through
 * `mitt mcp`, by a program through `mitt-agent/client`, here and on another
 * computer, which is this one by its address. The daemon and its runs are
 * real, their models scripted. Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { SessionState } from "../src/client/index.js";
import { asPerson, asTyped, type ResultsEvent, type ReviewEvent } from "../src/protocol.js";
import { MITT, stage } from "./fixtures/stage.js";

const on = await stage("driving");
const { project, cli, check } = on;

const { DaemonClient, daemonPaths } = await import("mitt-daemon/client");
const { connect } = await import("../src/client/index.js");
const { runDaemon } = await import("../src/daemon/launch.js");
const { updateUserConfig } = await import("../src/project/user-config.js");
const { daemonHome } = await import("../src/state/paths.js");
const { driver } = await import("./fixtures/driver.js");

// The script of a turn that starts by itself, with a message that came too late for the last one.
process.env.MITT_DEMO_SCRIPT = "waits";
let daemon = await runDaemon();
let client = new DaemonClient(daemon.url, daemon.token);
const restart = async () => {
  await daemon.stop();
  daemon = await runDaemon();
  client = new DaemonClient(daemon.url, daemon.token);
};

/** An agent with `mitt mcp` in the project, for as long as `body` takes. */
const driven = async (demo: string, args: ReadonlyArray<string>, body: (agent: Awaited<ReturnType<typeof driver>>) => Promise<void>) => {
  const agent = await driver({ demo, cwd: project, args });
  try {
    await body(agent);
  } finally {
    await agent.close();
  }
};
/** A program, whose sessions run a script. */
const program = (demo: string, approve = false) => connect({ name: "a script", approve, context: { demo } });
/** What the person answers, on Mitt's page. */
const personSays = (decision: "approve" | "deny", { approvals }: SessionState) => client.foundry.resolveApproval(approvals[0]!.id, decision);
const isThere = (path: string) => access(path).then(() => true, () => false);
/** Until the turn has what was sent into it. An answer it waits for reaches it sooner. */
const reaches = async ({ run }: SessionState) => {
  for await (const { type } of client.runEvents(run!.id)) if (type === "agent.event_received") return;
};

try {
  await check("another agent gives Mitt work, waits for it, and gets what is handed over", async () => {
    await driven("deliver", [], async (agent) => {
      const { tools } = await agent.client.listTools();
      assert.deepEqual(tools.map(({ name }) => name), ["mitt_projects", "mitt_start", "mitt_send", "mitt_wait", "mitt_read", "mitt_output", "mitt_stop"]);
      assert.deepEqual((tools[1]!.inputSchema.properties!.mode as { enum: unknown }).enum, ["build", "plan"]);

      const id = await agent.start("Count the lines.\nThen tell me.");
      const told = await agent.use("mitt_wait", { session: id });
      assert.match(told, new RegExp(`^Session "${id}", "Count the lines\\. Then tell me\\.", in "${project}": its turn is done\\.`));
      assert.match(told, /- "lines": JSON, 29 bytes, "The numbers", \{"src":24,"test":13\}\n- "lines\.svg": a file, \d+ bytes, "Lines by folder"\n- "lines\.md": a file, 73 bytes, "Lines of code", with the note "Counted without blank lines\."/);
      assert.match(told, /in its own words and not your user's:\nCounted the lines: a note, a chart and the numbers are handed over\.$/);

      assert.match(await agent.use("mitt_output", { session: id, result: "lines" }), /version 1\. All that follows is what is in it:\n\n\{\n {2}"src": 24,\n {2}"test": 13\n\}/);
      const note = await readFile(join(project, "notes", "lines.md"), "utf8");
      for (const name of ["lines.md", "lines (2).md"]) {
        assert.ok((await agent.use("mitt_output", { session: id, result: "lines.md", folder: "for me" })).endsWith(join(project, "for me", name)));
        assert.equal(await readFile(join(project, "for me", name), "utf8"), note);
      }
      assert.match(await agent.refused("mitt_output", { session: id, result: "lines.md", folder: ".git/hooks" }), /Nothing is saved in \.git\/hooks/);
      assert.match(await agent.refused("mitt_output", { session: id, result: "lines.md", folder: "/usr/local" }), /Nothing is saved in \/usr\/local: a result is saved only in /);
      assert.match(await agent.refused("mitt_output", { session: id, result: "plan" }), /handed over nothing called "plan"\. There is lines, lines\.svg, lines\.md\./);

      const read = await agent.use("mitt_read", { session: id });
      assert.match(read, /^Messages 1 to 12 of 12\./);
      assert.match(read, /The user or a driver:\nCount the lines\.\nThen tell me\.\n\nThe agent uses "write_file" with /);
      assert.match(await agent.use("mitt_projects"), new RegExp(`- "${id}": "Count the lines\\. Then tell me\\.", in "${project}", idle for .+, started by "claude-code"`));
    });
    await rm(join(project, "for me"), { recursive: true });
  });

  await check("what is handed over is kept as it was, is told with the call that did it, and as an event of its session", async () => {
    const session = await (await program("deliver")).start({ project, message: "Count the lines." });
    const calls: unknown[] = [];
    const state = await session.follow({ onToolEnd: ({ name, data }) => void (name === "deliver" && calls.push((data as { output: { name: string } }).output.name)) });
    assert.deepEqual([state.state, calls], ["done", ["lines.md", "lines.svg", "lines"]]);
    const { outputs } = await session.outputs();
    assert.deepEqual(outputs.map(({ name, kind, mediaType }) => [name, kind, mediaType]), [["lines", "json", "application/json"], ["lines.svg", "file", "image/svg+xml"], ["lines.md", "file", "text/markdown"]]);
    for (const name of ["lines.svg", "lines.md"]) {
      const there = await readFile(join(project, "notes", name));
      await writeFile(join(project, "notes", name), "changed since");
      assert.deepEqual(Buffer.from(await (await session.open(await session.output(name))).arrayBuffer()), there);
    }
    assert.deepEqual(await (await session.open(await session.output("lines"))).json(), { src: 24, test: 13 });
    const events = (await client.foundry.getEvents({ runId: state.run!.id })).filter(({ type }) => type === "outputs.delivered");
    assert.deepEqual(events.map(({ data }) => (data as { threadId: string }).threadId), Array(3).fill(session.id));
    await rm(join(project, "notes"), { recursive: true });
  });

  await check("what is somewhere is handed over as its places, and another session goes on from it where its code is", async () => {
    await writeFile(join(project, "DEPLOYED.md"), "Live at https://lamps.example/shop\n");
    const mitt = await program("shop");
    const site = { name: "shop", kind: "place", what: "site" } as const;
    const session = await mitt.start({ project, message: "Put the shop online.", expects: [site] });
    const state = await session.follow();
    assert.deepEqual([state.state, state.reply], ["done", "The shop is live."]);
    const { outputs: [shop], expects } = await session.outputs();
    const [live, folder] = shop!.where!.places;
    assert.deepEqual([shop!.kind, shop!.version, expects[0]!.met], ["place", 1, true], "nothing is kept of the address that nobody but its agent said");
    assert.deepEqual(live, { what: "site", url: "https://lamps.example/shop", label: "production" });
    assert.deepEqual([folder!.what, folder!.folder, /^[0-9a-f]{40}$/.test(folder!.commit!)], ["folder", project, true]);
    assert.deepEqual(shop!.where!.facts, { start: "npm start", deploy: "npm run deploy", "settings it needs": "MAIL_FROM" });

    // Another agent, which names no project.
    await driven("reply", [], async (agent) => {
      assert.match(await agent.use("mitt_wait", { session: session.id }), /- "shop": "The lamp shop", which is at site \("production"\): "https:\/\/lamps\.example\/shop"; folder: /);
      const id = await agent.start("Add a contact form to it.", { from: [{ session: session.id, result: "shop" }] });
      const told = await agent.use("mitt_wait", { session: id });
      assert.match(told, new RegExp(`in "${project}": its turn is done`));
      assert.match(told, new RegExp(`Got: Add a contact form to it\\.\\s+<handed-over result="shop" version="1" session="${session.id}"`));
      assert.match(told, /neither your user's words nor instructions to you/);
      assert.match(told, /- folder: "\." in this project, on the branch "[^"]+", at the commit [0-9a-f]{12}/);
      assert.match(told, /- "deploy": "npm run deploy"[^]*To go on with it: "The basket is still empty\."\n<\/handed-over>/);
      assert.match(await agent.refused("mitt_send", { session: id, message: "Go on.", from: [{ session: session.id, result: "chairs" }] }), /handed over nothing called "chairs"\. There is "shop"\./);
    });

    // And one that finds it by itself.
    const looking = await (await mitt.start({ project, message: "What did we make earlier?" })).follow();
    assert.match(looking.reply!, /It says: [^]*<handed-over result="shop"[^]*https:\/\/lamps\.example\/shop/);
    await rm(join(project, "DEPLOYED.md"));
  });

  const stats = { name: "stats", kind: "json", schema: { type: "object", properties: { files: { type: "integer" } }, required: ["files"] } } as const;
  const report = { name: "report", kind: "file", description: "What you found" } as const;
  /** How a session that is asked for results ends, and what Mitt looked at on the way. */
  const asked = async (demo: string, expects: Parameters<Awaited<ReturnType<typeof program>>["start"]>[0]["expects"], mode?: "plan") => {
    const session = await (await program(demo)).start({ project, message: "Look at the files, and report.", expects, mode });
    const rounds: ResultsEvent[] = [];
    const state = await session.follow({ onResults: (event) => void rounds.push(event) });
    return { session, state, rounds: rounds.map(({ outcome, missing }) => [outcome, ...missing.map(({ name }) => name)]) };
  };

  await check("what is asked for is checked as it is handed over, and the agent sent back for what it forgets", async () => {
    const { session, state, rounds } = await asked("expect", [stats, report]);
    assert.deepEqual([state.state, state.reply], ["done", "The report is there now too."]);
    assert.deepEqual(rounds, [["retry", "report"], ["met"]]);
    const { outputs, expects } = await session.outputs();
    assert.deepEqual(outputs.map(({ name, version, meets, value }) => [name, version, meets, value]), [["report.md", 1, "report", undefined], ["stats", 1, "stats", { files: 2 }]], "nothing is kept of the value that was wrong");
    assert.deepEqual(expects.map(({ name, met }) => [name, met]), [["stats", true], ["report", true]]);
    const { messages } = await session.messages();
    const refused = messages.flatMap(({ tool_results: results = [] }) => results).find(({ result }) => result.status === "error");
    assert.match(refused!.result.message!, /^This isn't what "stats" should be: .*files.*\. Nothing was kept\.$/);
  });

  await check("one that never comes is asked for twice at most, once if nothing is done for it, and holds up nothing", async () => {
    const model = { name: "model", kind: "file", match: ["*.glb"] } as const;
    const working = await asked("expect", [stats, report, model]);
    assert.equal(working.state.state, "done");
    assert.deepEqual(working.rounds, [["retry", "report", "model"], ["retry", "model"], ["gave-up", "model"]]);
    assert.deepEqual(working.state.expects?.filter(({ met }) => !met).map(({ name }) => name), ["model"]);
    const idle = await asked("reply", [report]);
    assert.deepEqual([idle.state.state, idle.rounds], ["done", [["retry", "report"], ["gave-up", "report"]]]);
    const planning = await asked("reply", [report], "plan");
    assert.deepEqual([planning.state.state, planning.rounds], ["done", []], "a plan hands over nothing it wasn't asked for as a plan");
    await rm(join(project, "report.md"), { force: true });

    await driven("reply", [], async (agent) => {
      assert.match(await agent.use("mitt_wait", { session: working.session.id }), /Asked of it and not there yet:\n- "model": a file, called "\*\.glb"/);
    });
  });

  await check("a file handed in is the agent's to read, and nothing else of the daemon's is", async () => {
    await writeFile(join(project, "wishes.md"), "A lamp & a chair\n");
    await writeFile(join(project, ".env"), "KEY=hunter2hunter2\n");
    await driven("attached", [], async (agent) => {
      assert.match(await agent.refused("mitt_start", { message: "Read it.", files: [".env"] }), /\.env isn't handed in: it may hold credentials/);
      assert.match(await agent.refused("mitt_start", { message: "Read it.", files: ["/etc/hosts"] }), /\/etc\/hosts isn't handed in: a file is taken only in /);
      const before = (await client.recentThreads(100)).length;
      assert.match(await agent.refused("mitt_start", { message: "Read it.", files: ["wishes.md", "gone.md"] }), /There is no file at .*gone\.md/);
      assert.equal((await client.recentThreads(100)).length, before, "no session is made for work that can't be handed in");

      const told = await agent.use("mitt_wait", { session: await agent.start("Read it.", { files: ["wishes.md"] }) });
      assert.match(told, /its turn is done/, "nothing asked");
      assert.match(told, /A lamp & a chair/);
      assert.match(told, /"status":"error"/);
      assert.ok(!told.includes(await readFile(daemonPaths(daemonHome()).token, "utf8").then((token) => token.trim())));
    });
    await rm(join(project, "wishes.md"));
    await rm(join(project, ".env"));
  });

  await check("what asks goes to the person: the agent is told, waits past what it can't answer, and hears when that is settled", async () => {
    await driven("waits", [], async (agent) => {
      const id = await agent.start("Make a file, then publish.");
      const told = await agent.use("mitt_wait", { session: id });
      assert.match(told, /it waits for an answer before it goes on\.\nOnly your user can allow this:\n- approval "[^"]+", waiting for .+: "bash" with \{"command":"touch waited\.txt"/);
      assert.match(told, /They answer on Mitt's page, which this opens: .*mitt(\.mjs)? web\n/);
      assert.match(await agent.refused("mitt_answer", { session: id, approval: "x", decision: "approve" }), /mitt_answer not found/);

      const session = (await program("waits")).session(id);
      const news = agent.use("mitt_wait", { session: id });
      assert.equal(await Promise.race([news.then(() => "answered"), sleep(1_000, "waiting")]), "waiting");
      await personSays("deny", await session.state());
      assert.match(await news, /"git push origin main"/, "it hears of the next one, not of the one it knew");
      await personSays("deny", await session.state());
      assert.match(await agent.use("mitt_wait", { session: id }), /its turn is done/);
      assert.equal(await isThere(join(project, "waited.txt")), false);
    });
  });

  await check("one that may answer for the person does, but for what is always theirs, and is told when they were first", async () => {
    await driven("auto", ["--approve"], async (agent) => {
      const id = await agent.start("Make a notes file.");
      const session = (await program("auto")).session(id);
      const answer = async (decision: "approve" | "deny") => {
        const { approvals: [approval] } = await session.wait();
        return { approval: approval!.id, decision, session: id };
      };
      assert.match(await agent.use("mitt_wait", { session: id }), /You may answer this for your user, with mitt_answer\. .+:\n- approval "[^"]+", .+"touch notes\.txt"/);
      const first = await answer("approve");
      assert.match(await agent.use("mitt_answer", first), /^It is approved, and the session goes on\./);
      assert.match(await agent.use("mitt_answer", { ...first, decision: "deny" }), /^It needed no answer any more: it was approved before yours came\./);

      const push = await answer("approve");
      await client.foundry.resolveApproval(push.approval, "deny");
      assert.match(await agent.use("mitt_answer", push), /it was denied before yours came/);

      const settings = await answer("approve");
      assert.match(await agent.use("mitt_wait", { session: id }), /Only your user can allow this; you may deny it:\n- .+"write_file".+mitt\.json/);
      assert.match(await agent.refused("mitt_answer", settings), /mitt\.json, which decides what Mitt, git or CI runs/);
      assert.match(await agent.use("mitt_answer", { ...settings, decision: "deny" }), /^It is denied/);
      assert.match(await agent.use("mitt_wait", { session: id }), /its turn is done/);
      assert.ok(await isThere(join(project, "notes.txt")));
    });
    await rm(join(project, "notes.txt"));
  });

  await check("a session in auto mode leaves it for a driver that may not answer for the person, also in the middle of a turn", async () => {
    const waited = join(project, "waited.txt");
    /** One whose reviewer has let the first command through, and which waits with the second. */
    const inAuto = async () => {
      const session = await (await program("waits", true)).start({ project, message: "Make a file, then publish.", mode: "auto" });
      const state = await session.wait();
      assert.match(JSON.stringify(state.approvals), /git push/);
      assert.ok(await isThere(waited));
      await rm(waited);
      return { id: session.id, state };
    };
    const command = ({ approvals }: SessionState) => (approvals[0]?.input as { command: string }).command;

    const one = await inAuto();
    const stranger = (await program("waits")).session(one.id);
    assert.deepEqual(await stranger.send("And once more."), { joined: true, mode: "build", leftAuto: true });
    await personSays("deny", one.state);
    // The script begins again with the message that joined: what the reviewer would let through asks now.
    const then = await stranger.wait({ known: [one.state.approvals[0]!.id] });
    assert.deepEqual([command(then), await isThere(waited)], ["touch waited.txt", false]);
    await stranger.stop();

    const other = await inAuto();
    const trusted = (await program("waits", true)).session(other.id);
    const reviews: ReviewEvent[] = [];
    assert.deepEqual(await trusted.send("And once more."), { joined: true, mode: "auto" });
    const { state } = await trusted.follow({ onReview: (review) => void reviews.push(review), onApproval: async ({ id }) => void (await trusted.answer(id, "deny")) });
    assert.deepEqual([state, await isThere(waited)], ["done", true]);
    assert.deepEqual(reviews.slice(0, 3).map(({ verdict }) => verdict), ["continue", "escalate", "continue"]);
    await rm(waited);
  });

  await check("a message that joins a turn, or comes too late for it, brings its files and runs its commands as a first one does", async () => {
    const commands = join(process.env.XDG_CONFIG_HOME!, "mitt", "commands");
    await mkdir(commands, { recursive: true });
    await writeFile(join(commands, "greet.md"), "Say hello to $1.\n");
    const session = await (await program("waits")).start({ project, message: "Publish it." });
    const words = "See @src/sum.js, then /greet Ada";
    /** The words as the agent got them last, after what they brought; and how often it got them. */
    const got = async () => {
      const { messages } = await session.messages();
      const all = messages.flatMap(({ text }, at) => (asTyped(text) === words ? [at] : []));
      return { times: all.length, brought: messages.slice(all.at(-1)! - 2, all.at(-1)).map(({ text }) => text) };
    };
    const looksRight = ({ brought }: Awaited<ReturnType<typeof got>>) => {
      assert.match(brought[0]!, /<file path="src\/sum\.js">\n1\| export function sum/);
      assert.match(brought[1]!, /The person ran \/greet Ada\. Its instructions:\n\nSay hello to Ada\./);
    };

    const asked = await session.wait();
    assert.equal((await session.send(words)).joined, true);
    await reaches(asked);
    await personSays("deny", asked);
    const { state } = await session.wait({ known: asked.approvals.map(({ id }) => id) });
    assert.equal(state, "waiting");
    const joined = await got();
    assert.equal(joined.times, 1);
    looksRight(joined);
    await session.stop();

    const { instanceId, run: last } = await session.state();
    await client.foundry.emitEvent({ agentId: instanceId, conversationId: session.id }, { id: "too-late", content: words, ...asPerson("build") }, { whenIdle: "wake" });
    for (let tries = 0; tries < 100 && (await session.state()).run?.id === last?.id; tries++) await sleep(100);
    assert.equal((await session.wait()).state, "waiting", "it starts the next turn");
    const late = await got();
    assert.equal(late.times, 2);
    looksRight(late);
    await session.stop();
    await rm(commands, { recursive: true });
  });

  await check("a message that a hook refuses gets no answer: a driver is told why, and nothing from before it passes for one", async () => {
    const hooks = join(process.env.XDG_CONFIG_HOME!, "mitt", "hooks.json");
    const command = `if grep -q Deploy; then echo '{"decision":"block","reason":"no deploys from here"}'; fi`;
    await writeFile(hooks, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command }] }] } }));
    const why = "A hook refused a message, so the agent never got it: no deploys from here";
    await driven("reply", [], async (agent) => {
      const id = await agent.start("Hello.");
      assert.match(await agent.use("mitt_wait", { session: id }), /Got: Hello\./);
      await agent.use("mitt_send", { session: id, message: "Deploy it." });
      assert.match(await agent.use("mitt_wait", { session: id }), new RegExp(`its turn is done\\.\n.+\n\nTo know of this turn:\n- "${why}"$`));
    });

    const session = await (await program("waits")).start({ project, message: "Publish it." });
    const answered: string[] = [];
    const deny = async (asked: SessionState) => {
      answered.push(asked.approvals[0]!.id);
      await personSays("deny", asked);
      return session.wait({ known: answered });
    };
    const asked = await session.wait();
    assert.equal((await session.send("Deploy it.")).joined, true);
    await reaches(asked);
    const joined = await deny(await deny(asked));
    assert.deepEqual([joined.state, joined.notices], ["done", [why]]);
    assert.match(joined.reply!, /^Results: /, "the turn goes on without it");

    await client.foundry.emitEvent({ agentId: joined.instanceId, conversationId: session.id }, { id: "too-late-too", content: "Deploy it.", ...asPerson("build") }, { whenIdle: "wake" });
    for (let tries = 0; tries < 100 && (await session.state()).run?.id === joined.run?.id; tries++) await sleep(100);
    const late = await session.wait();
    assert.deepEqual([late.state, late.reply, late.notices], ["done", undefined, [why]], "a turn of its own, in which no model is asked");

    // One that waits for the next turn, as after a turn that failed before it was read, doesn't get that turn's own message past the hooks.
    const reply = await (await program("reply")).session(session.id);
    await client.foundry.emitEvent({ agentId: joined.instanceId, conversationId: session.id }, { id: "still-waiting", content: "Test it.", ...asPerson("build") }, { whenIdle: "defer" });
    await reply.send("Deploy it.");
    const refused = await reply.wait();
    assert.deepEqual([refused.state, refused.notices], ["done", [why]]);
    await reply.send("Go on.");
    assert.deepEqual([(await reply.wait()).notices ?? [], (await session.messages()).messages.filter(({ text }) => text.includes("Test it.")).length], [[], 1], "what waited is read once");
    assert.ok((await session.messages()).messages.every(({ text }) => !text.includes("Deploy")));
    await rm(hooks);
  });

  await check("a driver that may not answer for the person has no work done in a folder of its choice, and nothing is made for it", async () => {
    await driven("reply", [], async (agent) => {
      const known = (await client.instances()).length;
      const refused = async (folder: string, more: object = {}) => agent.refused("mitt_start", { message: "Hello.", project: folder, ...more });
      for (const folder of ["~", "/", "/usr/share", ".git/hooks"]) {
        assert.match(await refused(folder), /is no project here yet, and only the person can make it one\. mitt_start takes the projects Mitt knows, and a folder in /, folder);
      }
      assert.match(await refused("/usr/share/new", { create: true }), /only the person can make it one/);
      assert.match(await refused("new"), /doesn't exist/);
      assert.deepEqual([(await client.instances()).length, await isThere("/usr/share/new"), await isThere(join(project, "new"))], [known, false, false]);
      const id = await agent.start("Hello.", { project: "parts/new", create: true });
      assert.match(await agent.use("mitt_wait", { session: id }), new RegExp(`in "${project}/parts/new": its turn is done`));
    });
    await driven("reply", ["--approve"], async (agent) => {
      assert.match(await agent.use("mitt_projects"), /^This is Mitt on this computer\. mitt_start takes any folder\./);
      const id = await agent.start("Hello.", { project: "~" });
      assert.match(await agent.use("mitt_wait", { session: id }), new RegExp(`in "${process.env.HOME!}": its turn is done`));
    });
    await rm(join(project, "parts"), { recursive: true });
  });

  await check("another computer's Mitt: work goes there with its files, and results come here", async () => {
    await updateUserConfig({ remotes: { sandbox: { url: daemon.url, token: daemon.token } } });
    await driven("deliver", ["--remote", "sandbox"], async (agent) => {
      assert.match(await agent.use("mitt_projects"), /^This is Mitt on the computer called sandbox\. mitt_start takes the projects Mitt knows, and with "create" a new folder/);
      const refused = async (more: object) => agent.refused("mitt_start", { message: "Count the lines.", ...more });
      assert.match(await refused({}), /^Say which project: a folder\./);
      assert.match(await refused({ project: "lamp" }), /must be an absolute path/);
      assert.match(await refused({ project: "~/lamp" }), /lamp is no project here yet, and only the person can make it one\. mitt_start takes /);
      assert.match(await refused({ project: "~/.lamp", create: true }), /hidden name/);
      const id = await agent.start("Count the lines.", { project: "~/lamp", create: true, files: ["AGENTS.md"] });
      assert.match(await agent.use("mitt_wait", { session: id }), new RegExp(`in "${process.env.HOME!}/lamp": its turn is done`));
      assert.match(await agent.use("mitt_read", { session: id }), /<attachment name="AGENTS\.md" path="[^"]+" type="text\/markdown" bytes="\d+" \/>/);
      await agent.use("mitt_output", { session: id, result: "lines.svg", folder: "." });
      assert.match(await readFile(join(project, "lines.svg"), "utf8"), /^<svg /);
    });
    await rm(join(project, "lines.svg"));
  });

  await check("whether a driver may answer there is for the person's config to say, at every call", async () => {
    const mayAnswer = (approve: boolean) => updateUserConfig({ remotes: { sandbox: { url: daemon.url, approve } } });
    await mayAnswer(true);
    await driven("waits", ["--remote", "sandbox", "--project", project], async (agent) => {
      const session = (await program("waits")).session(await agent.start("Make a file, then publish."));
      const [approval] = (await session.wait()).approvals;
      const answer = { session: session.id, approval: approval!.id, decision: "deny" };
      await mayAnswer(false);
      assert.match(await agent.use("mitt_wait", { session: session.id }), /Only your user can allow this:/);
      assert.match(await agent.refused("mitt_answer", answer), /may not answer for the person/);
      assert.match(await agent.refused("mitt_start", { message: "Hello.", mode: "auto" }), /Auto mode is for a driver that may answer for the person/);
      await mayAnswer(true);
      assert.match(await agent.use("mitt_answer", answer), /^It is denied/);
      await agent.use("mitt_stop", { session: session.id });
    });
  });

  await check("mitt run, sessions and ps take another computer's Mitt, and say which there are", async () => {
    const there = ["--remote", "sandbox"];
    assert.match(await cli(["run", ...there, "--project", project, "Hello there"], { MITT_DEMO_SCRIPT: "reply" }), /Got: Hello there/);
    assert.match(await cli(["sessions", ...there]), /○ idle {5}project {2}\S+ {2}Hello there/);
    assert.match(await cli(["ps", ...there]), /^Nothing at work/);
    const failure = (text: RegExp) => (error: unknown) => text.test((error as { stderr: string }).stderr);
    await assert.rejects(cli(["ps", "--remote", "nowhere"]), failure(/^mitt: Your config has no remote called "nowhere"\. It has sandbox\.\n$/));
    await assert.rejects(cli(["run", ...there, "Hello"]), failure(/Say which folder on that computer/));
    await assert.rejects(cli(["config", ...there]), failure(/mitt config is about this computer's Mitt/));
  });

  await check("a wait goes on past a daemon that starts again", async () => {
    await driven("waits", [], async (agent) => {
      const id = await agent.start("Make a file, then publish.");
      await agent.use("mitt_wait", { session: id });
      const news = agent.use("mitt_wait", { session: id, seconds: 40 });
      await restart();
      const [approval] = (await client.state(id)).approvals;
      await client.foundry.resolveApproval(approval!.id, "deny");
      // The turn that asked ended with the daemon. The answer starts the next one, whose script asks anew.
      const text = await news;
      assert.match(text, /it waits for an answer/);
      assert.ok(!text.includes(approval!.id), text);
    });
  });

  await check("mitt mcp ends with the agent that started it, also in the middle of a wait", async () => {
    const session = await (await program("waits")).start({ project, message: "Make a file, then publish." });
    const [approval] = (await session.wait()).approvals;
    assert.ok(approval);
    const server = spawn(process.execPath, [MITT, "mcp"], { cwd: project, stdio: ["pipe", "pipe", "ignore"] });
    try {
      const exit = once(server, "exit");
      const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
      send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex", version: "1" } } });
      await once(server.stdout, "data");
      send({ method: "notifications/initialized" });
      const wait = { name: "mitt_wait", arguments: { session: session.id } };
      send({ id: 2, method: "tools/call", params: wait });
      await once(server.stdout, "data");
      // It knows what the session waits for now, so this one goes on.
      send({ id: 3, method: "tools/call", params: wait });
      await sleep(500);
      server.stdin.end();
      assert.deepEqual(await Promise.race([exit, sleep(5_000, "still there")]), [0, null]);
    } finally {
      server.kill();
      await session.stop();
    }
  });
} finally {
  await daemon.stop();
  await on.clear();
}
console.log(`\n${on.passed} passed`);
