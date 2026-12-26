"use client";

import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { measured, useModel } from "@/lib/model/files";
import { drawModel, REST, type Room, type Stand } from "@/lib/model/studio";
import { reducedMotion } from "@/lib/motion";
import { useNear } from "@/lib/near";
import { useShownTheme } from "@/lib/preferences";
import { Icon } from "../ui/Icon";

const ROOMS: Readonly<Record<"light" | "dark", Room>> = {
  light: { line: [0.13, 0.13, 0.12], shadow: 0.26 },
  dark: { line: [1, 1, 0.97], shadow: 0.5 },
};

const QUARTER = Math.PI / 2;
const VIEWS: ReadonlyArray<{ readonly name: string; readonly stand: Stand }> = [
  { name: "Corner", stand: REST },
  { name: "Front", stand: { yaw: 0, pitch: 0, zoom: 1 } },
  { name: "Side", stand: { yaw: QUARTER, pitch: 0, zoom: 1 } },
  { name: "Top", stand: { yaw: 0, pitch: QUARTER, zoom: 1 } },
];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** How long it takes to come most of the way to where it should be, in ms: held, let go, and coming in. */
const PACE = { held: 28, free: 130, entering: 420 } as const;
const PER_PIXEL = 0.0085;

/** Stands the camera around the model and moves it, drawing only while something moves. */
class Turning {
  private at: Stand;
  private to: Stand = REST;
  private pace: number = PACE.entering;
  private frame = 0;
  private last = 0;

  constructor(private readonly draw: (stand: Stand) => void) {
    // It turns in as it arrives.
    this.at = reducedMotion() ? REST : { yaw: REST.yaw - 1.25, pitch: 0.12, zoom: 0.86 };
  }

  readonly redraw = (): void => this.draw(this.at);

  go(change: (from: Stand) => Partial<Stand>, pace: keyof typeof PACE = "free"): void {
    const next = { ...this.to, ...change(this.to) };
    this.to = { yaw: next.yaw, pitch: clamp(next.pitch, -0.35, QUARTER), zoom: clamp(next.zoom, 0.6, 6) };
    this.pace = PACE[pace];
    if (reducedMotion()) this.at = this.to;
    this.run();
  }

  /** The shortest way round to a view, rather than back through every turn made. */
  face(stand: Stand): void {
    this.go(({ yaw }) => ({ ...stand, yaw: stand.yaw + Math.round((yaw - stand.yaw) / (4 * QUARTER)) * 4 * QUARTER }));
  }

  run(): void {
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.step);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private readonly step = (now: number): void => {
    const share = 1 - Math.exp(-Math.min(now - this.last, 60) / this.pace);
    this.last = now;
    const near = (key: keyof Stand) => {
      const gap = this.to[key] - this.at[key];
      return Math.abs(gap) < 0.0005 ? this.to[key] : this.at[key] + gap * share;
    };
    const next = { yaw: near("yaw"), pitch: near("pitch"), zoom: near("zoom") };
    const still = (["yaw", "pitch", "zoom"] as const).every((key) => next[key] === this.to[key]);
    this.at = next;
    this.draw(next);
    this.frame = still ? 0 : requestAnimationFrame(this.step);
  };
}

/**
 * A 3D model to turn with the pointer or the arrow keys. In the thread a
 * swipe or a wheel still scrolls the page; whole, they move the model.
 */
