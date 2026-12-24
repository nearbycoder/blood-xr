# Opening a build on a headset

You don't need a cable, developer mode or an app. You open a web page in the headset's browser.

**Blood XR has only just met its first real headset, a Quest 3.** Most of what follows comes from the makers' documentation
and from tests in Chrome with an emulated headset. The table below says which is which.

A browser gives a page access to the headset only over HTTPS. `http://` and a computer's address
won't work. There are two ways to get HTTPS.

## 1. The public site

The simplest way. Open this in the headset's browser and pick a demo:

**https://bloodxr.com**

Your own experience works the same way on any web host that has HTTPS, such as GitHub Pages. Build
it with `node tools/build.mjs my-game --publish`. Then put `demos/my-game/index.html`,
`dist/my-game.wasm`, `dist/menu.wasm`, `host` and `assets` there, in the same places relative to each other.

## 2. Your computer, over Wi-Fi

This is for work in progress. Saved changes appear in the headset.

1. Put the computer and the headset on the same Wi-Fi network.
2. Run `node tools/dev.mjs my-game --wifi`. If the computer asks whether Node may accept connections,
   allow it.
3. Open the address it prints in the headset's browser. It starts with `https://`.
4. The browser says that the connection is not private. Choose **Advanced**, then **Proceed**. The
   computer made its own certificate, and
   [this is why](AGENTS-IN-WORLD.md#why-the-browser-warns).
5. Type the code and choose the experience. The headset is remembered for 60 days.

If the page doesn't load, check the network first. Guest networks and many offices stop devices from
reaching each other.

## Then

Press **Enter VR** or **Enter AR**. A button is missing when the browser says it can't do that, or
when the experience doesn't ask for it. The browser may ask for permission to track your hands or
your room. If you say no to hands, use controllers.

To go to another world, change the picture or leave, press **☰** on the left controller. With bare hands, or
if the browser doesn't report that button, turn the inside of your left wrist to your face, or the back of the
hand with the left controller, and press the drop that comes out with your other hand. Holding the left stick
in works too. **All worlds** shows them by what you came for: Play, Wander or Make. Press a picture to go straight
there, or **Go to the hall** under them. You don't leave VR for either.

**Real world** shows you your own room, with the menu still there, and the world waits for you. The headset may
show the browser for a moment on the way, and may ask to use its cameras the first time. **Leave VR** ends it and
goes back to the browser.

## Each headset

| | Browser | VR | AR | Input to expect |
| --- | --- | --- | --- | --- |
| **Quest 3** | Meta Quest Browser | Yes | Yes, through cameras | Controllers or hands |
| **Quest 2** | Meta Quest Browser | Yes | Yes, through grey cameras | Controllers or hands |
| **Original Quest** | Meta Quest Browser, an old version | Expected | Not expected | Controllers |
| **Galaxy XR** | Chrome | Yes | Yes, through cameras | Hands, or controllers if you have them |
| **XREAL Aura** | Chrome | Yes | Yes, through clear lenses | Hands, and the touchpad on its puck |

"Yes" means that the browser's maker offers it. It doesn't mean that this engine has been seen
working there.

**Quest 2** has the slowest graphics chip that the engine is tuned for. Try new work on it first if
you have one.

**Original Quest** no longer gets updates, so its browser stays as it is. Everything optional is
switched off when it is missing. If a page fails there, that is worth reporting, but nothing is held
back to support it.

**Galaxy XR and XREAL Aura** run Android XR. Chrome there takes hands as its usual input, and asks
for "3D mapping and camera tracking" before any session.
[Google's list of what it supports](https://developer.android.com/develop/xr/web) has no plane
detection. Without it, an experience can't find your real table. The `ar` template then puts a ring
in the air, and you can plant flowers inside it.

**XREAL Aura** adds light to what you see through the lenses. Black is invisible and nothing can cast
a shadow. The view is also narrower. Keep what matters in the middle, and bright.

## What has been tried

| | Status |
| --- | --- |
| Flat page in Chrome on a Mac, with a mouse | Tested |
| Entering VR and AR with controllers and with hands | Tested with an emulated Quest 3 |
| A display that adds light, as in XREAL Aura | Input and blend mode tested with an emulator; not how it looks |
| The Wi-Fi server, pairing and live changes | Tested with a browser on the same computer |
| Accepting the certificate in a headset's browser, then entering VR | Works on a Quest 3 |
| Drawing in VR on a Quest 3 | Was black at first. [tests/headset](../tests/headset/check.js) found why, and it is fixed |
| Frame rate, comfort, tracking and sound in any headset | Not tried |
| Original Quest | Not tried, not even with an emulator |

If you try one, please [open an issue](https://github.com/nearbycoder/blood-xr/issues) with the
headset, the browser's version and what happened.
