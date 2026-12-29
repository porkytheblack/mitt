import { shellOutput } from "../describe";
import { isWaiting, type Item, type ToolItem } from "../timeline";
import { current, tileOf } from "../work";
import type { Cue } from "./stories";

// What in a run may give rise to a story. Each comes with a mark, so that
// the same thing isn't offered twice; what goes on (long work, a tenth
// changed file) gets a new mark now and then.

export interface Marked {
  readonly cue: Cue;
  readonly mark: string;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** From when each counts, and how much more of it makes it news again. */
const QUIET_MS = 40 * SECOND;
const SLOW_MS = 45 * SECOND;
const LONG_MS = { from: 3 * MINUTE, every: 15 * MINUTE } as const;
const CHANGED = { from: 6, every: 12 } as const;
const READ = { from: 14, every: 25 } as const;

/** What happened since the message the run began with. */
export function runOf(items: ReadonlyArray<Item>): ReadonlyArray<Item> {
  const from = items.findLastIndex((item) => item.kind === "user" && !item.joined && !isWaiting(item));
  return items.slice(from + 1);
}

/** Which check a call ran, for telling that the same one passes now. */
const checkOf = ({ name, input }: ToolItem): string | undefined => (name === "run_checks" ? name : name === "bash" && typeof input.command === "string" ? input.command.trim() : undefined);

/** Whether it ran and failed. One that was refused or stopped says nothing. */
const failed = ({ name, result }: ToolItem): boolean => (name === "bash" ? (shellOutput(result?.data).exitCode ?? 0) !== 0 : result?.status === "error");
const passed = ({ name, result }: ToolItem): boolean => result?.status === "success" && (name !== "bash" || shellOutput(result.data).exitCode === 0);

/** The calls and reports by which something that failed in this run passed later on. */
function fixes(run: ReadonlyArray<Item>): string[] {
  const broken = new Set<string>();
  const fixed: string[] = [];
  const saw = (what: string, bad: boolean, key: string) => {
    if (bad) broken.add(what);
    else if (broken.delete(what)) fixed.push(key);
  };
  for (const item of run) {
    if (item.kind === "notice" && item.notice.kind === "checks" && (item.notice.outcome === "retry" || item.notice.outcome === "pass")) saw("checks", item.notice.outcome === "retry", item.key);
    if (item.kind !== "tool") continue;
    const check = checkOf(item);
    if (check && (failed(item) || passed(item))) saw(check, failed(item), item.key);
  }
  return fixed;
}

const times = (count: number, { from, every }: { readonly from: number; readonly every: number }): number => (count < from ? 0 : 1 + Math.floor((count - from) / every));

/**
 * What the run gives rise to now, what is rarest first. `goneMs` is how long
 * it has gone on, `stillMs` how long nothing new came, and `now` the time of
 * day, for calls that say when they began.
 */
export function cuesIn(items: ReadonlyArray<Item>, { goneMs, stillMs, now }: { readonly goneMs: number; readonly stillMs: number; readonly now: number }): Marked[] {
  const run = runOf(items);
  const calls = run.filter((item): item is ToolItem => item.kind === "tool");
  const of = (...kinds: ReadonlyArray<string>) => calls.filter(({ name, result }) => result && kinds.includes(tileOf(name).kind)).length;
  const call = current(run);
  const last = run[run.length - 1];
  const marked: Marked[] = fixes(run).map((key) => ({ cue: "fixed", mark: `fixed ${key}` }));
  const add = (cue: Cue, count: number) => {
    if (count) marked.push({ cue, mark: `${cue} ${count}` });
  };
  add("building", times(of("edit"), CHANGED));
  add("digging", times(of("read", "search"), READ));
  if (call) {
    const began = call.startedAt ? Date.parse(call.startedAt) : NaN;
    if ((Number.isFinite(began) ? now - began : stillMs) >= SLOW_MS) marked.push({ cue: "slow", mark: `slow ${call.key}` });
  } else if (stillMs >= QUIET_MS && !(last?.kind === "text" && last.streaming)) {
    marked.push({ cue: "quiet", mark: `quiet ${run.length}` });
  }
  add("long", times(goneMs, LONG_MS));
  return marked;
}
