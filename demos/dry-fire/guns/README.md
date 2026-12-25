# The guns, as data

One folder for each gun, and `gun.json` in it says everything about that gun. The code in `demos/dry-fire`
knows seven kinds of action and no gun. A new gun of one of those kinds is a new folder.

Ids: `pistol`, `classic`, `revolver`, `frontier`, `pump`, `double`, `lever`, `bolt`, `carbine`, `battle`,
`smg`, `flintlock`. Names, marks and words are generic, never a maker's.

## Space

Metres. -Z to the muzzle, +Y up, +X to the shooter's right, right-handed. The origin is on the axis of the
bore, straight above the middle of the handle, so the bore of every gun is the Z axis.

**Every part is modelled where it sits when the gun is closed and at rest**: uncocked, magazine in, cylinder
in. Its vertices are in the gun's space, not in one of its own, so an assembled gun is all of its meshes at
the same place. `pivot` and `axis` are in that space too, whatever the parent is.

## Parts

`parts: { name: { parent, pivot, axis, kind, from, to, mesh } }`

- `kind`: `slide` moves along `axis`, in metres. `turn` turns about `axis` through `pivot`, in degrees, by
  the right-hand rule. `free` comes off and has a life of its own (magazine, ramrod). `fixed` goes nowhere.
- `from` and `to`: the ends of its travel. 0 is where it was modelled.
- `parent`: what it rides on. Left out, that is the gun itself.
- `mesh`: a file in the folder. Left out, `shapes` is drawn, which are stand-ins of boxes and rods.
- `hold` and `reach`: where a hand takes it, and how far from there it still does.

Signs, so that both sides mean the same: a slide, bolt, charging handle or pump goes backwards by a
positive number. A trigger's number grows as it is pulled, a hammer's as it is cocked, a cover's, gate's,
crane's, lever's or barrel's as it opens. Choose `axis` to make it so.

| Gun | Parts, besides `frame` |
|---|---|
| `pistol` | `slide`, `safety` (on `slide`), `hammer`, `trigger`, `slide_stop`, `mag_release`, `magazine`. Its barrel stands still |
| `classic` | `slide`, `barrel` (tips by 2 degrees), `hammer`, `safety`, `trigger` (slides), `slide_stop`, `mag_release`, `magazine` |
| `revolver` | `crane`, `cylinder` (on `crane`), `ejector` (on `crane`), `hammer`, `trigger`, `latch` |
| `frontier` | `cylinder`, `gate`, `ejector`, `hammer`, `trigger` |
| `pump` | `pump`, `bolt`, `lifter`, `trigger`, `safety`, `slide_stop` (the button that frees the pump) |
| `double` | `barrels`, `latch` (the top lever), `extractor` (on `barrels`), `trigger`, `trigger_2`, `safety` |
| `lever` | `lever`, `bolt`, `hammer`, `trigger`, `gate` (in the side, where rounds go in) |
| `bolt` | `bolt` (slides), `handle` (on `bolt`, turns), `trigger`, `safety` (the knob behind, on `bolt`) |
| `carbine` | `bolt`, `charging`, `trigger`, `safety`, `mag_release`, `slide_stop` (the bolt catch), `cover`, `stock` (slides), `magazine` |
| `battle` | `bolt`, `charging` (its handle, which goes with the bolt), `trigger`, `safety`, `clip` |
| `smg` | `bolt`, `charging` (goes with the bolt), `trigger`, `mag_release`, `stock` (folds), `butt` (its end, on `stock`), `magazine`. It has no safety |
| `flintlock` | `hammer` (the cock, with its flint), `frizzen`, `trigger`, `ramrod` |

`battle` is loaded from above with a clip of eight that goes in whole and jumps out after the last shot. That
is a way of loading nothing else here has. `smg` fires from an open bolt for the same reason.

The flintlock is modelled uncocked with its pan shut, and there the cock and the frizzen overlap: a real one
can't be like that. Cock it before showing it, or open the frizzen. A lever, a bolt and a magazine leave no
hole behind: the wells, chambers and bores behind them are modelled.

