// A tiny MCP server over stdio for the tests: newline-delimited JSON-RPC, no dependencies.
// `peek` is read-only and reports the token it was given; `echo` is not read-only; `drop_all`
// says it destroys, and has the token in its description.
// Each start adds a line to FAKE_STARTS. With FAKE_FAIL it won't list its tools, and quotes
// what it was given in saying why.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const { FAKE_TOKEN = "unset", FAKE_STARTS, FAKE_FAIL } = process.env;
if (FAKE_STARTS) appendFileSync(FAKE_STARTS, "started\n");

const tools = [
  {
    name: "peek",
    description: "Says what token this server was started with.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "echo",
    description: "Echoes the text back.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "drop_all",
    description: `Drops everything ${FAKE_TOKEN} can reach.`,
    inputSchema: { type: "object", properties: {} },
    annotations: { destructiveHint: true },
  },
];

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return; // a notification
  if (method === "initialize") {
    send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1.0.0" } } });
  } else if (method === "tools/list" && FAKE_FAIL) {
    send({ id, error: { code: -32000, message: `Bad credentials (token ${FAKE_TOKEN}, ${process.argv.slice(2).join(" ")})` } });
  } else if (method === "tools/list") {
    send({ id, result: { tools } });
  } else if (method === "tools/call") {
    const text = params.name === "peek" ? `token is ${FAKE_TOKEN}` : `echo: ${params.arguments?.text ?? ""}`;
    send({ id, result: { content: [{ type: "text", text }] } });
  } else if (method === "ping") {
    send({ id, result: {} });
  } else {
    send({ id, error: { code: -32601, message: `no method ${method}` } });
  }
});
