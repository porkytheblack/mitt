import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";

const scratch = await mkdtemp(join(tmpdir(), "mitt-local-"));
Object.assign(process.env, { XDG_CONFIG_HOME: join(scratch, "config"), MITT_HOME: join(scratch, "home") });
const { mkdir, writeFile } = await import("node:fs/promises");
await mkdir(join(scratch, "home", "models"), { recursive: true });
await writeFile(join(scratch, "home", "models", "openrouter-reference.json"), JSON.stringify({
  version: 1,
  fetchedAt: new Date().toISOString(),
  models: [{ id: "maker/large", name: "Maker: Large", context_length: 1_000_000, pricing: { prompt: "0.000001", completion: "0.000002" } }],
}));
const { modelCatalogue, modelInfo } = await import("../src/models/catalogue.js");
const { checkWindow } = await import("../src/models/local.js");

after(() => rm(scratch, { recursive: true, force: true }));

/** A program on this computer that answers these, and nothing else. */
async function program(t: TestContext, routes: Record<string, (body: string) => unknown>): Promise<string> {
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const said = routes[`${request.method} ${request.url}`]?.(body);
    response.writeHead(said ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(said ?? { error: "no such thing" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}
const at = (id: string, baseURL: string) => ({ providers: { [id]: { baseURL } } });
const NOWHERE = "http://127.0.0.1:9/v1";

describe("models on this computer", () => {
  test("LM Studio's are listed with the window they were loaded with, without those that don't chat", async (t) => {
    let loaded = 65_536;
    const baseURL = await program(t, {
      "GET /api/v0/models": () => ({ data: [
        { id: "maker/large", type: "vlm", state: "loaded", max_context_length: 1_000_000, loaded_context_length: loaded },
        { id: "small", type: "llm", state: "not-loaded", max_context_length: 131_072 },
        { id: "finder", type: "embeddings", state: "not-loaded", max_context_length: 2_048 },
      ] }),
    });
    const [list] = await modelCatalogue(at("lmstudio", baseURL), { provider: "lmstudio" });
    assert.equal(list!.problem, undefined);
    assert.deepEqual(list!.models.map(({ model, contextWindow, images, pricing }) => [model, contextWindow, images, pricing]), [["maker/large", 65_536, true, undefined], ["small", undefined, false, undefined]]);
    loaded = 8_192;
    assert.equal((await modelInfo(at("lmstudio", baseURL), "lmstudio", "maker/large")).contextWindow, 8_192, "read again each time");
  });

  test("Ollama's are listed by what each can do", async (t) => {
    const can: Record<string, string[]> = { "large:latest": ["completion", "tools", "vision"], "small:latest": ["completion"], "finder:latest": ["embedding"] };
    const baseURL = await program(t, {
      "GET /api/tags": () => ({ models: Object.keys(can).map((name) => ({ name })) }),
      "GET /api/ps": () => ({ models: [{ name: "large:latest", context_length: 40_000 }] }),
      "POST /api/show": (body) => ({ capabilities: can[(JSON.parse(body) as { model: string }).model] }),
    });
    const [list] = await modelCatalogue(at("ollama", baseURL), { provider: "ollama" });
    assert.deepEqual(list!.models.map(({ model, contextWindow, images }) => [model, contextWindow, images]), [["large:latest", 40_000, true], ["small:latest", undefined, false]]);
  });

  test("one that says nothing but names has those", async (t) => {
    const baseURL = await program(t, { "GET /v1/models": () => ({ data: [{ id: "large" }, { id: "text-embedding-finder" }] }) });
    for (const id of ["lmstudio", "ollama"]) {
      const [list] = await modelCatalogue(at(id, baseURL), { provider: id });
      assert.deepEqual(list!.models.map(({ model }) => model), ["large"]);
    }
  });

  test("one that isn't running says how to start it, to somebody who uses it", async () => {
    const [list] = await modelCatalogue({ ...at("lmstudio", NOWHERE), model: "lmstudio/large" }, { provider: "lmstudio" });
    assert.deepEqual(list!.models.map(({ model }) => model), ["large"]);
    assert.match(list!.problem!, /LM Studio doesn't answer at http:\/\/127\.0\.0\.1:9\/v1\. Open LM Studio and start its server/);
  });

  test("a window too small for an agent is refused with what to do, and only here", () => {
    const model = { provider: "lmstudio", model: "maker/large" };
    assert.throws(() => checkWindow({ ...model, contextWindow: 8_192 }), /room for 8,192 tokens in LM Studio, and Mitt needs 16,000 or more\. In LM Studio, load the model again/);
    checkWindow({ ...model, contextWindow: 65_536 });
    checkWindow(model);
    checkWindow({ provider: "openai", model: "small", contextWindow: 8_192 });
  });
});
