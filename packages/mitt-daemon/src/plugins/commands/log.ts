import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { sizeOf } from "../../text.js";

/** A file of the log is followed by the next one once it is this large. */
const FILE_BYTES = 256 * 1024;
/** So many files are kept: a server may talk for days. */
const MOST_FILES = 4;

/** A stretch of a log. */
export interface Stretch {
  readonly text: string;
  /** Where the log ended as this was read. */
  readonly end: number;
}

/**
 * What a command prints, on disk. Places in it are counted in bytes from its
 * very first one, and each file is named by the place it begins at. So a
 * place means the same when the oldest files are gone, and in the next daemon.
 */
export class OutputLog {
  private writer?: { readonly file: string; readonly stream: WriteStream };

  private constructor(
    private readonly dir: string,
    /** The places the files begin at. */
    private starts: number[],
    private written: number,
  ) {}

  static async open(dir: string): Promise<OutputLog> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const starts = (await readdir(dir)).map((name) => Number(/^(\d+)\.log$/.exec(name)?.[1] ?? NaN)).filter(Number.isInteger).sort((a, b) => a - b);
    const last = starts.at(-1);
    return new OutputLog(dir, starts, last === undefined ? 0 : last + (await stat(join(dir, `${last}.log`))).size);
  }

  /** Where it ends. */
  get end(): number {
    return this.written;
  }

  add(text: string): void {
    const bytes = Buffer.from(text);
    if (this.starts.length === 0 || this.written - this.starts.at(-1)! >= FILE_BYTES) this.begin();
    this.written += bytes.length;
    this.stream().write(bytes);
  }

  /** What was printed from a place on. Of more than `most` bytes, the first and the last part. */
  async since(from: number, most: number): Promise<Stretch> {
    await this.flushed();
    const end = this.written;
    const start = Math.min(Math.max(from, this.starts[0] ?? 0), end);
    const half = Math.floor(most / 2);
    const parts = end - start <= most ? [await this.slice(start, end)] : [await this.slice(start, start + half), await this.slice(end - half, end)];
    const cut = end - from - Math.min(end - start, 2 * half);
    // What is gone was before all of it, or between its two parts.
    return { text: (cut > 0 && parts.length === 1 ? ["", ...parts] : parts).join(`${parts.length > 1 ? "\n\n" : ""}… ${sizeOf(cut)} cut …\n\n`), end };
  }

  /** The last of it. */
  async tail(most: number): Promise<Stretch> {
    await this.flushed();
    return { text: await this.slice(Math.max(this.written - most, this.starts[0] ?? 0), this.written), end: this.written };
  }

  /** Nothing is added any more. */
  async close(): Promise<void> {
    await this.flushed();
    this.writer?.stream.end();
    this.writer = undefined;
  }

  private begin(): void {
    this.writer?.stream.end();
    this.writer = undefined;
    this.starts.push(this.written);
    for (const old of this.starts.splice(0, Math.max(0, this.starts.length - MOST_FILES))) void rm(this.fileAt(old), { force: true }).catch(() => undefined);
  }

  private stream(): WriteStream {
    const file = this.fileAt(this.starts.at(-1)!);
    if (this.writer?.file !== file) {
      const stream = createWriteStream(file, { flags: "a", mode: 0o600 });
      // A full disk loses what a command prints, not the command.
      stream.on("error", () => undefined);
      this.writer = { file, stream };
    }
    return this.writer.stream;
  }

  private flushed(): Promise<void> {
    const stream = this.writer?.stream;
    return new Promise((resolve) => (stream?.writable ? stream.write("", () => resolve()) : resolve()));
  }

  /** The characters that are whole between two places. */
  private async slice(from: number, to: number): Promise<string> {
    const parts: Buffer[] = [];
    for (const [index, start] of this.starts.entries()) {
      const end = this.starts[index + 1] ?? this.written;
      if (end > from && start < to) parts.push(await readPart(this.fileAt(start), Math.max(from, start) - start, Math.min(to, end) - start));
    }
    const bytes = Buffer.concat(parts);
    let first = 0;
    while (first < bytes.length && first < 4 && (bytes[first]! & 0xc0) === 0x80) first++;
    return new StringDecoder("utf8").write(bytes.subarray(first));
  }

  private fileAt(start: number): string {
    return join(this.dir, `${start}.log`);
  }
}

/** Part of a file. One that is gone has nothing in it: the log went on meanwhile. */
async function readPart(file: string, from: number, to: number): Promise<Buffer> {
  const handle = await open(file).catch(() => undefined);
  if (!handle) return Buffer.alloc(0);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(to - from), 0, to - from, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
