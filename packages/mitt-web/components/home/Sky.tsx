"use client";

import { useRef, type CSSProperties } from "react";
import { useBeat, usePresence } from "@/lib/motion";

// Home's sky, in pixels: clouds that drift a square at a time, a sun to press
// for the night (and a moon for the day), and an edge that breaks into
// squares where it meets the page. Everything is worked out once, so it is
// the same on every render.

const ART = {
  /** Its rays are squares of their own, so they can blink. */
  sun: ["...#####...", "..#######..", ".#########.", "###########", "###########", "###########", "###########", "###########", ".#########.", "..#######..", "...#####..."],
  moon: ["...####...", ".#####....", ".####.....", "####......", "####......", "####......", "#####.....", ".######..#", "..########", "...#####.."],
  clouds: [
    ["......####........", "....#######.###...", "..##############..", ".################.", "##################"],
    [".....###......", "...######.##..", ".############.", "##############"],
    ["....####............", "..#######...####....", ".#########.#######..", "####################"],
  ],
} as const;

/** Rows of `#` as one path: a rectangle for each run of them. */
function pathOf(rows: ReadonlyArray<string>): string {
  return rows.flatMap((row, y) => [...row.matchAll(/#+/g)].map((run) => `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`)).join("");
}

const PATHS = { sun: pathOf(ART.sun), moon: pathOf(ART.moon), clouds: ART.clouds.map((rows) => ({ path: pathOf(rows), width: rows[0].length, height: rows.length })) };

/** How big a square of the sky's own drawings is. The edge's are twice that. */
const SQUARE = 7;

/** How often something in the sky may move, in milliseconds. */
const BEAT = 350;

/** How high each cloud is, how long it takes to cross, and how far along it starts. */
const DRIFTS: ReadonlyArray<{ readonly cloud: number; readonly top: string; readonly seconds: number; readonly from: number; readonly faint?: true }> = [
  { cloud: 0, top: "24%", seconds: 210, from: 0.36 },
  { cloud: 1, top: "12%", seconds: 290, from: 0.74, faint: true },
  { cloud: 2, top: "44%", seconds: 170, from: 0.86 },
  { cloud: 1, top: "57%", seconds: 250, from: 0.12, faint: true },
];

/** In how many steps a cloud crosses: about a square each. */
const STEPS = 170;

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A star twinkles through these, each for as many beats as is its pace. */
const GLOWS = [1, 0.7, 0.4, 0.15, 0.4, 0.7];

const STARS = (() => {
  const next = random(41);
  return Array.from({ length: 52 }, () => ({ left: next() * 100, top: next() * 62 + 3, pace: 2 + Math.floor(next() * 5), from: Math.floor(next() * 36), big: next() > 0.8 }))
    .filter(({ left, top }) => top < 32 || left < 20 || left > 80) // None behind the words.
    .map((star) => ({ ...star, left: `${star.left.toFixed(2)}%`, top: `${star.top.toFixed(2)}%` }));
})();

// The edge: squares denser toward the bottom, whose last row is solid.
const COLUMNS = 200;
const ROWS = 6;
const EDGE = (() => {
  const next = random(20_261_225);
  const solid: string[] = [];
  const faint: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    const density = row === ROWS - 1 ? 1 : ((row + 1) / ROWS) ** 1.7;
    for (let column = 0; column < COLUMNS; column++) {
      const draw = next();
      if (draw < density) (row < ROWS - 1 && draw > density * 0.7 ? faint : solid).push(`M${column} ${row}h1v1h-1z`);
    }
  }
  return { solid: solid.join(""), faint: faint.join("") };
})();

function Pixels({ rows, path, className }: { rows: { width: number; height: number }; path: string; className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${rows.width} ${rows.height}`} width={rows.width * SQUARE} height={rows.height * SQUARE} shapeRendering="crispEdges" aria-hidden>
      <path d={path} fill="currentColor" />
    </svg>
  );
}

const RAYS: ReadonlyArray<readonly [number, number]> = [[7, 0], [12, 2], [14, 7], [12, 12], [7, 14], [2, 12], [0, 7], [2, 2]];

/** What time the light sky shows. The dark one is always dusk. */
function hourOf(date: Date): "dawn" | "day" | "golden" {
  const hour = date.getHours();
  return hour >= 8 && hour < 16 ? "day" : hour >= 16 && hour < 21 ? "golden" : "dawn";
}

function Stars({ beat }: { beat: number }) {
  return (
    <div className="sky-stars" aria-hidden>
      {STARS.map(({ left, top, pace, from, big }) => (
        <i key={`${left} ${top}`} data-big={big ? "" : undefined} style={{ left, top, opacity: GLOWS[Math.floor((beat + from) / pace) % GLOWS.length] }} />
      ))}
    </div>
  );
}

function Clouds({ beat }: { beat: number }) {
  return DRIFTS.map(({ cloud, top, seconds, from, faint }) => {
    const shape = PATHS.clouds[cloud]!;
    const along = (from + (beat * BEAT) / 1000 / seconds) % 1;
    return (
      <span key={top} className="sky-cloud" data-faint={faint ? "" : undefined} style={{ top, "--along": Math.floor(along * STEPS) / STEPS } as CSSProperties}>
        <Pixels rows={shape} path={shape.path} />
      </span>
    );
  });
}

export function Sky({ open, dark, onTurn }: { open: boolean; dark: boolean; onTurn: (from: { x: number; y: number }) => void }) {
  const { ref, present, state } = usePresence<HTMLDivElement>(open);
  const beat = useBeat(BEAT, present);
  const sun = useRef<HTMLButtonElement>(null);
  if (!present) return null;
  const turn = () => {
    const box = sun.current!.getBoundingClientRect();
    onTurn({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  };
  return (
    <div className="sky" ref={ref} data-state={state} data-hour={hourOf(new Date())}>
      <Stars beat={dark ? beat : 0} />
      <button ref={sun} type="button" className="sky-sun" onClick={turn} aria-label={dark ? "Switch to the light theme" : "Switch to the dark theme"} title={dark ? "Bring back the day" : "Let the sun set"}>
        <svg viewBox="0 0 15 15" width={15 * SQUARE} height={15 * SQUARE} shapeRendering="crispEdges" className="sky-day" aria-hidden>
          <path d={PATHS.sun} transform="translate(2 2)" fill="currentColor" />
          <path d="M4 5h2v1h-1v1h-1z" fill="rgba(255,255,255,0.6)" />
          <g className="sky-rays" data-turn={beat && !dark ? Math.floor(beat / 4) % 2 : undefined}>
            {RAYS.map(([x, y]) => (
              <rect key={`${x} ${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />
            ))}
          </g>
        </svg>
        <Pixels className="sky-night" rows={{ width: 10, height: 10 }} path={PATHS.moon} />
      </button>
      <Clouds beat={beat} />
      <svg className="sky-edge" viewBox={`0 0 ${COLUMNS} ${ROWS}`} preserveAspectRatio="xMidYMax slice" shapeRendering="crispEdges" aria-hidden>
        <path d={EDGE.solid} fill="var(--bg)" />
        <path d={EDGE.faint} fill="var(--bg)" opacity="0.45" />
      </svg>
    </div>
  );
}
