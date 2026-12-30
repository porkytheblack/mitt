import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";

const scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-task-list-")));
const saved = process.env.MITT_HOME;
process.env.MITT_HOME = join(scratch, "home");
after(async () => {
  if (saved === undefined) delete process.env.MITT_HOME;
  else process.env.MITT_HOME = saved;
  await rm(scratch, { recursive: true, force: true });
});

const { Glove } = await import("glove-core");
const { OpenTasks, standingTasks } = await import("../agents/coder/task-list.js");
const { DemoModel } = await import("../src/models/demo-model.js");
const { mittNote } = await import("../src/protocol.js");
const { FileStore } = await import("../src/state/file-store.js");
type DemoStep = ReturnType<ConstructorParameters<typeof DemoModel>[1]>;

const list = (...statuses: string[]): DemoStep => ({ call: "glove_update_tasks", input: { todos: statuses.map((status, index) => ({ content: `Step ${index + 1}`, activeForm: `Doing step ${index + 1}`, status })) } });
const look: DemoStep = { call: "look", input: {} };

let conversations = 0;
/** One conversation, each of whose turns is a run of its own that plays its steps and may then be sent back. */
function conversation() {
  const id = `list-${++conversations}`;
  const seen: string[] = [];
  const turn = async (steps: ReadonlyArray<DemoStep>, { changes = 0 } = {}) => {
    const store = await FileStore.open(id);
    let at = 0;
    const model = new DemoModel("list", ({ context }) => {
      seen.push(context);
      return steps[at++] ?? { say: "Done." };
    });
    const glove = new Glove({ model, store, systemPrompt: "", serverMode: true, compaction_config: { compaction_instructions: "" } })
      .fold({ name: "look", description: "Looks", inputSchema: z.object({}), do: async () => ({ status: "success", data: "seen" }) });
    glove.addContextProvider(() => standingTasks(store), { delivery: "iteration", key: "task-list" });
    const agent = glove.build();
    const tasks = new OpenTasks(agent.store, { total: changes });
    tasks.follow(agent);
    await agent.processRequest("Go on.");
    const note = await tasks.next();
    if (note !== undefined) await agent.processRequest(mittNote("tasks", note), undefined, { from: "host" });
    return { note, again: await tasks.next() };
  };
  return { id, seen, turn };
}
const openIn = (note: string | undefined) => note?.match(/^- .+$/gm);

test("a turn that did something is asked once for what its list still has open", async () => {
  const { turn } = conversation();
  const { note, again } = await turn([list("in_progress", "pending"), look]);
  assert.deepEqual(openIn(note), ["- [in_progress] Step 1", "- [pending] Step 2"]);
  assert.equal(again, undefined, "one round, whatever came of it");
});

test("nothing is asked when all is done, when there is no list, or when the turn only answered", async () => {
  const { turn } = conversation();
  assert.equal((await turn([look])).note, undefined);
  assert.equal((await turn([list("in_progress"), look, list("completed")])).note, undefined);
  const cutOff = conversation();
  await (await FileStore.open(cutOff.id)).addTasks([{ id: "1", content: "Step 1", activeForm: "Doing step 1", status: "in_progress" }]);
  assert.equal((await cutOff.turn([])).note, undefined);
});

test("what was left open on purpose isn't asked for again until the work goes on", async () => {
  const { turn } = conversation();
  assert.ok((await turn([list("completed", "pending"), look])).note);
  assert.equal((await turn([look])).note, undefined);
  assert.deepEqual(openIn((await turn([look], { changes: 1 })).note), ["- [pending] Step 2"]);
  assert.deepEqual(openIn((await turn([list("completed", "in_progress"), look])).note), ["- [in_progress] Step 2"], "it is another list");
});

test("the agent has its list before it at each step as long as something is open, also in a run of its own", async () => {
  const { turn, seen } = conversation();
  await turn([list("in_progress", "pending"), list("completed", "in_progress")]);
  const lines = (context: string) => context.match(/^- .+$/gm) ?? [];
  assert.deepEqual(seen.slice(0, 3).map(lines), [[], ["- [in_progress] Step 1", "- [pending] Step 2"], ["- [completed] Step 1", "- [in_progress] Step 2"]]);
  seen.length = 0;
  await turn([list("completed", "completed")]);
  assert.deepEqual(seen.map(lines), [["- [completed] Step 1", "- [in_progress] Step 2"], []]);
});
