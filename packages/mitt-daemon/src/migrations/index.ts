import { join } from "node:path";
import type { DaemonApp } from "../app.js";
import type { DaemonPlugin } from "../plugin.js";
import type { DaemonPaths } from "../state.js";
import type { Migration, MigrationOwner } from "./store.js";

export * from "./store.js";
export * from "./versioned.js";

/**
 * The daemon's own migrations: its run history and what it keeps on projects
 * and threads. None yet; a change to those formats adds one here.
 */
export const DAEMON_MIGRATIONS: ReadonlyArray<Migration> = [];

/** Whose migrations a daemon runs, in order: its own, its app's, then each plugin's in its own folder. */
export function migrationOwners(paths: DaemonPaths, app: Pick<DaemonApp, "migrations">, plugins: ReadonlyArray<Pick<DaemonPlugin, "name" | "migrations">>): MigrationOwner[] {
  return [
    { name: "daemon", dir: paths.home, migrations: DAEMON_MIGRATIONS },
    { name: "app", dir: paths.data, migrations: app.migrations ?? [] },
    ...plugins.map((plugin) => ({ name: `plugin:${plugin.name}`, dir: join(paths.plugins, plugin.name), migrations: plugin.migrations ?? [] })),
  ];
}
