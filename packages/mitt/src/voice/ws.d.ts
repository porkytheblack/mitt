/*
 * Of `ws`, what calls use. Its own types come in a package of their own, which
 * Mitt does without.
 */
declare module "ws" {
  import type { EventEmitter } from "node:events";
  import type { IncomingMessage } from "node:http";
  import type { Duplex } from "node:stream";

  export type RawData = Buffer | ArrayBuffer | Buffer[];

  export class WebSocket extends EventEmitter {
    constructor(address: string, options?: { readonly headers?: Readonly<Record<string, string>> });
    readonly readyState: number;
    readonly OPEN: number;
    send(data: string | ArrayBufferLike | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
    terminate(): void;
    ping(): void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as WebSocketLike of glove-voice-s2s has it
    addEventListener(type: string, listener: (event: any) => void): void;
    on(event: "message", listener: (data: RawData, isBinary: boolean) => void): this;
    on(event: "close", listener: (code: number, reason: Buffer) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    on(event: "open" | "pong", listener: () => void): this;
    on(event: "unexpected-response", listener: (request: unknown, response: IncomingMessage) => void): this;
  }

  export class WebSocketServer extends EventEmitter {
    constructor(options: { readonly noServer: true } | { readonly port: number; readonly host: string });
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, taken: (socket: WebSocket, request: IncomingMessage) => void): void;
    address(): { readonly port: number };
    close(done?: () => void): void;
    readonly clients: ReadonlySet<WebSocket>;
    on(event: "connection", listener: (socket: WebSocket, request: IncomingMessage) => void): this;
    on(event: "listening", listener: () => void): this;
  }
}
