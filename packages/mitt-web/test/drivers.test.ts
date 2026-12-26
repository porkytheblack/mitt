import assert from "node:assert/strict";
import { test } from "node:test";
import { DRIVERS, driverOf, isOpen, REMOTE_NAME, serverFor, shellLine } from "../lib/drivers";

const add = (id: string, server: ReadonlyArray<string>) => DRIVERS.find((driver) => driver.id === id)!.add(server);

test("each agent is told in its own words", () => {
  const server = serverFor(["mitt"], { approve: false });
  assert.equal(add("claude", server), "claude mcp add --scope user mitt -- mitt mcp");
  assert.equal(add("codex", server), "codex mcp add mitt -- mitt mcp");
  assert.equal(add("opencode", server), "opencode mcp add mitt --global -- mitt mcp");
  assert.deepEqual(JSON.parse(add("other", server)), { mcpServers: { mitt: { command: "mitt", args: ["mcp"] } } });
});

test("another computer, approvals and an awkward path all survive the shell and JSON", () => {
  const server = serverFor(["/opt/node/bin/node", "/Users/me/my tools/mitt.mjs"], { remote: "sandbox", approve: true });
  assert.equal(shellLine(server), "/opt/node/bin/node '/Users/me/my tools/mitt.mjs' mcp --remote sandbox --approve");
  assert.deepEqual(JSON.parse(add("other", server)).mcpServers.mitt.args, ["/Users/me/my tools/mitt.mjs", "mcp", "--remote", "sandbox", "--approve"]);
  assert.equal(shellLine(["it's", ""]), `'it'\\''s' ''`);
});

test("a session says which agent started it, by the name people know", () => {
  assert.equal(driverOf({ from: { name: "claude-code" } } as never), "Claude Code");
  assert.equal(driverOf({ from: { name: "codex-mcp-client" } } as never), "Codex");
  assert.equal(driverOf({ from: { name: "my-robot" } } as never), "my-robot");
  for (const settings of [undefined, {}, { from: null }, { from: { name: " " } }, { from: "x" }]) assert.equal(driverOf(settings as never), undefined);
});

test("a token over plain http is warned about, except on this computer", () => {
  for (const url of ["http://10.0.0.8:4150", "http://sandbox.example.com", "http://localhost.example.com", "http://127.example.com"]) assert.equal(isOpen(url), true, url);
  for (const url of ["https://sandbox.example.com", "http://localhost:4150", "http://127.0.0.1:4150", "http://[::1]:4150", "http://box.localhost", "nonsense"]) assert.equal(isOpen(url), false, url);
  for (const name of ["sandbox", "a1", "my-box"]) assert.match(name, REMOTE_NAME);
  for (const name of ["", "1a", "a b", "a/b", "--x", "x".repeat(41)]) assert.doesNotMatch(name, REMOTE_NAME);
});
