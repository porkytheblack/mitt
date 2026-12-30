"use client";

import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { useReducedMotion } from "@/lib/motion";
import { useShownTheme } from "@/lib/preferences";
import { callDesk, useCallDesk } from "@/lib/voice/call";
import { NEAR_PART, SCENE, type SceneLook } from "@/lib/voice/scene";
import { mittScale } from "../mitt/MittStage";
import { usePlay } from "../mitt/Mitt";

/** The page's own colours, as the canvas keeps them. Whatever way they are written, the browser knows them. */
function lookOf(element: Element): SceneLook {
  const spot = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const style = getComputedStyle(element);
  const read = (name: string): number => {
    if (!spot) return 0xff808080;
    spot.fillStyle = "#808080";
    spot.fillStyle = style.getPropertyValue(name).trim();
    spot.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = spot.getImageData(0, 0, 1, 1).data;
    return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
  };
  return { page: read("--bg"), cord: read("--cord"), you: read("--voice-you"), it: read("--voice-it") };
}

/** The one in front alone stands at the end of no cord. */
const NO_CORD = { cord: 0, you: 0, it: 0 } as const;

/** The call's scene, at so many CSS pixels to one of its own. `near`: only the one in front. */
export function CallScene({ scale, near = false }: { scale: number; near?: boolean }) {
  const { call } = useCallDesk();
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useShownTheme();
  const reduced = useReducedMotion();
  const look = useRef<SceneLook>(undefined);
  const part = near ? NEAR_PART : { x: 0, y: 0, ...SCENE };
  const image = useRef<ImageData>(undefined);
  const wake = usePlay((now) => {
    const { scene } = callDesk;
    const context = canvas.current?.getContext("2d");
    if (!canvas.current || !context || !scene) return 200;
    look.current ??= { ...lookOf(canvas.current), ...(near ? NO_CORD : {}) };
    scene.still = reduced;
    const wait = scene.paint(now, callDesk.sounds, look.current);
    // The scene paints over the same cells each time, so the picture made of them is made once.
    if (image.current?.data.buffer !== scene.cells.buffer) image.current = new ImageData(new Uint8ClampedArray(scene.cells.buffer as ArrayBuffer), SCENE.width, SCENE.height);
    context.putImageData(image.current, -part.x, -part.y);
    return wait;
  });
  useEffect(() => {
    look.current = undefined;
    wake();
  }, [theme, wake]);
  // Something came over the line: it is seen at once.
  useEffect(wake, [call, wake]);
  const size = useMemo<CSSProperties>(() => ({ width: part.width * mittScale(scale), height: part.height * mittScale(scale) }), [part.width, part.height, scale]);
  return <canvas ref={canvas} className="mitt call-canvas" width={part.width} height={part.height} style={size} aria-hidden />;
}