export function ModelView({ src, name, whole = false }: { src: string; name: string; whole?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(box);
  const file = useModel(near ? src : undefined, name);
  const model = file.state === "ready" ? file.model : undefined;
  const theme = useShownTheme();
  const turning = useRef<Turning>(undefined);

  // One for each model: a new version keeps the stand it was seen from.
  const shown = useRef({ model, theme });
  shown.current = { model, theme };
  const draw = useCallback((stand: Stand) => {
    const { model, theme } = shown.current;
    if (model && canvas.current && !drawModel(model, stand, canvas.current, ROOMS[theme])) box.current?.setAttribute("data-flat", "");
  }, []);

  useEffect(() => {
    const [frame, paper] = [box.current, canvas.current];
    if (!model || !frame || !paper) return;
    const mover = (turning.current ??= new Turning(draw));
    const fit = () => {
      const dense = Math.min(window.devicePixelRatio || 1, 2);
      paper.width = Math.round(paper.clientWidth * dense);
      paper.height = Math.round(paper.clientHeight * dense);
      mover.redraw();
    };
    const watcher = new ResizeObserver(fit);
    watcher.observe(paper);
    mover.run();
    return () => {
      watcher.disconnect();
      mover.stop();
    };
  }, [model, draw]);
  useEffect(() => turning.current?.redraw(), [theme]);

  // The wheel zooms where the model has the place to itself, and a pinch always does.
  useEffect(() => {
    const paper = canvas.current;
    if (!paper || !model) return;
    const onWheel = (event: WheelEvent) => {
      if (!whole && !event.ctrlKey) return;
      event.preventDefault();
      turning.current?.go(({ zoom }) => ({ zoom: zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022)) }));
    };
    paper.addEventListener("wheel", onWheel, { passive: false });
    return () => paper.removeEventListener("wheel", onWheel);
  }, [model, whole]);

  const held = useRef(new Map<number, { x: number; y: number; readonly speed: { x: number; y: number; at: number } }>());
  const spread = () => {
    const [one, two] = [...held.current.values()];
    return one && two ? Math.hypot(one.x - two.x, one.y - two.y) : 0;
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current.set(event.pointerId, { x: event.clientX, y: event.clientY, speed: { x: 0, y: 0, at: event.timeStamp } });
  };
  const onMove = (event: PointerEvent) => {
    const finger = held.current.get(event.pointerId);
    if (!finger) return;
    const before = spread();
    const [dx, dy] = [event.clientX - finger.x, event.clientY - finger.y];
    [finger.x, finger.y] = [event.clientX, event.clientY];
    if (before) return turning.current?.go(({ zoom }) => ({ zoom: (zoom * spread()) / before }), "held");
    const time = Math.max(1, event.timeStamp - finger.speed.at);
    Object.assign(finger.speed, { x: dx / time, y: dy / time, at: event.timeStamp });
    turning.current?.go(({ yaw, pitch }) => ({ yaw: yaw - dx * PER_PIXEL, pitch: pitch + dy * PER_PIXEL }), "held");
  };
  const onUp = (event: PointerEvent) => {
    const finger = held.current.get(event.pointerId);
    held.current.delete(event.pointerId);
    // Let go in motion, it carries on a little.
    if (!finger || held.current.size || event.timeStamp - finger.speed.at > 60) return;
    const { x, y } = finger.speed;
    turning.current?.go(({ yaw, pitch }) => ({ yaw: yaw - x * PER_PIXEL * 150, pitch: pitch + y * PER_PIXEL * 90 }));
  };
  const onKey = (event: KeyboardEvent) => {
    const turn: Readonly<Record<string, (from: Stand) => Partial<Stand>>> = {
      ArrowLeft: ({ yaw }) => ({ yaw: yaw - 0.3 }),
      ArrowRight: ({ yaw }) => ({ yaw: yaw + 0.3 }),
      ArrowUp: ({ pitch }) => ({ pitch: pitch + 0.2 }),
      ArrowDown: ({ pitch }) => ({ pitch: pitch - 0.2 }),
      "+": ({ zoom }) => ({ zoom: zoom * 1.25 }),
      "=": ({ zoom }) => ({ zoom: zoom * 1.25 }),
      "-": ({ zoom }) => ({ zoom: zoom / 1.25 }),
      "0": () => REST,
    };
    const go = turn[event.key];
    if (!go || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    turning.current?.go(go);
  };

  const size = model ? measured(model, name) : undefined;
  return (
    <div className="turntable" ref={box} data-whole={whole ? "" : undefined} data-state={file.state}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${name}, a 3D model${size ? `, ${size}` : ""}. The arrow keys turn it.`}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={(event) => held.current.delete(event.pointerId)}
        onDoubleClick={() => turning.current?.face(REST)}
        onKeyDown={onKey}
      />
      {file.state === "failed" ? <p className="turntable-problem">{file.problem}</p> : null}
      <p className="turntable-flat">
        <Icon name="cube" />
        This browser can&apos;t draw in 3D.
      </p>
      {size ? <span className="turntable-size">{size}</span> : null}
      {whole && model ? (
        <div className="turntable-views" role="group" aria-label="Look from">
          {VIEWS.map((view) => (
            <button key={view.name} type="button" onClick={() => turning.current?.face(view.stand)}>
              {view.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
