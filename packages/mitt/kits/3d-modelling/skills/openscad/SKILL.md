---
name: openscad
description: Make mechanical parts with OpenSCAD, cutting shapes out of each other - brackets, enclosures, clips, mounts, gears - and save them for printing. Use it when a part needs holes or cut-outs that go through solids at angles, or when the project has .scad files.
---

Find it first: `command -v openscad`, or on macOS `/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD`. If it isn't there, say so and offer to work with mesh-tools instead; don't install it without asking.

- Units are millimetres and Z is up.
- Build: `openscad -o part.stl part.scad`. Change a value from outside: `-D 'width=40'`; a text keeps its own quotes, `-D 'label="A1"'`.
- Keep every dimension that matters in a named variable at the top of the file, tolerances too (`fit = 0.3;` for parts that slide, `0.15` for ones that press together).
- Set `$fn = 64;` for round things that show, lower while you work.
- When you cut a shape out of another, let it stick out on both sides by a little (`-1` and `+2`), so no paper-thin skin is left.
- Errors and warnings come on stderr with the line. "Object may not be a valid 2-manifold" means the .stl can't be printed: find the faces that only touch along an edge and make them overlap.

To look at it, use mesh-tools: its render.mjs and check.mjs read the .stl. For a .glb with names and colours, build each part to its own .stl, then load and place them with `loadModel` and `saveGlb` from mesh-tools' mesh.mjs.

```openscad
// A phone stand. Prints lying on its side, without supports.
width = 70; thick = 6; angle = 65; lip = 14;
$fn = 48;
module profile() {
  offset(r = 2) offset(delta = -2) union() {
    square([90, thick]);
    translate([20, 0]) rotate(angle) square([95, thick]);
    translate([20 - lip, 0]) square([thick, lip]);
  }
}
linear_extrude(width) profile();
```
