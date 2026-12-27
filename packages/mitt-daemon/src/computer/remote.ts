import { Readable, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import type { Computer, ComputerFiles, Exit, FileEntry, FileStats, Process, StartOptions } from "./computer.js";
import { HELLO, STDERR, STDIN, STDOUT } from "./hands.mjs";
import { Line, LineLostError, type Channel } from "./line.mjs";

/** What the hands at the other end say and hear. */
export interface HandsLine {
  readonly from: Readable;
  readonly to: Writable;
  /** What there is to know when it ends before the hands have said a word, such as a container that isn't there. */
  readonly whyNot?: () => string | undefined;
}

export interface RemoteComputer extends Computer {
  /** Resolves with why, once the line is gone. What ran over it has been stopped by then, or is about to be. */
  readonly lost: Promise<Error>;
  /** Ends the line, and with it what was started over it. */
  close(): void;
}

/** How long the hands may take to say hello. A machine that has just been woken is slow. */
const HELLO_MS = 30_000;
/** Most that may come before the hello, and how much of it is told when there is none. */
const PREAMBLE_BYTES = 64 * 1024;
const TOLD_CHARS = 1_000;
/** The largest file read whole: one is held in memory, and the other side may lie about how large it is. */
const LARGEST_FILE_BYTES = 256 * 1024 * 1024;

/**
 * The computer at the other end of a line that `handsCommand` serves. What
 * comes from there is taken as anyone's word: it is checked, and it can break
 * the line but nothing else.
 */
export async function connectComputer(line: HandsLine, { helloMs = HELLO_MS } = {}): Promise<RemoteComputer> {
  const { hands, about } = await hello(line, helloMs);
  return {
    ...about,
    files: filesOver(hands),
    start: (command, args, options) => startOver(hands, command, args, options),
    lost: hands.line.lost,
    close: () => hands.line.lose(new LineLostError("The line was closed.")),
  };
}

/** The computer whose hands were started as this program, by whatever leads there. What that complains about says why, when it comes to nothing. */
export function computerOf(hands: Process, options?: { readonly helloMs?: number }): Promise<RemoteComputer> {
  return connectComputer({ from: hands.stdout, to: hands.stdin, whyNot: complaintOf(hands) }, options);
}

/** Keeps the end of what a program complains about, and reads the rest of it away. */
export function complaintOf({ stderr }: Pick<Process, "stderr">): () => string {
  let complaint = "";
  stderr.on("data", (chunk: Buffer) => (complaint = (complaint + chunk.toString("utf8")).slice(-TOLD_CHARS)));
  return () => complaint.trim();
}

type About = Pick<Computer, "tmp" | "home" | "platform" | "release">;

class Hands {
  constructor(readonly line: Line) {}

  open(what: string, asked: object): Channel {
    return this.line.open({ do: what, ...asked });
  }

  ask(what: string, asked: object): Promise<unknown> {
    return this.open(what, asked).closed;
  }
}

/** Waits for the hands to say hello, and gives them the line. */
function hello({ from, to, whyNot }: HandsLine, helloMs: number): Promise<{ readonly hands: Hands; readonly about: About }> {
  return new Promise((resolve, reject) => {
    // The other side has nothing to ask of this one.
    const line = new Line(to, { side: "home", opened: (channel) => channel.close({ error: { message: "Nothing here is yours to ask." } }) });
    let before: Buffer | undefined = Buffer.alloc(0);
    const over = (why: string) => {
      clearTimeout(timer);
      const error = new LineLostError(why);
      line.lose(error);
      reject(error);
    };
    /** It ended. Before the hello, what it said instead tells more. */
    const ended = () => over((before && (whyNot?.() || before.toString("utf8")).trim().slice(-TOLD_CHARS)) || "The line to the machine ended.");
    const timer = setTimeout(() => over("The machine didn't answer in time."), helloMs);
    from.on("data", (bytes: Buffer) => {
      if (!before) return line.take(bytes);
      before = Buffer.concat([before, bytes]);
      const at = before.indexOf(HELLO);
      const end = at < 0 ? -1 : before.indexOf("\n", at);
      if (end < 0) {
        if (before.length > PREAMBLE_BYTES) over("The machine says something else than was expected.");
        return;
      }
      const about = aboutOf(before.toString("utf8", at + HELLO.length, end));
      if (!about) return over("The machine doesn't say what it is.");
      const rest = before.subarray(end + 1);
      before = undefined;
      clearTimeout(timer);
      resolve({ hands: new Hands(line), about });
      if (rest.length > 0) line.take(rest);
    });
    from.on("error", (error) => over(`The line to the machine broke: ${error.message}`));
    from.on("end", ended);
    from.on("close", ended);
  });
}

function aboutOf(text: string): About | undefined {
  try {
    const { tmp, home, platform, release } = Object(JSON.parse(text)) as Record<string, unknown>;
    if ([tmp, home, platform, release].every((fact) => typeof fact === "string")) return { tmp, home, platform, release } as About;
  } catch {
    // Said below: it doesn't say what it is.
  }
  return undefined;
}

/** How a file, or a name in a folder, is described. */
class Kind {
  constructor(private readonly kind: unknown) {}
  isFile = () => this.kind === "file";
  isDirectory = () => this.kind === "folder";
  isSymbolicLink = () => this.kind === "link";
}

function filesOver(hands: Hands): ComputerFiles {
  const statsOf = async (what: "stat" | "lstat", path: string): Promise<FileStats> => {
    const { kind, size, mode, mtimeMs } = Object(await hands.ask(what, { path })) as Record<string, unknown>;
    return Object.assign(new Kind(kind), { size: Number(size) || 0, mode: Number(mode) || 0, mtimeMs: Number(mtimeMs) || 0 });
  };
  const entries = async (path: string): Promise<FileEntry[]> =>
    listOf(await hands.ask("readdir", { path })).map((entry) => {
      const [name, kind] = listOf(entry);
      return Object.assign(new Kind(kind), { name: nameOf(name) });
    });
  const bytesOf = async (path: string): Promise<Buffer> => {
    const channel = hands.open("readFile", { path });
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = channel.readable(STDOUT);
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= LARGEST_FILE_BYTES) chunks.push(chunk);
      else channel.giveUp(new Error(`${path} is too large to read whole.`));
    });
    await Promise.all([channel.closed, finished(stream)]);
    return Buffer.concat(chunks, size);
  };
  return {
    stat: (path) => statsOf("stat", path),
    lstat: (path) => statsOf("lstat", path),
    realpath: async (path) => String(await hands.ask("realpath", { path })),
    access: async (path) => void (await hands.ask("access", { path })),
    async mkdir(path) {
      const first = await hands.ask("mkdir", { path });
      return typeof first === "string" ? first : undefined;
    },
    rm: async (path, { recursive, force } = {}) => void (await hands.ask("rm", { path, recursive, force })),
    rename: async (from, to) => void (await hands.ask("rename", { from, to })),
    readdir: (async (path: string, options?: { readonly withFileTypes: true }) => {
      const found = await entries(path);
      return options?.withFileTypes ? found : found.map((entry) => entry.name);
    }) as ComputerFiles["readdir"],
    readFile: (async (path: string, encoding?: "utf8") => {
      const bytes = await bytesOf(path);
      return encoding ? bytes.toString(encoding) : bytes;
    }) as ComputerFiles["readFile"],
    async writeFile(path, data, { mode } = {}) {
      const channel = hands.open("writeFile", { path, mode });
      // When it can't be written, the answer says why; the stream only says that it was cut off.
      pipeline(Readable.from([typeof data === "string" ? Buffer.from(data) : data]), channel.writable(STDIN)).catch(() => undefined);
      await channel.closed;
    },
  };
}

