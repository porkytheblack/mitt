import { chmod, cp, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { FoundryRuntime } from "glove-foundry";
import { Versioned, type Schema } from "./versioned.js";

/**
 * When a migration runs:
 * - `files`: before Foundry opens its data, with nothing else reading the
 *   daemon's home. For changes to files: moving them, splitting them,
 *   rewriting their format.
 * - `records`: with Foundry's runtime, before it starts any run. For changes
 *   to what is kept on projects and threads (their contexts), made through
 *   the runtime rather than by editing Foundry's own file.
 */
export type MigrationStage = "files" | "records";

/**
 * One change to the data a daemon keeps, run once. Its `id` names it in the
 * ledger forever: never rename or reuse one, and never edit a migration that
 * has shipped (write another). Migrations of one owner run in the order they
 * are listed. One that fails stops the daemon from starting, with the data as
 * the migrations before it left it; it runs again at the next start, so make
 * it safe to run twice.
 */
export interface Migration {
  readonly id: string;
  /** What it changes, for people. */
  readonly note: string;
  /** Default `files`. */
  readonly stage?: MigrationStage;
  /**
   * Makes the change. Returning `{ retry }` means it couldn't finish yet (an
   * older program still holds some of the data, say): it isn't recorded, the
   * owner's later migrations wait, and it runs again at the next start.
   */
  run(context: MigrationContext): Promise<void | { readonly retry: string }>;
}

export interface MigrationContext {
  /** The owner's directory: the app's data, or a plugin's own folder. */
  readonly dir: string;
  /** Foundry's runtime, in the `records` stage only. */
  readonly runtime?: FoundryRuntime;
  /** Copies a file or folder into this migration's backup before it is changed. Once per path; nothing for a path that doesn't exist. */
  backup(path: string): Promise<void>;
  /** Writes a file whole, through a temporary file, after backing up what was there. Keeps the old file's mode; a new file is owner-only unless `mode` says otherwise. */
  write(path: string, text: string, options?: { readonly mode?: number }): Promise<void>;
  log(line: string): void;
}

/** Who a list of migrations belongs to: the daemon, its app, or one plugin. Each has its own line in the ledger. */
export interface MigrationOwner {
  /** `daemon`, `app`, or `plugin:<name>`. */
  readonly name: string;
  readonly dir: string;
  readonly migrations: ReadonlyArray<Migration>;
}

export interface AppliedMigration {
  readonly id: string;
  readonly at: string;
}

export interface OwnerStatus {
  readonly name: string;
  readonly applied: ReadonlyArray<AppliedMigration & { readonly note?: string }>;
  readonly pending: ReadonlyArray<{ readonly id: string; readonly note: string; readonly stage: MigrationStage }>;
  /** Applied by a newer version of the program: this one doesn't know them. */
  readonly unknown: ReadonlyArray<string>;
}

/** The daemon's home was migrated by a newer version of the program, which may have changed formats this one would misread. */
export class NewerDataError extends Error {
  constructor(
    readonly home: string,
    readonly migrations: ReadonlyArray<string>,
  ) {
    super(
      `The data in ${home} was migrated by a newer version (${migrations.join(", ")}), which this one doesn't know. ` +
        "Update to that version, or start this one with a home of its own.",
    );
    this.name = "NewerDataError";
  }
}

export class MigrationFailedError extends Error {
  constructor(
    readonly owner: string,
    readonly id: string,
    readonly backups: string,
    cause: unknown,
  ) {
    super(
      `Migration ${owner}/${id} failed: ${cause instanceof Error ? cause.message : String(cause)}. ` +
        `What it had changed is backed up in ${backups}; it runs again at the next start.`,
      { cause },
    );
    this.name = "MigrationFailedError";
  }
}

interface LedgerV1 {
  readonly owners: Readonly<Record<string, { readonly applied: ReadonlyArray<AppliedMigration> }>>;
}

const ledgerV1: Schema<LedgerV1> = {
  parse(value) {
    const owners = (value as { owners?: unknown }).owners;
    if (typeof owners !== "object" || owners === null || Array.isArray(owners)) throw new Error("owners must be an object.");
    for (const [name, owner] of Object.entries(owners)) {
      const applied = (owner as { applied?: unknown })?.applied;
      if (!Array.isArray(applied) || !applied.every((item) => typeof item?.id === "string" && typeof item?.at === "string")) {
        throw new Error(`owners.${name}.applied must list { id, at }.`);
      }
    }
    return value as LedgerV1;
  },
};

/** The ledger's own format, versioned like any document. */
export const Ledger = Versioned.of<LedgerV1>({ name: "migration ledger", first: { version: 1, note: "applied migrations, by owner", schema: ledgerV1 } });

/** The ledger of a daemon's home. */
export const ledgerFile = (home: string) => join(home, "migrations.json");

async function readLedger(home: string): Promise<LedgerV1> {
  const file = ledgerFile(home);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { owners: {} };
    throw error;
  }
  return Ledger.read(JSON.parse(text), file).value;
}

async function writeLedger(home: string, ledger: LedgerV1): Promise<void> {
  await writeWhole(ledgerFile(home), `${JSON.stringify(Ledger.stamp(ledger), null, 2)}\n`, 0o600);
}

