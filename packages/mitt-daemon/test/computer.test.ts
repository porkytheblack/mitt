import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { homedir, platform, tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { finished } from "node:stream/promises";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { computerOf, computerOnDemand, connectComputer, handsCommand, LineLostError, localComputer, thisComputer, type Computer, type Process, type RemoteComputer } from "../src/computer/index.js";
import { hello, Line } from "../src/line/line.mjs";

function startHands(): Promise<Process> {
  const [command, ...args] = handsCommand();
  return thisComputer.start(command!, args, { cwd: tmpdir(), input: true });
}

/** The hands as a machine runs them: a program of its own, with nothing of ours beside it. */
async function overALine(t: TestContext): Promise<RemoteComputer & { readonly hands: Process }> {
  const hands = await startHands();
  let said = "";
  hands.stderr.on("data", (chunk) => (said += chunk));
  const computer = await computerOf(hands);
  t.after(async () => {
    computer.close();
    await hands.exited;
    assert.equal(said, "", "the hands have nothing to complain about");
  });
  return Object.assign(computer, { hands });
}

async function folder(t: TestContext): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "mitt-computer-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

/** Runs a line of shell to its end. */
async function shell(computer: Computer, line: string, cwd: string, env?: Record<string, string | undefined>) {
  const program = await computer.start("bash", ["-c", line], { cwd, env });
  const [stdout, stderr, exit] = await Promise.all([text(program.stdout), text(program.stderr), program.exited]);
  return { stdout, stderr, ...exit };
}

const running = (pid: string | number): boolean => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

async function gone(pid: string | number): Promise<void> {
  for (let tries = 0; running(pid); tries++) {
    assert.ok(tries < 200, `process ${pid} still runs`);
    await sleep(25);
  }
}

const code = (expected: string) => (error: NodeJS.ErrnoException) => {
  assert.equal(error.code, expected);
  return true;
};

// The two are used without knowing which it is, so both are held to the same.
const computers: ReadonlyArray<readonly [string, (t: TestContext) => Promise<Computer>]> = [
  ["this computer", async () => thisComputer],
  ["over a line", overALine],
];

for (const [where, open] of computers) {
  test(`${where}: says what it is`, async (t) => {
    const computer = await open(t);
    assert.equal(computer.platform, platform());
    assert.equal(computer.home, homedir());
    assert.equal(computer.tmp, tmpdir());
    assert.match(computer.release, /\d/);
  });

  test(`${where}: reads and writes files`, async (t) => {
    const { files } = await open(t);
    const root = await folder(t);
    const file = join(root, "a file, with ünïcode.txt");
    await files.writeFile(file, "hëllo\n");
    assert.equal(await files.readFile(file, "utf8"), "hëllo\n");
    assert.deepEqual(await files.readFile(file), Buffer.from("hëllo\n"));
    await files.writeFile(file, "less");
    assert.equal(await readFile(file, "utf8"), "less");
    await files.writeFile(file, "");
    assert.equal((await files.readFile(file)).length, 0);

    // Far more than fits on the line at once, and not text.
    const large = Buffer.alloc(3_000_001, Uint8Array.from({ length: 251 }, (_, index) => index));
    await files.writeFile(join(root, "large"), large);
    assert.ok(large.equals(await files.readFile(join(root, "large"))));
    await files.writeFile(join(root, "large copy"), new Uint8Array(large));
    assert.ok(large.equals(await readFile(join(root, "large copy"))));

    await files.writeFile(join(root, "private"), "", { mode: 0o600 });
    assert.equal((await files.stat(join(root, "private"))).mode & 0o777, 0o600);
  });

  test(`${where}: describes files and folders`, async (t) => {
    const { files } = await open(t);
    const root = await folder(t);
    await mkdir(join(root, "sub"));
    await writeFile(join(root, "file"), "12345");
    await utimes(join(root, "file"), 1_700_000_000, 1_700_000_000);
    await symlink("file", join(root, "link"));

    const stats = await files.stat(join(root, "link"));
    assert.deepEqual([stats.isFile(), stats.isDirectory(), stats.isSymbolicLink(), stats.size, stats.mtimeMs], [true, false, false, 5, 1_700_000_000_000]);
    assert.equal((await files.lstat(join(root, "link"))).isSymbolicLink(), true);
    assert.equal((await files.stat(root)).isDirectory(), true);

    assert.deepEqual((await files.readdir(root)).sort(), ["file", "link", "sub"]);
    const entries = (await files.readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(entries.map((entry) => [entry.name, entry.isFile(), entry.isDirectory(), entry.isSymbolicLink()]), [
      ["file", true, false, false],
      ["link", false, false, true],
      ["sub", false, true, false],
    ]);
    assert.equal(await files.realpath(join(root, "link")), await files.realpath(join(root, "file")));
    await files.access(join(root, "file"));
  });

  test(`${where}: makes, moves and removes`, async (t) => {
    const { files } = await open(t);
    const root = await folder(t);
    assert.equal(await files.mkdir(join(root, "a", "b"), { recursive: true }), join(root, "a"));
    assert.equal(await files.mkdir(join(root, "a", "b"), { recursive: true }), undefined);
    await files.writeFile(join(root, "a", "b", "one"), "1");
    await files.rename(join(root, "a", "b"), join(root, "c"));
    assert.deepEqual(await files.readdir(join(root, "c")), ["one"]);
    await files.rm(join(root, "c", "one"));
    await files.rm(join(root, "c"), { recursive: true });
    await files.rm(join(root, "c"), { force: true });
    assert.deepEqual(await files.readdir(root), ["a"]);
  });

  test(`${where}: says why not, with node's codes`, async (t) => {
    const { files, start } = await open(t);
    const root = await folder(t);
    const missing = join(root, "missing");
    const attempts: ReadonlyArray<() => Promise<unknown>> = [
      () => files.stat(missing),
      () => files.lstat(missing),
      () => files.readdir(missing),
      () => files.realpath(missing),
      () => files.access(missing),
      () => files.readFile(missing),
      () => files.readFile(missing, "utf8"),
      () => files.rm(missing),
      () => files.rename(missing, join(root, "there")),
      () => files.writeFile(join(missing, "file"), "x"),
    ];
    for (const attempt of attempts) await assert.rejects(attempt, code("ENOENT"));
    await assert.rejects(files.readFile(root), code("EISDIR"));
    await assert.rejects(files.stat(missing), /ENOENT: no such file or directory/);
    await assert.rejects(start("no-such-program-anywhere", []), code("ENOENT"));
    await assert.rejects(start("true", [], { cwd: missing }), code("ENOENT"));
    // And goes on working.
    assert.equal((await shell({ files, start } as Computer, "echo fine", root)).stdout, "fine\n");
  });

  test(`${where}: runs a program to its end`, async (t) => {
    const computer = await open(t);
    const root = await folder(t);
    assert.deepEqual(await shell(computer, "echo out; echo err >&2; pwd -P; exit 3", root), {
      stdout: `out\n${await computer.files.realpath(root)}\n`,
      stderr: "err\n",
      code: 3,
      signal: null,
      leftRunning: false,
    });
    assert.deepEqual(await shell(computer, "kill -KILL $$", root), { stdout: "", stderr: "", code: null, signal: "SIGKILL", leftRunning: false });
  });

  test(`${where}: changes a program's environment`, async (t) => {
    const computer = await open(t);
    const root = await folder(t);
    const shown = await shell(computer, 'echo "$ADDED|${HOME-gone}|${PATH:+there}"', root, { ADDED: "two words", HOME: undefined });
    assert.equal(shown.stdout, "two words|gone|there\n");
  });

  test(`${where}: gives a program its input, or none`, async (t) => {
    const computer = await open(t);
    const root = await folder(t);
    const program = await computer.start("cat", [], { cwd: root, input: true });
    const large = Buffer.alloc(2_000_000, "0123456789\n");
    program.stdin.write("first ");
    program.stdin.end(large);
    program.stderr.resume();
    const [read, exit] = await Promise.all([text(program.stdout), program.exited]);
    assert.equal(read, `first ${large}`);
    assert.equal(exit.code, 0);
    // Some programs, ripgrep for one, read a pipe where they would otherwise search the folder.
    assert.equal((await shell(computer, "[ -p /dev/stdin ] && echo pipe || echo none; cat", root)).stdout, "none\n");
    // One that doesn't care for its input ends all the same.
    const careless = await computer.start("true", [], { cwd: root, input: true });
    careless.stdin.on("error", () => undefined);
    careless.stdin.end(large);
    careless.stdout.resume();
    careless.stderr.resume();
    assert.equal((await careless.exited).code, 0);
  });

  test(`${where}: a program's end waits until what it wrote is read`, async (t) => {
    const computer = await open(t);
    const program = await computer.start("bash", ["-c", "head -c 3000000 /dev/zero"]);
    program.stderr.resume();
    let ended = false;
    void program.exited.then(() => (ended = true));
    await sleep(300);
    assert.equal(ended, false);
    let size = 0;
    for await (const chunk of program.stdout) size += (chunk as Buffer).length;
    assert.equal(size, 3_000_000);
    assert.equal((await program.exited).code, 0);
  });

  test(`${where}: stopping a program stops what it started`, async (t) => {
    const computer = await open(t);
    const root = await folder(t);
    const program = await computer.start("bash", ["-c", "sleep 60 & echo $!; wait"], { cwd: root });
    program.stderr.resume();
    const [first] = (await once(program.stdout, "data")) as [Buffer];
    const pid = first.toString().trim();
    assert.ok(running(pid));
    program.stop();
    program.stdout.resume();
    const exit = await program.exited;
    assert.deepEqual([exit.signal, exit.leftRunning], ["SIGTERM", false]);
    await gone(pid);
  });

  test(`${where}: a program that won't end is made to`, async (t) => {
    const computer = await open(t);
    const program = await computer.start("bash", ["-c", "trap '' TERM; echo ready; while :; do sleep 0.1; done"]);
    program.stderr.resume();
    await once(program.stdout, "data");
    const before = Date.now();
    program.stop();
    program.stdout.resume();
    assert.equal((await program.exited).signal, "SIGKILL");
    assert.ok(Date.now() - before >= 1_500, "it was asked first");
  });

  test(`${where}: what a program leaves running ends with it`, async (t) => {
    const computer = await open(t);
    const root = await folder(t);
    const left = await shell(computer, "sleep 60 >/dev/null 2>&1 & echo $!", root);
    assert.equal(left.code, 0);
    assert.equal(left.leftRunning, true);
    await gone(left.stdout.trim());
  });
}

test("a computer of one's own has programs start from the environment it was given", async (t) => {
  const computer = localComputer(() => ({ PATH: process.env.PATH, ONLY: "this" }));
  const { stdout } = await shell(computer, "env | grep -v -E '^(PWD|OLDPWD|SHLVL|_|PATH|__CF)' ; echo end", await folder(t));
  assert.equal(stdout, "ONLY=this\nend\n");
});

test("work on a line goes on at once, and a slow reader holds up only itself", async (t) => {
  const computer = await overALine(t);
  const root = await folder(t);
  // Writes without end, and nobody reads it.
  const flood = await computer.start("yes", []);
  await writeFile(join(root, "file"), "still here");
  const answers = await Promise.all(Array.from({ length: 500 }, () => computer.files.readFile(join(root, "file"), "utf8")));
  assert.ok(answers.every((answer) => answer === "still here"));
  const waiting = async (): Promise<number> => {
    const before = flood.stdout.readableLength;
    await sleep(200);
    return flood.stdout.readableLength === before ? before : waiting();
  };
  assert.ok((await waiting()) <= 6 * 1024 * 1024, "no more comes in than there is room for: a window of 4 MB, and half as much");
  flood.stop();
  flood.stdout.resume();
  flood.stderr.resume();
  assert.equal((await flood.exited).signal, "SIGTERM");
});

test("the end of the line ends all that ran over it, and what was asked for", async (t) => {
  const computer = await overALine(t);
  const program = await computer.start("bash", ["-c", "sleep 60 & echo $$ $!; wait"]);
  program.stderr.resume();
  const [first] = (await once(program.stdout, "data")) as [Buffer];
  const pids = first.toString().trim().split(" ");
  assert.equal(pids.filter(running).length, 2);
  computer.close();
  await assert.rejects(program.exited, LineLostError);
  await assert.rejects(computer.files.stat("/"), LineLostError);
  await assert.rejects(computer.start("true", []), LineLostError);
  assert.equal((await computer.lost).message, "The line was closed.");
  assert.equal((await computer.hands.exited).code, 0);
  for (const pid of pids) await gone(pid);
});

test("hands that are killed are heard of", async (t) => {
  const [command, ...args] = handsCommand();
  const hands = await thisComputer.start(command!, args, { input: true });
  hands.stderr.resume();
  const computer = await connectComputer({ from: hands.stdout, to: hands.stdin });
  const program = await computer.start("sleep", ["60"]);
  program.stdout.resume();
  program.stderr.resume();
  t.after(() => program.stop());
  const waiting = assert.rejects(program.exited, /The line to the machine ended/);
  hands.stop();
  await waiting;
  assert.match((await computer.lost).message, /ended/);
});

test("what carries a line goes when that is over, also when it has to be made to", async () => {
  const start = (script: string) => thisComputer.start("node", ["-e", script], { input: true });
  const [endless, deaf] = await Promise.all([
    start("const more = () => process.stdout.write('x'.repeat(65536), more); more();"),
    start(`process.stdout.write(${JSON.stringify(HELLO)}); setInterval(() => undefined, 1000);`),
  ]);
  await assert.rejects(computerOf(endless), /something else than was expected/);
  (await computerOf(deaf)).close();
  const ends = await Promise.all([endless.exited, deaf.exited]);
  assert.deepEqual(ends.map(({ signal }) => signal), ["SIGTERM", "SIGTERM"]);
});

test("a carrier that passes nothing on is waited for until it has said why", async () => {
  const start = (script: string) => thisComputer.start("sh", ["-c", script], { input: true });
  const late = await start("exec 1>&-; sleep 0.2; echo 'No such container: box' >&2; exit 1");
  await assert.rejects(computerOf(late), { message: "No such container: box" });
  const silent = await start("exit 1");
  await assert.rejects(computerOf(silent), { message: "The line to the machine ended." });
});

test("shows a list of programs a name instead of the whole program", { skip: platform() === "darwin" && "macOS shows what a program was started with" }, async (t) => {
  const computer = await overALine(t);
  const { stdout } = await shell(computer, "ps -eo args | grep -c '[d]ata:text/javascript' || true", tmpdir());
  assert.equal(stdout.trim(), "0");
});

/** A line whose other end is played by the test. */
function played() {
  const from = new PassThrough();
  const to = new PassThrough();
  return { from, to };
}

const HELLO = hello({ tmp: "/tmp", home: "/root", platform: "linux", release: "6" });

test("what is said before the hands say hello is passed over", async () => {
  const { from, to } = played();
  const connecting = connectComputer({ from, to });
  from.write(`Welcome to this machine.\n${HELLO.slice(0, 9)}`);
  from.write(HELLO.slice(9));
  assert.deepEqual([(await connecting).home, (await connecting).tmp], ["/root", "/tmp"]);
});

test("a machine that can't be reached says why", async () => {
  const silent = played();
  await assert.rejects(connectComputer(silent, { helloMs: 20 }), /didn't answer in time/);

  const absent = played();
  const connecting = connectComputer({ ...absent, whyNot: () => "Error: No such container: box" });
  absent.from.end();
  await assert.rejects(connecting, /No such container/);

  const talking = played();
  const refused = connectComputer(talking);
  talking.from.end("exec: node: not found\n");
  await assert.rejects(refused, /exec: node: not found/);

  const chattering = played();
  const drowned = connectComputer(chattering);
  chattering.from.write("x".repeat(100_000));
  await assert.rejects(drowned, /something else than was expected/);

  for (const about of [{ tmp: 5 }, "a machine", undefined]) {
    const vague = played();
    const unknown = connectComputer(vague);
    vague.from.write(hello(about as object));
    await assert.rejects(unknown, /doesn't say what it is/);
  }
});

/** A computer whose hands are played by `answer`, which may say anything. */
async function playedBy(answer: (ask: { asked: Record<string, unknown>; line: Line; id: number }) => void) {
  const { from, to } = played();
  const connecting = connectComputer({ from, to });
  from.write(HELLO);
  const line: Line = new Line(from as Writable, { side: "away", opened: (channel) => answer({ asked: channel.asked, line, id: channel.id }) });
  (to as Readable).on("data", (bytes: Buffer) => line.take(bytes));
  return { computer: await connecting, from };
}

test("an answer that can't be true is refused", async () => {
  const replies: Record<string, unknown> = { "/names": [["../../etc/passwd", "file"]], "/list": { not: "a list" }, "/parts": ["name"], "/kinds": [["odd", "socket"]] };
  const { computer } = await playedBy(({ asked, line, id }) => line.tell(6, id, { ok: replies[asked.path as string] }));
  await assert.rejects(computer.files.readdir("/names"), /can't be read/);
  await assert.rejects(computer.files.readdir("/list"), /can't be read/);
  await assert.rejects(computer.files.readdir("/parts"), /can't be read/);
  const [odd] = await computer.files.readdir("/kinds", { withFileTypes: true });
  assert.deepEqual([odd!.name, odd!.isFile(), odd!.isDirectory(), odd!.isSymbolicLink()], ["odd", false, false, false]);
  const nothing = await computer.files.stat("/nothing");
  assert.deepEqual([nothing.size, nothing.isFile()], [0, false]);
});

test("a machine that breaks the rules of the line loses it, and nothing else happens", async () => {
  const bytes = (size: number, kind: number, channel: number, carried: Buffer): Buffer => {
    const head = Buffer.alloc(9);
    head.writeUInt32BE(size, 0);
    head.writeUInt8(kind, 4);
    head.writeUInt32BE(channel, 5);
    return Buffer.concat([head, carried]);
  };
  const breaks: ReadonlyArray<readonly [string, (id: number) => Buffer]> = [
    ["a frame without end", () => bytes(0xffffffff, 3, 1, Buffer.alloc(0))],
    ["a frame without anything", () => bytes(0, 3, 1, Buffer.alloc(0))],
    ["an answer that isn't JSON", (id) => bytes(5 + 4, 6, id, Buffer.from("nope"))],
    ["a kind there isn't", (id) => bytes(5, 99, id, Buffer.alloc(0))],
    ["a channel that isn't its to open", (id) => bytes(5 + 2, 1, id + 2, Buffer.from("{}"))],
    ["more bytes than there is room for", (id) => Buffer.concat(Array.from({ length: 80 }, () => bytes(5 + 1 + 65_536, 3, id, Buffer.concat([Buffer.of(7), Buffer.alloc(65_536)]))))],
  ];
  for (const [name, broken] of breaks) {
    const { computer, from } = await playedBy(({ id }) => from.write(broken(id)));
    await assert.rejects(computer.files.stat("/"), LineLostError, name);
    assert.match((await computer.lost).message, /doesn't keep to the rules/, name);
  }
});

test("the hands do only what they can", async (t) => {
  const [command, ...args] = handsCommand();
  const hands = await thisComputer.start(command!, args, { input: true });
  hands.stderr.resume();
  const line: Line = new Line(hands.stdin, { side: "home", opened: () => assert.fail("nothing was asked for") });
  let hello = true;
  hands.stdout.on("data", (chunk: Buffer) => {
    line.take(hello ? chunk.subarray(chunk.indexOf("\n") + 1) : chunk);
    hello = false;
  });
  t.after(async () => {
    line.lose(new Error("over"));
    await hands.exited;
  });
  await once(hands.stdout, "data");
  await assert.rejects(line.open({ do: "constructor" }).closed, /can't do "constructor"/);
  await assert.rejects(line.open({ do: "stat" }).closed, code("ERR_INVALID_ARG_TYPE"));
  await assert.rejects(line.open({}).closed, /can't do "undefined"/);
});

test("a file that can't be read is the file's fault, not the line's", { skip: process.getuid?.() === 0 && "root may read anything" }, async (t) => {
  const { files } = await overALine(t);
  const root = await folder(t);
  await writeFile(join(root, "locked"), "secret");
  await chmod(join(root, "locked"), 0o000);
  await assert.rejects(files.readFile(join(root, "locked")), code("EACCES"));
  await assert.rejects(files.writeFile(join(root, "locked"), "mine"), code("EACCES"));
  assert.deepEqual(await files.readdir(root), ["locked"]);
});

test("the hands fit into one argument of a command, which on Linux is 128 KB", () => {
  const longest = Math.max(...handsCommand().map((argument) => Buffer.byteLength(argument)));
  assert.ok(longest < 100_000, `the longest argument has ${longest} bytes`);
});

/** A computer on demand, and the lines it opened so far. */
async function onDemand(t: TestContext, options?: { readonly idleMs?: number }) {
  const lines: Process[] = [];
  const connect = async () => {
    const hands = await startHands();
    lines.push(hands);
    return computerOf(hands);
  };
  const computer = await computerOnDemand(connect, options);
  t.after(async () => {
    computer.close();
    await Promise.all(lines.map((line) => line.exited));
  });
  return { computer, lines };
}

test("on demand: a line that was lost is opened again, but what was under way isn't asked twice", async (t) => {
  const { computer, lines } = await onDemand(t);
  const root = await folder(t);
  await computer.files.writeFile(join(root, "a"), "one");
  assert.equal(lines.length, 1, "one line serves everything");

  const sleeping = await computer.start("bash", ["-c", "echo started; sleep 60"]);
  await once(sleeping.stdout, "data");
  const endless = computer.start("bash", ["-c", "read forever"], { input: true });
  await endless;
  lines[0]!.stop();
  await lines[0]!.exited;
  sleeping.stdout.resume();
  sleeping.stderr.resume();
  await assert.rejects(finished(sleeping.stdout), LineLostError);

  assert.equal(await computer.files.readFile(join(root, "a"), "utf8"), "one");
  assert.equal(lines.length, 2);
});

test("on demand: the line is closed once nothing has been asked for a while, and not while a program runs", async (t) => {
  const { computer, lines } = await onDemand(t, { idleMs: 150 });
  const program = await computer.start("bash", ["-c", "sleep 0.6; echo done"]);
  assert.equal(await text(program.stdout), "done\n");
  program.stderr.resume();
  await program.exited;
  assert.equal(lines.length, 1);
  await lines[0]!.exited;
  await computer.files.stat("/");
  assert.equal(lines.length, 2);
});

test("on demand: a machine that can't be had says so each time it is asked for", async () => {
  let tries = 0;
  const connect = async () => {
    tries++;
    throw new Error(`no machine, try ${tries}`);
  };
  await assert.rejects(computerOnDemand(connect), /no machine, try 1/);
  await assert.rejects(computerOnDemand(connect), /no machine, try 2/);
});
