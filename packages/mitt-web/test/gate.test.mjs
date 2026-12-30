import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { daemonIn, FIRST_PROFILE, forDaemon, isForPage, joinOn, lineFor, lineRefusal, pageFile, pageProfile, passOn, refusal, running, turnDown } from "../gate.mjs";

/** A server for one test, and its port. */
async function serving(t, answer) {
  const server = createServer(answer);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return server.address().port;
}

/** A daemon that says back what it was asked, behind the gate; `get` asks the gate for a path as it is written. */
async function gated(t, { base = "", answer } = {}) {
  const asked = [];
  const daemon = await serving(t, (req, res) => {
    asked.push({ url: req.url, authorization: req.headers.authorization, headers: req.headers });
    if (answer) answer(req, res);
    else req.pipe(res);
  });
  const target = { url: new URL(`http://127.0.0.1:${daemon}${base}`), token: "secret" };
  const gate = await serving(t, (req, res) => void passOn(req, res, target, req.url).catch((error) => {
    res.statusCode = 502;
    res.end(error.code);
  }));
  const get = (path, { body, headers, method = body ? "PUT" : "GET" } = {}) =>
    new Promise((resolve, reject) => {
      const sent = request({ host: "127.0.0.1", port: gate, path, method, headers }, async (res) => {
        // Sending the rest of a body nobody reads any more may fail once there is an answer.
        sent.off("error", reject).on("error", () => undefined);
        let text = "";
        try {
          for await (const chunk of res) text += chunk;
        } catch (error) {
          return resolve({ status: res.statusCode, text, broken: error.code });
        }
        // What it sent was taken to its end, also when nobody wanted the rest.
        if (!sent.writableFinished) await once(sent, "finish");
        resolve({ status: res.statusCode, text, headers: res.headers });
      });
      sent.on("error", reject);
      sent.end(body);
    });
  return { asked, get, target };
}

test("a path that names another host still goes to the daemon", async (t) => {
  let elsewhereAsked = 0;
  const elsewhere = await serving(t, (_req, res) => {
    elsewhereAsked += 1;
    res.end("<script>stolen()</script>");
  });
  const { asked, get } = await gated(t);
  const paths = [`//127.0.0.1:${elsewhere}/x`, `/\\127.0.0.1:${elsewhere}/x`, `///127.0.0.1:${elsewhere}/x`, `/@127.0.0.1:${elsewhere}/x`, `http://127.0.0.1:${elsewhere}/x`];
  for (const path of paths) assert.equal((await get(path)).text, "");
  assert.equal(elsewhereAsked, 0);
  assert.deepEqual(asked.map(({ url }) => url), paths);
});

test("the daemon gets the token and the body, and nothing about the browser", async (t) => {
  const { asked, get } = await gated(t);
  const { text } = await get("/daemon/files/uploads.put?name=a%20b", {
    body: "what is in the file",
    headers: { authorization: "Bearer guessed", cookie: "a=b", referer: "http://127.0.0.1:4151/s/1/2", "x-mitt": "1", range: "bytes=0-9" },
  });
  assert.equal(text, "what is in the file");
  const [{ url, authorization, headers }] = asked;
  assert.equal(url, "/daemon/files/uploads.put?name=a%20b");
  assert.equal(authorization, "Bearer secret");
  assert.equal(headers.range, "bytes=0-9");
  for (const name of ["cookie", "referer", "origin", "x-mitt"]) assert.equal(headers[name], undefined, name);
});

test("what the daemon answers is no page of ours, whatever it says", async (t) => {
  const file = { "content-type": "video/mp4", "content-length": "4", "content-range": "bytes 0-3/9", "content-disposition": "inline", "accept-ranges": "bytes", "cache-control": "no-store" };
  const { get } = await gated(t, {
    answer: (req, res) => {
      if (req.url === "/file") res.writeHead(206, { ...file, "content-security-policy": "default-src 'none'" });
      else res.writeHead(200, { "content-type": "text/html", "set-cookie": "session=theirs", "clear-site-data": '"cookies"', location: "https://evil.example" });
      res.end("text");
    },
  });
  const { headers: page } = await get("/page");
  assert.equal(page["content-security-policy"], "sandbox");
  assert.equal(page["x-content-type-options"], "nosniff");
  for (const name of ["set-cookie", "clear-site-data", "location"]) assert.equal(page[name], undefined, name);

  const { status, headers } = await get("/file");
  assert.equal(status, 206);
  for (const [name, value] of Object.entries(file)) assert.equal(headers[name], value, name);
  assert.equal(headers["content-security-policy"], "default-src 'none', sandbox", "both hold");
});

