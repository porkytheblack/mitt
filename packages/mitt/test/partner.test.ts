import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Message } from "glove-core";
import { z } from "zod";
import { DaemonError, type ThreadNews, type ThreadState } from "mitt-daemon/client";
import { BRIEF, isBriefHere } from "../agents/partner/brief.js";
import { sessionNews } from "../agents/partner/news.js";
import { partnerPrompt } from "../agents/partner/prompt.js";
import type { PartnerContext } from "../agents/partner/run-context.js";
import { preferencesTool } from "../agents/partner/tools/preferences.js";
import { partnerWebTools } from "../agents/partner/tools/web.js";
import { instantAt, shownIn } from "../src/partner/clock.js";
import { begunBy, openingOf } from "../src/partner/conversations.js";
import { heardAs } from "../src/partner/others.js";
import { memoryOf } from "../src/partner/memory.js";
import { preferencesOf } from "../src/partner/preferences.js";
import { knownServices } from "../src/partner/services.js";
import { knownSkills } from "../src/partner/skills.js";
import type { Listener } from "../src/mcp/say.js";
import { toolsFor, type Setting } from "../src/mcp/tools.js";
import { BRIEF_SOURCE, PARTNER, PREFERENCES_SOURCE, mittNote } from "../src/protocol.js";
import type { WebConfig } from "../src/project/web-config.js";
import { FileStore } from "../src/state/file-store.js";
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
    assert.deepEqual(rest, { name: "Mitt", brief: "08:00", briefOn: true, initiative: "act", answers: true, others: true });
    assert.equal(timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  test("changes key by key, and it is told each time", async (t) => {
    const { api } = await scene(t);
    await api.call("partner.set", { name: "Ada", person: "Sam", timeZone: "Europe/Rome" });
    await api.call("partner.set", { brief: "07:15", briefOn: false });
    const { threads, ...now } = await api.call<{ threads: object[] }>("partner.get");
    assert.equal(threads.length, 1);
    assert.deepEqual(now, { threadId: "partner-thread", running: false, name: "Ada", person: "Sam", timeZone: "Europe/Rome", brief: "07:15", briefOn: false, initiative: "act", answers: true, others: true });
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
    await assert.rejects(api.call("partner.set", { model: "opus" }), refusal(/provider\/model/));
    await assert.rejects(api.call("partner.set", { initiative: "everything" }), refusal(/initiative/));
    assert.deepEqual(api.told, []);
  });

  test("a model of its own is one that can be called", async (t) => {
    const { api } = await scene(t, { config: { model: "openrouter/plain", providers: { openrouter: { apiKey: "made-up-key" } } }, secrets: ["made-up-key"] });
    await assert.rejects(api.call("partner.set", { model: "anthropic/some-model" }), refusal(/No apiKey/));
    const { model, thinking } = await api.call<{ model?: string; thinking?: string }>("partner.set", { model: "openrouter/quick", thinking: "low" });
    assert.deepEqual([model, thinking], ["openrouter/quick", "low"]);
    const now = await api.call<object>("partner.set", { model: null, thinking: null });
    assert.deepEqual([Object.hasOwn(now, "model"), Object.hasOwn(now, "thinking")], [false, false]);
  });

  test("what it may do and what it costs, it can't change itself", () => {
    const { set_preferences: own } = Object.fromEntries([preferencesTool({} as PartnerContext)].map((tool) => [tool.name, tool]));
    const taken = own!.inputSchema as z.ZodObject;
    assert.deepEqual(Object.keys(taken.shape).sort(), ["brief", "briefOn", "name", "person", "timeZone"]);
  });
});

