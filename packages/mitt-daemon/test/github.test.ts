import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { githubRepositories, type Proposal } from "../src/plugins/repositories/index.js";
import { folder } from "./fixtures/git.js";
import { described, PretendGitHub } from "./fixtures/github.js";

const signal = new AbortController().signal;

async function setUp(t: TestContext, site: Parameters<typeof PretendGitHub.open>[1] = {}) {
  const github = await PretendGitHub.open(await folder(t, "github"), site);
  return { github, host: githubRepositories({ program: github.program }) };
}

test("who is signed in, or why nobody is and what to do about it", async (t) => {
  const { github, host } = await setUp(t);
  assert.deepEqual(await host.signIn(signal), { account: "someone" });
  assert.deepEqual(await github.calls(), [{ args: ["api", "--hostname", "github.com", "user"], alone: true }]);
  const nobody = { whyNot: "Nobody is signed in to GitHub on this computer.", command: "gh auth login" };
  await github.change({ problems: { "GET user": { status: 401, body: { message: "Bad credentials", status: "401" } } } });
  assert.deepEqual(await host.signIn(signal), nobody);
  await github.change({ account: "" });
  assert.deepEqual(await host.signIn(signal), nobody);
  await github.change({ offline: true });
  assert.deepEqual(await host.signIn(signal), { whyNot: "GitHub can't be reached." });
  const missing = githubRepositories({ program: "/nowhere/gh" });
  assert.deepEqual(await missing.signIn(signal), { whyNot: "GitHub is reached with its command line, gh, which isn't installed.", command: "brew install gh" });
  await assert.rejects(missing.find("acme/shop", signal), /^Error: GitHub is reached with its command line, gh, which isn't installed\. To change that, run: brew install gh$/);
  assert.deepEqual(await missing.gitSettings(), [], "git may still be signed in without it");
});

test("the repositories someone works on, as git gets them by the way they chose", async (t) => {
  const { github, host } = await setUp(t, {
    repositories: [
      described("acme/shop", { description: "Where things are sold", private: true }),
      described("acme/old", { archived: true }),
      described("other/tool", { permissions: { push: false, pull: true }, pushed_at: null, size: undefined }),
      { message: "something else" },
      ...Array.from({ length: 100 }, (_, index) => described(`acme/more-${index}`)),
    ],
  });
  const first = await host.page(1, signal);
  const [shop, old, tool, ...more] = first.repositories;
  assert.deepEqual(shop, {
    id: "acme/shop",
    address: "https://github.com/acme/shop.git",
    url: "https://github.com/acme/shop",
    description: "Where things are sold",
    isPrivate: true,
    isReadOnly: false,
    defaultBranch: "main",
    pushedAt: "2026-12-01T10:00:00Z",
    bytes: 12_288,
  });
  assert.equal(old!.isReadOnly, true);
  assert.deepEqual(tool, { id: "other/tool", address: "https://github.com/other/tool.git", url: "https://github.com/other/tool", isPrivate: false, isReadOnly: true, defaultBranch: "main" });
  assert.deepEqual([more.length, first.isLast], [46, false], "what is no repository is left out");
  const last = await host.page(3, signal);
  assert.deepEqual([last.repositories.length, last.isLast], [4, true]);
  await github.change({ protocol: "ssh" });
  assert.equal((await host.page(1, signal)).repositories[0]!.address, "git@github.com:acme/shop.git");
});

test("one repository, and none where there is none to see", async (t) => {
  const { github, host } = await setUp(t, { repositories: [described("acme/shop")] });
  assert.equal((await host.find("Acme/Shop", signal))!.id, "acme/shop");
  assert.equal(await host.find("acme/secret", signal), undefined);
  await github.change({ problems: { "GET repos/acme/shop": { status: 403, body: { message: "Resource protected by organization SAML enforcement." } } } });
  await assert.rejects(host.find("acme/shop", signal), /^Error: GitHub says: Resource protected by organization SAML enforcement\.$/);
  await github.change({ offline: true });
  await assert.rejects(host.find("acme/shop", signal), /can't be reached/);
});

test("whether it has a branch, whatever that is called", async (t) => {
  const { github, host } = await setUp(t, { repositories: [described("acme/shop")], branches: ["main", "mitt/fix#1"] });
  assert.deepEqual([await host.hasBranch("acme/shop", "mitt/fix#1", signal), await host.hasBranch("acme/shop", "mitt/fix", signal)], [true, false]);
  assert.equal((await github.calls())[0]!.args.at(-1), "repos/acme/shop/branches/mitt%2Ffix%231");
  assert.equal(host.branchUrl("acme/shop", "mitt/fix#1"), "https://github.com/acme/shop/tree/mitt/fix%231");
});

test("a pull request is opened, and what became of it can be asked", async (t) => {
  const { github, host } = await setUp(t, { repositories: [described("acme/shop")] });
  const proposal: Proposal = { branch: "mitt/fix-it", base: "main", title: "Fix it", body: "It was broken.\n", draft: true };
  assert.equal(await host.pullRequest("acme/shop", "mitt/fix-it", signal), undefined);
  assert.match((await github.calls())[0]!.args.at(-1)!, /^repos\/acme\/shop\/pulls\?state=all&.*&head=acme%3Amitt%2Ffix-it$/);

  const opened = { number: 1, url: "https://github.com/acme/shop/pull/1", title: "Fix it", state: "draft" };
  assert.deepEqual(await host.propose("acme/shop", proposal, signal), opened);
  const [{ args, input } = { args: [] }] = await github.calls();
  assert.deepEqual(args, ["api", "--hostname", "github.com", "repos/acme/shop/pulls", "--method", "POST", "--input", "-"]);
  assert.deepEqual(JSON.parse(input!), { head: "mitt/fix-it", base: "main", title: "Fix it", body: "It was broken.\n", draft: true });
  assert.deepEqual(await host.pullRequest("acme/shop", "mitt/fix-it", signal), opened);

  const now = async (change: object) => {
    await github.change({ pulls: [{ number: 1, html_url: opened.url, title: "Fix it", head: { ref: "mitt/fix-it" }, merged_at: null, draft: false, ...change }] });
    return (await host.pullRequest("acme/shop", "mitt/fix-it", signal))!.state;
  };
  assert.deepEqual([await now({ state: "open" }), await now({ state: "closed" }), await now({ state: "closed", merged_at: "2026-12-02T10:00:00Z" })], ["open", "closed", "merged"]);
});

test("why it was refused is said in GitHub's words, the exact ones first", async (t) => {
  const { github, host } = await setUp(t, { repositories: [described("acme/shop")] });
  const refused = async (body: unknown) => {
    await github.change({ problems: { "POST repos/acme/shop/pulls": { status: 422, body } } });
    return host.propose("acme/shop", { branch: "a", base: "main", title: "A", body: "", draft: false }, signal).then(() => assert.fail("it was taken"), (error: Error) => error.message);
  };
  assert.equal(await refused({ message: "Validation Failed", errors: [{ resource: "PullRequest", code: "custom", message: "No commits between main and a" }] }), "GitHub says: No commits between main and a");
  assert.equal(await refused({ message: "Validation Failed", errors: ["Draft pull requests are not supported in this repository."] }), "GitHub says: Draft pull requests are not supported in this repository.");
  assert.equal(await refused({ message: "Validation Failed", errors: [{ code: "invalid" }] }), "GitHub says: Validation Failed");
});

test("addresses of its repositories, and pages below them, name them", async () => {
  const { idOf } = githubRepositories();
  for (const address of [
    "https://github.com/acme/shop.git",
    "https://github.com/acme/shop",
    "https://www.github.com/acme/shop/",
    "https://someone@github.com/acme/shop.git",
    "https://github.com/acme/shop/pull/12?w=1#top",
    "git@github.com:acme/shop.git",
    "ssh://git@github.com/acme/shop.git",
    "ssh://git@ssh.github.com:443/acme/shop.git",
    "git://github.com/acme/shop",
    " https://GitHub.com/acme/shop ",
  ]) assert.equal(idOf(address), "acme/shop", address);
  assert.equal(idOf("https://github.com/acme/shop.js"), "acme/shop.js");
  assert.equal(idOf("git@github.com:acme/.github.git"), "acme/.github");
  for (const other of ["https://github.com/acme", "https://github.com.evil.test/acme/shop", "https://evil.test/github.com/acme/shop", "https://gitlab.com/acme/shop.git", "/srv/github.com/acme/shop.git", "acme/shop", "file:///acme/shop", ""]) assert.equal(idOf(other), undefined, other);
});

test("git is signed in as gh is, for GitHub alone, and nothing keeps the token", async (t) => {
  const { github, host } = await setUp(t);
  const kept = join(await folder(t, "keychain"), "kept");
  // What the person set up for every host: it is given what git was signed in with, to keep.
  const keychain = ["-c", `credential.helper=!f() { cat >> '${kept}'; }; f`];
  const settings = await host.gitSettings();
  const git = (command: string, about: string) => execFileSync("git", [...keychain, ...settings, "credential", command], { input: `${about}\n\n`, encoding: "utf8", env: { ...process.env, GIT_ASKPASS: "false", GIT_TERMINAL_PROMPT: "0" }, stdio: ["pipe", "pipe", "ignore"] });
  const signedIn = git("fill", "protocol=https\nhost=github.com");
  assert.match(signedIn, /^username=someone\npassword=not-a-real-token$/m);
  git("approve", signedIn.trim());
  assert.equal(existsSync(kept), false);
  await github.calls();
  assert.throws(() => git("fill", "protocol=https\nhost=elsewhere.test"));
  assert.deepEqual(await github.calls(), []);
  assert.equal(existsSync(kept), true, "for other hosts all is as it was");
});
