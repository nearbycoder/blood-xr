# Changing things in a world

Anyone can change what is in any world, on the public site too. What they change is theirs alone: it never touches the source or anybody else's copy. Their own browser remembers it, it is there on the next visit, and all of it can be put back.

## How it's used

**Change things** is the pencil beside the full-screen button. In a headset it is in the menu, under **Things**, with **Put everything back**. While it is on, the world holds still, so nothing is played by accident.

| | With a mouse or a finger | In a headset |
|---|---|---|
| Choose | Click | Point, and pinch or pull the trigger. What you point at has an outline |
| Move | Drag. With Shift, up and down | Hold and move your hand. The stick brings it nearer and turns it |
| Turn | `,` and `.` | Turn your hand |
| Resize | `−` and `=` | Hold with both hands and pull |
| Colour, matte, metal, glowing, wet, copy, delete, add a shape | The bar, `C`, `Delete` | The palette beside your other hand |
| Up and down | `PageUp`, `PageDown` | Your hand |
| Undo, redo | `Ctrl` or `Cmd` with `Z`, and with `Shift` and `Z` | The palette |
| Stop | **Done**, or `Escape` | **Done** |

- **Something big is painted, not moved.** A colour goes to the wall you point at and not to the whole building. Scenery wider than 4 m moves only once it has been chosen.
- **"Colour everything like it"** changes the material itself.
- **"Sky and light"** has the sky's colours, brightness, the sun and the fog.
- **"Put this back"** is for one thing. **"Put everything back"** asks for a second press, and can be undone until the page is closed.

## What is remembered

For each changed thing: what it is now, and what the code had. Not a list of edits, so undoing makes it smaller and it can't outgrow the world. An agent's `world_edit` ends up in the same place as a change by hand.

It is in `localStorage`, under `bxr-changes:` and the path of the world's `.wasm` file. One world may take 262,144 letters. When that is full, or the browser won't keep anything, the person is told, and what was kept before stays. If a world is open in two tabs, the last change made in either wins.

**Things that move.** Many things are moved by the world's own code, and one chosen place can't win over that. So after a change, what the code writes next decides:

- It leaves the value alone, or carries on from it: the change was a push, and the thing goes on from there.
- It writes its own value again: the change is kept *on top*. A lamp that swings goes on swinging, a metre to the left. A colour, a material and being hidden have no "by as much", so there the person's choice stands.

A physics body is drawn where it was put, but still collides where the code has it.

