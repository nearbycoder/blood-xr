# A workshop in a running world

## From an empty world

Use `world_edit`. The first call puts the subject in sight and lights it. Keep adding to the
same named model. Each call can be undone separately. The person sees changes while the engine
bakes the next meshes. No source change or rebuild is needed.

```json
[
  {"op":"model","name":"cabinet","position":[0,0,-4],"parts":{
    "case":{"box":[1.7,2,0.65],"at":[0,1,0],"look":"blue paint"},
    "cover":{"box":[1.4,1.6,0.05],"at":[0,1,0.35],"look":"steel"}
  },"tear":["cover"]},
  {"op":"scene","size":[10,5,16],"ribs":5,"wet":0.75,
    "lamps":[{"at":[2,3,-3],"color":"#ffac70","power":6,"shaft":true}]}
]
```

`scene_plan` reads the current design. Ask for `preset` factory or chapel for an editable example.
Send changed fields with `op` scene. An array replaces an array. Parts and looks merge by name.
Set a part to null to remove it. Use `replace:true` for a new plan. A room appears as a model
called architecture. Change the plan for lasting changes to its parts.

- Use metres and degrees. The viewer faces −Z. The floor is at `elevation`, normally 0.
  `size` gives width, height and depth. `center` and `entry` take [x,0,z]. A plan moves
  the tracking origin once. Head height comes from tracking.
- Walk the `outline` in [x,z] points. Wall 0 goes from the first to the second. Omit walls
  with `open`, or cut `openings` of [wall, distance along it, width, height, sill].
  Set `panels` to their width in metres, or false for a plain wall. `setbacks` varies
  the depth of each bay. `windows` adds sills, glass and rooms behind them. For rock,
  `relief` gives a depth in metres, with an unbroken floor by default. `ribs` counts
  supports and `vault` gives the rise of the roof. Set `heights` per wall.
  Give each item of `levels` and `stairs` an `at` and a `size`.
- `wall`, `trim` and `floor` take model looks. `water` sets a depth. A `pool` takes
  `at`, `size`, `color` and `ripples`. A `label` in `labels` takes ASCII `text`,
  `at`, `turn`, `size` and `color`. It faces +Z.
- A soft light aims at `focus`, normally the first model position. Move it with
  `key:{at,color,power}` or switch it off with `key:false`. Upright models cast
  soft contact shadows on the floor or water. The default dark room limits the
  brightness of haze across edits. For daylight send `dark:false`.
- Each of up to 64 lamps takes `at`, `color`, `power`, `reach`, `radius` and a `shape`
  of ball, strip, box, candle or hidden. Set `shaft:true` for a beam. Use `fog` and
  `far` for the haze. Each item of `effects` has a `kind` of rain, spray, sparks,
  fire, smoke, shaft or glow, with `at`, `size`, `turn`, `count`, `speed` and `color`.
- Give a moving part or group a `pivot` and a `moves` object. The pivot is local to
  the part. The axis is in model space. `{"axis":"y","spin":45}` turns 45 degrees per
  second. `{"axis":"z","swing":15,"period":2}` swings 15 degrees each way in two
  seconds. `{"axis":"x","grip":true,"min":0,"max":95}` lets the person lift a lid.
  A tap changes ends. Leave out the limits to turn freely.
- Flat `scatter` on a single solid places each copy on the solid surface beneath
  it in the same model, or at the model's base. Put the supporting shape in the
  model too. By default spreads with a vertical radius above 24 cm or centres
  at least 1.6 m up keep their height. Set `settle` true or false to choose.
- A model's `tear` takes up to 24 named parts. Squeeze and pull or drag with the mouse.
  Each part bends and comes free as one rigid body. A model can also take
  `"rig":{"links":["upper","lower","tool"],"hand":"left","base":[0,1,0],"bend":[-1,0,0],"lengths":[1,1,0],"gain":3}`.
  Centre both links on their own origins along Y. Lengths give the two lengths and
  extra travel. The end follows a tracked grip or the page cursor through a spring.
- The built-in `car`, `arms`, `mill` and `storage` switches add full assemblies.
  They are sized for the factory plan, with its floor at −0.85 m.

