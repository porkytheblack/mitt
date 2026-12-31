import { once } from "node:events";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

/** What the stand-in answers a request with: words, calls of Mitt's tools, or an error's status. */
export interface Step {
  readonly text?: string;
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly input: unknown }>;
  readonly status?: number;
  /** What it says with a status; a 400 is a request it won't take. */
  readonly says?: string;
  /** What OpenAI calls the error. */
  readonly code?: string;
  /** Ends the connection after the words. */
  readonly cut?: boolean;
}

export interface Asked {
  readonly model: string;
  readonly system: string;
  readonly messages: string;
  readonly tools: ReadonlyArray<string>;
  readonly effort?: string;
}

/**
 * The real Claude Code against a stand-in for Anthropic's API: a program that
 * starts it with a key and a folder of its own, so that it neither finds the
 * sign-in on this computer nor reaches anything outside it.
 */
export async function claudeAgainst(claude: string, folder: string, answer: (asked: Asked, turn: number) => Step | Promise<Step>) {
  const asked: Asked[] = [];
  const server = createServer((request, response) => void (async () => {
    const body = await bodyOf(request);
    if (!/\/v1\/messages(\?|$)/.test(request.url ?? "") || !Array.isArray(body.messages)) return void response.writeHead(200, { "content-type": "application/json" }).end("{}");
    const one: Asked = {
      model: String(body.model),
      system: JSON.stringify(body.system ?? ""),
      messages: JSON.stringify(body.messages),
      tools: (body.tools as { name: string }[] | undefined ?? []).map(({ name }) => name),
      ...(body.output_config?.effort ? { effort: body.output_config.effort } : {}),
    };
    asked.push(one);
    const step = await answer(one, asked.length);
    if (step.status) {
      response.writeHead(step.status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: step.status === 400 ? "invalid_request_error" : "api_error", message: step.says ?? "the stand-in says no" } }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const say = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    say("message_start", { message: { id: `msg_${asked.length}`, type: "message", role: "assistant", model: one.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } });
    let index = 0;
    if (step.text !== undefined) {
      say("content_block_start", { index, content_block: { type: "text", text: "" } });
      say("content_block_delta", { index, delta: { type: "text_delta", text: step.text } });
      if (step.cut) return void setTimeout(() => response.destroy(), 50);
      say("content_block_stop", { index: index++ });
    }
    for (const { name, input } of step.calls ?? []) {
      say("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${asked.length}_${index}`, name, input: {} } });
      say("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
      say("content_block_stop", { index: index++ });
    }
    say("message_delta", { delta: { stop_reason: step.calls?.length ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    say("message_stop", {});
    response.end();
  })());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const home = join(folder, "claude-home");
  await mkdir(home, { recursive: true });
  const env = {
    HOME: home,
    CLAUDE_CONFIG_DIR: home,
    ANTHROPIC_API_KEY: "test-key",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    NO_PROXY: "127.0.0.1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_MAX_RETRIES: "0",
  };
  const program = join(folder, "claude");
  await writeFile(program, `#!/bin/sh\n${Object.entries(env).map(([name, value]) => `export ${name}='${value}'`).join("\n")}\nexec '${claude}' "$@"\n`);
  await chmod(program, 0o755);
  return {
    /** For the config's `executable`. */
    program,
    asked,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever Claude Code sends
async function bodyOf(request: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return {};
  }
}
