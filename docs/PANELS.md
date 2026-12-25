# Panels people can move

A panel that floats in front of someone is in the way sooner or later. Put it on a `bxr.ui.Holder`, and they can take it by a bar, leave it anywhere in the world, make it larger, or have it follow them again.

```blood
struct Game {
    kit: bxr.ui.Kit
    tracker: bxr.input.Tracker
    panel: bxr.ui.Panel
    holder: bxr.ui.Holder
    plant: bxr.ui.Id
    placed: bool
}

pub fn setup(mut w: bxr.World) -> Game {
    let kit = bxr.ui.Kit.new(mut w, bxr.ui.Theme.blood())
    let panel = bxr.ui.Panel.new(kit, bxr.ui.PanelStyle { width: 0.32 })
    let _ = panel.title("Garden")
    let plant = panel.primary("Plant a tree")
    panel.build(mut w, bxr.input.Pose.IDENTITY)
    let holder = bxr.ui.Holder.new(mut w, kit, bxr.ui.HolderStyle { width: 0.32, rise: panel.extent().y * 0.5 })
    holder.show(mut w, true)
    Game { kit, tracker: bxr.input.Tracker.new(), panel, holder, plant, placed: false }
}

pub fn update(mut g: Game, mut w: bxr.World, f: bxr.input.Frame) {
    g.tracker.update(f)
    if !g.placed { g.placed = true; g.holder.bring(f.head) }
    let _ = g.holder.step(mut w, f, g.tracker, [true; 2])
    g.holder.stand(mut g.panel)
    for i in 0..2u64 {
        // A hand on the bar is the bar's alone.
        if g.holder.caught(i) { continue }
        let h = g.tracker.hands[i]
        if g.panel.pointer_from(i, h.aim.pos, h.aim.forward(), h.select.held) is .Some(e) {
            g.panel.feedback(mut w, e, i.to_u32())
            if e == bxr.ui.Event.Click(g.plant) { dbg("a tree") }
        }
    }
    g.panel.update(mut w, f.dt, f.blend)
}
```

## What people do

| To | With a controller | With a hand |
| --- | --- | --- |
| Move it | Point at the bar and hold the trigger. Or squeeze near the panel, or while pointing anywhere on it | Pinch the bar, near or along the ray |
| Bring it nearer, or send it away | Pull or push, or the stick forward and back | Pull or push |
| Turn it away from you | The stick sideways, or turn a wrist that squeezes it | Turn a wrist that pinches it |
| Change its size, from 0.6 to 2 times | Both hands apart or together, or drag the corner at the lower right | The same |
| Leave it there | Let go | Let go |
| Have it follow, or keep it where it is | **Unpin** and **Pin** on the bar | The same |

It faces them while they move it, until they turn it on purpose. It never goes behind them, nearer to the eyes than 35 cm, or under the floor. What a hand holds stays still while the fingers open.

## What it leaves to you

- **`free`**, the array given to `step`, says which hands aren't busy with something else. One that is false can't take the bar on its way past.
- **Walking with `bxr.interact.Locomotion`.** The stick that sends a panel away would walk the player too. Step the holder first, then quiet the hands it has:

  ```blood
  for i in 0..2u64 {
      g.loco.mute[i] = g.holder.caught(i)
      if g.holder.caught(i) { g.tracker.hands[i].stick = math.Vec2.ZERO }
  }
  let moved = g.loco.step(mut w, g.tracker, f)
  ```
- **`step` returns news:** `.Taken`, `.Pinned`, `.Loosed`, and `.Fold` or `.Close` when `HolderStyle` asks for those buttons. It never hides the panel itself.
- **Something that isn't a `Panel`** can stand on a holder too. Tell it the size with `holder.carry(wide, tall)`, and place the thing yourself from `holder.pose()` and `holder.size()`. For one that stands further away than an arm's length, a larger `control` in the style makes the bar and the corner larger. The browser in `engine/browse` does both.
- **Several panels can share a holder.** They stand on the bar, so changing from a low one to a tall one doesn't move the bar. Give `stand` the one that is shown.
- **In a car or a plane** set `holder.aboard = true`. A pinned one then keeps its place in there, where the world would leave it behind.
- **`place()` and `restore()`** keep where it is for another visit.
- **`follow`** is how it behaves until it is pinned. It waits until they have turned or walked away from it, and then comes along gently.
- A panel outside the world, which knows the room but not the player's place in it, uses `space: .Room` and `ride(rig)`. The agent's panel does.

## Something long to scroll

`bxr.ui.Scroller` turns what hands do into how far down the view is. It draws nothing, and knows nothing of what scrolls. Give it the height of the view and of its bar, and set `all` to the height of the whole:

```blood
let down = if touching { s.finger(i, tip.z) } else { h.select.held }
if s.hand(i, at, .Content, down, f.dt) is .Some(tap) { open_what_is_at(tap) }
s.stick(h.stick.y, f.dt)
s.step(f.dt)
```

- **`at`** is where the hand is, in metres across and down from the top left of the view. `.Content`, `.Bar` or `.Outside` says what it is on.
- **A press that moves less than 14 mm is a tap,** and `hand` returns where it was. Anything longer pulls the content along, and letting go in motion throws it.
- **`thumb(long)`** is where to draw the thumb of a bar. `bxr.ui.Plate` draws one, and cards too. `bxr.ui.break_line` cuts a text into rows, so that only those in view need a `Text`.
- **`shift`** keeps the view on the same thing when something is put in above it.

The agent's panel, in `engine/live/panel_feed.blood`, is a whole example.

## What it costs

A holder that stands still costs a few comparisons a frame, and nothing on it allocates after the first frames. Hidden, it does nothing.
