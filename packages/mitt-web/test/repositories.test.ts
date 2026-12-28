import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  Arrivals,
  matching,
  nextStep,
  placeOfItsOwn,
  pullWord,
  RepositorySearch,
  SessionRepositoryWatch,
  standingOf,
  type Arrival,
  type Finds,
  type PullRequest,
  type Repository,
  type SessionRepository,
} from "../lib/repositories";
import { settle, StandInDaemon, Unreachable } from "./fixtures/daemon";

const repository = (id: string, more: Partial<Repository> = {}): Repository => ({ host: "github", id, url: `https://github.com/${id}`, isPrivate: false, isReadOnly: false, defaultBranch: "main", ...more });
const pull = (state: PullRequest["state"]): PullRequest => ({ number: 12, url: "https://github.com/acme/shop/pull/12", title: "Fix the sum", state });
const branch = (more: Partial<SessionRepository> = {}): SessionRepository => ({ threadId: "s1", host: "github", where: "GitHub", id: "acme/shop", branch: "mitt/fix-the-sum", commits: 2, unpushed: 2, uncommitted: false, ...more });
const pushed = { at: "2026-12-28T10:00:00.000Z", url: "https://github.com/acme/shop/tree/mitt/fix-the-sum" };

const { fetch } = globalThis;
const use = (daemon: StandInDaemon) => Object.assign(globalThis, { fetch: daemon.fetch });
afterEach(() => void Object.assign(globalThis, { fetch }));

describe("what a session's branch needs next", () => {
  const next = (more: Partial<SessionRepository>) => nextStep(branch(more));

  test("a pull request, once there is something in it", () => {
    assert.equal(next({ commits: 0, unpushed: 0 }), undefined);
    assert.equal(next({}), "propose");
    assert.equal(next({ unpushed: 0, pushed }), "propose");
  });

  test("a push, when one is open and there is more", () => {
    assert.equal(next({ unpushed: 1, pushed, pull: pull("open") }), "push");
    assert.equal(next({ unpushed: 1, pushed, pull: pull("draft") }), "push");
    assert.equal(next({ unpushed: 0, pushed, pull: pull("open") }), undefined);
  });

  test("nothing after it was merged or closed, until there is something new", () => {
    for (const state of ["merged", "closed"] as const) {
      assert.equal(next({ unpushed: 0, pushed, pull: pull(state) }), undefined);
      assert.equal(next({ unpushed: 1, pushed, pull: pull(state) }), "propose");
    }
  });

  test("said in words", () => {
    assert.equal(pullWord(pull("open")), "#12 open");
    assert.equal(standingOf(branch()), "It isn't on GitHub yet.");
    assert.equal(standingOf(branch({ unpushed: 1, pushed })), "1 commit of it isn't on GitHub yet.");
    assert.equal(standingOf(branch({ commits: 5, unpushed: 3, pushed })), "3 commits of it aren't on GitHub yet.");
    assert.equal(standingOf(branch({ unpushed: 0, pushed })), "Its commits are on GitHub.");
    assert.equal(standingOf(branch({ commits: 1, unpushed: 0, pushed })), "Its commit is on GitHub.");
  });
});

describe("where a session with a branch to hand back works", () => {
  test("in a sandbox if there are any to be had, else in a worktree", async () => {
    let sources: unknown = [{ name: "docker", title: "Docker" }];
    use(
      new StandInDaemon({
        "machines.sources": () => {
          if (!sources) throw new Error("There is no method machines.sources.");
          return sources;
        },
      }),
    );
    assert.equal(await placeOfItsOwn(), "sandbox");
    sources = [{ name: "docker", title: "Docker", whyNot: "Docker isn't running." }];
    assert.equal(await placeOfItsOwn(), "worktree");
    sources = undefined;
    assert.equal(await placeOfItsOwn(), "worktree");
  });
});

