# Models

A model is an object made of parts, described in JSON. The engine makes real meshes from it, with rounded edges, panel gaps, cut-outs and soft shadows in the corners. An agent sends it with `world_edit`; code can place the same text with `bxr.model.place`.

Agents fetch the sections below one at a time with `model_help`, so each stands on its own.

## Format

`{"op": "model", "name": "red roadster", "position": [0, 0, -4], "looks": {…}, "parts": {"hull": {…}, "wheel": {…}}}`

Metres and degrees. x is right, y up, and **the front of a thing faces +z**. `position` is where the model's own [0, 0, 0] goes: on the floor, under its middle. `rotation` turns the whole. Later calls with the same `name` add their `parts` to it; a part of the same name takes the old one's place. `change` alters only the fields it names: `{"change": {"wheel": {"r": 0.4}}}`. `remove` takes parts away: `["spoiler"]`.

**From something finished.** `"like": "sports car"` gives a new model every part and look of a whole thing: sports car, motorcycle, steam locomotive, dragon, lighthouse, grandfather clock. The name of a model in the world works too. What the same call says in `looks`, `change`, `remove` and `parts` comes on top, so `{"op": "model", "name": "blue racer", "position": [0, 0, -4], "like": "sports car", "looks": {"paint": "blue car paint"}}` is a whole request.

**Shapes.** Each part has one:

| | |
|---|---|
| `box` | [x, y, z] sizes, around its middle. Edges are rounded; `round` says by how much |
| `ball` | a diameter, or [x, y, z] for an egg |
| `rod` | [radius, height] or [radius below, radius above, height], along y, around its middle |
| `ring` | [radius, thickness], lying flat: around y |
| `lathe` | [[radius, y], …] turned around y: bottles, columns, wheels, domes, towers. A radius of 0 closes an end. `smooth` true curves through the points, `round` softens the corners, `thick` makes a shell |
| `tube` | [[x, y, z, radius], …] a smooth bent pipe through points. A radius left out stays the same; two, [x, y, z, width, height], make it flat. `straight`, `loop`, `section` |
| `plate` | [[x, y], …] an outline cut from a sheet `deep` thick, with `holes` ([x, y, radius] or an outline), `bevel`, `smooth`, `round`. `view` "side" takes [z, y], "top" [x, z] |
| `body` | a hull along z, for cars, boats, aircraft, shoes: `top` [[z, y], …] its upper line, `low` [[z, y], …] its underside, `half` [[z, x], …] half its width. `section` 0 is a box and 1 an ellipse, or half an outline [[x, y], …] from [0, 0] below to [0, 1] above with x to 1. `ends` [back, front] rounds them, in metres |
| `skin` | limbs that melt into each other, for animals and people: a list of limbs, each [[x, y, z, radius], …]. Limbs in `both` are there on both sides |
| `sheet` | cloth or a sail through two or more curves, each [[x, y, z], …]; `thick` |
| `coil` | [radius, wire radius, height, turns] a spring |
| `leaf` | [length, width, droop] |
| `use` | a ready part of the library, with its parameters: `{"use": "wheel", "r": 0.36, "spokes": 7}` |
| `parts` | a group of parts, placed as one |
| `spot` | [x, y, z] nothing to see, but a named place: "seat" is where a driver's hips are |

**Placing.** `at` [x, y, z], `turn` [x, y, z] in degrees, `scale`, and `axis` "x" or "z" to lay along another axis what lies along y (rods, rings, lathes, wheels). `mirror` true makes a second one at -x; "z" at -z. `copies` [n, dx, dy, dz] makes a row. `around` n makes a circle around y, or [n, "z"] around z, always about the origin of the group it is in. `along` {"path": [[x, y, z], …], "n": 20, "grow": [1, 0.5]} spreads them along a curve, facing the way it goes. `scatter` [n, rx, ry, rz] spreads them over an egg, or over the ground when ry is 0. `on` "hull", `from` "front" lays a part on the surface of another at `at` [a, b, off]; its y then points away from the surface, and windows, lamps and dials face outwards.

**Moving.** `moves` true makes a part an entity of its own, named "red roadster/door", that code and later edits can turn around its own origin or `pivot`. "spin" is for wheels: mirrored ones all turn the same way. Of two, one is "door left" and the other "door right"; of four, one is "wheel front left". Left is -x, as you see it when you stand in front.