async function startOver(hands: Hands, command: string, args: ReadonlyArray<string>, { cwd, env = {}, input = false }: StartOptions = {}): Promise<Process> {
  // JSON leaves out what is undefined.
  const changes = Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value ?? null]));
  const channel = hands.open("start", { command, args, cwd, env: changes, input });
  await Promise.race([new Promise<void>((started) => (channel.said = () => started())), channel.closed]);
  const stdout = channel.readable(STDOUT);
  const stderr = channel.readable(STDERR);
  const read = [stdout, stderr].map((stream) => finished(stream).catch(() => undefined));
  const exited = channel.closed.then((answer) => Promise.all(read).then(() => exitOf(answer)));
  // Whoever cares looks at it. Nobody having looked is no reason to stop this process.
  exited.catch(() => undefined);
  return {
    stdin: input ? channel.writable(STDIN) : new Writable({ write: (_chunk, _encoding, done) => done() }),
    stdout,
    stderr,
    exited,
    stop: () => channel.say({ stop: true }),
  };
}

function exitOf(answer: unknown): Exit {
  const { code, signal, leftRunning } = Object(answer) as Record<string, unknown>;
  return {
    code: typeof code === "number" ? code : null,
    signal: typeof signal === "string" ? (signal as NodeJS.Signals) : null,
    leftRunning: leftRunning === true,
  };
}

function listOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("The machine's answer can't be read.");
  return value;
}

/** A name as a folder can hold it: one that is a path would lead whoever joins it somewhere else. */
function nameOf(value: unknown): string {
  if (typeof value !== "string" || value === "" || value === "." || value === ".." || value.includes("/")) throw new Error("The machine's answer can't be read.");
  return value;
}