describe("finding a repository", () => {
  const shop = repository("acme/shop", { description: "Where people buy things" });
  const site = repository("acme/site");
  const parrot = repository("ada/parrot");
  let daemon: StandInDaemon;
  let finds: Finds[];
  let search: RepositorySearch;
  let has: Record<string, Repository[]>;

  const last = () => finds.at(-1)!;
  const ids = () => last().repositories?.map(({ id }) => id);

  beforeEach(() => {
    has = { "": [shop, site], shop: [shop], parrot: [parrot] };
    finds = [];
    daemon = new StandInDaemon({
      "repositories.list": ({ search: text }) => {
        const found = has[String(text)];
        if (!found) throw new Error("GitHub can't be reached.");
        return found;
      },
    });
    use(daemon);
    search = new RepositorySearch("github", (found) => finds.push(found), 5);
  });
  afterEach(() => search.stop());

  test("every word counts, in the name and in the description", () => {
    const among = (text: string) => matching([shop, site, parrot], text).map(({ id }) => id);
    assert.deepEqual(among("acme"), ["acme/shop", "acme/site"]);
    assert.deepEqual(among("ACME buy"), ["acme/shop"]);
    assert.deepEqual(among("  "), ["acme/shop", "acme/site", "ada/parrot"]);
  });

  test("begins with the latest, and shows at once what it knows while the host is asked", async () => {
    search.look("");
    assert.deepEqual(last(), { repositories: undefined, isLooking: true });
    await settle();
    assert.deepEqual([ids(), last().isLooking], [["acme/shop", "acme/site"], false]);
    search.look("shop");
    assert.deepEqual([ids(), last().isLooking], [["acme/shop"], true]);
    // One it hasn't seen: nothing to show until the host has answered.
    search.look("parrot");
    assert.deepEqual([ids(), last().isLooking], [undefined, true]);
    await settle(20);
    assert.deepEqual([ids(), last().isLooking], [["ada/parrot"], false]);
  });

  test("asks once someone has stopped writing, and an answer that comes late isn't taken for a later one's", async () => {
    let letGo = () => {};
    daemon.hold = new Promise<void>((resolve) => (letGo = resolve));
    search.look("");
    await settle();
    for (const text of ["p", "par", "parrot"]) search.look(text);
    await settle(20);
    letGo();
    await settle(10);
    assert.equal(daemon.asked.length, 2);
    assert.deepEqual(ids(), ["ada/parrot"]);
  });

  test("says why when the host can't be asked, and keeps what it knows", async () => {
    search.look("");
    await settle();
    delete has.shop;
    search.look("shop");
    await settle(20);
    assert.deepEqual(last(), { repositories: [shop], isLooking: false, problem: "GitHub can't be reached." });
  });

  test("nothing is said after it was left alone", async () => {
    search.look("");
    const before = finds.length;
    search.stop();
    await settle(20);
    assert.equal(finds.length, before);
  });
});

