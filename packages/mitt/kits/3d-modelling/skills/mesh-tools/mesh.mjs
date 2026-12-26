// Build 3D models in code, save them and load them, with Node and nothing else.
//
// Copy this file next to your script: the project then works without the kit.
// Units are metres, Y is up and the front faces +Z, as in glTF (.glb).
//
//   import { box, cylinder, group, material, place, saveGlb } from "./mesh.mjs";
//   const oak = material("oak", "#b98a55", { rough: 0.7 });
//   const top = place(box({ name: "top", size: [1.2, 0.03, 0.6], round: 0.004, material: oak }), { at: [0, 0.72, 0] });
//   await saveGlb("table.glb", group("table", [top, …legs]));

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

const TAU = Math.PI * 2;
const RADIANS = Math.PI / 180;

// ── Vectors and matrices (4×4, by columns, as glTF keeps them) ───────────────

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, by) => [a[0] * by, a[1] * by, a[2] * by];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => {
  const size = length(a);
  return size > 0 ? scale(a, 1 / size) : [0, 0, 0];
};

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function times(a, b) {
  const out = new Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      out[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1] + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

export const transform = (m, [x, y, z]) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

const mirrored = (m) => dot(cross([m[0], m[1], m[2]], [m[4], m[5], m[6]]), [m[8], m[9], m[10]]) < 0;

/** Scale, then turn (degrees about X, then Y, then Z), then move. */
function placement({ at = [0, 0, 0], turn = [0, 0, 0], scale: by = 1 }) {
  const [sx, sy, sz] = Array.isArray(by) ? by : [by, by, by];
  const [cx, cy, cz] = turn.map((angle) => Math.cos(angle * RADIANS));
  const [ax, ay, az] = turn.map((angle) => Math.sin(angle * RADIANS));
  const rotation = [
    cy * cz, cy * az, -ay, 0,
    ax * ay * cz - cx * az, ax * ay * az + cx * cz, ax * cy, 0,
    cx * ay * cz + ax * az, cx * ay * az - ax * cz, cx * cy, 0,
    ...at, 1,
  ];
  return times(rotation, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1]);
}

// ── Surfaces ─────────────────────────────────────────────────────────────────

const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/**
 * What a part is made of. `color` is "#rrggbb"; `metal` and `rough` run from 0
 * to 1; `glow` lights it from within; `alpha` below 1 lets you see through it.
 */
export function material(name, color = "#9c9a94", { metal = 0, rough = 0.6, glow = 0, alpha = 1 } = {}) {
  const [, r, g, b] = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color) ?? [];
  if (!b) throw new Error(`material("${name}"): a colour is written "#rrggbb", not ${JSON.stringify(color)}.`);
  return { name, color: [r, g, b].map((part) => toLinear(parseInt(part, 16) / 255)), metal, rough, glow, alpha };
}

const PLAIN = material("plain");

// ── Parts ────────────────────────────────────────────────────────────────────

/**
 * A part from points `[x, y, z]` and faces: lists of point numbers, each flat
 * and convex, counter-clockwise seen from outside. Points in the same place
 * become one, so a closed shape is closed; points no face uses are left out.
 */
export function mesh({ name = "part", points, faces, material: surface = PLAIN }) {
  const kept = [];
  const places = new Map();
  const step = Math.max(1e-9, extent(points) * 1e-7);
  const renamed = [];
  const keep = (index) => {
    if (renamed[index] !== undefined) return renamed[index];
    const point = points[index];
    if (!point?.every(Number.isFinite)) throw new Error(`"${name}" has a face with a point that isn't there or isn't a number: ${JSON.stringify(point)}.`);
    const key = point.map((value) => Math.round(value / step)).join();
    if (!places.has(key)) places.set(key, kept.push(point) - 1);
    return (renamed[index] = places.get(key));
  };
  const triangles = [];
  for (const face of faces) {
    const corners = face.map(keep).filter((index, i, all) => index !== all[(i + 1) % all.length]);
    for (let i = 1; i + 1 < corners.length; i++) {
      const triangle = [corners[0], corners[i], corners[i + 1]];
      if (new Set(triangle).size === 3) triangles.push(triangle);
    }
  }
  return { name, points: kept, triangles, material: surface };
}