/** Where each owner stands: what ran, what will run at the next start, and what a newer version ran. Reads only. */
export async function migrationStatus(home: string, owners: ReadonlyArray<MigrationOwner>): Promise<OwnerStatus[]> {
  const ledger = await readLedger(home);
  const statuses = owners.map((owner) => statusOf(owner, ledger));
  const known = new Set(owners.map((owner) => owner.name));
  // Owners only a newer version has (a plugin this one lacks) are shown too.
  for (const [name, entry] of Object.entries(ledger.owners)) {
    if (!known.has(name)) statuses.push({ name, applied: entry.applied, pending: [], unknown: [] });
  }
  return statuses;
}

function statusOf(owner: MigrationOwner, ledger: LedgerV1): OwnerStatus {
  checkIds(owner);
  const applied = ledger.owners[owner.name]?.applied ?? [];
  const done = new Set(applied.map((item) => item.id));
  const notes = new Map(owner.migrations.map((migration) => [migration.id, migration.note]));
  return {
    name: owner.name,
    applied: applied.map((item) => ({ ...item, ...(notes.has(item.id) ? { note: notes.get(item.id)! } : {}) })),
    pending: owner.migrations.filter((migration) => !done.has(migration.id)).map((migration) => ({ id: migration.id, note: migration.note, stage: migration.stage ?? "files" })),
    unknown: applied.filter((item) => !notes.has(item.id)).map((item) => item.id),
  };
}

function checkIds(owner: MigrationOwner): void {
  const seen = new Set<string>();
  for (const { id } of owner.migrations) {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(id)) throw new Error(`${owner.name}: migration id "${id}" must be lowercase letters, digits, dots and dashes.`);
    if (seen.has(id)) throw new Error(`${owner.name}: two migrations are called "${id}".`);
    seen.add(id);
  }
}

export interface RunMigrationsOptions {
  readonly home: string;
  readonly owners: ReadonlyArray<MigrationOwner>;
  readonly stage: MigrationStage;
  /** Needed for the `records` stage. */
  readonly runtime?: FoundryRuntime;
  readonly log: (line: string) => void;
}

/**
 * Runs each owner's migrations of this stage that the ledger doesn't list,
 * recording each as it finishes. The caller holds the home's lock. Refuses
 * to run anything when a newer version has migrated the home.
 */
export async function runMigrations(options: RunMigrationsOptions): Promise<void> {
  const { home, owners, stage, runtime, log } = options;
  let ledger = await readLedger(home);
  const unknown = owners.flatMap((owner) => statusOf(owner, ledger).unknown.map((id) => `${owner.name}/${id}`));
  if (unknown.length) throw new NewerDataError(home, unknown);
  if (stage === "records" && !runtime) throw new Error("The records stage of migrations needs Foundry's runtime.");

  for (const owner of owners) {
    const done = new Set((ledger.owners[owner.name]?.applied ?? []).map((item) => item.id));
    for (const migration of owner.migrations) {
      if (done.has(migration.id)) continue;
      // A migration of the other stage waits for its own; those after it in the list still run in theirs.
      if ((migration.stage ?? "files") !== stage) continue;
      const backups = join(home, "backups", `${new Date().toISOString().replace(/[:.]/g, "-")}-${owner.name.replace(/[^a-z0-9.-]/gi, "-")}-${migration.id}`);
      const context = contextFor(home, owner, backups, log, runtime);
      let outcome: void | { readonly retry: string };
      try {
        outcome = await migration.run(context);
      } catch (error) {
        throw new MigrationFailedError(owner.name, migration.id, backups, error);
      }
      if (outcome && "retry" in outcome) {
        log(`Migration ${owner.name}/${migration.id} will finish at a later start: ${outcome.retry}`);
        // The owner's later migrations may build on this one.
        break;
      }
      const applied = [...(ledger.owners[owner.name]?.applied ?? []), { id: migration.id, at: new Date().toISOString() }];
      ledger = { owners: { ...ledger.owners, [owner.name]: { applied } } };
      await writeLedger(home, ledger);
      log(`Migrated ${owner.name}: ${migration.note}`);
    }
  }
}

function contextFor(home: string, owner: MigrationOwner, backups: string, log: (line: string) => void, runtime?: FoundryRuntime): MigrationContext {
  const saved = new Set<string>();
  const backup = async (path: string) => {
    if (saved.has(path)) return;
    saved.add(path);
    if (!(await exists(path))) return;
    const inside = relative(home, path);
    const target = inside && !inside.startsWith("..") && !isAbsolute(inside) ? join(backups, inside) : join(backups, "outside", basename(path));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await cp(path, target, { recursive: true, preserveTimestamps: true });
  };
  return {
    dir: owner.dir,
    ...(runtime ? { runtime } : {}),
    backup,
    async write(path, text, options) {
      await backup(path);
      const mode = await stat(path).then((found) => found.mode & 0o777, () => options?.mode ?? 0o600);
      await writeWhole(path, text, mode);
    },
    log,
  };
}

async function writeWhole(file: string, text: string, mode: number): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.migrating`;
  await writeFile(temporary, text, { mode });
  await chmod(temporary, mode);
  await rename(temporary, file);
}

const exists = (path: string) => stat(path).then(() => true, () => false);
