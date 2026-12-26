import { useEffect, useState } from "react";
import { readModel, type Model } from "./read";
import { drawModel, REST } from "./studio";

// Models read for the page, the last few kept: the same one is often on the
// page twice, in the thread and in the panel.

const KEPT = 6;
const kept = new Map<string, Promise<Model>>();

function load(src: string, name: string): Promise<Model> {
  let model = kept.get(src);
  if (!model) {
    model = fetch(src).then(async (response) => {
      if (!response.ok) throw new Error("The model couldn't be read from the daemon.");
      return readModel(name, await response.arrayBuffer());
    });
    model.catch(() => kept.delete(src));
  }
  kept.delete(src);
  kept.set(src, model);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return model;
}

/** A small still of a model in a file, for where it is only named. */
export async function modelStill(file: File, side: number): Promise<string | undefined> {
  const model = await readModel(file.name, await file.arrayBuffer());
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  return drawModel(model, REST, canvas, { line: [0, 0, 0], shadow: 0.2 }) ? canvas.toDataURL("image/webp", 0.86) : undefined;
}

export type ModelFile = { readonly state: "reading" } | { readonly state: "ready"; readonly model: Model } | { readonly state: "failed"; readonly problem: string };

/** The model at `src`, read once there is an address. */
export function useModel(src: string | undefined, name: string): ModelFile {
  const [read, setRead] = useState<{ readonly src: string; readonly file: ModelFile }>();
  useEffect(() => {
    if (!src) return;
    let live = true;
    load(src, name).then(
      (model) => live && setRead({ src, file: { state: "ready", model } }),
      (error: unknown) => live && setRead({ src, file: { state: "failed", problem: error instanceof Error ? error.message : String(error) } }),
    );
    return () => {
      live = false;
    };
  }, [src, name]);
  return read && read.src === src ? read.file : { state: "reading" };
}

/** How large it is, in words: "240 × 520 × 180 mm". An .obj doesn't say what its numbers count. */
export function measured({ low, high }: Model, name: string): string {
  const size = [0, 1, 2].map((axis) => high[axis]! - low[axis]!);
  const largest = Math.max(...size);
  const written = (by: number, unit: string) => {
    const digits = largest * by >= 100 ? 0 : largest * by >= 10 ? 1 : 2;
    return `${size.map((value) => Number((value * by).toFixed(digits))).join(" × ")}${unit}`;
  };
  if (name.toLowerCase().endsWith(".obj")) return written(1, "");
  return largest >= 2 ? written(1, " m") : written(1000, " mm");
}
