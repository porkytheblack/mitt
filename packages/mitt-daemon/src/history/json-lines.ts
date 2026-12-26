import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/**
 * A file of JSON values, one per line: appended to as things happen, and
 * rewritten whole once it has grown. Synchronous, with one writer: the
 * daemon, which holds its home's lock. An append reaches the operating
 * system before it returns, so it outlasts the daemon's process; a rewrite
 * is synced to disk and swapped in whole.
 */
export class JsonLines {
  private fd: number;
  private size: number;
  private count: number;

  private constructor(
    private readonly file: string,
    fd: number,
    size: number,
    count: number,
  ) {
    this.fd = fd;
    this.size = size;
    this.count = count;
  }

  /**
   * Opens the file, creating it, with what it holds. A line that doesn't
   * parse is one a crash cut short; the file is rewritten without it, so the
   * next append starts on a line of its own.
   */
  static open(file: string): { readonly lines: JsonLines; readonly values: unknown[] } {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const values: unknown[] = [];
    let torn = text.length > 0 && !text.endsWith("\n");
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        values.push(JSON.parse(line));
      } catch {
        torn = true;
      }
    }
    const lines = new JsonLines(file, openSync(file, "a", 0o600), Buffer.byteLength(text), values.length);
    if (torn) lines.rewrite(values);
    return { lines, values };
  }

  /** Bytes in the file. */
  get bytes(): number {
    return this.size;
  }

  /** Values in the file. */
  get length(): number {
    return this.count;
  }

  /** Adds a value at the end. Once closed, nothing is written: what arrives as the daemon stops is let go. */
  append(value: unknown): void {
    if (this.fd < 0) return;
    const line = `${JSON.stringify(value)}\n`;
    writeSync(this.fd, line);
    this.size += Buffer.byteLength(line);
    this.count++;
  }

  /** Replaces the file's values with these, all at once. Once closed, does nothing. */
  rewrite(values: Iterable<unknown>): void {
    if (this.fd < 0) return;
    const temporary = `${this.file}.${process.pid}.tmp`;
    const fd = openSync(temporary, "w", 0o600);
    let size = 0;
    let count = 0;
    try {
      for (const value of values) {
        const line = `${JSON.stringify(value)}\n`;
        writeSync(fd, line);
        size += Buffer.byteLength(line);
        count++;
      }
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, this.file);
    closeSync(this.fd);
    this.fd = openSync(this.file, "a", 0o600);
    this.size = size;
    this.count = count;
  }

  close(): void {
    if (this.fd < 0) return;
    closeSync(this.fd);
    this.fd = -1;
  }
}