function extent(points) {
  let most = 0;
  for (const point of points) for (const value of point) most = Math.max(most, Math.abs(value));
  return most;
}

/** Rings of points joined into a skin: each ring has as many points, counter-clockwise seen from the next one. */
function skin(rings, { closed = false } = {}) {
  const count = rings[0].length;
  const faces = [];
  for (let ring = 0; ring + 1 < rings.length + (closed ? 1 : 0); ring++) {
    const next = (ring + 1) % rings.length;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      faces.push([ring * count + i, ring * count + j, next * count + j, next * count + i]);
    }
  }
  return { points: rings.flat(), faces };
}

/** A box standing on the ground. `round` softens its edges by that radius; `steps: 1` makes it a chamfer. */
export function box({ size: [width, height, depth], round = 0, steps = 4, ...part }) {
  const half = [width / 2, height / 2, depth / 2];
  const radius = Math.min(round, ...half);
  const turns = radius > 0 ? steps : 0;
  const corners = [[1, -1], [-1, -1], [-1, 1], [1, 1]]; // x and z of each quarter, counter-clockwise from above
  const rings = [];
  for (const [side, from, to] of [[-1, 1, 0], [1, 0, 1]]) {
    for (let i = 0; i <= turns; i++) {
      const lift = (from + (to - from) * (turns ? i / turns : 0)) * (Math.PI / 2);
      const out = turns ? Math.cos(lift) * radius : 0;
      const ring = [];
      corners.forEach(([sx, sz], quarter) => {
        for (let j = 0; j <= turns; j++) {
          const angle = (quarter + (turns ? j / turns : 0)) * (Math.PI / 2);
          ring.push([
            sx * (half[0] - radius) + Math.cos(angle) * out,
            half[1] + side * (half[1] - radius + (turns ? Math.sin(lift) * radius : 0)),
            sz * (half[2] - radius) - Math.sin(angle) * out,
          ]);
        }
      });
      rings.push(ring);
    }
  }
  const { points, faces } = skin(rings);
  const around = 4 * (turns + 1);
  const cap = [0, 1, 2, 3].map((quarter) => quarter * (turns + 1));
  faces.push([...cap].reverse(), cap.map((index) => (rings.length - 1) * around + index));
  return mesh({ name: "box", ...part, points, faces });
}

/**
 * A profile turned around the Y axis: vases, knobs, wheels, lamp shades.
 * `profile` is `[distance from the axis, height]`, from the bottom up along
 * the outside. Start and end on the axis (distance 0) for a solid, or come
 * back down the inside for a wall. `closed` joins the last point to the first.
 */
export function lathe({ profile, sides = 64, closed = false, ...part }) {
  const rings = profile.map(([distance, height]) =>
    Array.from({ length: sides }, (_, i) => [Math.cos((i / sides) * TAU) * distance, height, -Math.sin((i / sides) * TAU) * distance]));
  return mesh({ name: "lathe", ...part, ...skin(rings, { closed }) });
}

/** A quarter circle for a profile, around `[distance, height]`, between two angles in degrees (0 points outward, 90 up). */
export function arc([distance, height], radius, from, to, steps = 6) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (from + ((to - from) * i) / steps) * RADIANS;
    return [distance + Math.cos(angle) * radius, height + Math.sin(angle) * radius];
  });
}

/** A cylinder standing on the ground; `top` is its radius up there (0 for a cone), `round` softens its rims. */
export function cylinder({ radius, top = radius, height, round = 0, sides = 64, ...part }) {
  const soft = Math.min(round, height / 2);
  const rim = (distance, level, from) =>
    soft > 0 && distance >= soft ? arc([distance - soft, from < 0 ? soft : height - soft], soft, from, from + 90) : [[distance, level]];
  return lathe({ name: "cylinder", ...part, sides, profile: [[0, 0], ...rim(radius, 0, -90), ...rim(top, height, 0), [0, height]] });
}

/** A pipe standing on the ground: `radius` outside, `inner` inside. */
export function ring({ radius, inner, height, sides = 64, ...part }) {
  return lathe({ name: "ring", ...part, sides, closed: true, profile: [[inner, 0], [radius, 0], [radius, height], [inner, height]] });
}

