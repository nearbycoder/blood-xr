# Your first experience

You will make a ball that you can pick up and throw, and a basket that chimes and keeps score. It
works on a page with a mouse or a finger, and in a headset with controllers or hands.

You need the tools from the [README](../README.md#quick-start).

## 1. Make it and open it

```sh
node tools/new.mjs basket --template empty
node tools/dev.mjs basket
```

The first command makes `demos/basket`. The second builds it and opens it in your browser. You see
sand, an evening sky and a lamp. Hold the mouse button and the lamp comes to you.

Leave `dev.mjs` running. Open `demos/basket/game.blood` and make the lamp blue. Find this line in
`setup`:

```blood old
        shade: bxr.abi.SHADE_GLOW, color: math.Vec3.new(1.0, 0.42, 0.06), emissive: math.Vec3.splat(4.0)
```

Change it to this, and save:

```blood new
        shade: bxr.abi.SHADE_GLOW, color: math.Vec3.new(0.06, 0.42, 1.0), emissive: math.Vec3.splat(4.0)
```

The lamp turns blue about a second later. The page did not reload, and the lamp did not lose its
place. If you make a mistake, the terminal and the page both say where it is, and the last code that
worked keeps running.

## 2. How it fits together

`game.blood` has a `Game` struct, which holds everything the experience remembers, and two functions:

- **`setup`** runs once. It makes meshes (shapes), materials (how a surface looks) and entities (a
  mesh and a material, somewhere in the world).
- **`update`** runs every frame, 72 to 120 times a second in a headset. It reads the hands and moves
  things. It must not allocate memory, because a headset shows that as a stutter. A test checks it.

Lengths are metres and times are seconds. Y is up, and you start at the origin looking along -Z, so
something at `(0.0, 1.4, -1.2)` is 1.2 m in front of you at chest height.

The other files are helpers you can read later. `hands.blood` draws the player's hands,
`exports.blood` connects to the browser, and `player_tests.blood` is a pretend player for tests.

## 3. Something to pick up

Make a new file, `demos/basket/ball.blood`:

```blood file=ball.blood
/// A ball to pick up and throw.
namespace basket

const HOME: math.Vec3 = math.Vec3 { x: 0.0, y: 1.25, z: -0.9 }
const RADIUS: f32 = 0.06

pub struct Ball {
    pub entity: bxr.Entity
    body: bxr.phys.BodyId
    phys: bxr.phys.Physics
    grabber: bxr.interact.Grabber
    /// Where it was at the last frame.
    was: math.Vec3
}

pub fn Ball.new(mut w: bxr.World, look: bxr.interact.Look) -> Ball {
    // What you see.
    let orange = w.material(bxr.Material { color: math.Vec3.new(0.80, 0.16, 0.02), roughness: 0.7 })
    let wood = w.material(bxr.Material { color: math.Vec3.new(0.20, 0.09, 0.04), roughness: 0.9 })
    let entity = w.spawn(w.mesh(bxr.geo.icosphere(RADIUS, 3)), orange, HOME)
    w.set_name(entity, "ball")
    let top = HOME.y - RADIUS
    let stand = w.mesh(bxr.geo.cylinder(0.09, top, 32))
    let _ = w.spawn(stand, wood, math.Vec3.new(HOME.x, top * 0.5, HOME.z))

    // What physics knows: a stand that never moves, and a ball that does.
    let phys = bxr.phys.Physics.new()
    let half = math.Vec3.new(0.09, top * 0.5, 0.09)
    let _ = phys.add(bxr.phys.Body { shape: .Box { half }, kind: .Static, pos: math.Vec3.new(HOME.x, half.y, HOME.z) })
    let body = phys.add(bxr.phys.Body { shape: .Sphere { radius: RADIUS }, pos: HOME, mass: 0.5, angular_damping: 1.5 })

    // What hands can take. `moves: false` leaves the moving to physics.
    let grabber = bxr.interact.Grabber.new(mut w, look)
    grabber.add(w, bxr.interact.Grabbable { entity, shape: .Sphere { radius: RADIUS }, moves: false, two_handed: false })
    Ball { entity, body, phys, grabber, was: HOME }
}

/// Moves the ball, and returns where it was and where it is now.
pub fn Ball.update(
    mut b: Ball, mut w: bxr.World, actors: [bxr.interact.Actor; 2], f: bxr.input.Frame,
) -> (math.Vec3, math.Vec3) {
    let grabs = b.grabber.update(mut w, actors, f.head.pos, f.dt)
    if b.grabber.target(b.entity) is .Some(hand) { b.phys.hold(b.body, hand.pose.pos, hand.pose.rot, 1.0) }
    for i in 0..2u64 {
        if grabs.released[i] is .Some(thrown) {
            let speed = thrown.linear_vel
            // A mouse can't throw forwards. On a page, the ball takes 0.7 seconds to a spot 1.8 m along
            // the way you point, and needs this much speed upwards to stay in the air that long.
            if f.mode == bxr.abi.MODE_FLAT {
                let spot = actors[i].aim.point(math.Vec3.new(0.0, 0.0, -1.8))
                speed = spot.sub(b.was).scale(1.0 / 0.7).add(math.Vec3.new(0.0, 9.81 * 0.35, 0.0))
            }
            b.phys.release(b.body, speed, thrown.angular_vel)
        }
    }
    b.phys.step(f.dt)

    let (at, turn) = b.phys.pose(b.body)
    // There is no floor in this physics world. A ball that has fallen that far goes back.
    if at.y < 0.0 {
        b.phys.teleport(b.body, HOME, math.Quat.IDENTITY)
        at = HOME
    }
    w.set_pos(b.entity, at)
    w.set_rot(b.entity, turn)
    let was = b.was
    b.was = at
    (was, at)
}
```

`interact` handles near and far, controllers and hands. You never ask which one the player has.
`thrown` holds the speed the hand had when it let go.

Now use it. In `game.blood`, add a line to the `Game` struct, under `lamp: bxr.Entity`:

```blood below="    lamp: bxr.Entity"
    ball: Ball
```

Change the last line of `setup`:

```blood old
    Game { tracker: bxr.input.Tracker.new(), loco, hands: Hands.new(mut w, look, skin), floor, lamp, wander: 0.3 }
```

```blood new
    let ball = Ball.new(mut w, look)
    Game { tracker: bxr.input.Tracker.new(), loco, hands: Hands.new(mut w, look, skin), floor, lamp, ball, wander: 0.3 }
```

And replace the whole `update` function. This one also hangs the lamp up, out of the way:

```blood item
/// Runs every frame. Lengths are metres, times are seconds, and nothing here may allocate.
pub fn update(mut g: Game, mut w: bxr.World, f: bxr.input.Frame) {
    g.tracker.update(f)
    let actors = bxr.interact.actors(g.tracker, f)
    let _ = g.loco.step(mut w, g.tracker, f)
    g.hands.draw(mut w, g.tracker, f)
    // In AR the person's own floor is there already.
    w.set_shown(g.floor, f.mode != bxr.abi.MODE_AR)
    w.set_pos(g.lamp, math.Vec3.new(std.f32.sin(f.time * 0.5) * g.wander, 2.2, -2.6))

    let _ = g.ball.update(mut w, actors, f)
}
```

Save both files. Press on the ball, move it about and let go.

## 4. Somewhere to throw it

Make `demos/basket/basket.blood`:

```blood file=basket.blood
/// A ring that counts what falls through it.
namespace basket

const RIM: math.Vec3 = math.Vec3 { x: 0.0, y: 1.3, z: -2.2 }
const WIDE: f32 = 0.24

pub struct Basket {
    pub score: i64
    text: bxr.ui.Text
}

pub fn Basket.new(mut w: bxr.World) -> Basket {
    let red = w.material(bxr.Material { color: math.Vec3.new(0.65, 0.02, 0.02), roughness: 0.4 })
    let _ = w.spawn(w.mesh(bxr.geo.torus(WIDE, 0.012, 48, 12)), red, RIM)
    let kit = bxr.ui.Kit.new(mut w, bxr.ui.Theme {})
    let above = bxr.input.Pose { pos: RIM.add(math.Vec3.new(0.0, 0.45, 0.0)), rot: math.Quat.IDENTITY }
    let text = bxr.ui.Text.new(mut w, kit, "Throw it in", above, bxr.ui.TextStyle { size: 0.12, align: .Center })
    Basket { score: 0, text }
}

pub fn Basket.update(mut b: Basket, mut w: bxr.World, was: math.Vec3, at: math.Vec3) {
    // Only on the way down, and only in the frame that takes it through the ring.
    if was.y < RIM.y || at.y >= RIM.y { return }
    if math.Vec2.new(at.x - RIM.x, at.z - RIM.z).length() > WIDE { return }
    b.score += 1
    b.text.set_int(mut w, "Score: ", b.score)
    w.sound(bxr.abi.SND_CHIME, RIM, 0.6, 1.0)
    // 1 is the right hand.
    w.haptic(1, 0.6, 60.0)
}
```

The sound comes from the ring, so in a headset you can hear where it is. Nothing is loaded for it:
the engine makes a set of sounds itself. A sound is as loud as its number says up to a metre away. A bell or
a howl should be heard from further off: the last argument is how many metres it carries at full strength, as in
`w.sound(bell, tower, 0.8, 1.0, 5.0)`.

Connect it in `game.blood` the same way. In the `Game` struct:

```blood below="    ball: Ball"
    basket: Basket
```

At the end of `setup`:

```blood old
    Game { tracker: bxr.input.Tracker.new(), loco, hands: Hands.new(mut w, look, skin), floor, lamp, ball, wander: 0.3 }
```

```blood new
    // Text last: it blends over what is already drawn.
    let basket = Basket.new(mut w)
    Game { tracker: bxr.input.Tracker.new(), loco, hands: Hands.new(mut w, look, skin), floor, lamp, ball, basket, wander: 0.3 }
```

At the end of `update`:

```blood old
    let _ = g.ball.update(mut w, actors, f)
```

```blood new
    let (was, at) = g.ball.update(mut w, actors, f)
    g.basket.update(mut w, was, at)
```

Save, pick up the ball, point at the ring and let go.

![A ball on a stand, a red ring behind it and the words "Score: 1"](images/guide.jpg)

## 5. Walk about

You can already move. The line with `g.loco.step` does it, for whatever the player has:

| | Walk | Turn | Jump to a place |
|---|---|---|---|
| **Bare hands** | Swing both arms, as if jogging | Thumb up, then lean it to a side | Point with the thumb up, then close the hand |
| **Controllers** | Left stick | Right stick to a side | Right stick forward, then let go |
| **On a page** | WASD or arrow keys | Drag with the right button | |

While the arc shows, turning your wrist chooses which way you will face, and opening the hand calls it
off. The first time someone stands still with bare hands, a pair of ghost hands shows them how.

Two things are left to do. People should walk round the stand, and a hand that holds the ball
shouldn't also teleport. In `setup`, under the line that adds the ground:

```blood below="    loco.teleport.ground.push(bxr.interact.Ground { center: math.Vec3.ZERO, half: math.Vec2.new(5.5, 5.5) })"
    let stand = math.Vec3.new(0.09, HOME.y * 0.5, 0.09)
    let middle = math.Vec3.new(HOME.x, stand.y, HOME.z)
    loco.teleport.walls.push(math.Aabb.new(middle.sub(stand), middle.add(stand)))
```

And in `update`:

```blood old
    let _ = g.loco.step(mut w, g.tracker, f)
```

```blood new
    for i in 0..2u64 { g.loco.mute[i] = g.ball.grabber.held(i.to_u32()).is_some() }
    let moved = g.loco.step(mut w, g.tracker, f)
    if moved.jumped { g.ball.grabber.jumped() }
    g.ball.grabber.mute = g.loco.busy
```

`mute` keeps a hand's gestures from moving anyone. Its stick still walks. `busy` is the other way
round: the hands that are moving the player, which shouldn't grab. `jumped` tells the grabber that the
hand leapt along with the player, so it isn't taken for a throw.

`loco.settings` holds what players like to choose, and can change at any time: walking, teleporting or
both, how turning works, the walking speed, and whether the edges of the view darken on the move. A
game where swinging arms means something else can set `loco.run.on = false`, and `hand_teleport` and
`hand_turn` do the same for the other two.

## 6. Step inside

Stop `dev.mjs` with Ctrl+C and start it for a headset on the same Wi-Fi:

```sh
node tools/dev.mjs basket --wifi
```

It prints an address and a code. Open the address in the headset's browser, accept the certificate
warning, type the code, choose **basket** and press **Enter VR**. Saves on your computer now appear
around you. To get back out, turn your left wrist to your face and press the drop of blood: every world
has that menu, with the way back, ways to move, and picture quality. [HEADSETS.md](HEADSETS.md)
explains the warning and what differs between headsets.

## 7. Keep it working

Replace `demos/basket/game_tests.blood`, which was about the old lamp:

```blood file=game_tests.blood
namespace basket

test "a good throw scores once, and the ball comes back" {
    let p = Player.new()
    p.wait(0.5)
    p.point(HOME, RIM)
    p.wait(0.1)
    p.squeeze(true)
    p.wait(0.2)
    p.swing(math.Vec3.new(0.0, 3.4, -1.9))
    p.wait(0.1)
    p.squeeze(false)
    p.wait(3.0)
    assert p.game.basket.score == 1
    assert p.world.pos(p.game.ball.entity).distance(HOME) < 0.02
}
```

```sh
blood test demos/basket
```

This plays the game in a pretend headset, without a browser. It also runs the check that frames don't
allocate.

What appears later, such as sparks, enemies or a score, is made in `setup` with `w.spawn_hidden(mesh, material)` or
with `Text.new(…, room)`, whose `room` is the most letters it will hold. Hidden things cost nothing, and the first
frame that shows them all allocates nothing, so there is nothing to rehearse.

## Next

- `node tools/build.mjs basket --publish` makes the files for a website, without live editing. The
  site needs `demos/basket/index.html`, `dist/basket.wasm`, `dist/basket.edit.wasm`, `dist/menu.wasm`, and
  the `host` and `assets` folders, kept in the same places relative to each other. [EMBED.md](EMBED.md) puts it on a page of your own.
- `--template game`, `site` and `ar` are bigger examples: a throwing game with a high score, a page
  with panels and links, and flowers to plant on your own table.
- [CHANGING.md](CHANGING.md) is about the pencil: anyone can change your world for themselves.
- [WORLDS.md](WORLDS.md) is about worlds that people make for themselves, starting from yours or from nothing.
- [AGENTS-IN-WORLD.md](AGENTS-IN-WORLD.md) lets an AI agent change the world while you stand in it.
- [TOOLS.md](TOOLS.md) measures what a world costs to draw, download and hear, and plays it in tests.
- [ARCHITECTURE.md](ARCHITECTURE.md) has the interfaces and the rules for speed.
- `blood map --sig 'bxr.interact.*'` lists what a package offers, and `blood guide` explains the
  language.
