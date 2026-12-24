# Guns, and the dead who come for you

`engine/arms` (`bxr.arms`) puts a gun in each hand and does everything a shot does: aim that forgives, recoil, a flash that lights what is near, brass that bounces and lies, holes and chips in what was hit, blood that sticks, limbs that come off, bodies that fall, points that leap out. `Horde` brings zombies that climb out of the ground, walk, limp, crawl and run. `demos/graveshift` is a whole game made with it.

It works with controllers, bare hands (point and pinch, or a finger gun and the thumb), and mouse or touch on a page.

## An Uzi in each hand, and zombies

In `package.blood`, add to `deps` what isn't there yet:

```blood
Dep { name: "bxr.arms", source: .Path { path: "../../engine/arms" } }
Dep { name: "bxr.input", source: .Path { path: "../../engine/input" } }
Dep { name: "bxr.live", source: .Path { path: "../../engine/live" } }
```

`game.blood`, complete. In a world that has a game already, take the lines with `arms`, `horde` and `tracker` into it.

```blood
namespace uzis

pub const WANTS: u32 = 7
pub const TOOLS: str = "[]"

pub struct Game {
    tracker: bxr.input.Tracker
    arms: bxr.arms.Arms
    horde: bxr.arms.Horde
    wave: u32
}

pub fn setup(mut w: bxr.World) -> Game {
    let ground = w.mesh(bxr.geo.cuboid(math.Vec3.new(40.0, 0.1, 40.0)))
    let grass = w.material(bxr.Material { color: math.Vec3.new(0.05, 0.09, 0.03) })
    let _ = w.spawn(ground, grass, math.Vec3.new(0.0, -0.05, 0.0))
    let arms = bxr.arms.Arms.new(mut w)
    arms.give(0, .Machine)
    arms.give(1, .Machine)
    let horde = bxr.arms.Horde.new(mut w, 24)
    horde.wave(10)
    Game { tracker: bxr.input.Tracker.new(), arms, horde, wave: 1 }
}

pub fn update(mut g: Game, mut w: bxr.World, f: bxr.input.Frame) {
    // The headset's menu is open: everything waits.
    if f.dt <= 0.0 { return }
    g.tracker.update(f)
    g.arms.step(mut w, g.tracker, f)
    g.horde.step(mut w, mut g.arms, f.head.pos, f.dt)
    g.arms.draw(mut w, f)
    for n in g.horde.news {
        // One of them reached you.
        if n.what == .Struck { g.arms.points.leap(mut w, n.at, "OUCH", 1.0, 0xff3020) }
    }
    if g.horde.waved() {
        g.wave += 1
        g.horde.wave(8 + g.wave * 4)
    }
}

pub fn keep(g: Game) -> str { "{\"wave\":${g.wave}}" }

pub fn tool(mut g: Game, mut w: bxr.World, name: str, args: str) -> str {
    if name == "@load" { g.wave = (bxr.live.number_arg(args, "wave") ?? 1.0).to_u32(); return "loaded" }
    ""
}
```

The order in `update` matters: tracker, `arms.step`, `horde.step`, `arms.draw`.

## Guns

| | Rounds | |
|---|---|---|
| `.Revolver` | 6 | One shot for each pull. Two to the chest, or one to the head |
| `.Shotgun` | 2 | Sawn off, nine pellets. Takes limbs off, and throws them back |
| `.Machine` | 32 | A machine pistol, 13 shots a second |

`gun_named("uzi")` finds a gun by what people call it. `arms.take(0)` empties the left hand. They reload by themselves; a flick of the wrist or a hand dropped to the hip does it in half the time, and with `arms.auto_load = false` only that does. On a page it is the R key.

Two ways to make shots stronger for a while: `arms.by_hand = 1.7` lets rounds that were loaded by such a movement hit 1.7 times as hard, and shine silver. `arms.bursts = 1.5` lets every shot at a body burst there, 1.5 m wide; set it back to 0 when it is over.

## The dead

`horde.wave(n)` sends `n` of them from all round, 7 to 11 metres off, most of them walkers, and `horde.waved()` says when all are down. `horde.raise(kind, at, toward)` brings one where you say.

| | |
|---|---|
| `.Walker` | the usual |
| `.Limper` | slow, and takes more |
| `.Runner` | fast and frail |
| `.Crawler` | low. Anyone who loses both legs crawls too |
| `.Bearer` | holds a coffin lid in front. Shoot round it, or through it |
| `.Lantern` | shoot the lantern, and it takes along whoever is near |
| `.Ringer` | a giant with a bell. His heart shows when he rings |

Each kind is dressed so that its outline can be told apart far away: lanterns are carried by diggers in broad hats, bearers wear suits and top hats, runners hardly anything, and some walkers and limpers wear a winding sheet. At a distance their clothes and eyes are drawn a little brighter.

`horde.news` says what happened in this frame: `.Killed`, `.Lost` a limb, `.Struck` you. `torn` is true for a kill by a whole load of shot from near by, which takes the body apart. `horde.score` and `horde.kills` count. For a scoring of your own, set `horde.scores = false` and use `arms.points.count(mut w, at, "+", 100, 1.5)`. `horde.haste` is their speed, and 0.6 is a gentle one. `horde.posts` are round things they walk about. `horde.dead[i].floor` is how low the health of one can go: set it for somebody who is beaten in stages, and lower it when a stage is over.

## Shooting at anything else

What is in the world already stops a shot and gets a hole, if it can be pointed at. `arms.hits` lists every pellet that met something this frame, with `entity` for a thing of the world:

```blood
for h in g.arms.hits {
    if let .Some(e) = h.entity { if e == g.bottle { w.set_shown(e, false); g.arms.points.leap(mut w, h.at, "SMASH", 1.5) } }
}
```

For targets that move or are small, push a `Body` for each into `arms.bodies` before `arms.step`: a capsule from `a` to `b` with radius `r`, and your own `id`, which comes back in `h.id`. Begin yours at 1000 beside a `Horde`, which numbers its dead from 0. Aim forgives a miss of 3 cm for every metre, so what looks like a hit is one. The `Horde` empties the list each frame; without one, clear it yourself first.

A hill needs `arms.cover.land = Land.hill(half, across, height)`, or feet, brass and blood stay at height 0. `arms.explode(mut w, at, reach)` and `horde.blast(…)` are explosions.

## What to leave to the person

`arms.fx.blood` is how much blood there is, 0 to 1; at 0 they turn to dust. `arms.fx.calm` tones down the flashes. `arms.safe = true` while a menu is open. Offer the first two wherever there is a settings page.

Each of the dead is about 5,200 triangles. 24 of them with everything flying are 140,000 triangles and 30 draws, counted, not timed: leave the world around them as much, or send fewer.
