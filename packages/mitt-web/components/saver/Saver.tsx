"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { elapsed } from "@/lib/activity";
import { plural } from "@/lib/describe";
import { curve, reducedMotion, useReducedMotion } from "@/lib/motion";
import { preferenceNow, useGlove } from "@/lib/preferences";
import { keepScene, nextScene, Player } from "@/lib/savers/player";
import { saverOf, workOf, type Saver as Scene, type SaverChoice } from "@/lib/savers/savers";
import type { Shown } from "@/lib/savers/use-saver";
import { useNow } from "@/lib/time";
import { latestTasks, type Item, type ToolItem } from "@/lib/timeline";
import { Approvals, type Decide } from "../dock/Approvals";
import { Mitt } from "../mitt/Mitt";
import { Swap } from "../motion";
import { Icon } from "../ui/Icon";

// The whole screen given to one of the scenes while the agent works. What it
// needs from the person comes to the middle of it, and once the work is over
// it gives the page back.

/** Whose work it is that is waited for, and how it goes. */
export interface Job {
  readonly id: string | null;
  readonly name: string;
  readonly running: boolean;
  /** Since when, while it does. */
  readonly since: number | undefined;
  readonly items: ReadonlyArray<Item>;
  /** What it is at, in a few words. */
  readonly doing: string;
  /** The last thing it wrote to the person, for an agent that writes while it works. */
  readonly letter?: { readonly key: string; readonly text: string } | undefined;
}

/** How long the scene's name is up, and the bar after the pointer last moved. */
const TITLE_MS = 7_000;
const BAR_MS = 3_200;
/** Work that is over may only be between two messages. */
const SETTLE_MS = 1_500;
/** How long it says that it is done. */
const ENDING_MS = 4_200;
const IRIS_MS = 900;
/** A key meant for a question may come just after it went. */
const ANSWERED_MS = 1_500;

const middle = () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 });

/** Where the glove is on the page: the saver opens from there, and closes to there. */
function gloveSpot(): { readonly x: number; readonly y: number } {
  const box = [...document.querySelectorAll(".mitt-body")].map((body) => body.getBoundingClientRect()).find(({ width, bottom, top }) => width > 0 && top < window.innerHeight && bottom > 0);
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : middle();
}

/** The screen stays on for what the person asked to see. */
function useAwake(on: boolean): void {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const hold = () => {
      if (document.hidden) return;
      navigator.wakeLock.request("screen").then(
        (held) => {
          if (over) void held.release();
          else lock = held;
        },
        () => undefined,
      );
    };
    hold();
    // The browser lets go of it whenever the page is out of sight.
    document.addEventListener("visibilitychange", hold);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [on]);
}

interface Ending {
  readonly well: boolean;
  readonly word: string;
  readonly about: string;
}

/** How the work ended, in a word. */
function endingOf(job: Job, since: number): Ending {
  const last = job.items[job.items.length - 1];
  const { steps, edits } = workOf(job.items);
  const about = [elapsed(new Date(since).toISOString(), Date.now()), steps ? plural(steps, "step") : "", edits ? `${plural(edits, "change")} to files` : ""].filter(Boolean).join(" · ");
  if (last?.kind === "note") return { well: false, word: last.tone === "error" ? "It ran into something" : "Stopped", about: last.text };
  // What it wrote about it says more than any count.
  return { well: true, word: "Done", about: job.letter?.text ?? about };
}

