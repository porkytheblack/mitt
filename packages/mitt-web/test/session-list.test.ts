import assert from "node:assert/strict";
import { test } from "node:test";
import { byTime, groupSessions, isArchived, isAway } from "../lib/session-list";
import { usualPlace } from "../lib/start";
import type { ListedSession, Workplace } from "../lib/types";

const NOW = new Date(2026, 11, 25, 12, 0).getTime();
const HOUR = 3_600_000;
const NONE: ReadonlySet<string> = new Set();

const session = (id: string, hoursAgo: number, more: Partial<ListedSession> = {}): ListedSession => {
  const at = new Date(NOW - hoursAgo * HOUR).toISOString();
  const project = { id: "p1", name: "paperplane", root: "/work/paperplane" };
  return { id, instanceId: project.id, instance: project, title: id, createdAt: at, updatedAt: at, workspace: { kind: "project", root: project.root }, settings: {}, running: false, ...more };
};
const archived = { settings: { archived: true } };

/** The groups in a few words: `Today: a b`, `By codex: c`. */
const inWords = (sessions: ListedSession[], { pinned = NONE, waiting = NONE, query = "", agent = "" } = {}) => {
  const { groups, background, started, archived: away } = groupSessions(sessions, { pinned, waiting, query, now: NOW, isBackground: ({ settings }) => (settings?.from as { name?: string } | undefined)?.name === agent });
  const said = (heading: string, sessions: ReadonlyArray<ListedSession>) => `${heading}: ${sessions.map(({ id }) => id).join(" ")}`;
  return [...groups.map((group) => said(group.heading, group.sessions)), ...(background.length ? [said("Background", background)] : []), ...started.map((group) => said(`By ${group.by}`, group.sessions)), ...(away.length ? [said("Archived", away)] : [])];
};

test("sessions stand under when they last changed, the pinned ones first", () => {
  const all = [session("now", 0), session("morning", 9), session("yesterday", 20), session("monday", 80), session("autumn", 24 * 60)];
  assert.deepEqual(inWords(all), ["Today: now morning", "Yesterday: yesterday", "This week: monday", "Earlier: autumn"]);
  assert.deepEqual(inWords(all, { pinned: new Set(["autumn"]) })[0], "Pinned: autumn");
});

test("what another agent started stands apart from the person's own, unless they pinned it", () => {
  const by = (name: string) => ({ settings: { from: { name } } });
  const all = [session("own", 1), session("sum", 0, by("Mitt")), session("docs", 2, by("codex")), session("tests", 30, by("Mitt")), session("away", 3, { settings: { ...by("Mitt").settings, archived: true } })];
  assert.deepEqual(inWords(all), ["Today: own", "By Mitt: sum tests", "By Codex: docs", "Archived: away"]);
  assert.deepEqual(inWords(all, { pinned: new Set(["docs"]) }), ["Pinned: docs", "Today: own", "By Mitt: sum tests", "Archived: away"]);
  assert.deepEqual(inWords(all, { agent: "Mitt" }), ["Today: own", "Background: sum tests", "By Codex: docs", "Archived: away"], "the person's own agent works in the background");
  assert.deepEqual(inWords(all, { agent: "Mitt", pinned: new Set(["sum"]) }), ["Pinned: sum", "Today: own", "Background: tests", "By Codex: docs", "Archived: away"]);
  assert.deepEqual(byTime([all[1]!, all[3]!], NONE, NOW).map(({ heading, sessions }) => [heading, sessions.length]), [["Today", 1], ["Yesterday", 1]]);
});

test("an archived session is out of the lists, unless something goes on in it", () => {
  const away = session("away", 1, archived);
  assert.equal(isArchived(away), true);
  assert.deepEqual(inWords([session("here", 1), away]), ["Today: here", "Archived: away"]);
  assert.deepEqual(inWords([away], { pinned: new Set(["away"]) }), ["Archived: away"]);
  assert.deepEqual(inWords([{ ...away, running: true }]), ["Today: away"]);
  assert.equal(isAway(away, new Set(["away"])), false);
  // Only what the page and the terminal write counts.
  assert.equal(isArchived(session("odd", 1, { settings: { archived: "yes" } })), false);
});

test("a project's next session works where the person's latest one there does", () => {
  const at = (kind: Workplace, more: Partial<ListedSession> = {}) => session(kind, 1, { workspace: { kind, root: "/somewhere" }, ...more });
  const elsewhere = { instance: { id: "p2", name: "shop", root: "/work/shop" } };
  const sent = at("worktree", { settings: { from: { name: "codex" } } });
  assert.equal(usualPlace([at("worktree", elsewhere), sent, at("sandbox"), at("project")], "/work/paperplane"), "sandbox");
  assert.equal(usualPlace([at("sandbox")], "/work/shop"), "project");
  assert.equal(usualPlace([], undefined), "project");
});

test("a search goes over titles, projects and who started a session, the archived ones too", () => {
  const all = [
    session("lamp", 1, { title: "Bend the lamp's arm" }),
    session("sent", 2, { title: "Tidy the docs", settings: { from: { name: "codex" } } }),
    session("old", 3, { title: "The lamp's foot", ...archived }),
  ];
  assert.deepEqual(inWords(all, { query: "LAMP the" }), ["Today: lamp", "Archived: old"]);
  assert.deepEqual(inWords(all, { query: "paperplane tidy" }), ["By Codex: sent"]);
  assert.deepEqual(inWords(all, { query: "codex" }), ["By Codex: sent"]);
  assert.deepEqual(inWords(all, { query: "chair" }), []);
});