/** A ball around the origin. */
export function sphere({ radius, sides = 48, ...part }) {
  return lathe({ name: "sphere", ...part, sides, profile: arc([0, 0], radius, -90, 90, Math.ceil(sides / 2)).map(([x, y]) => [Math.max(0, x), y]) });
}

/** A doughnut lying flat around the origin: `radius` to the middle of the tube, `thickness` the tube's own radius. */
export function torus({ radius, thickness, sides = 64, ...part }) {
  return lathe({ name: "torus", ...part, sides, closed: true, profile: arc([radius, 0], thickness, 0, 345, 23) });
}

/** A line through the points, bent smoothly. */
export function curve(points, steps = 8) {
  const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const [t2, t3] = [t * t, t * t * t];
      const weights = [2 * t2 - t3 - t, 3 * t3 - 5 * t2 + 2, 4 * t2 - 3 * t3 + t, t3 - t2].map((weight) => weight / 2);
      out.push([0, 1, 2].map((axis) => weights.reduce((sum, weight, j) => sum + weight * at(i - 1 + j)[axis], 0)));
    }
  }
  return [...out, points.at(-1)];
}

/**
 * A round bar along a path of points: cables, handles, arms, rails. `radius`
 * is a number, or a function of how far along it is (0 to 1). `round` ends it
 * in half a ball; `closed` joins its ends.
 */
