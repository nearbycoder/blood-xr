<img src="assets/icon.svg" width="64" height="64" alt="">

# Blood XR

An engine for 3D games and sites that run in the browser on Meta Quest and Android XR headsets. It
is written in [Blood](https://blood-lang.org). The same page also works without a headset, with a
mouse, a finger or a keyboard.

![A fairground stall: a thrown ball knocks blocks off a shelf](docs/images/stall.jpg)

This is the `game` template, a few seconds after `node tools/new.mjs`.

- **Small.** An experience is one WebAssembly file, from about 190 KB (80 KB compressed), and plain
  JavaScript modules around it. There are no other dependencies.
- **Controllers, hands, mouse and touch** through one set of calls.
- **Included:** physics, grabbing and throwing, panels and text, animation, spatial sound, and
  [what most games need](docs/PLAY.md): menus, pauses, scores, sparks, and hits that are felt.
- **Edit while you are inside.** Saved code appears in the running world, and
  [your AI agent](docs/AGENTS-IN-WORLD.md) can change things while you stand there.

## Quick start

You need three things:

| | macOS 15 or later, Apple silicon | Linux, x86-64 or arm64 |
| --- | --- | --- |
| [Node](https://nodejs.org) | `brew install node` | Your package manager, or nodejs.org |
| Clang 19 or later | `xcode-select --install` | `sudo apt install clang-19` |
| `wasm-ld`, which is part of LLD | `brew install lld` | `sudo apt install lld-19` |

This project pins Blood 0.0.28 in `workspace.blood`. If you already use Blood, run
`blood toolchain install 0.0.28`. For a first install, run these commands.

```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.28/tools/install/install.sh
sh install.sh --version 0.0.28
export PATH="$HOME/.blood/bin:$PATH"
```

Make something:

```sh
git clone https://github.com/nearbycoder/blood-xr
cd blood-xr
node tools/new.mjs my-game
node tools/dev.mjs my-game
```

Your browser opens the game. Change `demos/my-game/game.blood`, save, and look at the page again.
For a headset on the same Wi-Fi, add `--wifi` to the last command.

`--template` chooses what to start from: `game`, `site`, `ar` or `empty`.

**Next:** [Your first experience](docs/GUIDE.md) takes about ten minutes to read.

## Status

Early. The interfaces will change.

- Tested in Chrome on a Mac, on flat pages and with an emulated headset. It has also been used on one Quest 3,
  where frame rates haven't been measured.
- **Only just run on a real headset,** a Quest 3. [HEADSETS.md](docs/HEADSETS.md) lists what is known about each.
- The tools were tested on macOS with Node 26. They have not been tried on Linux.
- An app version, without a browser, is planned.

## More

- [Your first experience](docs/GUIDE.md)
- [Opening a build on a headset](docs/HEADSETS.md)
- [Putting an experience on a page](docs/EMBED.md)
- [Agents in your world](docs/AGENTS-IN-WORLD.md)
- [Changing things in a world by hand](docs/CHANGING.md)
- [Making worlds of your own](docs/WORLDS.md)
- [Tools for making a world](docs/TOOLS.md): what it costs to draw, to download and to hear
- [Architecture](docs/ARCHITECTURE.md): the interfaces and the rules for speed
- `npm install`, then `npm test` and `npm run e2e`, run the tests. The second needs Chrome.

[MIT license](LICENSE)
