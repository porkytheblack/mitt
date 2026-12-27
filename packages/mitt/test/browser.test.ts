import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { thisComputer } from "mitt-daemon/computer";
import { browserPlugin, findChrome, type BrowserInfo, type BrowserSession } from "mitt-daemon/plugins/browser";
import { BrowserPolicy, browserTools, onThisMachine, sameSite } from "../agents/coder/tools/browser.js";
import { ImageViewer } from "../agents/coder/tools/vision.js";
import type { ThreadBrowsers } from "../agents/coder/host.js";
import { makeRedactor } from "../src/project/redact.js";
import { keepImage, readKeptImage } from "../src/state/images.js";

// Everything this file waits for comes before its first test. A wait after one
// lets Node run the clean-up below early, and the rest would write to the real home.
const chrome = await findChrome();
const base = await mkdtemp(join(tmpdir(), "mitt-browser-tools-"));
const savedHome = process.env.MITT_HOME;
process.env.MITT_HOME = join(base, "home");
after(async () => {
  if (savedHome === undefined) delete process.env.MITT_HOME;
  else process.env.MITT_HOME = savedHome;
  await rm(base, { recursive: true, force: true });
});

const url = (text: string) => new URL(text);

describe("what the browser may reach without asking", () => {
  test("this computer is localhost, *.localhost and loopback addresses, nothing else", () => {
    for (const free of ["http://localhost:3000/", "http://app.localhost/", "http://127.0.0.1:5173/x", "http://127.5.0.1/", "http://[::1]:8080/"]) assert.equal(onThisMachine(url(free)), true, free);
    for (const not of ["http://192.168.1.4/", "http://10.0.0.1/", "https://example.com/", "http://localhost.example.com/", "http://0.0.0.0/"]) assert.equal(onThisMachine(url(not)), false, not);
    assert.equal(sameSite(url("https://www.shop.example/a"), url("https://shop.example/b")), true);
    assert.equal(sameSite(url("https://shop.example/"), url("https://evil.example/")), false);
  });

  test("loading: this computer and the person's list are free; another site asks once, then its pages load for the run", () => {
    const policy = new BrowserPolicy(["docs.example"]);
    assert.equal(policy.free(url("http://localhost:3000/")), true);
    assert.equal(policy.free(url("https://docs.example/guide")), true);
    assert.equal(policy.free(url("https://shop.example/")), false);
    policy.allowed(url("https://shop.example/"));
    assert.equal(policy.free(url("https://www.shop.example/cart")), true);
    assert.equal(policy.free(url("https://other.example/")), false);
  });

  test("acting is free only on this computer and listed hosts: being let in to look isn't being let in to act", () => {
    const policy = new BrowserPolicy(["docs.example"]);
    policy.allowed(url("https://shop.example/"));
    assert.equal(policy.freeToAct(url("http://127.0.0.1:4000/")), true);
    assert.equal(policy.freeToAct(url("https://docs.example/")), true);
    assert.equal(policy.freeToAct(url("about:blank")), true);
    assert.equal(policy.freeToAct(undefined), true, "no browser yet: nothing to act on");
    assert.equal(policy.freeToAct(url("https://shop.example/")), false);
  });

  test("the guard stops a page leaving for a site no one allowed, and lets everything else through", () => {
    const policy = new BrowserPolicy([]);
    const request = (to: string, navigation: boolean, from?: string) => ({ sessionId: "b", url: url(to), method: "GET", resourceType: navigation ? "document" : "script", navigation, ...(from ? { from: url(from) } : {}) });
    assert.equal(policy.guard(request("https://cdn.example/app.js", false, undefined)), true, "what a page loads isn't a navigation");
    assert.equal(policy.guard(request("http://localhost:3000/next", true, "http://localhost:3000/")), true);
    assert.equal(policy.guard(request("https://accounts.example/login", true, "http://localhost:3000/")), false, "a redirect off this computer");
    policy.allowed(url("https://shop.example/"));
    assert.equal(policy.guard(request("https://shop.example/cart", true, "https://shop.example/")), true);
    assert.equal(policy.guard(request("https://shop.example/checkout", true, "https://blog.example/")), true, "an allowed site loads from anywhere");
    assert.equal(policy.guard(request("https://blog.example/b", true, "https://blog.example/a")), true, "a page staying on its own site");
  });
});

