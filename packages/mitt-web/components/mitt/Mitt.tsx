"use client";

import { useCallback, useEffect, useRef } from "react";
import { draw } from "@/lib/mitt/canvas";
import { BODY_BOX, FRAME, REST, type Pose } from "@/lib/mitt/draw";
import { samePose } from "@/lib/mitt/life";
import { lengthOf, poseAt, REELS, stillOf, type Mood } from "@/lib/mitt/moods";
import { useReducedMotion } from "@/lib/motion";

// The glove, playing one mood where it is put. Pictures are painted at one
// canvas pixel to each of its own and scaled up by CSS, so it stays crisp at
// any size. On a ledge of its own, see MittStage.

/**
 * Calls `tick` with the time now and waits as long as it says, a frame at a
 * time while something moves. Stops while the tab is hidden. Returns a
 * function that calls it at once.
 */
export function usePlay(tick: (now: number) => number): () => void {
  const latest = useRef(tick);
  latest.current = tick;
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    const clear = () => {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      timer = frame = undefined;
    };
    const run = () => {
      clear();
      if (document.hidden) return;
      const wait = latest.current(performance.now());
      if (wait <= 20) frame = requestAnimationFrame(run);
      else timer = setTimeout(run, wait);
    };
    wake.current = run;
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", run);
      wake.current = () => undefined;
    };
  }, []);
  return useCallback(() => wake.current(), []);
}

/** The glove in one mood. `scale` is how many CSS pixels one of its own takes. */
export function Mitt({ mood, scale = 2, grounded = true, thread, className }: { mood: Mood; scale?: number; grounded?: boolean; thread?: string; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = useRef<{ mood: Mood; since: number }>(undefined);
  const drawn = useRef<Pose>(undefined);
  const reduced = useReducedMotion();
  const wake = usePlay((now) => {
    if (!canvas.current) return 200;
    if (playing.current?.mood !== mood) playing.current = { mood, since: now };
    const { then } = REELS[mood];
    const elapsed = now - playing.current.since;
    const length = lengthOf(mood);
    const over = then !== undefined && elapsed >= length;
    const shown = over ? poseAt(then, elapsed - length) : poseAt(mood, elapsed);
    const pose = reduced ? stillOf(mood) : shown.pose;
    if (!samePose(drawn.current, pose)) {
      drawn.current = pose;
      draw(canvas.current, pose, grounded, thread);
    }
    return reduced ? 10_000 : Math.max(16, shown.until - (over ? elapsed - length : elapsed));
  });
  useEffect(() => {
    drawn.current = undefined;
    wake();
  }, [wake, mood, reduced, thread]);
  return (
    <canvas
      ref={canvas}
      className={`mitt ${className ?? ""}`}
      width={FRAME.width}
      height={FRAME.height}
      style={{ width: FRAME.width * scale, height: FRAME.height * scale }}
      aria-hidden
    />
  );
}

/** The glove standing still, cropped to itself: the mark beside the wordmark. */
export function MittMark({ scale = 1 }: { scale?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) draw(canvas.current, { ...REST, eyes: "happy", mouth: "smile" }, false);
  }, []);
  return (
    <span className="mitt-mark" style={{ width: BODY_BOX.width * scale, height: BODY_BOX.height * scale }} aria-hidden>
      <canvas
        ref={canvas}
        className="mitt"
        width={FRAME.width}
        height={FRAME.height}
        style={{ width: FRAME.width * scale, height: FRAME.height * scale, left: -BODY_BOX.left * scale, top: -BODY_BOX.top * scale }}
      />
    </span>
  );
}