describe("the person's conversations with it", () => {
  const theirs = (text: string): Message => ({ sender: "user", text });

  test("go by what they said first in them", async (t) => {
    const { api } = await scene(t);
    interface View { threadId: string; threads: { id: string; title?: string }[] }
    const { threadId, threads } = await api.call<View>("partner.open", {});
    assert.notEqual(threadId, "partner-thread");
    assert.deepEqual(threads.map(({ id, title }) => [id, title]), [["partner-thread", undefined], [threadId, undefined]]);
    await (await FileStore.open("partner-thread")).appendMessages([theirs("Find me\na lamp"), theirs("And a shade")]);
    const back = await api.call<View>("partner.open", { threadId: "partner-thread" });
    assert.deepEqual([back.threadId, back.threads.find(({ id }) => id === "partner-thread")!.title], ["partner-thread", "Find me a lamp"]);
    await assert.rejects(api.call("partner.open", { thread: "partner-thread" }), refusal(/thread/));
  });

  test("don't go by what it was told, nor by what is in a file", () => {
    const news = theirs('<events count="1"><event source="daemon:thread">done</event></events>');
    const file = '<attachment name="lamps.txt">\nAll of them\n</attachment>';
    assert.equal(openingOf([]), undefined);
    assert.equal(openingOf([news, theirs(mittNote("brief", "It is time.")), { sender: "agent", text: "Hello" }]), undefined);
    assert.equal(openingOf([news, theirs(`Which is best?\n\n${file}`)]), "Which is best?");
    assert.equal(openingOf([theirs(`${file}\n<attachment name="shade.glb" path="/tmp/shade.glb" bytes="3" />`)]), "lamps.txt, shade.glb");
  });

  test("go by whom they are from where only another profile's agent wrote", () => {
    const heard = heardAs({ profile: "work", in: 'Work & "play"', name: "Ada", answerTo: "c", count: 1 }, "Is it done?");
    const asNews = (text: string) => theirs(`<events note="Delivered by external systems.">\n<event id="e" source="mitt:agent">\n${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")}\n</event>\n</events>`);
    assert.equal(openingOf([asNews(heard)]), undefined);
    assert.equal(begunBy([asNews(heard)]), 'From Ada in Work & "play"');
    assert.equal(begunBy([theirs(asNews(heard).text.slice(1))]), undefined, "what a person writes isn't from an agent");
    assert.equal(begunBy([]), undefined);
  });

  test("the brief comes in the one they are in", async () => {
    const asked: unknown[] = [];
    const daemon = { foundry: { emitEvent: async (...all: unknown[]) => void asked.push(all) } } as unknown as PartnerContext["daemon"];
    const rings = (conversationId: string) => isBriefHere({ conversation: async () => "new", daemon }, { conversationId, runId: "r1" });
    assert.equal(await rings("new"), true);
    assert.deepEqual(asked, []);
    assert.equal(await rings("old"), false);
    assert.deepEqual(asked, [[{ agentId: PARTNER, conversationId: "new" }, { id: `${BRIEF_SOURCE}:r1`, source: BRIEF_SOURCE, content: BRIEF }, { whenIdle: "wake" }]]);
  });
});

