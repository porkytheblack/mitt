#!/usr/bin/env node
// Pictures of a model, to look at while working on it. No GPU, no browser: a
// small renderer in plain JavaScript.
//
//   node render.mjs model.glb --out shot.png [--views three-quarter,front,side,top] [--size 1400x1050] [--wire]
//
// With several views they share one picture, two to a row, in the order asked.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { add, bounds, cross, dot, flatten, length, loadModel, scale, shaded, subtract, unit } from "./mesh.mjs";

/** Where each view looks from, as a direction out of the model. */
export const VIEWS = {
  "three-quarter": [0.75, 0.5, 1],
  "three-quarter-back": [-0.75, 0.5, -1],
  front: [0, 0.05, 1],
  back: [0, 0.05, -1],
  side: [1, 0.05, 0],
  left: [-1, 0.05, 0],
  top: [0, 1, 0.001],
  below: [0.5, -0.7, 1],
};

const SAMPLES = 2; // each way: every pixel is the average of four
const PAPER = [0.93, 0.93, 0.915];
const KEY = unit([0.55, 0.9, 0.6]);
const FILL = unit([-0.8, 0.25, 0.4]);
const BACK = unit([-0.2, 0.5, -0.9]);

/** The gap between the ground's lines: 1, 2 or 5 of something, about eight across the model. */
export function gridStep(size) {
  const rough = Math.max(size[0], size[2], size[1] / 2) / 6;
  const ten = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((by) => by * ten).find((step) => step >= rough * 0.999);
}

