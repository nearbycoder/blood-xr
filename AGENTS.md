# Working in this repository

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It holds the contract, the interfaces and
the speed rules. `demos/hello` is a complete small example.

## Commands

```sh
export PATH="$HOME/.blood/bin:$PATH"   # Blood 0.0.28, pinned in workspace.blood
blood pkg lock                         # after adding a package or a dependency
blood check engine/phys                # typecheck and ownership
blood test engine/phys                 # tests in one package
node tools/new.mjs my-game             # a new experience in demos/, from a template
node tools/dev.mjs my-game             # open it, and update it as files are saved
node tools/build.mjs hello             # demos/hello -> dist/hello.wasm (needs clang and wasm-ld)
node tools/build.mjs hello --publish   # as visitors get it: small, without live editing
node tools/measure.mjs crusher         # draws, triangles, GPU time; --against DIR, --parts, --cost
node tools/loudness.mjs graveshift     # how loud each sound is where the player stands
npm test                               # JavaScript unit tests
npm run e2e                            # Chrome with an emulated headset
node tools/serve.mjs                   # http://localhost:8080
node tools/worlds.mjs                  # people's own worlds with code, in worlds/: private, git-ignored
```

`blood guide`, `blood guide std` and `blood guide traps` work offline. `blood map --sig 'math.*'`
prints a package's signatures.

## Blood, learned here

- There are no operators on vectors: `a.add(b.scale(t))`. The right-handed maths is in `math`.
- No global state. An experience's state lives in a `std.hot` box that the host holds a handle to.
  The handle is a 64-bit number with a generation in its high bits; never truncate it.
- `for i in 0..n` needs `n: u64`, or a suffix: `0..12u64`. There is no `as`: use `x.to_f32()`.
- Closures can't be stored in a local or a field. Pass them straight to a call, or use a `fn`.
- Overflow, bounds and shifts trap. Use `@overflow(wrap)` on hashes and random number generators.
- Indexing `v[i]` borrows; `v.get(i)` clones. `Vec.push` moves.
- `priv` hides an item in its file. Write `pub` on everything others use, with a `///` line.
- A struct with field defaults can be written `Material { roughness: 0.2 }`.
- Default arguments work across packages, but only trailing ones can be left out, and a label can't
  skip one.
- Array lengths must be literals: `[u32; 64]`. In an array literal, suffix the first element:
  `[0.5f32, 1.0]`.
- `move` is a keyword, so nothing can be named that.
- A struct holding a `view` can't be returned from the function that made the buffer it looks at.
- In a test, `let .Some(h) = x else { return }` passes silently. Write `else { assert false; return }`.
- `test "name" (seed: u64)` runs eight seeds, and `--seeds 0:300` sweeps more. Good for noisy input.
- `bxr.input.Frame` is large. Borrow it as a parameter; don't store copies.
- A struct with any `priv` field can't be written as a literal in another package, even if that field
  has a default. Tests inside the package won't notice, so give it a `new`.
- SIMD values do have operators (`+ * < &`), unlike `math` vectors. When a load runs past the end of
  a range, mask the extra lanes.
- A package can only depend on members of its own workspace, so an experiment outside this repository
  needs a `workspace.blood` and a copy of `engine/`.
- Pass arrays read in a hot loop as parameters of their own. Reached through a struct, the compiler
  reloads them each time round, which cost culling 10%.
- Since 0.0.24 the same happens to a small array lent to a function whose loop writes to other slices. Copy it into a
  local first, as `cull_as` does: without that, 10,000 things took a quarter longer.
- For `lerp`, `length` and `distance` use `bxr.geo.between`, `between2`, `blend`, `span` and `apart`. Those in `math`
  work in 64 bits since 0.0.24, and are copied into every place that calls them.
- A slice from `slice_mut` stays borrowed while a closure has it. Lend `mut v[..]` instead.
- A build outside the checkout, or many at a time, gets a compiler cache of its own: `--db .blood`.
- A test that races or flies one chaotic run can turn on the last bit of a sum, so another compiler may flip it. Run it
  from many starts on both before you touch the game or the test.
- `std.f32.max` and `min` branch for NaN. In a hot loop write `if a > b { a } else { b }`.
- `sort_unstable` on `u64` adds about 30 KB of wasm, and `str.split` 13 KB.
- What is called in many places is copied into each of them. `@inline(never)` on such a function, and a table in
  place of thirty calls, took 110 KB off the atrium. Look for the largest with
  `node tools/live/publish.mjs <id> --symbols`.
- A package that doesn't compile can fail the build of others in the workspace. `--publish` builds apart.
- `World.song` plays a file and `Frame.beat` follows it. `tools/songs/chart.mjs` finds the beat of one.
- `Vec.pop` and `swap_remove` can fail; `truncate` can't.
- You can't write through a call's result: `let p = w.positions(b)`, then `p[i] = v`.
- `///` inside a function body is a syntax error. Use `//`.
- There is no `panic`. Diverge with `assert false`.
- What games share is in `bxr.play` and `bxr.ui.Pops`: `docs/PLAY.md`. Look there before writing a pause, a hit,
  sparks or a menu. A game's tests use `bxr.stage` and `tests/e2e/play-kit.mjs`: `docs/TOOLS.md`.
