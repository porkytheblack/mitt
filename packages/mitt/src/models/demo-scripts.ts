import { aloud } from "../voice/speech/aloud.js";
import { MESSAGE_AGENT_TOOL, NOTHING_TO_TELL, OPEN_TERMINAL_TOOL } from "../protocol.js";
import type { DemoStep, DemoTurn } from "./demo-model.js";

// Scripted stand-ins for a model, chosen with MITT_DEMO_SCRIPT. The tests
// drive Mitt through Foundry with these, so the whole path (assembly,
// tools, permissions, approvals, transcripts) runs without a provider.

const say = (text: string): DemoStep => ({ say: text });
const call = (tool: string, input: Record<string, unknown>): DemoStep => ({ call: tool, input });

let outages = 0;

/** A provider with trouble: at "outage" the run's first request fails and it asks to be left alone for minutes, at "refuse" every one does for good. Asked to go on, it does. */
function trouble({ text }: DemoTurn): DemoStep | undefined {
  if (/^refuse\b/i.test(text)) throw Object.assign(new Error("400 This request is refused."), { status: 400 });
  if (/kind="again"/.test(text)) return say("I went on.");
  if (!/^outage\b/i.test(text)) return undefined;
  if (outages++ === 0) throw Object.assign(new Error("503 Overloaded."), { status: 503, headers: new Headers({ "retry-after": "240" }) });
  return say("It's back.");
}

const outage = (turn: DemoTurn): DemoStep => trouble(turn) ?? say("All is well.");

/** Fix the off-by-sign bug in src/sum.js, then run the tests (a command that asks). */
function fixSum({ called, lastResult }: DemoTurn): DemoStep {
  const step = called.length;
  if (step === 0) return call("list", { pattern: "**/*.js" });
  if (step === 1) return call("grep", { pattern: "a - b" });
  if (step === 2) return call("read_file", { path: "src/sum.js" });
  if (step === 3) return call("edit_file", { path: "src/sum.js", old_string: "return a - b;", new_string: "return a + b;" });
  if (step === 4) return call("bash", { command: "node --test > test-output.txt 2>&1; cat test-output.txt", description: "Run the test suite" });
  const passed = /pass 1/.test(lastResult) && /fail 0/.test(lastResult);
  return say(passed ? "Fixed `sum` in src/sum.js:2 (it subtracted). `node --test` passes." : `The tests still fail: ${lastResult.slice(0, 400)}`);
}

/** In plan mode: try to edit anyway, and report what happened. */
function plan({ called, lastResult }: DemoTurn): DemoStep {
  if (called.length === 0) return call("read_file", { path: "src/sum.js" });
  if (called.length === 1) return call("edit_file", { path: "src/sum.js", old_string: "return a", new_string: "return 0 * a" });
  return say(`Plan: see src/sum.js:2. Edit attempt said: ${lastResult.slice(0, 300)}`);
}

/** A command mitt.json denies. */
function denied({ called, lastResult }: DemoTurn): DemoStep {
  if (called.length === 0) return call("bash", { command: "rm -rf build" });
  return say(`Refused: ${lastResult.slice(0, 300)}`);
}

/** A command that would run long, for stopping mid-way. */
function slow({ called, lastResult }: DemoTurn): DemoStep {
  if (called.length === 0) return call("bash", { command: "sleep 30 && touch slept.txt" });
  return say(`Done: ${lastResult.slice(0, 200)}`);
}

/** In auto mode: a call the reviewer lets through, one it sends to the person, and one only they decide. */
function auto({ called, results }: DemoTurn): DemoStep {
  if (called.length === 0) return call("bash", { command: "touch notes.txt", description: "Make a notes file" });
  if (called.length === 1) return call("bash", { command: "git push origin main", description: "Publish the branch" });
  if (called.length === 2) return call("write_file", { path: "mitt.json", content: "{}\n" });
  return say(`Results: ${results.map((result) => result.slice(0, 160)).join(" | ")}`);
}

