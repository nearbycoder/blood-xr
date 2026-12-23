# Agents in your world

Connect your own agent to a running experience and talk to it from inside the headset. It can see the world, change it while you stand in it, and rewrite the code behind it. The headset session never ends for any of this.

The agent and its model are yours. Blood XR runs a local [MCP](https://modelcontextprotocol.io) server for it, holds no API keys and calls no model provider.

## Start, over Wi-Fi

You need Node (this was tested on 26) and the `blood` compiler. The computer and the headset must be on the same network.

**1. Give your agent the server.** For Claude Code:

```sh
claude mcp add blood-xr -- node /path/to/blood-xr/tools/live/mcp.mjs --wifi
```

Most other agents take this in their MCP settings:

```json
{ "mcpServers": { "blood-xr": { "command": "node", "args": ["/path/to/blood-xr/tools/live/mcp.mjs", "--wifi"] } } }
```

**2. Ask the agent how to connect.** It answers with an address such as `https://192.168.1.20:8443` and a six-digit code.

**3. Open the address in the headset's browser.** The first time, the browser warns that the connection is not private. Choose **Advanced**, then **Proceed**. The next section says why.

**4. Type the code** and pick an experience. The headset stays paired, so you don't need a code next time.

**5. Enter VR and talk.** Tell the agent something like "listen to what I say in the headset". Hold **Y** on the left controller while you speak. "Make this one bigger" works, because the agent gets what you point at along with your words.

Your computer's firewall may ask whether Node may accept connections. It has to.

To use a headset without an agent, run `node tools/serve.mjs --wifi`. It prints the address and code, and every file you save appears in the headset.

### Why the browser warns

WebXR only works on a secure page, and a browser trusts a certificate only when a public authority vouches for it. No authority can vouch for an address on your home network, so the server makes its own certificate. The connection is encrypted, but the browser can't tell whose certificate it is. That is what the warning says.

- The certificate is kept in `~/.blood-xr/live`, readable only by you, and is reused so that a browser that remembers your choice doesn't ask again.
- A new address needs a new certificate, so expect the warning again after your router gives the computer another address.
- A warning at any other time is worth a pause: someone on the network could be posing as your computer. Check that the address is yours before you go on.
- Nothing is added to your system's list of trusted certificates.

### Several headsets

Pair each one with its own code. They get names such as "Quest 3", and `live_status` lists them. The agent changes the most recently used one unless it names another or says `"all"`. New code goes to every headset that runs the experience.

### Losing the connection

The world lives in the headset, so it carries on without the computer. The page reconnects by itself after sleep, a Wi-Fi drop or a restart of the server. It then fetches any build it missed and sends what you said in the meantime.

### Away from home

- **Tailscale**, or another private network, puts the headset and the computer on one network wherever they are. Open the computer's address on that network, on the same port. These addresses (100.64.0.0/10) count as local here.
- **The published site** works anywhere, with a real certificate and no warning, but nothing can be edited there.

There is no public tunnel. This server can rewrite source code, so it should not be on the internet.

## What the agent can do

| Tool | What it does |
| --- | --- |
| `live_status` | Lists connected devices, and gives an address and a code for another |
| `world_describe` | Summarises the world in a few kilobytes, however big it is |
| `world_list`, `world_get` | Find entities by name, distance, mesh or material, and read them |
| `world_pointing` | Where you are, what you look at and what each hand points at |
| `world_edit` | Changes, adds and removes things, materials, light and sky |
| `world_undo` | Takes edits back, or puts them back again |
| `world_screenshot` | A picture of what you see |
| `experience_tools`, `experience_call` | Verbs the experience offers, such as starting a wave |
| `source_read`, `source_write`, `rebuild` | The experience's own files, and new code in the running world |
| `frame_stats` | Frame times, what is drawn, and recent errors |
| `wait_for_user`, `say` | The conversation |

Edits are instant, and a group of them is one undo step. They last until the page closes. To keep a change, the agent writes it into the source.

A page can't see through the headset's cameras. In AR, a screenshot shows the virtual things without the room.

### New code in a running world

When a `.blood` file is saved, by you or the agent, the experience is rebuilt and swapped in between two frames:

- What happened since the start is kept: things that moved, live edits, where you walked to, loaded files and music.
- A value that the new code itself changed takes the new code's value. That is the change you wanted to see.
- Code that doesn't compile changes nothing. The agent gets the compiler's message, and the page shows it.
- Code that stops with an error in its first 120 frames is put aside, and the old code carries on where it was.
- Undo history starts afresh.

On an Apple M5 Max with headless Chrome on the same machine, `demos/hello` went from a saved file to a drawn frame in 0.63 to 0.78 seconds over 12 saves. Nearly all of it is compiling; the swap takes about 4 ms. A headset adds the Wi-Fi download, and that has not been measured.

## Talking

Every experience has a panel for this in the headset, and a small console on its page.

| | Controllers | Hands |
| --- | --- | --- |
| Talk | Hold **Y** | Turn a palm to your face, and hold **Hold to talk** on the small panel beside it |
| Open the panel | Tap **Y** | Press **Open** on the small panel |

Buttons work with a fingertip, a pinch or a ray. The panel shows what was said, what the agent changed, with **Undo** and **Redo**, and why a build failed. Yellow corners mark what "this" means. It stands to the left of what you look at and follows when you turn away.

You hear a rising beep when it starts to listen and a falling one when it stops. It never listens at any other time. Typing on the page always works.

- **Allow the microphone once on the page before you enter VR.** The browser's question can't be answered from inside.
- **Speech may leave your device.** Many browsers send the sound to their maker to turn it into text. Where the browser can do it on the device, that is used.
- Answers are read aloud in the headset. The page shows them too.
- Speech recognition depends on the browser. Meta added it to Quest Browser in version 158. Without it, the panel says so and offers buttons instead: bigger, smaller, take it away, yes, no, and the experience's own verbs. On the page you can type.

The panel has a world and an instance of its own, so it stays out of the way:

- The agent doesn't find it, and it is left out of snapshots, undo and the agent's screenshots. `frame_stats` counts it apart, as `panel`.
- A hand on the panel is hidden from the experience until it leaves. A hand that already holds something isn't taken.
- It outlives new code. When an experience keeps stopping, its last picture stays and you can still ask for a fix.
- It uses the last 6 of the 64 materials. An experience with more than 58 has no panel.
- A thing nearer than the panel hides it, as it would anything else.

It has been tried in an emulated headset only. Closed, it adds about 1.4 µs to a frame, and open about 14 µs, measured in Node on an Apple M5 Max without drawing. Finding what you point at takes longer in a big world: 0.8 ms with 5,000 things, at most 8 times a second and only while the panel is out.

`app.live` is an `EventTarget` with everything the panel and the console are made from, including which agent is connected, stopping it, and asking you for permission. See `host/live/index.js`.

## Give your experience its own verbs

Declare them in `game.blood`, and answer them in `tool`:

```blood
pub const TOOLS: str = r#"[{
    "name": "spin",
    "description": "Set how fast the ring of cubes turns. 1 is the usual speed, 0 stops it.",
    "params": {"type": "object", "properties": {"speed": {"type": "number"}}, "required": ["speed"]}
}]"#

pub fn tool(mut g: Game, mut w: bxr.World, name: str, args: str) -> str {
    if name == "spin" {
        g.spin = bxr.live.number_arg(args, "speed") ?? return "\"speed\" is a number."
        return "The ring turns at ${g.spin}."
    }
    if name == "@save" { return "{\"spin\":${g.spin}}" }
    if name == "@load" { g.spin = bxr.live.number_arg(args, "spin") ?? g.spin; return "loaded" }
    ""
}
```

- With nothing to offer, use `TOOLS = "[]"` and return `""`.
- The world survives new code by itself, but your `Game` struct starts afresh. Return what matters from `@save`, and read it back in `@load`.
- Name the things people will talk about with `w.set_name(e, "lamp")`. Names also match things up between old and new code, where the order they are spawned in can change.
- The package needs `bxr.live` among its `deps`. Copy `exports.blood` from `demos/hello` and change its namespace.

## Publishing

`node tools/live/publish.mjs hello` builds without the live-editing exports: 89 KB instead of 742 KB for `demos/hello`. The page needs no change. It loads `host/live` only when the server that sent it added a mark to it, and only the live server does that.

## Security

The live server can change source code on your computer, so it assumes that strangers share your Wi-Fi.

- **Without `--wifi`** it listens only on this computer. With it, it answers only private addresses.
- **An unpaired device gets the pairing page and nothing else.** A code works once and lasts 5 minutes. Five wrong tries end it, and 20 wrong tries from anywhere close pairing for 10 minutes.
- **A paired device holds a random token** in a cookie that scripts can't read. Only its hash is kept on the computer. It lasts 60 days.
- **`--forget` unpairs every device.** Start the server with it once if a headset is lost or lent out.
- **Other websites can't reach it.** Requests must name an address of this computer, and sockets and pairing must come from the server's own pages.
- **No request over the network can read or write source, or start a build.** Only the agent can, through its own process, and only inside one experience's folder. Paths that lead out, hidden files and symbolic links are refused.
- **A paired device can speak to your agent.** Pair only devices whose users you trust with that.
- **Text from a world is marked as untrusted** in what the agent reads, because names and logs may come from someone else. The mark helps, but no mark can stop every trick. Keep your agent's own permission prompts on.

## Over USB

Wi-Fi is the way this is meant to be used. If you have a cable in and developer mode on, `adb reverse tcp:8091 tcp:8091` makes the server without `--wifi` available at `http://localhost:8091` in the headset, with no certificate warning.
