"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type PointerEvent, type Ref } from "react";
import { BURST, drawBurst, pieces } from "@/lib/mitt/burst";
import { draw } from "@/lib/mitt/canvas";
import { BODY_BOX, FRAME, type Pose } from "@/lib/mitt/draw";
import { Life, samePose } from "@/lib/mitt/life";
import type { Mood } from "@/lib/mitt/moods";
import { reducedMotion, useReducedMotion } from "@/lib/motion";
import { usePlay } from "./Mitt";

export interface MittHandle {
  /** Something happened: it plays this once. */
  play(mood: Mood): void;
  /** A burst of confetti out of its cuff. */
  cheer(): void;
  /** Files are being dragged over the page, their pointer at this x on the screen. */
  chase(clientX: number): void;
  /** Look at this spot on the screen, or at the pointer again without one. */
  watch(spot: { readonly x: number; readonly y: number } | undefined): void;
}

/** How many CSS pixels one of its own takes: whole ones on the screen, or it blurs. */
export const mittScale = (wanted: number) => Math.max(1, Math.round(wanted * window.devicePixelRatio) / window.devicePixelRatio);
export const MITT_ON_HOME = 3;
export const MITT_IN_SESSION = 1.5;

interface Drawn {
  readonly pose?: Pose;
  readonly x?: number;
  readonly y?: number;
}

/** How far it may stand past the ends of its ledge, so its body reaches them. */
const REACH = { left: BODY_BOX.left - 6, right: FRAME.width - BODY_BOX.left - BODY_BOX.width - 4 } as const;

/**
 * The glove on a ledge: the top edge of what comes after this. It strolls
 * there, follows the pointer with its eyes, and does what `mood` says the
 * session is doing. Click it for a high five; drag it to pick it up and drop
 * it somewhere else.
 */
