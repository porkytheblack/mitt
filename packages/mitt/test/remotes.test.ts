import assert from "node:assert/strict";
import { chmod, mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import type { RemoteCheck } from "../src/daemon/methods/remotes.js";
import { isExposed, remoteAddress, remoteNamed } from "../src/project/remotes.js";
import type { ConfigView } from "../src/project/user-config.js";
import { mittCommand, mittLine } from "../src/state/here.js";
import { packageDir } from "../src/state/paths.js";
import { missing, refusal, scene, type MittApi } from "./fixtures/mitt-api.js";

const TOKEN = "token-of-the-sandbox-0123456789";
const OTHER = "token-of-another-9876543210";

describe("a remote's address", () => {
  test("is kept without what isn't one, a path it is served under included", () => {
    for (const [given, kept] of [
      ["https://sandbox.example.com", "https://sandbox.example.com"],
      [" https://Sandbox.example.com:443/ ", "https://sandbox.example.com"],
      ["http://10.0.0.7:4150/mitt/", "http://10.0.0.7:4150/mitt"],
      ["http://[::1]:4150", "http://[::1]:4150"],
    ] as const) assert.equal(remoteAddress(given), kept);
  });

  test("is refused without being repeated: a token may have been put in it", () => {
    for (const given of ["sandbox.example.com", "", "ssh://sandbox", "file:///etc/passwd", `https://${TOKEN}@sandbox`, `https://sandbox/?token=${TOKEN}`, `https://sandbox/#${TOKEN}`]) {
      assert.throws(() => remoteAddress(given), (error: Error) => /^A remote's address begins with https:\/\/ or http:\/\//.test(error.message) && !error.message.includes(TOKEN), given);
    }
  });

  test("shows a token to anyone on the way when it is plain http, but for this computer", () => {
    for (const address of ["http://10.0.0.7:4150", "http://sandbox.example.com", "http://localhost.example.com"]) assert.ok(isExposed(address), address);
    for (const address of ["https://sandbox.example.com", "http://127.0.0.1:4150", "http://[::1]:4150", "http://localhost:4150", "http://box.localhost"]) assert.ok(!isExposed(address), address);
  });

  test("goes by a name the config has, and only such a one", () => {
    const remotes = { sandbox: { url: "https://sandbox", token: TOKEN } };
    assert.equal(remoteNamed(remotes, "sandbox").url, "https://sandbox");
    assert.throws(() => remoteNamed(remotes, "constructor"), /has no remote called "constructor"\. It has sandbox\./);
    assert.throws(() => remoteNamed(undefined, "sandbox"), /Add it under "remotes"/);
  });
});

describe("remotes in config.get and config.set", () => {
  const change = (api: MittApi, remotes: object) => api.call<ConfigView>("config.set", { remotes });

  test("a token is taken, kept and never told", async (t) => {
    const { api, config } = await scene(t, { secrets: [TOKEN, OTHER], config: { model: "mimo/mimo-v2.5" } });
    const saved = async () => (await config()).remotes;
    assert.deepEqual((await api.call<ConfigView>("config.get")).remotes, []);
    const { remotes } = await change(api, { sandbox: { url: "https://sandbox.example.com/", token: TOKEN } });
    assert.deepEqual(remotes, [{ name: "sandbox", url: "https://sandbox.example.com", tokenSet: true, approve: false }]);
    assert.deepEqual(await saved(), { sandbox: { url: "https://sandbox.example.com", token: TOKEN } });

    // The same place under another path, and more of a say for drivers: it keeps its token.
    await change(api, { sandbox: { url: "https://sandbox.example.com/mitt", approve: true } });
    assert.deepEqual(await saved(), { sandbox: { url: "https://sandbox.example.com/mitt", token: TOKEN, approve: true } });
    await change(api, { sandbox: { url: "https://sandbox.example.com/mitt", token: OTHER } });
    assert.deepEqual(await saved(), { sandbox: { url: "https://sandbox.example.com/mitt", token: OTHER, approve: true } });

    await change(api, { sandbox: null, gone: null });
    assert.deepEqual([await saved(), (await config()).model], [undefined, "mimo/mimo-v2.5"]);
  });

  test("a saved token goes to no other host, port or scheme", async (t) => {
    const remotes = { sandbox: { url: "https://sandbox.example.com", token: TOKEN, approve: true } };
    const { api, config } = await scene(t, { secrets: [TOKEN], config: { remotes } });
    for (const url of ["https://evil.example", "https://sandbox.example.com:8443", "http://sandbox.example.com", "https://sandbox.example.com.evil.example"]) {
      await assert.rejects(change(api, { sandbox: { url } }), refusal(/The address of sandbox leads elsewhere now, and its token isn't sent there: give the token of the daemon at/), url);
    }
    assert.deepEqual((await config()).remotes, remotes);
    // Moved with a token of its own, it is another daemon: what drivers may do at the old one says nothing of this.
    await change(api, { sandbox: { url: "https://elsewhere.example.com", token: OTHER } });
    assert.deepEqual((await config()).remotes, { sandbox: { url: "https://elsewhere.example.com", token: OTHER } });
  });

  test("what isn't one is refused, and nothing written", async (t) => {
    const { api, config } = await scene(t, { secrets: [TOKEN], config: {} });
    for (const [remotes, why] of [
      [{ sandbox: { url: "https://sandbox.example.com" } }, /Give the token of the daemon at https:\/\/sandbox\.example\.com\./],
      [{ sandbox: { url: "sandbox.example.com", token: TOKEN } }, /begins with https/],
      [{ sandbox: { url: "https://sandbox.example.com", token: "" } }, /token/],
      [{ sandbox: { url: "https://sandbox.example.com", token: TOKEN, key: "x" } }, /key/],
      [{ "../evil": { url: "https://sandbox.example.com", token: TOKEN } }, /A remote's name is a letter/],
      [{ "--approve": { url: "https://sandbox.example.com", token: TOKEN } }, /A remote's name is a letter/],
      [{ [`a${"b".repeat(40)}`]: { url: "https://sandbox.example.com", token: TOKEN } }, /A remote's name is a letter/],
    ] as const) await assert.rejects(change(api, remotes), refusal(why), JSON.stringify(remotes).replace(TOKEN, "…"));
    assert.deepEqual(await config(), {});
  });
});

describe("remotes.check", () => {
  /** A computer that answers as told, and the requests it got. */
  async function answering(t: TestContext, listener: RequestListener) {
    const asked: string[] = [];
    const server = createServer((request, response) => {
      asked.push(`${request.url} ${request.headers.authorization}`);
      listener(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
  }
  const json = (value: unknown): RequestListener => (_request, response) => void response.setHeader("content-type", "application/json").end(JSON.stringify(value));
  /** What the person is told of a remote at this address. */
  const check = async (t: TestContext, url: string, token: string | undefined = TOKEN) => {
    const { api } = await scene(t, { secrets: [TOKEN], config: { remotes: { sandbox: { url, ...(token ? { token } : {}) } } } });
    return api.call<RemoteCheck>("remotes.check", { name: "sandbox" });
  };

  test("says when Mitt answers there, and since when, under the path it is served under", async (t) => {
    const { url, asked } = await answering(t, json({ app: "Mitt", startedAt: "2026-12-25T10:00:00.000Z" }));
    assert.deepEqual(await check(t, `${url}/mitt`), { ok: true, app: "Mitt", startedAt: "2026-12-25T10:00:00.000Z" });
    assert.deepEqual(asked, [`/mitt/daemon/info Bearer ${TOKEN}`]);
  });

  test("says what is wrong otherwise, as an answer and in words that can be shown", async (t) => {
    const problem = async (listener: RequestListener) => {
      const said = await check(t, (await answering(t, listener)).url);
      assert.equal(said.ok, false);
      return (said as { readonly problem: string }).problem;
    };
    assert.equal(await problem(json({ app: "Other\u001b[2J\u0007\nthing" })), "What answers there is Other[2J thing, not Mitt.");
    assert.ok((await problem(json({ app: "x".repeat(100_000) }))).length < 200);
    for (const said of [{}, [], null, "Mitt", { app: { name: "Mitt" } }]) assert.equal(await problem(json(said)), "What answers there isn't Mitt.", JSON.stringify(said));
    assert.match(await problem((_request, response) => void response.end("<html>Welcome</html>")), /^What answers there/);
    assert.match(await problem((_request, response) => void response.writeHead(401).end("{}")), /^It doesn't take this token\. It takes the one under "server"/);
    assert.equal(await problem((_request, response) => void response.writeHead(404).end("no")), "What answers there isn't Mitt.");
  });

  test("a date that isn't one is left out", async (t) => {
    const { url } = await answering(t, json({ app: "Mitt", startedAt: "\u001b[31msoon" }));
    assert.deepEqual(await check(t, url), { ok: true, app: "Mitt" });
  });

  test("doesn't go where it is sent on to, which would be handed the token", async (t) => {
    const elsewhere = await answering(t, json({ app: "Mitt" }));
    const { url } = await answering(t, (_request, response) => void response.writeHead(302, { location: `${elsewhere.url}/daemon/info` }).end());
    const said = await check(t, url);
    assert.equal(said.ok, false);
    assert.deepEqual(elsewhere.asked, []);
  });

  test("nobody there, no token and no such remote", async (t) => {
    const { url } = await answering(t, json({}));
    const port = Number(new URL(url).port);
    const gone = createServer();
    await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
    const free = (gone.address() as AddressInfo).port;
    await new Promise((resolve) => gone.close(resolve));
    assert.notEqual(free, port);
    assert.match(((await check(t, `http://127.0.0.1:${free}`)) as { readonly problem: string }).problem, /The daemon can't be reached: nothing listens there/);

    const { api } = await scene(t, { config: { remotes: { bare: { url } } } });
    assert.deepEqual(await api.call("remotes.check", { name: "bare" }), { ok: false, problem: "Your config has no token for it." });
    await assert.rejects(api.call("remotes.check", { name: "constructor" }), missing);
    await assert.rejects(api.call("remotes.check", { name: "../bare" }), refusal(/A remote's name is a letter/));
    await assert.rejects(api.call("remotes.check", {}), refusal(/name/));
  });
});

describe("this computer in config.get", () => {
  const own = join(packageDir, "bin", "mitt.mjs");

  test("where its daemon listens, while one runs, and whether it has a token of the person's", async (t) => {
    const { api, dir } = await scene(t, { secrets: [TOKEN], config: { server: { token: TOKEN } } });
    assert.deepEqual((await api.call<ConfigView>("config.get")).server, { tokenSet: true });
    const info = (pid: number, url: string) => writeFile(join(dir, "home", "daemon", "daemon.json"), JSON.stringify({ pid, url, app: "Mitt", startedAt: "2026-12-25T10:00:00.000Z" }));
    await mkdir(join(dir, "home", "daemon"), { recursive: true });
    await info(process.pid, "http://[::1]:4150");
    assert.deepEqual((await api.call<ConfigView>("config.get")).server, { host: "::1", port: 4150, tokenSet: true });
    // A daemon that was killed leaves the file behind.
    await info(2 ** 30, "http://127.0.0.1:4150");
    assert.deepEqual((await api.call<ConfigView>("config.get")).server, { tokenSet: true });
  });

  test("how to run its command line: by its name only where that is this one", async (t) => {
    const { dir } = await scene(t);
    const [linked, another] = [join(dir, "linked"), join(dir, "another")];
    for (const folder of [linked, another]) await mkdir(folder);
    await symlink(own, join(linked, "mitt"));
    await writeFile(join(another, "mitt"), "#!/bin/sh\n");
    await chmod(join(another, "mitt"), 0o755);
    const itself = [process.execPath, own];
    assert.deepEqual(await mittCommand(linked), ["mitt"]);
    assert.deepEqual(await mittCommand(another), itself);
    assert.deepEqual(await mittCommand(`${another}:${linked}`), itself, "a shell would find the other one first");
    assert.deepEqual(await mittCommand(join(dir, "nowhere")), itself);
  });

  test("as a line, whatever is in the words", async (t) => {
    const { api } = await scene(t);
    const { command } = await api.call<ConfigView>("config.get");
    assert.equal(await realpath(command.at(-1) === "mitt" ? own : command.at(-1)!), await realpath(own));
    const line = await mittLine("run", "--project", "/work/my lamp", "it's; rm -rf ~");
    assert.ok(line.endsWith(` run --project '/work/my lamp' 'it'\\''s; rm -rf ~'`), line);
  });
});