**Cuts** give a surface its detail. `cut` is one or a list, each a drawing seen `from` "side" (both sides), "right", "left", "front", "back", "top" or "bottom". Places are [z, y] from a side, [x, y] from the front or back and [x, z] from the top. A drawing is `circle` [a, b, radius], `box` [a, b, width, height, round], `path` [[a, b], …] closed or `line` [[a, b], …] open. Then:

- only `wide`: a gap or groove along it, such as around a door: `{"path": […], "wide": 0.007}`
- `part`: a panel that opens. `{"path": […], "part": "door"}` cuts it out and makes it a moving part, with its hinge at the front edge of a door and the inner edge of a lid, or at `pivot`. Give the window above it the same `part` and both move together. A part of that name, `"door": {"parts": {"handle": {…}}}`, adds what is on it. From the "side" it makes "door left" and "door right"
- `deep`: pressed in, with `look` for its floor: grilles, wheel arches, panels
- `look` alone: that area is made of something else: windows, stripes
- `hole` true: right through
- `trim` [thickness, look]: a rod around its edge. `lip`: a raised edge, as around a wheel arch
- `mirror`, `copies` [n, da, db]: rows of louvres, planks, rivets

`swell` {"at", "r", "by"} pushes a surface out softly, for muscles and wings. `bumps` [height, width] roughens it. `taper` 0.6 narrows it upwards.

**Looks** are words: a stuff, with a colour and how it is kept. "dark green car paint", "worn brass", "matte black plastic", "#7a4a2a leather". Stuffs: car paint, paint, enamel, lacquer, plastic, rubber, chrome, steel, brushed steel, aluminium, iron, cast iron, gold, brass, copper, bronze, silver, rust, carbon, glass, clear glass, tinted glass, mirror, leather, cloth, velvet, canvas, wood, oak, walnut, mahogany, pine, bark, planks, stone, rock, concrete, plaster, marble, granite, brick, blocks, tiles, shingles, roof tiles, slate, thatch, porcelain, clay, ivory, bone, horn, skin, scales, fur, hair, feathers, grass, leaves, snow, ice, paper, wax, grille, lamp, glow, neon, fire, screen. `looks` names those used often, or says them exactly: `{"hide": {"stuff": "leather", "color": "#5a2010", "rough": 0.4, "scale": 0.02}}`, also `second` for the pattern's other colour, `metal`, `coat`, `opacity`, `glow`.

**Your own parts.** `define` {"lamp": {"params": {"r": 0.1}, "parts": {"glass": {"ball": "=r*2"}}}} makes something that `use` can place many times. A value that begins with = is worked out: "=r*0.5+0.02".

**Limits.** At most 80,000 triangles, and best under 12 materials. More is made coarser by itself, and the reply says so. `detail` 0.5 makes the whole coarser.

**Keeping one.** `model_keep` with `"in": "source"` writes the description into `models.blood` of the experience and rebuilds: from then on the code makes it, for everyone. With `"in": "library"` it goes under a name into the person's own library on their computer; `like` begins from it in any world, and `use` puts it into another model as a part. The first model in the code of a world brings the builder with it: the published `hello` with a sports car in it is 361 KB zipped instead of 57, and took 0.10 to 0.31 seconds longer to start in Node on an M5 Max.

## How to make it good

1. Get the proportions right first. Think of the real thing's length, width and height in metres and of where its lines run, and put 6 to 9 points on each line of a body.
2. Work in layers: the big shape; then panels, windows, grooves and recesses cut into it; then small things that catch the light: trims, bolts, handles, lamps, vents, hinges, cables. The last layer is what makes it look real, and rows of small things cost one line with `copies`, `around` or `mirror`.
3. Use at least four materials that differ in shine: paint, chrome, rubber, glass.
4. Show what is inside: a dark recess, seats behind the glass, an engine under a grille.
5. Someone is watching it grow. If a rough one stands already, go on under its name: a part of the same name takes the rough one's place, and `remove` takes away what is no longer needed. Send the body with its cuts first and alone, and then the rest, about eight parts in each call, so that something new appears every few seconds. Don't work out every number beforehand: send it, read the reply, and correct what is off with `change`.
6. An example shows how much detail a thing needs and how to say it. Make your own thing, with its own lines, and not the example again.
7. Read the reply. `size` tells whether the proportions came out as meant, and `problems` which part didn't.

## Car

