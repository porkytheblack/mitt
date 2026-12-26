// A language server for the lsp plugin's tests. It speaks LSP over stdio with
// framing written out here, so the plugin's own framing isn't what checks it.
//
// Where a document says ERROR it publishes an error, where it says WARN a
// warning, and an empty list otherwise. A document that says CRASH makes it
// exit with code 1. After `initialized` it makes the requests real servers
// make of their client, and logs the answers.
//
// Arguments: --log <file> appends one JSON line per event to <file>;
// --ignore-shutdown never answers `shutdown` and ignores `exit`.
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
const logFile = args.includes("--log") ? args[args.indexOf("--log") + 1] : undefined;
const ignoreShutdown = args.includes("--ignore-shutdown");

const log = (event) => {
  if (logFile) appendFileSync(logFile, `${JSON.stringify({ pid: process.pid, ...event })}\n`);
};

const send = (message) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  // Header and body in separate writes, so the client often gets them in separate chunks.
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
};

const asked = new Map();
let nextRequest = 1;
const ask = (method, params) => {
  const id = `fake-${nextRequest++}`;
  asked.set(id, method);
  send({ id, method, params });
};

/** The latest diagnostics per document, republished on save as real servers do. */
const published = new Map();

const diagnosticsFor = (text) => {
  const diagnostics = [];
  text.split("\n").forEach((line, index) => {
    for (const [word, severity] of [["ERROR", 1], ["WARN", 2]]) {
      const character = line.indexOf(word);
      if (character < 0) continue;
      diagnostics.push({
        range: { start: { line: index, character }, end: { line: index, character: character + word.length } },
        severity,
        message: `found ${word}`,
        source: "fake",
      });
    }
  });
  return diagnostics;
};

const publish = (uri, version, diagnostics) => {
  published.set(uri, { version, diagnostics });
  setTimeout(() => send({ method: "textDocument/publishDiagnostics", params: { uri, version, diagnostics } }), 10);
};

const update = (uri, version, text) => {
  if (text.includes("CRASH")) {
    log({ event: "crash" });
    process.exit(1);
  }
  publish(uri, version, diagnosticsFor(text));
};

const handle = (message) => {
  const { id, method, params } = message;
  if (method === undefined) {
    log({ event: "reply", method: asked.get(id), result: message.result, error: message.error });
    return;
  }
  switch (method) {
    case "initialize":
      log({ event: "initialize", rootUri: params.rootUri, workspaceFolders: params.workspaceFolders, capabilities: params.capabilities });
      send({ id, result: { capabilities: { textDocumentSync: { openClose: true, change: 1, save: { includeText: false } } } } });
      return;
    case "initialized":
      log({ event: "initialized" });
      ask("workspace/configuration", { items: [{ section: "fake" }, { section: "fake.more" }] });
      ask("client/registerCapability", { registrations: [] });
      ask("window/workDoneProgress/create", { token: "fake-progress" });
      ask("fake/unknown", {});
      return;
    case "textDocument/didOpen": {
      const { uri, languageId, version, text } = params.textDocument;
      log({ event: "didOpen", uri, languageId, version });
      update(uri, version, text);
      return;
    }
    case "textDocument/didChange": {
      const { uri, version } = params.textDocument;
      log({ event: "didChange", uri, version });
      update(uri, version, params.contentChanges[0].text);
      return;
    }
    case "textDocument/didSave": {
      const { uri } = params.textDocument;
      log({ event: "didSave", uri });
      const last = published.get(uri);
      if (last) publish(uri, last.version, last.diagnostics);
      return;
    }
    case "textDocument/didClose": {
      const { uri } = params.textDocument;
      log({ event: "didClose", uri });
      published.delete(uri);
      send({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [] } });
      return;
    }
    case "shutdown":
      log({ event: "shutdown" });
      if (!ignoreShutdown) send({ id, result: null });
      return;
    case "exit":
      log({ event: "exit" });
      if (!ignoreShutdown) process.exit(0);
      return;
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: `fake-lsp does not handle ${method}` } });
  }
};

let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString("ascii"))[1]);
    const start = end + 4;
    if (buffer.length < start + length) return;
    const body = buffer.subarray(start, start + length).toString("utf8");
    buffer = buffer.subarray(start + length);
    handle(JSON.parse(body));
  }
});
process.stdin.on("end", () => {
  if (!ignoreShutdown) process.exit(0);
});
