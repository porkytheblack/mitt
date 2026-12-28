import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer as createWebServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders, type RequestListener } from "node:http";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { thisComputer, type Process } from "../src/computer/index.js";
import { gatewayCommand, gatewayEnv, openGateway, type GatewayOptions } from "../src/gateway/index.js";
import { sharedResolver } from "../src/gateway/names.js";
import type { Resolver } from "../src/hosts.js";
import { hello, Line } from "../src/line/line.mjs";

/*
 * Both ends of a gateway on this computer. No test leaves it: names lead
 * where this table says, and what looks public is only ever refused.
 */
const ADDRESSES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "shop.test": ["127.0.0.1"],
  "docs.shop.test": ["127.0.0.1"],
  "intranet.test": ["10.0.0.5"],
};

const resolve: Resolver = async (host) => {
  const found = ADDRESSES[host];
  if (!found) throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
  return found.map((address) => ({ address, family: 4 }));
};

async function gateway(t: TestContext, options: Partial<GatewayOptions> = {}, port = 0) {
  const [command, ...args] = gatewayCommand(port);
  const inside = await thisComputer.start(command!, args, { input: true });
  const open = await openGateway(inside, { hosts: async () => ["shop.test"], resolve, ...options });
  t.after(() => open.close());
  return { ...open, inside };
}

async function listening(t: TestContext, server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
}

/** A server out there, and the connections it got. */
async function serving(t: TestContext, answer: (socket: Socket) => void = () => undefined) {
  const connections: Socket[] = [];
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    connections.push(socket);
    socket.on("error", () => undefined);
    answer(socket);
  });
  t.after(() => connections.forEach((socket) => socket.destroy()));
  return { port: await listening(t, server), connections };
}

/** Asks for a connection as a program does, and returns what was said to that. */
async function dial(proxy: number, target: string): Promise<{ readonly status: string; readonly socket: Socket }> {
  const socket = connect({ port: proxy, host: "127.0.0.1", allowHalfOpen: true });
  socket.on("error", () => undefined); // Who waits for something on it hears of it.
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  let said = Buffer.alloc(0);
  while (!said.includes("\r\n\r\n")) {
    const part = socket.read() as Buffer | null;
    if (part) said = Buffer.concat([said, part]);
    else await once(socket, "readable");
  }
  const end = said.indexOf("\r\n\r\n") + 4;
  if (said.length > end) socket.unshift(said.subarray(end));
  return { status: said.toString("utf8", 0, said.indexOf("\r\n")), socket };
}

/** All that comes in until the other end stops talking. */
async function heard(socket: Socket): Promise<Buffer> {
  const parts: Buffer[] = [];
  socket.on("data", (part: Buffer) => parts.push(part));
  await once(socket, "end");
  return Buffer.concat(parts);
}

async function refusal(proxy: number, target: string): Promise<string> {
  const { status, socket } = await dial(proxy, target);
  const text = await heard(socket);
  socket.end();
  await once(socket, "close");
  assert.match(status, /^HTTP\/1\.1 [45]\d\d /);
  return `${status.split(" ")[1]} ${text.toString("utf8").trim()}`;
}

/** Until something holds: it is up to other programs when. */
async function until(what: string, holds: () => boolean): Promise<void> {
  for (const limit = Date.now() + 20_000; !holds(); await pause(20)) assert.ok(Date.now() < limit, `waited too long until ${what}`);
}

test("a program reaches a host that is listed, and what both say arrives whole", async (t) => {
  const { port } = await gateway(t);
  const server = await serving(t, async (socket) => socket.end(await heard(socket)));
  const bytes = randomBytes(20 * 1024 * 1024);
  const { status, socket } = await dial(port, `shop.test:${server.port}`);
  assert.equal(status, "HTTP/1.1 200 Connection established");
  socket.end(bytes);
  assert.ok((await heard(socket)).equals(bytes));
  await until("the connection was over out there", () => server.connections[0]!.destroyed);
});

test("what a program says right behind its question isn't lost", async (t) => {
  const { port } = await gateway(t);
  const server = await serving(t, async (socket) => socket.end(`heard ${await heard(socket)}`));
  const socket = connect({ port, host: "127.0.0.1", allowHalfOpen: true });
  socket.end(`CONNECT shop.test:${server.port} HTTP/1.1\r\n\r\nin a hurry`);
  assert.match(String(await heard(socket)), /^HTTP\/1\.1 200 [^\r]*\r\n\r\nheard in a hurry$/);
});

