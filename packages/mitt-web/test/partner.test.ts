import assert from "node:assert/strict";
import { test } from "node:test";
import { messageParts, splitAttachments } from "../lib/attachments";
import { conversationsIn, doingOf, isFromIt, isItsSession, lastAbout, lastLetterOf, lettersOf, titleIn, wordsOf, workingFor, type Letter, type PartnerThread } from "../lib/partner";
import { countsFrom, dueIn, unreadIn, withRead, withShown } from "../lib/partner-unread";
import { wantedIn } from "../lib/trust";
import { isCover, placeOf, urlOf } from "../lib/routes";
import { fromTranscript } from "../lib/timeline";
import type { ListedSession, Run, StoredMessage } from "../lib/types";
import { withMessageOf } from "../lib/waiting";

const words = (letters: ReadonlyArray<Letter>) => letters.map((letter) => `${letter.kind}: ${isFromIt(letter) ? wordsOf(letter) : letter.kind === "between" ? `${letter.way} ${letter.other.name} in ${letter.other.in}: ${letter.text}` : letter.item.text}`);
const user = (text: string, more: object = {}) => ({ sender: "user", text, ...more }) as StoredMessage;
const calls = (id: string, tool: string, input: object) => ({ sender: "agent", text: "", tool_calls: [{ id, tool_name: tool, input_args: input }] }) as unknown as StoredMessage;
const answers = (id: string, result: object) => user("tool results", { tool_results: [{ call_id: id, result }] });

test("its conversation has a route of its own, over what is on the page", () => {
  assert.deepEqual(placeOf("/mitt", ""), { kind: "partner" });
  assert.deepEqual(placeOf("/mitt/", ""), { kind: "partner" });
  assert.equal(urlOf({ kind: "partner" }), "/mitt");
  assert.equal(isCover({ kind: "partner" }), true);
  assert.equal(isCover({ kind: "home" }), false);
});

test("the person sees what they wrote and what it sent, and nothing else of its work", () => {
  const session = { projectId: "p", id: "s", title: "Fix the sum" };
  const letters = lettersOf(
    fromTranscript([
      user("Fix the shop's sum"),
      calls("1", "send_message", { text: "On it." }),
      answers("1", { status: "success", data: {} }),
      calls("2", "mitt_start", { message: "Fix the sum" }),
      answers("2", { status: "success", data: "Session \"s\"" }),
      { sender: "agent", text: "I have started it." } as StoredMessage,
      user('<events count="1">\n<event id="e" source="daemon:thread">\nSession "s": its turn is done.\n</event>\n</events>'),
      user('<mitt-note kind="unanswered">\nThey have seen no answer.\n</mitt-note>'),
      calls("3", "send_message", { text: "It adds up again.", session: "s" }),
      answers("3", { status: "success", data: { session } }),
    ]),
  );
  assert.deepEqual(words(letters), ["said: Fix the shop's sum", "sent: On it.", "sent: It adds up again."]);
  assert.deepEqual(letters.map((letter) => (letter.kind === "sent" ? letter.session : undefined)), [undefined, undefined, session]);
});