export function tube({ path, radius, sides = 24, round = false, closed = false, ...part }) {
  const thick = typeof radius === "function" ? radius : () => radius;
  const spot = (i) => path[(i + path.length) % path.length];
  const ahead = path.map((point, i) => {
    const before = closed || i > 0 ? spot(i - 1) : point;
    const after = closed || i + 1 < path.length ? spot(i + 1) : point;
    return unit(subtract(after, before));
  });
  // Carry one direction along the path, turning as little as it can, so the bar doesn't twist.
  let side = unit(cross(ahead[0], Math.abs(ahead[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const loop = (center, forward, size) => {
    side = unit(subtract(side, scale(forward, dot(side, forward))));
    const other = cross(forward, side);
    return Array.from({ length: sides }, (_, i) => {
      const angle = (i / sides) * TAU;
      return add(center, add(scale(side, Math.cos(angle) * size), scale(other, Math.sin(angle) * size)));
    });
  };
  const rings = [];
  const end = (at, forward, size, outward) => {
    const steps = round ? 6 : 0;
    const caps = Array.from({ length: steps + 1 }, (_, i) => {
      const angle = ((i / (steps || 1)) * Math.PI) / 2;
      return round ? loop(add(at, scale(forward, outward * Math.sin(angle) * size)), forward, Math.max(0, Math.cos(angle) * size)) : loop(at, forward, 0);
    });
    return outward < 0 ? caps.reverse() : caps;
  };
  if (!closed) rings.push(...end(path[0], ahead[0], thick(0), -1));
  path.forEach((point, i) => rings.push(loop(point, ahead[i], thick(i / (path.length - 1)))));
  if (!closed) rings.push(...end(path.at(-1), ahead.at(-1), thick(1), 1));
  return mesh({ name: "tube", ...part, ...skin(rings, { closed }) });
}

/** Outlines for `extrude`, counter-clockwise, around the origin. */
export const circle = (radius, sides = 48) => Array.from({ length: sides }, (_, i) => [Math.cos((i / sides) * TAU) * radius, Math.sin((i / sides) * TAU) * radius]);
export const rectangle = (width, height, round = 0, steps = 6) => {
  const r = Math.min(round, width / 2, height / 2);
  if (r <= 0) return [[-width / 2, -height / 2], [width / 2, -height / 2], [width / 2, height / 2], [-width / 2, height / 2]];
  return [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]].flatMap(([x, y, from]) => arc([x * (width / 2 - r), y * (height / 2 - r)], r, from, from + 90, steps));
};
/** The same outline somewhere else: for holes. */
export const shifted = (outline, x, y) => outline.map(([px, py]) => [px + x, py + y]);

/**
 * A flat outline made `depth` thick, with holes cut through it: plates,
 * brackets, letters, gears. The outline is `[x, y]` points as drawn on paper;
 * the part stands upright facing the front, or lies on the ground when `flat`.
 */
export function extrude({ outline, holes = [], depth, flat = false, ...part }) {
  const loops = [outline, ...holes].map((loop, i) => (area(loop) > 0 === (i === 0) ? loop : [...loop].reverse()));
  const flatPoints = loops.flat();
  const lift = ([x, y], z) => (flat ? [x, z + depth / 2, -y] : [x, y, z]);
  const points = [...flatPoints.map((point) => lift(point, depth / 2)), ...flatPoints.map((point) => lift(point, -depth / 2))];
  const back = flatPoints.length;
  const faces = [];
  for (const [a, b, c] of triangulate(loops)) faces.push([a, b, c], [back + c, back + b, back + a]);
  let start = 0;
  for (const loop of loops) {
    loop.forEach((_, i) => {
      const j = (i + 1) % loop.length;
      faces.push([start + i, back + start + i, back + start + j, start + j]);
    });
    start += loop.length;
  }
  return mesh({ name: "plate", ...part, points, faces });
}

const area = (loop) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y, 0) / 2;
const turnOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const on = (p, a, b) => Math.abs(turnOf(a, b, p)) < 1e-12 && (p[0] - a[0]) * (p[0] - b[0]) + (p[1] - a[1]) * (p[1] - b[1]) < 0;
const inside = (p, a, b, c) => turnOf(a, b, p) >= 0 && turnOf(b, c, p) >= 0 && turnOf(c, a, p) >= 0;

/** Triangles filling the first loop around the others, as numbers into all the loops' points: ears cut one by one. */
function triangulate(loops) {
  const points = loops.flat();
  let start = 0;
  const rings = loops.map((loop) => {
    start += loop.length;
    return loop.map((_, i) => start - loop.length + i);
  });
  // Join each hole to the outline by a cut to a corner it can see, the rightmost hole first.
  let outline = rings[0];
  const rightmost = (ring) => ring.reduce((best, index) => (points[index][0] > points[best][0] ? index : best));
  for (const hole of rings.slice(1).sort((a, b) => points[rightmost(b)][0] - points[rightmost(a)][0])) {
    const from = rightmost(hole);
    const sees = (to) => {
      const [a, b] = [points[from], points[outline[to]]];
      // A corner an earlier cut used is there twice: take the one whose side the hole is on.
      const [before, after] = [points[outline.at(to - 1)], points[outline[(to + 1) % outline.length]]];
      const sides = [turnOf(before, b, a) >= 0, turnOf(b, after, a) >= 0];
      if (!(turnOf(before, b, after) >= 0 ? sides.every(Boolean) : sides.some(Boolean))) return false;
      return [...rings, outline].every((ring) => ring.every((index, i) => {
        const [c, d] = [points[index], points[ring[(i + 1) % ring.length]]];
        if (c !== a && c !== b && on(c, a, b)) return false;
        if ([c, d].some((p) => p === a || p === b)) return true;
        return !(turnOf(a, b, c) > 0 !== turnOf(a, b, d) > 0 && turnOf(c, d, a) > 0 !== turnOf(c, d, b) > 0);
      }));
    };
    const near = outline.map((_, i) => i).sort((i, j) => Math.hypot(points[outline[i]][0] - points[from][0], points[outline[i]][1] - points[from][1]) - Math.hypot(points[outline[j]][0] - points[from][0], points[outline[j]][1] - points[from][1]));
    const cut = near.find(sees);
    if (cut === undefined) throw new Error("extrude: a hole crosses the outline or another hole.");
    const at = hole.indexOf(from);
    outline = [...outline.slice(0, cut + 1), ...hole.slice(at), ...hole.slice(0, at + 1), ...outline.slice(cut)];
  }
  const triangles = [];
  const left = [...outline];
  let stuck = 0;
  while (left.length > 3 && stuck < left.length) {
    const [a, b, c] = [left[0], left[1], left[2]];
    const [pa, pb, pc] = [points[a], points[b], points[c]];
    const ear = turnOf(pa, pb, pc) > 1e-14 && !left.some((index) => points[index] !== pa && points[index] !== pb && points[index] !== pc && inside(points[index], pa, pb, pc));
    if (ear) {
      triangles.push([a, b, c]);
      left.splice(1, 1);
    }
    stuck = ear ? 0 : stuck + 1;
    left.push(left.shift());
  }
  if (left.length > 3 || turnOf(...left.map((index) => points[index])) < -1e-12) throw new Error("extrude: the outline crosses itself.");
  triangles.push(left);
  return withoutSlivers(triangles, points);
}

/** Three points in a line make a face with no area: it takes half of its neighbour across its long side. */
function withoutSlivers(triangles, points) {
  const span = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  for (const sliver of triangles) {
    if (turnOf(...sliver.map((index) => points[index])) > 1e-14) continue;
    const [u, v, w] = [0, 1, 2].map((i) => [sliver[i], sliver[(i + 1) % 3], sliver[(i + 2) % 3]]).sort((a, b) => span(b[0], b[1]) - span(a[0], a[1]))[0];
    const neighbour = triangles.find((other) => other !== sliver && other.some((index, i) => index === v && other[(i + 1) % 3] === u));
    if (!neighbour) continue;
    const across = neighbour.find((index) => index !== u && index !== v);
    sliver.splice(0, 3, w, u, across);
    neighbour.splice(0, 3, w, across, v);
  }
  return triangles;
}

// ── Putting parts together ───────────────────────────────────────────────────

/** Parts that belong together, under one name. */
export const group = (name, children) => ({ name, children: children.flat(Infinity).filter(Boolean), matrix: IDENTITY });

/** A part somewhere else: `at` in metres, `turn` in degrees about X, Y and Z, `scale` a number or one per axis. */
export const place = (node, where) => ({ name: where.name ?? node.name, children: [where.name ? { ...node, name: where.name } : node], matrix: placement(where) });

/** `count` of a part, each placed by what `where(i, count)` returns. */
export const repeat = (count, node, where) => Array.from({ length: count }, (_, i) => place(node, { name: `${node.name} ${i + 1}`, ...where(i, count) }));

/** `count` of a part around the Y axis, `radius` out, each facing outward. */
export const around = (count, node, radius, { from = 0 } = {}) =>
  repeat(count, node, (i) => {
    const angle = from + (i / count) * 360;
    return { at: [Math.sin(angle * RADIANS) * radius, 0, Math.cos(angle * RADIANS) * radius], turn: [0, angle, 0] };
  });

/** The mirror image of a part across the plane where `axis` is 0. */
export function mirror(node, axis = "x") {
  const flip = [0, 1, 2].map((i) => ("xyz"[i] === axis ? -1 : 1));
  return group(node.name, parts(node).map(({ part, matrix }) => ({
    ...part,
    points: part.points.map((point) => transform(matrix, point).map((value, i) => value * flip[i])),
    triangles: part.triangles.map(([a, b, c]) => (mirrored(matrix) ? [a, b, c] : [a, c, b])),
  })));
}

/** Every part of a model with where it is. */
export function parts(node, matrix = IDENTITY) {
  if (node.triangles) return [{ part: node, matrix }];
  const here = times(matrix, node.matrix ?? IDENTITY);
  return node.children.flatMap((child) => parts(child, here));
}

/** Every part in one space: its points where they end up, its triangles facing out. */
export function flatten(node) {
  return parts(node).map(({ part, matrix }) => ({
    name: part.name,
    material: part.material,
    points: part.points.map((point) => transform(matrix, point)),
    triangles: mirrored(matrix) ? part.triangles.map(([a, b, c]) => [a, c, b]) : part.triangles,
  }));
}

/** The lowest and highest of some points, on each axis. */
function reach(points) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], point[i]);
      high[i] = Math.max(high[i], point[i]);
    }
  }
  return { low, high };
}

