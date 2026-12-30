import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { AppLine, EndedLine } from "../src/app-line.js";
import { NotFoundError } from "../src/errors.js";
import { serveLines, type Lines } from "../src/upgrades.js";

const TOKEN = "the-token";
const portOf = (server: Server) => (server.address() as AddressInfo).port;
const listening = async (server: Server) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
};

/** What the app has listening: it takes a connection and says back what it hears. */
let there: Server;
let asked: { url?: string; headers: IncomingHttpHeaders } | undefined;
let daemon: Server;
let lines: Lines;

before(async () => {
  there = await listening(createServer());
  there.on("upgrade", (request, socket) => {
    asked = { url: request.url, headers: request.headers };
    socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: theirs\r\n\r\n");
    socket.pipe(socket);
    socket.on("error", () => undefined);
  });
  const line = async (path: string): Promise<AppLine | EndedLine> => {
    if (path === "/on") return { port: portOf(there), path: "/inside", headers: { "x-secret": "s" } };
    if (path === "/gone") return { port: 1, path: "/" };
    if (path === "/over") return { ended: "hung up", messages: ["Hello", "é".repeat(100)] };
    throw new NotFoundError("There is no such line.");
  };
  daemon = await listening(createServer());
  lines = serveLines(daemon, { plugins: {} as never, app: { line } }, TOKEN);
});
after(async () => {
  await lines.close();
  for (const server of [there, daemon]) server.close();
});

/** Asks for a line as a browser would, and answers the connection. */
function ask(path: string, { token = TOKEN, upgrade = "websocket" }: { readonly token?: string; readonly upgrade?: string } = {}) {
  const socket = connect(portOf(daemon), "127.0.0.1");
  socket.on("error", () => undefined);
  let got = Buffer.alloc(0);
  socket.on("data", (piece: Buffer) => (got = Buffer.concat([got, piece])));
  socket.write(`GET /daemon/app/line${path} HTTP/1.1\r\nhost: daemon\r\nauthorization: Bearer ${token}\r\ncookie: a=b\r\nconnection: Upgrade\r\nupgrade: ${upgrade}\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\nsec-websocket-version: 13\r\n\r\n`);
  return {
    socket,
    got: () => got,
    async until(text: string): Promise<string> {
      for (const deadline = Date.now() + 5_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 10))) if (got.includes(text)) return got.toString();
      return assert.fail(`No "${text}" in ${got.toString()}`);
    },
  };
}

describe("a connection that stays open", () => {
  test("leads to what the app has listening, both ways, without the token", async () => {
    const line = ask("/on");
    assert.match(await line.until("theirs\r\n\r\n"), /^HTTP\/1\.1 101 /);
    assert.equal(asked?.url, "/inside");
    assert.equal(asked?.headers["x-secret"], "s");
    assert.equal(asked?.headers["sec-websocket-version"], "13");
    assert.equal(asked?.headers.authorization, undefined);
    assert.equal(asked?.headers.cookie, undefined);
    line.socket.write("said");
    await line.until("theirs\r\n\r\nsaid");
    const [end] = await Promise.all([new Promise<number>((resolve) => there.getConnections((_error, count) => resolve(count)))]);
    assert.equal(end, 1);
    line.socket.destroy();
    for (let count = 1, left = 100; count > 0; left--) {
      assert.ok(left > 0, "the other end was left open");
      await new Promise((resolve) => setTimeout(resolve, 10));
      count = await new Promise<number>((resolve) => there.getConnections((_error, open) => resolve(open)));
    }
  });

  test("says why it is over to one that comes late", async () => {
    const line = ask("/over");
    await once(line.socket, "end");
    const got = line.got();
    const answer = got.subarray(0, got.indexOf("\r\n\r\n") + 4);
    // The example of RFC 6455.
    assert.match(answer.toString(), /^HTTP\/1\.1 101 [^]*sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
    const long = Buffer.from("é".repeat(100));
    assert.deepEqual(got.subarray(answer.length), Buffer.concat([Buffer.from([0x81, 5]), Buffer.from("Hello"), Buffer.from([0x81, 126, 0, 200]), long, Buffer.from([0x88, 9, 3, 232]), Buffer.from("hung up")]));
  });

  test("is refused without the token, where there is nothing, and when nobody is there any more", async () => {
    for (const [path, options, status] of [["/on", { token: "another" }, 401], ["/none", {}, 404], ["/gone", {}, 404], ["/over", { upgrade: "other" }, 404]] as const) {
      const line = ask(path, options);
      await once(line.socket, "end");
      assert.match(line.got().toString(), new RegExp(`^HTTP/1\\.1 ${status} `), path);
    }
  });

  test("ends with the daemon", async () => {
    const line = ask("/on");
    await line.until("theirs");
    const over = once(line.socket, "close");
    await lines.close();
    await over;
    const late = ask("/on");
    await once(late.socket, "end");
    assert.match(late.got().toString(), /^HTTP\/1\.1 503 /);
  });
});
