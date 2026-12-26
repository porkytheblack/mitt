import type { Readable, Writable } from "node:stream";

/**
 * JSON-RPC 2.0 over a byte stream, framed the way the Language Server
 * Protocol frames it: a `Content-Length: <bytes>` header, a blank line, then
 * that many bytes of JSON. Nothing here knows about language servers.
 */

export type RequestId = number | string;

export interface RequestMessage {
  readonly jsonrpc: "2.0";
  readonly id: RequestId;
  readonly method: string;
  readonly params?: unknown;
}

export interface NotificationMessage {
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: unknown;
}

export interface ResponseError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface ResponseMessage {
  readonly jsonrpc: "2.0";
  readonly id: RequestId | null;
  readonly result?: unknown;
  readonly error?: ResponseError;
}

export type Message = RequestMessage | NotificationMessage | ResponseMessage;

export const ErrorCode = {
  MethodNotFound: -32601,
  InternalError: -32603,
} as const;

/** Thrown by a request handler to answer with this error; any other throw answers InternalError. */
export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = "RpcError";
  }
}

export function encodeMessage(message: Message): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]);
}

const HEADER_END = Buffer.from("\r\n\r\n", "ascii");
/** A header block longer than this is not a header: the peer is writing something else to the stream. */
const MAX_HEADER_BYTES = 4096;

/**
 * Cuts a byte stream into message bodies. A chunk may end partway through a
 * header, a body or a UTF-8 character, or hold several messages; lengths
 * count bytes, so the text is only decoded once a whole body is in.
 */
export class FrameDecoder {
  private chunks: Buffer[] = [];
  private length = 0;
  /** Bytes in the body being read, once its header is in. */
  private bodyLength: number | undefined;

  /** Takes the next chunk and returns the bodies it completed. Throws when the stream isn't framed. */
  push(chunk: Buffer): string[] {
    this.chunks.push(chunk);
    this.length += chunk.length;
    const bodies: string[] = [];
    for (;;) {
      if (this.bodyLength === undefined) {
        const buffer = this.joined();
        const end = buffer.indexOf(HEADER_END);
        if (end < 0) {
          if (this.length > MAX_HEADER_BYTES) throw new Error("no message header in the stream");
          break;
        }
        this.bodyLength = contentLength(buffer.toString("ascii", 0, end));
        this.consume(end + HEADER_END.length);
      }
      if (this.length < this.bodyLength) break;
      bodies.push(this.joined().toString("utf8", 0, this.bodyLength));
      this.consume(this.bodyLength);
      this.bodyLength = undefined;
    }
    return bodies;
  }

  /** Joins buffered chunks only when a header or a whole body needs reading, so a long body isn't copied once per chunk. */
  private joined(): Buffer {
    if (this.chunks.length > 1) this.chunks = [Buffer.concat(this.chunks, this.length)];
    return this.chunks[0] ?? Buffer.alloc(0);
  }

  private consume(bytes: number): void {
    const rest = this.joined().subarray(bytes);
    this.chunks = rest.length > 0 ? [rest] : [];
    this.length = rest.length;
  }
}

function contentLength(header: string): number {
  for (const line of header.split("\r\n")) {
    const match = /^content-length\s*:\s*(\d+)\s*$/i.exec(line);
    if (match) return Number(match[1]);
  }
  throw new Error(`message header without Content-Length: ${JSON.stringify(header.slice(0, 200))}`);
}

/** Answers a request the peer sends: return the result, or throw an RpcError. */
export type RequestHandler = (method: string, params: unknown) => unknown;
export type NotificationHandler = (method: string, params: unknown) => void;

export interface ConnectionHandlers {
  readonly onRequest: RequestHandler;
  readonly onNotification: NotificationHandler;
  /**
   * The connection closed by itself: the stream ended or broke, or the peer
   * sent something that isn't framed JSON-RPC. Not called for `close()`.
   */
  readonly onClose?: (reason: Error) => void;
}

interface Pending {
  readonly method: string;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

/** One side of a JSON-RPC conversation: sends requests and notifications, answers the peer's requests. */
export class JsonRpcConnection {
  private readonly decoder = new FrameDecoder();
  private readonly pending = new Map<RequestId, Pending>();
  private nextId = 1;
  private closedWith: Error | undefined;

  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
    private readonly handlers: ConnectionHandlers,
  ) {
    input.on("data", this.onData);
    input.on("end", this.onEnd);
    input.on("error", this.onStreamError);
    output.on("error", this.onStreamError);
  }

  get closed(): boolean {
    return this.closedWith !== undefined;
  }

  /** Sends a request; rejects when the peer answers with an error, after `timeoutMs`, or when the connection closes. */
  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} got no answer in ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** Sends a notification. Does nothing once the connection is closed. */
  notify(method: string, params: unknown): void {
    if (this.closedWith) return;
    this.send({ jsonrpc: "2.0", method, params });
  }

  /** Stops reading and writing, and rejects requests still waiting with `reason`. */
  close(reason: Error): void {
    if (this.closedWith) return;
    this.closedWith = reason;
    this.input.off("data", this.onData);
    this.input.off("end", this.onEnd);
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(reason);
    }
  }

  private send(message: Message): void {
    this.output.write(encodeMessage(message));
  }

  private readonly onData = (chunk: Buffer): void => {
    let bodies: string[];
    try {
      bodies = this.decoder.push(chunk);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    for (const body of bodies) {
      if (this.closedWith) return;
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        this.fail(new Error(`peer sent a message that isn't JSON: ${JSON.stringify(body.slice(0, 200))}`));
        return;
      }
      this.dispatch(message);
    }
  };

  private readonly onEnd = (): void => {
    this.fail(new Error("the peer closed the stream"));
  };

  private readonly onStreamError = (error: Error): void => {
    this.fail(error);
  };

  private fail(reason: Error): void {
    if (this.closedWith) return;
    this.close(reason);
    this.handlers.onClose?.(reason);
  }

  private dispatch(message: unknown): void {
    if (!message || typeof message !== "object") return;
    const { id, method, params, result, error } = message as Record<string, unknown>;
    const hasId = typeof id === "number" || typeof id === "string";
    if (typeof method === "string") {
      if (hasId) void this.answer(id, method, params);
      else this.handlers.onNotification(method, params);
      return;
    }
    if (!hasId) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (error && typeof error === "object") {
      const { code, message: text } = error as Partial<ResponseError>;
      pending.reject(new RpcError(typeof code === "number" ? code : ErrorCode.InternalError, `${pending.method}: ${String(text)}`));
    } else {
      pending.resolve(result);
    }
  }

  private async answer(id: RequestId, method: string, params: unknown): Promise<void> {
    let response: ResponseMessage;
    try {
      response = { jsonrpc: "2.0", id, result: (await this.handlers.onRequest(method, params)) ?? null };
    } catch (error) {
      response = {
        jsonrpc: "2.0",
        id,
        error: error instanceof RpcError
          ? { code: error.code, message: error.message, data: error.data }
          : { code: ErrorCode.InternalError, message: error instanceof Error ? error.message : String(error) },
      };
    }
    if (!this.closedWith) this.send(response);
  }
}
