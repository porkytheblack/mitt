import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Asked, Step } from "./claude-api.js";
import { stage } from "./stage.js";

type Answer = (asked: Asked) => Step | Promise<Step>;

/** A program that Mitt's agents can think with, and how its turns are told apart. */
export interface Thinker {
  readonly id: "claude-code" | "codex";
  readonly name: string;
  /** The program on this computer; undefined where there is none that Mitt works with. */
  readonly found: string | undefined;
  /** The same against a stand-in for its maker's API. */
  against(found: string, folder: string, answer: Answer): Promise<{ readonly program: string; readonly asked: ReadonlyArray<Asked>; close(): Promise<void> }>;
  /** What it puts before the names of Mitt's tools. */
  readonly prefix: string;
  readonly models: { readonly main: string; readonly light: string };
  /** Whether a turn reads what is sent meanwhile at its next step, not once it is through. */
  readonly hearsMidTurn?: true;
  /** What the second message of a conversation is asked with, besides the first. */
  goesOn?(asked: Asked): void;
}

/** Codex's own tools, which none of its turns here has. */
const THEIRS: ReadonlySet<string> = new Set(["exec_command", "write_stdin", "apply_patch", "update_plan", "web_search"]);

/**
 * Mitt's two agents on such a program, end to end and offline: the daemon, its
 * runs and the program are real, and its maker's API is a stand-in on this
 * computer. Where there is no such program there is nothing to check.
 */
