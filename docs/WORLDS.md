# Worlds of your own

Anyone can begin a new world, or keep any world as one of theirs, and build in it by hand or by talking to an agent. It keeps itself.

## How it's used

| | By hand | With an [agent](AGENTS-IN-WORLD.md) |
|---|---|---|
| A new one | **Your worlds**, then **New world** | "Make a new world: a foggy harbour at night with a lighthouse" |
| Keep the one you are in, or name it | Type a name, then **Save** | "Save this as Harbour" |
| Make a copy | Save under another name | "Make a copy of this and turn it to winter" |
| Go to one | Press its picture | "Open my racetrack" |
| Keep a version to go back to | **Earlier versions**, a name, **Keep this version** | "I'll want this back if the storm looks bad" |
| Go back to it | **Earlier versions**, then **Go back** | "Go back to how it was before the storm" |
| Copy, rename or throw away | **⋯** on its picture | "Call it Race", "Throw away the old harbour" |
| Save as a file, to move or give away | **⋯** on its picture, then **Save as a file** | By hand only |
| Take such a file in | **Bring one from a file**, or drop it on the list | By hand only |
| See which there are | **Your worlds** | "What worlds do I have?" |

**Your worlds** is in these places:

- the button beside the pencil, on the page of any world
- ☰ in a headset: six pictures at a time, the last changed first
- the panel **Your worlds** at the end of the racks in the Atrium, which opens whichever of those two fits
- cards on the site's Worlds page, above the built-in ones once you have any

The headset stays on from one world to the next, and a talk with an agent goes on. If the way takes a moment, you see the world's name and picture meanwhile. Resting a hand on a picture in ☰ gets that world ready before you press. A headset has no keyboard for names. There a world is called "New world 2" or "My heart" until you name it on a page or by asking an agent.

- **A new world is empty:** ground, sky and haze. It can also begin from any other world.
- **What you change is kept by itself.** Saving also keeps where you stand, so you begin there next time, and takes a new picture.
- **In a built-in world, saving makes a world of your own** out of what you changed there, and you go on in that. The built-in one stays as it was.

## Going back, and throwing away

- **Versions with a name stay** until you remove them, up to 40 in a world.
- **Some are kept by themselves:** how you found a world when you opened it, one for every ten minutes of building, and how it was before you went back. So going back can be undone the same way. The newest ten stay.
- **A world you throw away can be brought back for 30 days**, under **Thrown away** or by asking an agent. After that it is deleted the next time your worlds are listed.
- **An agent can't throw one away.** It can only have the question put to you, by the page or by the headset's menu, whatever you let it do without asking. No answer in 45 seconds means no.