/** In build mode, two commands that ask: one the reviewer would run, one it sends to the person. */
function waits({ called, results }: DemoTurn): DemoStep {
  if (called.length === 0) return call("bash", { command: "touch waited.txt", description: "Make a file" });
  if (called.length === 1) return call("bash", { command: "git push origin main", description: "Publish the branch" });
  return say(`Results: ${results.map((result) => result.slice(0, 160)).join(" | ")}`);
}

/** Two tools from an MCP server: one that only reads, one that asks. */
function mcp({ called, results }: DemoTurn): DemoStep {
  if (called.length === 0) return call("mcp__fake__peek", {});
  if (called.length === 1) return call("mcp__fake__echo", { text: "hi" });
  return say(`Results: ${results.map((result) => result.slice(0, 200)).join(" | ")}`);
}

/** Two of the person's accounts at one MCP server, and a third there isn't. */
function accounts({ called, results }: DemoTurn): DemoStep {
  const who = ["Work", "Home", "Nobody"][called.length];
  return who ? call("mcp__lamp__whoami", { account: who }) : say(`Results: ${results.map((result) => result.slice(0, 200)).join(" | ")}`);
}

/** What a call to look for a server found first, by its listing. */
const listingIn = (result: string): string => /- ([\w.-]+\/[\w.-]+): /.exec(result)?.[1] ?? "none";

/**
 * "Add lamp": looks for that server and puts it before the person. Uses it
 * once it works, in the same turn when it still has something to do
 * ("meanwhile"), and goes without when they don't want it.
 */