export function MittStage({ mood, scale, thread, ref }: { mood: Mood; scale: number; /** Its cuff's stitches, in the colour of the kit it wears. */ thread: string | undefined; ref?: Ref<MittHandle> }) {
  const reduced = useReducedMotion();
  const ledge = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const confetti = useRef<HTMLCanvasElement>(null);
  const life = useRef<Life>(undefined);
  life.current ??= new Life();
  const drawn = useRef<Drawn>({});
  const size = useRef(scale);
  size.current = scale;
  const sewn = useRef(thread);
  sewn.current = thread;
  const watched = useRef<{ readonly x: number; readonly y: number }>(undefined);
  const held = useRef<{ readonly id: number; readonly dx: number; readonly dy: number; readonly x: number; readonly y: number; moved: boolean }>(undefined);
  const clicks = useRef<number[]>([]);
  const burst = useRef<number>(undefined);
  const shown = useRef(false);

  const wake = usePlay((now) => {
    if (!shown.current) return 60_000;
    const moment = life.current!.at(now);
    const was = drawn.current;
    if (canvas.current && !samePose(was.pose, moment.pose)) draw(canvas.current, moment.pose, false, sewn.current);
    if (body.current && (was.x !== moment.x || was.y !== moment.y)) stand(moment.x, moment.y);
    drawn.current = moment;
    return moment.next;
  });
  const stand = (x: number, y: number) => {
    if (body.current) body.current.style.transform = `translate3d(${(x + BODY_BOX.left) * size.current}px, ${-y * size.current}px, 0)`;
  };

  /** How wide its ledge is, in its own pixels. Under the settings that is nothing: it rests there, and stays where it stood. */
  const measure = () => {
    const cells = (ledge.current?.clientWidth ?? 0) / size.current;
    shown.current = cells > 0;
    if (shown.current) life.current!.setBounds(-REACH.left, cells - FRAME.width + REACH.right);
    return cells;
  };

  // A new life when motion is turned off or on; it keeps its place.
  useLayoutEffect(() => {
    life.current = new Life({ still: reduced });
    const { x } = drawn.current;
    let placed = false;
    const settle = () => {
      const cells = measure();
      if (cells && !placed) life.current!.place(x ?? cells - FRAME.width - 6);
      placed ||= cells > 0;
      wake();
    };
    settle();
    const watcher = new ResizeObserver(settle);
    watcher.observe(ledge.current!);
    return () => watcher.disconnect();
  }, [reduced, wake]);

  // Larger on home than in a session: it keeps its spot along the ledge while it changes size.
  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    if (lastScale.current === scale) return;
    const share = lastScale.current / scale;
    lastScale.current = scale;
    measure();
    life.current!.place((drawn.current.x ?? 0) * share);
    const element = body.current;
    element?.setAttribute("data-resizing", "");
    drawn.current = {};
    wake();
    const timer = setTimeout(() => element?.removeAttribute("data-resizing"), 520);
    return () => clearTimeout(timer);
  }, [scale, wake]);

  useEffect(() => {
    life.current!.setBase(mood, performance.now());
    wake();
  }, [mood, reduced, wake]);

  // Another kit: it looks itself over in the new stitches.
  const worn = useRef(thread);
  useEffect(() => {
    if (worn.current === thread) return;
    worn.current = thread;
    drawn.current = {};
    life.current!.play("stretch", performance.now());
    wake();
  }, [thread, wake]);

  // Its eyes go to the pointer, or to what it was told to watch.
  useEffect(() => {
    let last = 0;
    const onMove = (event: globalThis.PointerEvent) => {
      const now = performance.now();
      if (now - last < 60) return;
      last = now;
      life.current!.stir(now);
      if (!watched.current) look(event.clientX, event.clientY);
      wake();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [wake]);
  const look = (x: number, y: number) => {
    const box = body.current?.getBoundingClientRect();
    if (!box) return;
    const [dx, dy] = [x - (box.left + box.width / 2), y - (box.top + box.height * 0.55)];
    const near = box.width * 0.45;
    life.current!.gaze = [dx < -near ? -1 : dx > near ? 1 : 0, dy < -near ? -1 : dy > near ? 1 : 0];
  };

  const cheer = () => {
    const context = confetti.current?.getContext("2d");
    if (!context || reducedMotion()) return;
    if (burst.current !== undefined) cancelAnimationFrame(burst.current);
    const thrown = pieces();
    const began = performance.now();
    const frame = (now: number) => {
      drawBurst(context, thrown, now - began);
      burst.current = now - began < BURST.ms ? requestAnimationFrame(frame) : undefined;
      if (burst.current === undefined) context.clearRect(0, 0, BURST.width, BURST.height);
    };
    burst.current = requestAnimationFrame(frame);
  };
  useEffect(
    () => () => {
      if (burst.current !== undefined) cancelAnimationFrame(burst.current);
    },
    [],
  );

  useImperativeHandle(ref, () => ({
    play(next) {
      life.current!.play(next, performance.now());
      wake();
    },
    cheer,
    chase(clientX) {
      const box = ledge.current?.getBoundingClientRect();
      if (!box) return;
      life.current!.chase((clientX - box.left) / size.current - FRAME.width / 2, performance.now());
      wake();
    },
    watch(spot) {
      watched.current = spot;
      if (spot) look(spot.x, spot.y);
      life.current!.stir(performance.now());
      wake();
    },
  }));

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { id: event.pointerId, dx: event.clientX - box.left, dy: box.bottom - event.clientY, x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const grip = held.current;
    const box = ledge.current?.getBoundingClientRect();
    if (!grip || grip.id !== event.pointerId || !box) return;
    if (!grip.moved && Math.hypot(event.clientX - grip.x, event.clientY - grip.y) < 6) return;
    grip.moved = true;
    life.current!.carry((event.clientX - grip.dx - box.left) / size.current - BODY_BOX.left, (box.bottom - event.clientY - grip.dy) / size.current, performance.now());
    wake();
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const grip = held.current;
    if (!grip || grip.id !== event.pointerId) return;
    held.current = undefined;
    const now = performance.now();
    if (grip.moved) {
      life.current!.drop(now);
    } else {
      // The first is a high five; keep at it and it giggles, then falls over.
      clicks.current = [...clicks.current.filter((at) => now - at < 1_600), now];
      const often = clicks.current.length;
      life.current!.play(often > 5 ? "land" : often > 2 ? "giggle" : "five", now);
    }
    wake();
  };

  return (
    <div className="mitt-ledge" ref={ledge} aria-hidden>
      <button
        ref={body}
        type="button"
        tabIndex={-1}
        className="mitt-body"
        style={{ width: BODY_BOX.width * scale, height: BODY_BOX.height * scale }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas
          ref={confetti}
          className="mitt mitt-confetti"
          width={BURST.width}
          height={BURST.height}
          style={{ width: BURST.width * scale, height: BURST.height * scale, left: (BODY_BOX.width / 2 - BURST.width / 2 + 2) * scale, bottom: (BODY_BOX.height - 4) * scale }}
        />
        <canvas
          ref={canvas}
          className="mitt"
          width={FRAME.width}
          height={FRAME.height}
          style={{ width: FRAME.width * scale, height: FRAME.height * scale, left: -BODY_BOX.left * scale, top: -BODY_BOX.top * scale }}
        />
      </button>
    </div>
  );
}