test("an answer it only wrote is its message, once the turn that sent nothing is over", () => {
  const agent = (text: string) => ({ sender: "agent", text }) as StoredMessage;
  const event = (text: string) => user(`<events count="1">\n<event id="e" source="daemon:thread">\n${text}\n</event>\n</events>`);
  const note = (kind: string) => user(`<mitt-note kind="${kind}">\nA word from Mitt.\n</mitt-note>`);
  const seen = (messages: ReadonlyArray<StoredMessage>, running = false) => words(lettersOf(fromTranscript(messages), running));

  assert.deepEqual(seen([user("Which one?"), agent("The red one."), user("Thanks"), agent("Any time.")]), ["said: Which one?", "sent: The red one.", "said: Thanks", "sent: Any time."]);
  assert.deepEqual(seen([user("Which one?"), agent("The red one.")], true), ["said: Which one?"], "there may be more to come");
  assert.deepEqual(seen([user("Look"), agent("I'll look."), calls("1", "mitt_look", {}), answers("1", { status: "success", data: "" }), agent("All is well.")]), ["said: Look", "sent: All is well."]);
  assert.deepEqual(seen([user("Look"), agent("I'll look."), calls("1", "mitt_look", {}), answers("1", { status: "success", data: "" })]), ["said: Look", "sent: I'll look."], "it is never left at nothing when it wrote something");

  const news = [user("Do it"), calls("1", "send_message", { text: "On it." }), answers("1", { status: "success", data: {} }), agent("It has begun.")];
  assert.deepEqual(seen([...news, event("It is done."), agent("It's done.")]), ["said: Do it", "sent: On it.", "sent: It's done."], "an afterword is nobody's, news is");
  assert.deepEqual(seen([...news, event("It goes on."), agent("(nothing)")]), ["said: Do it", "sent: On it."]);
  assert.deepEqual(seen([note("brief"), agent("Two things today."), note("brief"), agent("(nothing)")]), ["sent: Two things today."]);

  assert.deepEqual(seen([user("Hey"), agent("Hey."), note("unanswered"), agent("Nothing new.")]), ["said: Hey", "sent: Hey."], "it had answered");
  assert.deepEqual(seen([user("Hey"), agent("Hey."), note("unanswered"), calls("1", "send_message", { text: "Hello!" }), answers("1", { status: "success", data: {} })]), ["said: Hey", "sent: Hello!"]);
  assert.deepEqual(seen([user("Hey"), note("unanswered"), agent("Hey.")]), ["said: Hey", "sent: Hey."]);
  assert.deepEqual(seen([user("Where?"), agent("At http://localhost:1."), note("dead-link"), agent("It's being started.")]), ["said: Where?", "sent: It's being started."]);
});

test("what it and the agents of other profiles write each other is there to read, and isn't taken for a message to the person", () => {
  const heard = (words: string) =>
    user(
      `<events count="1">\n<event id="e" source="mitt:agent">\n${`<from-agent profile="work" in="Work &amp; play" name="Ada" conversation="c2">\n${words}\n</from-agent>\nWhen it asks something of you, answer with message_agent.`
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")}\n</event>\n</events>`,
    );
  const letters = lettersOf(
    fromTranscript([
      user("Ask Ada when the shop opens"),
      calls("1", "message_agent", { agent: "Work", message: "When does the shop open?", files: ["plan.md"] }),
      answers("1", { status: "success", data: { profile: "work", in: "Work & play", name: "Ada", files: ["plan.md"] } }),
      calls("2", "message_agent", { agent: "Nobody", message: "Hello?" }),
      answers("2", { status: "error", message: "It wasn't sent: there is no such agent." }),
      calls("3", "send_message", { text: "I asked." }),
      answers("3", { status: "success", data: {} }),
      heard('At "nine" <sharp>.'),
      calls("4", "send_message", { text: "At nine." }),
      answers("4", { status: "success", data: {} }),
    ]),
  );
  assert.deepEqual(words(letters), ["said: Ask Ada when the shop opens", "between: to Ada in Work & play: When does the shop open?", "sent: I asked.", 'between: from Ada in Work & play: At "nine" <sharp>.', "sent: At nine."]);
  assert.deepEqual(letters.map((letter) => letter.kind === "between" && [letter.other.profile, letter.files]).filter(Boolean), [["work", ["plan.md"]], ["work", []]]);
  assert.equal(letters.filter(isFromIt).length, 2);
});

test("files of its own come with a message that is about no session", () => {
  const file = { id: "o1", name: "logo.png", version: 1, bytes: 12, mediaType: "image/png" };
  const [letter] = lettersOf(fromTranscript([calls("1", "send_message", { text: "Here.", files: ["logo.png"] }), answers("1", { status: "success", data: { files: [file], keptIn: "c1" } })]));
  assert.deepEqual(letter?.kind === "sent" && [letter.keptIn, letter.files, letter.session], ["c1", [file], undefined]);
});