test("a page a session handed over is asked for by its own address, and no other", () => {
  const thread = "0f0e8f0a-1b2c-4d5e-8f90-123456789abc";
  const asked = (host, url) => pageFile({ headers: { host }, url }, 4151);
  const own = `v2-ab12cd34ef56.${thread}.localhost:4151`;
  const file = (path) => `/daemon/files/outputs.page?${new URLSearchParams({ threadId: thread, id: "ab12cd34ef56", version: "2", path })}`;
  assert.equal(asked(own, "/"), file(""));
  assert.equal(asked(own, "/js/my%20app.js?v=1"), file("js/my app.js"));
  assert.equal(asked(own, "//elsewhere/x&threadId=other"), file("elsewhere/x&threadId=other"));
  assert.equal(asked(own, "/%zz"), undefined);
  for (const host of ["localhost:4151", "127.0.0.1:4151", `v0-ab.${thread}.localhost:4151`, `v2-ab.${thread}.x.localhost:4151`, "x.localhost:4151", undefined]) assert.equal(asked(host, "/"), undefined, host);

  assert.ok(isForPage({ headers: { host: own } }, 4151));
  for (const host of ["localhost:4151", "127.0.0.1:4151", "evil.example:4151", `v2-ab.${thread}.localhost:80`, undefined]) assert.ok(!isForPage({ headers: { host } }, 4151), host);
  assert.equal(refusal({ method: "GET", headers: { host: own } }, 4151), "Unknown host.", "it is no way in");
  assert.equal(refusal({ method: "GET", headers: { host: "localhost:4151", origin: `http://${own}` } }, 4151), "Cross-site requests are refused.");
});

test("such a page runs, shown by nobody but Mitt, and away from this computer's servers", async (t) => {
  const daemon = await serving(t, (_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "sandbox", "set-cookie": "a=b" });
    res.end("<h1>Hi</h1>");
  });
  const gate = await serving(t, (req, res) => void passOn(req, res, { url: new URL(`http://127.0.0.1:${daemon}`), token: "secret" }, "/x", running(4151)));
  const { headers } = await fetch(`http://127.0.0.1:${gate}/`);
  const rules = Object.fromEntries(headers.get("content-security-policy").split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)]));
  assert.deepEqual(Object.keys(rules), ["default-src", "form-action", "frame-ancestors"]);
  assert.ok(!rules["default-src"].includes("http:"));
  assert.deepEqual(rules["frame-ancestors"], ["http://127.0.0.1:4151", "http://localhost:4151"]);
  assert.deepEqual([headers.get("content-type"), headers.get("set-cookie")], ["text/html; charset=utf-8", null]);
});

test("a daemon at an address with a path is asked under it", async (t) => {
  const { asked, get } = await gated(t, { base: "/mitt/" });
  await get("/daemon/info?x=1");
  assert.equal(asked[0].url, "/mitt/daemon/info?x=1");
});

test("a stream the daemon breaks off ends for the page too", { timeout: 5_000 }, async (t) => {
  const { get } = await gated(t, {
    answer: (_req, res) => {
      res.write("event: one\n\n");
      setTimeout(() => res.destroy(), 20);
    },
  });
  assert.deepEqual(await get("/events"), { status: 200, text: "event: one\n\n", broken: "ECONNRESET" });
});

test("a file the daemon refuses before it has all of it still gets its answer", { timeout: 5_000 }, async (t) => {
  const { get } = await gated(t, {
    // As the daemon does it: the rest comes in and is let go. Hanging up at once could take the answer with it.
    answer: (req, res) => {
      req.resume();
      res.writeHead(413);
      res.end("too large");
    },
  });
  const { status, text } = await get("/daemon/files/uploads.put", { body: Buffer.alloc(16_000_000) });
  assert.deepEqual({ status, text }, { status: 413, text: "too large" });
});