/** The lowest and highest corner of a model. */
export function bounds(node) {
  const { low, high } = reach(flatten(node).flatMap(({ points }) => points));
  return { low, high, size: subtract(high, low), center: scale(add(low, high), 0.5) };
}

/**
 * A part's corners ready to draw: smooth where its faces meet at less than
 * `crease` degrees, sharp elsewhere. Bigger faces count for more, so a flat
 * side stays flat beside a rounded edge.
 */
export function shaded({ points, triangles }, crease = 40) {
  const normals = triangles.map(([a, b, c]) => cross(subtract(points[b], points[a]), subtract(points[c], points[a])));
  const facing = normals.map(unit);
  const touching = points.map(() => []);
  triangles.forEach((triangle, face) => triangle.forEach((corner) => touching[corner].push(face)));
  const limit = Math.cos(crease * RADIANS);
  const out = { positions: [], normals: [], indices: [] };
  const made = new Map();
  triangles.forEach((triangle, face) => {
    for (const corner of triangle) {
      let sum = [0, 0, 0];
      for (const other of touching[corner]) if (dot(facing[face], facing[other]) >= limit) sum = add(sum, normals[other]);
      const normal = unit(sum);
      const key = `${corner}/${normal.map((value) => Math.round(value * 1e4)).join()}`;
      if (!made.has(key)) {
        made.set(key, out.positions.length / 3);
        out.positions.push(...points[corner]);
        out.normals.push(...normal);
      }
      out.indices.push(made.get(key));
    }
  });
  return out;
}

