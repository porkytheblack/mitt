import type { Readable, Writable } from "node:stream";

/**
 * Where a workspace's files and programs are: this computer, or a machine at
 * the other end of a line. Whoever works on a workspace goes through this and
 * needn't know which it is.
 */
export interface Computer {
  /** Its files, by absolute paths. */
  readonly files: ComputerFiles;
  /**
   * Starts a program in a process group of its own. Resolves once it runs,
   * and rejects when it can't be started (`ENOENT` when there is no such
   * program, or no such folder to run it in).
   */
  start(command: string, args: ReadonlyArray<string>, options?: StartOptions): Promise<Process>;
  /** Where files go that nobody means to keep. */
  readonly tmp: string;
  /** The home folder of whoever the programs run as. */
  readonly home: string;
  /** As `os.platform()` and `os.release()` say it there. */
  readonly platform: string;
  readonly release: string;
}

/** The part of `node:fs/promises` that is the same wherever the files are. Errors carry node's `code`. */
export interface ComputerFiles {
  readFile(path: string): Promise<Buffer>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string | Uint8Array, options?: { readonly mode?: number }): Promise<void>;
  stat(path: string): Promise<FileStats>;
  lstat(path: string): Promise<FileStats>;
  readdir(path: string): Promise<string[]>;
  readdir(path: string, options: { readonly withFileTypes: true }): Promise<FileEntry[]>;
  realpath(path: string): Promise<string>;
  access(path: string): Promise<void>;
  mkdir(path: string, options: { readonly recursive: true }): Promise<string | undefined>;
  rm(path: string, options?: { readonly recursive?: boolean; readonly force?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

interface FileKind {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FileStats extends FileKind {
  readonly size: number;
  readonly mode: number;
  readonly mtimeMs: number;
}

export interface FileEntry extends FileKind {
  readonly name: string;
}

export interface StartOptions {
  readonly cwd?: string;
  /** Changes to the computer's own environment: `undefined` takes a variable out of it. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The program reads what is written to `stdin`. Without this it finds nothing there, as with `</dev/null`. */
  readonly input?: boolean;
}

export interface Process {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  /**
   * Resolves when it has ended and everything it wrote has been read, so read
   * or `resume()` both of its outputs. Rejects when the line to the computer
   * it ran on is lost.
   */
  readonly exited: Promise<Exit>;
  /** Its process group, when it runs on this computer. */
  readonly group?: number;
  /** Stops it and everything it started: asked to end, and made to after two seconds. */
  stop(): void;
}

export interface Exit {
  /** Null when a signal ended it. */
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  /** Something it had started still ran when it ended (`server &`), and was then stopped. */
  readonly leftRunning: boolean;
}