test("what the person says has an answer whenever it wrote one, though it ended with nothing to say", () => {
  const agent = (text: string) => ({ sender: "agent", text }) as StoredMessage;
  const event = (source: string, text: string) => user(`<events count="1">\n<event id="e" source="${source}">\n${text}\n</event>\n</events>`);
  const work = (text: string) => [agent(text), calls("1", "mitt_send", {}), answers("1", { status: "success", data: "" })];
  const seen = (messages: ReadonlyArray<StoredMessage>) => words(lettersOf(fromTranscript(messages)));

  assert.deepEqual(seen([user("Make it blue"), ...work("On it."), agent("(nothing)")]), ["said: Make it blue", "sent: On it."]);
  assert.deepEqual(seen([user("Make it blue"), ...work("On it."), agent("It has begun.")]), ["said: Make it blue", "sent: It has begun."], "its last words say it best");
  assert.deepEqual(seen([user("Blue"), event("daemon:thread", "It is done."), ...work("On it."), agent("(nothing)")]), ["said: Blue", "sent: On it."], "news that came first is no answer");
  assert.deepEqual(seen([event("foundry:terminal", "They chose blue."), ...work("Blue it is."), agent("(nothing)")]), ["sent: Blue it is."], "a choice is their word too");
  assert.deepEqual(seen([event("daemon:thread", "It is done."), ...work("Let me look."), agent("(nothing)")]), [], "news they needn't know of stays quiet");
  assert.deepEqual(seen([user("Thanks"), agent("(nothing)"), user('<mitt-note kind="unanswered">\nThey see no answer.\n</mitt-note>'), agent("Any time.")]), ["said: Thanks", "sent: Any time."]);
  assert.deepEqual(seen([user("Fix it"), user('<mitt-note kind="again">\nGo on.\n</mitt-note>'), agent("I fixed it."), calls("1", "remind", {}), answers("1", { status: "success", data: {} }), agent("(nothing)")]), ["said: Fix it", "sent: I fixed it."], "to try again is to ask");
});

test("a message that couldn't be sent, or is still on its way, isn't shown as sent", () => {
  const items = fromTranscript([calls("1", "send_message", { text: "Look here", session: "gone" }), answers("1", { status: "error", message: "There is no session." }), calls("2", "send_message", { text: "Half" })]);
  assert.deepEqual(lettersOf(items), []);
});

test("what it opened for them stands where it opened it, once it is open", () => {
  const opened = { status: "success", data: "The terminal is open.", renderData: { terminal: { id: "t1", url: "/daemon/terminals/one" } } };
  const letters = lettersOf(
    fromTranscript([
      user("Find me a bus"),
      calls("1", "send_message", { text: "Two would do." }),
      answers("1", { status: "success", data: {} }),
      calls("2", "glove_terminal_open", { title: "Which bus?" }),
      answers("2", { status: "error", message: "The terminal was not opened." }),
      calls("3", "glove_terminal_open", { title: "Which bus?" }),
      answers("3", opened),
      calls("4", "glove_terminal_open", { title: "Which seat?" }),
    ]),
  );
  assert.deepEqual(words(letters), ["said: Find me a bus", "sent: Two would do.", "terminal: Which bus?"]);
  assert.deepEqual(letters.map((letter) => letter.kind === "terminal" && letter.url), [false, false, "/daemon/terminals/one"]);
  assert.equal(letters.filter(isFromIt).length, 2);
});

test("what the clock or an event begins isn't taken for the person's own words", () => {
  const letters = (source: string) => {
    const run = { id: "r", status: "running", input: { message: "The morning brief.", source: { kind: source } } } as unknown as Run;
    return words(lettersOf(withMessageOf(run, [], { hasRead: false, queued: false }).items));
  };
  assert.deepEqual(letters("activation"), []);
  assert.deepEqual(letters("agent-message"), []);
  assert.deepEqual(letters("terminal"), []);
  assert.deepEqual(letters("direct"), ["said: The morning brief."]);
});

test("what came with a message, and what it asks for, are the message's own", () => {
  const session = { projectId: "p", id: "s", title: "Watch list" };
  const file = { id: "o1", name: "watch-list.md", version: 1, bytes: 12, mediaType: "text/markdown" };
  const letters = lettersOf(
    fromTranscript([
      calls("1", "send_message", { text: "Here it is.", session: "s", files: ["watch-list.md"] }),
      answers("1", { status: "success", data: { session, files: [file] } }),
      calls("2", "send_message", { text: "It wants to push.", session: "s" }),
      answers("2", { status: "success", data: { session, asks: [{ id: "a1", reason: "nobody asked for it" }] } }),
    ]),
  );
  assert.deepEqual(letters.map((letter) => letter.kind === "sent" && [letter.files, letter.asks]), [[[file], []], [[], [{ id: "a1", reason: "nobody asked for it" }]]]);
});

