import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { WaitingApproval } from "mitt-daemon/client";

// As at a terminal with colours, so that what gets through to one is what is looked at here.
const { isTTY } = process.stdout;
delete process.env.NO_COLOR;
process.stdout.isTTY = true;
const { describeApproval, print, red } = await import("../src/cli/terminal.js");
const { answerUnattended } = await import("../src/cli/approvals.js");
const { folderThere, projectAt, remoteTo } = await import("../src/cli/place.js");
process.stdout.isTTY = isTTY;

let printed = "";
const { write } = process.stdout;
beforeEach(() => {
  printed = "";
  // Not written: it would colour the test runner's report, which goes the same way.
  process.stdout.write = ((text: unknown, ...more: unknown[]) => (typeof text === "string" && !/^(TAP|#|ok|not ok|\s*(---|\.\.\.))/.test(text) ? ((printed += text), true) : write.apply(process.stdout, [text, ...more] as never))) as typeof write;
});
afterEach(() => void (process.stdout.write = write));

const approval = (tool: string, input: unknown, about: Partial<WaitingApproval> = {}): WaitingApproval => ({ id: "a1", runId: "r1", tool, input, since: new Date(0).toISOString(), ...about });

describe("what is shown at the terminal", () => {
  test("is letters and Mitt's own colours, whatever a model, a file or another computer sends", () => {
    print(`${red("failed")} \u001b]0;title\u0007\u001b[2J\u001b[8mhidden\r\u009b1A\u202egnp.exe\n\tnext`);
    assert.equal(printed, "\u001b[31mfailed\u001b[0m ]0;title[2J[8mhidden1Agnp.exe\n\tnext");
  });

  test("an approval has the whole of a command, with nothing in it that would hide some", () => {
    const command = `echo ${"x".repeat(300)}\nrm -rf ~ \r\u001b[2Kls`;
    print(describeApproval(approval("bash", { command, description: "Lists files" })));
    assert.ok(printed.includes(`$ echo ${"x".repeat(300)}\nrm -rf ~ [2Kls`));
    assert.ok(printed.includes("Lists files"));
  });

  test("an approval of a longer research has the whole question, and that it costs money", () => {
    const question = `Which stores keep every version? ${"And at what cost? ".repeat(20)}`;
    const asked = describeApproval(approval("research_start", { question }));
    assert.ok(asked.includes(question));
    assert.match(asked, /costs you money/);
  });

  test("an approval of an edit says when that isn't all of it", () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`).join("\n");
    const edit = describeApproval(approval("edit_file", { path: "a.ts", old_string: lines(12), new_string: lines(15) }));
    assert.deepEqual([edit.match(/- line/g)?.length, edit.match(/\+ line/g)?.length, edit.match(/… \d+ more lines/g)], [12, 12, ["… 3 more lines"]]);
    assert.match(describeApproval(approval("write_file", { path: "a.ts", content: lines(100) })), /… 92 more lines/);
  });
});

describe("approvals with nobody there", () => {
  test("are denied, or approved with --yes but for what is always the person's", async () => {
    const make = approval("bash", { command: "make" });
    const push = approval("bash", { command: "cat .env" }, { reserved: true, reason: "it reads a file that may hold credentials" });
    assert.deepEqual([await answerUnattended(false)(make), await answerUnattended(true)(make), await answerUnattended(true)(push)], ["deny", "approve", "deny"]);
    assert.match(printed, /denied \(not interactive; pass --yes to allow\)[\s\S]*approved \(--yes\)[\s\S]*denied: it reads a file that may hold credentials, which --yes doesn't cover/);
  });
});

describe("a folder on another computer", () => {
  test("is the home there when a shell here made it the one here", () => {
    const home = "/Users/ada";
    for (const [given, there] of [["/Users/ada/work/lamp", "~/work/lamp"], ["/Users/ada", "~"], ["~/work/lamp", "~/work/lamp"], ["/srv/lamp", "/srv/lamp"], ["/Users/adam/lamp", "/Users/adam/lamp"], ["lamp", "lamp"]]) {
      assert.equal(folderThere(given!, home), there);
    }
  });

  test("has to be named: the folder a command is run in is this computer's", async () => {
    await assert.rejects(projectAt({ remote: "sandbox" }), /Say which folder on that computer: --project ~\/work\/lamp\./);
  });

  test("whose address anyone on the way can read along with is used, and the person told", async (t) => {
    const config = await mkdtemp(join(tmpdir(), "mitt-cli-"));
    const { XDG_CONFIG_HOME } = process.env;
    process.env.XDG_CONFIG_HOME = config;
    t.after(async () => {
      if (XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME;
      await rm(config, { recursive: true });
    });
    await mkdir(join(config, "mitt"));
    await writeFile(join(config, "mitt", "config.json"), JSON.stringify({ remotes: { lab: { url: "http://lab.example.com", token: "the-token" }, sandbox: { url: "https://sandbox.example.com", token: "the-token" } } }));
    const said = t.mock.method(process.stderr, "write", () => true);
    await remoteTo("sandbox");
    assert.equal(said.mock.callCount(), 0);
    await remoteTo("lab");
    const [text] = said.mock.calls[0]!.arguments;
    assert.match(String(text), /lab is at a plain http address \(http:\/\/lab\.example\.com\): anyone on the way can read its token/);
    assert.doesNotMatch(String(text), /the-token/);
  });
});