describe("a repository on its way", () => {
  const shop = { host: "github", id: "acme/shop" };
  let daemon: StandInDaemon;
  let seen: (Arrival | undefined)[];
  let arrivals: Arrivals;
  /** What asking for one does; by default it is here. */
  let opens: (id: string) => unknown;
  let gaveUp: string[];

  /** Answers are held back until it is called. */
  function held(): () => void {
    let letGo = () => {};
    daemon.hold = new Promise<void>((resolve) => (letGo = resolve));
    return () => {
      daemon.hold = undefined;
      letGo();
    };
  }
  const copying = (id: string, done: number, step = "Downloading") => daemon.tell("repositories.copying", { host: "github", id, step, done });

  beforeEach(() => {
    opens = (id) => ({ root: `/home/ada/Mitt/${id}`, name: id.split("/")[1], copied: true });
    gaveUp = [];
    daemon = new StandInDaemon({
      "repositories.open": ({ id }) => opens(String(id)),
      "repositories.giveUp": ({ id }) => gaveUp.push(String(id)),
      instances: ({ root }) => ({ id: "p1", name: "shop", root }),
    });
    use(daemon);
    seen = [];
    arrivals = new Arrivals(daemon.hub, (arrival) => seen.push(arrival), 5);
  });

  test("is told as it comes, and becomes a project once it is here", async () => {
    const letGo = held();
    const project = arrivals.bring(shop);
    await settle();
    copying("Acme/Shop", 0.4);
    copying("acme/other", 0.9);
    copying("acme/shop", 0.2, "Unpacking");
    letGo();
    assert.deepEqual(await project, { id: "p1", name: "shop", root: "/home/ada/Mitt/acme/shop" });
    assert.deepEqual(seen.map((arrival) => arrival && [arrival.step, arrival.done]), [["Downloading", 0], ["Downloading", 0.4], ["Unpacking", 0.2], undefined]);
    assert.deepEqual(daemon.asked, ["repositories.open", "instances"]);
  });

  test("is asked for again when the line to the daemon broke off", async () => {
    let tries = 0;
    opens = (id) => {
      if (++tries < 3) throw new Unreachable();
      return { root: `/home/ada/Mitt/${id}` };
    };
    await arrivals.bring(shop);
    assert.equal(tries, 3);
    assert.equal(seen.at(-1), undefined);
  });

  test("says why it doesn't come, until it is asked for again or left alone", async () => {
    opens = () => {
      throw new Error("acme/shop isn't there any more.");
    };
    await assert.rejects(arrivals.bring(shop), /isn't there any more/);
    assert.equal(seen.at(-1)?.problem, "acme/shop isn't there any more.");
    copying("acme/shop", 0.5);
    assert.equal(seen.at(-1)?.done, 0);
    opens = (id) => ({ root: `/home/ada/Mitt/${id}` });
    await arrivals.bring(shop);
    assert.equal(seen.at(-1), undefined);
    assert.deepEqual(gaveUp, []);
  });

  test("the same one asked for twice comes once", async () => {
    const both = await Promise.all([arrivals.bring(shop), arrivals.bring({ ...shop, id: "ACME/shop" })]);
    assert.equal(both[0], both[1]);
    assert.deepEqual(daemon.asked, ["repositories.open", "instances"]);
  });

  test("can be given up: the daemon stops, and nobody goes on waiting", async () => {
    const letGo = held();
    const project = arrivals.bring(shop);
    await settle();
    arrivals.giveUp();
    assert.equal(seen.at(-1), undefined);
    letGo();
    await assert.rejects(project, { name: "AbortError" });
    assert.deepEqual(gaveUp, ["acme/shop"]);
    const count = seen.length;
    arrivals.giveUp();
    copying("acme/shop", 0.5);
    assert.equal(seen.length, count);
  });

  test("another takes its place, and is asked for only after the daemon has let go of the first", async () => {
    const letGo = held();
    const first = arrivals.bring(shop);
    await settle();
    const second = arrivals.bring({ ...shop, id: "acme/site" });
    await settle();
    assert.deepEqual(daemon.asked, ["repositories.open", "repositories.giveUp"]);
    letGo();
    await assert.rejects(first, { name: "AbortError" });
    assert.equal((await second).root, "/home/ada/Mitt/acme/site");
    assert.deepEqual(gaveUp, ["acme/shop"]);
  });
});

describe("the branch of the session on screen", () => {
  let daemon: StandInDaemon;
  let state: SessionRepository | null;
  let seen: (SessionRepository | null)[];
  let watch: SessionRepositoryWatch;

  beforeEach(async () => {
    state = branch();
    seen = [];
    daemon = new StandInDaemon({ "repositories.state": () => state });
    use(daemon);
    watch = new SessionRepositoryWatch("s1", daemon.hub, (repository) => seen.push(repository));
    await settle();
  });
  afterEach(() => watch.stop());

  test("is read at the start and after everything that may have changed it", async () => {
    assert.deepEqual(seen, [branch()]);
    const news: [string, Record<string, unknown>][] = [
      ["daemon.turn.ended", { threadId: "s1" }],
      ["repositories.changed", { threadId: "s1" }],
      ["machines.changed", { threadId: "s1", state: "asleep" }],
    ];
    for (const [index, [type, data]] of news.entries()) {
      state = branch({ commits: index + 3 });
      daemon.tell(type, data);
      await settle();
      assert.equal(seen.at(-1)?.commits, index + 3, type);
    }
    state = null;
    daemon.comesBack();
    await settle();
    assert.equal(seen.at(-1), null);
  });

  test("isn't read for what says nothing of it", async () => {
    daemon.tell("daemon.turn.ended", { threadId: "s2" });
    daemon.tell("machines.changed", { threadId: "s1", state: "awake" });
    daemon.tell("run.started", { threadId: "s1" });
    await settle();
    assert.equal(daemon.asked.length, 1);
  });

  test("the latest reading counts, and none that failed", async () => {
    let letGo = () => {};
    daemon.hold = new Promise<void>((resolve) => (letGo = resolve));
    state = branch({ commits: 3 });
    void watch.read();
    state = branch({ commits: 4 });
    void watch.read();
    letGo();
    await settle();
    assert.deepEqual(seen.map((known) => known?.commits), [2, 4]);
    Object.assign(globalThis, { fetch: async () => Response.json({ error: "No." }, { status: 500 }) });
    await watch.read();
    assert.equal(seen.length, 2);
  });

  test("is left alone once the session is", async () => {
    watch.stop();
    daemon.tell("daemon.turn.ended", { threadId: "s1" });
    await settle();
    assert.equal(daemon.asked.length, 1);
    assert.equal(daemon.isFollowed, false);
  });
});