test("a host may stop talking first and still listen", async (t) => {
  const { port } = await gateway(t);
  let last: Promise<Buffer> | undefined;
  const server = await serving(t, (socket) => {
    last = heard(socket);
    socket.end("that is all from me");
  });
  const { socket } = await dial(port, `shop.test:${server.port}`);
  assert.equal(String(await heard(socket)), "that is all from me");
  const bytes = randomBytes(1024 * 1024);
  socket.end(bytes);
  assert.ok((await last!).equals(bytes));
});

test("a connection that breaks on one side breaks on the other", async (t) => {
  const { port } = await gateway(t);
  const breaking = await serving(t, (socket) => void socket.once("data", () => socket.resetAndDestroy()));
  const first = await dial(port, `shop.test:${breaking.port}`);
  const broken = assert.rejects(heard(first.socket), /ECONNRESET/);
  first.socket.write("anything");
  await broken;

  const server = await serving(t);
  const second = await dial(port, `shop.test:${server.port}`);
  await until("it arrived", () => server.connections.length === 1);
  const brokenThere = assert.rejects(heard(server.connections[0]!), /ECONNRESET/);
  second.socket.resetAndDestroy();
  await brokenThere;
});

test("a program that hangs up ends what a host goes on telling it", async (t) => {
  const { port } = await gateway(t);
  const server = await serving(t, (socket) => {
    const telling = setInterval(() => socket.write("and another thing "), 5);
    socket.on("close", () => clearInterval(telling));
  });
  const { socket } = await dial(port, `shop.test:${server.port}`);
  await once(socket, "readable");
  socket.destroy();
  await until("the host was cut off", () => server.connections[0]!.destroyed);
});

test("who doesn't take what comes holds up the host, and nobody else", async (t) => {
  const { port } = await gateway(t);
  let told = 0;
  const server = await serving(t, (socket) => {
    const piece = Buffer.alloc(64 * 1024);
    const tell = () => {
      while (!socket.destroyed) {
        told += piece.length;
        if (!socket.write(piece)) return void socket.once("drain", tell);
      }
    };
    tell();
  });
  const { socket } = await dial(port, `shop.test:${server.port}`);
  let before = -1;
  while (told !== before) {
    before = told;
    await pause(300);
  }
  assert.ok(told < 24 * 1024 * 1024, `${told} bytes are on their way to nobody`);

  const quick = await serving(t, (other) => void other.end("here"));
  assert.equal(String(await heard((await dial(port, `shop.test:${quick.port}`)).socket)), "here");
  socket.resume();
  await until("it goes on", () => told > before);
  socket.destroy();
});

test("what may not be reached says why", async (t) => {
  const { port } = await gateway(t, { hosts: async () => ["shop.test", "*.shop.test", "*.nip.test"] });
  const server = await serving(t);
  assert.equal(await refusal(port, "example.com:443"), "403 example.com isn't among the hosts that may be reached from here.");
  // Only a host that is listed by name may be on this computer or its networks.
  assert.equal(await refusal(port, `docs.shop.test:${server.port}`), "403 Only public addresses are reached from here, and docs.shop.test resolves to 127.0.0.1, a loopback address.");
  assert.equal(await refusal(port, "shop.test:22"), "403 Only the ports 80, 443 and those from 1024 up are reached from here, not 22.");
  assert.equal(await refusal(port, "nowhere.nip.test:443"), "502 Could not resolve nowhere.nip.test (ENOTFOUND).");
  for (const nothing of [":80", "shop.test:0", "shop.test:70000", "a%20b:80", "http://shop.test/:80"]) assert.equal(await refusal(port, nothing), "403 That is no host and port.", nothing);
  assert.equal(server.connections.length, 0);
});

test("all of the web is what is public", async (t) => {
  const { port } = await gateway(t, { hosts: async () => ["*"] });
  assert.match(await refusal(port, "intranet.test:443"), /^403 .*intranet\.test resolves to 10\.0\.0\.5, a private network address/);
  assert.match(await refusal(port, "127.0.0.1:4141"), /^403 .*127\.0\.0\.1, a loopback address/);
  assert.match(await refusal(port, "[::1]:4141"), /^403 .*::1, a loopback address/);
  assert.match(await refusal(port, "2130706433:4141"), /^403 .*127\.0\.0\.1, a loopback address/);
  assert.match(await refusal(port, "169.254.169.254:80"), /^403 .*169\.254\.169\.254, a link-local address/);
});

