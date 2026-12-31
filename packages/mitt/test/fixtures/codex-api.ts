import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Asked, Step } from "./claude-api.js";

/** The first that Mitt works with (see src/models/codex/app-server.ts). */
const OLDEST = [0, 179] as const;

/** The Codex of this computer that `found` names, where Mitt can work with it: an older one has nothing to check. */
export function newEnough(found: string | undefined): string | undefined {
  if (!found) return undefined;
  const [, major, minor] = /(\d+)\.(\d+)\./.exec(execFileSync(found, ["--version"], { encoding: "utf8" })) ?? [];
  const isOlder = Number(major) < OLDEST[0] || (Number(major) === OLDEST[0] && Number(minor) < OLDEST[1]);
  return isOlder ? undefined : found;
}

/** What OpenAI answers a conversation with that is too long for the model. */
export const TOO_LONG: Step = { status: 400, says: "Your input exceeds the context window of this model. Please adjust your input and try again.", code: "context_length_exceeded" };

/**
 * The real Codex against a stand-in for OpenAI's API: a program that starts it
 * with a key and a folder of its own, so that it neither finds the sign-in on
 * this computer nor reaches anything outside it. `more` is added to its
 * config, as the person may have set it up.
 */
export async function codexAgainst(codex: string, folder: string, answer: (asked: Asked, turn: number) => Step | Promise<Step>, { more = "", retries = 0 } = {}) {
  const asked: Asked[] = [];
  const server = createServer((request, response) => void (async () => {
    const body = await bodyOf(request);
    if (!/\/responses$/.test(request.url ?? "") || !Array.isArray(body.input)) return void response.writeHead(404, { "content-type": "application/json" }).end("{}");
    // Codex says what the system prompt is in the developer's name, with the first of what is said.
    const input = body.input as { role?: string; content?: { text?: string }[] }[];
    const one: Asked = {
      model: String(body.model),
      system: [body.instructions, ...input.flatMap(({ role, content = [] }) => (role === "developer" ? content.map(({ text }) => text) : []))].filter(Boolean).join("\n\n"),
      messages: JSON.stringify(input.filter(({ role }) => role !== "developer")),
      tools: (body.tools as { name?: string; type: string }[] | undefined ?? []).map(({ name, type }) => name ?? type),
      ...(body.reasoning?.effort ? { effort: body.reasoning.effort } : {}),
    };
    asked.push(one);
    const turn = asked.length;
    const step = await answer(one, turn);
    if (step.status) {
      response.writeHead(step.status, { "content-type": "application/json" }).end(JSON.stringify({ error: { type: "api_error", code: step.code ?? null, message: step.says ?? "the stand-in says no" } }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const say = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    say("response.created", { response: { id: `resp_${turn}` } });
    let output_index = 0;
    if (step.text !== undefined) {
      const item = { type: "message", role: "assistant", id: `msg_${turn}`, content: [] };
      say("response.output_item.added", { output_index, item });
      say("response.output_text.delta", { item_id: item.id, output_index, content_index: 0, delta: step.text });
      if (step.cut) return void setTimeout(() => response.destroy(), 50);
      say("response.output_item.done", { output_index: output_index++, item: { ...item, content: [{ type: "output_text", text: step.text }] } });
    }
    for (const { name, input } of step.calls ?? []) {
      const id = `${turn}_${output_index}`;
      say("response.output_item.done", { output_index: output_index++, item: { type: "function_call", id: `fc_${id}`, call_id: `call_${id}`, name, arguments: JSON.stringify(input) } });
    }
    say("response.completed", { response: { id: `resp_${turn}`, usage: { input_tokens: 110, input_tokens_details: { cached_tokens: 100 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 115 } } });
    response.end();
  })());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const home = join(folder, "codex-home");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "test-key" }));
  await writeFile(join(home, "config.toml"), `model_provider = "standin"
${more}
[model_providers.standin]
name = "OpenAI"
base_url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/v1"
wire_api = "responses"
requires_openai_auth = true
supports_websockets = false
request_max_retries = ${retries}
stream_max_retries = ${retries}
`);
  const program = join(folder, "codex");
  const env = { HOME: home, CODEX_HOME: home, NO_PROXY: "127.0.0.1" };
  await writeFile(program, `#!/bin/sh\n${Object.entries(env).map(([name, value]) => `export ${name}='${value}'`).join("\n")}\nexec '${codex}' "$@"\n`);
  await chmod(program, 0o755);
  return {
    /** For the config's `executable`. */
    program,
    home,
    asked,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever Codex sends
async function bodyOf(request: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return {};
  }
}