- Still things in many materials: `World.join`. It halves draws, but a pixel costs a little more, so join many, not
  two. With `true` it drops patterns and varnish, which is for far shapes only.
- `World.set_far` swaps in a plainer shape by distance. Make it with `Mesh.coarse`, and look at the moment it changes.
- A soft light is `bxr.halo` on `bxr.geo.soft_disc(0.5)`. `MATF_BLEND` alone writes depth and hides what is drawn
  behind it later: use `Material.see_through()`.
- Many alike in one draw: `bxr.play.Pool` with a `Stamp` for each. `w.put` sets one of a batch; use the slices for
  hundreds.
- A sound's last argument is how many metres it carries at full strength. Without it, 20 m away is near silent.
- Hidden things, their children and things of zero size cost almost nothing, and nothing needs a rehearsal: make
  pools in `setup` with `w.spawn_hidden`, and give a `Text` its `room`.
- `f.device == bxr.abi.DEVICE_PHONE` says a finger was used, so hints can speak of tapping.
- Don't call `tool` from code that visitors reach: it puts 84 to 121 KB of agent tools in the download.
- CI is five Macs for `node tools/test.mjs browser` and Linux for the rest, dealt out by `--part`. Those Macs have three
  cores, and draw evenly only with a window (`BXR_WINDOW=1`). Wait in tests with `wait(ms)`
  from `tests/e2e/browser.mjs`, which is longer there. A new suite needs no line in `ci.yml`.
- Compare sizes after every change with `publish.mjs <id> --against old.wasm`. A function that gets smaller may start
  being copied, a small one with `sin_cos` in it can add 20 KB, and a loop over a constant count is unrolled. Put
  `@inline(never)` on that function, not on its callers.
- How large a world may be is in `tools/limits.mjs`, and Pages publishes nothing while one is over. It builds on
  Linux with clang 19, whose files are 5 to 20 KB larger than a Mac's, so leave that much room.
- A helper that returns `Option<A>` of a generic type out of a borrowed struct counts as borrowing it. Return an index.
- Text is put together with `"${x}"`; `{x}` stays as it is, without an error. `dbg` prints nothing with `--release`.
- Material colours are linear light before tone mapping, so 1.0 shows as mid-grey. Use
  `bxr.ui.light(hex, exposure)` for an exact screen colour.
- `World.finish` is what empties the event queue, so a test loop without it grows.
- Read input through `bxr.input.Tracker` and `bxr.interact.actors(tracker, f)`, not raw hands.
- In VR nobody sees their hands unless the world draws them: keep a `bxr.interact.Hands`. For a hand with a gun or
  tool in it, set `hands.tool[i] = true`. `w.offer(hand, metres)` draws a ray to what a press would use.
- Creatures walk with `bxr.anim.Stride`, which finds parts called leg, shin, arm, wing, tail and head.
- Put a floating panel on a `bxr.ui.Holder`, and people can move, pin and resize it: `docs/PANELS.md`.
- What an earlier visit saved arrives after `setup`, so call `World.saved` in the first frame. A test hands it
  over with `w.restore(key, value)`.
- `World.finish` can run twice after one `begin`; the same sounds are written again.
- Move the player with `bxr.interact.Locomotion.step`, which knows hands, controllers and keys. Setting
  `w.rig` takes effect from the next frame.
- A detailed object is quickest as a model, described in JSON: `bxr.model.place` and `docs/MODELS.md`. Its
  meshes' uv holds the light that reaches a point and the grain's axis, not a place on the surface.
- `w.expect("../heart/")` gets a world ready before somebody goes there. Call it when they seem about to.
- Handles, mesh numbers and material numbers shift when code makes one more thing. To know a thing in another
  build or on another visit, use `engine/live/same.blood`, never its slot.
- `math.Quat.mul_vec3` uses double precision for each rotation. In a hot loop, cache a `Mat3`.
- `Vec3` maths doesn't turn into vector code by itself. Write hot loops with `simd<f32, 4>`.
- `Vec.reserve(n)` reserves `n` beyond the current length. Reserve when things are added, so that
  the first busy frame doesn't allocate.
- `blood test -k name --show-output` shows what `dbg` prints.
- Don't run `blood check` and `blood test` at the same time; one of them will refuse.
- While the headset's menu is open a world gets frames with `f.dt == 0`. Don't divide by it.
- `let c = mut p.cells[i]` is a syntax error. Give the element a method, and call `p.cells[i].fill()`.
- Wrap warm-frame tests around `std.perf.heap_allocs()`, and build inputs before measuring.

## Style

- Comments say why, or what a reader can't see. No banners about history or authorship.
- Names are plain words. Units are metres, seconds and radians.
- JavaScript is plain ES modules: no build step, no runtime dependencies.
- Never claim a speed that hasn't been measured, and say what it was measured on.