The room picture uses the lamps and boxes around up to 24 large model materials.
It updates after building. It cannot follow every moving piece. Vertex light uses
local occlusion and an estimate of light returned from the floor.

## A worn part

Ask for a chipped yellow barrier beside the car, with black hazard stripes, bolts and a caged lamp.
The agent can send this to `world_edit` as one undoable operation.

```json
{
  "op":"model", "name":"guard", "position":[-2.8,-0.85,-4],
  "looks":{
    "rail":{"stuff":"yellow paint","wear":{"chips":0.6,"stripes":0.32,"rust":0.2}},
    "foot":{"stuff":"steel","wear":{"rust":0.6,"grime":0.8}},
    "tube":{"stuff":"cyan lamp","glow":4}
  },
  "parts":{
    "bar":{"box":[1.6,0.33,0.12],"round":0.025,"at":[0,0.84,0],"look":"rail"},
    "post":{"box":[0.095,0.84,0.1],"at":[0.64,0.42,0],"mirror":"x","look":"foot"},
    "shoe":{"box":[0.31,0.07,0.48],"at":[0.64,0.035,0],"mirror":"x","look":"foot"},
    "lamp":{"rod":[0.054,0.16],"at":[-0.63,1.08,0],"look":"tube"},
    "cage":{"rod":[0.006,0.17],"at":[-0.69,1.085,0.04],"copies":[3,0.06,0,0],"look":"foot"},
    "bolt":{"rod":[0.026,0.032],"axis":"z","at":[0.64,0.82,0.068],"mirror":"x","look":"foot"}
  }
}
```

Use `wear` on a named look. Chips, rust, grime, scratches and wet run from 0 to 1.
Wear is slight by default. A new, clean or polished finish keeps wetness and seams
but has no damage. Grime collects in sheltered spots and at the base of walls.
Stripes and plates are repeat distances in metres. Use a rough dark paint with wet 1 and plates
1.25 for a wet floor. The finish uses the model's own occlusion. Give an edge a radius to let it
catch light. Model coordinates stay with moving parts. A repaint leaves the original bake in place.

## A room in setup

Add `bxr.model` from `../../engine/model` to the demo's package. This puts the floor at y = 0.

```blood
let bay = bxr.model.Factory {
    room: bxr.Room { center: math.Vec3.new(0.0,3.0,-4.0), half: math.Vec3.new(6.0,3.0,8.0) }
}
let picture = bay.install(mut w)
```

The default lamps are cyan and orange. Set `cool` and `warm` to linear RGB to change them.
Pass false after the world for just the lighting and reflections. To choose the positions too,
call `bxr.model.workshop(mut w,room,lamps)` with a list of `bxr.Fixture`. Use one room per world.
The asset worker projects the first 64 lamps that fit the 4096 byte request onto the room box.
It makes a 1024 by 512 picture with mips. The other half holds tiling scratches and grain.
Reflections show the lamps and wall pattern. Moving objects cast no reflections.

For a mesh made in code use `bxr.model.Occlusion.new(bounds)` with the bounds of the entire
assembly. Add all its meshes in that space with `add(mesh)`. Call
`finish_surface(mut mesh,w.fixtures,pose)` once per material before uploading it.
The material is `bxr.model.Finish { paint: colour }.material(picture)`. Use
`bxr.model.Stencil.new(mut w,ink).print(mut w,text,at,rot,size)` for lettering.
Occupancy cones approximate shadowing and a small term represents light coming back from the floor.
Direct light is sampled at vertices. Subdivide large surfaces before baking. The mesh's two UV
floats are then reserved for light, occlusion and edge wear.

## Packing stock parts for publication

For a wheel, motor or other assembly that will stay fixed, see `demos/crusher/bake.mjs`.
Run `node demos/crusher/bake.mjs` after changing its stock parts. This asks the model builder
for each shape, tolerance and placement, and saves them in `parts.blood`. The game calls
`bxr.model.fixed(WHEEL)` to get a mesh and look name for each part. Group these by finish
and bake their light with the rest of the car. The published game can then leave out the
library and the code for reading descriptions. The live agent still has both.

