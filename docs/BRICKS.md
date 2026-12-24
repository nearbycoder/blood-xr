# Bricks that snap together

`bxr.bricks` is a table to build on, with trays of bricks that never run out. People pick them up with controllers, bare hands, a mouse or a finger, see a ghost where a brick will snap, and pull bricks off again. What isn't held by a stud falls. `demos/brickyard` is a whole world around it.

Add it to the `deps` in `package.blood`:

```blood
Dep { name: "bxr.bricks", source: .Path { path: "../../engine/bricks" } }
```

Then this is all of it:

```blood
pub struct Game { tracker: bxr.input.Tracker, table: bxr.bricks.Table, begun: bool = false }

pub fn setup(mut w: bxr.World) -> Game {
    let table = bxr.bricks.Table.new(mut w, bxr.bricks.Style {})
    // The middle of the board, 90 cm up and an arm's length ahead. +z of the pose is where the builder stands.
    table.place(mut w, bxr.input.Pose { pos: math.Vec3.new(0.0, 0.9, -0.65), rot: math.Quat.IDENTITY })
    Game { tracker: bxr.input.Tracker.new(), table }
}

pub fn update(mut g: Game, mut w: bxr.World, f: bxr.input.Frame) {
    // What an earlier visit saved arrives after `setup`, so ask for it in the first frame.
    if !g.begun {
        g.begun = true
        if w.saved("bricks") is .Some(was) { let _ = g.table.load(was, 0.0, 0.0) }
    }
    g.tracker.update(f)
    let news = g.table.step(mut w, g.tracker, f)
    if news.changed { w.save("bricks", g.table.text()) }
}
```

It draws the board, the trays, the colours, the shadows on the board and the ghosts. It doesn't draw a table to stand on, so put something under it, with its top at the height of the pose: 92 cm wide, and from 33 cm behind the pose to 51 cm in front of it. `Style.top` and `top_z` say otherwise. The bricks and the board have their own physics, `table.p`, in the table's space.

## What people do

| | One brick | All that holds together | Turn it |
| --- | --- | --- | --- |
| Controller | trigger | squeeze | the stick sideways, A or X, or the wrist |
| Bare hand | pinch | fist | the wrist |
| Mouse or touch | drag, or click twice | right click, or Shift | wheel, R or E |

A hand takes what it touches, or else what it points at. The edge of that brick is drawn around it, dark on a light brick and light on a dark one; `Style.rim` is the dark. What was pointed at then rides along the ray, so a table can be built on from a chair, without reaching over it. Pointing at the bare board shows one more of the kind that was last taken, and a press takes it. While a controller holds something with one button, a tap on the other leaves a copy where it glows; on a page that is the space bar.

Letting go over a tray, or dropping something on the floor, puts it back. Two hands can hold two halves of something and snap them together in the air.

## What else it can do

- **`news.busy[i]`** says that a hand has something to do here. Don't let it walk or press buttons too. `table.mute[i] = true` is the other way round: this hand is busy elsewhere.
- **`undo()`, `redo()`, `clear()`, `sweep()`, `mirror`, `whole`, `colour`** are what a panel would offer. `sweep` takes away what lies about loose.
- **`load(text)`** builds from text, and bricks fly to their places. **`put(brick)`** adds one. The text is `board kind,colour,turn,x,y,z …`, with x and z in studs from the back left corner, and y in plates. The kinds and colours are in [kinds.blood](../engine/bricks/kinds.blood) and [mesh.blood](../engine/bricks/mesh.blood).
- **`wanted`** is a list of bricks to put on next. They glow, and draw the right brick to them, also when it is only pointed near them. The trays raise their kinds. With `fussy` only those are in the trays. With `calm` nothing falls meanwhile. That is all a plan with steps needs.
- **`shoot(w, from, way)` and `blast(w, at, radius)`** break what they hit, in the world's own space, so any gun works on bricks:

  ```blood
  if h.select.down { let _ = g.table.shoot(mut w, h.aim.pos, h.aim.forward()) }
  ```

  What they do can be undone.
- **`break_up()`** starts a demolition that is remembered. `knock`, `plough` (something heavy on its way through), `shoot` and `blast` do the breaking, pieces that land hard break again, `fallen()` is how much is down, and **`rewind()`** flies every brick back the way it came.
- **`pace`** is how fast time goes for what falls. 0.25 is slow motion.
- **`place(w, pose, zoom)`** makes it any size. At 16 a brick is as high as somebody's knee, and one can walk into what one built.

## What it costs

Every kind of brick is one mesh with one material, so the draws are about as many as the kinds and don't grow with the bricks. There is room for 480 bricks. Those that lie still take no physics to speak of, and a frame with nothing new allocates nothing. The studs and shapes are Blood XR's own.