test("a daemon that hangs up on a file it has begun to answer for leaves that answer as it was", { timeout: 5_000 }, async (t) => {
  const { get } = await gated(t, {
    answer: (req, res) => {
      res.writeHead(413);
      res.write("too large");
      setTimeout(() => req.socket.resetAndDestroy(), 20);
    },
  });
  assert.deepEqual(await get("/daemon/files/uploads.put", { body: Buffer.alloc(16_000_000) }), { status: 413, text: "too large", broken: "ECONNRESET" });
});

test("a daemon nobody answers for is said to be gone", async (t) => {
  const { get, target } = await gated(t);
  target.url = new URL("http://127.0.0.1:1");
  const { status, text } = await get("/daemon/info");
  assert.deepEqual({ status, text }, { status: 502, text: "ECONNREFUSED" });
});

test("only the page itself gets through", () => {
  const from = (headers, method = "GET") => refusal({ method, headers: { host: "127.0.0.1:4151", ...headers } }, 4151);
  assert.equal(from({}), undefined);
  assert.equal(from({ host: "localhost:4151" }), undefined);
  assert.equal(from({ "sec-fetch-site": "same-origin", origin: "http://127.0.0.1:4151", "x-mitt": "1" }, "POST"), undefined);
  assert.equal(from({ "sec-fetch-site": "none" }), undefined, "opened from the address bar");

  assert.match(from({ host: "evil.example" }), /Unknown host/, "a name that was pointed at this computer");
  assert.match(from({ host: undefined }), /Unknown host/);
  assert.match(from({ origin: "https://evil.example" }), /Cross-site/);
  assert.match(from({ origin: "null" }), /Cross-site/, "a sandboxed frame");
  assert.match(from({ "sec-fetch-site": "cross-site" }), /Cross-site/, "a picture, a link or a frame on another page, which has no origin");
  assert.match(from({ "sec-fetch-site": "same-site" }), /Cross-site/, "another server on this computer");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.match(from({}, method), /x-mitt/);
});

test("the daemon is found from its home, and not when it is gone", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "mitt-gate-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  assert.equal(await daemonIn(home), undefined);
  await writeFile(join(home, "daemon.json"), JSON.stringify({ url: "http://127.0.0.1:52011" }));
  assert.equal(await daemonIn(home), undefined, "no token yet");
  await writeFile(join(home, "token"), "secret\n");
  assert.deepEqual(await daemonIn(home), { url: new URL("http://127.0.0.1:52011"), token: "secret" });
});

test("a page isn't called after another computer without the way to it", () => {
  const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url)), "--remote", "farm"], { encoding: "utf8", timeout: 30_000 });
  assert.equal(status, 2);
  assert.match(stderr, /--daemon-home/);
});

test("a request names the profile whose daemon it is for", () => {
  for (const [url, profile, path] of [
    ["/api/mitt", FIRST_PROFILE, "/"],
    ["/api/mitt/daemon", FIRST_PROFILE, "/daemon"],
    ["/api/p/work/mitt/daemon/app/profiles.list", "work", "/daemon/app/profiles.list"],
    ["/api/p/my-shop-2/mitt", "my-shop-2", "/"],
  ])
    assert.deepEqual(forDaemon(url), { profile, path }, url);
  for (const url of ["/", "/mitt", "/api/web", "/api/mittens", "/api/p/work", "/api/p/work/other", "/api/p/../mitt/daemon", "/api/p/%2e%2e/mitt/daemon", "/api/p/Work/mitt", "/api/p/-work/mitt", "/api/p/work/../../mitt", `/api/p/${"a".repeat(33)}/mitt`]) assert.equal(forDaemon(url), undefined, url);
});

test("a page that a session of another profile made says whose it is", () => {
  const asked = (host) => ({ headers: { host }, url: "/" });
  const thread = "0b0f6f7e-31c7-4ce6-9e07-1c1b2f8f1a11";
  assert.equal(pageProfile(asked(`v2-ab.${thread}.localhost:4151`), 4151), FIRST_PROFILE);
  assert.equal(pageProfile(asked(`v2-ab.${thread}.p-work.localhost:4151`), 4151), "work");
  assert.equal(pageFile(asked(`v2-ab.${thread}.p-work.localhost:4151`), 4151), pageFile(asked(`v2-ab.${thread}.localhost:4151`), 4151));
  assert.equal(pageFile(asked(`v2-ab.${thread}.p-Work.localhost:4151`), 4151), undefined);
  assert.equal(pageFile(asked(`v2-ab.${thread}.work.localhost:4151`), 4151), undefined);
});