test("a host that isn't there says so", async (t) => {
  const { port } = await gateway(t);
  const gone = createServer();
  const taken = await listening(t, gone);
  await new Promise((closed) => gone.close(closed));
  assert.equal(await refusal(port, `shop.test:${taken}`), `502 connect ECONNREFUSED 127.0.0.1:${taken}`);
});

test("the list is asked for every connection, and what is wrong with it stays at home", async (t) => {
  let hosts: () => Promise<string[]> = async () => [];
  const { port } = await gateway(t, { hosts: () => hosts() });
  const server = await serving(t, (socket) => void socket.end("here"));
  assert.equal(await refusal(port, `shop.test:${server.port}`), "403 No host may be reached from here.");
  hosts = async () => ["shop.test"];
  assert.equal(String(await heard((await dial(port, `shop.test:${server.port}`)).socket)), "here");
  hosts = async () => {
    throw new SyntaxError(`Unexpected token in "apiKey": "a secret"`);
  };
  assert.equal(await refusal(port, `shop.test:${server.port}`), "502 Which hosts may be reached from here can't be read at the moment.");
});

test("there are only so many connections at once", async (t) => {
  const { port } = await gateway(t, { atOnce: 2 });
  const server = await serving(t);
  const [first] = await Promise.all([dial(port, `shop.test:${server.port}`), dial(port, `shop.test:${server.port}`)]);
  assert.equal(await refusal(port, `shop.test:${server.port}`), "502 More than 2 connections at once are too many.");
  first!.socket.destroy();
  server.connections.forEach((socket) => socket.on("end", () => socket.end()).resume());
  await until("one is over", () => server.connections.some((socket) => socket.destroyed));
  const third = await dial(port, `shop.test:${server.port}`);
  assert.match(third.status, / 200 /);
  third.socket.destroy();
});

test("a gateway that is lost takes its connections with it", async (t) => {
  const server = await serving(t);
  for (const lose of [({ close }) => close(), ({ inside }) => inside.stop()] as ((open: Awaited<ReturnType<typeof gateway>>) => void)[]) {
    const open = await gateway(t);
    const { socket } = await dial(open.port, `shop.test:${server.port}`);
    socket.on("error", () => undefined);
    const there = server.connections.at(-1)!;
    lose(open);
    assert.match((await open.lost).message, /closed|ended/);
    await until("the connection was over out there", () => there.destroyed || there.readableEnded || there.errored !== null);
    await open.inside.exited;
    await until("it was over in here", () => socket.destroyed || socket.readableEnded);
  }
});

