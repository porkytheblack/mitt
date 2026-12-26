import assert from "node:assert/strict";
import { test } from "node:test";
import { newsBetween, type Moment } from "../lib/alerts";
import type { ListedSession } from "../lib/types";

const at = "2026-12-25T12:00:00.000Z";
const session = (id: string, running: boolean, settings = {}): ListedSession => ({
  id, instanceId: "p1", instance: { id: "p1", name: "paperplane", root: "/work/paperplane" }, title: id, createdAt: at, updatedAt: at, workspace: { kind: "project", root: "/work/paperplane" }, settings, running,
});
const moment = (sessions: ListedSession[], ...waiting: string[]): Moment => ({ sessions, waiting: new Set(waiting) });
const inWords = (before: Moment, now: Moment) => newsBetween(before, now).map(({ session: { id }, kind }) => `${id} ${kind}`);

test("a session that stopped working is done, one that began or goes on is no news", () => {
  assert.deepEqual(inWords(moment([session("lamp", true)]), moment([session("lamp", false)])), ["lamp done"]);
  assert.deepEqual(inWords(moment([session("lamp", false)]), moment([session("lamp", true)])), []);
  assert.deepEqual(inWords(moment([session("lamp", true)]), moment([session("lamp", true)])), []);
  assert.deepEqual(inWords(moment([]), moment([session("lamp", false)])), []);
});

test("a question is told once, and a turn that ended to wait for its answer isn't done", () => {
  const working = moment([session("lamp", true)]);
  const asks = moment([session("lamp", true)], "lamp");
  assert.deepEqual(inWords(working, asks), ["lamp asks"]);
  assert.deepEqual(inWords(asks, moment([session("lamp", false)], "lamp")), []);
  assert.deepEqual(inWords(moment([session("lamp", false)], "lamp"), moment([session("lamp", true)])), []);
});

test("what another agent started tells the person only what it asks", () => {
  const from = { from: { name: "codex" } };
  assert.deepEqual(inWords(moment([session("lamp", true, from)]), moment([session("lamp", false, from)])), []);
  assert.deepEqual(inWords(moment([session("lamp", true, from)]), moment([session("lamp", true, from)], "lamp")), ["lamp asks"]);
});