test("only a call has a connection that stays open, and only from the page itself", () => {
  assert.deepEqual(lineFor("/api/mitt/voice/conversation_1-a"), { profile: FIRST_PROFILE, path: "/daemon/app/line/voice/conversation_1-a" });
  assert.deepEqual(lineFor("/api/p/work/mitt/voice/a"), { profile: "work", path: "/daemon/app/line/voice/a" });
  for (const url of ["/api/mitt/daemon/hands?root=/", "/api/mitt/voice/", "/api/mitt/voice/a/../../hands", "/api/mitt/voice/a?b=c", "/voice/a", "/_next/webpack-hmr"]) assert.equal(lineFor(url), undefined, url);
  const asked = (headers) => lineRefusal({ method: "GET", headers: { host: "127.0.0.1:4151", ...headers } }, 4151);
  assert.equal(asked({ origin: "http://127.0.0.1:4151" }), undefined);
  assert.match(asked({ origin: "https://evil.example" }), /Cross-site/);
  assert.match(asked({ origin: "http://127.0.0.1:4152" }), /Cross-site/);
  assert.match(asked({ origin: "http://127.0.0.1:4151", host: "evil.example" }), /Unknown host/);
  assert.match(asked({}), /Only Mitt's page/);
});

test("a connection that stays open goes both ways, with the token for the daemon alone", async (t) => {
  let asked;
  const daemon = createServer((_req, res) => res.writeHead(404).end());
  daemon.on("upgrade", (req, socket) => {
    asked = { url: req.url, headers: req.headers };
    if (req.url.endsWith("/refused")) return void turnDown(socket, 404, "No such call");
    socket.on("error", () => {});
    socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: theirs\r\nset-cookie: a=b\r\n\r\nhello ");
    socket.pipe(socket);
  });
  const gate = createServer();
  for (const server of [daemon, gate]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
  }
  // As one on another computer may be, behind an address with a path.
  const target = { url: new URL(`http://127.0.0.1:${daemon.address().port}/farm/`), token: "secret" };
  gate.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    joinOn(req, socket, head, target, req.url).catch((error) => turnDown(socket, 502, error.message));
  });
  const ask = async (path) => {
    const socket = connect(gate.address().port, "127.0.0.1");
    let got = "";
    socket.on("data", (piece) => (got += piece));
    socket.write(`GET ${path} HTTP/1.1\r\nhost: page\r\ncookie: mine=1\r\norigin: http://page\r\nauthorization: Bearer guessed\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-key: k\r\n\r\nearly `);
    return { socket, until: async (text) => {
      for (const deadline = Date.now() + 5_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 10))) if (got.includes(text)) return got;
      return assert.fail(`No "${text}" in ${got}`);
    } };
  };
  const line = await ask("/voice/a");
  line.socket.write("later");
  const got = await line.until("later");
  assert.match(got, /^HTTP\/1\.1 101 [^]*sec-websocket-accept: theirs\r\n\r\nhello early later$/);
  assert.doesNotMatch(got, /set-cookie/);
  assert.equal(asked.url, "/farm/voice/a");
  assert.equal(asked.headers.authorization, "Bearer secret");
  assert.equal(asked.headers["sec-websocket-key"], "k");
  for (const name of ["cookie", "origin"]) assert.equal(asked.headers[name], undefined, name);
  line.socket.destroy();
  for (let left = 200, open = 1; open > 0; left--) {
    assert.ok(left > 0, "the daemon's end was left open");
    await new Promise((resolve) => setTimeout(resolve, 10));
    open = await new Promise((resolve) => daemon.getConnections((_error, count) => resolve(count)));
  }
  assert.match(await (await ask("/refused")).until("}"), /^HTTP\/1\.1 502 [^]*The daemon answered 404/);
});