export function Saver({
  shown,
  job,
  asks,
  onDecide,
  from,
  onClose,
}: {
  shown: Shown;
  job: Job;
  asks: ReadonlyArray<ToolItem>;
  onDecide: Decide;
  /** Which other session a question comes from. */
  from: (tool: ToolItem) => string | undefined;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player>(undefined);
  const glove = useGlove();
  const still = useReducedMotion();
  const [scene, setScene] = useState<Scene>();
  const [titled, setTitled] = useState(true);
  const [near, setNear] = useState(false);
  const [music, setMusic] = useState(false);
  const [ending, setEnding] = useState<Ending>();
  const { byHand, first } = shown;
  const asking = asks.length > 0;
  useAwake(byHand);

  // ── Coming and going ───────────────────────────────────────────────────
  const leaving = useRef(false);
  const latest = useRef({ onClose, asking });
  latest.current = { onClose, asking };
  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    player.current?.close();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    const gone = () => latest.current.onClose();
    if (!box.current || reducedMotion() || document.hidden) return gone();
    const { x, y } = gloveSpot();
    const reach = Math.hypot(window.innerWidth, window.innerHeight);
    const iris = box.current.animate([{ clipPath: `circle(${reach}px at ${x}px ${y}px)` }, { clipPath: `circle(0px at ${x}px ${y}px)` }], { duration: IRIS_MS * 0.6, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" });
    iris.finished.then(gone, gone);
  }, []);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    if (reducedMotion()) return;
    const { x, y } = gloveSpot();
    const reach = Math.hypot(window.innerWidth, window.innerHeight);
    element.animate([{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${reach}px at ${x}px ${y}px)` }], { duration: IRIS_MS, easing: curve("glide") });
  }, []);

  // ── The scene ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!canvas.current) return;
    leaving.current = false;
    const choice = preferenceNow("scene") as SaverChoice;
    const opening = first ?? (saverOf(choice) ? undefined : nextScene());
    const made = new Player(canvas.current, {
      glove: glove.id,
      choice: saverOf(choice) && !first ? choice : first ?? "any",
      ...(opening ? { first: opening } : {}),
      seed: Date.now() % 100_000,
      still,
      onScene: (next) => {
        setScene(next);
        keepScene(next.id);
      },
    });
    player.current = made;
    setScene(made.saver);
    keepScene(made.saver.id);
    const plays = preferenceNow("music");
    if (plays === "always" || (plays === "asked" && byHand)) void made.listen(true).then(setMusic);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => made.resize(), 200);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      made.close();
    };
  }, [glove, still, first, byHand]);

  // The whole of the screen, not only of the window. Only after a press may the page ask for it.
  useEffect(() => {
    if (!byHand || !document.documentElement.requestFullscreen) return;
    let had = false;
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(
      () => {
        had = true;
        // It was left before the browser was done.
        if (leaving.current && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      },
      () => undefined,
    );
    // The browser keeps Escape for itself there.
    const onChange = () => {
      if (had && !document.fullscreenElement) leave();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [byHand, leave]);

  // ── The work ───────────────────────────────────────────────────────────
  const since = useRef(job.since ?? Date.now());
  if (job.since !== undefined) since.current = job.since;
  const worked = useRef(job.running);
  const work = useMemo(() => workOf(job.items), [job.items]);
  const now = useNow(1_000);
  if (player.current) player.current.work = { ...work, seconds: job.running ? Math.max(0, (now - since.current) / 1_000) : 0 };
  const jobNow = useRef(job);
  jobNow.current = job;
  useEffect(() => {
    if (job.running) {
      worked.current = true;
      return;
    }
    if (!worked.current || asking) return;
    const timer = setTimeout(() => {
      const ends = endingOf(jobNow.current, since.current);
      setEnding(ends);
      player.current?.end(ends.well);
      setMusic(false);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [job.running, asking]);
  useEffect(() => {
    if (!ending) return;
    const timer = setTimeout(leave, ENDING_MS);
    return () => clearTimeout(timer);
  }, [ending, leave]);
  // The person went to another session by a notification. One that just began only gets its id.
  const was = useRef(job.id);
  useEffect(() => {
    if (was.current !== null && was.current !== job.id) leave();
    was.current = job.id;
  }, [job.id, leave]);

  // ── What it needs, and what it says ────────────────────────────────────
  const answered = useRef(-Infinity);
  useEffect(() => {
    if (!asking) return;
    return () => {
      answered.current = performance.now();
      box.current?.focus({ preventScroll: true });
    };
  }, [asking]);
  // The button that was pressed is gone with its question, though there is another.
  const asked = asks[0]?.key;
  useEffect(() => {
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, [asked]);
  const [read, setRead] = useState(job.letter?.key);
  const letter = job.letter && job.letter.key !== read ? job.letter : undefined;
  const calls = asking ? "question" : letter ? "letter" : undefined;
  useEffect(() => {
    if (!ending) player.current?.call(calls);
  }, [calls, ending]);

  // ── The pointer and the keys ───────────────────────────────────────────
  const hiding = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = useCallback(() => {
    setNear(true);
    clearTimeout(hiding.current);
    hiding.current = setTimeout(() => setNear(false), BAR_MS);
  }, []);
  useEffect(() => () => clearTimeout(hiding.current), []);
  useEffect(() => {
    setTitled(true);
    const timer = setTimeout(() => setTitled(false), TITLE_MS);
    return () => clearTimeout(timer);
  }, [scene]);
  const turn = useCallback((by: number) => player.current?.turn(by), []);
  const play = useCallback((on: boolean) => {
    setMusic(on);
    void player.current?.listen(on).then(setMusic);
  }, []);
  const press = (event: PointerEvent) => {
    if (!player.current?.press(event.clientX, event.clientY)) stir();
  };
  const plays = useRef(music);
  plays.current = music;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { key } = event;
      const letter = key.toLowerCase();
      const command = event.metaKey || event.ctrlKey || event.altKey;
      // Its own answers a question has itself. Nothing else reaches the page under it, where Escape would stop the work.
      if (latest.current.asking && !command && ["y", "n", "a"].includes(letter)) return;
      event.stopPropagation();
      if (command) return;
      if (key === "Escape") {
        event.preventDefault();
        return leave();
      }
      const onButton = event.target instanceof HTMLElement && event.target.closest("button") !== null;
      if (key === "Tab" || (onButton && (key === "Enter" || key === " "))) return stir();
      if (key === "ArrowRight" || key === "ArrowLeft") {
        event.preventDefault();
        return turn(key === "ArrowRight" ? 1 : -1);
      }
      if (letter === "m") return play(!plays.current);
      // Any other key is back to work, as it always was.
      if (key.length > 1 && key !== "Enter" && key !== "Backspace") return;
      if (latest.current.asking || performance.now() - answered.current < ANSWERED_MS) return;
      event.preventDefault();
      leave();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [leave, turn, play, stir]);

  const tasks = useMemo(() => latestTasks(job.items), [job.items]);
  const done = tasks.filter(({ status }) => status === "completed").length;
  const bar = near && !ending;
  const taken = asking || letter !== undefined || ending !== undefined;

  return (
    <div className="saver" ref={box} role="dialog" aria-modal="true" aria-label={scene ? `${scene.name}, while ${job.name} is worked on` : "While you wait"} tabIndex={-1} data-near={bar || taken ? "" : undefined} data-theme="dark" onPointerMove={stir}>
      <canvas className="saver-scene" ref={canvas} onPointerDown={press} aria-hidden />
      <div className="saver-shade" data-on={ending ? "ending" : taken ? "" : undefined} aria-hidden />

      {scene ? (
        <div className="saver-title" data-on={(titled || bar) && !taken ? "" : undefined} key={scene.id}>
          <h2>{scene.name}</h2>
          <p>{scene.work}</p>
        </div>
      ) : null}

      <div className="saver-middle">
        <div className="saver-ask" data-on={asking ? "" : undefined}>
          <span className="saver-asker" aria-hidden>
            {asking ? <Mitt mood="ask" scale={2} grounded={false} /> : null}
          </span>
          <Approvals asks={asks} onDecide={onDecide} from={from} ready={false} />
        </div>
        {letter && !asking && !ending ? (
          <section className="saver-card" role="status">
            <Mitt mood="give" scale={2} />
            <h2>{job.name} wrote to you</h2>
            <p className="saver-letter">{letter.text}</p>
            <div className="ask-actions">
              <button type="button" className="button sun" onClick={leave}>
                Read it
              </button>
              <button type="button" className="button quiet" onClick={() => setRead(letter.key)}>
                Later
              </button>
            </div>
          </section>
        ) : null}
        {ending ? (
          <section className="saver-end" role="status">
            <Mitt mood={ending.well ? "done" : "fail"} scale={4} grounded={false} />
            <h2>{ending.word}</h2>
            <p>{job.name}</p>
            <p className="saver-about">{ending.about}</p>
          </section>
        ) : null}
      </div>

      <div className="saver-bar" data-on={bar && !asking ? "" : undefined} onFocus={stir}>
        <div className="saver-work">
          <span className="saver-doing">
            {job.running ? <Swap>{job.doing}</Swap> : "Nothing is being worked on"}
          </span>
          {job.running ? (
            <span className="saver-count">
              {tasks.length ? `${done} of ${tasks.length} · ` : ""}
              {elapsed(new Date(since.current).toISOString(), now)}
            </span>
          ) : null}
        </div>
        <div className="saver-does">
          <button type="button" className="icon-button" onClick={() => turn(-1)} title="Another scene (←)" aria-label="The scene before">
            <Icon name="back" />
          </button>
          <button type="button" className="icon-button" onClick={() => turn(1)} title="Another scene (→)" aria-label="The next scene">
            <Icon name="forward" />
          </button>
          <button type="button" className="icon-button" onClick={() => play(!music)} aria-pressed={music} title={music ? "Quiet (M)" : "Music (M)"} aria-label="Music">
            <Icon name={music ? "sound" : "mute"} />
          </button>
          <button type="button" className="button small" onClick={leave}>
            Back to work <kbd>esc</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
