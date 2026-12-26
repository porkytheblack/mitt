import assert from "node:assert/strict";
import { test } from "node:test";
import { InTurn } from "../src/in-turn.js";

test("work on one thing goes one after another, whatever became of the last, and on others at once", async () => {
  const turns = new InTurn();
  const log: string[] = [];
  const step = (name: string, { fails = false } = {}) => async () => {
    log.push(`${name} starts`);
    await new Promise((resolve) => setImmediate(resolve));
    log.push(`${name} ends`);
    if (fails) throw new Error(name);
    return name;
  };
  const [first, second, other] = await Promise.allSettled([turns.run("a", step("a1", { fails: true })), turns.run("a", step("a2")), turns.run("b", step("b1"))]);
  assert.deepEqual([first.status, second.status, other.status], ["rejected", "fulfilled", "fulfilled"]);
  assert.deepEqual(log.filter((line) => line.startsWith("a")), ["a1 starts", "a1 ends", "a2 starts", "a2 ends"]);
  assert.ok(log.indexOf("b1 starts") < log.indexOf("a1 ends"));
});
