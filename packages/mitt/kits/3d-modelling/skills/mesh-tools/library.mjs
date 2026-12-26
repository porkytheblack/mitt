#!/usr/bin/env node
// Every model in a folder: its size, its parts and a small picture of each.
//
//   node library.mjs [folder] [--out models.png]

import { readdir } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { inspect } from "./check.mjs";
import { loadModel } from "./mesh.mjs";
import { VIEWS, savePng, view } from "./render.mjs";

const KINDS = new Set([".glb", ".gltf", ".stl", ".obj"]);
const SKIPPED = new Set(["node_modules", ".git"]);
const [WIDTH, HEIGHT, COLUMNS] = [360, 270, 4];

async function modelsIn(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && !SKIPPED.has(entry.name)) found.push(...(await modelsIn(path)));
    else if (entry.isFile() && KINDS.has(extname(entry.name).toLowerCase())) found.push(path);
  }
  return found.sort();
}

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
const folder = args.find((arg) => !arg.startsWith("--") && arg !== out) ?? ".";
const paths = await modelsIn(folder);
if (paths.length === 0) {
  console.log(`No .glb, .gltf, .stl or .obj files in ${folder}.`);
  process.exit(0);
}

const pictures = [];
for (const path of paths) {
  const name = relative(folder, path);
  try {
    const model = await loadModel(path);
    const { size, triangles, parts } = inspect(model);
    const broken = parts.filter((part) => part.problems.length).map((part) => part.name);
    pictures.push(view(model, { from: VIEWS["three-quarter"], width: WIDTH, height: HEIGHT }));
    console.log(`${pictures.length}. ${name}: ${size.map((value) => (value * 1000).toFixed(0)).join(" × ")} mm, ${parts.length} part${parts.length === 1 ? "" : "s"}, ${triangles} triangles${broken.length ? `, needs fixing: ${broken.join(", ")}` : ""}`);
  } catch (error) {
    console.log(`-  ${name}: ${error instanceof Error ? error.message : error}`);
  }
}

if (args.includes("--out") && pictures.length) {
  const columns = Math.min(COLUMNS, pictures.length);
  const width = columns * WIDTH;
  const height = Math.ceil(pictures.length / columns) * HEIGHT;
  const pixels = Buffer.alloc(width * height * 3, 0xf4);
  pictures.forEach((picture, index) => {
    const [left, top] = [(index % columns) * WIDTH, Math.floor(index / columns) * HEIGHT];
    for (let y = 0; y < HEIGHT; y++) picture.copy(pixels, ((top + y) * width + left) * 3, y * WIDTH * 3, (y + 1) * WIDTH * 3);
  });
  await savePng(out, { width, height, pixels });
  console.log(`${out}: the numbered models, left to right, ${columns} to a row.`);
}
