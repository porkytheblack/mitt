import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { createTerminalHandler, type FoundryTerminals } from "glove-foundry/terminals";
import { ANSWERED, route, targetOf, type Handler, type Route } from "./routing.js";
import { TERMINALS } from "./terminal-address.js";

/**
 * The terminals the app's agents open, for its clients to draw and to pass on
 * what is done there. Whoever has the daemon's token is the person the agents
 * work for, so what they answer is that person's word.
 */
export function terminalRoutes(terminals: FoundryTerminals, log: (line: string) => void): Route[] {
  const serve = createTerminalHandler({
    foundry: { terminals },
    access: () => ({ access: "full", by: { outside: false } }),
    failed: (error) => log(`a terminal couldn't be served: ${error instanceof Error ? error.message : String(error)}`),
  });
  const handle: Handler = async (request, _params, signal, response) => {
    await pass(await serve(asked(request, signal)), response);
    return ANSWERED;
  };
  return [
    route("GET", `${TERMINALS}/:token`, handle),
    route("GET", `${TERMINALS}/:token/stream`, handle),
    route("POST", `${TERMINALS}/:token/acts`, handle),
    route("POST", `${TERMINALS}/:token/files`, handle),
    route("GET", `${TERMINALS}/:token/files/:file`, handle),
  ];
}

/** The request as the web has them, without the daemon's token: that has done its work. */
function asked(request: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (name !== "authorization" && value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const body = request.method === "POST" ? { body: Readable.toWeb(request) as unknown as BodyInit, duplex: "half" } : {};
  return new Request(new URL(targetOf(request).path, "http://daemon"), { method: request.method, headers, signal, ...body } as RequestInit);
}

async function pass({ status, headers, body }: Response, response: ServerResponse): Promise<void> {
  response.writeHead(status, Object.fromEntries(headers));
  response.flushHeaders();
  if (!body) return void response.end();
  // Broken off when the client goes away, which is how a stream ends.
  await pipeline(Readable.fromWeb(body as ReadableStream), response).catch(() => undefined);
}