/** One view of a model: `width` × `height` pixels, three bytes each. */
export function view(model, { from = VIEWS["three-quarter"], width = 700, height = 525, wire = false } = {}) {
  const solids = flatten(model).map((part) => ({ material: part.material, ...shaded(part) }));
  const box = bounds(model);
  const radius = length(box.size) / 2 || 1;
  const w = width * SAMPLES;
  const h = height * SAMPLES;

  // The camera: through a long lens, as near as it can be with every corner of the model in the picture.
  const look = unit(from);
  const right = unit(cross([0, 1, 0], look));
  const up = cross(look, right);
  const zoom = h / 2 / Math.tan((28 / 2) * (Math.PI / 180));
  let far = 0;
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
    const corner = [box.size[0] * x, box.size[1] * y, box.size[2] * z];
    const wide = Math.abs(dot(corner, right)) / w;
    const tall = Math.abs(dot(corner, up)) / h;
    far = Math.max(far, dot(corner, look) + (Math.max(wide, tall) * zoom) / 0.41);
  }
  const eye = add(box.center, scale(look, far || 1));
  const seen = (point) => {
    const away = subtract(point, eye);
    const depth = -dot(away, look);
    return [w / 2 + (dot(away, right) / depth) * zoom, h / 2 - (dot(away, up) / depth) * zoom, depth];
  };

  const depths = new Float32Array(w * h).fill(Infinity);
  const colours = new Float32Array(w * h * 3);
  const facing = new Float32Array(w * h * 3);
  const clear = [];
  for (const solid of solids) {
    if (solid.material.alpha < 1) clear.push(solid);
    else draw(solid);
  }
  occlude();
  const shadow = groundShadow(solids, box);
  ground();
  for (const solid of clear) draw(solid, solid.material.alpha);
  return average();

  function draw({ positions, normals, indices, material }, alpha = 1) {
    const corners = new Float64Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) corners.set(seen([positions[i], positions[i + 1], positions[i + 2]]), i);
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [corners[a], corners[a + 1], corners[a + 2], corners[b], corners[b + 1], corners[b + 2], corners[c], corners[c + 1], corners[c + 2]];
      const twice = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (twice >= 0 && alpha === 1) continue; // it faces away
      if (Math.abs(twice) < 1e-9) continue;
      const [left, wide] = [Math.max(0, Math.floor(Math.min(ax, bx, cx))), Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)))];
      const [top, low] = [Math.max(0, Math.floor(Math.min(ay, by, cy))), Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))];
      for (let y = top; y <= low; y++) {
        for (let x = left; x <= wide; x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / twice;
          const v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / twice;
          const t = 1 - u - v;
          if (u < 0 || v < 0 || t < 0) continue;
          const depth = 1 / (u / az + v / bz + t / cz);
          const at = y * w + x;
          if (depth >= depths[at]) continue;
          const weights = [(u / az) * depth, (v / bz) * depth, (t / cz) * depth];
          let normal = unit([0, 1, 2].map((axis) => normals[a + axis] * weights[0] + normals[b + axis] * weights[1] + normals[c + axis] * weights[2]));
          if (twice >= 0) normal = scale(normal, -1);
          const lit = light(normal, material);
          const edge = wire && Math.min((u * Math.abs(twice)) / Math.hypot(cx - bx, cy - by), (v * Math.abs(twice)) / Math.hypot(ax - cx, ay - cy), (t * Math.abs(twice)) / Math.hypot(bx - ax, by - ay)) < SAMPLES * 0.6;
          for (let part = 0; part < 3; part++) {
            const colour = edge ? 0.02 : lit[part];
            colours[at * 3 + part] = colours[at * 3 + part] * (1 - alpha) + colour * alpha;
            if (alpha === 1) facing[at * 3 + part] = normal[part];
          }
          if (alpha === 1) depths[at] = depth;
        }
      }
    }
  }

  /** A studio: a warm light over the right shoulder, a cool one opposite, one behind, and a pale room. */
  function light(normal, { color, metal, rough, glow }) {
    const shine = 2 / Math.max(0.05, rough * rough) ** 2;
    const spark = (from) => Math.max(0, dot(normal, unit(add(from, look)))) ** Math.min(shine, 400) * (1 - rough) * (0.35 + 0.65 * metal);
    const wrap = (from, most) => Math.max(0, dot(normal, from)) * most;
    const room = 0.34 + 0.2 * normal[1];
    const key = wrap(KEY, 1.35);
    const fill = wrap(FILL, 0.4);
    const back = wrap(BACK, 0.35);
    const edge = (1 - Math.max(0, dot(normal, look))) ** 4 * 0.18 * (1 - rough * 0.6);
    const mirror = metal * (1 - rough) * (0.25 + 0.75 * Math.max(0, normal[1] * 0.5 + 0.5) ** 2);
    const highlight = spark(KEY) * 1.4 + spark(FILL) * 0.4 + edge;
    return color.map((value, i) => {
      const warm = [1.04, 1, 0.94][i];
      const cool = [0.92, 0.98, 1.08][i];
      const matte = value * (1 - metal * 0.75) * (room + key * warm + (fill + back) * cool);
      const gleam = metal ? value : 1;
      return matte + highlight * gleam + mirror * value * 1.1 + value * glow;
    });
  }

  /** Darkens corners and seams, where less of the room's light gets in. */
  function occlude() {
    const reach = [3, 7, 13].map((step) => step * SAMPLES);
    const shade = new Float32Array(w * h).fill(1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = y * w + x;
        const depth = depths[at];
        if (depth === Infinity) continue;
        let hidden = 0;
        for (const step of reach) {
          for (const [dx, dy] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]]) {
            const [ox, oy] = [Math.round(dx * step), Math.round(dy * step)];
            // Both sides of a slope cancel out; both sides of a crease don't.
            const [one, other] = [behind(x + ox, y + oy, depth), behind(x - ox, y - oy, depth)];
            hidden += Math.max(0, one + other) * (step === reach[0] ? 1.4 : 1);
          }
        }
        shade[at] = 1 - Math.min(0.55, hidden * 0.09);
      }
    }
    for (let at = 0; at < w * h; at++) for (let part = 0; part < 3; part++) colours[at * 3 + part] *= shade[at];
  }

  /** How far in front of `depth` the surface at a pixel is, as a share of the model; far away counts for nothing. */
  function behind(x, y, depth) {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    const step = (depth - depths[y * w + x]) / (radius * 0.12);
    return step > 1.6 || step < -1.6 ? 0 : Math.max(-1, Math.min(1, step * 4));
  }

  /** The ground under the model: ruled every step, with the model's shadow on it. */
  function ground() {
    const step = gridStep(box.size);
    const floor = Math.min(0, box.low[1]);
    const height_ = eye[1] - floor;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = y * w + x;
        if (depths[at] !== Infinity) continue;
        const ray = add(add(scale(right, (x + 0.5 - w / 2) / zoom), scale(up, (h / 2 - y - 0.5) / zoom)), scale(look, -1));
        let tone = 1;
        if (height_ > 0 && ray[1] < -1e-4) {
          const reach = height_ / -ray[1];
          const [gx, gz] = [eye[0] + ray[0] * reach, eye[2] + ray[2] * reach];
          const fade = Math.max(0, 1 - Math.hypot(gx - box.center[0], gz - box.center[2]) / (radius * 3.2)) * Math.min(1, -ray[1] * 6);
          const width_ = (reach / zoom) * SAMPLES * 0.7;
          const line = (value) => Math.max(0, 1 - Math.abs(value - Math.round(value / step) * step) / width_);
          tone -= Math.max(line(gx), line(gz)) * 0.2 * fade + shadow(gx, gz) * 0.42;
        }
        for (let part = 0; part < 3; part++) colours[at * 3 + part] = PAPER[part] * tone;
      }
    }
  }

  function average() {
    const out = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let part = 0; part < 3; part++) {
          let sum = 0;
          for (let j = 0; j < SAMPLES; j++) for (let i = 0; i < SAMPLES; i++) sum += toScreen(colours[((y * SAMPLES + j) * w + x * SAMPLES + i) * 3 + part]);
          out[(y * width + x) * 3 + part] = Math.round((sum / SAMPLES ** 2) * 255);
        }
      }
    }
    return out;
  }
}

