import assert from "node:assert/strict";
import { test } from "node:test";
import { kitOfSession, lookOfKit, missingFrom, threadOf, type Kits, type KitView } from "../lib/kits";
import { noticeLine, noticeOf } from "../lib/notices";
import { slashCommands, type Setup } from "../lib/setup";
import type { SessionInfo } from "../lib/types";

const kit = (id: string, more: Partial<KitView> = {}): KitView => ({
  id,
  title: id,
  description: "",
  icon: "cube",
  color: "orange",
  origin: "user",
  path: `/kits/${id}`,
  starters: [],
  off: [],
  has: { skills: 0, commands: 0, agents: 0, hooks: 0, servers: 0 },
  needs: [],
  ...more,
});
const kitsOf = (...kits: ReadonlyArray<KitView>) => ({ of: (id: string | undefined) => kits.find((one) => one.id === id) }) as Kits;
const info = (more: Partial<SessionInfo> = {}) => more as SessionInfo;

test("a session goes by the kit it began with, or by the one it goes on with where that can't be used", () => {
  const kits = kitsOf(kit("coding"), kit("models"), kit("broken", { problem: "its kit.json can't be read" }));
  assert.equal(kitOfSession(kits, "models", undefined)?.id, "models");
  assert.equal(kitOfSession(kits, "broken", info({ kit: { id: "coding" } }))?.id, "coding");
  assert.equal(kitOfSession(kits, "removed", info({ kit: { id: "coding" } }))?.id, "coding");
  // Until the daemon has said which, none is claimed.
  assert.equal(kitOfSession(kits, "removed", undefined), undefined);
});

test("a kit's look falls back where the page doesn't know its icon or colour", () => {
  assert.deepEqual(lookOfKit(kit("a")), { icon: "cube", kind: "image" });
  assert.deepEqual(lookOfKit(kit("a", { icon: "rocket", color: "gold" })), { icon: "box", kind: "quiet" });
  assert.equal(threadOf(kit("coding")), undefined);
  assert.equal(threadOf(kit("models")), "#f47645");
});

test("only what a kit can't do without counts as missing", () => {
  const need = { command: "node", for: "its scripts", optional: false, found: true };
  const kits = kit("models", { needs: [need, { ...need, command: "blender", found: false }, { ...need, command: "openscad", found: false, optional: true }] });
  assert.deepEqual(missingFrom(kits).map(({ command }) => command), ["blender"]);
});

test("what a session on another kit runs by name is what it says, not what the project has", () => {
  const part = { id: "x", description: "", origin: "user", path: "", on: true, editable: true } as const;
  const setup = {
    commands: [{ ...part, name: "tidy" }, { ...part, name: "off", on: false }, { ...part, name: "hidden", shadowed: true }],
    skills: [{ ...part, name: "notes", byPerson: true, argumentHint: "[since]" }, { ...part, name: "only-mitt", byPerson: false }],
  } as unknown as Setup;
  const offered = [{ name: "old", description: "", kind: "command" as const }];
  const own = [{ name: "render", description: "", kind: "command" as const }];
  assert.deepEqual(slashCommands(setup, offered, own), own);
  assert.deepEqual(slashCommands(setup, offered).map(({ name, argumentHint }) => [name, argumentHint]), [["tidy", undefined], ["notes", "[since]"]]);
  assert.deepEqual(slashCommands(undefined, offered), offered);
});

test("a kit that can't be used is said in the thread, with what is used instead", () => {
  const notice = noticeOf("mitt.kit.problem", { kit: "coding", problem: 'There is no kit called "models". Coding is used instead.' });
  assert.deepEqual(notice && noticeLine(notice), { verb: "Not the kit you chose", target: 'There is no kit called "models". Coding is used instead.', status: "error" });
});
