import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { preferenceScript } from "../lib/preferences";
import { baseOf, daemonBase, keptIn, profileOf, LOOKS_KEPT, WENT } from "../lib/profile";
import { doingIn, lastPlaceIn, PROFILE_COLORS } from "../lib/profiles";
import { pageUrl } from "../lib/results";
import { placeOf, urlOf, type Place } from "../lib/routes";

test("the first profile's pages stay where they were, and another's are under its id", () => {
  const place: Place = { kind: "session", projectId: "p 1", sessionId: "s" };
  assert.equal(urlOf(place, "default"), "/s/p%201/s");
  assert.equal(urlOf(place, "work"), "/p/work/s/p%201/s");
  assert.equal(urlOf({ kind: "home" }, "work"), "/p/work/");
  for (const [path, profile] of [["/", "default"], ["/mitt", "default"], ["/p/work", "work"], ["/p/work/mitt", "work"], ["/p/my-shop-2/new", "my-shop-2"], ["/p/Work/mitt", "default"], ["/p/", "default"], ["/pp/x", "default"], ["/p/..%2f/x", "default"]] as const)
    assert.equal(profileOf(path), profile, path);
});

test("a place reads the same in every profile", () => {
  const places: Place[] = [{ kind: "home" }, { kind: "partner" }, { kind: "new", projectId: "p" }, { kind: "session", projectId: "p", sessionId: "s" }, { kind: "settings", section: "profiles", projectId: null }];
  for (const place of places)
    for (const profile of ["default", "work"]) {
      const { pathname, search } = new URL(urlOf(place, profile), "http://x");
      assert.deepEqual(placeOf(pathname, search), place, `${profile} ${place.kind}`);
    }
  assert.deepEqual(placeOf("/p/work", ""), { kind: "home" });
});

test("each profile has its own daemon, its own pages of results and its own words kept in the browser", () => {
  assert.deepEqual([baseOf("default"), baseOf("work")], ["", "/p/work"]);
  assert.deepEqual([daemonBase("default"), daemonBase("work")], ["/api/mitt", "/api/p/work/mitt"]);
  assert.deepEqual([keptIn("mitt:drafts", "default"), keptIn("mitt:drafts", "work")], ["mitt:drafts", "mitt:drafts@work"]);
  const at = { protocol: "http:", port: "4151" };
  assert.equal(pageUrl("s", { id: "r", version: 2 }, at, "default"), "http://v2-r.s.localhost:4151/");
  assert.equal(pageUrl("s", { id: "r", version: 2 }, at, "work"), "http://v2-r.s.p-work.localhost:4151/");
});

test("the person is back where they were in a profile, or at its agent the first time", (t) => {
  const kept = new Map<string, string>([["mitt:left", "/s/p/s"], ["mitt:left@work", "/p/work/new"], ["mitt:left@odd", "//evil.example/p/odd"], ["mitt:left@moved", "/p/work/new"]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (key: string) => kept.get(key) ?? null }, configurable: true });
  t.after(() => (before ? Object.defineProperty(globalThis, "localStorage", before) : delete (globalThis as { localStorage?: unknown }).localStorage));
  assert.equal(lastPlaceIn("default"), "/s/p/s");
  assert.equal(lastPlaceIn("work"), "/p/work/new");
  assert.equal(lastPlaceIn("new-one"), "/p/new-one/mitt");
  assert.equal(lastPlaceIn("odd"), "/p/odd/mitt", "an address that leads elsewhere is no place");
  assert.equal(lastPlaceIn("moved"), "/p/moved/mitt", "nor is one in another profile");
});

test("how another profile gets on says first what waits for the person", () => {
  const state = { running: true, working: 0, waiting: 0 };
  assert.equal(doingIn({ ...state, running: false }), "Asleep");
  assert.equal(doingIn(state), "Nothing going on");
  assert.equal(doingIn({ ...state, working: 1 }), "At work");
  assert.equal(doingIn({ ...state, working: 3 }), "3 at work");
  assert.equal(doingIn({ ...state, working: 3, waiting: 1 }), "Something waits for you");
  assert.equal(doingIn({ ...state, working: 3, waiting: 2 }), "2 things wait for you");
});

/** Runs the script of the layout as a browser would, and answers with the page's attributes and what it listens for. */
function open(pathname: string, local: Readonly<Record<string, string>>) {
  const attributes = new Map<string, string>();
  const heard = new Map<string, (event: unknown) => void>();
  const session = new Map<string, string>([[WENT, "left"]]);
  runInNewContext(preferenceScript, {
    document: { documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value), removeAttribute: (name: string) => attributes.delete(name) } },
    localStorage: { getItem: (key: string) => local[key] ?? null },
    sessionStorage: { getItem: (key: string) => session.get(key) ?? null, removeItem: (key: string) => session.delete(key) },
    location: { pathname },
    innerWidth: 1400,
    matchMedia: () => ({ matches: false }),
    addEventListener: (name: string, does: (event: unknown) => void) => heard.set(name, does),
  });
  return { attributes, heard };
}

test("the page has its profile's colour and glove before anyone is asked", () => {
  const local = { [LOOKS_KEPT]: JSON.stringify({ default: { color: "plain" }, work: { color: "plum", glove: "pilot" } }), "mitt:glove": "biker" };
  const looks = ({ attributes }: ReturnType<typeof open>) => [attributes.get("data-profile"), attributes.get("data-glove"), attributes.get("data-panel")];
  assert.deepEqual(looks(open("/p/work/mitt", local)), ["plum", "pilot", "auto"]);
  assert.deepEqual(looks(open("/mitt", local)), ["plain", "biker", "auto"]);
  assert.deepEqual(looks(open("/p/new/mitt", local)), ["plain", "biker", "auto"]);
  assert.deepEqual(looks(open("/", { [LOOKS_KEPT]: "no json" })), ["plain", "mitt", "auto"], "the rest is there without it");
});

test("only the way to another profile moves the page", async () => {
  const { attributes, heard } = open("/p/work/mitt", {});
  let skipped = 0;
  const transition = { finished: Promise.resolve(), skipTransition: () => void skipped++ };
  heard.get("pagereveal")!({ viewTransition: transition });
  assert.deepEqual([attributes.get("data-went"), skipped], ["left", 0]);
  await transition.finished;
  assert.equal(attributes.has("data-went"), false);
  heard.get("pagereveal")!({ viewTransition: transition });
  assert.deepEqual([attributes.has("data-went"), skipped], [false, 1]);
  heard.get("pagereveal")!({ viewTransition: null });
});

test("every colour a profile may have is one the page has", async () => {
  const css = await readFile(new URL("../app/styles/profiles.css", import.meta.url), "utf8");
  const mitt = await readFile(new URL("../../mitt/src/profiles/profile.ts", import.meta.url), "utf8");
  for (const color of PROFILE_COLORS) assert.ok(css.includes(`[data-profile="${color}"] {`), color);
  assert.ok(mitt.includes(`PROFILE_COLORS = [${PROFILE_COLORS.map((color) => `"${color}"`).join(", ")}]`), "mitt takes the same");
});
