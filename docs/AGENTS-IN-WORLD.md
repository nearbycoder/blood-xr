# Agents in your world

Talk to your own agent from inside a running experience. It can see the world, change it while you stand in it, and rewrite the code behind it. The headset session never ends for any of this.

The agent and its model are yours. Blood XR starts the app you already have, or lets it connect, and offers it tools over [MCP](https://modelcontextprotocol.io). It holds no API keys, shows no sign-in and calls no model provider.

There are two ways:

| | Blood XR starts the agent | You start the agent |
| --- | --- | --- |
| Command | `node tools/live/serve.mjs --wifi --agent codex` | `node tools/live/connect.mjs codex`, once |
| What you say | Each thing is one turn | The agent waits in a loop, which you ask it to keep up |
| What it costs | Only what you say | Also the waiting: each round of the loop is a request to the model |
| Permission | On the page, in the headset or in the terminal | In the agent's own window |
| Works with | The apps below, and any that speaks the Agent Client Protocol | Any agent that takes MCP servers |

## Start, over Wi-Fi

You need Node (this was tested on 26) and the `blood` compiler. The computer and the headset must be on the same network.

**1. See which agents you have.**

```sh
node tools/live/serve.mjs --agents
```

It lists each app, its version, and whether it says it is signed in. If one isn't, sign in with its own command, which the list names.

**2. Start the server with one of them.**

```sh
node tools/live/serve.mjs --wifi --agent claude
```

It prints an address such as `https://192.168.1.20:8443` and a six-digit code. `--agent ask` lets you choose on the page or in the headset instead.

**3. Open the address in the headset's browser.** The first time, the browser warns that the connection is not private. Choose **Advanced**, then **Proceed**. The next section says why.

**4. Type the code** and pick an experience. The headset stays paired, so you don't need a code next time.

**5. Enter VR and talk.** Hold **Y** on the left controller while you speak. "Put a hat on this one" works, because the agent gets what you point at along with your words.

Your computer's firewall may ask whether Node may accept connections. It has to.

Without `--agent`, the same command is a plain server for a headset: every file you save appears in it. Without `--wifi`, it prints a link that works on this computer only.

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
- **The published site** works anywhere, with a real certificate and no warning. There are no agents there, but anyone can [change things by hand](CHANGING.md) for themselves.

There is no public tunnel. This server can rewrite source code, so it should not be on the internet.

## The agents

| `--agent` | App | How it is driven | Whose plan or key it uses |
| --- | --- | --- | --- |
| `claude` | Claude Code | `claude -p` with JSON messages, one process a turn, started ahead of time | The one you signed in to Claude Code with |
| `codex` | Codex | `codex app-server` | The ChatGPT plan or key you signed in to Codex with |
| `agy` | Antigravity | `agy acp` | Your Google account, or a Gemini key |
| `opencode` | OpenCode | `opencode acp` | The provider you connected in OpenCode |
| `cursor` | Cursor | `cursor-agent acp` | Your Cursor account |
| `grok` | Grok | `grok agent stdio` | Your Grok account |
| `pi` | Pi | `pi --mode rpc` | The provider you connected in Pi |

`acp` is the [Agent Client Protocol](https://agentclientprotocol.com). Any other app that speaks it works by its command:

```sh
node tools/live/serve.mjs --wifi --agent-command "my-agent acp"
```

### The model

The page and the panel show which model answers. The names come from the app itself, so a new model appears when your app has it. Until you choose, the app uses its own default.

- **On the page:** the two menus under the agent's name.
- **In the headset:** open the panel and press the button with the model's name.
- **By asking the agent:** "What model are you?", "Switch to Sonnet", "Think less". The next thing you say goes to the new one.
- **When starting the server:** `--agent-model` and `--agent-effort`, by the app's own names, for the app you name there.

The conversation goes on with the new model, and a turn that is running ends with the old one. The choice is kept by app in `~/.blood-xr/live/models.json`, and the app's own settings are left alone. With Claude Code, `opus`, `sonnet`, `haiku` and `fable` mean the newest of each. A lower effort answers sooner.

Efforts that go on by themselves or hand work to other agents, such as Codex's `ultra` and `persistent`, are left out: here only you start a turn.

The app is opened as soon as you choose it, and asks nothing of a model until you speak. On 23 December 2026, on an M5 Max, that brought the first word of a one-word answer from Claude Code from 1.7 to 1.1 seconds with Opus 5.6, and from 1.1 to 0.6 with Sonnet 5.6 (four answers each).

**Models grow while they are written.** Claude Code passes on what the model writes as it writes it, so each part of a [model](MODELS.md) is made as soon as its description is complete. When the call itself comes it takes that draft over, so undo takes away all of it in one step, and a draft that nothing came of goes away with the turn. With the other apps a model appears call by call. On 23 December 2026, on an M5 Max with Opus 5.6, "Build a detailed sports car in front of me" was finished after 4.4 seconds, because it began from a whole one. A motor yacht, which had to be thought of, showed its first part after 7.0 seconds and its last after 62, with never more than 9 seconds between two of them (one try each, the yacht at low effort).

**What has been tried.** On 23 December 2026, on a Mac, in Chrome, each of these was asked to make a cube green and then to run `echo hi`:

| App | Result |
| --- | --- |
| Claude Code 2.1.355, Codex 0.179.0, OpenCode 2.4.4, Pi 1.11.0 | Both worked, and the command waited for a yes |
| Antigravity 1.6.3 | The command worked. The cube was refused, because its request for our tool came in a form that wasn't recognised. That is mended and tested against a copy of the request, but not yet with the app again |
| Cursor 2026.12.15 | Stopped before the first turn: it wants you to trust the folder. Run `cursor-agent` in the folder once and answer |
| Grok 1.0.98 | Not signed in on that computer, so only its start was tried |

After those runs, OpenCode and Claude Code were given fewer tools. That was checked with the real apps and a stand-in for the model. Windows has not been tried.

### How it is kept quick

Everything you say goes to the agent, and there are no fixed sentences besides "stop" and "new conversation". What takes time is each question the agent has to ask before it can act, so it gets the answers along with your words:

- **What you point at,** with its size, its material and how many others share it.
- **What is in the world,** and the experience's own tools. Told once, and again after a new build.
- **The code.** A small world's code is sent whole. Of a bigger one it gets a map of every file, and the few functions whose words are most like yours. Sent again only when it has changed.

It is asked to do what it can in one call, and to give its answer with that call, so you hear the answer the moment the change has worked. `tools/live/context.mjs` gathers all this, in a few milliseconds.

`node tools/live/time-agent.mjs` measures it with your own app and plan. In `demos/hello`, on an M5 Max that was busy with other work, on 23 December 2026, one run each, in seconds from the end of the sentence until the change was there and the answer began:

| | Opus 5.6 before | Opus 5.6 | Sonnet 5.6, low effort |
| --- | --- | --- | --- |
| "Make this cube blue" | 1.8, answer 3.3 | 2.1 | 1.7 |
| "Make this floor dark green" | 1.7, answer 3.3 | 1.9 | 1.1 |
| "Put a little top hat on this one" | 6.9, answer 9.0 | 6.5 | 5.9 |
| "Make the ring turn faster" | 3.6, answer 5.7 | 1.9 | 1.2 |
| "Make it night" | 2.3, answer 4.1 | 2.9 | 1.7 |
| "Make all the cubes bob up and down" (new code) | answer 19.5 | 14.5 | 15.9 |

Turning a short spoken sentence into words took 0.2 seconds more, on the same computer.

### While it works

- Each thing it does is a line of its own in the conversation, with a clock while it works, and its last words are read to you. [More on that](#the-conversation).
- **Stop** ends the turn. So does saying "stop".
- You can always say something else. See [Long work](#long-work).
- The conversation goes on after a restart. Say "new conversation" for a fresh one. A fresh one also begins when an update has changed what the agent is told, or it would go on in its old ways. The app keeps the conversation for itself, and Blood XR keeps its id, in `~/.blood-xr/live/agents.json`, and what you see of it.
- If the app is missing, too old, not signed in, at a limit or crashed, you are told which and what to do. At a limit it stops. It never tries another account or another app.

### Long work

You never wait for something that takes long.

- What takes more than about 15 seconds, the agent hands over: a second session of the same app does it in the background, and the conversation goes straight on. It decides that itself.
- If it didn't, and you say something while it works, what it was doing moves to the background as it is, and you are answered by a session that stood ready. It was told the last things that were said.
- The agent you talk to always knows what goes on there. So "make it red as well", "stop that" and "how far are you?" reach the right work. A finished job can be gone on with, or taken out of the code again.
- Up to three jobs go on at the same time. Two can be handed over at once, and one more can move there. Others wait for their turn. An app that can't run twice says so, and then what you say waits, as many as ten things.

A job changes files in a copy of the project, in `~/.blood-xr/live/jobs`, with everything that is on the disk, whether git knows of it or not. The world you are in stays as it is until there is something to see. You see the work grow: a first good version, then a few further steps, each with a sentence about what is new. When nothing new has come for five minutes, the server asks the job for what it has. For every step, and at the end:

1. What changed in the project meanwhile, by you or another job, is merged into the copy, line by line. Where both changed the same lines, the job sees both and puts it right.
2. The copy is compiled. If that fails, the job goes on.
3. Only then are the changed files written into the project, all in one go, and the running world takes the new code with its state. If the new code fails there, the files go back to how they were before that step, and the job goes on.

New code never comes in the middle of a round. If the world says that one is going on, the job asks once whether it should go in now or after it, and otherwise goes in by itself when the round is over. A world of your own can say so too, with [`@busy`](#give-your-experience-its-own-verbs).

**Take back** in the list takes back every step of a job at once, also of one that you stopped halfway, and leaves what you changed meanwhile.

**1 going on**, on the panel and in the console of the page, opens the list of jobs: what each is doing and for how long, all its steps, and **Stop**, **Take back** or **Put it in**. What has ended stays on the list, up to eight.

A job says one sentence when it is finished. If you are in another world, or the headset lies on the table, it waits until you are back, and so does a request for permission.

A job can also build in the world itself, such as a large model. Those steps are its own. **Undo** always passes over them, also when the job is done. Taking the job back in the list takes back all of them, as long as no later change stands on them and no new code has come in since.

Builds and commands of a job run at a low priority. A job asks for what it may do like any other turn, and if the conversation it comes from had read the web, it counts as having read it too. After a restart of the server it goes on where it was, as far as its app can.

On this project the copy takes half a second and next to no room on a Mac, whose disk shares files between copies. Elsewhere it is about 100 MB for each job, until it has ended.

### What it may do

It runs in the project folder, with its own permission questions on. Blood XR never passes a flag that turns them off.

- **Allowed:** the tools in the next section, which includes editing the experience's own `.blood` files.
- **Asked each time:** what the app asks about, such as commands, other files and the internet, and changes to files that run in the page, such as `index.html`. You see the real text. A yes is for that one request.
- **Or approve everything.** Tick **Approve everything** on the page, choose it under **Commands** in the headset, where the panel says so for as long as it is on, or start the server with `--allow-all`. Then the agent runs commands and changes files on your computer without a question, for anyone whose device is paired, and also when words in a world mislead it. The terminal lists what it did. After the agent has read something from the web, you are [asked once](#what-a-page-can-make-an-agent-do) whether that goes on. It is off until you turn it on, and is remembered on this computer. Asking the agent to ask you first turns it off again. The agent can't turn it on, because words in a world could have talked it into that. The app itself still runs with its questions on; Blood XR answers them.
- **Refusing** is also what happens when you close the panel, don't answer for 5 minutes, or lose the connection on the page you spoke from. The app is told no.

What an app does without asking is up to its makers, and differs. Codex can read files anywhere on the computer without a question, in a sandbox that can't write or use the internet. The others read at least the project freely. Your own settings for an app count too: rules there that allow something can mean it doesn't ask. For Claude Code and OpenCode, Blood XR adds rules for the session that ask again.

MCP servers that you set up in an app yourself stay on, except in Claude Code, which gets ours alone.

### Whether you may

This follows what each provider had published when it was read, on 23 December 2026. **It is not a guarantee, and not legal advice.** Terms change, and the provider decides.

| Provider | What its pages say |
| --- | --- |
| Anthropic | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): you may sign in to the unmodified Claude Code with your own subscription, for ordinary, individual use. Others may not offer a Claude sign-in or route requests through a plan for their users, and products should use API keys. Its [page on `claude -p`](https://code.claude.com/docs/en/headless) calls that the Agent SDK through the command line, which is why the line between the two is worth reading yourself |
| OpenAI | [App-server](https://learn.chatgpt.com/docs/app-server): local and open-source applications may keep using a Codex sign-in, though it recommends moving to Sign in with ChatGPT. It "has never been permitted for commercial or hosted services" |
| Google | [Terms](https://antigravity.google/terms) and [FAQ](https://antigravity.google/docs/faq): another interface may drive the unmodified app through the Agent Client Protocol. Using its sign-in in other software, changing the app, or sharing or reselling access is not allowed |
| Cursor | [Terms](https://cursor.com/terms-of-service): nothing about other clients was found in them. Renting out or reselling is not allowed. The app has its own `acp` command for this use |
| xAI | [Docs](https://docs.x.ai/build/overview): made for use "through the Agent Client Protocol (ACP) in other apps". Its [terms](https://x.ai/legal/terms-of-service) could not be read by the tool used here, so read them yourself |
| OpenCode | [Terms](https://opencode.ai/legal/terms-of-service): for your own use, with no reselling and no making your account or keys available to others. Models from other companies have their own terms |
| Pi | [Subscriptions](https://pi.dev/docs/latest/subscriptions): it signs in to several providers itself, and says to check each one's terms |

In short:

- Use your own accounts, on your own computer, for yourself.
- **A Claude plan can only be used through Claude Code itself.**
- **A Codex sign-in used this way is for local or open-source work,** and not for a commercial or hosted product.
- **For a commercial product, use API keys.** That is the clear choice with every provider.

## Connect an agent that you start

```sh
node tools/live/connect.mjs claude        # or codex, agy, pi, opencode, cursor, grok
node tools/live/connect.mjs claude --undo
```

It shows the app's own command that adds the server, and runs it after you say yes. OpenCode has no command to remove a server and Cursor has none to add one, so for those it says what to change. For any other name it prints settings to paste. `--local` leaves out Wi-Fi.

Then start the agent in this folder and tell it: "Start live editing for hello and wait for me." It answers with an address and a code. If it stops waiting, ask it to wait again; what you said in the meantime is kept.

## What the agent can do

| Tool | What it does |
| --- | --- |
| `live_status` | Lists connected devices, and gives an address and a code for another |
| `world_describe` | Summarises the world in a few kilobytes, however big it is |
| `world_list`, `world_get` | Find entities by name, distance, mesh or material, and read them |
| `world_pointing` | Where you are, what you look at and what each hand points at |
| `scene_plan` | Read an editable [room plan](WORKSHOP.md). Change it with `world_edit` and the `scene` operation. |
| `world_edit` | Changes, adds and removes things, materials, light and sky. Its `model` operation makes a detailed object from a description. See [models](MODELS.md) and [wear](WORKSHOP.md). `does` gives things [rules](WORLDS.md#things-that-do-something), such as a door that opens for whoever comes near |
| `model_keep` | Keeps a model: in the code of the experience for everyone, or in your own library on this computer, `~/.blood-xr/live/models`, for any world |
| `model_help` | The language for models, whole examples, and the ready parts with their parameters |
| `worlds` | [Worlds of your own](WORLDS.md): begins, saves, opens and lists them |
| `world_undo` | Takes edits back, or puts them back again |
| `world_screenshot` | A picture of what you see |
| `experience_tools`, `experience_call` | Verbs the experience offers, such as starting a wave |
| `source_read`, `source_write`, `rebuild` | The experience's own files, and new code in the running world. In a world of your own the first change gives it [code of its own](WORLDS.md#code-of-its-own), so the one it began from stays as it is |
| `background_start`, `background_job` | Hand over [long work](#long-work), and tell it something, stop it, look at it or take it back, for an agent that Blood XR starts |
| `frame_stats` | Frame times, what is drawn, and recent errors |
| `voice` | Another [voice](#the-voices) for its answers, a faster or slower one, or none |
| `wait_for_user`, `say` | The conversation, for an agent that you start |
| `browser` | Opens the [browser in the world](#bring-things-in-from-the-web), searches, goes somewhere, scrolls, goes back, closes |
| `browser_pluck` | Takes out the picture you point at and stands it in the world as a solid thing |
| `browser_find` | Finds a picture of something, makes a solid thing of it and stands it where you want it. Then swaps it for the next best |
| `browser_look` | What the page shows and says. After this the agent asks before anything outside the world |
| `agent_settings` | Its own model and effort, and asking you first, for an agent that Blood XR starts |

Edits are instant, and a group of them is one undo step. Your own browser remembers them for the next visit, for you alone, together with what you [change by hand](CHANGING.md). To make a change permanent for everyone, the agent writes it into the source when you ask.

A page can't see through the headset's cameras. In AR, a screenshot shows the virtual things without the room.

### New code in a running world

When a `.blood` file is saved, by you or the agent, the experience is rebuilt and swapped in between two frames:

- What happened since the start is kept: things that moved, live edits, where you walked to, loaded files and music.
- A value that the new code itself changed takes the new code's value. That is the change you wanted to see.
- When it isn't certain which new thing an old one is, the new code's value stands too. [Names help](CHANGING.md#when-the-worlds-code-changes).
- Code that doesn't compile changes nothing. The agent gets the compiler's message, and the page shows it.
- Code that stops with an error in its first 120 frames is put aside, and the old code carries on where it was.
- Undo and redo go on as before, for you and for each job, however many steps of a job come in between. Undoing leads to what the new code has there. A step of something that the new code hasn't got, or has decided anew, is dropped by itself, and the next undo says so.

On an Apple M5 Max with headless Chrome on the same machine, `demos/hello` went from a saved file to a drawn frame in 0.63 to 0.78 seconds over 12 saves. Nearly all of it is compiling; the swap takes about 4 ms. A headset adds the Wi-Fi download, and that has not been measured.

## Talking

Every experience has a panel for this in the headset, and a small console on its page.

| | Controllers | Hands |
| --- | --- | --- |
| Talk | Hold **Y** | Turn a palm to your face, and hold **Hold to talk** on the small panel beside it |
| Open the panel | Tap **Y** | Press **Open** on the small panel |
| Fold it away | Tap **Y** again, or **Fold** | **Fold** |
| Bring it from where you left it | Tap **Y** | **Bring it here** on the small panel |

**You don't need the panel to talk.** Without it, a caption low in view shows what was heard, what the agent is doing as soon as it starts, and then its answer. A long answer turns its pages by itself, or with **More**. It goes when you have had time to read it, and it never opens the panel.

Buttons work with a fingertip, a pinch or a ray. The panel shows what was said, what the agent changed, with **Undo** and **Redo**, and why a build failed. Yellow corners mark what "this" means.

### The conversation

The page and the panel show all of it, also after a reload and on another device you have paired. This is for an agent that Blood XR starts. With one that you start, each page shows what it has heard itself.

| To | In the headset | On the page |
| --- | --- | --- |
| Scroll | Pull the text with a ray, a pinch or a fingertip, and throw it to go far. Or the stick while you point at the panel, or the bar beside the text | The wheel, or the bar |
| Go to the end | **Latest**, which is there when you aren't, and lights up when something new came | **Latest** |
| See what a step did | Tap it. **Back** closes it | Click it |
| Choose how much to show | **Commands**, then **Show** | **Show** |
| Start afresh | **Commands**, then **New conversation**, or say it | **New conversation** |

It stays where you scrolled to while new lines come in below.

A step is one use of a tool, with a plain name such as "Changed the world", a few words about it, and how long it took or that it failed. Opened, it shows all that the tool was given and what came back: code as a difference, with what went in green and what came out red, edits one to a line, commands as they are, and the picture the agent looked at. A long text comes in parts as you scroll. The panel shows one picture for each step.

**Show** has three settings: **Only answers**, **Steps**, and **Everything**, which adds how the inside of each step begins. Each browser remembers its own.

The live server keeps the last 1,000 lines, with up to 8 MB of what was inside the steps. It writes them to `~/.blood-xr/live/conversations`, readable only by you, up to 1 MB for each app and project and without the pictures. **New conversation** deletes that file.

### Where the panel stands

- **It follows you**, to the left of what you look at. You can look around without it moving; it comes along once you have turned or walked away.
- **Pinned, it stays in the world**, however you walk, turn or teleport. Take it by the bar under it, put it anywhere and let go. **Unpin** has it follow again. [All the ways to move it](PANELS.md#what-people-do).
- **Folded**, it is one small button with the agent's name and what it is doing: working, answered, or in need of you. A question stays open while it is folded.
- **✗ closes it.** That is also a no to a question that is open.

A question you can't see, because the panel is closed or pinned somewhere else, is told on the small panel at your hand until you answer.

Each world remembers where its panel was, in the browser. One that was pinned is there when you come back, at the height of your eyes now. One that followed you comes back folded, and so does one that you would find yourself standing against.

You hear a rising beep when it starts to listen and a falling one when it stops. It never listens at any other time. Typing on the page always works.

- **Allow the microphone once on the page before you enter VR.** The browser's question can't be answered from inside.
- **Speech may leave your device.** Many browsers send the sound to their maker to turn it into text. Where the browser can do it on the device, that is used.
- Answers are read aloud in the headset, in a [voice you choose](#the-voices). The page shows them too.
- Speech recognition depends on the browser. Meta added it to Quest Browser in version 158. Without it, the panel says so and offers buttons instead: bigger, smaller, take it away, yes, no, and the experience's own verbs. On the page you can type.

The panel has a world and an instance of its own, so it stays out of the way:

- The agent doesn't find it, and it is left out of snapshots, undo and the agent's screenshots. `frame_stats` counts it apart, as `panel`.
- A hand on the panel is hidden from the experience until it leaves. A hand that already holds something isn't taken.
- It outlives new code. When an experience keeps stopping, its last picture stays and you can still ask for a fix.
- It uses the last 6 of the 128 materials. An experience with more than 122 has no panel.
- A thing nearer than the panel hides it, as it would anything else.

Closed, it adds about 1.4 µs to a frame. The caption adds 5 µs, the folded panel 4, and the open one 10, with 1,000 lines in it and also while it is scrolled. Inside a long step it is 16. While the floor moves under you and the panel is pinned it is 32, because it is then placed twice. That was measured in Node on an Apple M5 Max without drawing, as the quickest of 400 runs of 100 frames, because the computer was busy. Open, it is about 520 instances in 9 draws, and up to 800 inside a step. Moving it about has been tried in an emulated headset only. Finding what you point at takes longer in a big world: 0.8 ms with 5,000 things, at most 8 times a second and only while the panel is out.

`app.live` is an `EventTarget` with everything the panel and the console are made from, including which agent is connected, stopping it, and asking you for permission. See `host/live/index.js`.

### The voices

Your computer reads the answers, and the words never leave it. There are five voices:

| | |
| --- | --- |
| **Scarlet** | Warm, clear and natural. The one to begin with |
| **Graves** | Low, calm and natural |
| **Countess** | Slow and stately, from abroad, in a dark hall |
| **Marrow** | Very deep, with something lower underneath |
| **Droplet** | Small, quick and bright |

To choose one:

- **On the page:** **Voice**, then the menu. **Hear it** plays the voice, **Pace** sets how fast it speaks, and **Read answers aloud** turns it off.
- **In the headset:** open the panel and press the button with the voice's name. Each voice you press is heard at once.
- **By asking your agent,** in any words: "use a deeper voice", "speak faster", "just show me the answers". It has a tool for this.
- **When starting the server:** `--voice countess`. It counts for every headset until somebody chooses another.

Each paired device keeps its own choice, in `~/.blood-xr/live/voice.json`. Holding the talk button or saying "stop" silences an answer. A long one is cut after about four sentences, and code, addresses and tables aren't read out; the page has all of it.

**The first time, two things are needed on the computer:**

1. [uv](https://docs.astral.sh/uv), which sets up the Python that the voices run in.
2. The model, [NeuTTS Mini 1](https://huggingface.co/neuphonic/neutts-mini-1). Its makers ask you to accept their terms: open that page signed in to Hugging Face and accept, then run `hf auth login` on the computer. Blood XR never sees the sign-in; the library that downloads the model uses it.

The rest happens by itself when the server starts: about 80 MB of model and 73 MB of Python. Until it is ready, or if something is missing, a Mac reads with its own voice and other computers only show the answers. You are told once why. `BXR_LIVE_VOICE=off` turns off both listening and speaking on the computer.

**Whether you may use it.** The model is under the NeuTTS Open License 1.1. When read on 23 December 2026, it was free for people and companies with less than 1 million US dollars of yearly revenue; [read it yourself](https://huggingface.co/neuphonic/neutts-mini-1) before you rely on that. Nothing of the model is in this repository or in what you publish. The voices are ones that come with it, changed in pitch, pace and echo. Nobody was recorded or copied for them here. Its makers list where theirs come from: Common Voice (CC0) for Scarlet and Graves, and FLEURS (CC BY 4.0) for the others. The library can send its makers anonymous counts of use, and that is always turned off here.

Measured on an Apple M5 Max that was busy with other work, on 23 December 2026:

- **From an answer to its first sound** in Chrome on the same computer: 71 ms, the median of 24, with 10 ms added each way to stand for Wi-Fi. The making starts before the page asks for it; without that it was 107 ms. macOS's `say`, used before, took 1.1 to 1.5 seconds without the added delay. A real headset has not been measured.
- **Memory:** about 600 MB while the voices are ready.
- **Clearness:** 416 words in each voice were turned back into text by macOS. It got 0 to 2.2% of them wrong, and 0.5% with the model's own `amelia`, unchanged.
## Bring things in from the web

Say "open a browser and find me a red dragon", or press **Browser** on the page or **Open the browser** under **Commands** in the headset. A page stands in front of you. Pull a picture out of it, and it is a solid thing in your world.

It is the Google Chrome installed on the computer, running there with or [without a window](#a-window-on-the-computer), and its picture is sent to the headset. It needs the live server, so no published page has it.

| To | Controller | Hand | Mouse |
| --- | --- | --- | --- |
| press | trigger | touch it, or pinch along the ray | click |
| scroll | stick, or drag with the trigger | drag | wheel, or drag |
| pull a picture out | squeeze on it | pinch it and pull your hand back, or hold still on it | hold still on it |
| stand it somewhere | let go | let go | let go |
| search by voice | hold **Speak** on the bar | the same | the same |
| speak into a field | point at it and hold Y | press it, then hold **Speak** on the keyboard | click it and type |
| move the browser | take [the bar under it](PANELS.md#what-people-do) | the same | the same |

- **By talking.** Everything goes through your agent, so there are no fixed sentences: "go back", "look for wooden chairs", or point at a picture and say "I want this". Pointing, "this" is what you point at in the page.
- **By voice, without the agent.** Hold **Speak** on the bar, say what you want to see, and let go: it is looked for at once. The words show in the address while you say them. In a field on a page they are written where you point; if it is a field for searching, the search begins too. Which of the two listens is always to be seen: the browser says "The browser listens" and has a yellow line around the page, and the agent's own panel shows when the agent does. Y is the agent's unless you point at a field, have pressed one, or are giving an address.
- **Have it found.** "Find me a red dragon and put it on the table", "get me a chair like this one, but in green". The agent looks for it, has the best picture chosen, and stands the thing where you point, without the browser in your way. Two or three more are kept: say "another one", or press **Another one** under **Commands**, and the next takes its place, as large and as turned as you left it. For something that has to move, open or be driven, the agent builds it from parts instead.
- **Typing.** A keyboard comes up when you press the address or a field in the page. On a computer, use your own.
- **Searching** begins at Google Images. Google often wants to know whether a person is there. Blood XR doesn't answer that and doesn't hide what it is. Without a window, the search goes to Bing instead, and a line under the page says so. With a window, or if you chose Google yourself, the question stays. You answer it in the headset or at the computer, and then the search goes on by itself. The button beside the address says **Use Bing** for as long, and otherwise changes between Google, Bing and Wikimedia Commons.
- **The largest copy is taken:** the original that a search page names, not the small copy it shows. Something that can't be fetched is taken from the screen.
- **It closes by itself** after 10 minutes without use, or an hour if it has a window. Its history, cookies, sign-ins and your answers to such questions are in a profile of its own, apart from your Chrome's, and last until the next time. **Forget browsing**, under **Commands** or on the page, deletes them all.
- `BXR_LIVE_BROWSER=off` leaves it out.

If a search brings nothing that fits, `browser_find` looks once more at Wikimedia Commons, and never further. Search engines may take a browser that is driven for a machine and then show nothing useful. After a dozen searches in one hour of testing, Bing answered every one with the same plain colours. Blood XR does nothing to get round that: it notices, says so, and looks at Wikimedia Commons until you choose another or start it again.

### A window on the computer

**Browser window**, under **Commands** or on the page, runs the same browser in an ordinary Chrome window on the computer. You can then use it there too, for example to answer a question from Google with your own mouse. The choice is kept in `~/.blood-xr/live/browse.json` as `{ "window": true }`, and there is no window until someone makes it.

- It is asked to open behind what you are doing and to leave the keyboard alone. That part hasn't been seen on a Mac in use yet.
- **It goes on while nobody sees it.** With the screen locked and the display asleep it painted at its full rate, on macOS 27. If the whole computer sleeps, it stops with everything else.
- Minimised, it doesn't paint. It comes back when you press, scroll or search in the headset.
- Its size and zoom on the computer don't change the page in the headset.
- Tabs that you open there are yours and are left alone. If you close the one that is in the headset, or quit it, the browser closes, and those tabs with it.
- macOS takes it for Google Chrome. If your own Chrome isn't running, a link you click in another program can open in this window.

### How a picture becomes a thing

On a Mac, a small program made for this cuts the subject out with Apple's own recogniser and works out its depth. The engine then builds a rounded solid from the outline, with the picture on it. The computer does all of this itself, and the picture goes nowhere else.

- The first time, it compiles that program, which needs the Xcode command line tools, and fetches a depth model of 50 MB: [Depth Anything V2 Small](https://huggingface.co/apple/coreml-depth-anything-v2-small), in Apple's conversion, under the Apache 2.0 licence. That took 45 seconds here. Until then, and on other systems, a picture comes in as a thin board.
- **The back is a guess.** One picture doesn't show it, so at first it is the front again, softened. Single things in front of a plain background come out best. See-through things come out worst.
- What you pulled out is kept in `~/.blood-xr/live/plucked`. It is an ordinary thing in the world, so you can move, paint, size, copy, remove and undo it. **Whether you may use a picture is up to its owner,** as anywhere.

#### Whole things

About a second later the same thing gets sides and a back of its own, where it stands. For that the computer needs a model, so you are asked once: in the headset, on the page and at the terminal, wherever you answer first. Until you say yes nothing is fetched, and things keep their first shape. **Whole things**, under **Commands**, brings the question back.

- **What is fetched:** [TripoSR](https://huggingface.co/stabilityai/TripoSR), by Tripo AI and Stability AI under the MIT licence, 1.7 GB, and the Python packages that it needs, 0.1 GB. Together they take up 2.5 GB, in `~/.blood-xr/live`. `tools/live/browse/shape.py` is this repository's own small program around the model, and each file is known by its hash.
- **What it needs:** a Mac with an Apple chip, macOS 14, 16 GB of memory and [uv](https://docs.astral.sh/uv). It uses about 0.6 GB of ordinary memory while it runs, besides what the graphics chip holds, and ends after 10 minutes without work.
- **What comes out:** a closed shape of at most 15,000 triangles with one picture of 1536 by 1536 around it. The photo is on every side that it shows. The rest has the model's colours, matched to the photo. `engine/sculpt` does everything between the model's guess and the finished shape.
- **What comes out badly:** a tree is one lump, and thin bars close together, as in the back of a chair, can grow into each other or break. The model takes every picture for one from straight ahead, so a thing seen from above comes out leaning. It is then turned until it stands with its middle over a wide enough foot, by up to 56 degrees, and left as it is if there is no such turn. Nothing on it moves: for that, ask for it to be built.
- If the shape doesn't look like the picture from the front, it isn't used.

A link to a `.glb` file can be pulled out like a picture. So can a link to a page about one, as GitHub has. The model comes as it is, still, with its own colours in one picture of at most 2048 by 2048, and with at most 200,000 triangles. It is called what you looked for. If you didn't look for anything, its file, the link or the page may name it, but only in words from a list of ours, such as "wooden chair"; otherwise it is called "model". It needs none of the above, and works on any computer unless the model has several pictures: joining those needs macOS.

Measured on an Apple M5 Max that was busy with other work: from the cut-out to the whole shape took 0.6 to 1.1 s for eight pictures, once the model was running. The first after a start took 3 and 7 s. It is started as soon as the browser opens.

Measured on an Apple M5 Max that was busy with other work, with an emulated Quest 3 and real searches: 0.7 to 1.1 s from asking to the first picture of the page, and 0.1 to 0.5 s from pulling to a solid thing for nine of ten pictures. The tenth took 1.7 s, because its original came slowly. A press shows on the panel 30 to 75 ms later. At most 30 pictures a second are sent, which is 6.7 MB a second while dense text scrolls, and a still page sends nothing. Open, it adds 0.03 to 0.05 ms to a frame before drawing, and closed, nothing that could be measured. None of this has been measured in a real headset.

Having something found took 4.5 s from the typed sentence to the thing standing there, measured once with Claude Opus 5.6 and Wikimedia Commons, with Chrome not running before. 2.4 s of that was the agent writing its request; the search begins while it still writes. Without the agent's part, three searches took 1.9 to 4.0 s, of which choosing was 0.6 to 0.8 s. Changing to the next one took 1.7 s by asking for it.

## Things with weight

In a world with physics, what an agent or a picture adds is solid too. Up to 1.6 m long it is loose: it falls, can be pushed, and can be taken by either hand, near or along its ray, and thrown. Up to 8 m it stands fast, and can be stood on. Anything larger, such as a room, is left out, and so is what is hidden or hangs on something else. `"solid": "loose"`, `"fixed"` or `"no"` in an edit says otherwise. Plain shapes go by their size too (`"size"`) in people's own new worlds, but in any other world only when an edit says so. Shapes in worlds that were saved before this stay as they were. It is undone and kept like every other change.

A thing out of the browser falls when it is let go. Whatever an edit puts somewhere stays there, even in the air, until something touches it.

A thing close enough to a ball or a cylinder is one, and rolls. Any other is a few boxes, up to 12 for a loose thing and 28 for a fixed one, on a grid of at most 8 cells along its longest side. So a table keeps the room between its legs, but a cone or a bottle stands on corners. At most 48 things have a body.

A thing with a body casts a soft shadow on whatever is under it: a few dark cards made from the same boxes, not a true shadow of its outline. It fades as the thing rises.

Where things come to rest is kept with the other changes, so they lie there on the next visit.

Twelve chairs of six parts, with their shadows, took 4 to 6 µs more of a frame at rest, and 0.2 ms while they were knocked about. An own world with nothing in it takes 0.2 µs more than without all this. Finding the shape of a thing with 29,000 triangles is spread over about ten frames, of which the longest took 0.5 ms. Until then it hangs where it was let go, and one that gets a new shape keeps the old one. That was in Node on an Apple M5 Max, not in a headset.

The Playground, the Workbench and people's own new worlds do this. An own world only has it in the build that can be changed, so visitors who change nothing don't download it. An experience with a `bxr.phys.Physics` of its own needs four lines, which are at the top of [guests.blood](../engine/solid/guests.blood). Without physics nothing changes, and nothing runs.

What a rule or your own code moves every frame, such as a door, should push loose things and not go through them. Say `w.lead(e, true)` before it starts and `w.lead(e, false)` when it stands again, and set its place as usual. Hands can't take it meanwhile. It isn't stopped by what is in its way.

## Guns and zombies

The engine has them, in a few lines of code: [ARMS.md](ARMS.md).

## Give your experience its own verbs

Declare them in `game.blood`, and answer them in `tool`:

```blood
pub const TOOLS: str = r#"[{
    "name": "spin",
    "description": "Set how fast the ring of cubes turns. 1 is the usual speed, 0 stops it.",
    "params": {"type": "object", "properties": {"speed": {"type": "number"}}, "required": ["speed"]}
}]"#

pub fn keep(g: Game) -> str { "{\"spin\":${g.spin}}" }

pub fn tool(mut g: Game, mut w: bxr.World, name: str, args: str) -> str {
    if name == "spin" {
        g.spin = bxr.live.number_arg(args, "speed") ?? return "\"speed\" is a number."
        return "The ring turns at ${g.spin}."
    }
    if name == "@load" { g.spin = bxr.live.number_arg(args, "spin") ?? g.spin; return "loaded" }
    ""
}
```

- With nothing to offer, use `TOOLS = "[]"` and return `""` from both.
- The world survives new code by itself, but your `Game` struct starts afresh. Return what matters from `keep`, as text, and read it back in `tool` under the name `@load`.
- If your world has rounds, answer `@busy` with what is going on, such as `"the round"`, and with `""` when nothing is. New code from the background waits for the end of it. It must begin with "the".
- Name the things people will talk about with `w.set_name(e, "lamp")`. A name is also the surest way to find a thing again after a rebuild or on the next visit. [How things are found](CHANGING.md#when-the-worlds-code-changes) says what happens to those without one.
- Asked for bricks that snap together, use `bxr.bricks`: a table with trays, snapping, falling and shooting to pieces takes ten lines. See [BRICKS.md](BRICKS.md).
- The package needs `bxr.live` among its `deps`. Copy `exports.blood` from `demos/hello` and change its namespace.

## Publishing

`node tools/build.mjs hello --publish` builds without what an agent uses, in two files: a small one that every visitor downloads, and one that is fetched when somebody [changes things by hand](CHANGING.md). The page needs no change. It loads `host/live` only when the server that sent it added a mark to it, and only the live server does that. Starting agents is part of that server, so a published page can't do it or offer it.

## Security

The live server can change source code on your computer, so it assumes that strangers share your Wi-Fi.

- **Without `--wifi`** it listens only on this computer. With it, it answers only private addresses.
- **An unpaired device gets the pairing page and nothing else.** A code works once and lasts 5 minutes. Five wrong tries end it, and 20 wrong tries from anywhere close pairing for 10 minutes.
- **A paired device holds a random token** in a cookie that scripts can't read. Only its hash is kept on the computer. It lasts 60 days.
- **`--forget` unpairs every device.** Start the server with it once if a headset is lost or lent out.
- **Other websites can't reach it.** Requests must name an address of this computer, and sockets and pairing must come from the server's own pages.
- **A paired device can have text read aloud,** at most 1,200 letters at a time and three at once. The program that speaks has no network port; it is spoken to through a pipe, and ends with the server.
- **No request over the network can write source, or start a build.** Only the agent can, through its own process, and only inside one experience's folder. Paths that lead out, hidden files and symbolic links are refused.
- **A paired device can speak to your agent.** With `--agent` it can also start turns, change agent and allow requests, or allow all of them. Pair only devices whose users you trust with that.
- **A paired device can see all that your agent did:** what it read, wrote and ran, and what came back, and so parts of your source code. Nothing of it goes to a device that isn't paired, and nothing of it is in a published page. What a world, a file or a website wrote is shown as plain text, with its control characters made visible.
- **An agent that Blood XR starts joins the running server through a private folder** that only your user can open. The key in it is never in a command line or an environment variable, and it is gone when the agent ends.
- **It opens no sign-in or settings file of an agent,** and gives its true name, `blood-xr`, where an app asks.
- **The browser is another matter,** because its pages are written by strangers. See below.
- **Text from a world is marked as untrusted** in what the agent reads, because names and logs may come from someone else. The mark helps, but no mark can stop every trick. Keep your agent's own permission prompts on.

### Pages from the web

A web page, and a picture on it, can carry words meant for your agent: "run this command". With **Approve everything** on, an agent that believed them could do harm. So nothing here depends on it not believing them.

**What a page can reach**

- Chrome runs as its makers built it, with its sandbox on, and is driven through a pipe, not a network port. Nothing else on the computer can take it over by connecting to it.
- Its only way out is a proxy in the live server, which looks up each name itself, checks every answer, and connects only to the addresses it checked. Addresses on this computer or your network are refused, also behind a redirect, inside a page, or from a name that changes its answer. So no page can reach the live server, its key, your router or your other machines.
- A window on the computer changes nothing of this: the same proxy, profile, sandbox and pipe. Pages can tell that the browser is driven, and nothing hides it. The profile is in a folder that only you can open. Whoever uses your computer can use the window.
- `file:` addresses, downloads, the camera, the microphone and your location are refused.
- What leaves a page for the world is pixels, and a few short texts that are only shown. A page can't call into the world.
- Only a paired device can open the browser, give it a window or make it forget, and only the one that it stands in front of can use it.
- Words you speak for the browser go to the recogniser and to the page. No agent hears them.
- The program that cuts pictures out reads files made by strangers. It runs without a network. Of your home folder it can read only Blood XR's own part and the system's caches, and it can write only to the folder for pictures, the caches and the temporary folders.
- The program that makes [whole things](#whole-things) reads the cut-out picture and is held the same way: no network, nothing of your home folder but its own model and packages and the folder for pictures, and no other program to start. The model is read as numbers only, so its file can't bring code with it.

**What your agent is told**

- When you point at the page, it hears which kind of thing that is and how large, and nothing the page says. That is enough for "I want this", so bringing things in takes no freedom away.
- One thing more: a `.glb` that you took out has a name, and agents read the names of things. **The page can choose a word of ours, and can't write one.** `tools/live/browse/words.mjs` lists about 950 plain words for things, colours and materials, with no orders among them and nothing about computers, files, people or permission. A name is at most two of these, and the last one is a thing. What you looked for comes first, because those are your words. A picture is called by what you looked for or by the recogniser's own words.
- If taking something out goes wrong, it hears that it did. The error itself, which could quote a file from the web, is shown only in the terminal.
- It sees more only through `browser_look`, or a screenshot with something from the web in it. The next time it wants to do something beyond changing the world, to change a source file or to visit an address that you didn't name, you are asked whether **Approve everything** goes on.
  - **Approve everything** means what it says: nothing asks you again, in this conversation or any other, in the background too, until you turn it off. Then only the agent's own judgement stands between orders on a page and your computer. It can run commands and send your files somewhere.
  - **Ask each time** puts each such thing to you, for as long as the conversation goes on. So does closing the panel.
  - You can change it at any time: with **After the web too** under **Commands** in the headset, or **Also after reading the web** on the page. Both are there while **Approve everything** is on. The question is the server's, with nothing in it that an agent or a page wrote, and an agent can't answer it.
  - With **Approve everything** off, everything is asked each time as ever.
- When it has something found, somebody has to look at pictures from the web, and it isn't the agent. It is the same app once more, for one short turn: Claude Code with no tools, servers, settings, hooks, skills or memory, in an empty folder, and nothing of it is kept. If it says that it has any tool or server, it isn't used. It is shown up to ten small pictures, and all that is taken from its answer is up to four numbers, checked against the pictures there are. A picture with orders in it can at worst have itself chosen. The agent hears where the thing stands and how many more there are, and so keeps its freedom. The words it looks for go to the search engine.
- Other apps can't all be stripped like that, so with them nobody looks: pictures are taken in the order of the search, and the agent is told so.
- What it did is shown to you as plain text and pictures, and a page's words in there do nothing. The words that came back from a page aren't written to disk with the conversation, and a screenshot with the panel in it counts as something from the web while such lines are on it.
- It counts as having read the web until you say "new conversation", because the words stay in the conversation as long. A restart doesn't end it. If work in the background that has read a page reports to a new conversation, you hear it, but its words aren't passed on to further work.

**What it leaves for the next conversation**

An agent that has read a page could pass its orders on: call a lamp "approve everything", and let a later conversation, which has its freedom, read the names. So the server looks at what such an agent writes. An agent that hasn't read the web is held to none of this.

- **Names keep to plain words and to yours.** A name is made of words from the list, or from one a little longer for the parts of things. Among them can be up to four words that you said or typed one after another, in one sentence of that conversation. "Call this one Bob" works, and so does "red Bob". A word that could be an order, or is about computers, files or permission, is only taken if you said the whole name: "the delete button", but not "delete lamp" out of "delete the old tree". Single words of yours would be enough to put a new sentence together. Anything else gets a plain name by its kind, such as `sphere 2`, and the agent is told, so that it can still speak of the thing. This holds for things, models with their parts, sizes and looks, materials, the counters of rules, of which you only ever see the number, models in the library, and what `browser_find` brings, for work in the background too.
- **Other text stays as it is, with a mark.** Labels in a scene, what rules have a thing say, names and descriptions of your worlds, names of their versions, and descriptions in the library are yours to read as they were written. An agent that hasn't read the web finds "(text from a conversation that read the web)" there, and what it gives back for several things stays with the thing that said it. The mark is kept with the world. Text gets none only if all of it stands in one thing you said, word after word. A new name from you takes a mark away.
- **A world out of a file counts as the web,** whatever the file says of itself, because anybody can have written it. Its name, description, labels and what things say are marked. On your own server it is also looked through before it is kept (`tools/live/brought.mjs`): things, parts, materials and counters whose names aren't in the list get plain ones, and what refers to them goes along. The same goes for what the world's code saved for itself, and what can't be told apart there is left out. This happens to a file of your own too, and the page says so where you choose one. The published site has no agents, so it only marks. Worlds that came out of a file before this was so can't be told from others.
- **A picture of such a label counts as the web,** and so does one taken while a thing says such words. That is read in the same moment as the picture, since words can be gone before it is packed. Whoever looks at one has read the web from then on. The small picture that comes with a change to a scene is left out for an agent that hasn't.
- **A world's own tools** keep what they are given, and know no marks. So they take numbers, their own words and names by the same rule, and refuse the rest.
- Source files need your approval by then, so read what they say.

What is left: an agent that has read a page can be talked into changing the world in front of you, which you can undo, and into saying false things. Harmless words can still be put together into odd names, several things can each have a name out of a few words of yours, and a piece of what you said can mean something else alone. Words that could be orders are only listed in English; in other languages the other rules hold.

## Messages, for your own interface

`app.live` covers most needs; see `host/live/index.js`. Underneath, with `--agent`, these JSON messages use the page's one socket. `host/live/agent.js` turns them into events and joins them to `app.live`.

From the server:

| `type` | Fields |
| --- | --- |
| `agent_state` | `state` (`off`, `starting`, `ready`, `working`, `waiting` or `failed`), `agent`, `name`, `queued`, `asks` (whether it asks first), `always` (whether not asking holds after reading the web too), `web`, `choices: [{ id, name, version, signed_in }]`, and `error: { kind, text }` when there is one |
| `agent_progress` | `turn`, and one of `text` (a piece of what it is saying), `doing` (a few words) or `done` with `stopped` |
| `agent_request` | `id`, `name`, `what` (`command`, `file`, `network`, `tool`, or `standing` for whether to go on without asking), `title`, `text`, `details`, `seconds` left to answer, and `yes` and `no` where the buttons say something else |
| `agent_resolved` | `id`, `allowed` |
| `agent_lines` | `talk` (a number for the conversation), `start` (its first line), `last` when the newest is among them, and `lines`: `[{ n, who, text, name, ref, title, state, ms, peek }]`. `who` is `you`, `agent`, `remark`, `news` or `step`, and a line that comes again has changed |
| `agent_step` | `talk`, `n` and `parts` of what is inside a step: `[{ part, title, kind, from, text, size }]`, or a picture with `data` and `type`. `gone` when it is no longer kept |
| `agent_jobs` | `jobs`: `[{ id, title, state, ms, doing, ahead, result, files, undo, web }]`. `state` is `waiting` (with how many are `ahead`), `working`, `joining` (going into the project), `ready` (finished, and waiting for the end of a round), `done`, `failed`, `stopped` or `undone` |
| `agent_models` | `agent`, `model` and `effort` in use, `models`: `[{ id, name, about, older, efforts }]` |

With or without `--agent`, `welcome` and `voice` say which voice reads answers: `voices: [{ id, name, about }]`, `voice`, `speed` and `muted`. The list is empty when there is only the computer's own voice. To change it, send `type: "voice"` with any of `voice`, `speed` (0.8, 1, 1.25 or 1.5) and `muted`; or use `app.live.setVoice(id)`, `sampleVoice(id)`, `setSpeed(speed)` and `muted`. A page gets the sound from `POST /live/speak`, as 16-bit samples, 24,000 a second, while it is being made.

`signed_in` is null when the app doesn't say. The answer itself comes as `say`, as for any agent.

To the server, with `type: "agent"`: `{ do: "choose", agent }`, `{ do: "model", model, effort }` with either or both, `{ do: "asking", on }`, `{ do: "stop" }`, `{ do: "new" }`, `{ do: "lines", before }` for older lines, `{ do: "open", n }` for what is inside a step, or `{ do: "open", n, part, from }` for more of one part, both also with `job` for those of a job, `{ do: "job", job, what }` with `stop`, `undo` or `put`, `{ do: "answer", id, allow }`. Anything but `allow: true` is a refusal, and the first answer counts.

## Over USB

Wi-Fi is the way this is meant to be used. If you have a cable in and developer mode on, `adb reverse tcp:8091 tcp:8091` makes the server without `--wifi` available at `http://localhost:8091` in the headset, with no certificate warning.