What a gun hasn't got is left out. What it has and nothing here names is part of `frame`.

## Sockets

Each is `[x, y, z]`, or `{ at: [x, y, z], turn: [x, y, z] }` with degrees about each axis in the order Y, X, Z.

| | |
|---|---|
| `grip` | the middle of the palm of the hand that shoots |
| `support` | the middle of the other hand's palm |
| `muzzle` | the middle of the bore's front end. `muzzle_2` for a second barrel |
| `chamber` | the base of a round that is chambered. `chamber_2` |
| `eject` | where a case leaves, with -Z along its flight |
| `magwell` | the origin of a seated magazine, with -Y along the way in |
| `sight_front`, `sight_rear` | the top middle of the blade, and the middle of the notch or ring at the height of the blade's top. The line between them is what one aims along |
| `gate` | where a loose round is pushed in, with -Z along the way in |

## What goes in them

`rounds/<name>/` holds `round`, `case` and `bullet` as meshes with the base at the origin and the bullet
towards -Z. Names: `9mm`, `45`, `38`, `45-long`, `12-gauge`, `30-lever`, `30-rifle`, `22-rifle`, `ball`,
`30-rimmed`. `loader.glb` is a speed loader for six and `clip.glb` a stripper clip for five, both empty, base at
the origin. `rounds.json` has a line for each, and its order is their number.

`stack` in a gun.json says where the rounds in its magazine or clip lie, in the gun's space: the top one's base is
`at`, turned by `turn` degrees, each further one is `step` on, they stand `zig` to the right and left by turns, and
`count` are there when it is full. Magazines are modelled empty.

## What they look like

All parts of a gun share one material, `SHADE_FINE`, and three pictures: `colour.avif`, `shape.avif` (which way the
surface leans, x and y in red and green) and `finish.avif` (how much light reaches a place, how rough it is and
whether it is metal). Colour is in the pictures only, so tint nothing. `whole.glb` is the assembled gun in about
4,500 triangles with the same pictures, for one that lies shut further than half a metre from the eyes, and `far.glb`
the same in 1,500, from two metres on. A magazine, a round, a case and the loader have a `-light.glb` each. `solid` is five boxes round it for
physics, and `center` is where it balances. `Skin` and `Ammo` in `skin.blood` load all this.

`look.html` shows them by themselves, in either renderer, with a slider for each part; `node
demos/dry-fire/guns/look.mjs <folder> '[{"name":"a","gun":"pistol","pose":{"slide":1}}]'` takes pictures of that.

## Making one

The meshes and pictures are made by the scripts in `../bake`, from models that aren't in the repository;
`../CREDITS.md` says where they are. Python 3 with numpy and Pillow, and Blender 5:

1. `blender -b --factory-startup --python bake/take.py -- <sources> model.gltf` turns a model into plain arrays, and
   numbers its loose pieces. Its pictures go into `<sources>/<name>/`.
2. Write a recipe in `bake/guns.py`: which pieces are which part, how each moves, what is missing inside, and which
   marks come off. Then `python3 bake/guns.py <sources> guns <id>`. It keeps the keys of gun.json that it doesn't set.
3. `blender -b --factory-startup --python bake/thin.py -- <sources> 4500 whole <id>` and `python3 bake/guns.py --thin
   whole <sources> guns <id>` make the light one, `1500 far <id>` the lightest, and `520 light <id>/magazine` a light
   magazine.
4. `python3 bake/slim.py` makes a part lighter that has more triangles than anybody sees; the head of the file says how.
5. `python3 bake/shade.py guns <id>` cuts the gun into the slices that throw its shadow on the bench.
6. `node guns.mjs` packs every gun.json into `guns.blood`.

`bake/peek.py` takes pictures with Blender, and with `"back": 1` it paints pink what a headset would show as a hole.

## Handling

The rest of `gun.json` is about how it handles. `action` is one of `slide`, `revolver`, `pump`, `break`,
`lever`, `bolt`, `flint`, and the other keys are named and explained in `demos/dry-fire/arm.blood`.
