import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { Message, Tool, ToolResultData } from "glove-core";
import type { Output } from "mitt-daemon/plugins/outputs";
import { wasFound } from "../agents/partner/pictures.js";
import type { PartnerContext } from "../agents/partner/run-context.js";
import { showing } from "../agents/partner/terminals.js";
import { knownKits } from "../src/partner/kits.js";

/* What the person's agent puts before them besides words: pictures, which are got before they are shown, and charts. */

const home = await mkdtemp(join(tmpdir(), "mitt-shows-"));
process.env.MITT_HOME = home;
const { readKeptImage } = await import("../src/state/images.js");
const { OPEN_TERMINAL_TOOL, PICTURES_HOST } = await import("../src/protocol.js");

/** The smallest PNG there is. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let served = 0;
const server = createServer(({ url }, response) => {
  served++;
  if (url === "/page.html") return void response.writeHead(200, { "content-type": "image/png" }).end("<h1>No picture</h1>");
  if (url === "/gone.png") return void response.writeHead(404).end();
  response.writeHead(200, { "content-type": "application/octet-stream" }).end(PNG);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(async () => {
  server.close();
  await rm(home, { recursive: true, force: true });
});
const site = `http://localhost:${(server.address() as AddressInfo).port}`;

const read = (tool: string, input: object, data: string, status = "success"): Message[] =>
  [
    { sender: "agent", text: "", tool_calls: [{ tool_name: tool, input_args: input, id: "c", uid: "u" }] },
    { sender: "user", text: "", tool_results: [{ tool_name: tool, call_id: "c", call_uid: "u", result: { status, data } }] },
  ] as Message[];

/** What came to Glove's tool, and what the model is told, when it opens `input`. */
async function open(input: object, { messages = [] as Message[], allow = ["localhost"], schema = {} } = {}) {
  let came: Record<string, unknown> | undefined;
  const glove = {
    name: OPEN_TERMINAL_TOOL, description: "Open one.", jsonSchema: schema,
    run: async (given: unknown): Promise<ToolResultData> => ((came = given as Record<string, unknown>), { status: "success", data: "It is open." }),
  } as unknown as Tool<unknown>;
  const chart = { id: "r1", name: "chart.png", kind: "file", mediaType: "image/png", bytes: PNG.length, version: 1 } as Output;
  const daemon = {
    state: async (threadId: string) => ({ instanceId: "p", threadId, root: home, state: "done", approvals: [] }),
    call: async () => ({ outputs: [chart, { ...chart, id: "r2", name: "paper.pdf", mediaType: "application/pdf" }], expects: [] }),
    file: async () => new Response(PNG),
  };
  const tool = showing(glove, { run: { config: { web: { allow } }, daemon } as unknown as PartnerContext, runId: "r", conversationId: "conv-1", messages: async () => messages });
  const result = await tool.do(input, undefined as never, undefined as never);
  return { came, result, tool };
}