export async function checkTurnsIn({ id, name: program, found, against, prefix, models, hearsMidTurn, goesOn }: Thinker): Promise<void> {
  if (!found) {
    console.log(`ok - no ${program} here that Mitt works with, so there is nothing to check`);
    return;
  }
  const on = await stage(id);
  const { project, scratch, check } = on;
  delete process.env.MITT_DEMO;

  /** What the agent does next, step by step; the last one stands for all that follow. */
  let steps: ReadonlyArray<Step | (() => Promise<Step>)> = [];
  let at = 0;
  const plays = (...next: typeof steps) => {
    steps = next;
    at = 0;
  };
  /** Whether a helper asks, once the agent has them. */
  let helps: (asked: Asked) => boolean = () => false;
  /** Auto mode's reviewer, which finds everything safe. */
  const isReview = ({ system }: Asked) => system.includes("Judge every question independently");
  const safe = ({ messages }: Asked): Step => {
    const text = (JSON.parse(messages) as { content?: string | { text?: string }[] }[])
      .flatMap(({ content = [] }) => (typeof content === "string" ? content : content.map(({ text = "" }) => text)))
      .find((part) => part.includes('"questions"'))!;
    const { questions } = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { questions: Record<string, unknown> };
    const sure = (yes: string, no: string) => ({ [yes]: 0.97, [no]: 0.03 });
    const one = (id: string) => (id === "risk" ? sure("low", "high") : id === "fits" ? sure("true", "false") : id.startsWith("kind_") ? sure("false", "true") : sure("continue", "escalate"));
    return { text: JSON.stringify({ answers: Object.fromEntries(Object.keys(questions).map((id) => [id, one(id)])) }) };
  };
  const api = await against(found, scratch, async (asked) => {
    if (isReview(asked)) return safe(asked);
    if (helps(asked)) return { text: "The birds are wren, robin and owl." };
    const step = steps[Math.min(at++, steps.length - 1)]!;
    return typeof step === "function" ? step() : step;
  });

  const config = join(process.env.XDG_CONFIG_HOME!, "mitt", "config.json");
  const lists = join(process.env.MITT_HOME!, "models", "openrouter-reference.json");
  for (const [file, content] of [
    [config, { model: `${id}/${models.main}`, tiers: { light: { model: `${id}/${models.light}`, about: "small things" } }, providers: { [id]: { executable: api.program } } }],
    [lists, { version: 1, fetchedAt: new Date().toISOString(), models: [] }],
  ] as const) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(content));
  }

  const { DaemonClient } = await import("mitt-daemon/client");
  const { connect } = await import("../../src/client/index.js");
  const { runDaemon } = await import("../../src/daemon/launch.js");
  const { PARTNER } = await import("../../src/protocol.js");
  const daemon = await runDaemon();
  const client = new DaemonClient(daemon.url, daemon.token);
  const mitt = await connect({ name: "a script", approve: true });

  const tool = (name: string, input: unknown): Step => ({ calls: [{ name: `${prefix}${name}`, input }] });
  const write = (path: string, content: string) => tool("write_file", { path, content });

  try {
    const session = await mitt.start({ project, message: "Write hello.txt.", ...(plays(write("hello.txt", "Hello.\n"), { text: "It is written." }), {}) });

    await check(`a session's turn works on the project with Mitt's tools, and has none of ${program}'s`, async () => {
      const state = await session.follow();
      assert.deepEqual([state.state, state.reply], ["done", "It is written."]);
      assert.equal(await readFile(join(project, "hello.txt"), "utf8"), "Hello.\n");
      assert.match(api.asked[0]!.system, /You are Mitt/);
      assert.ok(api.asked[0]!.tools.includes(`${prefix}write_file`));
      assert.deepEqual(api.asked[0]!.tools.filter((name) => !name.startsWith(prefix) || THEIRS.has(name)), []);
    });

    await check("its next message goes on with the same conversation", async () => {
      plays({ text: "You're welcome." });
      await session.send("Thanks.");
      assert.equal((await session.follow()).reply, "You're welcome.");
      goesOn?.(api.asked.at(-1)!);
      assert.match(api.asked.at(-1)!.messages, /Write hello\.txt\./);
    });

    if (hearsMidTurn) {
      await check("a message sent while it works is read at its next step, and one sent as it ends once the turn is through", async () => {
        const sent: { joined: boolean }[] = [];
        let heard = "";
        plays(async () => {
          sent.push(await session.send("Make it lowercase."));
          // A turn looks for messages several times a second.
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          return write("one.txt", "ONE");
        }, async () => {
          heard = api.asked.at(-1)!.messages;
          return write("one.txt", "one");
        }, async () => {
          sent.push(await session.send("Then write two.txt."));
          return { text: "One is written." };
        }, write("two.txt", "2"), { text: "Two is written." });
        await session.send("Write one.txt.");
        let state = await session.follow();
        if (state.reply !== "Two is written.") state = await session.follow();
        assert.deepEqual(sent.map(({ joined }) => joined), [true, true]);
        assert.match(heard, /one\.txt[^]*Make it lowercase\./);
        assert.equal(state.reply, "Two is written.");
        assert.equal(await readFile(join(project, "two.txt"), "utf8"), "2");
        const { messages } = await session.messages();
        const place = (words: string) => messages.flatMap(({ text }, index) => (text.includes(words) ? [index] : []));
        assert.deepEqual([place("Make it lowercase.").length, place("Then write two.txt.").length], [1, 1]);
        assert.ok(place("Make it lowercase.")[0]! < place("One is written.")[0]!);
        goesOn?.(api.asked.at(-1)!);
      });

      await check("why something was denied is read together with the denial", async () => {
        plays(tool("bash", { command: "touch /tmp-not-yours/x" }), { text: "I left it." });
        await session.send("Touch it.");
        const asks = await session.wait();
        assert.equal(asks.state, "waiting");
        const before = api.asked.length;
        await session.answer(asks.approvals[0]!.id, "deny", "It is outside the project: use notes.txt here.");
        assert.equal((await session.follow()).reply, "I left it.");
        assert.equal(api.asked.length, before + 1);
        assert.match(api.asked.at(-1)!.messages, /[Pp]ermission denied[^]*outside the project: use notes\.txt here/);
      });
    } else {
      await check("a message sent while it works is read once the turn is through", async () => {
        let sent: { joined: boolean } | undefined;
        plays(write("one.txt", "1"), async () => {
          sent = await session.send("Then write two.txt.");
          return { text: "One is written." };
        }, write("two.txt", "2"), { text: "Two is written." });
        await session.send("Write one.txt.");
        let state = await session.follow();
        if (state.reply !== "Two is written.") state = await session.follow();
        assert.equal(sent?.joined, true);
        assert.equal(state.reply, "Two is written.");
        assert.equal(await readFile(join(project, "two.txt"), "utf8"), "2");
        const { messages } = await session.messages();
        assert.equal(messages.filter(({ text }) => text.includes("Then write two.txt.")).length, 1);
      });
    }

    await check("a turn that would leave its task list open is sent back for it once, and the next one is told what is open", async () => {
      const list = (...statuses: string[]) => tool("glove_update_tasks", { todos: statuses.map((status, index) => ({ content: `Step ${index + 1}`, activeForm: `Doing step ${index + 1}`, status })) });
      const notes = async () => (await session.messages()).messages.filter(({ text }) => text.includes('<mitt-note kind="tasks">')).map(({ text }) => text.match(/^- .+$/gm));
      plays(list("in_progress", "pending"), write("three.txt", "3"), { text: "Three is written." }, list("completed", "in_progress"), { text: "Three is written. Which is next?" });
      await session.send("Write three.txt, then ask me for the next.");
      assert.equal((await session.follow()).reply, "Three is written. Which is next?");
      assert.deepEqual(await notes(), [["- [in_progress] Step 1", "- [pending] Step 2"]]);

      plays({ text: "The fourth." });
      await session.send("Which one would you take?");
      assert.equal((await session.follow()).reply, "The fourth.");
      assert.match(api.asked.at(-1)!.messages, /task-list[^]*- \[completed\] Step 1[^]*- \[in_progress\] Step 2/);
      assert.equal((await notes()).length, 1, "it only answered");
    });

    await check(`auto mode's reviewer asks ${program} too`, async () => {
      const before = api.asked.length;
      plays(tool("bash", { command: "touch noted.txt" }), { text: "Noted." });
      await session.send("Note it.", { mode: "auto" });
      const state = await session.follow();
      assert.deepEqual([state.state, state.reply], ["done", "Noted."]);
      const reviews = api.asked.slice(before).filter(isReview);
      assert.ok(reviews.length > 0);
      assert.deepEqual([...new Set(reviews.flatMap(({ tools, effort }) => [tools.length, effort]))], [0, "low"]);
      await readFile(join(project, "noted.txt"));
    });

    await check("the person's own agent answers them with its tool", async () => {
      const { threadId } = await client.callApp<{ threadId: string }>("partner.get");
      plays(tool("send_message", { text: "I'm here." }), { text: "" });
      const run = await client.foundry.send(PARTNER, threadId, "Hello");
      const { status, error } = await run.wait({ timeoutMs: 40_000 });
      assert.equal(status, "completed", error);
      const { messages } = await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 50 });
      assert.deepEqual(messages.flatMap(({ tool_calls = [] }) => tool_calls.map(({ tool_name, input_args }) => [tool_name, (input_args as { text: string }).text])), [["send_message", "I'm here."]]);
    });

    await check(`it sends out a helper on a tier of ${program}'s, which works in one of its own`, async () => {
      const isHelper = ({ system }: Asked) => system.includes("You help another agent");
      const { threadId } = await client.callApp<{ threadId: string }>("partner.get");
      const before = api.asked.length;
      helps = isHelper;
      plays(tool("glove_invoke_subagent", { name: "helper-light", prompt: "Name three birds." }), tool("send_message", { text: "Wren, robin, owl." }), { text: "" });
      const run = await client.foundry.send(PARTNER, threadId, "Name three birds");
      const { status, error } = await run.wait({ timeoutMs: 40_000 });
      assert.equal(status, "completed", error);
      const [helper] = api.asked.slice(before).filter(isHelper);
      assert.ok(helper?.model.includes(models.light), helper?.model);
      assert.match(helper!.messages, /Name three birds\./);
      assert.deepEqual(helper!.tools.filter((name) => /mitt_(start|send)|send_message/.test(name)), [], "it changes nothing");
      assert.match(api.asked.at(-1)!.messages, /wren, robin and owl/);
    });

    console.log(`\n${on.passed} checks passed`);
  } catch (error) {
    console.log("last asked:", api.asked.slice(-3).map(({ system, messages }) => [system.slice(-200), messages.slice(-900)]));
    throw error;
  } finally {
    await daemon.stop();
    await api.close();
    await on.clear();
  }
}
