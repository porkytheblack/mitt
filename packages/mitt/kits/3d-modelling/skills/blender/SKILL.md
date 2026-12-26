---
name: blender
description: Make, change, texture and render 3D models with Blender from a script, without opening its window. Use it for organic shapes, subdivision, booleans, UVs and textures, and for .blend files.
---

Find it first: `command -v blender`, or on macOS `/Applications/Blender.app/Contents/MacOS/Blender`. If it isn't there, say so and offer to work with mesh-tools instead; don't install it without asking. `blender --version` tells you which Python calls exist: some names below changed in 4.1 and 5.0.

Run a script without the window, from an empty scene, with its errors ending the run:

```sh
blender --background --factory-startup --python-exit-code 1 --python models/chair.py -- models/chair.glb
```

```python
import bpy, math, sys

out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

def surface(name, color, rough=0.6, metal=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = material.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)   # linear, not sRGB
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return material

oak = surface("oak", (0.45, 0.24, 0.1), rough=0.7)

bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.45))
seat = bpy.context.object
seat.name = "seat"
seat.scale = (0.42, 0.42, 0.03)
bpy.ops.object.transform_apply(scale=True)          # before a bevel, or it comes out uneven
bevel = seat.modifiers.new("soft edges", "BEVEL")
bevel.width, bevel.segments = 0.006, 3
seat.data.materials.append(oak)

bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_apply=True)
```

- Units are metres and Z is up; the .glb comes out Y up by itself.
- Prefer `bpy.data` and object properties to `bpy.ops`: many operators need the window. Those that need a selection want `bpy.context.view_layer.objects.active` set.
- Modifiers do most of the work: BEVEL, SUBSURF, SOLIDIFY, MIRROR, ARRAY, BOOLEAN (`solver = "EXACT"`), SCREW. `export_apply=True` applies them in the file and leaves the script's model as it was.
- Smooth shading with sharp edges: `mesh.shade_smooth()` then `mesh.set_sharp_from_angle(angle=math.radians(40))` (4.1 and later).
- An .stl for printing: `bpy.ops.wm.stl_export(filepath=…, global_scale=1000)` (4.1 and later).
- Read a file: `bpy.ops.wm.open_mainfile(filepath=…)` for .blend, `bpy.ops.import_scene.gltf(…)`, `bpy.ops.wm.stl_import(…)`, `bpy.ops.wm.obj_import(…)`. Save another .blend beside the user's rather than over it, unless they asked for the change in place.
- Pictures while you work: export the .glb and use mesh-tools' render.mjs, which takes seconds. For a finished picture, render with Cycles, which needs no screen: `scene.render.engine = "CYCLES"`, 64 samples with denoising, a camera, a large area light and a grey world.
