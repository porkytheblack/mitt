import assert from "node:assert/strict";
import { test } from "node:test";
import { definitionOf, draftFrom, joinCommand, nameFrom, readServer, splitCommand } from "../lib/servers";

test("command lines split and join as a shell's", () => {
  assert.deepEqual(splitCommand(`npx -y "@scope/a b" 'c d' e\\ f ""`), ["npx", "-y", "@scope/a b", "c d", "e f", ""]);
  const words = ["node", "it's here", "--x=1", "a b"];
  assert.deepEqual(splitCommand(joinCommand(words)), words);
});

test("names come from what is run", () => {
  assert.equal(nameFrom("program", "npx -y @modelcontextprotocol/server-github"), "github");
  assert.equal(nameFrom("program", "uvx mcp-server-fetch@1.2.0"), "fetch");
  assert.equal(nameFrom("web", "https://mcp.linear.app/mcp"), "linear");
  assert.equal(nameFrom("program", "node ./tools/weather.mjs"), "weather");
});

test("reads what docs show", () => {
  assert.deepEqual(readServer(`{"mcpServers":{"gh":{"command":"npx","args":["-y","x y"],"env":{"TOKEN":"t"}}}}`), {
    name: "gh", kind: "program", target: "npx -y 'x y'", cwd: "", pairs: [{ name: "TOKEN", value: "t" }],
  });
  assert.equal(readServer(`"linear": { "url": "https://mcp.linear.app/mcp" }`)?.name, "linear");
  assert.equal(readServer("https://mcp.linear.app/mcp")?.kind, "web");
  assert.equal(readServer("npx -y @playwright/mcp@latest")?.name, "playwright");
  assert.equal(readServer("{nope"), undefined);
  assert.equal(readServer(`{"Figma Dev Mode MCP": {"url": "http://127.0.0.1:3845/mcp"}}`)?.name, "figma-dev-mode-mcp");
  assert.equal(readServer(`{"_my__server.v2_": {"command": "x"}}`)?.name, "my_server-v2");
});

test("a server that is there keeps its secrets", () => {
  const draft = draftFrom({ name: "gh", transport: "stdio", command: "npx", args: ["-y", "x"], env: ["TOKEN"] } as never);
  assert.deepEqual(definitionOf(draft), { command: "npx", args: ["-y", "x"], env: { TOKEN: true } });
  for (const name of ["a b", "a.b", "a__b", "_a", "a_", "x".repeat(65)]) assert.ok("missing" in definitionOf({ ...draft, name }), name);
  for (const name of ["a", "a_b-c", "A1", "figma-dev-mode"]) assert.ok("command" in definitionOf({ ...draft, name }), name);
});