test("no more is taken from there than a connection takes", async () => {
  const stdout = new PassThrough();
  const inside: Process = { stdin: new PassThrough(), stdout, stderr: new PassThrough(), exited: Promise.resolve({ code: 0, signal: null, leftRunning: false }), stop: () => undefined };
  const opening = openGateway(inside, { hosts: async () => [], resolve });
  stdout.write(hello({ port: 1 }));
  const { lost } = await opening;
  const line = new Line(stdout, { side: "away", opened: () => undefined });
  line.open({ host: "shop.test", port: 443, more: "x".repeat(200_000) });
  assert.match((await lost).message, /doesn't keep to the rules/);
});

test("a port that is only just being left is waited for", async (t) => {
  const before = createServer();
  const port = await listening(t, before);
  setTimeout(() => before.close(), 300);
  assert.equal((await gateway(t, {}, port)).port, port);
});

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** A request that isn't encrypted, which a program hands to its proxy whole. */
async function ask(proxy: number, url: string, { method = "GET", headers = {}, body }: { method?: string; headers?: OutgoingHttpHeaders; body?: ReadonlyArray<string> } = {}): Promise<Answer> {
  const asking = request({ host: "127.0.0.1", port: proxy, path: url, method, headers });
  for (const part of body ?? []) asking.write(part);
  asking.end();
  const [response] = (await once(asking, "response")) as [import("node:http").IncomingMessage];
  let text = "";
  for await (const part of response.setEncoding("utf8")) text += part;
  return { status: response.statusCode!, headers: response.headers, body: text };
}

async function web(t: TestContext, answer: RequestListener) {
  const server = createWebServer(answer);
  let connections = 0;
  server.on("connection", () => connections++);
  t.after(() => server.closeAllConnections());
  return { port: await listening(t, server), connections: () => connections };
}

test("a request that isn't encrypted goes out as it came", async (t) => {
  const { port } = await gateway(t);
  const site = await web(t, async (asked, response) => {
    let body = "";
    for await (const part of asked.setEncoding("utf8")) body += part;
    response.writeHead(201, "Made", { "set-cookie": ["a=1", "b=2"], "x-kept": "yes", connection: "keep-alive", "content-type": "application/json" });
    response.end(JSON.stringify({ method: asked.method, url: asked.url, headers: asked.headers, body }));
  });
  const headers = { host: "someone.else", "x-mine": "yes", "proxy-connection": "keep-alive", "proxy-authorization": "Basic bm9ib2R5" };
  const { status, headers: got, body } = await ask(port, `http://shop.test:${site.port}/a%20path?x=1&y=2`, { method: "POST", headers, body: ["one ", "two"] });
  assert.equal(status, 201);
  assert.deepEqual([got["set-cookie"], got["x-kept"]], [["a=1", "b=2"], "yes"]);
  const seen = JSON.parse(body) as { method: string; url: string; headers: Record<string, string>; body: string };
  assert.deepEqual([seen.method, seen.url, seen.body, seen.headers["x-mine"], seen.headers.host], ["POST", "/a%20path?x=1&y=2", "one two", "yes", `shop.test:${site.port}`]);
  for (const name of ["proxy-connection", "proxy-authorization"]) assert.ok(!(name in seen.headers), name);

  const removed = JSON.parse((await ask(port, `http://shop.test:${site.port}?all`, { method: "DELETE", headers: { "transfer-encoding": "chunked" }, body: ["these"] })).body) as typeof seen;
  assert.deepEqual([removed.method, removed.url, removed.body], ["DELETE", "/?all", "these"]);
  assert.equal((await ask(port, `http://shop.test:${site.port}/`, { method: "HEAD" })).body, "");
  assert.equal(site.connections(), 1);
});

test("a request that isn't encrypted hears why it can't go out", async (t) => {
  const { port } = await gateway(t);
  const { status, body } = await ask(port, "http://example.com/");
  assert.deepEqual([status, body], [403, "example.com isn't among the hosts that may be reached from here.\n"]);
  for (const url of ["/", "https://shop.test/", "ftp://shop.test/"]) assert.match((await ask(port, url)).body, /a proxy, which programs find in HTTP_PROXY/, url);

  const cut = await web(t, (_asked, response) => {
    response.writeHead(200, { "content-length": 1000 });
    response.write("the first of", () => response.socket!.resetAndDestroy());
  });
  await assert.rejects(ask(port, `http://shop.test:${cut.port}/`), /aborted|ECONNRESET/);
});

test("programs find the way in their environment, and this computer's own servers without it", async (t) => {
  const site = await web(t, (asked, response) => void response.end(`${asked.headers.host} ${asked.url}`));
  const { port } = await gateway(t);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, ...gatewayEnv(port, ["box-1234"]) };
  const curl = async (...args: string[]) => (await promisify(execFile)("curl", ["--silent", "--show-error", "--max-time", "20", ...args], { env })).stdout;
  assert.equal(await curl(`http://shop.test:${site.port}/plain`), `shop.test:${site.port} /plain`);
  assert.equal(await curl("--proxytunnel", `http://shop.test:${site.port}/tunnel`), `shop.test:${site.port} /tunnel`);
  for (const here of ["localhost", "0.0.0.0"]) assert.equal(await curl(`http://${here}:${site.port}/near`), `${here}:${site.port} /near`);
  await assert.rejects(curl("https://example.com/"), /403/);
  assert.match(env.NO_PROXY!, /(^|,)box-1234(,|$)/);
});

test("a gateway is short enough to be started anywhere", () => {
  // Linux takes no argument longer than 128 KB.
  for (const argument of gatewayCommand(3128)) assert.ok(argument.length < 100_000, `${argument.length}`);
});

test("names are looked up a few at a time, each once, and an answer holds for a moment", async () => {
  const asked: string[] = [];
  let running = 0;
  let most = 0;
  const names = sharedResolver(
    async (host) => {
      asked.push(host);
      most = Math.max(most, ++running);
      await pause(20);
      running--;
      if (host === "nowhere.test") throw new Error("no such name");
      return [{ address: "127.0.0.1", family: 4 }];
    },
    { atOnce: 2, keptMs: 200 },
  );
  await Promise.all(["a", "b", "c", "a", "d", "b"].map(names));
  assert.deepEqual([asked, most], [["a", "b", "c", "d"], 2]);
  await names("a");
  assert.equal(asked.length, 4);
  for (let time = 0; time < 2; time++) await assert.rejects(names("nowhere.test"), /no such name/);
  assert.equal(asked.length, 6);
  await pause(300);
  await names("a");
  assert.equal(asked.length, 7);
});