A sports car, 4.3 m long, which `"like": "sports car"` begins from. The hull is one body with everything cut into it, and its doors and bonnet open. For another car, begin from it and change the lines of `hull`, `cabin` and `pillar` together, and where the wheels are.

```json
{"op": "model", "name": "sports car", "position": [0, 0, -5], "looks": {"paint": "red car paint", "trim": "black plastic", "seats": "black leather", "window": {"stuff": "glass", "color": "#1c2529", "opacity": 0.38}}, "detail": 0.75, "parts": {
  "hull": {"body": {"top": [[-2.12, 0.74], [-1.9, 0.88], [-1.2, 0.93], [-0.4, 0.88], [0.6, 0.82], [1.4, 0.74], [1.9, 0.6], [2.15, 0.44]], "low": [[-2.12, 0.38], [-1.7, 0.2], [1.7, 0.16], [2.15, 0.2]], "half": [[-2.12, 0.78], [-1.5, 0.94], [-0.3, 0.88], [1.2, 0.93], [1.8, 0.82], [2.15, 0.55]], "section": [[0, 0], [0.86, 0.02], [0.97, 0.2], [1, 0.5], [0.94, 0.78], [0.74, 0.95], [0, 1]], "ends": [0.08, 0.12]}, "look": "paint", "swell": [{"at": [0.72, 0.72, 1.3], "r": [0.42, 0.4, 0.75], "by": 0.09, "mirror": true}, {"at": [0.75, 0.8, -1.3], "r": [0.42, 0.4, 0.8], "by": 0.07, "mirror": true}], "cut": [{"circle": [1.3, 0.34, 0.4], "deep": 0.32, "look": "trim", "lip": 0.018}, {"circle": [-1.3, 0.34, 0.4], "deep": 0.32, "look": "trim", "lip": 0.018}, {"path": [[-0.62, 0.27], [0.72, 0.27], [0.8, 0.55], [0.74, 0.95], [-0.62, 0.95], [-0.72, 0.6]], "part": "door", "look": "trim", "deep": 0.03}, {"from": "top", "path": [[-0.6, 0.98], [0.6, 0.98], [0.5, 1.6], [0.25, 1.8], [-0.25, 1.8], [-0.5, 1.6]], "part": "bonnet", "look": "trim"}, {"from": "top", "path": [[-0.56, 0.84], [0.56, 0.84], [0.64, 0.3], [0.62, -0.6], [0.48, -1.2], [-0.48, -1.2], [-0.62, -0.6], [-0.64, 0.3]], "hole": true}, {"from": "front", "box": [0, 0.3, 0.9, 0.16, 0.05], "deep": 0.12, "look": "grille", "trim": [0.008, "trim"]}, {"from": "front", "box": [0.62, 0.3, 0.22, 0.12, 0.04], "deep": 0.08, "look": "trim", "mirror": true}, {"from": "back", "box": [0, 0.36, 1.1, 0.18, 0.04], "deep": 0.05, "look": "trim"}, {"path": [[-0.98, 0.5], [-0.78, 0.52], [-0.83, 0.68], [-0.95, 0.72]], "deep": 0.06, "look": "trim"}, {"from": "top", "box": [0, -1.65, 0.9, 0.03, 0.01], "deep": 0.02, "look": "trim", "copies": [4, 0, 0.06]}]},
  "cabin": {"body": {"top": [[-1.45, 0.9], [-0.9, 1.12], [-0.3, 1.22], [0.1, 1.2], [0.95, 0.8]], "low": 0.72, "half": [[-1.45, 0.5], [-0.5, 0.68], [0.3, 0.7], [0.95, 0.6]], "section": [[0, 0], [1, 0.05], [0.98, 0.4], [0.78, 0.88], [0.55, 0.99], [0, 1]], "ends": [0.02, 0.02]}, "look": "window", "cut": [{"from": "bottom", "box": [0, -0.25, 0.96, 2.2], "hole": true}, {"path": [[-0.6, 0.82], [0.74, 0.82], [0.55, 0.93], [0.12, 1.1], [-0.25, 1.13], [-0.6, 1.06]], "part": "door", "deep": 0.004}, {"from": "top", "path": [[-0.52, -1.3], [0.52, -1.3], [0.55, -0.6], [0.52, 0.02], [-0.52, 0.02], [-0.55, -0.6]], "deep": -0.006, "look": "paint"}]},
  "pillar": {"tube": [[0.66, 0.82, 0.75, 0.03, 0.02], [0.53, 1.16, 0.12, 0.028, 0.02], [0.5, 1.17, -0.6, 0.03, 0.02], [0.5, 0.9, -1.42, 0.05, 0.02]], "section": 0.5, "look": "paint", "mirror": true},
  "door": {"parts": {"handle": {"box": [0.014, 0.022, 0.16], "round": 0.006, "at": [0.9, 0.72, -0.5], "look": "chrome"}, "arm": {"tube": [[0.78, 0.86, 0.62, 0.012], [0.94, 0.93, 0.6, 0.012]], "look": "trim"}, "mirror": {"body": {"top": [[0.53, 0.99], [0.6, 1.01], [0.68, 0.98]], "low": [[0.53, 0.9], [0.6, 0.89], [0.68, 0.92]], "half": [[0.53, 0.1], [0.6, 0.1], [0.68, 0.06]], "section": 0.7, "ends": [0.005, 0.04]}, "at": [1, 0, 0], "look": "paint", "cut": {"from": "back", "box": [0, 0.945, 0.17, 0.07, 0.03], "deep": 0.004, "look": "chrome"}}, "rest": {"box": [0.05, 0.03, 0.4], "round": 0.012, "at": [0.8, 0.62, -0.05], "look": "trim"}}},
  "wheel": {"use": "wheel", "axis": "x", "at": [0.8, 0.34, 1.3], "copies": [2, 0, 0, -2.6], "mirror": true, "moves": "spin", "spokes": 10},
  "floor": {"box": [1.36, 0.03, 2.1], "at": [0, 0.24, -0.15], "look": "trim"},
  "bulkhead": {"box": [1.3, 0.5, 0.03], "at": [0, 0.5, 0.88], "look": "trim"},
  "tunnel": {"box": [0.2, 0.24, 1.5], "round": 0.05, "at": [0, 0.36, -0.1], "look": "seats"},
  "shift": {"at": [0, 0.48, 0.1], "parts": {"stick": {"rod": [0.007, 0.12], "at": [0, 0.06, 0], "look": "chrome"}, "knob": {"ball": 0.045, "at": [0, 0.13, 0], "look": "trim"}}},
  "dash": {"body": {"top": [[0.42, 0.78], [0.5, 0.82], [0.85, 0.8]], "low": [[0.42, 0.62], [0.85, 0.55]], "half": 0.62, "section": 0.4, "ends": 0.03}, "look": "seats"},
  "gauge": {"use": "gauge", "face": "trim", "marks": "red glow", "r": 0.05, "at": [0.38, 0.74, 0.4], "turn": [0, 180, 0], "copies": [2, -0.11, 0, 0]},
  "vent": {"box": [0.14, 0.05, 0.01], "at": [0, 0.73, 0.415], "copies": [2, -0.4, 0, 0], "look": "grille"},
  "car seat": {"use": "car seat", "trim": "seats", "at": [0.33, 0.22, -0.42], "scale": 0.82, "look": "seats", "mirror": true, "detail": 0.6},
  "steering wheel": {"moves": true, "at": [0.33, 0.73, 0.24], "turn": [115, 0, 0], "parts": {"wheel": {"use": "steering wheel", "turn": [-90, 0, 0], "r": 0.17, "rim": "trim", "spoke": "chrome"}}},
  "column": {"tube": [[0.33, 0.73, 0.25, 0.025], [0.33, 0.67, 0.45]], "look": "trim"},
  "seat": {"spot": [0.33, 0.44, -0.42]},
  "passenger seat": {"spot": [-0.33, 0.44, -0.42]},
  "engine": {"use": "engine", "block": "trim", "pipes": "chrome", "wires": "red glow", "at": [0, 0.2, 1.12], "scale": 0.68, "detail": 0.3},
  "headlight": {"on": "hull", "from": "front", "at": [0.6, 0.52], "ball": [0.26, 0.04, 0.1], "look": "clear glass", "mirror": true},
  "lamp": {"on": "hull", "from": "front", "at": [0.6, 0.52, 0.004], "rod": [0.035, 0.02], "look": "lamp", "mirror": true, "copies": [2, -0.09, 0, 0]},
  "tail": {"on": "hull", "from": "back", "at": [0.45, 0.62], "box": [0.5, 0.02, 0.05], "round": 0.01, "look": "red glow", "mirror": true},
  "spoiler": {"plate": [[-0.16, 0], [-0.1, 0.02], [0.1, 0.012], [0.14, 0]], "deep": 1.6, "view": "side", "at": [0, 1.12, -1.95], "smooth": true, "look": "trim"},
  "stay": {"tube": [[0.5, 0.88, -1.85, 0.012, 0.04], [0.5, 1.12, -1.95, 0.012, 0.04]], "look": "trim", "mirror": true},
  "exhaust": {"lathe": [[0.05, 0], [0.055, 0.12], [0.05, 0.13], [0.045, 0.12], [0.04, 0.02]], "axis": "z", "turn": [0, 180, 0], "at": [0.25, 0.32, -2.02], "look": "chrome", "mirror": true}
}}
```

