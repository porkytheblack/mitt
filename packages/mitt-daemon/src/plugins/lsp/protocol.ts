import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ErrorCode, RpcError } from "./jsonrpc.js";

/**
 * The part of the Language Server Protocol the plugin speaks: what it tells a
 * server it can do, what it reads from what servers send, and how it answers
 * the requests servers make of their client. Servers are other people's
 * programs, so what they send is checked before it's used.
 */

export interface Position {
  /** Zero-based. */
  readonly line: number;
  /** Zero-based, in UTF-16 code units. */
  readonly character: number;
}

export interface Diagnostic {
  readonly range: { readonly start: Position; readonly end: Position };
  /** 1 error, 2 warning, 3 information, 4 hint. */
  readonly severity?: number;
  readonly message: string;
  readonly source?: string;
}

export const ERROR_SEVERITY = 1;

export interface PublishedDiagnostics {
  /** The file's path, decoded from the URI the server sent. */
  readonly path: string;
  /** The document version they are for, when the server says. */
  readonly version?: number;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

export function fileUri(path: string): string {
  return pathToFileURL(path).href;
}

/**
 * Reads `textDocument/publishDiagnostics` params. The URI is turned back into
 * a path because servers encode URIs their own way (`%40` for `@`, say), so
 * comparing URI strings would miss files. Malformed diagnostics are dropped.
 */
export function parsePublishDiagnostics(params: unknown): PublishedDiagnostics | undefined {
  if (!isRecord(params) || typeof params.uri !== "string" || !Array.isArray(params.diagnostics)) return undefined;
  let path: string;
  try {
    path = fileURLToPath(params.uri);
  } catch {
    return undefined;
  }
  return {
    path,
    version: typeof params.version === "number" ? params.version : undefined,
    diagnostics: params.diagnostics.filter(isDiagnostic),
  };
}

function isDiagnostic(value: unknown): value is Diagnostic {
  if (!isRecord(value) || typeof value.message !== "string" || !isRecord(value.range)) return false;
  const { start, end } = value.range;
  return isPosition(start) && isPosition(end)
    && (value.severity === undefined || typeof value.severity === "number")
    && (value.source === undefined || typeof value.source === "string");
}

function isPosition(value: unknown): value is Position {
  return isRecord(value) && typeof value.line === "number" && typeof value.character === "number";
}

/** What the plugin tells a server in `initialize`: one workspace folder, and that it wants diagnostics. */
export function initializeParams(root: string, initializationOptions: unknown): Record<string, unknown> {
  return {
    // Servers watch this process and exit when it's gone, so a daemon that dies hard leaves none behind.
    processId: process.pid,
    clientInfo: { name: "mitt-daemon" },
    rootUri: fileUri(root),
    rootPath: root,
    workspaceFolders: workspaceFolders(root),
    initializationOptions: initializationOptions ?? null,
    capabilities: {
      workspace: { configuration: true, workspaceFolders: true },
      textDocument: {
        synchronization: { dynamicRegistration: false, willSave: false, willSaveWaitUntil: false, didSave: true },
        publishDiagnostics: { relatedInformation: false, versionSupport: true },
      },
      window: { workDoneProgress: true },
    },
  };
}

function workspaceFolders(root: string): Array<{ uri: string; name: string }> {
  return [{ uri: fileUri(root), name: basename(root) }];
}

/** Whether the server's `initialize` result asks for the file's text in `didSave`. */
export function wantsTextOnSave(initializeResult: unknown): boolean {
  if (!isRecord(initializeResult) || !isRecord(initializeResult.capabilities)) return false;
  const sync = initializeResult.capabilities.textDocumentSync;
  return isRecord(sync) && isRecord(sync.save) && sync.save.includeText === true;
}

/**
 * Answers a request a server makes of its client. A server that gets no
 * answer may wait for one forever, so every request gets one: the plugin
 * has no settings to give, registers nothing dynamically and shows no
 * progress, and says so in the replies the protocol allows for that.
 */
export function answerServerRequest(root: string, method: string, params: unknown): unknown {
  switch (method) {
    case "workspace/configuration":
      return configurationItems(params).map(() => null);
    case "workspace/workspaceFolders":
      return workspaceFolders(root);
    case "client/registerCapability":
    case "client/unregisterCapability":
    case "window/workDoneProgress/create":
      return null;
    default:
      throw new RpcError(ErrorCode.MethodNotFound, `mitt-daemon does not handle ${method}`);
  }
}

function configurationItems(params: unknown): unknown[] {
  return isRecord(params) && Array.isArray(params.items) ? params.items : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
