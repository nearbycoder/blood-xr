# Putting an experience on a page

```html
<style>
  blood-xr { display: block; aspect-ratio: 16 / 9; }
</style>
<blood-xr src="game.wasm" poster="game.webp" aria-label="Skittles in a barn"></blood-xr>
<script type="module" src="host/element.js"></script>
```

Set the size in your own CSS, as above, so that nothing moves when the script arrives.

| Attribute | |
|---|---|
| `src` | The experience. Changing it swaps the running one in place. |
| `base` | The folder that holds the experience's own files and links, if it isn't this page's. |
| `poster` | A picture to show until there is something to see. |
| `modes` | `vr ar` unless given. Which headset buttons to offer, favourite first. Only those that the device and the experience support appear. |
| `activate` | `visible` (the default) starts it when it scrolls into view. `click` waits for a press, and downloads nothing before it. |
| `home` | The page of the world that leads to all the others, for "All worlds" in the headset's menu. Without it that button is left out. |
| `menu` | `off` leaves out the headset's menu and the settings button. |
| `fingers` | `two` gives a finger on each side of a touch screen a hand of its own, instead of looking around with the second. |
| `drag` | `look` lets one finger or the left mouse button look around by dragging. A click or a tap still presses. |
| `aria-label` | What the scene is, for screen readers. |
| `renderer`, `font` | `webgpu` to try WebGPU; another font atlas. |

Someone who asks their system for less motion always gets a Start button.

**Several on one page.** A browser allows a page 8 to 16 WebGL contexts. Give all but the first
`activate="click"`, and call `stop()` on those nobody is using.

| | |
|---|---|
| `start()`, `stop()` | Run it; end it and free its context. Both return promises. |
| `enter('vr')` | Same as the button. Call it from a click. While it is still loading, people wait in the headset. |
| `app` | The running app from `host/run.js`, or `null`. |
| `state` | `idle`, `loading`, `running` or `failed`. |

`app.edit(true)` and `app.resetChanges()` let the person [change things](CHANGING.md) in the world for
themselves. For that, put the `.edit.wasm` file beside the `.wasm`. `app.worlds()` has
[worlds of their own](WORLDS.md), on a site laid out like this repository.

Events don't bubble: `ready` (something is on screen), `enter` (`detail.mode`), `leave`, and `error`
(`detail.code`, `detail.message`, and `detail.fatal` when it has stopped). The element already tells
the person what went wrong and how to go on. `enter` can come before `ready` when someone goes
straight in from a poster.

**Style** it with `--bxr-accent`, `--bxr-on-accent`, `--bxr-background`, `--bxr-radius`, `--bxr-gap`
and `--bxr-font`, or `::part()`: `button`, `start`, `enter`, `enter-vr`, `enter-ar`, `leave`, `fill`,
`change`, `edit`, `worlds`, `your-worlds`, `settings`, `site`, `bar`, `poster`, `canvas`, `loading`, `message`, `dismiss`.

**Links.** `World.navigate(url)` in a headset opens another page of your site without leaving it, if
that page has a `<blood-xr>`. Its experience runs on the host already loaded, and the page itself
loads when the headset comes off. Any other link ends the session and is followed.

**The menu.** In a headset, people get a menu with Back, how to move, the picture's quality and the
volume, and on the page a button with the same choices. It is a file of its own: put `dist/menu.wasm`,
which every `tools/build.mjs` makes, next to the `host` folder, in `dist`. Without it everything else
works and the console says so.

**Offline and installable.** On the copy of the site you are about to publish, run this last:

```sh
node host/pwa/build.mjs site/demos/hello --root site
```

It writes `sw.js` and `app.webmanifest`, and edits the page to use them. Files an experience loads
from outside its page's folder have to be named after the folder. Run it again for every release: it
hashes each file, and visitors get a version whole or not at all. On localhost nothing is kept.
