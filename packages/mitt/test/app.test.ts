import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { DaemonApp, ProjectInstance } from "mitt-daemon";
import { mittApp } from "../src/daemon/app.js";
import { MODE_SETTING, PROMPT_BLOCKED_EVENT, REVIEW_EVENT } from "../src/protocol.js";
import type { ProjectSummary } from "../src/setup/types.js";
import { FileStore } from "../src/state/file-store.js";
import { keepImage } from "../src/state/images.js";
import { scratchDir, uploadsDir } from "../src/state/paths.js";

/*
 * Folders that aren't there: in the temporary one, which Mitt counts as
 * the agent's to work in, a project would have no outside.
 */
const NOWHERE = "/no-such-folder";
const root = join(NOWHERE, "lamp");

const scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-app-")));
const { XDG_CONFIG_HOME, MITT_HOME } = process.env;
Object.assign(process.env, { XDG_CONFIG_HOME: join(scratch, "config"), MITT_HOME: join(NOWHERE, "home") });
after(async () => {
  for (const [name, value] of Object.entries({ XDG_CONFIG_HOME, MITT_HOME })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(scratch, { recursive: true, force: true });
});
await mkdir(join(scratch, "config", "mitt"), { recursive: true });
const configure = (config: object) => writeFile(join(scratch, "config", "mitt", "config.json"), JSON.stringify(config));
const instance = (settings: object = {}) => ({ id: "lamp", root, agent: { context: { settings } } }) as unknown as ProjectInstance;

describe("what a driver is told of a call that asks", () => {
  type Place = Parameters<NonNullable<DaemonApp["aboutApproval"]>>[1];
  const review = (uid: string, verdict: string, reason: string) => ({ type: `agent.${REVIEW_EVENT}`, data: { uid, verdict, reason } });
  const about = (toolName: string, toolInput: unknown, { events = [], settings, worktree = root, uid }: { events?: unknown[]; settings?: object; worktree?: string; uid?: string } = {}) =>
    mittApp.aboutApproval!({ toolName, toolInput, ...(uid ? { toolCallUid: uid } : {}) } as Parameters<NonNullable<DaemonApp["aboutApproval"]>>[0], { instance: instance(settings), thread: { id: "session", settings: {}, workspace: { kind: "project", root: worktree } }, events } as unknown as Place);

  test("whose it is: the person's own when auto mode's reviewer couldn't allow it either", async () => {
    await configure({ permission: { mcp: { linear: "ask" } } });
    for (const [tool, input] of [
      ["bash", { command: "cat .env" }],
      ["bash", { command: `touch ${join(NOWHERE, "elsewhere", "notes.txt")}` }],
      ["read_file", { path: ".env" }],
      ["write_file", { path: "mitt.json", content: "{}" }],
      ["edit_file", { path: ".git/hooks/pre-commit" }],
      ["mcp__linear__create_issue", {}],
    ] as const) {
      const { reserved, reason } = await about(tool, input);
      assert.equal(reserved, true, `${tool} ${JSON.stringify(input)}`);
      assert.ok(reason, `${tool} says why`);
    }
    for (const [tool, input] of [["bash", { command: "make" }], ["write_file", { path: "src/a.ts", content: "" }], ["mcp__github__comment", {}]] as const) {
      assert.equal((await about(tool, input)).reserved, undefined, `${tool} ${JSON.stringify(input)}`);
    }
  });

  test("the files it was handed are the session's to work on", async () => {
    const command = (session: string) => ({ command: `python3 render.py ${join(uploadsDir(session), "lamp.json")}` });
    assert.equal((await about("bash", command("session"))).reserved, undefined);
    assert.equal((await about("bash", command("another"))).reserved, true);
  });

  test("the rules are those of the folder the session works in, with what the person allowed since", async () => {
    await configure({});
    const worktree = join(NOWHERE, "worktree");
    assert.equal((await about("write_file", { path: join(worktree, "a.ts") }, { worktree })).reserved, undefined);
    assert.equal((await about("bash", { command: `touch ${join(root, "a.ts")}` }, { worktree })).reserved, true, "the project's own checkout is outside a worktree");
  });

  test("why it asks: the reviewer's own reason, if it left it with the person", async () => {
    await configure({});
    const make = { command: "make deploy" };
    assert.deepEqual(await about("bash", make), { reason: "it runs a command that is not on Mitt's read-only list" });
    assert.deepEqual(await about("bash", make, { uid: "c1", events: [review("c1", "escalate", "it deploys")] }), { reason: "it deploys" });
    // It left the call with the person because the session is no longer in auto mode, not for anything the reviewer said.
    assert.deepEqual(await about("bash", make, { uid: "c1", events: [review("c1", "escalate", "it deploys"), review("c1", "continue", "it is fine")] }), { reason: "it runs a command that is not on Mitt's read-only list" });
    assert.deepEqual(await about("bash", make, { uid: "c2", events: [review("c1", "escalate", "it deploys")] }), { reason: "it runs a command that is not on Mitt's read-only list" });
    assert.deepEqual(await about("mcp__github__comment", {}), {});
  });
});

describe("what a driver is told of a turn besides what its agent said", () => {
  type Events = Parameters<NonNullable<DaemonApp["aboutTurn"]>>[0];
  const about = (...events: Array<[string, object]>) => mittApp.aboutTurn!(events.map(([type, data]) => ({ type: `agent.${type}`, data })) as unknown as Events);

  test("what went wrong on the way, and why the reply isn't whole", () => {
    assert.deepEqual(about([PROMPT_BLOCKED_EVENT, { reason: "no deploys from here" }], ["model_response_incomplete", { reason: "length", continued: false }]), [
      "A hook refused a message, so the agent never got it: no deploys from here",
      "The reply stopped at the most the model may write. Ask it to go on.",
    ]);
  });

  test("nothing of one that went as it should", () => {
    assert.deepEqual(about(["turn_start", {}], ["text_delta", { text: "Hello." }], ["model_response_incomplete", { reason: "length", continued: true }], ["turn_end", { status: "success" }]), []);
  });
});

describe("the models clients show of a project", () => {
  const models = async (config: object) => {
    await configure(config);
    const { model, modelProblem, reviewer, reviewerProblem } = (await mittApp.describe!(instance())) as ProjectSummary;
    return { model, modelProblem, reviewer, reviewerProblem };
  };
  const { fetch } = globalThis;
  before(() => void (globalThis.fetch = (() => Promise.reject(new Error("no network in this test"))) as typeof globalThis.fetch));
  after(() => void (globalThis.fetch = fetch));
  const providers = { anthropic: { apiKey: "not-a-key" } };

  test("its sessions' and auto mode's reviewer's, each once", async () => {
    const model = "anthropic/one";
    assert.deepEqual(await models({ providers, model }), { model, modelProblem: undefined, reviewer: model, reviewerProblem: undefined });
    assert.equal((await models({ providers, model, auto: { classifier: "anthropic/small" } })).reviewer, "anthropic/small");
    assert.equal((await models({ providers, model, auto: { classifier: "anthropic/small", decider: "anthropic/large" } })).reviewer, "anthropic/small, then anthropic/large");
  });

  test("why one can't be used, of the two that one", async () => {
    const answer = await models({ providers, model: "anthropic/one", auto: { classifier: "openai/small" } });
    assert.equal(answer.model, "anthropic/one");
    assert.equal(answer.reviewer, undefined);
    assert.match(answer.reviewerProblem!, /openai/);
  });
});

describe("a message that joins a turn", () => {
  type Joining = Parameters<NonNullable<DaemonApp["joining"]>>[0];
  const modeFor = (settings: object, context?: object) => mittApp.joining!({ settings, context } as unknown as Joining).metadata?.mode;

  test("is in the mode it was sent in, else the session's, else build", () => {
    assert.equal(modeFor({ [MODE_SETTING]: "auto" }, { mode: "plan" }), "plan");
    assert.equal(modeFor({ [MODE_SETTING]: "auto" }), "auto");
    assert.equal(modeFor({}), "build");
    assert.equal(modeFor({ [MODE_SETTING]: "yolo" }, { mode: "root" }), "build");
  });
});

test("all that Mitt writes for a session is named, for the daemon to delete with it", async () => {
  const { MITT_HOME: usual } = process.env;
  process.env.MITT_HOME = join(scratch, "home");
  try {
    const [gone, stays] = ["conversation_gone", "conversation_stays"];
    for (const id of [gone, stays]) {
      await (await FileStore.open(id)).appendMessages([{ sender: "user", text: `hello from ${id}` }]);
      await keepImage(id, new Uint8Array([1, 2, 3]), "image/png");
    }
    assert.ok(mittApp.keeps!(gone).includes(scratchDir(gone)));
    for (const path of mittApp.keeps!(gone)) await rm(path, { recursive: true, force: true });
    const left = (await readdir(join(scratch, "home"), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
    assert.ok(left.length > 0);
    for (const path of left) assert.ok(mittApp.keeps!(stays).some((kept) => path.startsWith(kept)), `${path} is the other session's`);
  } finally {
    process.env.MITT_HOME = usual;
  }
});
