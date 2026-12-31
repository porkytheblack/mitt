import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { DaemonRunningError, lockHolder, oneAtATime, takeLock } from "../src/lock.js";
import { daemonPaths } from "../src/state.js";

const home = await mkdtemp(join(tmpdir(), "daemon-lock-"));
after(() => rm(home, { recursive: true, force: true }));

const paths = daemonPaths(home);
const itself = process.pid;
/** What a daemon that had this process's number left behind. */
const gone = `${itself} Mon Jan  5 10:00:00 2026`;

describe("a home's lock", () => {
  beforeEach(() => rm(paths.lock, { force: true }));

  test("keeps every other daemon out until it is let go, one in the same process too", async () => {
    const release = await takeLock(paths);
    assert.equal(await lockHolder(paths), itself);
    await assert.rejects(takeLock(paths), (error) => error instanceof DaemonRunningError && error.pid === itself);
    await release();
    assert.equal(await lockHolder(paths), undefined);
    await (await takeLock(paths))();
    await assert.rejects(stat(paths.lock));
  });

  test("is taken over when the process that held it is gone, whoever has its number since", async () => {
    // As a container that was killed leaves it: the daemon that starts there next often has the number of the last.
    for (const left of [gone, `${2 ** 30} Mon Jan  5 10:00:00 2026`, `${process.ppid} Mon Jan  5 10:00:00 2026`, "", "nobody"]) {
      await writeFile(paths.lock, left);
      await utimes(paths.lock, new Date(), new Date(Date.now() - 60_000));
      assert.equal(await lockHolder(paths), undefined, left);
      const release = await takeLock(paths);
      assert.match(await readFile(paths.lock, "utf8"), new RegExp(`^${itself} \\S`));
      await release();
    }
  });

  test("that a dead daemon left goes to one of those that start at once", async () => {
    await writeFile(paths.lock, gone);
    const [taken, ...refused] = (await Promise.allSettled(Array.from({ length: 5 }, () => takeLock(paths)))).sort((one) => (one.status === "fulfilled" ? -1 : 1));
    for (const one of refused) assert(one.status === "rejected" && one.reason instanceof DaemonRunningError, String(one.status === "rejected" ? one.reason : "let in too"));
    assert(taken?.status === "fulfilled");
    assert.equal(await lockHolder(paths), itself);
    await taken.value();
    assert.deepEqual(await readdir(home), []);
  });

  test("that another daemon has made and not yet written in is that daemon's", async () => {
    await writeFile(paths.lock, "");
    const taking = takeLock(paths);
    await sleep(60);
    await writeFile(paths.lock, String(process.ppid));
    await assert.rejects(taking, (error) => error instanceof DaemonRunningError && error.pid === process.ppid);
  });

  test("is taken over from a daemon that died as it was taking it over", async () => {
    await writeFile(paths.lock, gone);
    await writeFile(`${paths.lock}.${createHash("sha256").update(gone).digest("hex").slice(0, 12)}`, `${2 ** 30} Mon Jan  5 10:00:01 2026`);
    await (await takeLock(paths))();
    assert.deepEqual(await readdir(home), []);
  });

  test("that doesn't say when its process began is that process's, as an earlier version wrote it", async () => {
    await writeFile(paths.lock, String(process.ppid));
    assert.equal(await lockHolder(paths), process.ppid);
    await assert.rejects(takeLock(paths), DaemonRunningError);
  });

  test("is told the same in any language and time zone", async (t) => {
    const release = await takeLock(paths);
    const { env } = process;
    t.after(async () => {
      process.env = env;
      await release();
    });
    process.env = { ...env, LC_ALL: "de_DE.UTF-8", TZ: "Asia/Tokyo" };
    assert.equal(await lockHolder(paths), itself);
  });
});

describe("work that one does at a time", () => {
  const turns = join(home, "turns.lock");

  test("waits for whoever is at it, and answers what it came to", async () => {
    let at = 0;
    const work = (answer: number) => oneAtATime(turns, async () => {
      assert.equal(at++, 0, "nobody else is at it");
      await sleep(5);
      at--;
      return answer;
    });
    assert.deepEqual(await Promise.all([1, 2, 3, 4].map(work)), [1, 2, 3, 4]);
    await assert.rejects(stat(turns));
  });

  test("isn't held up by work that failed, or by a process that died in its turn", async () => {
    await assert.rejects(oneAtATime(turns, () => Promise.reject(new Error("no"))), /no/);
    await writeFile(turns, gone);
    await utimes(turns, new Date(), new Date(Date.now() - 60_000));
    assert.equal(await oneAtATime(turns, async () => "done"), "done");
  });
});
