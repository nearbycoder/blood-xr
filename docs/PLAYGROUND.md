# Playground

An open plain, and things that are asked for: cars to drive, tracks to drive them on, aircraft, creatures, towers, machines. A first visit starts with a kart, a helicopter and something to blow up; in a room (AR) they are toys, within reach. **Clear everything** in the menu empties the plain, and it stays empty. Everything is data sent to the running world, so nothing is built again and nobody waits for a compiler.

```sh
node tools/dev.mjs playground
```

## Driving

Ask for "a fast oval and my car", or open the menu and choose **Lay an oval track** on its World page. Then get in. It is a clear morning; ask for dusk, noon or night, or move the slider in the menu.

| To | In a headset | With bare hands | On a page |
|---|---|---|---|
| Open the menu | **Y** | Hold your left palm up | `Q` |
| Get in and out | **B** | Point at it and pinch briefly | `E` |
| Go | Right trigger | Close both hands on the wheel and push it away | `W` |
| Brake, then reverse | Left trigger | Pull the wheel towards you | `S` |
| Steer | Left stick, or squeeze both grips and turn the wheel | Turn the wheel, with one hand or both | `A`, `D` |
| Handbrake | **A** | | `Space` |
| Fire the toy blaster | Right grip, or **X** to fire ahead with both hands on the wheel | Open your right hand, point and pinch | Click, or `Shift` to fire ahead |
| Put it upright | The menu | The menu | `R` |

The menu also has the view (from the seat or from behind) and how dark the edges get at speed. In the seat the car's body stays still around you and the horizon stays level.

The menu and the results are moved by the bar under them, turned with two hands, and pinned with the button on it ([PANELS.md](PANELS.md)). One pinned in a car keeps its place in the car.

### Racing

Choose **Race**, or ask for one. On a bare plain it lays a kart track and gives you a kart; on a track that is there it brings five rivals to it. They wait on the grid until you sit down. Then the lamps on the gate count to the start, and the first over the line after three laps wins.

Rivals look for a way past, bump, back out of a jam, and ease off a little when they are far ahead. Hit one with the blaster and its tyre is flat for a few seconds. `world {"blaster": true}` gives you the blaster outside of a race too; then it fires with the trigger.

### Challenges

The menu's Play page has a race, a time trial, a big jump, a demolition, a ring flight and an air race. Each has medals, and your best is kept. What you had built is put away meanwhile and comes back afterwards.

### Flying and sailing

A helicopter takes the left stick for up, down and turning, and the right one for where to go. Let go and it hovers. Get out in the air and a parachute opens; the left stick steers it down.

A boat brings its own water where the plain is dry and has no track. `world {"water": 0}` drains it.

## What an agent sends

The world has six tools. An agent is told about them before its first word.

| Tool | For |
|---|---|
| `build` | A thing: ready-made, changed, or made of parts |
| `track` | A racetrack |
| `change` | Parts, colours, size and place of what is there |
| `play` | Starting or stopping a challenge, and what the best results are |
| `things` | What is there, and the blueprint of one of them |
| `world` | Getting in and out, removing, undoing, time of day, gravity, wind, water |

```json
{"from": "helicopter", "look": "gold", "scale": 1.5}
{"name": "table", "parts": [{"box": [1.6, 0.06, 0.8], "at": [0, 0.75, 0], "look": "wood"},
                            {"box": [0.06, 0.72, 0.06], "at": [0.7, 0.36, 0.3], "copies": [2, 0, 0, -0.6], "mirror": true}]}
```

A part has a shape or a job (wheel, rotor, wing, jet, seat, gun, lamp, rope ...), a place in metres and a look. The whole format is in the text of `TOOLS` in [orders.blood](../demos/playground/orders.blood). Whatever couldn't be done is named in the answer, with what would have worked.

### Tracks

```json
{"shape": "oval", "car": "comet hopper", "ride": true}
{"path": "S180 L90/40 S60 R60/25^4 S80 J1.2 L330/45", "walls": true, "rivals": 3, "laps": 5}
{"race": true}
```

`S180` is 180 m straight. `L90/40` is a left bend of 90 degrees with a radius of 40 m, and `R` a right one. `^4` climbs 4 m, `~10` banks by 10 degrees, and `J1.2` is a jump 1.2 m high. The track closes itself: straights are stretched until its ends meet. The answer gives the path, so a corner is changed by sending it back with one number different.

Tarmac, kerb, grass and gravel hold differently. From 20 m/s the simulated car stops in 19.8, 21.5, 37.2 and 45.6 m.

`powder barrel` and `wreck` are ready-made too: a barrel goes off when it is hit hard or shot, and takes its neighbours along.

## Pictures and sounds

`node demos/playground/pictures.mjs` paints the cracked earth, the tarmac, the grass and the clouds in Chrome.
`sounds.mjs` synthesises engine, tyre, rotor and wind sounds. The recorded race calls, music and effects
live in `demos/playground/sounds/`. Music, voice and effects can each be switched off from the shelf or the
headset menu.

## A car of your own

`"model": "name"` gives a part the look of a mesh, and the part's own shape stays what collides. The name is either any mesh of the world that has one (`w.name_mesh`), or a look of several meshes and materials added with `yard.kit.add_model`. See [hopper.blood](../demos/playground/hopper.blood).

## Driving a detailed model

A model made with `world_edit` ([MODELS.md](MODELS.md)) is only to be looked at. `build` gives it physics:

```json
{"wear": "sports car", "ride": true}
```

The hull is measured from its meshes, and so are its wheels, if they move and are called "wheel". A part called "steering wheel", "handlebars", "rotor", "propeller" or "wing" moves along, and an empty one called "seat" says where the driver's hips are. `drive`, `speed` and `mass` are optional; without them its name, its wheels and its size decide. A dragon flies.

The model stays its maker's. Take the thing away with `world` and the model stands there as before; despawn the model and the thing goes too. After changing the shape of a model, send `wear` again.

## Using it elsewhere

`bxr.craft` is a package. Any world can have a yard:

```blood
let yard = bxr.craft.Yard.new(mut w)
yard.show(mut w, dt)
yard.step(mut w, dt, bxr.craft.Person { head: f.head.pos })
```

## Limits

At most 160 things, 3000 pieces and 900 solid shapes. Whatever goes past that is left out, and the answer says so. A race of six karts takes 386 pieces, 489 shapes and 47 to 49 draws of about 120,000 triangles. Its world code took 0.46 ms a frame on average on a busy M5 Max; it hasn't been measured on a headset. What is there is kept in the browser and comes back on the next visit.
