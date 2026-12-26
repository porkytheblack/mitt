import type { Migration } from "mitt-daemon";

/**
 * Changes to Mitt's data in the daemon's data directory, as its formats
 * change: run once each, in this order, as the daemon starts (mitt-daemon's
 * migrations). Each one knows the format it upgrades from, frozen here as it
 * was written, and writes exactly the format of its time, so a later change
 * to the current code can't change what it does. To change a format: write
 * the new format's reader, then add a migration at the end of this list.
 * Never edit or reorder one that has shipped. None has yet.
 */
export const mittMigrations: ReadonlyArray<Migration> = [];
