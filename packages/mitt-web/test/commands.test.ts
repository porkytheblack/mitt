import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { addressesOf, CommandsWatch, endOf, isFailed, nameOf, type SessionCommand } from "../lib/commands";
import { settle, StandInDaemon, Unreachable } from "./fixtures/daemon";

const running = (id: string, more: Partial<SessionCommand> = {}): SessionCommand => ({ threadId: "s1", id, command: "npm run dev", startedAt: "2026-12-29T10:00:00.000Z", ports: [], ...more });
const ended = (more: Partial<NonNullable<SessionCommand["ended"]>> = {}) => ({ at: "2026-12-29T10:05:00.000Z", code: null, ...more });

describe("a command a session left running", () => {
  test("goes by what it is for, and is opened where it listens", () => {
    assert.equal(nameOf(running("bg1", { description: "The dev server" })), "The dev server");
    assert.equal(nameOf(running("bg1", { command: "npm test\necho done" })), "npm test");
    const command = running("bg1", { ports: [5173] });
    assert.deepEqual(addressesOf(command, undefined), ["http://localhost:5173"]);
    assert.deepEqual(addressesOf(command, "farm"), [], "another computer's isn't on this one");
    assert.deepEqual(addressesOf({ ...command, ended: ended() }, undefined), []);
  });

  test("says how it ended, and whether anybody meant it to", () => {
    const ends = [ended({ code: 0 }), ended({ code: 1 }), ended({ signal: "SIGKILL" }), ended({ signal: "SIGTERM", by: "person" }), ended({ by: "daemon" })];
    assert.deepEqual(ends.map(endOf), ["Finished", "Exit code 1", "Killed by SIGKILL", "You stopped it", "Stopped when Mitt was"]);
    assert.deepEqual(ends.map(isFailed), [false, true, true, false, false]);
  });
});

describe("what sessions left running", () => {
  const { fetch } = globalThis;
  let there: SessionCommand[] | undefined;
  let daemon: StandInDaemon;
  let seen: Array<ReadonlyArray<SessionCommand>>;
  let watch: CommandsWatch;
  const ids = () => seen.at(-1)!.map(({ threadId, id, ended: end }) => `${threadId} ${id}${end ? " ended" : ""}`);

  beforeEach(async () => {
    there = [running("bg1")];
    seen = [];
    daemon = new StandInDaemon({
      "commands.list": () => {
        if (!there) throw new Unreachable();
        return { commands: [...there] };
      },
    });
    Object.assign(globalThis, { fetch: daemon.fetch });
    watch = new CommandsWatch(daemon.hub, (known) => seen.push(known));
    await settle();
  });
  afterEach(() => {
    watch.stop();
    Object.assign(globalThis, { fetch });
  });

  test("follows them as they start and end, without asking again", async () => {
    daemon.tell("commands.changed", { ...running("bg1", { threadId: "s2" }) });
    daemon.tell("commands.changed", { ...running("bg1", { ended: ended() }) });
    daemon.tell("machines.changed", { threadId: "s3" });
    assert.deepEqual(ids(), ["s1 bg1 ended", "s2 bg1"]);
    assert.deepEqual(daemon.asked, ["commands.list"]);
  });

  test("asks again when the daemon is another one, and what is told meanwhile counts", async () => {
    let answer = () => {};
    daemon.hold = new Promise((resolve) => (answer = resolve));
    daemon.comesBack();
    await settle();
    daemon.tell("commands.changed", { ...running("bg1", { ended: ended() }) });
    answer();
    await settle();
    assert.deepEqual(ids(), ["s1 bg1 ended"]);
  });

  test("stay as they were while nobody answers, and are followed no longer than wanted", async () => {
    there = undefined;
    daemon.comesBack();
    await settle();
    assert.deepEqual(ids(), ["s1 bg1"]);
    watch.stop();
    assert.ok(!daemon.isFollowed);
  });
});