test("what a project may not run yet is asked once, under the last message that tells of it", () => {
  const sent = (key: string, projectId: string, untrusted: string[]): Letter => ({ kind: "sent", key, text: "", session: { projectId, id: "s" }, files: [], asks: [], untrusted, live: false });
  const wanted = wantedIn([sent("1", "shop", ["lsp:1", "hooks:1"]), sent("2", "lamp", ["lsp:1"]), sent("3", "shop", ["hooks:1"]), sent("4", "shop", [])]);
  assert.deepEqual([...wanted].sort(), [
    ["1", { projectId: "shop", keys: ["lsp:1"] }],
    ["2", { projectId: "lamp", keys: ["lsp:1"] }],
    ["3", { projectId: "shop", keys: ["hooks:1"] }],
  ]);
});

test("while it is busy the page says with what", () => {
  const during = (tool: string, more: ReadonlyArray<StoredMessage> = []) => doingOf(fromTranscript([user("Do it"), calls("1", tool, {}), ...more]));
  assert.equal(during("mitt_start"), "Giving a session its work");
  assert.equal(during("mitt_start", [answers("1", { status: "success", data: "" })]), "Thinking");
  assert.equal(during("some_tool_of_a_plugin"), "Thinking");
  assert.equal(doingOf([{ kind: "notice", key: "n", at: "", notice: { kind: "retry", attempt: 1 } }]), "Trying to reach its model again");
  assert.equal(doingOf([]), "Thinking");
});

test("a file that is read into a message can be kept as well, so it can go on from there", async () => {
  const text = { id: "a", original: new File(["hi\n"], "notes.md"), name: "notes.md", kind: "text", bytes: 3, parts: [{ type: "text", text: '<attachment name="notes.md">\nhi\n</attachment>' }] } as const;
  const upload = async (file: File) => ({ name: file.name, path: `/uploads/${file.name}`, bytes: file.size, mediaType: "text/markdown" }) as never;
  const written = async (keep: boolean) => {
    const parts = await messageParts("Pass it on", [text], upload, keep);
    return typeof parts === "string" ? parts : parts.map((part) => (part.type === "text" ? part.text : part.type)).join("\n");
  };
  assert.match(await written(true), /<attachment path="\/uploads\/notes.md" name="notes.md">\nhi\n<\/attachment>/);
  assert.doesNotMatch(await written(false), /path=/);
  const { text: said, attachments } = splitAttachments(await written(true));
  assert.deepEqual([said.trim(), attachments.map(({ name }) => name)], ["Pass it on", ["notes.md"]]);
});

test("only the last message about a session shows how it stands", () => {
  const about = (call: string, id: string) => [calls(call, "send_message", { text: call, session: id }), answers(call, { status: "success", data: { session: { projectId: "p", id } } })];
  const letters = lettersOf(fromTranscript([user("Do it"), ...about("1", "lamp"), ...about("2", "shop"), user("And that"), ...about("3", "lamp")]));
  const last = lastAbout(letters);
  assert.deepEqual(letters.flatMap((letter) => (isFromIt(letter) && letter.kind === "sent" && last.get(letter.session!.id) === letter.key ? [letter.text] : [])), ["2", "3"]);
});

test("a session at work for it is shown until a message about it is", () => {
  const session = (id: string, from: string, running = true) => ({ id, running, settings: { from: { name: from } } }) as unknown as ListedSession;
  const sessions = [session("new", "Mitt"), session("told", "Mitt"), session("before", "Mitt"), session("done", "Mitt", false), session("other", "Codex")];
  const about = (call: string, id: string) => [calls(call, "send_message", { text: "Look", session: id }), answers(call, { status: "success", data: { session: { projectId: "p", id } } })];
  const letters = lettersOf(fromTranscript([user("Do it"), ...about("1", "before"), user("And that"), ...about("2", "told")]));
  assert.deepEqual(workingFor({ name: "Mitt" }, "one", sessions, letters).map(({ id }) => id), ["new", "before"]);
});