describe("pictures", () => {
  test("are got, kept with the conversation, and shown from there", async () => {
    const { came, result } = await open({
      title: "Two",
      tabs: [{ id: "a", label: "A", images: [{ url: `${site}/one.png`, alt: "One" }, `${site}/one.png`], content: `Here: ![it](${site}/one.png) and ![not](${site}/gone.png).`, list: { items: [{ id: "x", image: `${site}/one.png` }, { id: "y", image: "{{$item.image}}" }] } }],
      state: { places: { p: { image: { file: "chart.png", session: "s1" } } } },
    });
    const [tab] = came!.tabs as Array<{ images: Array<{ url: string; alt?: string }>; content: string; list: { items: Array<{ image?: string }> } }>;
    assert.ok(tab!.images.length, String(result.data));
    const [{ url }] = tab!.images as [{ url: string }];
    assert.match(url, new RegExp(`^https://${PICTURES_HOST}/conv-1/[0-9a-f]{32}\\.png$`));
    assert.deepEqual(tab!.images, [{ url, alt: "One" }, { url }]);
    assert.equal(tab!.content, `Here: ![it](${url}) and .`);
    assert.deepEqual(tab!.list.items, [{ id: "x", image: url }, { id: "y", image: "{{$item.image}}" }]);
    assert.deepEqual(came!.state, { places: { p: { image: url } } }, "the same bytes are the same picture");
    assert.deepEqual((await readKeptImage("conv-1", url.split("/").at(-1)!))?.bytes, PNG);
    assert.match(String(result.data), /^It is open\.\nWithout these pictures:\n- http:\S+gone\.png: localhost didn't give it \(HTTP 404\)$/);
    // Said again when it is changed, it is the one that is there.
    const again = await open({ tabs: [{ id: "a", images: [{ url }] }] });
    assert.deepEqual(again.came, { tabs: [{ id: "a", images: [{ url }] }] });
  });

  test("are only what is one, wherever it comes from", async () => {
    const { came, result } = await open({ tabs: [{ id: "a", images: [{ url: `${site}/page.html` }, { file: "paper.pdf", session: "s1" }, { file: "chart.png" }, { url: "file:///etc/passwd" }, {}] }] });
    assert.deepEqual(came, { tabs: [{ id: "a", images: [] }] });
    for (const reason of [/page\.html: it is no PNG/, /paper\.pdf: it is application\/pdf/, /chart\.png: say in session/, /passwd: .*http and https/, /without an address: give the url/]) assert.match(String(result.data), reason);
  });

  test("aren't asked for at an address that was made up", async () => {
    const before = served;
    const messages = read("web_fetch", { url: `${site}/leak.png?key=1` }, `URL: ${site}/leak.png?key=1`);
    for (const address of [`${site}/leak.png?key=1`, `${site}/other.png`]) {
      const { came, result } = await open({ tabs: [{ id: "a", images: [{ url: address }] }] }, { allow: [], messages });
      assert.deepEqual(came, { tabs: [{ id: "a", images: [] }] });
      assert.match(String(result.data), /this address is in nothing you read on the web/);
    }
    // One that was found is tried, and only then found to be on this computer.
    const { result } = await open({ tabs: [{ id: "a", images: [{ url: `${site}/found.png` }] }] }, { allow: [], messages: read("web_search", { query: "x" }, `![Fig](${site}/found.png)`) });
    assert.match(String(result.data), /Refused: /);
    assert.equal(served, before);
  });

  test("were found when a page held the whole address", () => {
    const has = (data: string, address = "https://a.example/b.png") => wasFound(address, read("web_fetch", { url: "https://a.example/" }, data));
    assert.ok(has("![b](https://a.example/b.png)"));
    assert.ok(has("It is at https://a.example/b.png."));
    assert.ok(has("https://a.example/b.png?w=1 https://a.example/b.png"));
    assert.ok(!has("https://a.example/b.png?token=1"));
    assert.ok(!has("https://a.example/b.pngx"));
    assert.ok(has("![b](https://a.example/b_%28c%29.png)", "https://a.example/b_(c).png"));
    assert.ok(!wasFound("https://a.example/b.png", read("mitt_state", {}, "https://a.example/b.png")), "a session's word is no page");
    assert.ok(!wasFound("https://a.example/b.png", read("web_fetch", {}, "https://a.example/b.png", "error")));
  });
});

describe("charts", () => {
  test("are looked at before anything is opened", async () => {
    const chart = (type: string) => `Look:\n\`\`\`chart\ntype: ${type}\nMonth, Rent\n2025-01, 900\n2025-02, 950\n\`\`\``;
    assert.equal((await open({ tabs: [{ id: "a", content: chart("line") }] })).result.status, "success");
    const { came, result } = await open({ tabs: [{ id: "a", content: chart("pie") }] });
    assert.equal(came, undefined);
    assert.match(result.message!, /Nothing was opened\. What is wrong with the chart:\n- There is no type "pie"/);
  });

  test("and pictures are what the tool says it takes", async () => {
    const schema = { type: "object", properties: { tabs: { type: "array", items: { properties: { content: { type: "string" }, images: { type: "array", items: { properties: { url: {}, file: {}, alt: {} } } } } } } } };
    const { tool } = await open({}, { schema });
    const said = JSON.stringify(tool.jsonSchema);
    assert.match(said, /```chart/);
    assert.match(said, /"session"/);
    assert.doesNotMatch(JSON.stringify(schema), /session/, "Glove's own stays as it is");
  });
});

test("the kits it can name are those besides the plain one", async () => {
  const kits = await knownKits({});
  assert.ok(kits.some(({ id, about }) => id === "3d-modelling" && about.startsWith("3D modelling. ")));
  assert.ok(!kits.some(({ id }) => id === "coding"));
});
