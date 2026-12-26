# What games share

`engine/play` (`bxr.play`) is what most games need and used to write for themselves: time that slows, a pause that counts back in, a hit that is felt in the hand and the ear and the light, sparks and splinters, and menus with several screens. Take what you need; none of it needs the rest. Numbers that leap out of a hit are `bxr.ui.Pops`.

```blood
Dep { name: "bxr.play", source: .Path { path: "../../engine/play" } }
```

## A hit

One `Impact` for the game, a `Hit` for each thing that happens, and one `step` a frame. It gives back how much game time goes by, which is what everything in the game moves by.

```blood
struct Game { hits: bxr.play.Impact, pause: bxr.play.Pause, pops: bxr.ui.Pops, sparks: bxr.play.Sparks, .. }

// setup
hits: bxr.play.Impact.new(), pause: bxr.play.Pause.new()
pops: bxr.ui.Pops.new(mut w, kit.words(), 6), sparks: bxr.play.Sparks.new(mut w, 48)

// somebody hits a gong
g.hits.hit(mut w, bxr.play.Hit { at, hard: 0.8, hand: 1, sound: g.gong, light: v3(9.0, 6.0, 2.0) })
g.sparks.burst(at, away, 12, 4.0, v3(9.0, 5.0, 1.0))
g.pops.count(mut w, at, "+", points, bxr.ui.Pop {})

// every frame
let now = g.hits.step(mut w, f.dt, 1.0, g.pause.still())
g.sparks.step(mut w, now)
g.pops.step(mut w, f.head.pos, f.dt)
```

- `hard` goes from 0 to 1, and the buzz, the sound and how long time stands still follow from it. `heavy` makes the buzz longer and the sound lower.
- `hold: 0.0` is a hit that doesn't stop time. `wait` and `times` make a buzz that comes later, or several.
- `light` borrows the one lamp a world has. The brightest wins, and it fades back to `flash.rest`, which may be a lantern. Set `flash.calm` for people who don't want flashes.
- `hits.pace.slow(0.2, 1.5)` is slow motion.

## A pause

`Pause.asked` knows B and X, the left palm turned to the face, Esc, and the headset's own menu. `go` counts 3, 2, 1 before anything moves again, so that nobody comes back to a blow in the face.

```blood
if g.pause.asked(g.tracker, f) is .Some(on) { if on { g.pause.stop() } else { g.pause.go() } }
if g.pause.step(f.dt) is .Some(n) { /* 3, 2, 1, and 0 when it goes on */ }
```

Use `w.stop_sound(id)` to fade a line when someone switches voices off or a new speaker interrupts.
Use `w.stop_sounds()` once when entering a pause or restarting to clear short sounds. Send any intended
menu click afterwards. Music has its own playback controls, so pause it separately to hold the beat.

## Sparks, glows and chips

Pools with a size you choose, one draw call each. A pool that is full takes back its oldest.

| | For | Costs |
|---|---|---|
| `Sparks` | Bright lines that fall: metal, embers, tracers. Set `wide` for those that fly some metres away | Almost nothing, they are thin |
| `Chips` | Solid bits that bounce and lie: stone, wood, brass, or a mesh of your own with `Chips.of` | Their triangles |
| `Glows` | Soft light and smoke that turn to the eye | Whatever they cover, for both eyes. Keep them few and small near the face |

For anything else of which there are many, such as drops, marks and arrows, `Pool` is the drawing half: keep your own list, `put` a `Stamp` for each one that is alive, and `draw`. That is one draw call however many there are.

Nothing has to be shown in advance: the first thing that flies costs no more than the next.

## Menus

`Screens` keeps the panels of a game, of which one is up. You make the panels and say what each button asks for; it points, presses, draws the lines from the hands and says what was asked. A trigger that was down when the screen came presses nothing, and neither does a hand that swings, if you give it `speed`.

```blood
let s = bxr.play.Screens.new<Screen, Act>(mut w, .None)
s.wire(.Main, p.primary("Play"), .Play)
s.add(mut w, .Main, move p)

if g.screens.step(mut w, rays, f.head.pos, f.blend, !flat, f.dt) is .Some(act) { obey(mut g, mut w, act) }
```

`demos/red-line/menu.blood` is a short one, and `demos/viscera/menu.blood` has settings, results and a button in the corner of a page.
