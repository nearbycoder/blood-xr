# From web page to installed app

How the same experiences become apps for Quest and Android XR. Sources were read on 23 December
2026 and are linked where they are used. Nothing here has been run on a headset.

## What to do

1. **Quest: package the web page.** Meta's own tool turns an installable page into an APK that opens
   straight into VR. It needs the site online and no change to the engine. Most of the work is
   signing and store pages.
2. **Android XR: stay in Chrome until one test is done.** We found nothing that says a packaged page
   may start WebXR there. The test below settles it.
3. **Build the native host when there is a reason to.** Reasons: a store that refuses the packaged
   page, a speed limit that the browser causes, or a headset feature that WebXR lacks. The hard
   question, whether the experiences run unchanged outside a browser, is already answered: yes.

## The choices

| | Packaged page, Quest | Packaged page, Android XR | Native host |
|---|---|---|---|
| What runs | Our WebAssembly in Meta's browser | Our WebAssembly in Chrome | Our code compiled for arm64, and OpenXR |
| Opens in VR | [Yes, documented][meta-webxr] | Not documented | Yes |
| New code | None in the engine | None in the engine | Session, input, renderer, sound, files |
| Updates | With the website | With the website | A new APK each time |
| Needs our site | [Yes: public HTTPS][meta-pack] | Yes | No |
| Needs in the APK | Tool's output | Tool's output | One library per experience, about 0.2 to 0.6 MB |
| Main risk | Limits of the browser | May open as a flat window | By far the most work, and two platforms to test |

## Packaged page on Quest

Meta's fork of Bubblewrap reads a page's manifest and writes an Android project. Its instructions
were [checked with version 1.24.1][meta-pack]:

```sh
npx @meta-quest/bubblewrap-cli@1.24.1 init --manifest=https://bloodxr.com/demos/hello/app.webmanifest --metaquest
```

- Choose `immersive`. The page then calls `requestSession` as soon as it has loaded, because
  ["clicking the PWA app icon is considered user action"][meta-webxr]. Our page waits for a button
  today, so it needs a start mode for this. Meta says to look for the Digital Goods service first, to
  tell the app from an ordinary tab.
- `host/pwa/build.mjs` already writes the manifest and the offline worker.
- The site has to serve `/.well-known/assetlinks.json` with the fingerprint of the signing key.
  ["An immersive PWA does not launch if this verification fails."][meta-pack] It must be at the root of
  the domain, so it works on bloodxr.com and not on a project's github.io address. The Pages workflow
  keeps `.well-known`, which GitHub's upload step leaves out unless told.
- Target Android API 34. The tool's output has to be [edited for that][meta-pack], and the store
  [accepts nothing else for VR apps][meta-manifest]. API 32 is the recommended minimum.
- The signing key is the app's identity for good. Its owner has to make it and keep it; it must never be
  in this repository.

## Packaged page on Android XR

Chrome there [supports WebXR with hands, hit tests, anchors and depth][axr-web], so the website works
as a website. Google's page doesn't mention packaged pages at all. Play's Android XR track wants
[`android.software.xr.api.spatial` or `android.software.xr.api.openxr`][axr-publish] in the
manifest, and the packaging tool doesn't add either.

**The test:** package `hello` with ordinary Bubblewrap, install it on an Android XR device or its
emulator, and press the page's VR button. If a session starts, this column becomes the cheap way to
ship on Android XR too.

XREAL Aura is a pair of wired glasses. Its display adds light, so
["pure black renders as transparent"][axr-devices]. The engine already has an additive mode for that,
and any route has to use it.

## Native host

An experience only ever sees the numbers in `engine/abi/abi.blood`. The browser is one host for
them. `native/` holds another, small enough to prove the point:

```sh
node native/check.mjs hello             # WebAssembly against a native build on this computer
node native/check.mjs hello --android   # and on the device or emulator that adb sees
```

It plays 300 recorded frames of head and hand input and compares every instance, draw, view and mesh.

| | Same as WebAssembly, bit for bit | Library | APK with the test host |
|---|---|---|---|
| hello | yes | 187 KB | 246 KB |
| bench-world | yes | 308 KB | 361 KB |
| murmuration | yes | 427 KB | 492 KB |
| workbench, with physics | yes | 579 KB | 640 KB |

Checked on an Apple M5 Max and on the Android 16 arm64 emulator on the same laptop, both as a command
and as an installed APK. The APK has no Java and is made without Gradle. Its libraries are aligned to
16 KB pages, which [Play requires][pages]. It draws nothing: that is the part still to build. No speed
was measured, because an emulator says nothing about a headset.

