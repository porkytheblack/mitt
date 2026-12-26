import { isAbsolute, resolve } from "node:path";
import { InvalidRequestError } from "../../errors.js";

/**
 * Checks the params of the plugin's methods, which arrive over HTTP from
 * any client, and turns them into what the service takes: absolute,
 * normalized paths. Each error names the method and the field.
 */

export interface DiagnosticsParams {
  readonly instanceId: string;
  /** Where the files are and the servers run: the project root or a thread's worktree. */
  readonly root: string;
  /** The project `root` belongs to, whose trust decides. Defaults to `root`. */
  readonly projectRoot: string;
  /** Absolute, or relative to `root`. */
  readonly files: ReadonlyArray<string>;
}

export function diagnosticsParams(params: unknown): DiagnosticsParams {
  const fields = record(params, "diagnostics");
  if (typeof fields.instanceId !== "string" || fields.instanceId === "") {
    throw new InvalidRequestError("lsp.diagnostics: instanceId must be a non-empty string");
  }
  const root = absolutePath(fields.root, "diagnostics", "root");
  const projectRoot = fields.projectRoot === undefined ? root : absolutePath(fields.projectRoot, "diagnostics", "projectRoot");
  if (!Array.isArray(fields.files) || !fields.files.every((file) => typeof file === "string" && file !== "")) {
    throw new InvalidRequestError("lsp.diagnostics: files must be an array of paths");
  }
  return { instanceId: fields.instanceId, root, projectRoot, files: fields.files.map((file: string) => resolve(root, file)) };
}

export function statusParams(params: unknown): { readonly root?: string } {
  const fields = record(params, "status");
  return { root: fields.root === undefined ? undefined : absolutePath(fields.root, "status", "root") };
}

export function stopParams(params: unknown): { readonly root: string } {
  return { root: absolutePath(record(params, "stop").root, "stop", "root") };
}

function record(params: unknown, method: string): Record<string, unknown> {
  if (params === undefined || params === null) return {};
  if (typeof params !== "object" || Array.isArray(params)) throw new InvalidRequestError(`lsp.${method}: params must be an object`);
  return params as Record<string, unknown>;
}

function absolutePath(value: unknown, method: string, field: string): string {
  if (typeof value !== "string" || !isAbsolute(value)) throw new InvalidRequestError(`lsp.${method}: ${field} must be an absolute path`);
  return resolve(value);
}
