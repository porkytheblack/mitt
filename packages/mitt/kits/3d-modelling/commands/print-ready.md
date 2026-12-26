---
description: Check a model for 3D printing and fix what would fail
argument-hint: [model]
---
Get a 3D model ready to print.

The model: $ARGUMENTS (if none is named, the one this session made or changed last, else the newest in the project)

1. Run the mesh-tools skill's check.mjs on it. Every part must be a closed solid facing outward.
2. Look at it from below and from the side. Find what a printer can't do: walls under 1.2 mm, holes under 2 mm, parts that only touch, overhangs past 45° with nothing under them, and too little touching the bed.
3. Fix these in the script that makes the model and build it again. If a fix changes how it looks, say so before you make it.
4. Save it as .stl, in millimetres, lying the way it should print, and hand it over.

End with its size, how to lay it on the bed, whether it needs supports, and the printer settings that matter for it.