describe("what it remembers", () => {
  test("is there for the person to read, and to take out", async (t) => {
    const { api } = await scene(t);
    assert.deepEqual(await api.call("partner.memory"), []);
    const memory = await memoryOf({ workspaceId: "standing-partner", agentId: "partner" });
    const from = { source: "test", actor: "test", timestamp: new Date().toISOString() };
    const { id } = await memory.set({ section: "people", title: "Sister", content: "Her name is Ada.", pinned: true }, from);
    await memory.set({ section: "habits", content: "Reads in the morning.", pinned: true }, from);
    const other = await memoryOf({ workspaceId: "standing-other", agentId: "other" });
    await other.set({ section: "people", content: "Somebody else's.", pinned: true }, from);

    const entries = await api.call<{ id: string; section: string; title?: string; content: string }[]>("partner.memory");
    assert.deepEqual(entries.map(({ section, title, content }) => [section, title, content]).sort(), [["habits", undefined, "Reads in the morning."], ["people", "Sister", "Her name is Ada."]]);
    assert.deepEqual((await api.call<{ section: string }[]>("partner.forget", { id })).map(({ section }) => section), ["habits"]);
    await assert.rejects(api.call("partner.forget", { id }), /doesn't remember that/);
    assert.equal((await other.list()).length, 1);
  });
});

describe("what it hears of a session", () => {
  const session: ThreadState = { instanceId: "p", threadId: "s1", title: "Fix the sum", root: "/work/shop", state: "done", approvals: [], reply: "Fixed." };
  const approval = { id: "a1", runId: "r", tool: "bash", input: { command: "git push" }, since: new Date().toISOString() };
  const news = (state: ThreadNews["state"], approvals: string[] = []): ThreadNews => ({ instanceId: "p", threadId: "s1", state, approvals });
  const hear = (what: ThreadNews, now: ThreadState | Error, listener: Listener = { approve: true }) =>
    sessionNews(what, { state: async () => { if (now instanceof Error) throw now; return now; } }, listener);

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

  test("says what the session could use: a program of the person's it may allow, what the project brings only they may", async () => {
    const server = { key: "lsp:1", kind: "lsp", title: "typescript-language-server", detail: "typescript-language-server --stdio", source: "installed on this computer", wanted: true } as const;
    const hooks = { key: "hooks:1", kind: "hooks", title: "Hooks", detail: "node tidy.js", source: "mitt.json", reserved: true } as const;
    const working: ThreadState = { ...session, state: "working", reply: undefined };
    const both = await hear(news("working", ["lsp:1"]), { ...working, untrusted: [server, hooks] });
    assert.match(both!, /You may, with mitt_answer\..*\n- approval "lsp:1": "typescript-language-server", from "installed on this computer".*It has a use for it now\n/);
    assert.match(both!, /hasn't allowed, so the session works without it:\n- approval "hooks:1".*\nOnly your user can allow it\. A message about this session has buttons for it/);
    assert.doesNotMatch(both!, /another one, begun since|mitt_wait|undefined/);
    const asks = await hear(news("working", ["lsp:1"]), { ...working, untrusted: [server] }, { approve: false });
    assert.match(asks!, /- approval "lsp:1".*\nOnly your user can allow it\./);
    assert.equal(await hear(news("working", ["lsp:1"]), { ...working, untrusted: [hooks] }), undefined, "it is allowed by now");
  });

  test("goes by what the person lets it do by itself", async () => {
    const asks = await hear(news("waiting", ["a1"]), { ...session, state: "waiting", approvals: [approval], reply: undefined }, { approve: false });
    assert.match(asks!, /Only your user can allow this:\n- approval "a1"/);
    assert.doesNotMatch(asks!, /You may answer|you may deny/);
    assert.match((await hear(news("done"), session, { approve: true, initiative: "offer" }))!, /what came of it, and offer the next step they would want\. mitt_send/);
    assert.match((await hear(news("done"), session, { approve: true, initiative: "none" }))!, /what came of it\. mitt_send/);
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

  test("leave the answers to the person, if they want that, and auto mode as it is", () => {
    const passesOn = { ...setting, answers: false };
    assert.equal(named(passesOn).includes("mitt_answer"), false);
    const told = JSON.stringify(toolsFor(passesOn).map(({ takes }) => z.toJSONSchema(z.strictObject(takes))));
    assert.match(told, /auto has a reviewer answer what build would ask, and leaves the rest to your user/);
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

describe("the skills its sessions have", () => {
  const skills = [{ name: "review", about: "Reads a change for mistakes." }, { name: "design:critique", about: "" }];
  const setting = { approve: true, mode: "auto", where: "this computer", folders: { told: "" }, makesFolders: true, isTold: true, skills: new Set(skills.map(({ name }) => name)) } as unknown as Setting;
  /** Calls a tool, and answers with the words the session got. */
  const said = async (tool: string, given: object, of: Setting = setting) => {
    const got: string[] = [];
    const mitt = {
      start: async ({ message, title }: { message: string; title: string }) => (got.push(message, title), { id: "s1" }),
      session: () => ({ send: async (message: string) => (got.push(message), {}) }),
    };
    const { takes, run } = toolsFor(of).find(({ name }) => name === tool)!;
    await run(z.strictObject(takes).parse(given), { mitt, roots: {}, approve: true, signal: new AbortController().signal } as unknown as Parameters<typeof run>[1]);
    return got;
  };

  test("go with the work it hands over, as the person would write them", async () => {
    assert.deepEqual(await said("mitt_start", { message: "Look at the login.", skill: "review" }), ["/review Look at the login.", "Look at the login."]);
    assert.deepEqual(await said("mitt_send", { session: "s1", message: "Now the page.", skill: "/design:critique" }), ["/design:critique Now the page."]);
    assert.deepEqual(await said("mitt_send", { session: "s1", message: "Go on." }), ["Go on."]);
    await assert.rejects(said("mitt_start", { message: "Look.", skill: "reviews" }), /no skill called "reviews"/);
    await assert.rejects(said("mitt_start", { message: "Look.", skill: "review" }, { ...setting, skills: undefined }), /skill/, "one that was told of none can't name one");
  });

  test("are before it by name, with what each is for", () => {
    const told = (of?: typeof skills) => partnerPrompt(preferencesOf({ name: "Mitt", settings: {} }), { skills: of });
    assert.match(told(skills), /name it in skill of mitt_start or mitt_send[^]*\n {2}review: Reads a change for mistakes\.\n {2}design:critique\n/);
    assert.doesNotMatch(told(), /Skills:|undefined/);
  });

  test("are the person's own, in a few words each, without those they switched off", async (t) => {
    await scene(t);
    const put = async (name: string, description: string) => {
      const folder = join(process.env.XDG_CONFIG_HOME!, "mitt", "skills", name);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\nDo it well.\n`);
    };
    await put("letters", "Writes letters. Use it for anything with a stamp.");
    await put("maps", `Draws ${"very ".repeat(40)}large maps`);
    await put("old", "Not wanted any more.");
    const known = await knownSkills({ off: { skills: ["old"] } });
    assert.deepEqual(known.map(({ name }) => name).sort(), ["letters", "maps"]);
    assert.equal(known.find(({ name }) => name === "letters")!.about, "Writes letters.");
    assert.match(known.find(({ name }) => name === "maps")!.about, /^Draws very [^]{80,110} very…$/);
  });
});

describe("the services its sessions have", () => {
  const known = (servers: ReadonlyArray<object>) =>
    knownServices({ callApp: async <T,>() => ({ servers: servers.map((server) => ({ on: true, shadowed: false, allowed: true, state: "idle", ...server })) }) as T });
  const told = async (servers: ReadonlyArray<object>) => partnerPrompt(preferencesOf({ name: "Mitt", settings: {} }), { services: await known(servers) });
  const account = (name: string, state = "connected") => ({ name, state });

  test("are before it with whose accounts they work as, and which want a sign-in", async () => {
    const all = await told([
      { name: "lamp", state: "connected", accounts: [account("Work"), account("Home"), account("Club", "sign-in")] },
      { name: "desk", state: "sign-in", accounts: [] },
      { name: "shelf" },
      { name: "off", on: false },
      { name: "strange", allowed: false },
      { name: "broken", state: "failed" },
    ]);
    assert.match(all, /\n {2}lamp: Work, Home; wants a sign-in as Club\n {2}desk: wants a sign-in\n {2}shelf\n\n/);
    assert.match(all, /Say in the message which one is meant/);
    assert.match(all, /only your user can do that\. When what they ask needs it, put it before them with suggest_server/);
  });

  test("it hears of accounts and sign-ins only where there are any", async () => {
    const plain = await told([{ name: "lamp", state: "connected", accounts: [account("Work")] }]);
    assert.match(plain, /\n {2}lamp: Work\n/);
    assert.doesNotMatch(plain, /several accounts|wants a sign-in/);
    const none = await told([]);
    assert.match(none, /look for it with find_servers and put it before them with suggest_server/);
    assert.match(none, /None is added yet/);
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
    const told = (web?: WebConfig) => partnerPrompt(preferencesOf({ name: "Mitt", settings: {} }), { web });
    for (const web of [undefined, { allow: ["a.example"] }]) assert.doesNotMatch(told(web), /Finding things out|web_search|x_search|undefined/);
    assert.match(told({ services: { x: { apiKey: "k" } } }), /x_search[^]*reading a site that isn't on their list\. You can't/);
    assert.match(told({ services: { parallel } }), /research_start[^]*, and each longer research\./);
    const free = told({ services: { parallel: { ...parallel, ask: false } } });
    assert.match(free, /put it on the clock with remind/);
    assert.doesNotMatch(free, /and each longer research|made-up/);
  });
});

describe("what its instructions say", () => {
  const told = (settings: Record<string, unknown>) => partnerPrompt(preferencesOf({ name: "Mitt", settings }));

  test("goes as far by itself as the person lets it", () => {
    assert.match(told({}), /settle it yourself with mitt_answer[^]*do it before they ask/);
    const offers = told({ initiative: "offer" });
    assert.match(offers, /offer it with the result[^]*Begin none of it before they say so/);
    assert.doesNotMatch(offers, /do it before they ask/);
    const waits = told({ initiative: "none", answers: false });
    assert.match(waits, /your user wants to give it themselves, every time[^]*offer nothing/);
    assert.doesNotMatch(waits, /mitt_answer|do it before they ask|undefined/);
  });

  test("the person's own words come after Mitt's, and before what is always asked first", () => {
    assert.match(told({ instructions: "Keep it to one line." }), /What you keep:[^]*in their own words[^]*\nKeep it to one line\.\n\nAsk first:/);
    assert.doesNotMatch(told({}), /in their own words\. Where|undefined/);
  });
});