const toScreen = (value) => {
  // Highlights roll off instead of clipping to white.
  const held = value < 0.8 ? Math.max(0, value) : 1 - 0.2 * Math.exp(-(value - 0.8) / 0.2);
  return held <= 0.0031308 ? held * 12.92 : 1.055 * held ** (1 / 2.4) - 0.055;
};

/** How much of the light each spot of the ground loses to the model over it: softer the higher the part. */
function groundShadow(solids, box) {
  const cells = 160;
  const span = Math.max(box.size[0], box.size[2]) * 1.9 + box.size[1] * 0.4 || 1;
  const map = new Float32Array(cells * cells);
  const cell = (value, middle) => ((value - middle) / span + 0.5) * cells;
  const floor = Math.min(0, box.low[1]);
  for (const { positions, indices } of solids) {
    for (let i = 0; i < indices.length; i += 3) {
      // The key light's direction, brought down to the ground.
      const [a, b, c] = [0, 1, 2].map((corner) => {
        const at = indices[i + corner] * 3;
        const drop = (positions[at + 1] - floor) * 0.45;
        return [cell(positions[at] - (KEY[0] / KEY[1]) * drop, box.center[0]), cell(positions[at + 2] - (KEY[2] / KEY[1]) * drop, box.center[2])];
      });
      const twice = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(twice) < 1e-9) continue;
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(cells - 1, Math.max(a[1], b[1], c[1])); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(cells - 1, Math.max(a[0], b[0], c[0])); x++) {
          const u = ((b[0] - x - 0.5) * (c[1] - y - 0.5) - (b[1] - y - 0.5) * (c[0] - x - 0.5)) / twice;
          const v = ((c[0] - x - 0.5) * (a[1] - y - 0.5) - (c[1] - y - 0.5) * (a[0] - x - 0.5)) / twice;
          if (u >= -0.02 && v >= -0.02 && u + v <= 1.02) map[y * cells + x] = 1;
        }
      }
    }
  }
  let soft = map;
  for (let pass = 0; pass < 3; pass++) soft = blurred(soft, cells, 5);
  return (x, z) => {
    const [cx, cz] = [cell(x, box.center[0]) - 0.5, cell(z, box.center[2]) - 0.5];
    const [i, j] = [Math.floor(cx), Math.floor(cz)];
    if (i < 0 || j < 0 || i + 1 >= cells || j + 1 >= cells) return 0;
    const [u, v] = [cx - i, cz - j];
    return (soft[j * cells + i] * (1 - u) + soft[j * cells + i + 1] * u) * (1 - v) + (soft[(j + 1) * cells + i] * (1 - u) + soft[(j + 1) * cells + i + 1] * u) * v;
  };
}

