/**
 * Documents that say which version of their format they are, and every
 * version a reader still understands: each with the schema it was written
 * in, and the step that turns it into the next. A file a person writes, or
 * one that travels between machines (a config, a project's settings), is
 * read through one of these: an older version is brought up to the latest
 * in memory, a newer one is refused rather than misread.
 *
 *   const Config = Versioned.of({ name: "config", first: { version: 1, note: "…", schema: ConfigV1 } })
 *     .then(2, { note: "`verify` became an object", schema: ConfigV2, up: (v1) => ({ ...v1, verify: { checks: v1.verify } }) });
 *
 * A version's schema never changes once it has shipped: a change to the
 * format is a new version, with its own schema and an `up` from the last.
 */

/** What checks one version of a document: a zod schema fits, or a `parse` of your own that throws on what it refuses. */
export interface Schema<T> {
  parse(value: unknown): T;
}

export interface VersionStep<T> {
  /** What this version changed, for people: shown by status commands and in errors. */
  readonly note: string;
  readonly schema: Schema<T>;
}

export interface ReadResult<T> {
  /** The document in the latest version's format, checked by its schema. Without the version field. */
  readonly value: T;
  /** The version it was written in. */
  readonly from: number;
  /** Whether it was older than the latest, so `value` differs from what was read and writing it back upgrades it. */
  readonly migrated: boolean;
}

export interface VersionedOptions<T> {
  /** What the documents are, for errors: "Mitt config". A read can name the file instead. */
  readonly name: string;
  /** The field that holds the version. Default `version`. */
  readonly field?: string;
  readonly first: VersionStep<T> & { readonly version: number };
  /**
   * The version of a document without the field. Default: the first version.
   * Set it below `first.version` when older versions are no longer read here
   * (a data migration upgraded every such file): one is then refused with
   * `RetiredVersionError` rather than misread.
   */
  readonly unversioned?: number;
  /** Turns a schema's error into lines for people, such as zod's `prettifyError`. */
  readonly describe?: (error: unknown) => string;
}

interface Step {
  readonly version: number;
  readonly note: string;
  readonly schema: Schema<unknown>;
  /** From the previous version; absent on the first. */
  readonly up?: (previous: unknown) => unknown;
}

/** Written by a newer version of the program than this one: reading it could lose what it added. */
export class NewerVersionError extends Error {
  constructor(
    readonly source: string,
    readonly version: number,
    readonly latest: number,
  ) {
    super(`${source} is version ${version}, written by a newer version of this program; this one reads up to version ${latest}. Update it to use this file.`);
    this.name = "NewerVersionError";
  }
}

/** In a version this reader no longer understands: a data migration upgrades such files. */
export class RetiredVersionError extends Error {
  constructor(
    readonly source: string,
    readonly version: number,
    readonly oldest: number,
  ) {
    super(`${source} is version ${version}; this program reads it only once it is upgraded to version ${oldest} or later.`);
    this.name = "RetiredVersionError";
  }
}

/** Doesn't match the schema of the version it says it is, or a step between versions made something the next one refuses. */
export class DocumentShapeError extends Error {
  constructor(
    readonly source: string,
    readonly version: number,
    detail: string,
    options?: { cause?: unknown },
  ) {
    super(`${source} (version ${version}) ${detail}`, options);
    this.name = "DocumentShapeError";
  }
}

export class Versioned<T> {
  private constructor(
    readonly name: string,
    readonly field: string,
    private readonly steps: ReadonlyArray<Step>,
    private readonly unversioned: number,
    private readonly describe: (error: unknown) => string,
  ) {}

  static of<T>(options: VersionedOptions<T>): Versioned<T> {
    const { first } = options;
    if (!Number.isInteger(first.version) || first.version < 1) throw new Error(`${options.name}: versions are whole numbers from 1.`);
    const unversioned = options.unversioned ?? first.version;
    if (!Number.isInteger(unversioned) || unversioned < 0 || unversioned > first.version) {
      throw new Error(`${options.name}: unversioned must be a whole number no later than the first version.`);
    }
    return new Versioned<T>(
      options.name,
      options.field ?? "version",
      [{ version: first.version, note: first.note, schema: first.schema }],
      unversioned,
      options.describe ?? describeError,
    );
  }

  /** The next version: its schema, and how a document in the version before becomes one. */
  then<U>(version: number, step: VersionStep<U> & { readonly up: (previous: T) => U }): Versioned<U> {
    if (version !== this.latest + 1) throw new Error(`${this.name}: version ${version} must follow ${this.latest}.`);
    return new Versioned<U>(
      this.name,
      this.field,
      [...this.steps, { version, note: step.note, schema: step.schema, up: step.up as (previous: unknown) => unknown }],
      this.unversioned,
      this.describe,
    );
  }

  /** The version documents are written in. */
  get latest(): number {
    return this.steps.at(-1)!.version;
  }

  /** The oldest version this reader understands. */
  get oldest(): number {
    return this.steps[0]!.version;
  }

  /** Every version this reader understands, oldest first, with what it changed. */
  get history(): ReadonlyArray<{ readonly version: number; readonly note: string }> {
    return this.steps.map(({ version, note }) => ({ version, note }));
  }

  /** The version a document says it is: its field, or `unversioned` without one. */
  versionOf(document: unknown, source = this.name): number {
    if (!isRecord(document)) throw new DocumentShapeError(source, this.unversioned, "is not a JSON object.");
    const value = document[this.field];
    if (value === undefined) return this.unversioned;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new DocumentShapeError(source, this.unversioned, `has "${this.field}": ${JSON.stringify(value)}, which is not a version number.`);
    }
    return value;
  }

  /**
   * The document in the latest format. Each step's result is checked by the
   * next version's schema, so a step that goes wrong is caught here, not by
   * whatever reads the value.
   */
  read(document: unknown, source = this.name): ReadResult<T> {
    const from = this.versionOf(document, source);
    if (from > this.latest) throw new NewerVersionError(source, from, this.latest);
    if (from < this.oldest) throw new RetiredVersionError(source, from, this.oldest);
    const body: Record<string, unknown> = { ...(document as Record<string, unknown>) };
    delete body[this.field];
    let index = from - this.oldest;
    let value: unknown;
    try {
      value = this.steps[index]!.schema.parse(body);
    } catch (error) {
      throw new DocumentShapeError(source, from, `doesn't match its format:\n${this.describe(error)}`, { cause: error });
    }
    for (index++; index < this.steps.length; index++) {
      const step = this.steps[index]!;
      try {
        value = step.schema.parse(step.up!(value));
      } catch (error) {
        throw new DocumentShapeError(source, from, `couldn't be upgraded to version ${step.version} (${step.note}):\n${this.describe(error)}`, { cause: error });
      }
    }
    return { value: value as T, from, migrated: from < this.latest };
  }

  /** The document as it is written: the latest version's number first, then the value. */
  stamp(value: T): Record<string, unknown> {
    const rest: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    delete rest[this.field];
    return { [this.field]: this.latest, ...rest };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));
