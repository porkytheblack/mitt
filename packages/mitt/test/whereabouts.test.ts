import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { Message } from "glove-core";
import { pageOf } from "../agents/coder/code-at.js";
import { whereaboutsOf, type NamedPlaces } from "../agents/coder/whereabouts.js";
import { Places } from "../src/project/places.js";
import { makeRedactor } from "../src/project/redact.js";
import { Workspace } from "../src/project/workspace.js";
import { toldByTool } from "../src/seen.js";

/*
 * Where something is that isn't a file: what git can say is git's word, an
 * address is one that somebody else said first, and nothing in it opens a door.
 */

const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-where-")));
after(() => rm(base, { recursive: true, force: true }));
const at = (name: string) => join(base, name);
const git = (cwd: string, ...args: ReadonlyArray<string>): string =>
  execFileSync("git", ["-c", "user.name=Lamp", "-c", "user.email=lamp@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

/** A shop's code, pushed to a repository that git knows by its address on the web. */
await mkdir(at("shop/site"), { recursive: true });
await writeFile(at("shop/site/index.html"), "<h1>Lamps</h1>");
execFileSync("git", ["init", "-q", "--bare", at("remote.git")]);
git(at("shop"), "init", "-q", "-b", "main");
git(at("shop"), "add", "-A");
git(at("shop"), "commit", "-q", "-m", "Open the shop");
git(at("shop"), "remote", "add", "origin", at("remote.git"));
git(at("shop"), "push", "-q", "-u", "origin", "main");
git(at("shop"), "remote", "set-url", "origin", "git@github.com:acme/lamps.git");
const first = git(at("shop"), "rev-parse", "HEAD");
await mkdir(at("plain"));
await mkdir(at("scratch"));

const SITE = "https://lamps.example";
const REPOSITORY = "https://github.com/acme/lamps";

const says = (text: string): Message => ({ sender: "user", text });
/** A tool the agent used, with what it gave it and what came back. */
const used = (tool: string, input: unknown, data: unknown, status: "success" | "error" = "success"): Message[] => [
  { sender: "agent", text: "", tool_calls: [{ id: "one", uid: "one", tool_name: tool, input_args: input }] } as unknown as Message,
  { sender: "user", text: "", tool_results: [{ tool_name: tool, call_id: "one", call_uid: "one", result: { status, data } }] } as unknown as Message,
];

const where = async (named: NamedPlaces, messages: ReadonlyArray<Message> = [], root = at("shop"), project = root) =>
  whereaboutsOf(named, { places: new Places(await Workspace.open(root), [at("scratch")]), project, redact: makeRedactor(["s3cret-lamp-key"]), messages: async () => messages });

describe("a folder of the project", () => {
  test("has the branch and commit it is at from git, and the repository when all of it is there", async () => {
    const { where: found, notes } = await where({ places: [{ what: "folder", folder: "." }], carryOn: " The basket is next. " });
    assert.deepEqual(found, {
      places: [
        { what: "folder", folder: at("shop"), branch: "main", commit: first, uncommitted: 0, unpushed: 0 },
        { what: "repository", url: REPOSITORY, branch: "main", commit: first },
      ],
      carryOn: "The basket is next.",
    });
    assert.deepEqual(notes, []);
  });

  test("says what isn't committed or pushed, and names no repository then", async (t) => {
    await writeFile(at("shop/basket.js"), "");
    git(at("shop"), "add", "basket.js");
    git(at("shop"), "commit", "-q", "-m", "Add a basket");
    await writeFile(at("shop/note.txt"), "");
    t.after(async () => {
      await rm(at("shop/note.txt"));
      git(at("shop"), "reset", "-q", "--hard", first);
    });
    const { where: found, notes } = await where({ places: [{ what: "folder", folder: "site" }] });
    const second = git(at("shop"), "rev-parse", "HEAD");
    assert.deepEqual(found.places, [{ what: "folder", folder: at("shop/site"), branch: "main", commit: second, uncommitted: 1, unpushed: 1 }]);
    assert.match(notes.join(" "), /A file there isn't committed: .* A commit isn't pushed, so the repository doesn't have all of it\./);
  });

  test("is the project's own, whatever copy of it the session works on", async (t) => {
    git(at("shop"), "worktree", "add", "-q", "-b", "mitt/basket", at("copy"));
    t.after(() => git(at("shop"), "worktree", "remove", "--force", at("copy")));
    const { where: found } = await where({ places: [{ what: "folder", folder: "site" }] }, [], at("copy"), at("shop"));
    assert.deepEqual(found.places[0], { what: "folder", folder: at("shop/site"), branch: "mitt/basket", commit: first, uncommitted: 0, unpushed: 0 });
  });

  test("may be without git, and is nothing outside the project, a file or nowhere", async () => {
    assert.deepEqual((await where({ places: [{ what: "folder", folder: "." }] }, [], at("plain"))).where.places, [{ what: "folder", folder: at("plain") }]);
    await assert.rejects(where({ places: [{ what: "folder", folder: at("scratch") }] }), /is outside the project, and what isn't in the project goes with this session/);
    await assert.rejects(where({ places: [{ what: "folder", folder: "../plain" }] }), /outside the project/);
    await assert.rejects(where({ places: [{ what: "folder", folder: "site/index.html" }] }), /is a file\. Hand it over with path/);
    await assert.rejects(where({ places: [{ what: "folder", folder: "gone" }] }), /gone isn't there/);
    await assert.rejects(where({ places: [{ what: "site" }] }), /Say where the site is/);
  });
});

describe("an address", () => {
  const site = (url: string): NamedPlaces => ({ places: [{ what: "site", url }] });

  test("is one a tool said, one it opened, or one the user said", async () => {
    for (const messages of [
      used("bash", { command: "npm run deploy" }, "Deployed to \u001b[36mhttps://lamps.example\u001b[0m in 3 s"),
      used("bash", { command: "npm run deploy" }, "Live at lamps.example."),
      used("web_fetch", { url: SITE }, "Lamps"),
      [says("The shop is at https://lamps.example/, put a basket in it")],
    ]) {
      const { where: found, notes } = await where(site(SITE), messages);
      assert.deepEqual(found.places, [{ what: "site", url: SITE }]);
      assert.match(notes.join(" "), /It doesn't say where the code it is made from is/);
    }
  });

  test("isn't one that nobody but the agent said, or that is another's", async () => {
    for (const messages of [
      [],
      used("bash", { command: `echo ${SITE}` }, SITE),
      used("web_fetch", { url: SITE }, "Nothing there", "error"),
      used("bash", { command: "npm run deploy" }, "Live at https://lamps.example.attacker.example and https://my-lamps.example"),
      [{ sender: "agent", text: `It is at ${SITE}` } as Message],
    ]) await assert.rejects(where(site(SITE), messages), /No tool you used and nothing you were told has the address https:\/\/lamps\.example\. .*look it up with what deployed it, or open it with web_fetch/);
  });

  test("of the repository needs nobody's word: git has it", async () => {
    const { where: found, notes } = await where({ places: [{ what: "site", url: SITE, folder: "site", label: "production" }, { what: "repository", url: `${REPOSITORY}.git` }] }, [says(SITE)]);
    assert.deepEqual(found.places, [
      { what: "site", url: SITE, label: "production" },
      { what: "folder", folder: at("shop/site"), branch: "main", commit: first, uncommitted: 0, unpushed: 0 },
      { what: "repository", url: `${REPOSITORY}.git`, branch: "main", commit: first },
    ]);
    assert.deepEqual(notes, []);
  });

  test("leads somewhere, for everybody, and opens no door", async () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:8080/shop", "http://[::1]/", "http://shop.localhost", "http://0.0.0.0:3000"]) {
      await assert.rejects(where(site(url), [says(url)]), /leads to nothing but the computer of whoever opens it\. .*has to be deployed first/, url);
    }
    for (const url of [`${SITE}/?token=abc123`, `${SITE}/file?X-Amz-Signature=0123`, `${SITE}/#access_token=abc`]) await assert.rejects(where(site(url), [says(url)]), /opens a door|a credential in/, url);
    await assert.rejects(where(site("https://ada:hunter22@lamps.example"), [says("https://ada:hunter22@lamps.example")]), /a credential in places\[0\]\.url/);
    await assert.rejects(where(site("lamps.example"), [says("lamps.example")]), /is no whole address/);
  });
});

test("what is said of it names secrets and never holds one", async () => {
  const said = (more: Partial<NamedPlaces>) => where({ places: [{ what: "folder", folder: "." }], ...more });
  await said({ facts: { start: "npm run dev", "settings it needs": "DATABASE_URL, MAIL_TOKEN", token: "in the host's settings" }, carryOn: "MAIL_TOKEN is set in the host's settings." });
  const secrets: ReadonlyArray<Partial<NamedPlaces>> = [
    { facts: { "settings it needs": "MAIL_TOKEN=9f8e7d6c5b4a39281706" } },
    { facts: { database: "postgres://shop:hunter22@db.example/shop" } },
    { facts: { host: "the key is s3cret-lamp-key" } },
    { carryOn: "Log in with ghp_0123456789abcdefghijABCDEFGHIJ012345." },
  ];
  for (const more of secrets) await assert.rejects(said(more), /There seems to be a credential in .*, and never its value\./, JSON.stringify(more));
});

test("a repository's page is told from how git reaches it", () => {
  const PAGES = [
    ["git@github.com:acme/lamps.git", REPOSITORY],
    ["ssh://git@github.com/acme/lamps", REPOSITORY],
    ["ssh://git@github.com:22/acme/lamps.git", REPOSITORY],
    ["https://ada:hunter22@github.com/acme/lamps.git", REPOSITORY],
    ["https://git.example:8443/acme/lamps.git/", "https://git.example:8443/acme/lamps"],
    ["git@git.example:acme/lamps.git", undefined],
    ["/srv/git/lamps.git", undefined],
    ["file:///srv/git/lamps.git", undefined],
  ] as const;
  for (const [address, page] of PAGES) assert.equal(pageOf(address), page, address);
});

test("an address said back by the tool that was given it isn't found", () => {
  const forms = ["https://img.example/lamp.png"];
  assert.equal(toldByTool(forms, used("web_fetch", { url: "https://img.example/" }, "![Lamp](https://img.example/lamp.png)")), true);
  assert.equal(toldByTool(forms, used("web_fetch", { url: forms[0] }, `You asked for ${forms[0]}`)), false);
  assert.equal(toldByTool(forms, used("bash", {}, forms[0]), (tool) => tool === "web_fetch"), false);
});