test("the browser tools drive the session's Chrome in the daemon, show screenshots, stop a page leaving, and the next turn finds the page", { skip: chrome ? false : "no Chrome-like browser installed" }, async () => {
  const site = createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    if (request.url === "/next") return void response.end("<title>Next</title><h1>Arrived</h1>");
    if (request.url === "/away") return void response.writeHead(302, { location: "https://accounts.example/login" }).end();
    response.end('<title>Start</title><h1>Start</h1><a href="/next">Go on</a> <a href="/away">Sign in</a>');
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const plugin = browserPlugin();
  await plugin.start!({ home: join(base, "daemon"), log: () => undefined, isTrusted: async () => false, computerOf: async () => thisComputer, emit: () => undefined });
  const call = <T>(method: string, params: unknown) => plugin.methods![method]!(params, { signal: new AbortController().signal }) as Promise<T>;
  const thread = async (): Promise<ThreadBrowsers> => ({
    open: await call<BrowserInfo[]>("list", { threadId: "conv_b" }),
    start: () => call<BrowserSession>("open", { instanceId: "project_1", threadId: "conv_b" }),
    get: (id) => call<BrowserSession>("get", { id }),
    release: async (id) => void (await call("release", { id })),
  });
  const viewer = new ImageViewer((bytes, mediaType) => keepImage("conv_b", bytes, mediaType));
  const toolsFor = async () => {
    const made = browserTools({ browsers: await thread(), viewer, redact: makeRedactor([]) });
    const tool = (name: string) => made.tools.find((candidate) => candidate.name === name)!;
    const use = (name: string, input: Record<string, unknown> = {}) => tool(name).do(input, undefined as never, undefined as never);
    const asks = (name: string, input: Record<string, unknown> = {}) => (tool(name).requiresPermission as (input: unknown) => Promise<boolean> | boolean)(input);
    return { made, use, asks };
  };
  try {
    const turn = await toolsFor();
    assert.deepEqual(turn.made.tools.map((tool) => tool.name), ["browser_navigate", "browser_back", "browser_observe", "browser_interact", "browser_screenshot", "browser_evaluate", "browser_close"]);
    assert.equal(await turn.asks("browser_navigate", { url: `${origin}/` }), false, "this computer's pages load without asking");
    assert.equal(await turn.asks("browser_navigate", { url: "https://shop.example/" }), true);

    const loaded = await turn.use("browser_navigate", { url: `${origin}/` });
    assert.equal(loaded.status, "success", loaded.message);
    assert.equal((loaded.data as { title: string }).title, "Start");
    assert.equal(await turn.asks("browser_interact", { command: { op: "click", target: { by: "text", value: "Go on" } } }), false, "acting on this computer doesn't ask");
    const moved = await turn.use("browser_interact", { command: { op: "click", target: { by: "role", role: "link", name: "Go on" } } });
    assert.equal((moved.data as { title: string }).title, "Next");

    const shot = await turn.use("browser_screenshot");
    assert.equal(shot.status, "success");
    assert.match(String(shot.data), /^Screenshot of http:\/\/127\.0\.0\.1:\d+\/next, "Next" \(\d+×\d+\)\. You see it on your next step\.$/);
    const render = shot.renderData as { image?: string; mediaType: string };
    assert.equal(render.mediaType, "image/jpeg");
    assert.equal((await readKeptImage("conv_b", render.image!))?.mediaType, "image/jpeg", "the person's page can show it");
    assert.ok(viewer.context()?.some((part) => part.type === "image"), "the model sees it on its next step");

    // A redirect off this computer is stopped, and the agent is told how to ask.
    await turn.use("browser_back");
    const away = await turn.use("browser_interact", { command: { op: "click", target: { by: "role", role: "link", name: "Sign in" } } });
    assert.equal(away.status, "success", away.message);
    assert.match(JSON.stringify(away.data), /accounts\.example/);
    assert.match(String((away.data as { note: string }).note), /call browser_navigate with its URL/);
    assert.match(String((away.data as { url: string }).url), /^chrome-error:/, "Chrome shows its error page where the redirect went");
    await turn.use("browser_back");
    await turn.made.close();

    // The next turn is given the same browser, on the page this one left.
    const next = await toolsFor();
    const seen = await next.use("browser_observe", { mode: "text" });
    assert.equal(seen.status, "success", seen.message);
    assert.match(String((seen.data as { content: string }).content), /Start/);
    assert.equal((await next.use("browser_close")).status, "success");
    assert.deepEqual(await call("list", { threadId: "conv_b" }), [], "closing it ends it in the daemon too");
    await next.made.close();
  } finally {
    await plugin.stop!();
    await new Promise<void>((resolve, reject) => site.close((error) => error ? reject(error) : resolve()));
  }
});