### What is left to build

| Part | In the browser today | Native |
|---|---|---|
| Session, frame timing, views | `host/xr/session.js` | OpenXR |
| Hands and controllers | `host/xr/input.js`, `profiles.js` | OpenXR actions and [`XR_EXT_hand_tracking`][axr-ext] |
| Drawing | `host/gl`, `host/gpu` | OpenGL ES or Vulkan |
| Sound | `host/audio`, Web Audio | AAudio, and our own placing of sounds in space |
| Models, textures, songs, saves | `host/assets`, the browser's decoders | Our own decoders and files |

Sound costs more than it looks: the browser does the head-related filtering and decodes the music.

**Language.** The test host is C because it is 180 lines and has to call Android. Blood can
declare C functions too (`blood guide ffi`), so the real host can be Blood with a thin C start. That
has not been tried against OpenXR.

**Drawing: start with OpenGL ES.** Our WebGL2 shaders are already in its language, so the first
picture comes soonest, and [Android XR lists it][axr-ext]. It is not the end point. Meta calls it
["legacy"][meta-gl] and gives new features only to Vulkan. Move to Vulkan once the host works, using
the WebGPU renderer as the model.

**One host, two manifests.**

| | Quest | Android XR |
|---|---|---|
| Loader | [Khronos loader, 1.0.34 or later][meta-xr] | Khronos loader, and [`libopenxr.google.so`][axr-start] named in the manifest |
| Start | `IMMERSIVE_HMD` and [`com.oculus.intent.category.VR`][meta-manifest] | `IMMERSIVE_HMD` and [`XR_ACTIVITY_START_MODE_FULL_SPACE_UNMANAGED`][axr-start] |
| Declares | [Head tracking, and the headsets supported][meta-manifest] | [`android.software.xr.api.openxr`][axr-start], required |
| Hands | Meta's hand tracking permission (not checked) | [`android.permission.HAND_TRACKING`][axr-start], asked for while running |
| Room behind | `XR_FB_passthrough` (not checked) | The alpha-blend or additive mode |
| OpenXR | ["1.0 adopters"][meta-xr] | [1.1][axr-ext] |

Order of work: an empty session that clears to a colour on both headsets; `hello` with OpenGL ES;
hands and controllers; sound; files and saves; then Vulkan and foveation. Stop after the first step
and look again if the two headsets differ more than this table says.

### A compiler fault on the way

Blood 0.0.19 calls LLVM's rotate instructions without declaring them. The clang in Android NDK r27
rejects that. `native/cc-android.sh` adds the declaration. Clang 22 accepts the code as it is, and
NDK r28 should, but that wasn't tried.

## Not known

- Whether a packaged page can start WebXR on Android XR, or on XREAL Aura.
- How fast any of this is on a headset, and whether native is faster by enough to matter.
- Whether Meta's store has rules of its own for packaged pages. We found none written down.
- Whether one APK can go to both stores. We found no example, and the table above assumes two.
- Whether the Quest browser keeps WebGPU and layers on inside a packaged page.
- What Quest wants for 16 KB pages. We align to them anyway.

## Not done

- Nothing was installed. The Android tools were ones already on the computer, from Unity: NDK r27c,
  SDK 36, a JDK and the emulator.
- The Android XR emulator image, the Meta XR simulator and the OpenXR loader were not downloaded. The
  first is what to get next: it can run the packaged-page test without a headset.
- Bubblewrap was not run. It needs the site online and a signing key.

[meta-webxr]: https://developers.meta.com/horizon/documentation/web/pwa-webxr/
[meta-pack]: https://developers.meta.com/horizon/documentation/web/pwa-packaging/
[meta-manifest]: https://developers.meta.com/horizon/resources/publish-mobile-manifest/
[meta-xr]: https://developers.meta.com/horizon/documentation/native/android/mobile-openxr
[meta-gl]: https://developers.meta.com/horizon/documentation/native/android/os-vulkan-opengl/
[axr-web]: https://developer.android.com/develop/xr/web
[axr-publish]: https://developer.android.com/develop/xr/package-and-distribute
[axr-devices]: https://developer.android.com/develop/xr/devices
[axr-start]: https://developer.android.com/develop/xr/openxr/get-started
[axr-ext]: https://developer.android.com/develop/xr/openxr/extensions
[pages]: https://developer.android.com/guide/practices/page-sizes
