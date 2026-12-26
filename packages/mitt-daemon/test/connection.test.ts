import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, test, type TestContext } from "node:test";
import { DaemonClient, DaemonError, UnreachableError } from "../src/client/index.js";

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

/** A server that stands where a daemon should, and what it was asked. */
async function serve(t: TestContext, answer: Answer): Promise<{ readonly url: string; readonly asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url} ${request.headers.authorization ?? "no token"}`);
    answer(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

const json = (value: unknown): Answer => (_request, response) => void response.setHeader("content-type", "application/json").end(JSON.stringify(value));
const says = (words: RegExp, kind: typeof DaemonError | typeof UnreachableError = DaemonError) => (error: unknown) => {
  assert.ok(error instanceof kind, String(error));
  assert.match(error.message, words);
  return true;
};

test("a daemon served under a path is asked below it, for its own routes and Foundry's", async (t) => {
  const { url, asked } = await serve(t, json({}));
  const client = new DaemonClient(`${url}/mitt/`, "secret");
  assert.equal(client.url, `${url}/mitt`);
  await client.info();
  await client.file("outputs.file", { id: "a/b", version: 2, name: undefined });
  await client.foundry.approvals({ status: "pending" });
  await client.state("//elsewhere.example/x", { wait: 5, known: ["a", "b"] });
  assert.equal(await client.healthy(), true);
  assert.deepEqual(asked, [
    "GET /mitt/daemon/info Bearer secret",
    "GET /mitt/daemon/files/outputs.file?id=a%2Fb&version=2 Bearer secret",
    "GET /mitt/api/approvals?status=pending Bearer secret",
    "GET /mitt/daemon/threads/%2F%2Felsewhere.example%2Fx/state?wait=5&known=a%2Cb Bearer secret",
    "GET /mitt/health no token",
  ]);
});

test("a redirect is never followed, so the token stays where it belongs", async (t) => {
  const elsewhere = await serve(t, json({ app: "Mitt" }));
  for (const status of [301, 302, 303, 307, 308]) {
    const { url } = await serve(t, (_request, response) => void response.writeHead(status, { location: `${elsewhere.url}/daemon/info` }).end());
    const client = new DaemonClient(url, "secret");
    const refused = says(new RegExp(`answers ${status}, which leads to another one`));
    await assert.rejects(client.info(), refused);
    await assert.rejects(client.file("files.raw", {}), refused);
    await assert.rejects(client.upload("uploads.put", {}, new Uint8Array(3)), refused);
    await assert.rejects(client.foundry.approvals(), refused);
    await assert.rejects(client.runEvents("run")[Symbol.asyncIterator]().next(), refused);
    assert.equal(await client.healthy(), false);
  }
  assert.deepEqual(elsewhere.asked, []);
});

describe("what answers in a daemon's place", () => {
  test("a page isn't an answer", async (t) => {
    const { url } = await serve(t, (_request, response) => void response.setHeader("content-type", "text/html").end("<h1>Welcome</h1>"));
    await assert.rejects(new DaemonClient(url, "secret").info(), says(/isn't a daemon: it didn't send JSON/));
  });

  test("an error is told in the daemon's words, or as the status it came with", async (t) => {
    const answers: Array<[number, string]> = [
      [401, JSON.stringify({ error: "Unauthorized." })],
      [502, "<h1>Bad gateway</h1>"],
      [500, "null"],
      [500, JSON.stringify({ error: { code: 7 } })],
      [400, JSON.stringify({ error: `\u001b]0;gotcha\u0007${"long ".repeat(1_000)}` })],
    ];
    const { url } = await serve(t, (_request, response) => {
      const [status, body] = answers.shift()!;
      response.writeHead(status).end(body);
    });
    const client = new DaemonClient(url, "secret");
    await assert.rejects(client.info(), says(/^Unauthorized\.$/));
    await assert.rejects(client.info(), says(/^502 Bad Gateway$/));
    await assert.rejects(client.info(), says(/^500 Internal Server Error$/));
    await assert.rejects(client.info(), says(/^500 Internal Server Error$/));
    await assert.rejects(client.info(), (error: Error) => {
      assert.ok(error.message.startsWith("]0;gotchalong long"), "nothing in it does anything to a terminal");
      assert.equal(error.message.length, 2_000);
      return true;
    });
  });
});

describe("a daemon that can't be reached", () => {
  test("says so, and that nothing was sent", async (t) => {
    const { url } = await serve(t, json({}));
    const { port } = new URL(url);
    const gone = createServer();
    await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
    const free = (gone.address() as AddressInfo).port;
    await new Promise((resolve) => gone.close(resolve));
    assert.notEqual(String(free), port);
    const unsent = (why: RegExp) => (error: unknown) => says(why, UnreachableError)(error) && !(error as UnreachableError).sent;
    await assert.rejects(new DaemonClient(`http://127.0.0.1:${free}`, "secret").info(), unsent(/nothing listens there/));
    await assert.rejects(new DaemonClient("http://127.0.0.1:4190", "secret").info(), unsent(/refuse its port/), "no request ever goes to it");
  });

  test("a connection that breaks may have delivered the request, also halfway through the answer", async (t) => {
    const half: Answer[] = [
      (request) => void request.socket.destroy(),
      (request, response) => {
        response.writeHead(200, { "content-length": "100" }).write("{");
        setTimeout(() => request.socket.destroy(), 20);
      },
    ];
    const { url } = await serve(t, (request, response) => half.shift()!(request, response));
    const client = new DaemonClient(url, "secret");
    const broken = (error: unknown) => says(/can't be reached/, UnreachableError)(error) && (error as UnreachableError).sent;
    await assert.rejects(client.info(), broken);
    await assert.rejects(client.info(), broken);
  });

  test("one that never answers is given up on when the client has a limit, but not a file", async (t) => {
    const { url } = await serve(t, (request, response) => {
      if (request.url!.startsWith("/daemon/files/")) setTimeout(() => response.end("whole"), 120);
    });
    const client = new DaemonClient(url, "secret", { timeoutMs: 40 });
    const slow = (error: unknown) => says(/takes too long to answer/, UnreachableError)(error) && (error as UnreachableError).sent;
    await assert.rejects(client.info(), slow);
    await assert.rejects(client.foundry.approvals(), slow);
    await assert.rejects(client.info(new AbortController().signal), slow, "whether or not its caller may give up too");
    assert.equal(await (await client.file("outputs.file", {})).text(), "whole");
  });

  test("a run's events go on where they were cut off, and end with the run", async (t) => {
    const event = (sequence: number, type: string) => `id: ${sequence}\ndata: ${JSON.stringify({ sequence, type })}\n\n`;
    const parts: Array<(response: ServerResponse) => void> = [
      (response) => void response.write(`: hello\n\n${event(3, "run.started")}${event(4, "agent.text_delta")}id: 5\ndata: {"sequ`, () => response.destroy()),
      // A proxy that has had enough ends it as if it were whole.
      (response) => void response.end(event(5, "agent.text_delta")),
      (response) => void response.write(event(6, "run.completed")),
    ];
    const { url, asked } = await serve(t, (_request, response) => parts.shift()!(response.writeHead(200, { "content-type": "text/event-stream" })));
    const seen: number[] = [];
    for await (const { sequence } of new DaemonClient(url, "secret").runEvents("a/b")) seen.push(sequence);
    assert.deepEqual(seen, [3, 4, 5, 6]);
    assert.deepEqual(asked, ["", "?after=4", "?after=5"].map((from) => `GET /v1/runs/a%2Fb/events${from} Bearer secret`));
  });

  test("events that can't be reached any more are an error, and rubbish is one at once", async (t) => {
    const gone = await serve(t, (request) => void request.socket.destroy());
    await assert.rejects(new DaemonClient(gone.url, "secret").runEvents("run").next(), says(/closed the connection/, UnreachableError));
    assert.equal(gone.asked.length, 5);
    const rubbish = await serve(t, (_request, response) => void response.end("data: <h1>\n\n"));
    await assert.rejects(new DaemonClient(rubbish.url, "secret").runEvents("run").next(), says(/didn't send JSON/));
    assert.equal(rubbish.asked.length, 1);
  });

  test("whoever stops waiting gets their own reason back", async (t) => {
    const { url } = await serve(t, () => undefined);
    await assert.rejects(new DaemonClient(url, "secret").state("x", { signal: AbortSignal.timeout(30) }), { name: "TimeoutError" });
  });
});
