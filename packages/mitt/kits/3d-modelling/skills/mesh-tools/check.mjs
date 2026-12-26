#!/usr/bin/env node
// What a model is, in numbers: its size, its parts, and what is wrong with them.
//
//   node check.mjs model.glb [--json]

import { pathToFileURL } from "node:url";
import { bounds, cross, dot, flatten, length, loadModel, subtract } from "./mesh.mjs";

/** What there is to know about a model without looking at it. */
export function inspect(model) {
  const solids = flatten(model).map(inspectPart);
  const { low, high, size } = bounds(model);
  const total = (what) => solids.reduce((sum, part) => sum + part[what], 0);
  return { size, low, high, triangles: total("triangles"), points: total("points"), volume: total("volume"), area: total("area"), parts: solids };
}

function inspectPart({ name, material, points, triangles }) {
  const edges = new Map();
  let volume = 0;
  let surface = 0;
  let flat = 0;
  for (const triangle of triangles) {
    const [a, b, c] = triangle.map((corner) => points[corner]);
    const normal = cross(subtract(b, a), subtract(c, a));
    volume += dot(a, cross(b, c)) / 6;
    surface += length(normal) / 2;
    if (length(normal) < 1e-14) flat += 1;
    triangle.forEach((from, i) => {
      const to = triangle[(i + 1) % 3];
      const key = from < to ? `${from}/${to}` : `${to}/${from}`;
      const sides = edges.get(key) ?? [0, 0];
      sides[from < to ? 0 : 1] += 1;
      edges.set(key, sides);
    });
  }
  const sides = [...edges.values()];
  const open = sides.filter(([there, back]) => there + back === 1).length;
  const crowded = sides.filter(([there, back]) => there + back > 2).length;
  const turned = sides.filter(([there, back]) => there + back === 2 && there !== back).length;
  const problems = [
    open && `${open} open edge${open === 1 ? "" : "s"}: it isn't a closed solid`,
    crowded && `${crowded} edge${crowded === 1 ? "" : "s"} shared by more than two faces: solids that only touch along an edge should overlap`,
    turned && `${turned} edge${turned === 1 ? "" : "s"} where the faces on each side point different ways`,
    !open && !crowded && !turned && volume < 0 && "it is inside out: its faces point inward",
    flat && `${flat} face${flat === 1 ? "" : "s"} with no area`,
  ].filter(Boolean);
  const { low, high, size } = bounds({ name, points, triangles, material });
  return { name, material: material.name, size, low, high, triangles: triangles.length, points: points.length, volume, area: surface, closed: !open && !crowded && !turned, problems };
}

const millimetres = (values) => values.map((value) => (value * 1000).toFixed(1)).join(" × ");

export function report(path, found) {
  const lines = [
    `${path}`,
    `Size: ${millimetres(found.size)} mm (width × height × depth). Lowest point: ${(found.low[1] * 1000).toFixed(1)} mm; ground is 0.`,
    `Middle, from above: x ${(((found.low[0] + found.high[0]) / 2) * 1000).toFixed(1)} mm, z ${(((found.low[2] + found.high[2]) / 2) * 1000).toFixed(1)} mm.`,
    `${found.parts.length} part${found.parts.length === 1 ? "" : "s"}, ${found.triangles} triangles. Volume: ${(found.volume * 1e6).toFixed(1)} cm³ (parts that overlap count twice). Surface: ${(found.area * 1e4).toFixed(0)} cm².`,
    "",
    ...found.parts.map((part) => `- ${part.name} (${part.material}): ${millimetres(part.size)} mm, from ${(part.low[1] * 1000).toFixed(1)} to ${(part.high[1] * 1000).toFixed(1)} mm up, ${part.triangles} triangles${part.problems.length ? `. PROBLEM: ${part.problems.join("; ")}` : ""}`),
    "",
    found.parts.some((part) => part.problems.length)
      ? "Fix the problems above before calling it done: open or turned faces show as holes and can't be printed."
      : "Every part is a closed solid that faces outward.",
  ];
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const path = args.find((arg) => !arg.startsWith("--"));
  if (!path) {
    console.error("Usage: node check.mjs <model.glb|.gltf|.stl|.obj> [--json]");
    process.exit(2);
  }
  const found = inspect(await loadModel(path));
  console.log(args.includes("--json") ? JSON.stringify(found, null, 2) : report(path, found));
}
