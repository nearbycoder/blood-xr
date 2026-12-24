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

Signs, so that both sides mean the same: a slide, bolt, charging handle or pump goes backwards by a
positive number. A trigger's number grows as it is pulled, a hammer's as it is cocked, a cover's, gate's,
crane's, lever's or barrel's as it opens. Choose `axis` to make it so.

| Gun | Parts, besides `frame` |
|---|---|
| `pistol` | `slide`, `barrel`, `trigger`, `slide_stop`, `mag_release`, `magazine` |
| `classic` | the same, `hammer`, `safety` |
| `revolver` | `crane`, `cylinder` (on `crane`), `ejector` (on `crane`), `hammer`, `trigger`, `latch` |
| `frontier` | `cylinder`, `gate`, `ejector`, `hammer`, `trigger` |
| `pump` | `pump`, `bolt`, `lifter`, `trigger`, `safety`, `slide_stop` (the button that frees the pump) |
| `double` | `barrels`, `latch` (the top lever), `extractor` (on `barrels`), `trigger`, `trigger_2`, `safety` |
| `lever` | `lever`, `bolt`, `hammer`, `trigger`, `gate` (in the side, where rounds go in) |
| `bolt` | `bolt` (slides), `handle` (on `bolt`, turns), `trigger`, `safety` |
| `carbine` | `bolt`, `charging`, `trigger`, `safety`, `mag_release`, `slide_stop` (the bolt catch), `cover`, `stock` (slides), `magazine` |
| `battle` | `bolt`, `charging` (its handle, which goes with the bolt), `trigger`, `safety`, `clip` |
| `smg` | `bolt`, `charging` (goes with the bolt), `trigger`, `safety`, `mag_release`, `stock` (folds), `magazine` |
| `flintlock` | `hammer` (the cock, with its flint), `frizzen`, `trigger`, `ramrod` |

`battle` is loaded from above with a clip of eight that goes in whole and jumps out after the last shot. That
is a way of loading nothing else here has. `smg` fires from an open bolt for the same reason.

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
towards -Z. Names: `9mm`, `45`, `38`, `45-long`, `12-gauge`, `30-lever`, `30-rifle`, `22-rifle`, `ball`.
`loader/` is a speed loader for six and `clip/` a stripper clip for five, both empty, base at the origin.

## Handling

The rest of `gun.json` is about how it handles. `action` is one of `slide`, `revolver`, `pump`, `break`,
`lever`, `bolt`, `flint`, and the other keys are named and explained in `demos/dry-fire/arm.blood`.
