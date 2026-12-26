# Tools for making a world

What helps with a world of `demos/` before anybody visits it. Numbers from a computer compare one build with
another. They say nothing about a headset.

## What it costs to draw

```sh
node tools/build.mjs crusher
node tools/measure.mjs crusher                  # draws, triangles, Blood's time and the GPU's
node tools/measure.mjs crusher --parts          # by mesh and material, what could be joined, what is see-through
node tools/measure.mjs crusher --cost           # what its dearest materials cost, by leaving each out
node tools/measure.mjs crusher --against ../old # the same scene in two checkouts, in turn
```

It plays `tools/scenes/<id>.mjs`, which brings the world to its busiest and keeps it there, the same way every
time. A scene is one function. What it does before `begin()` isn't measured:

```js
export default async (page, { ask, wait, begin }) => {
  await ask('round', { action: 'start' });
  await wait(3000);
  await begin();
};
```

For a claim, use `--against` with another checkout where that world was built too: `git worktree add` makes one.
Six pairs run in turn, and a change of a few percent counts only when nearly all of them agree. A pair that
something disturbed is run again.

## What it weighs

```sh
node tools/live/publish.mjs crusher --symbols /tmp/old.wasm    # the largest functions, and what each package takes
node tools/live/publish.mjs crusher --against /tmp/old.wasm    # later: what grew and shrank since
```

It warns when a published world carries what only an agent or a developer uses. That comes from calling `tool`
from code that visitors reach, and cost four worlds 84 to 121 KB each.

## Gameplay posters

Use `node tools/site.mjs --pictures <id>` to stage a fresh shot in a developer build. The `pictureOf.ask`
commands in `site/worlds.json` run in order, with `hold` listing an optional key to press for the shot.
Visitor builds need none of those tools.

To repeat the published crop from a saved frame, use `node tools/site.mjs --captures DIR <id>`.
Without an ID it processes every entry with a `pictureOf.capture`. Put each original PNG in
`DIR/<id>/<capture>`. Use a landscape frame at least 1000 pixels tall and at least 8∶5 in aspect ratio.
The crop keeps the full height. `pictureOf.align` runs from 0 (left edge) to 1 (right edge) and defaults
to the centre. The tool makes a 1600 × 1000 WebP and a matching 640 × 400 copy. Describe the action for
screen readers in `pictureOf.alt`.

## What it sounds like

`tools/sounds.mjs` turns a list of sounds made of arithmetic into files and `sounds.blood`. Give it the list as
`demos/crusher/sounds.mjs` does. The same list gives the same bytes, so only what somebody changed shows up in git.
Keep recordings beside the game. When a game loads a clip from another folder through WebAssembly, list
its relative URL in `data-offline-files` on `<blood-xr>` so the offline build can find it. Separate several
URLs with spaces, as in `demos/graveshift/index.html`.

`node tools/loudness.mjs graveshift` plays the scene and lists each sound with its level at the player's ears. It
marks what is too far away or too quiet to be heard beside the rest.

## Playing it in a test

`bxr.stage` has what every test of a whole game needs: a headset, a page or a phone made of numbers, and the buffers
the host would read. Add it to `package.blood`. Only tests may use it: a published
build leaves out the package and every file that mentions it.

```
let f = bxr.stage.person(bxr.abi.MODE_VR)
let stage = bxr.stage.Stage.new()
let w = bxr.World.new()
let g = setup(mut w)
bxr.stage.point(mut f, 1, math.Vec3.new(0.2, 1.3, -0.3), math.Vec3.new(0.0, 1.6, -4.0))
bxr.stage.trigger(mut f, 1, true)
let now = stage.begin(mut w, mut f)
update(mut g, mut w, now)
stage.finish(mut w, now)
assert stage.heard(bxr.abi.EVENT_SOUND, SND_SHOT) == 1
```

`tests/e2e/play-kit.mjs` does the same for a browser: `visit` opens a world, `aim`, `button`, `press`, `drag` and
`fingers` play it, and `until` waits for something to become true, not for a number of milliseconds.
