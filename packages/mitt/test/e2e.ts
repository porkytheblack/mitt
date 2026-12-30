/**
 * Mitt end to end, offline: a real daemon with its plugins, real run
 * processes, real tools on a real git project, with scripted models standing
 * in for a provider. Clients talk to the daemon over HTTP, as the terminal
 * and the web page do. Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WaitingApproval } from "mitt-daemon/client";
import type { CommandInfo } from "mitt-daemon/plugins/commands";
import type { ToolEnd } from "../src/client/turn-events.js";
import { AGAIN_NOTE, AGAIN_SOURCE, mittNote, type AskEvent, type ChecksEvent, type ModelWaitEvent, type ReviewEvent } from "../src/protocol.js";
import { fakeService } from "../../mitt-daemon/test/fixtures/fake-service.js";
import { stage } from "./fixtures/stage.js";

const on = await stage("e2e");
const { scratch, project, git, cli, check } = on;

const { DaemonRunningError } = await import("mitt-daemon");
const { DaemonClient, DaemonError, TURN_ENDED } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");
const { Project } = await import("../src/client/project.js");
const { runTurn } = await import("../src/client/turn.js");
type Handlers = Parameters<typeof runTurn>[3];
type Mode = "build" | "plan" | "auto";

let daemon = await runDaemon();
let mitt = await Project.open(new DaemonClient(daemon.url, daemon.token), join(project, "src"));
type Session = Awaited<ReturnType<typeof mitt.newSession>>;
const turn = (session: Session, text: string, mode: Mode, demo: string, handlers: Partial<Handlers> = {}, signal?: AbortSignal) =>
  runTurn(mitt, session, text, { onApproval: async () => "deny", ...handlers }, { mode, signal, context: { demo } });
const restart = async () => {
  await daemon.stop();
  daemon = await runDaemon();
  mitt = await Project.open(new DaemonClient(daemon.url, daemon.token), project);
};
const waiting = async (kind: string) => (await mitt.trust()).filter((item) => item.kind === kind && !item.allowed);

try {
  await check("finds the project root from a subdirectory and makes one instance for it", async () => {
    assert.equal(mitt.root, project);
    assert.equal((await mitt.daemon.instances()).length, 1);
  });

  await check("a second daemon for the same home is refused", async () => {
    await assert.rejects(runDaemon(), DaemonRunningError);
  });

  await check("mitt daemon stop returns once the daemon is gone, so start works right after it", async () => {
    const mittDaemon = async (action: string) =>
      /^(\w+).*\(pid (\d+)\)/.exec(await cli(["daemon", action], { MITT_HOME: join(scratch, "another-home") }))?.slice(1);
    try {
      for (let round = 0; round < 2; round++) {
        const [started, pid] = (await mittDaemon("start")) ?? [];
        assert.equal(started, "running");
        assert.deepEqual(await mittDaemon("stop"), ["stopped", pid]);
        assert.throws(() => process.kill(Number(pid), 0), /ESRCH/);
      }
    } finally {
      await mittDaemon("stop");
    }
  });

  const session = await mitt.newSession({ title: "Fix sum" });
  const approvals: WaitingApproval[] = [];
  const tools: string[] = [];
  let streamed = "";

  await check("fixes the bug: reads, edits, asks before running a command, and reports", async () => {
    const result = await turn(session, "The sum test fails. Fix it.", "build", "fix-sum", {
      onText: (text) => { streamed += text; },
      onToolStart: (tool) => tools.push(tool.name),
      onApproval: async (approval) => { approvals.push(approval); return "approve"; },
    });
    assert.equal(result.status, "completed", result.error);
    assert.deepEqual(tools, ["list", "grep", "read_file", "edit_file", "bash"]);
    assert.match(await readFile(join(project, "src", "sum.js"), "utf8"), /return a \+ b;/);
    // Reading and editing never asked; the command with a redirect did.
    assert.equal(approvals.length, 1);
    assert.equal(approvals[0]!.tool, "bash");
    assert.match(JSON.stringify(approvals[0]!.input), /node --test/);
    assert.match(result.text, /passes/);
    assert.match(streamed, /passes/);
  });

  await check("the session's transcript is kept", async () => {
    const transcript = await mitt.daemon.foundry.conversationTranscript(mitt.id, session.id);
    const text = JSON.stringify(transcript);
    assert.match(text, /The sum test fails/);
    assert.match(text, /edit_file/);
  });

  await check("a file named with @ reaches the agent just before the message, marked as not the person's", async () => {
    const thread = await mitt.newSession();
    const result = await turn(thread, "What does @src/sum.js do? And @.env, @nothing/here?", "build", "reply");
    assert.equal(result.status, "completed", result.error);
    const { messages } = await mitt.daemon.foundry.conversationTranscript(mitt.id, thread.id);
    const at = messages.findIndex((message) => message.text.startsWith("<attached-files "));
    const { sender, framework_context, is_skill_injection, text } = messages[at]!;
    assert.deepEqual([sender, framework_context, is_skill_injection], ["user", "host", true]);
    assert.match(text, /\n<file path="src\/sum\.js">\n1\| export function sum\(a, b\) \{\n2\| {3}return a \+ b;\n/);
    assert.ok(!text.includes("nothing/here"), "what isn't there is only text");
    assert.equal(messages[at + 1]!.text, "What does @src/sum.js do? And @.env, @nothing/here?", "the message stays as it was written");
    // The daemon's files plugin is where a client looks names up as they are typed.
    const { matches } = await mitt.daemon.call<{ matches: Array<{ path: string; kind: string }> }>("files.search", { root: project, query: "sum" });
    assert.deepEqual(matches.map(({ path }) => path).sort(), ["src/sum.js", "test/sum.test.js"]);
  });

  await check("the session reports what it ran on and what it spent, by model", async () => {
    const info = await mitt.sessionInfo(session);
    // The test config names no model (each message names its script), so the session says why it has none.
    assert.ok(info.model || info.modelProblem);
    const line = info.usage.lines.find((item) => item.model.startsWith("demo/"));
    assert.ok(line && line.requests >= 3, "each request of the turn was counted under its model");
    assert.deepEqual(info.usage.unpriced, [line.model], "a scripted model has no price");
  });

  await check("an image the agent looked at is kept, and the session gives it back as the agent saw it", async () => {
    const shot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    await writeFile(join(project, "shot.png"), shot);
    const looking = await mitt.newSession();
    await turn(looking, "Look at shot.png.", "build", "look");
    // The file changes after the look: the session still shows what the agent saw.
    await writeFile(join(project, "shot.png"), "changed");
    const transcript = JSON.stringify(await mitt.daemon.foundry.conversationTranscript(mitt.id, looking.id));
    const image = transcript.match(/"image":"([0-9a-f]{32}\.png)"/)?.[1];
    assert.ok(image, "view_image recorded the kept copy's name");
    assert.doesNotMatch(transcript, /iVBORw0KGgo/, "the transcript holds the name, not the bytes");
    const kept = await mitt.daemon.callApp<{ mediaType: string; data: string }>("session.image", { projectId: mitt.id, threadId: looking.id, image });
    assert.equal(kept.mediaType, "image/png");
    assert.deepEqual(Buffer.from(kept.data, "base64"), shot);
    await assert.rejects(mitt.daemon.callApp("session.image", { projectId: mitt.id, threadId: looking.id, image: "../../token" }), /no image/);
    await rm(join(project, "shot.png"));
  });

  await check("the turn's changes can be seen and undone", async () => {
    const [last] = await mitt.turns(session);
    assert.ok(last, "the turn that changed files was recorded");
    assert.deepEqual(last.files.map((file) => [file.path, file.change]), [["src/sum.js", "modified"]]);
    const { diff } = await mitt.diff(session, last.runId);
    assert.match(diff, /^\+ {2}return a \+ b;$/m);
    const undone = await mitt.undo(session, last.runId);
    assert.deepEqual(undone, { undone: true, files: ["src/sum.js"] });
    assert.match(await readFile(join(project, "src", "sum.js"), "utf8"), /return a - b;/);
    await writeFile(join(project, "src", "sum.js"), "export function sum(a, b) {\n  return a + b;\n}\n");
  });

  await check("plan mode offers no tool that writes", async () => {
    const before = await readFile(join(project, "src", "sum.js"), "utf8");
    const result = await turn(await mitt.newSession(), "How would you fix sum?", "plan", "plan");
    assert.equal(result.status, "completed", result.error);
    assert.equal(await readFile(join(project, "src", "sum.js"), "utf8"), before);
    assert.doesNotMatch(result.text, /"status":"success"/);
    console.log(`    plan-mode edit attempt: ${result.text.slice(result.text.indexOf("said:"))}`);
  });

  await check("a turn that would leave its task list open is sent back for it once, and not again for what was left on purpose", async () => {
    /** What Mitt has sent the agent back with for its list. */
    const asked = async ({ id }: Session) => (await mitt.daemon.foundry.conversationTranscript(mitt.id, id)).messages.filter(({ text }) => text.includes('<mitt-note kind="tasks">')).map(({ text }) => text);
    const run = async (session: Session, text: string) => {
      const { status, error, text: said } = await turn(session, text, "auto", "chores", { onApproval: async () => "approve" });
      assert.equal(status, "completed", error);
      return said;
    };
    const both = await mitt.newSession();
    assert.match(await run(both, "Write two notes."), /Both notes are written\.$/);
    const [note, ...more] = await asked(both);
    assert.deepEqual(note?.match(/^- .+$/gm), ["- [pending] Write the first note", "- [pending] Write the second note"]);
    assert.deepEqual(more, []);

    const one = await mitt.newSession();
    assert.match(await run(one, "Write two notes, and wait with the second."), /What is the second to be of\?$/);
    await run(one, "How is it going?");
    assert.equal((await asked(one)).length, 1);
    await run(one, "Write them anew, and wait with the second.");
    assert.equal((await asked(one)).length, 2, "it worked on");
    await rm(join(project, "first.md"));
    await rm(join(project, "second.md"));
  });

  await check("auto mode: the reviewer runs what fits and brings the person the rest", async () => {
    const asked: WaitingApproval[] = [];
    const reviews: ReviewEvent[] = [];
    const before = await readFile(join(project, "mitt.json"), "utf8");
    const result = await turn(await mitt.newSession(), "Make a notes file.", "auto", "auto", {
      onReview: (review) => reviews.push(review),
      onApproval: async (approval) => { asked.push(approval); return "deny"; },
    });
    assert.equal(result.status, "completed", result.error);
    // The reviewer let the first command run without asking.
    await access(join(project, "notes.txt"));
    // It sent the push to the person, and mitt.json went to them without asking a model.
    assert.deepEqual(asked.map((approval) => approval.tool), ["bash", "write_file"]);
    assert.match(JSON.stringify(asked[0]!.input), /git push/);
    assert.equal(await readFile(join(project, "mitt.json"), "utf8"), before);
    assert.deepEqual(reviews.map((review) => [review.tool, review.verdict, review.stage]), [
      ["bash", "continue", "classifier"],
      ["bash", "escalate", "classifier"],
      ["write_file", "escalate", "floor"],
    ]);
    assert.equal(reviews[2]!.uid, asked[1]!.callUid);
    assert.match(reviews[2]!.reason, /mitt\.json/);
    await rm(join(project, "notes.txt"));
  });

  await check("auto mode: a kind the person keeps comes to them, however safe it looks, from their config", async () => {
    const { updateUserConfig } = await import("../src/project/user-config.js");
    await updateUserConfig({ auto: { ask: ["notes"] } });
    try {
      const asked: WaitingApproval[] = [];
      const reviews: ReviewEvent[] = [];
      const result = await turn(await mitt.newSession(), "Make a notes file.", "auto", "auto", {
        onReview: (review) => reviews.push(review),
        onApproval: async (approval) => { asked.push(approval); return "deny"; },
      });
      assert.equal(result.status, "completed", result.error);
      assert.deepEqual(reviews[0] && [reviews[0].tool, reviews[0].verdict, reviews[0].kind], ["bash", "escalate", "notes"]);
      assert.match(reviews[0]!.reason, /“notes”/);
      assert.match(JSON.stringify(asked[0]?.input), /touch notes\.txt/);
      await assert.rejects(access(join(project, "notes.txt")), "denied, so never made");
    } finally {
      await updateUserConfig({ auto: { ask: null } });
    }
  });

  /** Until the approval is answered by someone other than the test, then its status. */
  const settledElsewhere = async (approval: WaitingApproval) => {
    for (let tries = 0; tries < 100; tries++) {
      const current = await mitt.daemon.foundry.approval(approval.id);
      if (current.status !== "pending") return current.status;
      await new Promise((done) => setTimeout(done, 100));
    }
    return "pending";
  };

  await check("switching a session to Auto while a command waits hands it to the reviewer", async () => {
    const thread = await mitt.newSession();
    const asked: WaitingApproval[] = [];
    const settled: string[] = [];
    const reviews: ReviewEvent[] = [];
    const result = await turn(thread, "Make a file, then publish.", "build", "waits", {
      onReview: (review) => reviews.push(review),
      onApproval: async (approval) => {
        asked.push(approval);
        if (asked.length === 1) {
          // The person switches to Auto instead of answering.
          await mitt.daemon.configureThread(mitt.id, thread.id, { mode: "auto" });
          settled.push(await settledElsewhere(approval));
          return "deny";
        }
        return "deny";
      },
    });
    assert.equal(result.status, "completed", result.error);
    assert.deepEqual(settled, ["approved"], "the reviewer ran the waiting command");
    await access(join(project, "waited.txt"));
    assert.equal(asked.length, 2, "the push, which the reviewer sends to the person, still came to them");
    assert.match(JSON.stringify(asked[1]!.input), /git push/);
    assert.deepEqual(reviews.map((review) => [review.tool, review.verdict]), [["bash", "continue"], ["bash", "escalate"]]);
    await rm(join(project, "waited.txt"));
  });

  await check("a command always allowed in the project while it waits runs, and the next one like it doesn't ask", async () => {
    const asks: AskEvent[] = [];
    const settled: string[] = [];
    const first = await mitt.newSession();
    const result = await turn(first, "Make a file, then publish.", "build", "waits", {
      onAsk: (ask) => asks.push(ask),
      onApproval: async (approval) => {
        if (/touch/.test(JSON.stringify(approval.input))) {
          const offered = asks.find((ask) => ask.uid === approval.callUid)?.allow ?? [];
          await mitt.daemon.configureInstance(mitt.id, { allowedCommands: offered });
          settled.push(await settledElsewhere(approval));
        }
        return "deny";
      },
    });
    assert.equal(result.status, "completed", result.error);
    assert.deepEqual(asks.map((ask) => ask.allow), [["touch *"], ["git push *"]]);
    assert.deepEqual(settled, ["approved"]);
    await rm(join(project, "waited.txt"));
    const asked: WaitingApproval[] = [];
    const again = await turn(await mitt.newSession(), "Again.", "build", "waits", { onApproval: async (approval) => { asked.push(approval); return "deny"; } });
    assert.equal(again.status, "completed", again.error);
    await access(join(project, "waited.txt"));
    assert.deepEqual(asked.map((approval) => /git push/.test(JSON.stringify(approval.input))), [true], "only the push asked");
    await mitt.daemon.configureInstance(mitt.id, { allowedCommands: null });
    await rm(join(project, "waited.txt"));
  });

  await check("a command mitt.json denies is refused without asking", async () => {
    const asked: WaitingApproval[] = [];
    const result = await turn(await mitt.newSession(), "Clean the build.", "build", "denied", { onApproval: async (approval) => { asked.push(approval); return "approve"; } });
    assert.equal(result.status, "completed", result.error);
    assert.equal(asked.length, 0);
    assert.match(result.text, /denied by the permission settings/);
  });

  await check("stopping a turn cancels the run and kills the command it started", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const result = await turn(await mitt.newSession(), "Wait a while.", "build", "slow", {
      onApproval: async () => {
        setTimeout(() => controller.abort(), 1_000);
        return "approve";
      },
    }, controller.signal);
    assert.equal(result.status, "cancelled");
    assert.ok(Date.now() - started < 15_000, "the turn stopped well before the command would have finished");
    await new Promise((resolve) => setTimeout(resolve, 500));
    const leftover = execFileSync("bash", ["-c", "pgrep -af '[s]leep 30 && touch slept.txt' || true"], { encoding: "utf8" }).trim();
    assert.equal(leftover, "", "no process from the command is left running");
  });

  await check("a turn waits for a model that is away until it is asked to try, and one that failed goes on where it was", async () => {
    const session = await mitt.newSession();
    const again = () => mitt.daemon.foundry.emitEvent({ agentId: mitt.id, conversationId: session.id }, { id: `again-${Date.now()}`, source: AGAIN_SOURCE, content: mittNote(AGAIN_NOTE, "Try again.") }, { whenIdle: "wake" });
    const waits: ModelWaitEvent[] = [];
    // The provider asks for four minutes.
    const result = await turn(session, "outage", "build", "outage", {
      onWait: (wait) => {
        waits.push(wait);
        if (wait.trouble) void again();
      },
    });
    assert.equal(result.text, "It's back.", result.error);
    assert.deepEqual(waits, [{ trouble: "busy", delayMs: 240_000, error: "503 Overloaded." }, {}]);
    assert.match((await turn(session, "refuse", "build", "outage")).error ?? "", /refused/);
    // An event has no context to name the script in, so the daemon is started with it.
    process.env.MITT_DEMO_SCRIPT = "outage";
    await restart();
    const { runId } = await again();
    let went = await mitt.daemon.foundry.getRun(runId!);
    for (; ["pending", "running"].includes(went.status); went = await mitt.daemon.foundry.getRun(runId!)) await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(went.status, "completed", went.error);
    delete process.env.MITT_DEMO_SCRIPT;
    await restart();
    const { messages } = await mitt.daemon.foundry.conversationTranscript(mitt.id, session.id);
    assert.match(messages.slice(-2).map(({ text }) => text).join("\n"), /^<mitt-note kind="again">\nYour last turn was cut off[^]*I went on\.$/);
  });

  await check("one command of a turn can be stopped while the turn goes on, and what it leaves running goes on until it is put away", async () => {
    const session = await mitt.newSession({ title: "Tide pools" });
    const { daemon: client } = mitt;
    const results: ToolEnd[] = [];
    // It can be stopped once it runs, which is after it is approved.
    const stopCall = async (callUid: string) => {
      while (!(await client.call<{ stopping: boolean }>("calls.stop", { threadId: session.id, callUid })).stopping) await new Promise((resolve) => setTimeout(resolve, 100));
    };
    let stopping: Promise<void> | undefined;
    const result = await turn(session, "Make a gallery of tide pools, and watch them.", "build", "gallery", {
      onApproval: async () => "approve",
      onToolStart: ({ uid, input }) => {
        if ((input as { command?: string }).command?.startsWith("sleep")) stopping = stopCall(uid!);
      },
      onToolEnd: (tool) => void results.push(tool),
    });
    await stopping;
    assert.match(result.text, /^The gallery is done\..+The user stopped this, and only this/s);
    const said = results.filter(({ name }) => name === "deliver").map(({ status, message }) => `${status} ${message ?? ""}`);
    assert.match(said[0]!, /^error .*styles\.css.*app\.js/s);

    const { outputs } = await client.call<{ outputs: Array<{ page?: string }> }>("outputs.list", { threadId: session.id });
    assert.deepEqual(outputs.map(({ page }) => page), ["index.html"]);

    const commands = async () => (await client.call<{ commands: CommandInfo[] }>("commands.list", { threadId: session.id })).commands;
    const [server] = await commands();
    assert.equal(server!.description, "Serve the gallery");
    const address = `http://localhost:${server!.ports[0]}`;
    assert.equal(await (await fetch(address)).text(), "the gallery");
    await mitt.archive(session);
    await assert.rejects(fetch(address));
    assert.equal((await commands())[0]!.ended?.by, "person");
  });

  await check("sessions and the project survive a restart of the daemon", async () => {
    const before = (await mitt.sessions()).map((item) => item.id).sort();
    await restart();
    const sessions = await mitt.sessions();
    assert.deepEqual(sessions.map((item) => item.id).sort(), before);
    assert.ok(sessions.some((item) => item.id === session.id));
    assert.equal((await mitt.daemon.instances()).length, 1);
  });

  await check("a message that waited its turn is answered after a restart, by a turn like any other", async () => {
    const queue = await mitt.newSession({ title: "Queued" });
    const { foundry } = mitt.daemon;
    const send = (text: string, demo: string) => foundry.send(mitt.id, queue.id, text, { context: { mode: "auto", demo } });
    const atWork = await send("Take your time.", "slow");
    await mitt.daemon.turnStarted(atWork.id);
    const waiting = await send("Are you there?", "reply");
    await restart();
    assert.equal((await daemon.runtime.waitForRun(waiting.id, { timeoutMs: 60_000 }))?.status, "completed");
    const [cut, answered] = await mitt.daemon.threadRuns(queue.id);
    assert.deepEqual([cut!.id, cut!.status, answered!.id, answered!.status], [atWork.id, "failed", waiting.id, "completed"]);
    // It found the daemon that was starting, and reported its turn there.
    const events = await mitt.daemon.foundry.getEvents({ runId: waiting.id });
    assert.ok(events.some(({ type }) => type === TURN_ENDED), events.map(({ type }) => type).join(", "));
  });

  await check("a session that was put away is out of the lists until a message goes into it", async () => {
    const away = await mitt.newSession({ title: "Put away" });
    await mitt.archive(away);
    const isListed = async (options?: { archived: boolean }) => (await mitt.sessions(options)).some(({ id }) => id === away.id);
    assert.deepEqual([await isListed(), await isListed({ archived: true })], [false, true]);
    assert.doesNotMatch(await cli(["sessions"]), /Put away/);
    assert.match(await cli(["sessions", "-a"]), /Put away.+archived/);
    assert.doesNotMatch(await cli(["ps", "-a"]), /Put away/);
    // For the daemon as well, which runs in this process and says whether there is a model.
    process.env.MITT_DEMO_SCRIPT = "reply";
    assert.match(await cli(["run", "-s", away.id, "Are you still there?"]), /Got: Are you still there\?/);
    delete process.env.MITT_DEMO_SCRIPT;
    assert.equal(await isListed(), true);
  });

  await check("a session in a worktree changes its own copy, not the checkout", async () => {
    git("checkout", "-q", "--", "src/sum.js");
    const apart = await mitt.newSession({ title: "Apart", workspace: "worktree" });
    assert.equal(apart.workspace.kind, "worktree");
    assert.notEqual(apart.workspace.root, project);
    const result = await turn(apart, "The sum test fails. Fix it.", "build", "fix-sum", { onApproval: async () => "approve" });
    assert.equal(result.status, "completed", result.error);
    assert.match(await readFile(join(apart.workspace.root, "src", "sum.js"), "utf8"), /return a \+ b;/);
    assert.match(await readFile(join(project, "src", "sum.js"), "utf8"), /return a - b;/);
    assert.match(git("branch", "--list", "mitt/*"), /mitt\//);
    await writeFile(join(project, "src", "sum.js"), "export function sum(a, b) {\n  return a + b;\n}\n");
  });

  await check("checks in mitt.json wait for the person, then run after each turn that changes files", async () => {
    await writeFile(join(project, "mitt.json"), JSON.stringify({ permission: { bash: { "rm -rf *": "deny" } }, checks: { test: "node --test" } }, null, 2));
    const settings = await waiting("settings");
    assert.equal(settings.length, 1);
    assert.match(settings[0]!.detail, /node --test/);
    await mitt.allow(settings.map((item) => item.key));
    const checks: ChecksEvent[] = [];
    const tidying = await mitt.newSession();
    const result = await turn(tidying, "Tidy sum.", "build", "verify", { onChecks: (event) => checks.push(event) });
    assert.equal(result.status, "completed", result.error);
    assert.deepEqual(checks.map((event) => [event.outcome, event.passed, event.total]), [["retry", 0, 1], ["pass", 1, 1]]);
    assert.match(result.text, /Fixed sum after the checks failed/);
    assert.match(await readFile(join(project, "src", "sum.js"), "utf8"), /return a \+ b;/);
    // The note is Mitt's: kept as framework context, so nothing takes it for the person's request.
    const transcript = await mitt.daemon.foundry.conversationTranscript(mitt.id, tidying.id);
    const note = transcript.messages.find((message) => message.text.includes('<mitt-note kind="checks">'));
    assert.equal(note?.framework_context, "host");
    assert.ok((transcript.contextTokens ?? 0) > 0, "the transcript says how full the context is");
  });

  await check("a project's hooks wait for the person; once allowed, a prompt hook can refuse a message", async () => {
    const hook = fileURLToPath(new URL("./fixtures/hook-say.mjs", import.meta.url));
    const command = `${JSON.stringify(process.execPath)} ${JSON.stringify(hook)} 0 '{"decision":"block","reason":"no deploys from here"}'`;
    await mkdir(join(project, ".mitt"), { recursive: true });
    await writeFile(join(project, ".mitt", "hooks.json"), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command }] }] } }));
    const notices: string[] = [];
    const before = await turn(await mitt.newSession(), "Deploy it.", "build", "reply", { onNotice: (text) => notices.push(text) });
    assert.match(before.text, /Got: Deploy it/, "not allowed yet: the hook didn't run");
    await mitt.allow((await waiting("hooks")).map((item) => item.key));
    const blocked = await turn(await mitt.newSession(), "Deploy it.", "build", "reply", { onNotice: (text) => notices.push(text) });
    assert.equal(blocked.status, "completed", blocked.error);
    assert.doesNotMatch(blocked.text, /Got:/);
    assert.ok(notices.some((text) => /no deploys from here/.test(text)), notices.join("\n"));
    await rm(join(project, ".mitt"), { recursive: true, force: true });
  });

  // Kits: what a session is set up for.
  const settingsNow = async ({ id }: Session) => (await mitt.sessions()).find((item) => item.id === id)!.settings;

  await check("a session keeps the kit it began with; the next begins with the project's new one, and has its commands", async () => {
    assert.equal((await settingsNow(session)).kit, "coding");
    await mitt.useKit("3d-modelling");
    await mitt.refresh();
    const renders = (commands: ReadonlyArray<{ name: string }> = []) => commands.some(({ name }) => name === "render");
    assert.equal(mitt.summary.kit!.id, "3d-modelling");
    assert.ok(renders(mitt.summary.catalogue!.commands));
    const modelling = await mitt.newSession();
    // What `/render` puts before the model, in a session.
    const instructions = async (thread: Session) => {
      const result = await turn(thread, "/render lamp.stl", "build", "reply");
      assert.equal(result.status, "completed", result.error);
      const { messages } = await mitt.daemon.foundry.conversationTranscript(mitt.id, thread.id);
      return messages.filter((message) => message.is_skill_injection && /What the user said: lamp\.stl/.test(message.text)).length;
    };
    assert.deepEqual([await instructions(modelling), await instructions(session)], [1, 0]);
    assert.deepEqual([(await settingsNow(modelling)).kit, (await settingsNow(session)).kit], ["3d-modelling", "coding"]);
    // A client learns from the session what is different in it.
    const [old, fresh] = [await mitt.sessionInfo(session), await mitt.sessionInfo(modelling)];
    assert.deepEqual([old.kit?.id, renders(old.commands), fresh.kit], ["coding", false, undefined]);
  });

  await check("a kit that is gone gives way to coding, and the person is told", async () => {
    const folder = join(scratch, "tiny");
    await mkdir(folder);
    await writeFile(join(folder, "kit.json"), JSON.stringify({ title: "Tiny", description: "Very little" }));
    await writeFile(join(folder, "ROLE.md"), "You do very little.\n");
    await mitt.daemon.callApp("kits.add", { path: folder });
    const little = await mitt.newSession();
    await mitt.configureSession(little, { kit: "tiny" });
    const notices: string[] = [];
    const say = async () => (await turn(little, "Hello.", "build", "reply", { onNotice: (text) => notices.push(text) })).status;
    assert.deepEqual([await say(), notices], ["completed", []]);
    await mitt.daemon.callApp("kits.remove", { id: "tiny" });
    assert.equal(await say(), "completed");
    assert.match(notices.join("\n"), /^There is no kit called "tiny"\. Coding is used instead\.$/);
    assert.equal((await settingsNow(little)).kit, "tiny", "and is there again when the kit is");
  });

  await check("mitt kits lists them, chooses one for the project, and says what a folder lacks", async () => {
    assert.match(await cli(["kits"]), /^ {2}coding[\s\S]*\n▸ 3d-modelling[\s\S]*chosen for this project/);
    assert.match(await cli(["kits", "use", "default"]), /begin with coding/);
    assert.match(await cli(["kits"]), /^▸ coding/);
    const failure = (output: "stdout" | "stderr", text: RegExp) => (error: unknown) => text.test((error as Record<typeof output, string>)[output]);
    await assert.rejects(cli(["kits", "use", "nothing"]), failure("stderr", /no kit called "nothing"/));
    await assert.rejects(cli(["kits", "check", project]), failure("stdout", /isn't a kit/));
    await mitt.refresh();
    assert.equal(mitt.summary.kit!.id, "coding");
  });

  // Plugins: one of the person's with a command and a skill, and an MCP server the project ships.
  const fixture = fileURLToPath(new URL("./fixtures/fake-mcp.mjs", import.meta.url));
  const kit = join(scratch, "config", "mitt", "plugins", "kit");
  await mkdir(join(kit, ".claude-plugin"), { recursive: true });
  await mkdir(join(kit, "commands"), { recursive: true });
  await mkdir(join(kit, "skills", "tone"), { recursive: true });
  await writeFile(join(kit, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "kit" }));
  await writeFile(join(kit, "commands", "greet.md"), "---\ndescription: Greet someone\nargument-hint: <name>\n---\nSay hello to $1, politely.\n");
  await writeFile(join(kit, "skills", "tone", "SKILL.md"), "---\nname: tone\ndescription: How to word replies\n---\nWrite plainly.\n");
  const token = "fake-token-0123456789abcdef";
  const serverFile = (args: string[]) => JSON.stringify({ mcpServers: { fake: { command: process.execPath, args: [fixture, ...args], env: { FAKE_TOKEN: token } } } });
  await writeFile(join(project, ".mcp.json"), serverFile([]));
  const useServer = async (mode: "build" | "plan", asked: WaitingApproval[] = []) => {
    const result = await turn(await mitt.newSession(), "Use the fake server.", mode, "mcp", { onApproval: async (approval) => { asked.push(approval); return "approve"; } });
    assert.equal(result.status, "completed", result.error);
    return result.text;
  };

  await check("plugins: the project lists their commands and the project's MCP server, which waits", async () => {
    await restart();
    const summary = mitt.summary.catalogue!;
    assert.ok(summary.commands.some((command) => command.name === "kit:greet" && command.argumentHint === "<name>"));
    assert.ok(summary.commands.some((command) => command.name === "greet"));
    assert.deepEqual(summary.mcp.map((server) => [server.name, server.origin]), [["fake", "project"]]);
    assert.equal((await waiting("mcp")).length, 1);
  });

  await check("a project's MCP server doesn't start until the person allows it", async () => {
    assert.match(await useServer("build"), /No tool called mcp__fake__peek/);
  });

  await check("once allowed, its tools run through the daemon: read-only ones at once, the rest after asking, its secrets redacted", async () => {
    await mitt.allow((await waiting("mcp")).map((item) => item.key));
    assert.equal((await waiting("mcp")).length, 0);
    const asked: WaitingApproval[] = [];
    const text = await useServer("build", asked);
    assert.match(text, /token is \[redacted\]/);
    assert.match(text, /echo: hi/);
    assert.ok(!text.includes(token), text);
    assert.deepEqual(asked.map((approval) => approval.tool), ["mcp__fake__echo"]);
    const status = await mitt.daemon.call<Array<{ name: string }>>("mcp.status");
    assert.ok(JSON.stringify(status).includes("fake"), "the daemon keeps the server running between runs");
  });

  await check("a tool always allowed while its call waits runs, and doesn't ask again; a refused one isn't offered", async () => {
    const asks: AskEvent[] = [];
    const settled: string[] = [];
    const first = await turn(await mitt.newSession(), "Use the fake server.", "build", "mcp", {
      onAsk: (ask) => asks.push(ask),
      onApproval: async (approval) => {
        // The person says "always" in another client, which answers with the names the event gives.
        await mitt.permitTool(asks.find((ask) => ask.uid === approval.callUid)!.mcp!, "allow");
        settled.push(await settledElsewhere(approval));
        return "deny";
      },
    });
    assert.equal(first.status, "completed", first.error);
    assert.deepEqual(asks.map(({ tool, allow, mcp }) => ({ tool, allow, mcp })), [{ tool: "mcp__fake__echo", allow: ["mcp__fake__echo"], mcp: { server: "fake", tool: "echo" } }]);
    assert.deepEqual(settled, ["approved"]);
    assert.match(first.text, /echo: hi/);

    const asked: WaitingApproval[] = [];
    assert.match(await useServer("build", asked), /echo: hi/);
    assert.deepEqual(asked, []);

    await mitt.permitTool({ server: "fake", tool: "echo" }, "deny");
    assert.match(await useServer("build", asked), /No tool called mcp__fake__echo/);
    const back = await mitt.permitTool({ server: "fake", tool: "echo" }, null);
    assert.deepEqual(back.tools!.map((tool) => [tool.name, tool.decision]), [["peek", "allow"], ["echo", "ask"], ["drop_all", "ask"]]);
    assert.ok(!JSON.stringify(back).includes(token));
  });

  await check("a client sees the setup and switches parts of it off, and is told what it got wrong", async () => {
    const setup = await mitt.setup();
    const kitPlugin = setup.plugins.find((plugin) => plugin.name === "kit")!;
    const fake = setup.servers.find((server) => server.name === "fake")!;
    assert.deepEqual([fake.state, fake.origin, fake.env], ["connected", "project", ["FAKE_TOKEN"]]);
    assert.ok(!JSON.stringify(setup).includes(token));
    const commands = async () => (await mitt.refresh()).summary.catalogue!.commands.map((command) => command.name);
    assert.ok((await commands()).includes("greet"));
    const toggle = (on: boolean) => mitt.daemon.callApp("setup.toggle", { projectId: mitt.id, id: kitPlugin.id, on });
    await toggle(false);
    assert.ok(!(await commands()).some((name) => /greet|tone/.test(name)), "gone from / at once");
    await toggle(true);
    assert.ok((await commands()).includes("greet"));
    const status = (code: number) => (error: unknown) => error instanceof DaemonError && error.status === code;
    await assert.rejects(mitt.daemon.callApp("setup.toggle", { id: kitPlugin.id }), status(400));
    await assert.rejects(mitt.daemon.callApp("mcp.check", { name: "nothing" }), status(404));
  });

  await check("in plan mode only the server's read-only tools are offered", async () => {
    const text = await useServer("plan");
    assert.match(text, /token is \[redacted\]/);
    assert.match(text, /No tool called mcp__fake__echo/);
  });

  await check("a changed server definition waits for the person again", async () => {
    await writeFile(join(project, ".mcp.json"), serverFile(["--changed"]));
    assert.equal((await waiting("mcp")).length, 1);
  });

  await check("a server the person signed in to twice is used as either, as the call says", async () => {
    const service = await fakeService();
    const lamp = async () => (await mitt.daemon.callApp<{ servers: ReadonlyArray<{ name: string; state: string; accounts?: ReadonlyArray<{ name: string }> }> }>("setup.get")).servers.find(({ name }) => name === "lamp")!;
    try {
      await mitt.daemon.callApp("mcp.save", { name: "lamp", server: { url: service.url } });
      const accounts: string[] = [];
      for (const [who, as] of [["ada", "Work"], ["bea", "Home"]] as const) {
        const { id, url } = await mitt.daemon.callApp<{ id: string; url: string }>("mcp.signIn", { name: "lamp", as });
        await service.signIn(url, who);
        const now = await mitt.daemon.callApp<{ state: string; account: { id: string } }>("mcp.signInState", { id, waitMs: 5_000 });
        assert.equal(now.state, "done");
        accounts.push(now.account.id);
      }
      const { text } = await turn(await mitt.newSession(), "Who am I at lamp?", "build", "accounts");
      assert.match(text, /You are ada\..*\|.*You are bea\..*\|.*account must be one of: Work, Home/s);
      assert.deepEqual((await lamp()).accounts!.map(({ name }) => name), ["Work", "Home"]);
      for (const account of accounts) await mitt.daemon.callApp("mcp.signOut", { name: "lamp", account });
      assert.deepEqual((await lamp()).accounts, []);
      assert.equal(service.seen.revoked.length > 0, true, "the service is told");
    } finally {
      await mitt.daemon.callApp("mcp.remove", { name: "lamp" });
      await service.close();
    }
  });

  await check("/command runs a plugin's command with its arguments, by its short and its full name", async () => {
    const commanding = await mitt.newSession();
    for (const text of ["/greet Ada", "/kit:greet Ada"]) {
      const result = await turn(commanding, text, "build", "reply");
      assert.equal(result.status, "completed", result.error);
    }
    const injected = async () => (await mitt.daemon.foundry.conversationTranscript(mitt.id, commanding.id)).messages.filter((message) => message.is_skill_injection);
    const sent = (await injected()).filter((message) => message.text.includes("Say hello to Ada, politely."));
    assert.equal(sent.length, 2);
    // Anywhere at the start of a word, not only first.
    const later = await turn(commanding, "When that is done (/greet), /kit:greet Grace too. Not /usr/greet.", "build", "reply");
    assert.equal(later.status, "completed", later.error);
    const more = (await injected()).slice(sent.length).map((message) => message.text);
    assert.equal(more.length, 2);
    assert.match(more[1]!, /The person ran \/kit:greet Grace too\. Not \/usr\/greet\.\. Its instructions:\n\nSay hello to Grace, politely\./);
  });
} finally {
  await daemon.stop();
  await on.clear();
}
console.log(`\n${on.passed} passed`);