**Undo** goes back 64 steps, until the page is closed. It [outlives new code](AGENTS-IN-WORLD.md#new-code-in-a-running-world).

## When the world's code changes

Handles and numbers are given in the order that things are made, so one more thing early on shifts all those after it. They are never used to find anything again. A thing is found by:

1. its name, if only one has it;
2. or everything it was when the code had just set it up. If several were exactly alike, their order decides, as long as there are as many as before;
3. or its place and mesh, if nothing else had both, then and now;
4. or its mesh and material, if nothing else had both.

Otherwise it is in doubt, and then **the new code's value stands**. A change to something that is gone or in doubt isn't made and isn't thrown away: it waits in case the thing returns. If the new code sets a value differently from the code the person changed, the new code wins.

A rebuild while somebody is inside uses the same rules for everything that happened there. It has both starts to compare, so it knows one thing more: when the code has moved or recoloured a whole row of the same things, they are told apart by their order. That counts only if there are as many as before and every one that can be recognised has kept its place in the order. In the Atrium, with 7 things and a mesh and a material added before the others, all 4,935 values that differed from the start landed on the right one of 7,134 things. Going by order had put 392 wrong and dropped 1,370.

**Name what people will want to change.** `w.set_name(e, "lamp")` is the surest way to be found again.

## A world always opens

- What is stored is parsed as JSON and never run. Every item is then checked like any request, by itself, and skipped if it doesn't fit.
- A change has to be drawn 30 times before it is kept.
- If a world stops twice in a row just after its changes went in, it opens without them and says so. They are still kept until somebody puts everything back.
- If the build that holds changes can't be fetched within 15 seconds, the world opens as it was made.

## What can't be changed

| | |
|---|---|
| Writing, and anything marked as not pickable | It can't be pointed at. An agent can change it |
| Things the code makes while it runs | They can be changed, but nothing says which is which next time, so it isn't kept |
| Lamps | The sun is the only light there is. A glowing thing looks lit and lights nothing |
| Whatever you stand inside | It can be painted, but not moved |
| Behaviour, sound, the rules of a game | They are code |
| A world with more than 116 materials | The editor needs 6 and an agent's panel 6 of the 128 |

Bare hands can't walk while the mode is on, because pinching belongs to the editor. Sticks and keys still do.

## Two builds

A visitor who changes nothing downloads only what hands the world over, 7 to 18 KB. `node tools/build.mjs hello --publish` makes two files:

- `hello.wasm` can be played, and nothing in it can be changed.
- `hello.edit.wasm` can do both. It is fetched when somebody turns the mode on, or has changed this world before. It takes over between two frames, with the world as it stands.

Put both on the site. Without the second, the pencil says that this world can't be changed right now.

Sizes in KB, as they are and compressed with gzip. "Before" is the same world without any of this:

| | Before | Now, for everybody | When changing things |
|---|---|---|---|
| atrium | 582 / 227 | 623 / 245 | 1383 / 536 |
| bench-world | 215 / 87 | 235 / 94 | 1009 / 398 |
| bloodstream | 440 / 171 | 479 / 189 | 1248 / 487 |
| capillary | 488 / 193 | 530 / 211 | 1340 / 518 |
| heart | 588 / 232 | 629 / 250 | 1336 / 525 |
| hello | 96 / 38 | 132 / 55 | 980 / 387 |
| murmuration | 438 / 168 | 464 / 183 | 1210 / 469 |
| nightwatch | 718 / 265 | 752 / 281 | 1488 / 574 |
| slicer | 646 / 267 | 684 / 284 | 1448 / 584 |
| workbench | 607 / 240 | 642 / 256 | 1428 / 558 |

`hello` has grown since: its cubes now answer a hit, and it is 188 / 78, or 1146 / 452 when changing things.

What a world's `keep` function returns goes with it, and so does all the code that makes it, so keep that small.

Measured in Node on an Apple M5 Max, without drawing, in the Atrium with its 7,134 things: a frame takes 0.09 ms in either build, with 40 changes or with none, and 0.15 ms while the mode is on. Handing the world over takes about 12 ms, once, and saving 40 changes 0.1 ms. In `hello` the second build adds 0.5 µs to a frame. None of this has been measured in a headset.

A page from `tools/dev.mjs` has one build that can do all this already.

## Who can reach it

Only the person's own hands, and what their own browser stored.

- **The first build has no way in.** It exports `bxr_snapshot`, which only reads. `bxr_command`, `bxr_edit` and `bxr_resume` are not in the file.
- **The second build is code too, but only `host/edit` sends it anything.** Those scripts listen to presses on their own buttons and keys, and read one entry of `localStorage`. They have no ear for the network, messages from other windows, or the page's address, so a link can't carry a change. `host/worlds` keeps [worlds of people's own](WORLDS.md) under the same rule. A link can name one of those, and it opens only if this browser already has it.
- **Another site can't get in.** One that shows a world in a frame has a different origin, so it can't touch the page or its storage. At most it could trick somebody into pressing a button, and that changes only their own copy.
- **Scripts on the same page can,** through `app.edit` or through storage. They could already do anything the page can, so this gives them nothing.
- **Stored text is data.** The worst it can do is move and colour things in one person's own copy.
- **Agents stay on the developer's computer.** What listens to a server, `host/live`, isn't published at all.

`.github/check-site.mjs` checks all of that before a site goes out. The old rule was that no published world may be changeable. The new one is that nobody but the visitor may change it.

## For your own page

```js
await app.edit(true);        // turn it on; false turns it off. Rejects with a sentence if it can't
await app.resetChanges();    // put everything back, and forget it
app.editing;                 // whether it is on
app.changes;                 // how many changes this device remembers here
app.addEventListener('edit', ({ detail }) => { /* on, loading, count, note, chosen, undo, redo … */ });
```

`app` is the element's: `document.querySelector('blood-xr').app`. The event comes when any of these change. `note` is for people to read. `<blood-xr>` has the parts `change`, the pencil, and `edit`, the bar.
