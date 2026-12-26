// A tiny MCP server over stdio: newline-delimited JSON-RPC, no dependencies.
// What it says comes from the JSON file in FAKE_STATE, read again at each
// request, so a test can change it while the server runs:
//   { "tools": [...], "fail": "message", "hang": true }
// Each start adds a line to FAKE_STARTS. A tool named "die" ends the process.
import { appendFileSync, readFileSync, watchFile } from "node:fs";
import { createInterface } from "node:readline";

const file = process.env.FAKE_STATE;
const state = () => JSON.parse(readFileSync(file, "utf8"));
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

if (process.env.FAKE_STARTS) appendFileSync(process.env.FAKE_STARTS, "started\n");
if (state().fail === "at start") process.exit(3);
watchFile(file, { interval: 25 }, () => send({ method: "notifications/tools/list_changed" }));

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return; // a notification
  if (method === "initialize") {
    send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: "fake", version: "1.0.0" } } });
  } else if (method === "tools/list") {
    const { tools, fail, hang } = state();
    if (hang) return;
    if (fail) send({ id, error: { code: -32000, message: fail } });
    else send({ id, result: { tools } });
  } else if (method === "tools/call") {
    if (params.name === "die") process.exit(1);
    send({ id, result: { content: [{ type: "text", text: `called ${params.name}` }] } });
  } else {
    send({ id, result: {} });
  }
}).on("close", () => process.exit(0));
