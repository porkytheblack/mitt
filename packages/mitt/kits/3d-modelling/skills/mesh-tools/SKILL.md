---
name: mesh-tools
description: Build 3D models in JavaScript and save them as .glb or .stl, check any model for mistakes, and make pictures of it to look at. Needs only Node. Use it for any 3D model work, also to check and picture models made with other tools.
---

Four files in this skill's folder:

- `mesh.mjs`: shapes, materials, placing, saving and loading. Copy it next to your script (`cp ${CLAUDE_SKILL_DIR}/mesh.mjs models/`), so the project works on its own.
- `check.mjs`: `node ${CLAUDE_SKILL_DIR}/check.mjs models/lamp.glb` prints the size, every part and what is wrong with it.
- `render.mjs`: `node ${CLAUDE_SKILL_DIR}/render.mjs models/lamp.glb --out <scratch folder>/lamp.png` draws it. Then look at the picture with view_image.
- `library.mjs`: `node ${CLAUDE_SKILL_DIR}/library.mjs models --out <scratch folder>/models.png` lists and pictures every model in a folder.

They read .glb, .gltf, .stl and .obj. An .stl is taken as millimetres with Z up.

## Units and directions

Metres. Y is up, the ground is y = 0, the front faces +Z, X is to the right. A 40 mm knob has `radius: 0.02`. `turn` is in degrees about X, then Y, then Z, counter-clockwise looking down the axis towards 0.

## A model

```js
import { arc, box, cylinder, group, lathe, material, place, saveGlb, saveStl } from "./mesh.mjs";

const HEIGHT = 0.095; // metres
const RADIUS = 0.041;
const WALL = 0.0035;

const glaze = material("glaze", "#2f6f8f", { rough: 0.3 });

const body = lathe({
  name: "body",
  material: glaze,
  profile: [
    [0, 0], ...arc([RADIUS - 0.006, 0.006], 0.006, -90, 0),   // up the outside
    ...arc([RADIUS - WALL / 2, HEIGHT - WALL / 2], WALL / 2, 0, 180), // over the rim
    [RADIUS - WALL, 0.012], [0, 0.007],                        // down the inside
  ],
});

await saveGlb("mug.glb", group("mug", [body]));
```

## Shapes

Every shape takes `name` and `material`. Boxes, cylinders, rings and flat plates stand on the ground; balls and doughnuts are centred on the origin.

| Shape | |
| --- | --- |
| `box({ size: [w, h, d], round, steps })` | `round` softens the edges by that radius; `steps: 1` makes it a chamfer |
| `cylinder({ radius, top, height, round, sides })` | `top` is the upper radius, 0 for a cone |
| `ring({ radius, inner, height })` | a pipe |
| `sphere({ radius })`, `torus({ radius, thickness })` | `thickness` is the radius of the tube |
| `lathe({ profile: [[distance, height], …], closed })` | a profile turned around Y, from the bottom up the outside. Begin and end at distance 0, or set `closed` for a wall. `arc([d, h], r, from, to)` gives rounded corners |
| `tube({ path: [[x, y, z], …], radius, round, closed })` | a bar along a path; `radius` can be a function of 0 to 1. `curve(points)` bends a path smoothly |
| `extrude({ outline: [[x, y], …], holes: [outline, …], depth, flat })` | a flat shape made thick, upright facing the front or lying `flat`. `rectangle(w, h, round)`, `circle(r)` and `shifted(outline, x, y)` make outlines |
| `mesh({ points, faces })` | anything else: faces are lists of point numbers, counter-clockwise from outside |

## Placing

`place(part, { at: [x, y, z], turn: [x, y, z], scale, name })`, `group(name, parts)`, `mirror(part, "x")`, `repeat(count, part, (i, count) => ({ at, turn }))`, `around(count, part, radius)` for a circle of them. `bounds(part)` tells you where it ended up.

## Surfaces

`material(name, "#rrggbb", { metal, rough, glow, alpha })`. Metals: `metal: 1, rough: 0.2–0.5`. Painted or plastic: `rough: 0.3–0.6`. Wood, cloth, stone: `rough: 0.7–0.95`. Glass: `alpha: 0.25, rough: 0.05`.

## Pictures

`--views` takes three-quarter, three-quarter-back, front, back, side, left, top and below. One view fills the picture: `--views front --size 900x900`. `--wire` shows the triangles. The lines on the ground are a round distance apart, which it prints, so you can judge the size.

There are no booleans here: cut holes with `extrude`'s `holes`, walls with `lathe`, and let parts overlap. When a shape must be cut out of another, use the openscad or blender skill.