function blurred(map, cells, reach) {
  const across = (source, step, line) => {
    const out = new Float32Array(source.length);
    for (let row = 0; row < cells; row++) {
      let sum = 0;
      for (let i = -reach; i < cells + reach; i++) {
        if (i + reach < cells) sum += source[row * line + (i + reach) * step];
        if (i - reach - 1 >= 0) sum -= source[row * line + (i - reach - 1) * step];
        if (i >= 0 && i < cells) out[row * line + i * step] = sum / (reach * 2 + 1);
      }
    }
    return out;
  };
  return across(across(map, 1, cells), cells, 1);
}

/** Several views in one picture, two to a row. */
export function sheet(model, { views = ["three-quarter", "front", "side", "top"], width = 1400, height = 1050, wire = false } = {}) {
  const columns = views.length > 1 ? 2 : 1;
  const rows = Math.ceil(views.length / columns);
  const [w, h] = [Math.floor(width / columns), Math.floor(height / rows)];
  const pixels = Buffer.alloc(w * columns * h * rows * 3, 0xee);
  views.forEach((name, index) => {
    const picture = view(model, { from: VIEWS[name], width: w, height: h, wire });
    const [left, top] = [(index % columns) * w, Math.floor(index / columns) * h];
    for (let y = 0; y < h; y++) picture.copy(pixels, ((top + y) * w * columns + left) * 3, y * w * 3, (y + 1) * w * 3);
  });
  return { width: w * columns, height: h * rows, pixels };
}

/** A picture as a .png file's bytes. */
export function png({ width, height, pixels }) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(data.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * Writes a picture where it was asked for. Only ever as a .png: these scripts
 * run without asking, so a mistyped path mustn't cost anyone another file.
 */
export async function savePng(path, picture) {
  if (extname(path ?? "").toLowerCase() !== ".png") {
    console.error(`--out takes a .png file, not ${path ? JSON.stringify(path) : "nothing"}.`);
    process.exit(2);
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, png(picture));
}

const near = (metres) => (metres >= 1 ? `${metres} m` : metres >= 0.01 ? `${+(metres * 100).toFixed(1)} cm` : `${+(metres * 1000).toFixed(2)} mm`);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const values = new Set(["--out", "--views", "--size"].map(option));
  const path = args.find((arg) => !arg.startsWith("--") && !values.has(arg));
  const views = (option("--views") ?? "three-quarter,front,side,top").split(",");
  const [width, height] = (option("--size") ?? "1400x1050").split("x").map(Number);
  const unknown = views.filter((name) => !VIEWS[name]);
  if (!path || unknown.length || !(width > 0 && height > 0)) {
    console.error(`Usage: node render.mjs <model> --out shot.png [--views ${Object.keys(VIEWS).join(",")}] [--size 1400x1050] [--wire]`);
    process.exit(2);
  }
  const model = await loadModel(path);
  const out = args.includes("--out") ? option("--out") : `${path.slice(0, path.length - extname(path).length)}.png`;
  await savePng(out, sheet(model, { views, width, height, wire: args.includes("--wire") }));
  console.log(`${out}: ${views.join(", ")}${views.length > 1 ? " (left to right, top to bottom)" : ""}. The ground's lines are ${near(gridStep(bounds(model).size))} apart.`);
}