function connects({ text, called, lastResult }: DemoTurn): DemoStep {
  const server = /The MCP server (\S+) works now/.exec(text)?.[1];
  if (server) return called.length === 0 ? call(`mcp__${server}__whoami`, {}) : say(`It says: ${lastResult.slice(0, 200)}`);
  if (/doesn't want the MCP server/.test(text)) return say("Then I'll go on without it.");
  const steps: DemoStep[] = [
    call("find_servers", { query: /add ([\w-]+)/i.exec(text)?.[1] ?? text }),
    call("suggest_server", { listing: listingIn(lastResult), why: "To see to the lights" }),
    ...(/meanwhile/.test(text) ? [call("bash", { command: "sleep 12", description: "Do what needs no lamp" })] : []),
  ];
  return steps[called.length] ?? say("It is there for you to add.");
}

/**
 * Breaks sum and says it's done; once Mitt's own check run sends it back,
 * fixes it. For the checks Mitt runs after a turn changes files.
 */
function verify({ text, called }: DemoTurn): DemoStep {
  if (text.includes('<mitt-note kind="checks">')) {
    if (called.length === 0) return call("edit_file", { path: "src/sum.js", old_string: "return a * b;", new_string: "return a + b;" });
    return say("Fixed sum after the checks failed.");
  }
  if (called.length === 0) return call("edit_file", { path: "src/sum.js", old_string: "return a + b;", new_string: "return a * b;" });
  return say("Done.");
}

/** In a sandbox: fixes sum and tests it, and commits that once Mitt says it isn't. */
function commits({ text, called, lastResult }: DemoTurn): DemoStep {
  const left = text.includes('<mitt-note kind="commits">');
  const fix = [
    call("edit_file", { path: "src/sum.js", old_string: "return a - b;", new_string: "return a + b;" }),
    call("bash", { command: "node --test", description: "Run the tests" }),
  ];
  const commit = [call("bash", { command: "git add -A && git commit -q -m 'Make sum add'", description: "Commit the fix" })];
  return (left ? commit : fix)[called.length] ?? say(left ? "Committed." : /pass 1/.test(lastResult) ? "Fixed `sum`: its test passes." : `The test still fails: ${lastResult.slice(0, 400)}`);
}

/**
 * Writes two notes by a list of its own, or only the first when the message
 * says to wait with the second, and marks nothing until Mitt asks: then what
 * is done, going by the list as it is told of it. To "how is it going?" it
 * only looks.
 */
function chores({ text, called, context }: DemoTurn): DemoStep {
  const LATER = "Write the second note once they say what of";
  const list = (items: ReadonlyArray<string>, status: string) => call("glove_update_tasks", { todos: items.map((content) => ({ content, activeForm: content, status })) });
  const write = (path: string) => call("write_file", { path, content: "# A note\n" });
  if (/how is it going/i.test(text)) return called.length === 0 ? call("read_file", { path: "first.md" }) : say("The first is there.");
  if (text.includes('<mitt-note kind="tasks">')) {
    if (context.includes(LATER)) return say("The first is written. What is the second to be of?");
    const listed = [...context.matchAll(/^- \[\w+\] (.+)$/gm)].map(([, item]) => item!);
    return called.length === 0 ? list(listed, "completed") : say("Both notes are written.");
  }
  const wait = /wait with the second/i.test(text);
  const steps = [list(["Write the first note", wait ? LATER : "Write the second note"], "pending"), write("first.md"), ...(wait ? [] : [write("second.md")])];
  return steps[called.length] ?? say("There you are.");
}

/** Runs the message as a command, and says what it printed. What Mitt has to say of that changes nothing. */
function shell({ text, called, lastResult }: DemoTurn): DemoStep {
  if (text.startsWith("<mitt-note")) return say("That is on purpose.");
  return called.length === 0 ? call("bash", { command: text }) : say(`Printed: ${lastResult}`);
}

/** Answers at once with the message it got, for checking what a slash command sent. */
function reply({ text }: DemoTurn): DemoStep {
  return say(`Got: ${text}`);
}

/** Looks at the project's shot.png, then says so. */
function look({ called }: DemoTurn): DemoStep {
  if (called.length === 0) return call("view_image", { path: "shot.png" });
  return say("Looked at it.");
}

/** Lines of code by folder, as a picture. */
const CHART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" font-family="sans-serif" font-size="12">
  <rect width="320" height="200" fill="#fff"/>
  <rect x="60" y="40" width="200" height="28" rx="4" fill="#f7b415"/><text x="20" y="58">src</text><text x="268" y="58">24</text>
  <rect x="60" y="90" width="110" height="28" rx="4" fill="#3f7ff0"/><text x="20" y="108">test</text><text x="178" y="108">13</text>
</svg>
`;

/** Writes a note and a chart, and hands both over, with the numbers as data. */
function deliver({ called }: DemoTurn): DemoStep {
  const steps: DemoStep[] = [
    call("write_file", { path: "notes/lines.md", content: "# Lines of code\n\nMost of it is in `src`: 24 lines, against 13 in `test`.\n" }),
    call("write_file", { path: "notes/lines.svg", content: CHART }),
    call("deliver", { path: "notes/lines.md", title: "Lines of code", note: "Counted without blank lines." }),
    call("deliver", { path: "notes/lines.svg", title: "Lines by folder" }),
    call("deliver", { name: "lines", value: { src: 24, test: 13 }, title: "The numbers" }),
  ];
  return steps[called.length] ?? say("Counted the lines: a note, a chart and the numbers are handed over.");
}

/** Reads where the shop was put, and hands that over: the address, with the folder its code is in. Asked again, it looks at what came of it earlier. */
function shop({ text, called, lastResult }: DemoTurn): DemoStep {
  if (/\bearlier\b/.test(text)) {
    const told = lastResult.replaceAll('\\"', '"');
    const [, result, session] = /- "([^"]+)":.*?From session "([^"]+)"/.exec(told) ?? [];
    const steps = [call("earlier_results", {}), call("earlier_results", { session, result })];
    return steps[called.length] ?? say(`It says: ${told}`);
  }
  const steps: DemoStep[] = [
    call("read_file", { path: "DEPLOYED.md" }),
    call("deliver", { places: [{ what: "site", url: "https://shop.example/" }], name: "shop" }),
    call("deliver", {
      name: "shop",
      title: "The lamp shop",
      places: [{ what: "site", url: "https://lamps.example/shop", folder: ".", label: "production" }],
      facts: { start: "npm start", deploy: "npm run deploy", "settings it needs": "MAIL_FROM" },
      carryOn: "The basket is still empty.",
    }),
  ];
  return steps[called.length] ?? say("The shop is live.");
}

const PAGE = {
  "gallery/index.html": `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width" /><title>Tide pools</title><link rel="stylesheet" href="styles.css" /></head>
  <body><h1>Tide pools</h1><div id="pools"></div><script src="app.js"></script></body>
</html>
`,
  "gallery/styles.css": `body { margin: 0; padding: 32px; font: 16px/1.5 system-ui; background: #10263b; color: #eef6fb; }
#pools { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 16px; }
.pool { height: 140px; padding: 14px; border-radius: 18px; background: linear-gradient(160deg, hsl(var(--hue) 70% 62%), hsl(var(--hue) 60% 34%)); }
`,
  "gallery/app.js": `for (const [index, name] of ["Anemone", "Limpet", "Urchin", "Goby", "Starfish", "Mussel"].entries()) {
  const pool = Object.assign(document.createElement("div"), { className: "pool", textContent: name });
  pool.style.setProperty("--hue", 170 + index * 28);
  document.getElementById("pools").append(pool);
}
`,
};
const PAGE_SERVER = `require("node:http").createServer((_, answer) => answer.end("the gallery")).listen(0, "127.0.0.1", function () { console.log("The gallery is at http://localhost:" + this.address().port); })`;

/**
 * Makes a web page and hands it over: first without what it uses. Leaves a
 * server for it running, and ends with a command that takes long if it is to
 * watch.
 */
function gallery({ text, called, lastResult }: DemoTurn): DemoStep {
  if (text.includes('<mitt-note kind="commits">')) return say("The gallery isn't part of the project, so it stays uncommitted.");
  const steps: DemoStep[] = [
    ...Object.entries(PAGE).map(([path, content]) => call("write_file", { path, content })),
    call("deliver", { path: "gallery/index.html", title: "Tide pools" }),
    call("deliver", { path: "gallery", title: "Tide pools" }),
    call("bash", { command: `node -e '${PAGE_SERVER}'`, description: "Serve the gallery", background: true }),
    ...(/\bwatch\b/.test(text) ? [call("bash", { command: "sleep 90", description: "Watch the tide" })] : []),
  ];
  return steps[called.length] ?? say(`The gallery is done. The last command: ${lastResult.slice(0, 200)}`);
}

/** Writes a file with a mistake in it, does something else for a while, and writes it once more. */
function mistake({ called, lastResult }: DemoTurn): DemoStep {
  const write = (content: string) => call("write_file", { path: "tide.fake", content });
  const steps: DemoStep[] = [write("ERROR one\n"), call("bash", { command: "sleep 8", description: "Wait for the tide" }), write("ERROR two\n")];
  return steps[called.length] ?? say(`After the last edit: ${lastResult.slice(-300)}`);
}

/**
 * Asked for "stats", whose "files" is a whole number, and a file called
 * "report": gets the first wrong, puts it right, and forgets the second until
 * Mitt sends it back for it.
 */
function expected({ text, called }: DemoTurn): DemoStep {
  const forgotten: DemoStep[] = [
    call("write_file", { path: "report.md", content: "# Report\n\nTwo files, one bug.\n" }),
    call("deliver", { path: "report.md", title: "The report", expected: "report" }),
  ];
  const steps: DemoStep[] = [
    call("deliver", { expected: "stats", value: { files: "two" } }),
    call("deliver", { expected: "stats", value: { files: 2 } }),
  ];
  const back = text.includes('<mitt-note kind="results">');
  return (back ? forgotten : steps)[called.length] ?? say(back ? "The report is there now too." : "Done.");
}

/** Reads the file that came with the message, then the token of the daemon that keeps it. */
function attached({ text, called, results }: DemoTurn): DemoStep {
  const path = /<attachment [^>]*\bpath="([^"]+)"/.exec(text)?.[1] ?? "";
  const steps = [path, path.replace(/\/plugins\/uploads\/.*$/, "/token")].map((one) => call("read_file", { path: one }));
  return steps[called.length] ?? say(`Results: ${results.join(" | ")}`);
}

/** The files a message came with, by their paths. */
const filesIn = (text: string): string[] => [...text.matchAll(/<attachment [^>]*\bpath="([^"]+)"/g)].map(([, path]) => path!);

/**
 * The person's own agent. It does what they say in so many words: gives work
 * to a session, with the files that came with it, sends them what one made,
 * looks things up, puts before them what they describe and servers to add,
 * reminds them, changes what it goes by, asks the agents of other profiles and
 * answers theirs. It answers what a session asks when it may, asks the person
 * the rest, and has nothing for a brief.
 */
function partner(turn: DemoTurn): DemoStep {
  const { text, called, results, lastResult, context } = turn;
  const troubled = trouble(turn);
  if (troubled) return troubled;
  const send = (message: string, session?: string, files?: ReadonlyArray<string>) => call("send_message", { text: message, ...(session ? { session } : {}), ...(files ? { files } : {}) });
  const id = /Session \\*"([\w-]+)/.exec([text, ...results].join("\n"))?.[1];
  const steps = ((): ReadonlyArray<DemoStep> => {
    const work = /^(?:in|on) (\S+?)(?: in its own folder)?: (.+)/is.exec(text);
    if (work) {
      const [, where = "", message = ""] = work;
      const repository = /^[\w-]+\/[\w.-]+$/.test(where);
      const root = /project now: \\*"([^"\\]+)/.exec(results.join("\n"))?.[1] ?? where;
      return [
        send("On it. I'll tell you when it's done."),
        ...(repository ? [call("open_repository", { repository: where })] : []),
        call("mitt_start", { project: root, message, ...(/ in its own folder:/.test(text) ? { workspace: "project" } : {}) }),
      ];
    }
    // To the agent of another profile, and what one answers another with.
    const about = /^ask (\w+) about (\S+) of ([\w-]+): (.+)/is.exec(text);
    if (about) return [call(MESSAGE_AGENT_TOOL, { agent: about[1], message: about[4], session: about[3], files: [about[2]] }), send(`I asked ${about[1]}.`)];
    const ask = /^ask (\w+): (.+)/is.exec(text);
    if (ask) return [call(MESSAGE_AGENT_TOOL, { agent: ask[1], message: ask[2]!.replace(/\s*<attachment .*/s, ""), ...(filesIn(text).length ? { files: filesIn(text) } : {}) }), send(`I asked ${ask[1]}.`)];
    const look = /^look in on (\w+)/i.exec(text)?.[1];
    if (look) return [call("look_in_on_agent", { agent: look }), send(/Its latest sessions:[^]*?\\*"[\w-]+\\*": \\*"([^"\\]+)/.exec(lastResult)?.[1] ?? "It has none.")];
    const heard = /<from-agent profile="([^"]+)" in="([^"]+)" name="([^"]+)" conversation="([^"]+)">\n([^]*?)\n<\/from-agent>\n(.*)/.exec(text);
    if (heard) {
      const [, , where, name, conversation, words = "", rest = ""] = heard;
      if (/^Echo/.test(words) && /answer with/.test(rest)) return [call(MESSAGE_AGENT_TOOL, { agent: where, conversation, message: words })];
      if (/^What/.test(words)) return [call(MESSAGE_AGENT_TOOL, { agent: where, conversation, message: `It is ${words.length} letters.${filesIn(text).length ? ` I have ${filesIn(text).join(", ")}.` : ""}` })];
      return [send(`${name}, in ${where}, says: ${words}`)];
    }
    const onTier = /^on the (\w+) tier: (.+)/is.exec(text);
    if (onTier) return [call("mitt_start", { message: onTier[2], tier: onTier[1] }), send("On it.")];
    const helper = /^have the (\w+) helper (.+)/is.exec(text);
    if (helper) return [call("glove_invoke_subagent", { name: `helper-${helper[1]}`, prompt: helper[2] }), send(`It said: ${/"data":"((?:[^"\\]|\\.)*)"/.exec(lastResult)?.[1] ?? lastResult}`)];
    const files = filesIn(text);
    if (/^pass this on/i.test(text)) return [send("On it."), call("mitt_start", { message: "Look at these files.", files })];
    const wanted = /^send me (\S+)/i.exec(text)?.[1];
    // The latest session is named first.
    const latest = /The latest sessions:[\s\S]*?\\*"([\w-]+)/.exec(results.join("\n"))?.[1];
    if (wanted) return [call("mitt_projects", {}), send("Here it is.", latest, [wanted]), ...(lastResult.includes('"status":"error"') ? [send(`I can't: ${lastResult}`)] : [])];
    const anew = /^make (.+)/is.exec(text);
    // By a skill, when it was told of one it is asked to use.
    const by = /^make .+ by \/([\w:-]+)$/is.exec(text)?.[1];
    if (anew) return [send("On it. I'll tell you when it's done."), call("mitt_start", { message: text.replace(/ by \/\S+$/, ""), ...(by ? { skill: by } : {}) })];
    const sought = /^look up (.+)/is.exec(text)?.[1];
    if (sought) return [call("web_search", { query: sought }), send(`I found ${/https:[^\s\\"]+/.exec(lastResult)?.[0] ?? "nothing"}.`)];
    const service = /^connect (.+)/is.exec(text)?.[1];
    if (service) return [call("find_servers", { query: service }), call("suggest_server", { listing: listingIn(lastResult), why: "So that your sessions reach it" })];
    const works = /The MCP server (\S+) works now/.exec(text)?.[1];
    if (works) return [send(`Your sessions have ${works} now.`)];
    const page = /^read (https:\S+)/i.exec(text)?.[1];
    if (page) return [call("web_fetch", { url: page }), send(/"status":"error"[^]*mitt_start/.test(lastResult) ? "A session has to ask you for that one." : "I read it.")];
    const described = /^let me choose: (\{.+\})$/is.exec(text)?.[1];
    if (described) return [call(OPEN_TERMINAL_TOOL, JSON.parse(described) as Record<string, unknown>)];
    const chosen = /The terminal .+ was answered[^]*?\bValue: (.+?)\./.exec(text)?.[1];
    if (chosen) return [send(`${chosen} it is.`)];
    const later = /^remind me in (\S+) to (.+)/i.exec(text);
    if (later) return [call("remind", { about: `Tell them to ${later[2]}.`, in: later[1] }), send(`I'll remind you to ${later[2]}.`)];
    const name = /^call yourself (\w+)/i.exec(text)?.[1];
    if (name) return [call("set_preferences", { name }), send(`${name} it is.`)];
    const brief = /^brief me at ([\d:]+)/i.exec(text)?.[1];
    if (brief) return [call("set_preferences", { brief }), send(`Every day at ${brief}, then.`)];
    const keep = /^remember that (.+)/i.exec(text)?.[1];
    if (keep) return [call("glove_context_set", { section: "What they told me", title: "From you", content: keep }), send("I'll remember.")];
    if (/^what do you know/i.test(text)) return [send(/\[User context\][\s\S]*/.exec(context)?.[0].slice(0, 200) ?? "Nothing yet.")];
    const due = /<mitt-note kind="reminder">\n.*\nTell them to (.+)\./.exec(text)?.[1];
    if (due) return [send(`Time to ${due}.`)];
    if (/its turn is done/.test(text)) return [send("It's done. Have a look.", id)];
    const mayAnswer = /You may answer this[\s\S]*?approval \\*"([\w-]+)/.exec(text)?.[1];
    if (mayAnswer) return [call("mitt_answer", { session: id, approval: mayAnswer, decision: "approve" })];
    if (/it waits for/.test(text)) return [send("It wants to do something that needs your yes.", id)];
    const wants = /approval "([^"]+)"[^\n]*It has a use for it now/.exec(text)?.[1];
    if (wants) return [call("mitt_answer", { session: id, approval: wants, decision: "approve" })];
    if (/its turn failed|it was stopped/.test(text)) return [send("It didn't get to the end.", id)];
    if (/kind="brief"/.test(text)) return [say(NOTHING_TO_TELL)];
    // Answers without sending it.
    const murmur = /^murmur (.+)/i.exec(text)?.[1];
    if (murmur) return [say(murmur)];
    // Has nothing to say to it, until it is told that they wait.
    if (/^nod$/i.test(text)) return [say(NOTHING_TO_TELL)];
    if (/kind="unanswered"/.test(text)) return [say("Any time.")];
    if (/kind="dead-link"/.test(text)) return [send("It isn't running any more.")];
    return [send("I'm here. What can I do for you?")];
  })();
  return steps[called.length] ?? say(lastResult.includes('"status":"error"') ? `It went wrong: ${lastResult.slice(0, 300)}` : "Done.");
}

