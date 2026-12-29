import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";
import { DaemonError, type ThreadNews, type ThreadState } from "mitt-daemon/client";
import { sessionNews } from "../agents/partner/news.js";
import { partnerPrompt } from "../agents/partner/prompt.js";
import { partnerWebTools } from "../agents/partner/tools/web.js";
import { instantAt, shownIn } from "../src/partner/clock.js";
import { preferencesOf } from "../src/partner/preferences.js";
import { toolsFor, type Setting } from "../src/mcp/tools.js";
import { PREFERENCES_SOURCE } from "../src/protocol.js";
import type { WebConfig } from "../src/project/web-config.js";
import { refusal, scene } from "./fixtures/mitt-api.js";

describe("times as the person says them", () => {
  const at = (local: string, zone: string) => instantAt(local, zone)?.toISOString();

  test("are in their time zone, on either side of a change of the clocks", () => {
    assert.equal(at("2027-01-04T09:00", "Europe/Rome"), "2027-01-04T08:00:00.000Z");
    assert.equal(at("2027-07-04 09:00", "Europe/Rome"), "2027-07-04T07:00:00.000Z");
    assert.equal(at("2027-03-28T03:30", "Europe/Rome"), "2027-03-28T01:30:00.000Z");
    assert.equal(at("2027-03-14T00:30", "America/New_York"), "2027-03-14T05:30:00.000Z");
    assert.equal(at("2027-01-04T09:00:00", "Asia/Kolkata"), "2027-01-04T03:30:00.000Z");
    assert.equal(at("2027-01-01T00:15", "Pacific/Auckland"), "2026-12-31T11:15:00.000Z");
  });

  test("are no time when there is none such", () => {
    for (const no of ["tomorrow", "09:00", "2027-02-30T09:00", "2027-01-04T25:00", "2027-01-04T09:00Z"]) assert.equal(at(no, "UTC"), undefined, no);
  });

  test("are shown as theirs", () => {
    assert.match(shownIn("Europe/Rome", new Date("2027-01-04T08:00:00Z")), /^Monday,? 4 January 2027, 09:00$/);
  });
});

