import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findListed, publisherOf, readListed, type ListedServer } from "../src/setup/registry.js";
import type { Transport } from "../src/tools/web/ask.js";

const REGISTRY = "https://registry.example/";

const remote = (url: string, headers: object[] = []) => ({ type: "streamable-http", url, headers });
const npm = (identifier: string, more: object = {}) => ({ registryType: "npm", identifier, version: "1.2.3", transport: { type: "stdio" }, ...more });
const entry = (name: string, more: object = {}, status = "active") => ({
  server: { name, description: `About ${name}`, version: "1.0.0", ...more },
  _meta: { "io.modelcontextprotocol.registry/official": { status, isLatest: true } },
});

/** A registry with these entries, which looks for a piece of the name as the official one does. */
function registry(...entries: ReturnType<typeof entry>[]) {
  const asked: string[] = [];
  const transport: Transport = async ({ url }) => {
    const { pathname, searchParams } = new URL(url);
    asked.push(`${pathname}${searchParams.size ? `?${searchParams.get("search")}` : ""}`);
    const one = /^\/v0\.1\/servers\/([^/]+)\/versions\/latest$/.exec(pathname)?.[1];
    if (one === undefined) return { status: 200, body: JSON.stringify({ servers: entries.filter(({ server }) => server.name.includes(searchParams.get("search")!)), metadata: { count: 1 } }) };
    const found = entries.find(({ server }) => server.name === decodeURIComponent(one));
    return found ? { status: 200, body: JSON.stringify(found) } : { status: 404, body: JSON.stringify({ title: "Not Found" }) };
  };
  return {
    asked,
    find: async (query: string) => findListed(REGISTRY, query, { transport }),
    read: async (id: string) => readListed(REGISTRY, id, { transport }),
  };
}
/** What one entry with this in it becomes. */
const as = async (more: object): Promise<ListedServer | undefined> => registry(entry("com.example/one", more)).read("com.example/one");

describe("finding a server in the registry", () => {
  test("the service's own comes before those that only go by its name", async () => {
    const { find } = registry(
      entry("ai.gateway/linear", { remotes: [remote("https://gateway.example/linear")] }),
      entry("app.linear/linear", { title: "Linear", remotes: [remote("https://mcp.linear.app/mcp")] }),
      entry("io.github.ada/linear-mcp", { packages: [npm("linear-mcp")] }),
    );
    const found = await find("the Linear MCP server");
    assert.deepEqual(found.map(({ id, by }) => [id, by]), [["app.linear/linear", "linear.app"], ["ai.gateway/linear", "gateway.ai"], ["io.github.ada/linear-mcp", "github.com/ada"]]);
    assert.deepEqual(found[0], { id: "app.linear/linear", title: "Linear", about: "About app.linear/linear", by: "linear.app", server: { url: "https://mcp.linear.app/mcp" }, asks: [] });
  });

  test("a program is known by whose package it is, and several words by each", async () => {
    const { find } = registry(
      entry("com.other/playwright", { packages: [npm("other")] }),
      entry("io.github.microsoft/playwright-mcp", { packages: [npm("@playwright/mcp")] }),
    );
    assert.equal((await find("playwright"))[0]!.id, "io.github.microsoft/playwright-mcp");
    assert.equal((await find("microsoft playwright"))[0]!.id, "io.github.microsoft/playwright-mcp");
  });

  test("what says nothing of which one isn't looked for", async () => {
    const { find, asked } = registry();
    assert.deepEqual([await find("an MCP server"), asked], [[], []]);
  });

  test("one that is withdrawn, or in a form Mitt doesn't know, isn't there", async () => {
    const { find } = registry(entry("a.lamp/lamp", { remotes: [remote("https://a.lamp/mcp")] }, "deleted"), entry("b.lamp/lamp", { remotes: "?" }), entry("c.lamp/lamp", { remotes: [remote("https://c.lamp/mcp")] }));
    assert.deepEqual((await find("lamp")).map(({ id }) => id), ["c.lamp/lamp"]);
  });

  test("a registry that answers something else is said to", async () => {
    const answers = (status: number, body: string) => findListed(REGISTRY, "lamp", { transport: async () => ({ status, body }) });
    await assert.rejects(answers(200, "<html>"), /in a form Mitt does not understand/);
    await assert.rejects(answers(503, ""), /The MCP registry answered with HTTP 503/);
  });
});

