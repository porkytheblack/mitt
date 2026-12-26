import { isAbsolute, normalize, relative, resolve, sep } from "node:path";
import { InvalidRequestError } from "../../errors.js";

/**
 * The params of the plugin's methods, read from JSON that came over HTTP.
 * Each reader throws an InvalidRequestError (HTTP 400) that names the method
 * and what is wrong.
 */

export interface ListParams {
  readonly root: string;
  readonly threadId?: string;
}

export interface DiffParams {
  readonly root: string;
  readonly runId: string;
  /** Relative to the root, with `/` between folders. */
  readonly path?: string;
}

export interface UndoParams {
  readonly root: string;
  readonly runId: string;
  readonly force: boolean;
}

export function listParams(params: unknown): ListParams {
  const input = new Params("list", params);
  return { root: input.root(), threadId: input.optionalText("threadId") };
}

export function diffParams(params: unknown): DiffParams {
  const input = new Params("diff", params);
  const root = input.root();
  return { root, runId: input.text("runId"), path: input.optionalPath("path", root) };
}

export function undoParams(params: unknown): UndoParams {
  const input = new Params("undo", params);
  return { root: input.root(), runId: input.text("runId"), force: input.flag("force") };
}

class Params {
  private readonly values: Readonly<Record<string, unknown>>;

  constructor(
    private readonly method: string,
    params: unknown,
  ) {
    if (typeof params !== "object" || params === null || Array.isArray(params)) {
      throw this.error('takes an object, such as { "root": "/path/to/project" }');
    }
    this.values = params as Readonly<Record<string, unknown>>;
  }

  root(): string {
    const root = this.values.root;
    if (typeof root !== "string" || !isAbsolute(root)) throw this.error('"root" must be an absolute path');
    return resolve(root);
  }

  text(key: string): string {
    const value = this.values[key];
    if (typeof value !== "string" || value === "") throw this.error(`"${key}" must be a non-empty string`);
    return value;
  }

  optionalText(key: string): string | undefined {
    return this.values[key] === undefined || this.values[key] === null ? undefined : this.text(key);
  }

  flag(key: string): boolean {
    const value = this.values[key];
    if (value === undefined || value === null) return false;
    if (typeof value !== "boolean") throw this.error(`"${key}" must be true or false`);
    return value;
  }

  /** A path inside `root`, given relative to it or absolute, as a relative path with `/` between folders. */
  optionalPath(key: string, root: string): string | undefined {
    const value = this.optionalText(key);
    if (value === undefined) return undefined;
    const rel = isAbsolute(value) ? relative(root, value) : normalize(value);
    if (rel === "" || rel === "." || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw this.error(`"${key}" must be a file inside the root`);
    }
    return rel.split(sep).join("/");
  }

  private error(problem: string): Error {
    return new InvalidRequestError(`checkpoints.${this.method}: ${problem}.`);
  }
}
