// @ts-check
import { createReadStream, createWriteStream } from "node:fs";
import * as files from "node:fs/promises";
import { homedir, platform, release, tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { Line } from "./line.mjs";
import { changedEnv, startProcess, stopEverything } from "./process.mjs";

/**
 * @typedef {import("./line.mjs").Channel} Channel
 * @typedef {import("node:fs").Stats | import("node:fs").Dirent} Entry
 */

/** Begins the first thing the hands say, with what computer this is on the rest of that line. What comes before it is a shell's or a container's talk. */
export const HELLO = "\0hands on the line, 1: ";

/** Streams of a channel, numbered as a program's own are. */
export const STDIN = 0;
export const STDOUT = 1;
export const STDERR = 2;

/** @param {Entry} entry */
const kindOf = (entry) => (entry.isFile() ? "file" : entry.isDirectory() ? "folder" : entry.isSymbolicLink() ? "link" : "other");

/** @param {import("node:fs").Stats} stats */
const described = (stats) => ({ kind: kindOf(stats), size: stats.size, mode: stats.mode, mtimeMs: stats.mtimeMs });

/**
 * What a computer does for whoever holds the other end of its line. Each takes
 * what was asked and the channel it was asked on, and its result is the answer.
 * @type {Record<string, (asked: any, channel: Channel) => Promise<unknown>>}
 */
const DOES = {
  stat: async ({ path }) => described(await files.stat(path)),
  lstat: async ({ path }) => described(await files.lstat(path)),
  readdir: async ({ path }) => (await files.readdir(path, { withFileTypes: true })).map((entry) => [entry.name, kindOf(entry)]),
  realpath: ({ path }) => files.realpath(path),
  access: ({ path }) => files.access(path),
  mkdir: ({ path }) => files.mkdir(path, { recursive: true }),
  rm: ({ path, recursive = false, force = false }) => files.rm(path, { recursive, force }),
  rename: ({ from, to }) => files.rename(from, to),
  readFile: ({ path }, channel) => pipeline(createReadStream(path), channel.writable(STDOUT)),
  writeFile: ({ path, mode }, channel) => pipeline(channel.readable(STDIN), createWriteStream(path, { mode })),

  async start({ command, args, cwd, env, input }, channel) {
    const program = await startProcess(command, args, { cwd, env: changedEnv(process.env, env), input });
    channel.said = () => program.stop();
    channel.closed.then(program.stop, program.stop);
    channel.say({ started: true });
    if (input) pipeline(channel.readable(STDIN), program.stdin).catch(() => undefined);
    await Promise.all([pipeline(program.stdout, channel.writable(STDOUT)), pipeline(program.stderr, channel.writable(STDERR))]);
    return program.exited;
  },
};

/**
 * Serves this computer over a line, until the line ends.
 * @param {import("node:stream").Readable} from
 * @param {import("node:stream").Writable} to
 */
export async function serve(from, to) {
  const line = new Line(to, {
    side: "away",
    opened(channel) {
      const { do: name } = channel.asked;
      const does = Object.hasOwn(DOES, name) ? DOES[name] : undefined;
      Promise.resolve()
        .then(() => (does ? does(channel.asked, channel) : Promise.reject(new Error(`These hands can't do "${name}".`))))
        .then(
          (ok) => channel.close({ ok }),
          (error) => channel.close({ error: { message: error.message, code: error.code } }),
        );
    },
  });
  from.on("data", (bytes) => line.take(bytes));
  for (const event of ["end", "close", "error"]) from.on(event, () => line.lose(new Error("The line ended.")));
  to.write(`${HELLO}${JSON.stringify({ tmp: tmpdir(), home: homedir(), platform: platform(), release: release() })}\n`);
  await line.lost;
  await stopEverything();
}