Use this only for trusted parts without moving joints, skins, cuts, bumps or swells.
Keep using `bxr.model.place` for a model the agent changes at runtime.

## Moving and breaking things

- `bxr.anim.Crane.follow` returns the two bones. Point the links along local −Z. Use
  `bxr.anim.piston` for the rod and sleeve, with two world points and a radius.
- Before the bake, `bxr.model.panel_detail(mut mesh,0.2,4000)` adds up to 4000 triangles
  along long edges. Make a `bxr.model.Panel` for each sheet that can come off. Call
  `press` in local metres at a contact. When it returns true, move the detached entity
  with a reserved physics body. Call `restore` to reuse it.
- `bxr.phys.Fragments` reserves rigid bodies for broken glass. Put the room on layer 1 and the
  vehicle on layer 2. Call `shatter` and draw each piece at its body's pose. Use
  `bxr.play.Sparks` for the sparks.

## Play Breaker 09

Build with `node tools/build.mjs crusher` and open `/demos/crusher/`.
In VR your hands are the ends of two powered arms. A fast hit is a blow. Reach in slowly and squeeze or
pinch, and the claw takes the part that lights up; pull it away from the car until it tears off. Two claws
on the body lift the car, and the rollers take it from there. Throw loose parts after it.

On the page a click or a tap is a blow. Hold a part and drag to rip it off, hold the body and drag it up
the page to feed it to the mill. W and S push and pull what is held. R brings another car.

Whatever is done first, a blow or a door torn off, starts a shift with sixty seconds on the clock. Every car that goes through buys more, less
each time, and an order that is done buys ten seconds: the board over the mouth says what the foreman wants
with this one, and hardly anybody clears the line without it. Nine cars clear the line. Parts pay when they come off and again when they are fed, more the
quicker they follow each other. A car that is in the rollers when the time is up still counts. The best
shift is kept on the device. The rules are in `demos/crusher/shift.blood` and the wrecks in
`orders.blood`; `human_tests.blood` plays whole shifts as somebody who is slow, misses and forgets the board, so run
it after a change to either. The rules read `bxr.workshop.Game.tally`, which any world with the machine can.

- An engine that was left in some cars jams the rollers. Three blows free it, or seven seconds.
- Gas that goes off beside a car takes everything off it. In the mill it stops the rollers for five seconds.
- Hitting a car that hangs out of the rollers drives it in.

The agent can call `shift` to see how things stand, `wreck` with a number from 1 to 9, `feed`, `fresh_car`,
`height`, and `finish` with wet, chips or rust.

`bxr.workshop.Game.next` is the `Make` of the next car: its size, colour, how hard its seams are, and
whether it carries gas or jams the mill. `Game.voice` holds the sounds, so a world can bring its own;
Breaker 09 uses `demos/crusher/sounds.mjs` for the synthesised mill effects. The mill carries three metres at
full strength so the chimes don't drown it out. The recorded dispatch calls, effects and music live alongside
the game. `Game.still_at` says where a part is that hasn't come off yet.

The car uses a single box for physics and each part that has come off has one of its own. Dents change the
rendered shell and its trim. A car knocked out of reach comes back with its dents. A rebuild keeps the
roller phase and the best, and starts a fresh car.


## Measure a plan

Save the edits with `node tools/live/time-agent.mjs --experience playground --keep DIR`
and the usual agent and sentence options. Build Playground, then use
`node tools/live/replay.mjs DIR`. It replays the accepted edits in a fresh desktop
Chrome page, 1280 by 720. The output includes the load average at the start, final
and peak triangles and draws, allocated material slots, lamps, and texture bytes
including the shared font and noise. Times are milliseconds. `frame` is the longest
interval between frame callbacks. `editMs` measures accepting an edit, `longest`
one build call, and `batch` the build calls together between callbacks.

A live room reduces detail on distant models and as other models take up the
triangle allowance. If a view still exceeds 200,000 triangles or 120 draws,
the world omits whole instances and counts them in `World.dropped`. Check the
result from several places. A desktop replay cannot tell you the headset rate.
