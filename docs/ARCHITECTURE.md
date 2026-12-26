# Architecture

Blood XR runs one experience, unchanged, on Meta Quest 3 and Android XR. The experience and the
engine are written in [Blood](https://blood-lang.org) and compile to a single WebAssembly module. A
small host connects that module to the device.

```
 your experience (Blood)
 engine packages (Blood)          one .wasm, no imports
 ─────────── host contract: engine/abi/abi.blood ───────────
 web host (JavaScript)            WebXR, WebGL2/WebGPU, Web Audio
 native host (planned)            OpenXR, Vulkan, AAudio
```

## The contract

The host owns a few flat buffers inside the module's memory. Each frame it fills `input`, calls
`bxr_frame`, then reads `out`, `inst`, `draws`, `events` and `env`. Blood writes instance data in
the exact layout the GPU reads, so nothing is converted or copied between them. Every offset is
named and documented in [`engine/abi/abi.blood`](../engine/abi/abi.blood), and `host/abi.js` is
generated from it.

The contract never mentions a browser. That is what makes a downloadable app possible later: an
OpenXR host fills the same buffers, and Blood already targets `android-arm64`, which both headsets
run. Keep it that way. A feature that only a browser could provide belongs in the host.

## Rules for speed

A headset at 90 Hz gives 11.1 ms for everything, and 13.9 ms at 72 Hz. The browser needs part of it.

1. **Nothing allocates in a warm frame**, in Blood or JavaScript. Blood tests assert it with
   `std.perf.heap_allocs()`. In JavaScript: no closures, spreads, array literals, destructured
   iterables or `for...of` on hot paths. Make pools in `setup` with `World.spawn_hidden`: the world's own buffers are
   as large as it needs from the first frame, however much is shown at once. What is hidden, or has a scale of zero,
   is neither moved with its parent nor drawn. A few things of a batch are quickest set with `World.put(batch, i, pos,
   rot, scale)`; for hundreds, borrow `World.positions` and the other slices once before the loop.
2. **One draw per mesh and material**, instanced. Entities stay sorted, so a frame is one pass.
3. **Both eyes in one pass** where multiview exists. Cull once against both eyes.
4. **Render straight to the headset's buffer.** An intermediate target loses MSAA and foveation.
5. **Shade forward, with few lights.** No screen-space effects.
6. **Measure on the device.** Numbers from a laptop only compare one build with another, and are
   never published as headset numbers. [`tools/measure.mjs`](TOOLS.md#what-it-costs-to-draw) does that.

### Fewer draws and triangles

- **`World.join(pieces)`** makes one mesh of still things in different materials, and nothing looks different: each vertex
  names its material. Things of one shade join, and for `SHADE_MADE` of one pattern. Colours can still be changed with
  `update_material`. A pixel costs a little more than with one material, so join what would be many draws, not two.
  With `plain` it also leaves out patterns and varnish: that is for far shapes.
- **`World.set_far(near, far, metres)`** draws a thing as something plainer from a distance on, for `spawn_batch` with
  `set_batch_far`. The entities stay what they were, so hiding, moving and picking them works as before.
- **`Mesh.coarse(cell)`** makes such a shape. **`Mesh.seen_from(eyes)`** takes out triangles that turn their back on
  everywhere a player can be, and **`Mesh.leave_out`** any others.
- **`bxr.halo(light, power)`** on a `bxr.geo.soft_disc(0.5)` is a soft light of 8 triangles that faces the eye.
- **`Material.see_through()`** for smoke, panes and shadows. `MATF_BLEND` alone hides what is drawn after it behind it.

```blood
for p in w.join(pieces) { let e = w.spawn(w.mesh(p.mesh.clone()), p.material, at) }
w.set_far([tree], [bxr.Shape { mesh: w.mesh(m.coarse(0.2)), material: bark }], 12.0)
```

## The bridge between headsets

| | Quest 3, Quest 2 | Galaxy XR | XREAL Aura | Original Quest |
|---|---|---|---|---|
| System | Horizon OS | Android XR | Android XR | Horizon OS, updates ended |
| Sees the room by | Cameras | Cameras | Clear lenses | Cameras, no WebXR AR assumed |
| Blend in AR | `BLEND_ALPHA` | `BLEND_ALPHA` | `BLEND_ADDITIVE` | |
| Default input | Controllers, hands optional | Hands | Detect at runtime | Controllers |
| Multiview, refresh rate, depth, planes | Detect | Detect | Detect | Detect |
| Support | Full | Full | Full | Best effort |

Quest 2 has a much slower GPU than Quest 3 and is the floor to tune for. The original Quest no
longer gets browser updates: experiences should start there with everything optional switched off,
and nothing is held back for it.

**Clear lenses change the design.** On an additive display black is transparent, shadows cannot
exist, and a dark panel is an invisible panel. Read `IN_BLEND` and, when it is `BLEND_ADDITIVE`, use
light text and outlines on empty space, light objects from their edges, and skip contact shadows.
Its field of view is about 70 degrees, so keep what matters near the centre.

Features are always detected, never inferred from the device's name. `IN_DEVICE` exists for tuning
defaults and for showing the right controller model.

Experiences read intent, such as `grab` or `select`, from `bxr.input`, which maps a trigger, a
pinch, a gaze-and-pinch and a mouse click to the same action. On a flat page the host drives the
right-hand record from the mouse, so an experience works without a headset and without extra code. That hand hangs
beside the eye. Where small things matter, `Frame.sight()` is the line from the eye through the cursor. Hints that
name a wheel or a right click should ask `Frame.device` first: it is `DEVICE_PHONE` once somebody used a finger.

## Packages

| Folder | Namespace | Purpose |
|---|---|---|
| `engine/abi` | `bxr.abi` | The host contract |
| `engine/geo` | `bxr.geo` | Procedural meshes, bounds, mesh queries |
| `engine/input` | `bxr.input` | Typed input, intent, and the rig that moves the player |
| `engine/world` | `bxr` | Entities, materials, culling, events |
| `engine/phys` | `bxr.phys` | Rigid bodies |
| `engine/fluid` | `bxr.fluid` | Liquid made of particles, and the skin around it |
| `engine/workshop` | `bxr.workshop` | [Rooms, machines and things that break](WORKSHOP.md) |
| `engine/anim` | `bxr.anim` | Tweens, springs, particles, flocks, and [legs that walk](WORLDS.md#creatures) |
| `engine/interact` | `bxr.interact` | Grab, throw, point, poke, [getting about](#getting-about), and [the hands people see](#hands) |
| `engine/play` | `bxr.play` | Time that slows, a pause, hits that are felt, sparks and chips, and menus with several screens: [PLAY.md](PLAY.md) |
| `engine/arms` | `bxr.arms` | A gun in each hand, what shots do, and the dead who come for the player: [ARMS.md](ARMS.md) |
| `engine/ui` | `bxr.ui` | Text and panels in space, and [moving them by hand](PANELS.md) |
| `engine/menu` | `bxr.menu` | The menu in every headset session. Built by itself, to `dist/menu.wasm` |
| `engine/bricks` | `bxr.bricks` | Bricks that snap together on a table, fall when nothing holds them, burst and fly back: [BRICKS.md](BRICKS.md) |
| `engine/model` | `bxr.model` | Detailed objects from a description in JSON, made a little each frame: [MODELS.md](MODELS.md) |
| `engine/live` | `bxr.live` | Lets an agent read, change and undo things in a running world, and runs the [rules](WORLDS.md#things-that-do-something) that things were given |
| `engine/solid` | `bxr.solid` | Bodies in an experience's own physics for what edits added: [Things with weight](AGENTS-IN-WORLD.md#things-with-weight) |
| `engine/sculpt` | `bxr.sculpt` | Makes a thing for a headset of a block of numbers that says how solid each place is. The live server runs it, see [Whole things](AGENTS-IN-WORLD.md#whole-things) |
| `engine/stage` | `bxr.stage` | A player and a headset made of numbers, [for tests only](TOOLS.md#playing-it-in-a-test) |
| `engine/browse` | `bxr.browse` | The web browser that stands in a world. An instance of its own beside the experience, see [Bring things in from the web](AGENTS-IN-WORLD.md#bring-things-in-from-the-web) |
| `host/live`, `tools/live` | | The page and computer sides of that, see [Agents in your world](AGENTS-IN-WORLD.md) |
| `host/edit` | | "Change things" on a page, and what a visitor's own browser remembers of it, see [Changing things](CHANGING.md) |
| `host/worlds` | | Worlds that somebody made for themselves, and the browser storage they are in, see [Worlds of your own](WORLDS.md). `host/live/home.js` and `tools/live/worlds.mjs` keep them on a person's own server too |
| `worlds/`, `tools/apart.mjs`, `tools/live/own.mjs` | | Those that have [code of their own](WORLDS.md#code-of-its-own): private, left out by git, each built in a workspace of its own under `dist/own`. `folderOf(name)` in `tools/build.mjs` says where a world's code is |
| `host/core.js` | | Runs the module; no DOM, no GPU |
| `host/start.js`, `host/start-worker.js` | | Sets a world up in a worker, away from the page's thread |
| `host/modules.js`, `host/ahead.js` | `World.expect` | Compiled worlds that are kept, and worlds got ready before anybody goes there |
| `host/wait.js`, `host/title.js` | `engine/menu/wait.blood` | The room between worlds, and the picture of a name in it |
| `tools/live/early.mjs`, `tools/live/pack.mjs` | | The live server's builds ahead of time, and how it packs what it sends |
| `host/gl`, `host/gpu` | | Renderers |
| `host/xr` | | Sessions, device profiles, input |
| `host/flat`, `host/audio`, `host/assets` | | Page controls, sound, loading |
| `host/run.js`, `host/element.js` | | Putting it on a page |
| `host/menu.js`, `host/settings.js`, `host/choices.js` | | The menu's other half, what people chose, and the same choices on a page |

Engine packages depend on `math`, `bxr.abi`, `bxr.geo`, `bxr.input` and `bxr`, and never on each
other beyond that. The exceptions are `bxr.solid`, which lets hands use what is in `bxr.phys`, `bxr.bricks`, whose loose bricks fall in it, `bxr.live`, whose panel uses `bxr.ui` and whose model operation uses
`bxr.model`, `bxr.play`, which uses `bxr.anim`, `bxr.interact` and `bxr.ui`, `bxr.arms`, which uses those and `bxr.play`, `bxr.menu`, whose pages are made with `bxr.ui`, and `bxr.browse` and `bxr.sculpt`. No experience
contains the last three.

Each experience in `demos/` has a namespace of its own, matching its folder with `-` written as `_`,
because a workspace refuses two definitions with the same full name. `exports.blood` is the same in
every experience apart from its namespace line. Exported symbols such as `bxr_frame` may repeat. Marks in
it make three builds of one world: a developer's has all of it; the one that can be changed by hand
leaves out what is between `//+agent` and `//-agent`; and what visitors download first also leaves out
what is between `//+live` and `//-live`, which is most of it. An experience's other files can have such marks too, as
`demos/blank/game.blood` does for the physics that only added things need.

## Hands

Nobody sees their own hands in VR unless the world draws them. `bxr.interact.Hands` does, with a smooth skin
that follows a bare hand's joints, or that holds a controller and closes with its buttons:

```blood
hands: bxr.interact.Hands.new(mut w, skin, look)
g.hands.draw(mut w, g.tracker, f)
```

| | |
|---|---|
| `tool[i]` | The hand holds a tool of the world's, such as a gun: the fingers close around it and the trigger is the tool's. |
| `on[i]` | Off only if something else shows where the hand is. |
| `rays` | A ray to what a press would use. Whoever can use a press says so each frame with `World.offer(hand, metres)`: rules and things with weight do already. |

In AR the real hands are in view, and on a page there are none. `Skin` and `made_up` are there for a world that wants
hands of its own look, as `demos/basin` has. Making the pair takes 15 ms at the start of a world, in Node on an M5 Max.

## Getting about

`bxr.interact.Locomotion` moves the player in every experience. One call does it, after the tracker's:

```blood
let moved = g.loco.step(mut w, g.tracker, f)
```

It reads bare hands, controllers and a page's keys, moves `World.rig`, stops at walls and at the edge
of the ground, draws the arc, the ghost hands that teach it and the dark edges of the view, and does
nothing in AR. The player moves from the next frame, because this frame's poses have been read.

| | |
|---|---|
| `teleport.ground` | Rectangles to walk and land on. With none, people walk anywhere and teleport nowhere. |
| `teleport.walls` | Boxes that stop walking, running and the arc. |
| `lane` | A winding or sloping path to walk along, as points with a width. The arc doesn't land on it. |
| `mute`, `busy` | Hands whose gestures move nobody; hands that are moving the player, so mute the grabber with them. |
| `Moved.jumped` | The view leapt. Pass it on to `Grabber.jumped` and `Poke.jumped`. |
| `go(at, facing)` | Takes the player somewhere through a moment of darkness. |
| `settings` | The player's choices. Assign it at any time. |
| `run.on`, `hand_teleport`, `hand_turn`, `hint.on`, `on_page` | The experience's own choices, for when a gesture means something else there. |
| `allow(way, on)` | Switches one gesture off for this person, and remembers it. |

`Settings.from_numbers(movement, turning, walk_speed, darken, run_by_hand)` makes the settings from
what a menu outside the module sends:

| Number | Meaning |
|---|---|
| `movement` | 0 walk and teleport, 1 walk only, 2 teleport only, 3 off |
| `turning` | 0 snaps of 30°, 1 snaps of 45°, 2 smooth, which is the default |
| `walk_speed` | Metres per second |
| `darken`, `run_by_hand` | 0 off, anything else on |

Nothing moves the view unless the player asks: there is no bobbing, running starts and stops gently,
smooth turning eases in and out and follows how far the stick is pushed, and the edges darken with the
real walking speed, so neither turning nor walking into a wall darkens anything. Someone who walks
through a wall in their own room is let through, because holding the view still would be worse.

An experience that walks a page's visitor says so with `World.walks()`, which sets `OUT_WALKS`. The host
then leaves the head alone and only passes the keys on. Saved values whose key starts with `bxr.` are
shared by every experience on a site, so gestures are taught once.

## Renderer interface

Both renderers export `create…Renderer(canvas, options)`, which resolves to `null` if unsupported.

```js
renderer.kind                                   // 'webgl2' | 'webgpu'
renderer.capabilities                           // { multiview, msaa, foveation, textures }
renderer.sessionFeatures                        // features openSession must require, if any
await renderer.ready()                          // shaders compiled
renderer.lost, renderer.stats                   // context gone; draws and triangles last frame
renderer.scale, .foveation, .samples, .viewportScale   // may be set during a session
renderer.setMesh(id, vertices, indices)         // copies; views die when wasm memory grows
renderer.streamMesh(id, vertices, words, indices, count)  // the same, for a mesh that changes every frame
renderer.setMaterials(table, count)             // Float32Array, MATERIAL_STRIDE per material
renderer.setTexture(id, source)                 // ImageBitmap, or { format, width, height, levels }
renderer.begin(x)                               // once per frame: upload instances
renderer.drawFlat(x)                            // view 0 to the canvas
await renderer.bindSession(session, options)    // { scale, foveation, samples }
renderer.drawXR(x, xrFrame, viewerPose)
renderer.unbindSession()
renderer.adjust({ scale, foveation, samples })  // several at once, so buffers are made again only once
renderer.setOverlayMesh(id, vertices, indices)  // what the host draws over the experience: see "The menu"
renderer.setOverlayMaterials(table, count)      // up to 16, besides the experience's own
renderer.overlay = { inst, draws, instanceCount, drawCount }   // or null. Set it before `begin`
renderer.overlayWanted                          // true until it has the overlay's meshes and materials
```

`x` is an `Experience` from `host/core.js`. Colours are linear until the last line of the fragment
shader, where both renderers apply exposure, `c / (1 + c)` and an sRGB curve.

WebGL2 is the default because it can draw both eyes in one pass. WebGPU has no multiview in WebXR
yet, so it is an opt-in until it has been measured on a headset. A canvas can't change API: if the
browser refuses a WebGPU session, start again with WebGL2 on a new canvas.

A texture's first row is at v = 0, as in glTF. `GLOW` is `1 + param` times as bright as its colour,
because `param` starts at 0. With `MATF_SOFT` its uv says how bright each point is, so a soft light is a flat
piece of a few triangles, and `MATF_CARD` turns that to the eye. Without it the third parameter fades it where it turns
away from the eye. A solid `UNLIT` with `MATF_ROOM` draws nothing and hides what is behind it, so in AR the real room
shows there: a wall of it with a hole is a window into another place. `TEXT` and `GRID` always blend and never write depth.

Shades from 8 on are for rooms with light and depth. Each is one function in `host/gl/surfaces.js` and
its twin in `host/gpu/surfaces.js`; `abi.blood` lists their numbers.

- `STONE`: veined and polished, with joints. Mirrors its room.
- `WATER`: dark liquid that mirrors its room, and the rings that cross it.
- `BEAM`: light in the air, as shafts or dust.
- `THIN`: leaves, cloth and alabaster, with light coming through.
- `WORN` uses baked vertex light, occlusion and curvature. Its room picture holds scratch detail in the left half.
- `INLAY`: metal letters let into a surface.
- `FINE`: things seen from a hand's width away, from three pictures: colour, the way the surface leans, and how
  open, rough and metallic it is. It adds a grain finer than any picture and widens highlights where the surface
  turns quickly inside a pixel, so that small steel edges don't shimmer. For what is held, not for walls.

A picture whose address ends in `#colour`, `#shape` or `#plain` is compressed on the device while it loads
(`host/assets/squeeze.js`), to ASTC or BC7, with mips. The file can then be a small AVIF and still take a quarter
of the memory. `#colour` is for what is seen, `#shape` for the x and y of a direction in red and green, and
`#plain` for numbers. `World.texture_ready` and `World.mesh_ready` say when a file has arrived.

None of them draws the scene again or needs a pass over the whole screen. A world bakes a *room
picture*: a light map on the left, and on the right the view from the middle of the room, which the
shader looks up as if it were painted on the room's walls. Up to `MAX_ROOMS` of these can be in use.
Patterns come from one small tiling picture made in `host/noise.js`, never from sums of sines, which
shimmer in a headset. `demos/atrium/bake.mjs` bakes two rooms and shows the layout.

The colour of stone is in its material and the picture holds only light, so painting a wall shows in
the next frame. What it bounces onto its neighbours, and its reflection, change with the next bake.

`IN_VIEWS` projections map depth to -1..1, because culling reads them. A WebGPU session reports
0..1, so the session code converts.

## Host modules

`host/run.js` puts these together, and is all a page needs:

```js
const app = await run(canvas, wasmUrl, { renderer, font, controls, home, menu, onOpening, onError, onLeave, onNavigate });
app.enter('immersive-vr' | 'immersive-ar')      // straight from a click; rejects with a SessionError
app.leave()
app.enableAudio()                               // in a click handler for a control outside the canvas
await app.see(true)                             // the person's own room, with the menu; false brings the world back
app.open(wasmUrl)                               // swap the experience, keeping any headset session
app.expect(url)                                 // gets the world on that page ready, while in a headset
app.travel(name, look)                          // the same by way of the room between worlds; `look` finds out what to open
app.back(), app.goHome()                        // to the last experience, or the one that leads to them all
app.dispose()
app.x, app.xr, app.session, app.renderer, app.audio, app.controls, app.menu, app.frames, app.error
```

An experience off screen stops costing anything. Page paths are relative, never `/host/…`, because
the site is served from a subfolder.

```js
// host/xr/session.js
await openSession({ mode, wants, renderer, targetHz, features, onVisibility, onEnd })
await supportedModes()                          // { vr, ar }, never rejects
// host/xr/input.js
createXRInput(session, space, xr)               // { write(frame, pose, input), pulse(hand, strength, ms) }
// host/xr/adapt.js
createQuality(xr, renderer)                     // { update(now, pose), use(level, targetHz), fps }: trades sharpness for frame rate, or holds a level
// host/flat/controls.js
createFlatControls(canvas, options)             // { write(input, width, height, dt), distance, dispose() }
// host/audio/audio.js, host/audio/music.js
createAudio()                                   // { resume(), suspend(), listen(input), play(id, gain, pitch, x, y, z, carry), stopSound(id), load(id, bytes) }
createTrack({ audio, bpm, seed })               // { start(), stop(), resume(beat), position() }
// host/assets/index.js
createLoader({ renderer, experience, audio })   // { handle(url, kind, id), dispose() }
```

A frame without a viewer pose must skip `bxr_frame` too. It moves `IN_HEAD` and `IN_VIEWS` from the
room into the world in place, and running it twice on the same poses would move them twice.

## Going from world to world

A headset replaces a page that sends no frames with its own waiting place, and setting a world up can take
longer than that. So in a session there is always a frame, and the page's thread never sets a world up.

- **Starting.** `startModule(module)` in `host/start.js` sets a compiled module up: a worker makes an instance of
  it, runs `bxr_boot` and sends its memory over in 1 MB pieces. The page makes a second instance and writes
  them in; nothing runs twice. This works because a world keeps nothing outside its memory: it imports
  nothing, its stack pointer is back where it began between calls, and its function table never changes.
  `tests/unit/start.test.mjs` holds every world to it. Where workers fail, it starts on the page. For a
  moment there are two copies of the new world's memory, and the old world's.
- **The room.** `host/wait.js` says how dark it is and what is going on, in `IN_WAIT`, and the menu's instance
  draws it over whatever else there is. The old world goes dark in 0.22 s. After 0.35 s the room shows the
  new one's name and what is happening, with sizes only where the server gave them. A world that is ready
  sooner opens from a blink of 0.05 s and no room (`wait.hurry`). Meanwhile the renderers are given a stand-in
  without a world in it (`x.blank`), lit by the light the menu sets in its own `env`. In AR there is no pool,
  since there is a floor to see. The name is a picture the browser draws, so it can be in any script. Texture
  numbers from `TEX_OVERLAY` up are the host's own, and stay when a world leaves.
- **Arriving.** Behind the dark the new world runs one frame of no time, hands over its meshes for 6 ms of
  each frame (`x.syncSome`), or 11 ms while there is nothing but the dark to see, waits for its shaders
  (`renderer.prepare(x)` says how many are left) and for what it can show of its files. The room goes, the
  world is drawn twice, and then the dark clears. The address has changed.
- **Before anybody goes.** A world that knows where somebody is likely to go says so with
  `w.expect("../heart/")`, as the Atrium does for the way they point at or stand before, and the menu does for
  its buttons. The host then fetches and compiles that world and sets it up in the worker, one at a time, and
  keeps it for a minute. Nothing of it touches the page's thread until they go. The last 6 compiled worlds are
  kept for as long as the page is open, and used again if the server says they are still the same.
- **Entering while the page loads.** "Enter VR" works from the first moment, and leads into the room. AR waits
  for the world, because what to ask the headset for is up to that. `onOpening` in the options of `run` is when
  the app can be entered.
- **Going back.** The old world is kept as it stands until then. If the new one can't be had, or stops
  before it has been seen, the room says why, with "Return" and "Try again". ☰ offers to return at any
  time, and after 12 s the menu comes up by itself. No time has passed in the old world.
- **The live server.** It sends code packed with Brotli and an `ETag`, so what a headset has already isn't sent
  again. After it starts, and 6 s after the last save, it builds every world that has changed, one at a time and
  at low priority, so that few have to be waited for.

## The menu

Every headset session has a menu with the way back, how to move, the picture and the volume. No world
has to do anything for it. `engine/menu` is an experience of its own that `host/menu.js` runs beside the
world's, with the room's poses, so the world's buffers, materials and limits are untouched. The renderers
draw it last, as an overlay in the nearest 2% of the depth range, so that no wall hides it.

- **Opening it.** Press ☰ on the left controller, and again to close it. It is `BTN_MENU`, which the menu
  takes before a world sees it. Not every browser reports that button, and bare hands have none, so there
  are two more ways. Turn the inside of the left wrist, or the back of the hand that holds the left
  controller, to your face. A drop of blood comes out. Touch it, or point at it and press. It stays
  away from a hand that moves fast or while anything is pressed. Holding the left stick in for 0.6 s
  opens it too. B and Y go back a page, then close it. Where ☰ is reported, each session says so once in a
  line over the left controller, for five seconds in sight, or until the menu is opened
  or the hand starts to swing.
- **Standing still.** While it is open the world gets `IN_DT` 0, the same `IN_TIME` and `IN_BEAT`, and
  no hands, and its music waits. A frame of no time must therefore do no harm: guard what divides by it.
  A world that others share, or that is only scenery, can ask for `WANT_RUN_ON`. `f.menu_open` says the
  menu is open. A game opens its own pause then, so that nobody is thrown back into a round when the menu
  closes: see Kerf and Organ Ninja.
- **Going back.** `host/navigate.js` keeps how many worlds deep the person is in the browser's history,
  and Back is `history.back()`. "All worlds" goes to the page's `home`, or, for a page in `demos/`, to
  `demos/atrium/`. A button that leads nowhere isn't shown. What can't open in the running session, such as
  a page without a world, ends it. The menu says "Opens in the browser…" for 1.8 s first.
- **All worlds.** Where that home is the hall and `site/worlds.json` can be read, "All worlds" opens a page
  with the site's worlds instead: Play, Wander or Make, six pictures at a time, and the hall below them. It is
  the page of "Your worlds" with another list, answered by `host/worlds/menu.js`. `host/places.js` reads the
  list. It also tells the hall which worlds there are, as the saved value `bxr.worlds`, before its first
  frame. A world the list lacks has no door there. A new world needs a line in `demos/atrium/worlds.blood`
  with its group, a link in `demos/atrium/index.html`, an entry in `site/worlds.json` and a poster, of which
  `node tools/site.mjs --small` makes the small one. [Tools for making a world](TOOLS.md) has the rest. `tests/unit/atrium-worlds.test.mjs` says what is missing.
- **The real world.** "Real world" is `app.see(true)`: the person's own room through the cameras, with only
  the menu in it, while the world waits undrawn and unrun (`host/room.js`). "Back into the world" is
  `app.see(false)`. The cameras need an `immersive-ar` session and a page can have only one session, so
  this one ends and the next is asked for at once. Neither the page's `leave` event nor `onLeave` comes in
  between. The browser wants a trigger or a pinch for it. After the touch of a finger the menu asks for one.
  If the browser refuses, the headset session is over. Where there is no `immersive-ar` at all, there is
  only "Leave VR", which says that it leads to the real world. In an AR world no session has to change.
  Worlds can call `World.see_room`.
- **The picture.** Auto adapts, as it always has. The other levels are fixed numbers in
  `host/xr/profiles.js`. One that a profile has as `null` is shown as not for that headset.
- **What was chosen** is kept in `host/settings.js`, in one place for the whole site, and reaches worlds
  in `IN_CHOICES`: `f.choices` in Blood. `f.choices.plenty()` says how many birds to draw.
  `Locomotion.step` takes over the choices about moving by itself, through `Locomotion.choose` in
  `engine/interact/choices.blood`, once the person has made one. A world with a switch of its own for the
  same thing sets it with `World.choose`, as the Atrium does. Worlds can also call `World.go_back` and
  `World.go_home`.
- **Things.** "Change things" turns on [changing by hand](CHANGING.md), and the menu goes away once that is
  ready. "Put everything back" takes two presses.
- **Start again.** Where things have [rules](WORLDS.md#things-that-do-something), this stands next to "Carry on". It
  begins the rules as on a new visit, and nobody is moved. `OUT_RULES` says that there are some.
- **Your worlds.** The menu asks for [people's own worlds](WORLDS.md) with `EVENT_NAVIGATE` and an address
  that starts with `#worlds/`, and `host/worlds/menu.js` answers with `bxr_restore` under `@worlds`: how many
  there are, up to six names, and which of them have a picture. The pictures go to the renderer as one
  texture, `TEX_CARDS`, which the host keeps when the world's own textures go. Names are only ever drawn.
- **Words stay sharp.** While it is open `app.reading` is true, which holds foveation to one step at any
  level of picture. The agent's panel sets `app.reading` for itself, and neither undoes the other.
- **Out of the way.** `WANT_MENU_RIGHT` puts the drop on the right hand, for a world with something on
  the left wrist. `WANT_NO_MENU` leaves it out, for a world with a way out of its own.

- **Moving it.** It stands on a [`bxr.ui.Holder`](PANELS.md): people carry it by the bar underneath,
  change its size, and pin it. A pinned menu keeps its place in the world and opens there again, unless
  the person isn't looking that way: then it opens in front of them, unpinned. The pin lasts as long as
  the visit to that world. The size is kept on the device with the other choices.

## Roadmap

1. **Web engine.** This repository today.
2. **Installable.** A web manifest and offline cache, so an experience installs from the headset's
   browser and opens without a network.
3. **Native.** An OpenXR host for `android-arm64`, producing one APK for both headsets.