const thread = (id: string, more: Partial<PartnerThread> = {}): PartnerThread => ({ id, createdAt: "2026-12-29T08:00:00.000Z", updatedAt: "2026-12-29T09:00:00.000Z", running: false, ...more });
const EMPTY = { updatedAt: "2026-12-29T08:00:00.000Z" };

test("a session belongs to the conversation it was started in, whatever the agent is called by now", () => {
  const from = (from: object) => ({ settings: { from } }) as unknown as ListedSession;
  const its = { name: "Ada", threads: [thread("one"), thread("two")] };
  const inOne = from({ name: "Mitt", thread: "one" });
  assert.deepEqual([isItsSession(inOne, its), isItsSession(inOne, its, "one"), isItsSession(inOne, its, "two")], [true, true, false]);
  assert.equal(isItsSession(from({ name: "Ada", thread: "of another agent" }), its), false);
  // From before a session said so.
  assert.deepEqual([isItsSession(from({ name: "Ada" }), its, "two"), isItsSession(from({ name: "Codex" }), its)], [true, false]);
  assert.equal(isItsSession({ settings: {} } as ListedSession, its), false);
});

test("a conversation goes by its first words, and an empty one is only offered while the person is in it", () => {
  const threads = [thread("one", { title: "Fix the sum" }), thread("empty", EMPTY), thread("told")];
  assert.deepEqual(conversationsIn(threads, "one").map(({ id }) => id), ["one", "told"]);
  assert.deepEqual(conversationsIn(threads, "empty").map(({ id }) => id), ["one", "empty", "told"]);
  assert.deepEqual(threads.map((one) => titleIn(one)), ["Fix the sum", "New conversation", "Untitled conversation"]);
  const said = lettersOf(fromTranscript([user("Water the plants\nand the tree")]));
  assert.equal(titleIn(thread("empty", EMPTY), said), "Water the plants");
  assert.equal(titleIn(undefined, []), "New conversation");
});

test("what came in another conversation is unread until the person goes there", () => {
  const [here, there] = [thread("here"), thread("there")];
  // A browser that shows them for the first time takes what is there as seen.
  let counts = withShown(countsFrom(null), "here", 2, true);
  assert.equal(dueIn(counts, [here, there], "here"), there);
  counts = withRead(counts, "there", there.updatedAt, 3);
  assert.equal(unreadIn(counts, "there"), 0);
  assert.equal(dueIn(counts, [here, there], "here"), undefined, "nothing happened there since");

  const later = thread("there", { updatedAt: "2026-12-29T10:00:00.000Z" });
  assert.equal(dueIn(counts, [here, { ...later, running: true }], "here"), undefined, "its turn isn't over");
  assert.equal(dueIn(counts, [here, later], "here"), later);
  counts = withRead(counts, "there", later.updatedAt, 5);
  assert.equal(unreadIn(counts, "there"), 2);

  assert.equal(unreadIn(withShown(counts, "there", 5, false), "there"), 2, "it is on the page, and nobody looks");
  counts = withShown(counts, "there", 5, true);
  assert.equal(unreadIn(counts, "there"), 0);
  assert.equal(withShown(counts, "there", 5, true), counts, "nothing to keep");
});

test("what was seen when there was one conversation is still seen", () => {
  assert.equal(unreadIn(withShown(countsFrom("4"), "partner-thread", 6, false), "partner-thread"), 2);
  for (const odd of ["", "[1]", "null", "{"]) assert.deepEqual(countsFrom(odd), {});
});

test("what it wrote last is told in words, whatever it was", () => {
  const card: Letter = { kind: "server", key: "card", suggested: { threadId: "partner-thread", id: "one", name: "linear" }, live: false };
  assert.equal(lastLetterOf([]), undefined);
  assert.deepEqual(lastLetterOf([{ kind: "terminal", key: "bus", url: "/bus", title: "Which bus?", live: false }]), { key: "bus", text: "Which bus?" });
  assert.deepEqual(lastLetterOf([card]), { key: "card", text: "linear, for you to add" });
});