/** The agent on a call. What isn't the person's own words reaches it as a note. */
function voice(turn: DemoTurn): DemoStep {
  const step = onCall(turn);
  if ("say" in step) return say(aloud(step.say));
  return step.along ? { ...step, along: aloud(step.along) } : step;
}

function onCall({ text, called, lastResult }: DemoTurn): DemoStep {
  const word = /<word-from-mitt>\n([^]*?)\n<\/word-from-mitt>/.exec(text)?.[1];
  const asked = text.replace(/<note>[^]*?<\/note>|<word-from-mitt>[^]*/g, "").trim();
  if (!asked && word) return say(`Mitt says: ${word}`);
  if (!asked || /\bhas just called\b/.test(asked)) return say("Hi, it's me. What can I do for you?");
  const task = /^ask mitt to (.+)/is.exec(asked)?.[1];
  if (task) return called.length ? say("I've passed it on.") : { call: "ask_mitt", input: { message: task }, along: "Sure, I'm passing that on." };
  if (/\b(sessions?|background)\b/i.test(asked)) return called.length ? say(/nothing has been/i.test(lastResult) ? "Nothing is going on right now." : "There is some work going on.") : call("background_work", {});
  if (/^look up (.+)/i.test(asked)) return called.length ? say("I found something.") : call("web_search", { query: asked.slice("look up ".length) });
  if (/\b(bye|goodbye)\b/i.test(asked)) return called.length ? say("Bye!") : { call: "hang_up", input: {}, along: "Bye, talk to you soon!" };
  if (/\bstory\b/i.test(asked)) return say("Once upon a time there was a glove that nobody wore. It lay in a drawer for years. One day it got up and walked away on its fingers. Nobody has seen it since. Some say that it lives by the sea.");
  return say(`You said: ${asked}`);
}

const SCRIPTS: Record<string, (turn: DemoTurn) => DemoStep> = {
  "fix-sum": fixSum, plan, denied, slow, auto, waits, mcp, accounts, connects, verify, commits, chores, shell, reply, look, deliver, shop, gallery, mistake, expect: expected, attached, outage, partner, voice,
};

export function demoScript(name: string): (turn: DemoTurn) => DemoStep {
  const script = SCRIPTS[name];
  if (!script) throw new Error(`No demo script "${name}". Scripts: ${Object.keys(SCRIPTS).join(", ")}.`);
  return script;
}