## Creature

A dragon. One skin for body, neck, head and legs, and the rest laid over it. For other animals start from the library: horse, cat, bird, fish, person. The horse, the cat and the person have legs that go when they do with `"walks": true`: a `go` rule moves them, or in code [`bxr.anim.Stride`](WORLDS.md#creatures). For your own creature, make each leg a part of its own called "leg", with `moves` true and `pivot` at the hip, and below it a "shin" with its pivot at the knee.

```json
{"op": "model", "name": "dragon", "position": [0, 0, -5], "looks": {"hide": "dark green scales", "plate": "bronze horn", "belly": "mustard scales"}, "parts": {
  "body": {"skin": [[[0, 0.22, -3.1, 0.02], [0.25, 0.2, -2.6, 0.07], [0.15, 0.42, -1.9, 0.14], [0, 0.82, -1.2, 0.24], [0, 1.02, -0.6, 0.36], [0, 1.12, 0, 0.42], [0, 1.22, 0.5, 0.38], [0, 1.6, 0.95, 0.24], [0, 2.05, 1.15, 0.18], [0, 2.35, 1.42, 0.17]], [[0, 2.36, 1.4, 0.18], [0, 2.38, 1.62, 0.19], [0, 2.3, 1.86, 0.13], [0, 2.25, 2.08, 0.1]]], "both": [[[0.24, 1.05, -0.55, 0.26], [0.42, 0.72, -0.35, 0.21], [0.46, 0.42, -0.62, 0.12], [0.46, 0.12, -0.5, 0.09], [0.47, 0.07, -0.3, 0.09]], [[0.26, 1.16, 0.55, 0.22], [0.42, 0.8, 0.48, 0.15], [0.43, 0.42, 0.62, 0.1], [0.43, 0.1, 0.6, 0.08], [0.44, 0.07, 0.75, 0.08]], [[0.05, 2.46, 1.5, 0.06], [0.1, 2.5, 1.68, 0.05], [0.09, 2.42, 1.8, 0.03]]], "look": "hide"},
  "jaw": {"skin": [[[0, 2.2, 1.55, 0.09], [0, 2.09, 1.82, 0.075], [0, 2.08, 2.04, 0.05]]], "look": "hide"},
  "belly": {"tube": [[0, 0.55, -1.15, 0.12, 0.05], [0, 0.66, -0.6, 0.22, 0.06], [0, 0.71, 0, 0.27, 0.06], [0, 0.9, 0.62, 0.25, 0.06], [0, 1.5, 1.1, 0.15, 0.05], [0, 2.0, 1.29, 0.1, 0.04]], "look": "belly", "bumps": [0.02, 0.09]},
  "eye": {"use": "eye", "r": 0.045, "iris": "amber glow", "slit": 1, "at": [0.135, 2.43, 1.72], "turn": [0, 58, 0], "mirror": true},
  "horn": {"tube": [[0.09, 2.48, 1.42, 0.05], [0.17, 2.68, 1.2, 0.036], [0.22, 2.78, 0.92, 0.02], [0.2, 2.92, 0.74, 0.003]], "mirror": true, "look": "plate"},
  "cheek spike": {"tube": [[0.15, 2.3, 1.45, 0.035], [0.26, 2.3, 1.26, 0.018], [0.33, 2.36, 1.12, 0.002]], "mirror": true, "look": "plate"},
  "nostril": {"ball": [0.03, 0.02, 0.045], "at": [0.055, 2.325, 2.1], "mirror": true, "look": "black rubber"},
  "teeth": {"rod": [0.014, 0.001, 0.06], "turn": [180, 0, 0], "at": [0.075, 2.17, 1.82], "copies": [5, -0.004, 0, 0.06], "mirror": true, "look": "ivory"},
  "fang": {"rod": [0.018, 0.001, 0.1], "at": [0.05, 2.17, 2.03], "mirror": true, "look": "ivory"},
  "back plates": {"plate": [[-0.1, -0.04], [0.1, -0.04], [0.05, 0.1], [-0.07, 0.22]], "view": "side", "deep": 0.03, "smooth": true, "along": {"path": [[0, 2.44, 1.25], [0, 2.18, 0.98], [0, 1.72, 0.72], [0, 1.57, 0.4], [0, 1.52, 0], [0, 1.36, -0.6], [0, 1.03, -1.2], [0.15, 0.55, -1.9], [0.25, 0.26, -2.6]], "n": 24, "grow": [0.6, 1, 1.3, 1, 0.5]}, "look": "plate"},
  "tail blade": {"plate": [[0, 0.1], [0.16, -0.12], [0, -0.42], [-0.16, -0.12]], "view": "top", "deep": 0.03, "at": [0, 0.22, -3.1], "look": "plate"},
  "claw": {"tube": [[0, 0.06, 0, 0.035], [0, 0.07, 0.09, 0.026], [0, 0.005, 0.17, 0.002]], "at": [0.4, 0, 0.8], "copies": [3, 0.045, 0, 0], "mirror": true, "look": "plate"},
  "back claw": {"tube": [[0, 0.06, 0, 0.038], [0, 0.07, 0.1, 0.028], [0, 0.005, 0.19, 0.002]], "at": [0.42, 0, -0.25], "copies": [3, 0.05, 0, 0], "mirror": true, "look": "plate"},
  "wing": {"use": "bat wing", "span": 2.9, "at": [0.26, 1.42, 0.3], "turn": [0, 12, 22], "mirror": true, "moves": true}
}}
```

## Building

A lighthouse, 12 m high. Round things are lathes; for a house take boxes with cuts for its windows, a "gable roof", and doors and windows from the library laid `on` the walls.

```json
{"op": "model", "name": "lighthouse", "position": [0, 0, -14], "looks": {"white": "white plaster", "red": "red paint", "iron": "black iron"}, "parts": {
  "rocks": {"use": "rock", "r": 1.7, "scale": [1, 0.42, 1], "scatter": [9, 2.7, 0, 2.7, 0.5, 4]},
  "base": {"lathe": [[0, 0], [2.3, 0], [2.3, 0.5], [2.1, 0.6], [2.1, 0.9], [0, 0.9]], "round": 0.05, "look": "stone blocks"},
  "tower": {"lathe": [[1.62, 0.9], [1.35, 3], [1.15, 5.5], [1.05, 7.4]], "smooth": true, "look": "white", "cut": [{"from": "front", "box": [0, 1.95, 1, 2.1, 0.48], "deep": 0.14, "look": "white", "trim": [0.07, "stone"]}]},
  "band": {"lathe": [[1.47, 2.2], [1.335, 3.3]], "thick": 0.02, "look": "red"},
  "band 2": {"lathe": [[1.237, 4.5], [1.152, 5.6]], "thick": 0.02, "look": "red"},
  "band 3": {"lathe": [[1.1, 6.6], [1.066, 7.3]], "thick": 0.02, "look": "red"},
  "door": {"use": "door", "w": 0.72, "h": 1.75, "look": "navy planks", "frame": "white paint", "at": [0, 0.93, 1.42], "moves": true},
  "step": {"box": [1.4, 0.2, 0.36], "at": [0, 0.8, 2.1], "copies": [4, 0, -0.2, 0.3], "look": "stone"},
  "tower window": {"on": "tower", "from": "front", "at": [0, 4.05], "use": "window", "w": 0.5, "h": 0.8, "cols": 2, "rows": 2, "around": 2},
  "high window": {"on": "tower", "from": "right", "at": [0, 5.95], "use": "window", "w": 0.42, "h": 0.66, "cols": 2, "rows": 2, "around": 2},
  "cornice": {"lathe": [[1.05, 7.3], [1.12, 7.42], [1.3, 7.55], [1.72, 7.75], [1.72, 7.9], [0, 7.9]], "round": 0.03, "look": "white"},
  "bracket": {"plate": [[1, 0], [1.6, 0.42], [1.6, 0.52], [1, 0.52]], "deep": 0.07, "at": [0, 7.24, 0], "around": 16, "look": "white"},
  "rail post": {"rod": [0.02, 0.95], "at": [1.62, 8.37, 0], "around": 24, "look": "iron"},
  "rail knob": {"ball": 0.075, "at": [1.62, 8.87, 0], "around": 24, "look": "iron"},
  "rail": {"ring": [1.62, 0.018], "at": [0, 8.2, 0], "copies": [3, 0, 0.3, 0], "look": "iron"},
  "lamp room": {"lathe": [[0.98, 7.9], [0.98, 8.5], [1.05, 8.55], [1.05, 8.62], [0, 8.62]], "round": 0.015, "look": "red"},
  "glass": {"rod": [0.92, 1.3], "at": [0, 9.25, 0], "look": "clear glass"},
  "bars": {"tube": [[0.94, 8.6, 0, 0.022], [0.94, 9.92, 0]], "around": 10, "look": "iron"},
  "slant": {"tube": [[0.94, 8.62, 0, 0.012], [0.76, 9.25, 0.55], [0.29, 9.9, 0.89]], "around": 10, "mirror": true, "look": "iron"},
  "lens": {"parts": {"glass": {"lathe": [[0.16, -0.45], [0.36, -0.3], [0.33, -0.27], [0.42, -0.12], [0.4, -0.1], [0.44, 0], [0.4, 0.1], [0.42, 0.12], [0.33, 0.27], [0.36, 0.3], [0.16, 0.45]], "look": "clear glass"}, "bulb": {"ball": [0.24, 0.5, 0.24], "look": "lamp"}, "foot": {"rod": [0.2, 0.1, 0.25], "at": [0, -0.52, 0], "look": "brass"}}, "at": [0, 9.25, 0], "moves": "spin"},
  "roof": {"lathe": [[1.2, 9.86], [1.2, 9.96], [0.95, 10.15], [0.5, 10.6], [0.16, 10.95], [0.16, 11.1], [0, 11.1]], "round": 0.02, "look": "red"},
  "roof rib": {"tube": [[1.17, 9.98, 0, 0.022], [0.95, 10.16, 0], [0.5, 10.61, 0], [0.16, 10.96, 0]], "around": 10, "look": "red"},
  "ball": {"ball": 0.3, "at": [0, 11.2, 0], "look": "copper"},
  "rod": {"rod": [0.016, 0.9], "at": [0, 11.7, 0], "look": "iron"},
  "vane": {"plate": [[-0.35, 0], [0.18, 0.02], [0.18, 0.09], [0.36, 0], [0.18, -0.09], [0.18, -0.02], [-0.22, -0.02], [-0.36, -0.12], [-0.36, 0.12]], "deep": 0.02, "at": [0, 11.9, 0], "look": "copper", "moves": true}
}}
```

## Furniture

A grandfather clock. Its case is boxes with recesses, and the mouldings between them are what make it look made by hand.

```json
{"op": "model", "name": "grandfather clock", "position": [0, 0, -2.6], "looks": {"wood": "mahogany", "gilt": "gold"}, "parts": {
  "plinth": {"box": [0.6, 0.12, 0.36], "round": 0.01, "at": [0, 0.09, 0], "look": "wood"},
  "foot": {"ball": [0.09, 0.07, 0.09], "at": [0.24, 0.035, 0.13], "around": 2, "mirror": true, "look": "gilt"},
  "base": {"box": [0.54, 0.42, 0.31], "round": 0.006, "at": [0, 0.35, 0], "look": "wood", "cut": {"from": "front", "box": [0, 0.35, 0.4, 0.28, 0.01], "deep": 0.012, "look": "walnut", "trim": [0.008, "wood"]}},
  "moulding": {"box": [0.57, 0.03, 0.34], "round": 0.013, "at": [0, 0.565, 0], "look": "wood"},
  "moulding 2": {"box": [0.5, 0.03, 0.31], "round": 0.013, "at": [0, 0.592, 0], "look": "wood"},
  "case": {"box": [0.42, 0.88, 0.26], "round": 0.004, "at": [0, 1.04, 0], "look": "wood", "cut": {"from": "front", "box": [0, 1.04, 0.27, 0.72, 0.03], "deep": 0.19, "look": "black velvet", "trim": [0.009, "gilt"]}},
  "glass": {"box": [0.27, 0.72, 0.004], "at": [0, 1.04, 0.125], "round": 0, "look": "clear glass"},
  "pendulum": {"parts": {"stick": {"rod": [0.005, 0.56], "at": [0, -0.28, 0], "look": "brass"}, "bob": {"lathe": [[0, -0.012], [0.05, -0.009], [0.068, 0], [0.05, 0.009], [0, 0.014]], "round": 0.003, "axis": "z", "at": [0, -0.56, 0], "look": "gilt"}, "nut": {"rod": [0.008, 0.03], "at": [0, -0.645, 0], "look": "brass"}}, "at": [0, 1.4, 0.05], "moves": true},
  "weight": {"lathe": [[0, 0.17], [0.006, 0.17], [0.006, 0.13], [0.026, 0.12], [0.026, -0.06], [0.01, -0.08], [0, -0.085]], "round": 0.004, "at": [-0.085, 1.12, 0], "copies": [3, 0.085, -0.07, 0], "look": "brass"},
  "chain": {"rod": [0.002, 0.5], "at": [-0.085, 1.42, 0], "copies": [3, 0.085, 0, 0], "look": "brass"},
  "waist column": {"lathe": [[0.024, 0], [0.024, 0.03], [0.016, 0.045], [0.018, 0.4], [0.015, 0.8], [0.024, 0.815], [0.024, 0.845]], "round": 0.003, "at": [0.205, 0.615, 0.125], "mirror": true, "look": "wood"},
  "column ring": {"ring": [0.019, 0.005], "at": [0.205, 0.665, 0.125], "copies": [2, 0, 0.75, 0], "mirror": true, "look": "gilt"},
  "hood floor": {"box": [0.57, 0.04, 0.34], "round": 0.016, "at": [0, 1.49, 0.005], "look": "wood"},
  "hood": {"box": [0.48, 0.5, 0.29], "round": 0.004, "at": [0, 1.76, 0], "look": "wood", "cut": {"from": "front", "box": [0, 1.75, 0.38, 0.38, 0.02], "deep": 0.03, "look": "gilt", "trim": [0.007, "wood"]}},
  "dial": {"use": "clock face", "r": 0.165, "rim": "gilt", "hour": 10, "minute": 9, "at": [0, 1.75, 0.122]},
  "corners": {"at": [0, 1.75, 0.121], "parts": {"scroll": {"tube": [[0.115, 0.165, 0, 0.007], [0.15, 0.15, 0.004, 0.012], [0.165, 0.11, 0, 0.005]], "around": [4, "z"], "look": "gilt"}}},
  "hood column": {"lathe": [[0.022, 0], [0.022, 0.03], [0.014, 0.045], [0.016, 0.22], [0.013, 0.41], [0.022, 0.43], [0.022, 0.46]], "round": 0.003, "at": [0.24, 1.51, 0.145], "mirror": true, "look": "wood"},
  "cornice": {"box": [0.6, 0.035, 0.37], "round": 0.015, "at": [0, 2.0, 0.01], "look": "wood"},
  "cornice 2": {"box": [0.55, 0.03, 0.33], "round": 0.013, "at": [0, 1.975, 0.005], "look": "wood"},
  "pediment": {"plate": [[0.29, 0], [0.29, 0.03], [0.22, 0.06], [0.14, 0.14], [0.08, 0.2], [0.035, 0.19], [0.03, 0.14], [0.06, 0.1], [0.05, 0.05], [0, 0.04], [0, 0]], "deep": 0.05, "bevel": 0.008, "at": [0, 2.015, 0.14], "mirror": true, "look": "wood"},
  "rosette": {"ball": [0.05, 0.05, 0.025], "at": [0.06, 2.185, 0.17], "mirror": true, "look": "gilt"},
  "finial": {"lathe": [[0.03, 0], [0.03, 0.02], [0.012, 0.035], [0.034, 0.075], [0.026, 0.11], [0.008, 0.135], [0, 0.18]], "smooth": true, "at": [0, 2.05, 0.14], "look": "gilt"},
  "side finial": {"lathe": [[0.022, 0], [0.022, 0.015], [0.009, 0.025], [0.024, 0.055], [0.006, 0.09], [0, 0.12]], "smooth": true, "at": [0.265, 2.017, 0.14], "mirror": true, "look": "gilt"}
}}
```
