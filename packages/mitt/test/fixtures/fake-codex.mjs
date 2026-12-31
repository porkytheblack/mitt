/**
 * A stand-in for `codex app-server`, for what the real one does only when
 * something is wrong, and for computers without one. It is started with a file
 * that says what it plays (see `playing` in codex.test.ts), and writes down
 * beside it what it was asked.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [file, command] = process.argv.slice(2);
const { version = "0.180.0", signedIn = true, isolates = true, models = [], turns = [] } = JSON.parse(readFileSync(file, "utf8"));
if (command !== "app-server") process.exit(1);

const log = `${file}.asked`;
const play = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line.includes('"turn/start"')).length : 0;
const answers = new Map();
let asked = 0;
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const tell = (method, params) => write({ method, params });

async function playTurn(steps) {
  const usage = { inputTokens: 100, cachedInputTokens: 80, cacheWriteInputTokens: 0, outputTokens: 10 };
  let requests = 1;
  for (const { says, begins, call, again, fails, dies } of steps) {
    if (begins !== undefined) tell("item/agentMessage/delta", { itemId: "m", delta: begins });
    if (says !== undefined) {
      tell("item/agentMessage/delta", { itemId: "m", delta: says });
      tell("item/completed", { item: { type: "agentMessage", text: says } });
    }
    if (again) tell("error", { willRetry: true, error: { message: again } });
    if (call) {
      const id = `call-${++asked}`;
      write({ id, method: "item/tool/call", params: { callId: id, tool: call.name, arguments: call.input } });
      await new Promise((resolve) => answers.set(id, resolve));
      requests++;
    }
    if (dies) {
      process.stderr.write(dies);
      process.exit(3);
    }
    if (fails) return tell("turn/completed", { turn: { status: "failed", error: fails } });
  }
  const total = Object.fromEntries(Object.entries(usage).map(([name, tokens]) => [name, tokens * requests]));
  tell("thread/tokenUsage/updated", { tokenUsage: { total, last: usage } });
  tell("turn/completed", { turn: { status: "completed", error: null } });
}

const does = {
  initialize: () => ({ userAgent: `mitt/${version} (stand-in)` }),
  "account/read": () => ({ account: signedIn ? { type: "chatgpt" } : null, requiresOpenaiAuth: true }),
  "config/read": () => ({ config: { model: null } }),
  // A page to each, as a long list comes.
  "model/list": ({ cursor }) => ({ data: models.slice(Number(cursor ?? 0), Number(cursor ?? 0) + 1), nextCursor: Number(cursor ?? 0) + 1 < models.length ? String(Number(cursor ?? 0) + 1) : null }),
  "thread/start": () => ({ thread: { id: "thread" }, ...(isolates ? { isolatedDynamicTools: true } : {}) }),
  "thread/inject_items": () => ({}),
  "turn/start": () => {
    setImmediate(() => void playTurn(turns[Math.min(play, turns.length - 1)]));
    return { turn: { id: "turn" } };
  },
};

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const message = JSON.parse(line);
    appendFileSync(log, `${line}\n`);
    if (!message.method) answers.get(message.id)?.(message.result);
    else if (message.id !== undefined) write(does[message.method] ? { id: message.id, result: does[message.method](message.params) } : { id: message.id, error: { message: `no ${message.method}` } });
  })
  .on("close", () => process.exit(0));