What you add to a world of your own has weight: it falls, can be held, thrown and stood on, and round things roll. It lies where you left it when you come back. See [Things with weight](AGENTS-IN-WORLD.md#things-with-weight).

In a headset the menu lists, opens, begins and saves. For the rest there, ask an agent.

## As a file

**Save as a file** puts one world, for example `Harbour.world.json`, where your downloads go. **Bring one from a file**, in **Your worlds** and on the site's Worlds page, takes in one or several.

- **It is a world of its own there**, beside what you have. A name that is taken gets a number, and nothing is replaced.
- **In the file:** everything under [What a world is](#what-a-world-is) but the id and dates. That includes the picture and what the world saved for itself, such as scores. Earlier versions stay behind.
- **The world it begins from isn't in it,** nor [code of its own](#code-of-its-own). If the other site doesn't have that one, it says so and takes nothing in.
- **A file from somebody else is only data.** It is checked like everything else here, nothing in it is run, and you aren't taken to it until you press its picture. It can't change your settings or your other worlds.
- **On your own server, things in it get plain names,** such as `lamp 2`, unless their names are made of plain words already. That holds for a file you saved yourself too. Your agent isn't told what its texts say; you see them as they are. [Why](AGENTS-IN-WORLD.md#pages-from-the-web)

## Where they are kept

On the published site: in your own browser, in IndexedDB, and nowhere else. Another browser or device doesn't have them. [Your own server](#on-your-own-server) keeps them too.

- The browser is asked to keep them when it runs low on room (`navigator.storage.persist`). It may refuse, and clearing the site's data removes them.
- If there is no room, or the browser keeps nothing, as in some private windows, the world says so and goes on. What was kept before stays.
- If one world is changed in two tabs, or on two devices, the second goes on as a copy, so neither loses anything.
- What changes in a page's very last moment goes into `localStorage`, because a closing page can't wait for IndexedDB. The next opening takes it over.

Each has the address of the world it began from, with `#world=` and an id behind it. An older address goes on working after a world gets code of its own. That works for the back button, a reload and a bookmark, but only where the world is kept. Anywhere else the world it began from opens, with a sentence saying why.

## On your own server

A page from [your own server](AGENTS-IN-WORLD.md) keeps worlds on that computer as well, in `~/.blood-xr/worlds`, so every device you have paired has the same ones. If a browser clears its storage, or the folder is lost, the other fills it again.

- **It takes a few seconds.** What you change goes to the computer about 3 seconds later, and at once when you take the headset off or leave the page. A device asks for what is new when it lists or opens worlds, and when you come back to its page.
- **Without the server you go on as usual.** The browser has its own copy, and the two are brought in step when the server is back.
- **A world that is open while another device changes it** opens again by itself on a page. In a headset you are told instead, and see it once you open the world again. If you change it before that, yours goes on as a copy.
- **Throwing away** counts for all devices, unless one of them had changed the world in the meantime. Versions are shared too.
- **Any paired device can read and change them.** They aren't in the project's folder, so publishing doesn't include them. Each is a folder with a `world.json`, readable only by you, and up to 1,000 fit.

## Things that do something

Much of what makes a world a game needs no code. Say it, and the agent gives a thing rules: when something happens, it does something. They work on the site too, and in a file you give to somebody.

| When | |
|---|---|
| `"touched"` | You press while pointing at it, or put a finger in it |
| `{"near": 2}` | You come within so many metres |
| `{"every": 5}` | So many seconds have passed, 0.5 at least |
| `"start"` | The visit begins |
| `{"count": "coins", "reaches": 3}` | A counter gets there. Without `reaches`, whenever it changes |

| Then | |
|---|---|
| `go` | Along up to 16 points, once, to and fro, or round and round. [What has legs walks](#creatures) |
| `turn` | By so many degrees, or for ever |
| `open` | To another place or angle, and back the next time. With `near`, it shuts when you leave |
| `show` | Appears, disappears, or the other one |
| `sound` | One of the engine's sounds, from where it is |
| `count` | Adds to a counter that has a name |
| `say` | A line above it, turned to you. `{coins}` in it shows that counter |

A button that opens a gate counts something, and the gate waits for that. A treasure hunt is coins that count and hide when they are touched, and a chest that appears at three.

- **Playing never changes your world.** What rules moved, hid or counted isn't saved. Every visit begins afresh, and so does the world after you have changed things by hand. **Start again** in ☰ does it at once and leaves you where you stand. An agent can do it too.
- **What rules move pushes what is in its way,** if it is something solid that was added and the world has physics, such as an empty one. Nothing stops it: a door goes on through a wall, and through you. A lift doesn't carry you.
- **While you build,** a thing counts as being where it rests. The agent still finds what is hidden. Rules can be taken back like any other change.
- **Something that goes for ever** stops when it is set off again, and then goes on.
- **Rules that set each other off in a ring** end by themselves: each fires at most once in a frame. While the menu is open, nothing goes on.
- **Limits:** 8 rules on a thing and 256 in a world, 16 counters, 16 things that say something, 120 letters at a time. A press reaches 12 m and goes through what stands in between. In a headset a ray shows what a press would use.

For anything else, there is code.

### Creatures

A creature with legs walks where a rule takes it: it turns to where it goes, and its feet stay on the ground while its body goes on. The library's person, horse and cat do, once the model says `"walks": true`. So does any model with moving parts called leg, shin, arm, wing, tail or head. With `"walk": true` in the rule something without legs hops along, and with `false` it only glides.

In code, `bxr.anim.Stride` does the same for whatever you move:

```blood
let cat = bxr.model.place(mut w, CAT, at)              // "use": "cat", "walks": true
stride: bxr.anim.Stride.new(w, cat.root)               // kept in your state
w.set_pos(cat.root, next)                              // however it moves
g.stride.step(mut w, f.dt)                             // after that, every frame
```

## Code of its own

Some wishes need code: "the tide comes in every five minutes", "a treasure hunt with a score". On your own server an agent writes it while you stand in the world. The world gets a folder with its own copy of the code it began from, everything built in it stays, and the headset stays on. No other world changes.

- **The code is in `worlds/<name>/`** in the project, laid out like a folder of `demos/`. Edit it like one, and an open page follows. `<name>` is never one that `demos/` has; it gets a number instead.
- **Git leaves `worlds/` out**, and no site is built from it. To publish such a world, copy its folder to `demos/`, delete `own.json` and put the new name in `package.blood`, in `index.html` and on the `namespace` lines.
- **Everything that compiled and ran is kept** in `~/.blood-xr/worlds/code/<name>/`: the last 30, how it began, the last that ran, and whatever a version of the world goes back to. If `worlds/` is lost, opening the world brings its folder back from there.
- **Each is built apart,** in `dist/own`. Code that doesn't compile there can't stop any other world.

**A mistake can't lock you out.** New code has to compile and then run for a moment by itself, before it reaches you. If it stops later, in the world, the code from before comes back with everything as it was. You are told what was wrong, and so is the agent. When an update of the engine breaks a world's code, its last build goes on running if it still fits, and you are told why.

**Going back** works as for everything else: "go back to how it was before the tide" brings back the code of that version too. From a terminal:

```sh
node tools/worlds.mjs                       # which worlds have code, and what is kept of each
node tools/worlds.mjs back harbour          # the code before this one, or add a time from that list
node tools/worlds.mjs take my-game "Name"   # takes demos/my-game in as a world of your own
```

`take` copies the folder, builds the copy and tries it. If anything is wrong, nothing is taken in. `demos/my-game` stays as it is either way. With the name of a world you saved in `my-game`, that world gets the code and keeps what you built in it. With any other name it is a new one.

- **A copy of such a world shares its code** until one of the two is changed. Then each has its own.
- **A file never holds code,** because code from somebody else is somebody else's program. **Save as a file** says so, and what you built is in it, in the world yours began from.
- **[Work in the background](AGENTS-IN-WORLD.md)** changes the code of such a world too, and can be taken back alone.

## What a world is

Data. [`host/worlds/format.js`](../host/worlds/format.js) reads and checks it.

| Field | |
|---|---|
| `v` | The version of this format, 1. A newer one is refused in words, not guessed at |
| `id`, `name`, `about`, `made`, `changed` | `named` is false until the person has given it a name |
| `start` | The world it begins from: a folder of `demos/`, or of `worlds/` once it has [code of its own](#code-of-its-own) |
| `from`, `source` | Only with code of its own: the folder of `demos/` it began from, and the build it runs |
| `changes`, `code` | What is different from that, and in which build it was said. [Changing things](CHANGING.md#what-is-remembered) has the rules, also for when the code has changed since |
| `saves` | What the world's own code saved with `World.save`. In a world of your own that belongs to that world |
| `stand` | Where you begin and which way you face, or null |
| `picture` | A small WebP |
| `web` | Which of `name` and `about` came out of a file, or from an agent that had read web pages, `["name"]`; most worlds have none. You see the text, and other agents are told that they can't. [Why](AGENTS-IN-WORLD.md#pages-from-the-web) |

`changes` is a state, not a list of steps, so opening a world doesn't depend on the order or timing of what was done in it.

**Nothing in it is ever run.** Text is shown as text, and an agent gets it marked as coming from the world. Whatever doesn't belong is left out when it is read, also saved values under names that the page or the engine uses itself, and the engine checks each change again.

## For your own page

```js
const worlds = await app.worlds();
await worlds.make({ name: 'Harbour', about: 'Foggy, at night', start: 'blank' });
await worlds.save({ name: 'Harbour' });   // the one that is open
await worlds.open('Harbour');             // a name or an id
await worlds.keepVersion('before the storm');
await worlds.back('before the storm');    // or a version's id, from worlds.versions()
await worlds.copy('Harbour', 'Harbour in winter');
await worlds.rename('Harbour', 'Port');
await worlds.remove('Port');              // asks the person, null if they don't say yes
await worlds.restore('Port');
const { name, text } = await worlds.toFile('Harbour');   // Harbour.world.json
await worlds.fromFiles(input.files);      // a sentence: which came in, and what was wrong with others
await worlds.list();                      // [{ id, name, about, start, made, changed, picture }]
app.world;                                // the open one, or null
app.showWorlds();                         // the list: on the page, or in the headset's menu
app.addEventListener('world', ({ detail }) => { /* world, note */ });
```

A link to `#worlds` shows the list too: `<a href="#worlds">` on a world's page, that ending on its address, or `w.navigate("#worlds")` in a world's code.

Each rejects with a sentence for people. A new world can only begin from one in this site's `demos/` folder. For a world to be a good start, everything in it that people build has to be in the [changes](CHANGING.md) or saved with `World.save`.

On a page with more on it than one world, going to another loads its page when no headset is on.

## Measured

On an Apple M5 Max in Chrome, with an emulated headset, from asking to the first frame of the other world, with its files already downloaded once:

| | |
|---|---|
| A new, empty world | 45 to 100 ms |
| One with 1,000 added things (180,000 letters) | 65 to 75 ms |

Neither has been measured in a real headset.