// ── Saving ───────────────────────────────────────────────────────────────────

async function save(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return path;
}

/** Saves a model as .glb, the format viewers, engines, browsers and Blender open: its parts keep their names, places and materials. */
export async function saveGlb(path, model) {
  const buffers = [];
  let offset = 0;
  const json = { asset: { version: "2.0", generator: "Mitt mesh tools" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  const store = (array, target) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    buffers.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    offset += bytes.length + buffers.at(-1).length;
    return json.bufferViews.length - 1;
  };
  const surfaces = new Map();
  const surfaceOf = (surface) => {
    if (!surfaces.has(surface)) {
      surfaces.set(surface, json.materials.length);
      json.materials.push({
        name: surface.name,
        pbrMetallicRoughness: { baseColorFactor: [...surface.color, surface.alpha], metallicFactor: surface.metal, roughnessFactor: surface.rough },
        ...(surface.glow ? { emissiveFactor: surface.color.map((part) => Math.min(1, part * surface.glow)) } : {}),
        ...(surface.alpha < 1 ? { alphaMode: "BLEND", doubleSided: true } : {}),
      });
    }
    return surfaces.get(surface);
  };
  const meshes = new Map();
  const meshOf = (part) => {
    if (!meshes.has(part)) {
      const { positions, normals, indices } = shaded(part);
      const exact = new Float32Array(positions);
      const count = positions.length / 3;
      const { low, high } = reach(Array.from({ length: count }, (_, i) => exact.subarray(i * 3, i * 3 + 3)));
      const first = json.accessors.length;
      json.accessors.push(
        { bufferView: store(exact, 34962), componentType: 5126, count, type: "VEC3", min: low, max: high },
        { bufferView: store(new Float32Array(normals), 34962), componentType: 5126, count, type: "VEC3" },
        { bufferView: store(new Uint32Array(indices), 34963), componentType: 5125, count: indices.length, type: "SCALAR" },
      );
      meshes.set(part, json.meshes.length);
      json.meshes.push({ name: part.name, primitives: [{ attributes: { POSITION: first, NORMAL: first + 1 }, indices: first + 2, material: surfaceOf(part.material) }] });
    }
    return meshes.get(part);
  };
  const nodeOf = (node) => {
    const index = json.nodes.push({ name: node.name }) - 1;
    const made = json.nodes[index];
    if (node.matrix?.some((value, i) => value !== IDENTITY[i])) made.matrix = node.matrix;
    // A part that was only moved is one node, not a node in a node.
    const part = node.triangles ? node : node.children.length === 1 && node.children[0].name === node.name && node.children[0].triangles ? node.children[0] : undefined;
    if (part) made.mesh = meshOf(part);
    else made.children = node.children.map(nodeOf);
    return index;
  };
  nodeOf(model);
  json.buffers.push({ byteLength: offset });

  const text = Buffer.from(JSON.stringify(json));
  const head = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const frame = Buffer.alloc(20);
  [0x46546c67, 2, 12 + 8 + head.length + 8 + offset, head.length, 0x4e4f534a].forEach((value, i) => frame.writeUInt32LE(value, i * 4));
  const binary = Buffer.alloc(8);
  binary.writeUInt32LE(offset, 0);
  binary.writeUInt32LE(0x004e4942, 4);
  return save(path, Buffer.concat([frame, head, binary, ...buffers]));
}

/** Saves a model as .stl for 3D printing: one solid, in millimetres, Z up, as slicers expect. */
export async function saveStl(path, model) {
  const solids = flatten(model);
  const count = solids.reduce((sum, { triangles }) => sum + triangles.length, 0);
  const bytes = Buffer.alloc(84 + count * 50);
  bytes.write("Mitt mesh tools, millimetres, Z up");
  bytes.writeUInt32LE(count, 80);
  let at = 84;
  for (const { points, triangles } of solids) {
    const turned = points.map(([x, y, z]) => [x * 1000, -z * 1000, y * 1000]);
    for (const corners of triangles.map((triangle) => triangle.map((corner) => turned[corner]))) {
      const normal = unit(cross(subtract(corners[1], corners[0]), subtract(corners[2], corners[0])));
      [normal, ...corners].flat().forEach((value, i) => bytes.writeFloatLE(value, at + i * 4));
      at += 50;
    }
  }
  return save(path, bytes);
}

// ── Loading ──────────────────────────────────────────────────────────────────

/** A model from a .glb, .gltf, .stl or .obj file, as this file builds them. An .stl is read as millimetres, Z up. */
export async function loadModel(path) {
  const bytes = await readFile(path);
  const kind = extname(path).toLowerCase();
  if (kind === ".glb" || kind === ".gltf") return readGltf(bytes, path);
  if (kind === ".stl") return readStl(bytes, path);
  if (kind === ".obj") return readObj(bytes.toString("utf8"), path);
  throw new Error(`${path}: this reads .glb, .gltf, .stl and .obj files.`);
}

const COMPONENTS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

async function readGltf(bytes, path) {
  let json;
  let binary;
  if (bytes.length >= 20 && bytes.readUInt32LE(0) === 0x46546c67) {
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = bytes.readUInt32LE(at);
      const chunk = bytes.subarray(at + 8, at + 8 + size);
      if (bytes.readUInt32LE(at + 4) === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8"));
      else binary ??= chunk;
      at += 8 + size;
    }
  } else json = JSON.parse(bytes.toString("utf8"));
  const packed = (json.extensionsRequired ?? []).filter((name) => /draco|meshopt/i.test(name));
  if (packed.length) throw new Error(`${path} is compressed (${packed.join(", ")}); save it again without compression to read it here.`);
  const buffers = await Promise.all((json.buffers ?? []).map(({ uri }) =>
    uri === undefined ? binary : uri.startsWith("data:") ? Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64") : readFile(join(dirname(path), decodeURIComponent(uri)))));
  const read = (index) => {
    const { bufferView, byteOffset = 0, componentType, count, type } = json.accessors[index];
    const Type = COMPONENTS[componentType];
    const width = WIDTHS[type];
    if (bufferView === undefined) return new Type(count * width);
    const view = json.bufferViews[bufferView];
    const data = buffers[view.buffer];
    const step = view.byteStride ?? width * Type.BYTES_PER_ELEMENT;
    const out = new Type(count * width);
    for (let i = 0; i < count; i++) {
      const at = data.byteOffset + (view.byteOffset ?? 0) + byteOffset + i * step;
      out.set(new Type(data.buffer.slice(at, at + width * Type.BYTES_PER_ELEMENT)), i * width);
    }
    return out;
  };
  const surfaces = (json.materials ?? []).map(({ name = "material", pbrMetallicRoughness: pbr = {}, emissiveFactor = [0, 0, 0] }) => {
    const [r, g, b, alpha] = pbr.baseColorFactor ?? [1, 1, 1, 1];
    return { name, color: [r, g, b], metal: pbr.metallicFactor ?? 1, rough: pbr.roughnessFactor ?? 1, glow: Math.max(...emissiveFactor), alpha };
  });
  const meshes = (json.meshes ?? []).map(({ name = "mesh", primitives }) => primitives.filter(({ mode = 4 }) => mode === 4).map((primitive, i) => {
    const flat = read(primitive.attributes.POSITION);
    const points = Array.from({ length: flat.length / 3 }, (_, p) => [flat[p * 3], flat[p * 3 + 1], flat[p * 3 + 2]]);
    const order = primitive.indices === undefined ? points.map((_, p) => p) : [...read(primitive.indices)];
    const faces = Array.from({ length: Math.floor(order.length / 3) }, (_, f) => order.slice(f * 3, f * 3 + 3));
    return mesh({ name: primitives.length > 1 ? `${name} ${i + 1}` : name, points, faces, material: surfaces[primitive.material] ?? PLAIN });
  }));
  const matrixOf = ({ matrix, translation = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [sx, sy, sz] = [1, 1, 1] }) => matrix ?? [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    ...translation, 1,
  ];
  const nodeOf = (index) => {
    const node = json.nodes[index];
    const own = node.mesh === undefined ? [] : meshes[node.mesh].map((part) => (node.name && meshes[node.mesh].length === 1 ? { ...part, name: node.name } : part));
    return { name: node.name ?? own[0]?.name ?? "node", children: [...own, ...(node.children ?? []).map(nodeOf)], matrix: matrixOf(node) };
  };
  const scene = json.scenes?.[json.scene ?? 0];
  return group(scene?.name ?? "model", (scene?.nodes ?? json.nodes?.map((_, i) => i) ?? []).map(nodeOf));
}

function readStl(bytes, path) {
  const points = [];
  const upright = (x, y, z) => points.push([x / 1000, z / 1000, -y / 1000]);
  if (bytes.length >= 84 && bytes.length === 84 + bytes.readUInt32LE(80) * 50) {
    for (let at = 84; at < bytes.length; at += 50) {
      for (let corner = 1; corner <= 3; corner++) upright(...[0, 4, 8].map((part) => bytes.readFloatLE(at + corner * 12 + part)));
    }
  } else {
    for (const [, x, y, z] of bytes.toString("utf8").matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) upright(Number(x), Number(y), Number(z));
  }
  if (points.length === 0) throw new Error(`${path} has no triangles.`);
  const faces = Array.from({ length: Math.floor(points.length / 3) }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]);
  return group("model", separate(mesh({ name: "solid", points, faces })));
}

/** The pieces of a part that touch nowhere, biggest first: an .stl keeps every solid in one heap. */
function separate(part) {
  const parent = part.points.map((_, i) => i);
  const root = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (const [a, b, c] of part.triangles) parent[root(a)] = parent[root(b)] = root(c);
  const pieces = new Map();
  for (const triangle of part.triangles) {
    const piece = root(triangle[0]);
    if (!pieces.has(piece)) pieces.set(piece, []);
    pieces.get(piece).push(triangle);
  }
  if (pieces.size <= 1) return [part];
  return [...pieces.values()].sort((a, b) => b.length - a.length).map((faces, i) => mesh({ name: `solid ${i + 1}`, material: part.material, points: part.points, faces }));
}

function readObj(text, path) {
  const points = [];
  const solids = new Map();
  let name = "part";
  for (const line of text.split("\n")) {
    const [word, ...rest] = line.trim().split(/\s+/);
    if (word === "v") points.push(rest.slice(0, 3).map(Number));
    else if (word === "o" || word === "g") name = rest.join(" ") || "part";
    else if (word === "f") {
      if (!solids.has(name)) solids.set(name, []);
      solids.get(name).push(rest.map((corner) => {
        const index = parseInt(corner, 10);
        return index < 0 ? points.length + index : index - 1;
      }));
    }
  }
  if (solids.size === 0) throw new Error(`${path} has no faces.`);
  return group("model", [...solids].map(([solid, faces]) => {
    const used = [...new Set(faces.flat())];
    const at = new Map(used.map((index, i) => [index, i]));
    return mesh({ name: solid, points: used.map((index) => points[index]), faces: faces.map((face) => face.map((index) => at.get(index))) });
  }));
}