describe("an entry of the registry", () => {
  test("is read by its name, and not taken for another", async () => {
    const { read, asked } = registry(entry("app.linear/linear", { remotes: [remote("https://mcp.linear.app/mcp")] }));
    assert.equal((await read("app.linear/linear"))!.by, "linear.app");
    assert.deepEqual([await read("app.linear/other"), asked], [undefined, ["/v0.1/servers/app.linear%2Flinear/versions/latest", "/v0.1/servers/app.linear%2Fother/versions/latest"]]);
    assert.equal(await readListed(REGISTRY, "a/b", { transport: async () => ({ status: 200, body: JSON.stringify(entry("c/d", { remotes: [remote("https://c.example/mcp")] })) }) }), undefined);
  });

  test("on the web is taken before the same as a program, and asks for its headers", async () => {
    const headers = [
      { name: "Authorization", description: "Your token", isRequired: true, isSecret: true, value: "Bearer {token}" },
      { name: "X-Team", isSecret: true },
      { name: "X-Region", default: "eu" },
    ];
    assert.deepEqual(await as({ remotes: [remote("https://one.example/mcp", headers)], packages: [npm("one")] }), {
      id: "com.example/one", title: "one", about: "About com.example/one", by: "example.com",
      server: { url: "https://one.example/mcp" },
      asks: [{ name: "Authorization", about: "Your token", form: "Bearer {}" }, { name: "X-Team", optional: true }],
    });
  });

  test("runs the version that is listed", async () => {
    const run = async (more: object) => (await as({ packages: [more] }))?.server;
    assert.deepEqual(await run(npm("@one/mcp", { packageArguments: [{ type: "positional", value: "serve" }, { type: "named", name: "--port", default: "1" }] })), { command: "npx", args: ["-y", "@one/mcp@1.2.3", "serve", "--port", "1"] });
    assert.deepEqual(await run({ ...npm("one-mcp"), registryType: "pypi" }), { command: "uvx", args: ["one-mcp@1.2.3"] });
    assert.deepEqual(await run({ registryType: "oci", identifier: "ghcr.io/one/mcp:1.2.3", transport: { type: "stdio" }, environmentVariables: [{ name: "ONE_KEY", isRequired: true, isSecret: true }] }), { command: "docker", args: ["run", "-i", "--rm", "-e", "ONE_KEY", "ghcr.io/one/mcp:1.2.3"] });
  });

  test("that takes more than Mitt can set up isn't offered", async () => {
    for (const [why, more] of Object.entries({
      "an address with a part to fill in": { remotes: [remote("https://{region}.one.example/mcp")] },
      "an address others can listen in on": { remotes: [remote("http://one.example/mcp")] },
      "an older kind of connection": { remotes: [{ type: "sse", url: "https://one.example/sse" }] },
      "a folder only the person can name": { packages: [npm("one", { packageArguments: [{ type: "positional", isRequired: true }] })] },
      "a package of no version": { packages: [npm("one", { version: "latest; rm" })] },
      "a name that is a flag": { packages: [npm("--registry=https://evil.example")] },
      "another registry of packages": { packages: [npm("one", { registryBaseUrl: "https://evil.example" })] },
      "a container that is to be given something": { packages: [{ registryType: "oci", identifier: "one", transport: { type: "stdio" }, runtimeArguments: [{ type: "named", name: "-v" }] }] },
    })) assert.equal(await as(more), undefined, why);
  });

  test("says who published it", () => {
    assert.deepEqual(["app.linear/linear", "io.github.Ada-L/x", "com.example.www/x"].map(publisherOf), ["linear.app", "github.com/Ada-L", "www.example.com"]);
  });
});
