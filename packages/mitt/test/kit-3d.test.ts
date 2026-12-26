import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** The 3D modelling kit's scripts: plain JavaScript an agent copies and runs, so they are tested as it uses them. */
const folder = new URL("../kits/3d-modelling/skills/mesh-tools/", import.meta.url);
const tool = (name: string) => fileURLToPath(new URL(name, folder));
const node = (script: string, ...args: string[]) => promisify(execFile)(process.execPath, [tool(script), ...args], { cwd: dir });

const mesh = await import(new URL("mesh.mjs", folder).href);
const { inspect } = await import(new URL("check.mjs", folder).href);
const { png, sheet } = await import(new URL("render.mjs", folder).href);

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "mitt-kit-"));
});
after(() => rm(dir, { recursive: true, force: true }));

const near = (actual: number, expected: number, share = 0.02) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * share, `${actual} should be within ${share * 100}% of ${expected}`);

describe("shapes", () => {
  const plate = mesh.extrude({ outline: mesh.rectangle(2, 1), holes: [mesh.shifted(mesh.circle(0.2), 0.5, 0), mesh.shifted(mesh.circle(0.2), -0.5, 0), mesh.circle(0.1)], depth: 0.1 });
  const plateVolume = (2 - Math.PI * (0.08 + 0.01)) * 0.1;
  const shapes: Array<[string, unknown, number]> = [
    ["box", mesh.box({ size: [1, 2, 3] }), 6],
    ["rounded box", mesh.box({ size: [1, 2, 3], round: 0.05 }), 6],
    ["cylinder", mesh.cylinder({ radius: 0.5, height: 2, round: 0.02 }), Math.PI / 2],
    ["cone", mesh.cylinder({ radius: 0.5, top: 0, height: 3 }), Math.PI / 4],
    ["ring", mesh.ring({ radius: 0.5, inner: 0.4, height: 1 }), Math.PI * 0.09],
    ["sphere", mesh.sphere({ radius: 1 }), (4 / 3) * Math.PI],
    ["torus", mesh.torus({ radius: 1, thickness: 0.2 }), 2 * Math.PI ** 2 * 0.04],
    ["tube", mesh.tube({ path: [[0, 0, 0], [0, 1, 0]], radius: 0.1 }), Math.PI * 0.01],
    ["closed tube", mesh.tube({ path: mesh.circle(1, 40).map(([x, y]: number[]) => [x, 0, y]), radius: 0.1, closed: true }), 2 * Math.PI ** 2 * 0.01],
    ["plate with holes", plate, plateVolume],
    ["mirrored plate", mesh.mirror(mesh.place(plate, { at: [2, 0, 0], turn: [10, 20, 30] })), plateVolume],
    ["plate scaled by a negative number", mesh.place(plate, { scale: [-1, 1, 1] }), plateVolume],
  ];
  for (const [name, model, volume] of shapes) {
    test(`a ${name} is a closed solid facing outward, with the right volume`, () => {
      const found = inspect(model);
      assert.deepEqual(found.parts.flatMap((part: { problems: string[] }) => part.problems), []);
      near(found.volume, volume, 0.03);
    });
  }

  test("holes that line up leave no slivers", () => {
    const holes = [-0.35, 0, 0.35].map((y) => mesh.shifted(mesh.rectangle(0.1, 0.1), 0, y));
    assert.deepEqual(inspect(mesh.extrude({ outline: mesh.rectangle(2, 1), holes, depth: 0.1 })).parts[0].problems, []);
  });

  test("what can't be made says why", () => {
    assert.throws(() => mesh.material("odd", "blue"), /#rrggbb/);
    assert.throws(() => mesh.mesh({ name: "gap", points: [[0, 0, 0], [1, 0, 0]], faces: [[0, 1, 2]] }), /"gap" has a face with a point that isn't there/);
    assert.throws(() => mesh.extrude({ outline: [[0, 0], [1, 1], [1, 0], [0, 1]], depth: 1 }), /crosses itself/);
  });
});

describe("files", () => {
  const oak = mesh.material("oak", "#b98a55", { rough: 0.7 });
  const leg = mesh.cylinder({ name: "leg", radius: 0.02, height: 0.7, material: oak });
  const table = mesh.group("table", [
    mesh.place(mesh.box({ name: "top", size: [1.2, 0.03, 0.6], material: oak }), { at: [0, 0.7, 0] }),
    mesh.around(4, leg, 0.25, { from: 45 }),
  ]);

  test("a .glb keeps names, places, sizes and materials", async () => {
    const path = await mesh.saveGlb(join(dir, "deep", "table.glb"), table);
    const read = mesh.flatten(await mesh.loadModel(path));
    assert.deepEqual(read.map((part: { name: string }) => part.name), ["top", "leg 1", "leg 2", "leg 3", "leg 4"]);
    assert.equal(read[0].material.name, "oak");
    near(read[0].material.rough, 0.7);
    const { size, low } = mesh.bounds(await mesh.loadModel(path));
    [1.2, 0.73, 0.6].forEach((expected, i) => near(size[i], expected, 0.001));
    assert.equal(low[1], 0);
  });

  test("an .stl is in millimetres with Z up, and comes back as its separate solids", async () => {
    const path = await mesh.saveStl(join(dir, "table.stl"), table);
    const bytes = await readFile(path);
    assert.equal(bytes.length, 84 + bytes.readUInt32LE(80) * 50);
    const read = await mesh.loadModel(path);
    assert.equal(mesh.flatten(read).length, 5);
    near(mesh.bounds(read).size[1], 0.73, 0.001);
  });

  test("an .obj is read by its named objects", async () => {
    const path = join(dir, "two.obj");
    await writeFile(path, "o one\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf -4 -1 -2\no two\nv 5 0 0\nv 6 0 0\nv 5 1 0\nf 5//1 6//1 7//1\n");
    const found = inspect(await mesh.loadModel(path));
    assert.deepEqual(found.parts.map((part: { name: string; closed: boolean }) => [part.name, part.closed]), [["one", true], ["two", false]]);
  });

  test("a compressed or unknown file says so", async () => {
    const path = join(dir, "packed.gltf");
    await writeFile(path, JSON.stringify({ asset: { version: "2.0" }, extensionsRequired: ["KHR_draco_mesh_compression"] }));
    await assert.rejects(mesh.loadModel(path), /compressed \(KHR_draco_mesh_compression\)/);
    await assert.rejects(mesh.loadModel(tool("SKILL.md")), /reads \.glb, \.gltf, \.stl and \.obj/);
  });
});

describe("scripts", () => {
  test("a picture holds the model, its shadow and the ground", () => {
    const picture = sheet(mesh.box({ size: [1, 1, 1], material: mesh.material("red", "#cc2211") }), { views: ["front"], width: 80, height: 60 });
    assert.equal(picture.pixels.length, 80 * 60 * 3);
    const at = (x: number, y: number) => [...picture.pixels.subarray((y * 80 + x) * 3, (y * 80 + x) * 3 + 3)];
    const [red, green] = at(40, 30);
    assert.ok(red! > green! * 1.5, `the middle is the box: ${at(40, 30)}`);
    assert.ok(Math.min(...at(2, 2)) > 200, `a corner is the pale room: ${at(2, 2)}`);
    const file = png(picture);
    assert.deepEqual([file.toString("latin1", 1, 4), file.readUInt32BE(16), file.readUInt32BE(20)], ["PNG", 80, 60]);
  });

  test("check, render and library run from the command line", async () => {
    await mesh.saveGlb(join(dir, "models", "ok.glb"), mesh.sphere({ name: "ball", radius: 0.1 }));
    await mesh.saveGlb(join(dir, "models", "open.glb"), mesh.mesh({ name: "sheet", points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] }));
    assert.match((await node("check.mjs", "models/ok.glb")).stdout, /200\.0 × 200\.0 × 200\.0 mm[\s\S]*Every part is a closed solid/);
    assert.match((await node("check.mjs", "models/open.glb")).stdout, /PROBLEM: 3 open edges/);
    assert.match((await node("render.mjs", "models/ok.glb", "--out", "out/ok.png", "--size", "160x120", "--views", "front,top")).stdout, /front, top[\s\S]*lines are/);
    assert.match((await node("library.mjs", "models", "--out", "out/all.png")).stdout, /1\. ok\.glb: 200 × 200 × 200 mm[\s\S]*2\. open\.glb: .*needs fixing: sheet/);
    assert.equal((await readFile(join(dir, "out", "all.png"))).readUInt32BE(16), 720);
    await assert.rejects(node("render.mjs", "models/ok.glb", "--views", "sideways"), /Usage: node render\.mjs/);
  });

  test("pictures are only ever written as .png, so running them can't cost another file", async () => {
    await mesh.saveGlb(join(dir, "models", "ok.glb"), mesh.sphere({ name: "ball", radius: 0.1 }));
    await writeFile(join(dir, "notes.md"), "keep me");
    for (const script of ["render.mjs", "library.mjs"]) {
      const from = script === "render.mjs" ? "models/ok.glb" : "models";
      await assert.rejects(node(script, from, "--out", "notes.md"), /--out takes a \.png file, not "notes\.md"/);
      await assert.rejects(node(script, from, "--out"), /--out takes a \.png file, not nothing/);
    }
    assert.equal(await readFile(join(dir, "notes.md"), "utf8"), "keep me");
    // Without --out, the picture goes beside the model, under its name.
    await node("render.mjs", "models/ok.glb", "--size", "160x120", "--views", "front");
    assert.equal((await readFile(join(dir, "models", "ok.png"))).readUInt32BE(16), 160);
  });
});