describe("what the person's agent goes by", () => {
  test("is Mitt, with a brief at eight, until they say otherwise", () => {
    const { timeZone, ...rest } = preferencesOf({ name: "Mitt", settings: {} });
    assert.deepEqual(rest, { name: "Mitt", brief: "08:00", briefOn: true });
    assert.equal(timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  test("changes key by key, and it is told each time", async (t) => {
    const { api } = await scene(t);
    await api.call("partner.set", { name: "Ada", person: "Sam", timeZone: "Europe/Rome" });
    await api.call("partner.set", { brief: "07:15", briefOn: false });
    assert.deepEqual(await api.call("partner.get"), { threadId: "partner-thread", running: false, name: "Ada", person: "Sam", timeZone: "Europe/Rome", brief: "07:15", briefOn: false });
    const { person, brief } = await api.call<{ person?: string; brief: string }>("partner.set", { person: null, brief: null });
    assert.deepEqual([person, brief], [undefined, "08:00"]);
    assert.deepEqual(api.told, Array(3).fill(`partner ${PREFERENCES_SOURCE}`));
  });

  test("takes nothing that means nothing", async (t) => {
    const { api } = await scene(t);
    await assert.rejects(api.call("partner.set", { timeZone: "Mars/Base" }), refusal(/no time zone/));
    await assert.rejects(api.call("partner.set", { brief: "8" }), refusal(/looks like 08:00/));
    await assert.rejects(api.call("partner.set", { name: "  " }), refusal(/name/));
    await assert.rejects(api.call("partner.set", { mood: "good" }), refusal(/mood/));
    assert.deepEqual(api.told, []);
  });
});

describe("what it hears of a session", () => {
  const session: ThreadState = { instanceId: "p", threadId: "s1", title: "Fix the sum", root: "/work/shop", state: "done", approvals: [], reply: "Fixed." };
  const approval = { id: "a1", runId: "r", tool: "bash", input: { command: "git push" }, since: new Date().toISOString() };
  const news = (state: ThreadNews["state"], approvals: string[] = []): ThreadNews => ({ instanceId: "p", threadId: "s1", state, approvals });
  const hear = (what: ThreadNews, now: ThreadState | Error) =>
    sessionNews(what, { state: async () => { if (now instanceof Error) throw now; return now; } });

  test("is how it stands now, with nothing to wait for or open", async () => {
    const done = await hear(news("done"), session);
    assert.match(done!, /^Session "s1", "Fix the sum", in "\/work\/shop": its turn is done\./);
    assert.match(done!, /not your user's:\nFixed\.$/);
    assert.match(done!, /take the next step they would want, or offer it/);
    assert.doesNotMatch(done!, /mitt_wait|undefined/);
  });

  test("says what it may answer itself, and what only the person may", async () => {
    const waiting = (more: object) => hear(news("waiting", ["a1"]), { ...session, state: "waiting", approvals: [{ ...approval, ...more }], reply: undefined });
    const own = await waiting({ reason: "it wasn't asked for" });
    assert.match(own!, /You may answer this for your user, with mitt_answer\..*\n- approval "a1".*git push.*It asks because "it wasn't asked for"\n.*ask them\. With this session's id in send_message/);
    const theirs = await waiting({ reserved: true });
    assert.match(theirs!, /Only your user can allow this; you may deny it:\n- approval "a1".*git push.*\nAsk them/);
    assert.doesNotMatch(theirs!, /You may answer/);
    for (const text of [own, theirs]) assert.doesNotMatch(text!, /mitt_wait|undefined/);
  });

  test("is nothing once the person has answered, or the session is gone", async () => {
    assert.equal(await hear(news("waiting", ["a1"]), { ...session, state: "working" }), undefined);
    assert.equal(await hear(news("waiting", ["a1"]), { ...session, state: "waiting", approvals: [{ ...approval, id: "a2" }] }), undefined);
    assert.equal(await hear(news("done"), new DaemonError("No thread s1.", 404)), undefined);
    await assert.rejects(hear(news("done"), new DaemonError("It broke.", 500)), /broke/);
  });

  test("tells of a turn that ended though another has begun", async () => {
    assert.match((await hear(news("done"), { ...session, state: "working" }))!, /The turn you gave it is over/);
  });
});

describe("the tools it drives sessions with", () => {
  const setting: Setting = { approve: true, mode: "auto", where: "this computer", folders: { told: "" } as Setting["folders"], workplace: "sandbox", isTold: true };
  const named = (one: Setting) => toolsFor(one).map(({ name }) => name);

  test("are those of any driver that may answer for the person, but it looks where they wait", () => {
    assert.deepEqual(named(setting), ["mitt_projects", "mitt_start", "mitt_send", "mitt_look", "mitt_read", "mitt_answer", "mitt_output", "mitt_stop"]);
    assert.deepEqual(named({ ...setting, isTold: false }), ["mitt_projects", "mitt_start", "mitt_send", "mitt_wait", "mitt_read", "mitt_answer", "mitt_output", "mitt_stop"]);
  });

  test("tell it nowhere to wait, and where sessions work", () => {
    const told = JSON.stringify(toolsFor(setting).map(({ description, takes }) => [description, z.toJSONSchema(z.strictObject(takes))]));
    assert.doesNotMatch(told, /mitt_wait/);
    assert.match(told, /Default: sandbox/);
    assert.match(told, /Default: auto/);
    assert.match(told, /name it in files of send_message/);
    assert.doesNotMatch(told, /new folder of its own/);
    assert.match(JSON.stringify(toolsFor({ ...setting, makesFolders: true }).map(({ takes }) => z.toJSONSchema(z.strictObject(takes)))), /new folder of its own/);
  });
});

describe("the web, for the person's agent", () => {
  const tools = (web: WebConfig, now: WebConfig = web) => new Map(partnerWebTools({ config: { web }, redact: (text) => text.replaceAll("sam-secret", "[redacted]") }, async () => ({ web: now })).map((tool) => [tool.name, tool]));
  const use = (tool: { do: (...call: never[]) => Promise<{ status: string; message?: string }> } | undefined, input: object) => tool!.do(...([input, undefined, undefined, undefined] as never[]));
  const parallel = { apiKey: "made-up", baseURL: "http://127.0.0.1:9" };

  test("it has what a session has for the services that are set up", () => {
    assert.deepEqual([...tools(undefined).keys()], ["web_fetch"]);
    assert.deepEqual([...tools({ services: { parallel, x: { apiKey: "k" } } }).keys()], ["web_fetch", "web_search", "research_start", "research_result", "x_search", "x_read"]);
  });

  test("what would ask the person isn't done, and it is told where it can be", async () => {
    for (const tool of tools({ services: { parallel } }).values()) assert.equal(tool.requiresPermission, undefined, "nothing here waits for a yes that can't come");
    const page = await use(tools(undefined).get("web_fetch"), { url: "https://a.example/" });
    assert.deepEqual([page.status, page.message?.startsWith("This site isn't on the list")], ["error", true]);
    assert.match(page.message!, /mitt_start/);
    const research = await use(tools({ services: { parallel } }).get("research_start"), { question: "x" });
    assert.match(research.message!, /asked before each longer research.*mitt_start/);
  });

  test("what needn't ask goes to the service, by the settings as they are now", async () => {
    // Nothing listens at that address: that it was asked is all that shows.
    const free = { services: { parallel: { ...parallel, ask: false } } };
    assert.match((await use(tools(free).get("research_start"), { question: "x" })).message!, /^Parallel didn't answer/);
    assert.match((await use(tools(free, { services: { parallel } }).get("research_start"), { question: "x" })).message!, /mitt_start/, "taken back since");
    assert.match((await use(tools(free).get("web_search"), { query: "x" })).message!, /^Parallel didn't answer/);
  });

  test("keys are taken out of what it reads", async () => {
    const { message } = await use(tools({ services: { x: { apiKey: "k" } } }).get("x_read"), { person: "sam-secret!" });
    assert.match(message!, /"\[redacted\]!" doesn't name a person/);
  });

  test("its instructions speak only of what is there", () => {
    const told = (web?: WebConfig) => partnerPrompt(preferencesOf({ name: "Mitt", settings: {} }), web);
    for (const web of [undefined, { allow: ["a.example"] }]) assert.doesNotMatch(told(web), /Finding things out|web_search|x_search|undefined/);
    assert.match(told({ services: { x: { apiKey: "k" } } }), /x_search[^]*reading a site that isn't on their list\. You can't/);
    assert.match(told({ services: { parallel } }), /research_start[^]*, and each longer research\./);
    const free = told({ services: { parallel: { ...parallel, ask: false } } });
    assert.match(free, /put it on the clock with remind/);
    assert.doesNotMatch(free, /and each longer research|made-up/);
  });
});
