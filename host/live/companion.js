// What the in-headset panel says and what its buttons do. The panel itself is `panel.js` and
// `engine/live/panel.blood`; the conversation is `client.js`.
import * as abi from '../abi.js';
import { calls } from './changes.js';
import { LEVELS } from './log.js';
import { PanelLog, brief } from './panel-log.js';
import { Panel } from './panel.js';

const PHASES = { idle: 0, waiting: 0, listening: 1, thinking: 2, answering: 3 };
/** Milliseconds between looks at what is pointed at. Each look tests every entity, so in a big world
 * the wait grows to this many times what the last look took. */
const LOOK = 120, REST = 50;
/** Pointed at for this long, a thing was meant and not passed over; and it stays "this" for so long. */
const MEANT = 300, REMEMBERED = 8000;
/** Things with a side longer than this are places: the marker goes where the ray lands on them. */
const PLACE = 3;
/** Buttons on one page of a list. */
const ROOM = 12;
const HINT = 12_000;
/** Seconds the caption keeps what the agent is doing, until it does something else. */
const DOING = 25;
/** Milliseconds between looks at whether an open list of jobs is still true. A press takes less. */
const REFRESH = 2000;

export class Companion {
  #live; #app; #sent = {}; #log; #heard = ''; #hints = 0; #kind = 0; #mode = 0; #next = 0; #passing = null; #meant = null;
  #target = null; #choices = []; #tries = new Map(); #page = 0;
  #open = false; #placed = 0; #world = ''; #places = new Map(); #asked = 0; #asks = 'truefalse'; #busy = false; #doing = false; #talked = false; #before = null;
  /** The job whose steps are in the place of the conversation, and what the list of jobs last said. */
  #job = null; #jobs = ''; #listed = 0;
  panel = null;

  constructor(live, app) {
    this.#live = live;
    this.#app = app;
    this.#log = new PanelLog(live, () => this.panel);
    this.adopt();
    live.log.addEventListener('change', () => this.#show());
    live.jobs.addEventListener('change', () => { if (this.#job && !live.jobs.get(this.#job)) this.#back(); this.#show(); });
    live.addEventListener('state', () => {
      const { agent } = live.state, asks = `${agent.asks}${agent.always}`;
      if (asks !== this.#asks) {
        this.#asks = asks;
        // The list it was changed in shows how it is now.
        if (performance.now() - this.#asked < 3000) this.#commands();
      }
      this.#show();
    });
    live.addEventListener('heard', ({ detail }) => { this.#heard = detail.text; this.#show(); });
    live.addEventListener('said', ({ detail }) => {
      this.#heard = '';
      this.#back();
      this.#show();
      this.#caption(detail.text, live.state.agent.id || live.state.agentListening ? `${this.#name} is on it` : 'Sent', DOING);
    });
    // The agent's words as they come, long before it is done. See `agent.js` for what these are.
    live.addEventListener('message', ({ detail: m }) => {
      if (m.type !== 'agent_progress') return;
      const words = m.doing ?? live.log.coming.trim();
      if (words) this.#caption(words, `${this.#name} is working on it`, DOING);
    });
    live.addEventListener('reply', ({ detail }) => this.#caption(detail.text, this.#name));
    live.addEventListener('note', ({ detail }) => {
      const text = brief(detail.text), busy = this.#working;
      this.#caption(text, busy ? `${this.#name} is working on it` : '', busy ? DOING : undefined);
    });
  }

  get #name() { return this.#live.state.agent.name || 'Your agent'; }

  get #working() { return PHASES[this.#live.state.phase] === 2; }

  /** The app has another instance: make sure it draws the panel, and that there is a panel. */
  adopt() {
    const { x } = this.#app;
    this.panel ??= x.module ? Panel.create(x.module, (name, n) => this.#did(name, n)) : null;
    this.panel?.resume();
    this.wrap(x);
    const world = this.#app.url?.pathname ?? '';
    if (world !== this.#world) {
      this.#world = world;
      if (this.#mode) this.#arrive(true);
    }
    this.#show();
  }

  // ── Where the panel was ──

  /** Per world, and apart for a room that is seen and one that isn't. */
  get #key() { return `bxr-panel:${this.#world}:${this.#mode === abi.MODE_AR ? 'ar' : 'vr'}`; }

  #arrive(travel) {
    const key = this.#key;
    let place = this.#places.get(key) ?? null;
    // Storage throws in private windows, and may hold anything.
    try { place ??= JSON.parse(localStorage.getItem(key))?.v1 ?? null; } catch { /* see above */ }
    this.panel.tell({ place, travel });
    this.#placed = this.panel.placed;
  }

  #keep() {
    this.#placed = this.panel.placed;
    const { place } = this.panel;
    this.#places.set(this.#key, place);
    try { localStorage.setItem(this.#key, JSON.stringify({ v1: place.map((n) => Math.round(n * 1e4) / 1e4) })); } catch { /* see above */ }
  }

  wrap(x) { this.panel?.wrap(x); }

  /** The experience has stopped for good. False if nothing can be drawn over it. */
  halt() { return this.panel?.halt(this.#app.x) ?? false; }

  toggle() { this.panel?.toggle(); }

  /** What a hand pointed at before it went to the panel, or null. */
  pointedBefore() { return this.#meant && performance.now() - this.#meant.at < REMEMBERED ? this.#meant.hit : null; }

  // ── Every frame ──

  #held = false;

  drawn(now, mode) {
    const { panel } = this;
    if (!panel) return;
    if (mode !== this.#mode) {
      this.#mode = mode;
      if (mode) this.#arrive(false);
      // Once a visit, say how to get here.
      if (mode && !this.#hints) {
        this.#hints = now + HINT;
        this.#before = this.#last;
        this.#show({ notice: HINT / 1000 });
      }
    }
    this.#app.reading = mode !== 0 && panel.open && panel.seen;
    if (!mode) return;
    if (panel.placed !== this.#placed) this.#keep();
    this.#log.drawn(now);
    // A list of what goes on is only true for a moment.
    if (this.#jobs && now > this.#listed && !this.#pressing) this.#again();
    if (panel.open !== this.#open) {
      this.#open = panel.open;
      this.#show();
    }
    if (this.#hints > 0 && now > this.#hints) {
      this.#hints = -1;
      this.#show();
    } else if (this.#hints > 0 && this.#kind !== this.#app.x.input[abi.IN_HANDS]) {
      // The advice is different for a hand and a controller.
      this.#kind = this.#app.x.input[abi.IN_HANDS];
      this.#show();
    }
    if (panel.talking !== this.#held) {
      this.#held = panel.talking;
      this.#live.talk(this.#held);
    }
    const mark = (panel.open && panel.seen) || this.#live.state.talking;
    if ((mark || panel.worn) && now > this.#next) {
      const from = performance.now();
      this.#look(now, mark);
      this.#next = now + Math.max(LOOK, (performance.now() - from) * REST);
    } else if (!mark && this.#target) this.#mark(null);
  }

  /** Finds what "this" means now, remembers it, and marks it. */
  #look(now, mark) {
    const live = this.#live;
    if (live.stopped) return this.#mark(null);
    const at = live.pointing();
    const hand = at.right_hand?.id ? at.right_hand : at.left_hand?.id ? at.left_hand : null;
    if (hand?.id !== this.#passing?.hit.id) this.#passing = hand && { hit: hand, since: now };
    else if (hand) this.#passing.hit = hand;
    if (hand && now - this.#passing.since > MEANT) this.#meant = { hit: hand, at: performance.now() };
    if (!mark) return this.#target && this.#mark(null);
    const hit = [hand, at.pointed_at_just_before, at.looking_at].find((h) => h?.id && h.id === at.best);
    this.#mark(hit ?? null);
  }

  #mark(hit) {
    this.#target = hit;
    let box = null;
    if (hit) {
      box = JSON.parse(this.#app.x.command(JSON.stringify({ op: 'outline', entity: hit.id })));
      if (!box.ok) box = null;
      else if (hit.point && Math.max(...box.half) * 2 > PLACE) box = { center: hit.point, half: [0.04, 0.04, 0.04], rotation: [0, 0, 0, 1] };
    }
    this.panel.mark(box);
    this.#show();
  }

  // ── What it says ──

  /** Words low in view, for whoever talks without the panel. The panel shows them only if it isn't in view itself. */
  #caption(text, note = '', seconds = undefined) {
    if (!this.#mode || !text) return;
    this.#doing = seconds === DOING;
    this.panel?.tell({ caption: { text, note, seconds } });
  }

  /** The caption while they talk, and its end when nothing came of it. */
  #listen(state, about) {
    if (!this.#mode) return;
    if (state.talking) {
      const caption = JSON.stringify({ text: this.#heard ? tail(this.#heard, 130) : 'Listening', note: this.#heard ? 'Listening' : about, seconds: 600 });
      if (caption !== this.#sent.caption) this.panel.tell({ caption: JSON.parse(this.#sent.caption = caption) });
    } else if (this.#talked) {
      this.#sent.caption = '';
      // The last words may still be on their way.
      if (this.#heard) this.#caption(tail(this.#heard, 130), '', 4);
      else if (!this.#working) this.panel.tell({ caption: null });
    }
    this.#talked = state.talking;
    // Stopped, or done without a word.
    if (this.#busy && !this.#working && this.#doing) { this.#doing = false; this.#caption('Finished', this.#name, 3); }
    this.#busy = this.#working;
  }

  #show({ notice } = {}) {
    const { panel } = this;
    if (!panel) return;
    const { state } = this.#live;
    const name = this.#name;
    const about = this.#target ? `This one: ${calls(this.#target)}` : state.stopped ? '' : 'Point at something to talk about it.';
    const status = !state.connected ? 'No connection. The world keeps running.'
      : state.stopped ? 'The experience stopped. Ask for a fix.'
        : state.phase === 'listening' ? 'Listening'
          : state.phase === 'answering' ? `${name} is answering`
            : state.phase === 'thinking' ? `${name} is working on it`
              : state.phase === 'waiting' ? `Sent. ${name} will see it when it next looks.`
                : state.agentListening || state.agent.id ? 'Ready when you are' : `Connected. ${name} isn't waiting for you yet.`;
    const mute = !this.#live.voice?.supported;
    const next = {
      name: this.#job ? this.#live.jobs.get(this.#job).title : name, model: state.agent.model ?? '', voice: this.#voiceName(state), status, about, change: state.change || 'Nothing has been changed yet.',
      phase: PHASES[state.phase], speech: !mute, button: mute ? 'No speech here' : state.talking ? 'Listening' : 'Hold to talk',
      undo: state.canUndo, redo: state.canRedo, stop: state.agent.working, switch: state.agents.length > 1,
      ask: state.ask && { title: state.ask.title ?? `${name} asks for permission`, text: state.ask.text, yes: state.ask.yes, no: state.ask.no },
      wrist: this.#wrist(state, name, about, status),
      jobs: this.#job ? 'Back' : this.#live.jobs.sign,
      mark: state.agent.id && state.agent.asks === false ? 'Approves everything' : '',
      ready: !state.connected ? 'No connection' : state.stopped ? 'Stopped' : state.phase === 'waiting' ? 'Sent' : 'Ready',
    };
    const change = {};
    for (const [key, value] of Object.entries(next)) {
      const text = JSON.stringify(value);
      if (this.#sent[key] === text) continue;
      this.#sent[key] = text;
      change[key] = value;
    }
    if (notice !== undefined) change.notice = notice;
    if (Object.keys(change).length) panel.tell(change);
    this.#listen(state, this.#target ? about : '');
  }

  /** What was last said, by anyone. */
  get #last() { return this.#live.log.lines.findLast((l) => l.who !== 'step' && l.who !== 'remark'); }

  #wrist(state, name, about, status) {
    if (state.ask) return state.ask.brief ?? `${name} asks for permission. Open to read it.`;
    if (state.talking) return this.#heard ? tail(this.#heard, 52) : this.#target ? about : 'Listening';
    const last = this.#last;
    const hint = state.connected && this.#hints > 0 && last === this.#before;
    if (last && !hint && last.who !== 'you' && state.phase !== 'thinking') return last.who === 'agent' ? `${last.name || name}: ${last.text}` : brief(last.text);
    if (hint) {
      return this.#kind === abi.HAND_CONTROLLER ? 'Hold Y to talk. Tap it to open.' : 'Turn a palm to your face to talk.';
    }
    return status;
  }

  // ── What its buttons do ──

  #did(name, n) {
    const live = this.#live;
    switch (name) {
      case 'undo': live.undo(); break;
      case 'redo': live.undo(true); break;
      case 'stop': live.stop(); break;
      case 'allow': live.decide(true); break;
      case 'refuse': live.decide(false); break;
      case 'closed': live.decide(false); this.#log.close(); this.#back(); this.#jobs = ''; break;
      case 'jobs': if (this.#job) { this.#back(); this.#show(); } else this.#background(); break;
      case 'opened': if (live.mute && !live.state.ask) this.#commands(); break;
      case 'commands': this.#page = 0; this.#commands(); break;
      case 'switch': this.#agents(); break;
      case 'voice': this.#voices(); break;
      case 'model': this.#page = 0; this.#models(); break;
      case 'older': this.#log.older(); break;
      case 'open': this.#log.open(n); break;
      case 'more': this.#log.more(n); break;
      case 'back': this.#log.close(); this.#jobs = ''; break;
      case 'chose': this.#choices[n]?.(); break;
      default:
    }
  }

  // ── In the background ──

  #again = null;

  /** A list that was made again in the middle of a press would lose it. */
  get #pressing() {
    const { input } = this.#app.x;
    return [0, 1].some((i) => input[abi.IN_HANDS + i * abi.HAND_STRIDE + abi.HAND_BUTTONS] !== 0);
  }

  /** Puts the conversation back where the steps of a job were. */
  #back() {
    this.#job = null;
    this.#log.show(this.#live.log);
  }

  /** All that goes on or has ended lately, newest first. */
  #background(again = false) {
    const { jobs } = this.#live;
    this.#told('In the background', 'It goes on while you do other things.', [...jobs.list].reverse().slice(0, ROOM).map((j) => [j.title, () => this.#one(j.id), { about: jobs.about(j) }]), again, () => this.#background(true));
  }

  #one(id, again = false) {
    const { jobs } = this.#live, job = jobs.get(id);
    if (!job) { if (!again) this.#background(); return; }
    const close = (run) => () => { run(); this.#jobs = ''; this.panel.tell({ list: null }); };
    this.#told(job.title, [jobs.about(job), job.result].filter(Boolean).join('\n'), [
      ['See its steps', close(() => { this.#job = id; this.#log.show(jobs.log(id)); this.#show(); })],
      ...(job.state === 'ready' ? [['Put it in now', close(() => jobs.put(id))]] : []),
      ...(jobs.going(job) ? [['Stop it', close(() => jobs.stop(id))]] : []),
      ...(job.undo ? [['Take it back', close(() => jobs.undo(id))]] : []),
      ['All of them', () => this.#background()],
    ], again, () => this.#one(id, true));
  }

  /** A list that is told again as long as it is open and what it says has changed. */
  #told(title, note, entries, again, next) {
    const now = JSON.stringify([title, note, entries.map(([text, , more]) => [text, more])]);
    this.#listed = performance.now() + REFRESH;
    if (again && now === this.#jobs) return;
    if (again) {
      this.#choices = entries.map(([, run]) => run);
      this.panel.tell({ list: { ...asList(title, note, entries), again: true } });
    } else this.#list(title, note, entries);
    // Any other list forgets these.
    this.#jobs = now;
    this.#again = next;
  }

  /** Entries are `[words, run]`, or `[words, run, { about, chosen }]` for a second line of small text and a mark. */
  #list(title, note, entries) {
    this.#choices = entries.map(([, run]) => run);
    this.#jobs = '';
    this.panel.tell({ list: asList(title, note, entries) });
  }

  #agents() {
    const { agents, agent } = this.#live.state;
    this.#list('Who to talk to', '', agents.slice(0, ROOM).map((a) => [a.name, () => {
      this.#live.choose(a.id);
      this.panel.tell({ list: null });
    }, { chosen: a.id === agent.id }]));
  }

  /** What the button for the voice says. */
  #voiceName({ voices, voice, muted }) {
    if (!this.#live.voice?.canSpeak) return '';
    return muted ? 'Off' : voices.find((v) => v.id === voice)?.name ?? 'Built in';
  }

  /** Each press is heard at once, and the list stays, so that voices can be compared. */
  #voices() {
    const live = this.#live;
    const { voices, voice, speed, muted } = live.state;
    const again = (change) => () => { change(); this.#voices(); };
    const paces = [1, 1.25, 1.5, 0.8];
    const say = { 1: 'Its own pace', 1.25: 'Faster', 1.5: 'Much faster', 0.8: 'Slower' };
    this.#list('Voice', muted ? 'Answers are only shown.' : voices.length ? 'Press one to hear it.' : "This computer's own voice.", [
      ...voices.slice(0, ROOM - 2).map((v) => [v.name, again(() => {
        live.setVoice(v.id);
        if (muted) live.muted = false;
        live.sampleVoice(v.id);
      }), { about: v.about, chosen: v.id === voice }]),
      ...(voices.length ? [[say[speed] ?? say[1], again(() => {
        live.setSpeed(paces[(paces.indexOf(speed) + 1) % paces.length]);
        if (!muted) live.sampleVoice(voice);
      })]] : []),
      [muted ? 'Read answers aloud' : "Don't speak", again(() => { live.muted = !muted; })],
    ]);
  }

  /** The models the agent has, newest first, and how hard it thinks. */
  #models(older = false) {
    const live = this.#live, { list, model, effort } = live.state.models;
    const now = list.find((m) => m.id === model);
    const use = (...choice) => () => {
      live.useModel(...choice);
      this.panel.tell({ list: null });
    };
    const shown = list.filter((m) => older === !!m.older);
    const all = shown.map((m) => [m.name, use(m.id), { about: m.about ?? '', chosen: m === now }]);
    if (!older && now?.efforts.length) all.push(['Effort', () => this.#efforts(), { about: wordsFor(effort) }]);
    if (!older && shown.length < list.length) all.push(['Older models', () => { this.#page = 0; this.#models(true); }]);
    const note = !list.length ? `${this.#name} hasn't said which models it has.` : '';
    this.#pages(older ? 'Older models' : 'Model', note, all, () => this.#models(older));
  }

  #efforts() {
    const { list, model, effort } = this.#live.state.models;
    this.#list('Effort', 'Lower answers sooner. Higher thinks longer.', (list.find((m) => m.id === model)?.efforts ?? []).map((e) => [wordsFor(e), () => {
      this.#live.useModel(undefined, e);
      this.panel.tell({ list: null });
    }, { chosen: e === effort }]));
  }

  /** How much of what the agent does is in the conversation. */
  #levels() {
    const { log } = this.#live;
    this.#list('What to show', 'Of what the agent does. Tap a step to see all of it.', LEVELS.map(([level, words]) => [words, () => {
      log.level = level;
      this.panel.tell({ list: null });
    }, { chosen: level === log.level }]));
  }

  /** A list that may need more than one page. */
  #pages(title, note, all, again) {
    const pages = all.length <= ROOM ? 1 : Math.ceil(all.length / (ROOM - 1));
    const size = pages === 1 ? ROOM : ROOM - 1;
    this.#page %= pages;
    const shown = all.slice(this.#page * size, (this.#page + 1) * size);
    if (pages > 1) shown.push(['More', () => { this.#page++; again(); }]);
    this.#list(title, note, shown);
  }

  /** Everything that can be asked for without words: a few edits, short answers and the experience's own verbs. */
  #commands(note) {
    const live = this.#live;
    const edit = (request) => async () => {
      const target = this.#target ?? this.pointedBefore();
      if (!target) return this.#commands('Point at something first.');
      try {
        const { reply } = await live.command({ ...request, entity: target.id });
        if (!reply.ok) this.#commands(reply.error);
      } catch (e) { this.#commands(e.message); }
    };
    const say = (text) => () => {
      live.say(text);
      this.panel.tell({ list: null });
    };
    const all = [
      ['Bigger', edit({ op: 'set', grow: 1.25 })], ['Smaller', edit({ op: 'set', grow: 0.8 })],
      ['Take it away', edit({ op: 'despawn' })], ['What is this?', say('What is this?')],
      ['Yes', say('Yes.')], ['No', say('No.')], ['Your worlds', () => { this.#page = 0; this.#worlds(); }],
      ...(live.state.browser ? [[live.browse.open ? 'Close the browser' : 'Open the browser', () => { if (live.browse.open) live.browse.close(); else live.browse.show(''); this.panel.tell({ list: null }); }]] : []),
      ...(live.state.more ? [['Another one', () => { live.send({ type: 'browse', do: 'another' }); this.panel.tell({ list: null }); }, { about: `For the last thing found. ${live.state.more} more` }]] : []),
      ...(live.state.agent.id ? [['Approve everything', () => {
        this.#asked = performance.now();
        live.setAsking(!live.state.agent.asks);
      }, live.state.agent.asks ? { about: 'Off. It asks you first' } : { about: live.state.agent.always ? 'On. It never asks' : 'On, except after reading the web', chosen: true }],
      // Apart, so that nobody who wants to end the one turns on the other.
      ...(live.state.agent.asks ? [] : [['After the web too', () => {
        this.#asked = performance.now();
        live.setAsking(false, !live.state.agent.always);
      }, live.state.agent.always ? { about: 'A page could mislead it', chosen: true } : { about: 'Off. It asks you once' }]]),
      ['Show', () => this.#levels(), { about: LEVELS.find(([level]) => level === live.log.level)[1] }],
      ['New conversation', () => { live.renew(); this.panel.tell({ list: null }); }]] : []), ...this.#tools(),
      // Wanted rarely, so after all else.
      ...(live.state.browser ? [
        ['Browser window', () => { live.browse.inWindow(!live.state.browserWindow); setTimeout(() => this.#commands(), 300); }, live.state.browserWindow ? { about: 'On the computer as well', chosen: true } : { about: 'Only in here' }],
        ['Forget browsing', () => this.#forget()],
        ...(SHAPES[live.state.shapes?.state] ? [['Whole things', () => { live.send({ type: 'browse', do: 'offer' }); this.panel.tell({ list: null }); }, { about: SHAPES[live.state.shapes.state](live.state.shapes) }]] : []),
      ] : []),
    ];
    this.#pages('Commands', note ?? (live.mute
      ? "This browser can't turn speech into text, so choose instead. Point at something, then press."
      : 'Point at something, then press.'), all, () => this.#commands());
  }

  /** The person's own worlds: a new one, keeping this one, or going to another. */
  async #worlds(note = '') {
    const worlds = await this.#app.worlds();
    const act = (run) => async () => {
      this.panel.tell({ list: null });
      try { await run(); } catch (e) { this.#worlds(e.message); }
    };
    const own = this.#app.world;
    let all = [];
    try { all = await worlds.list(); } catch (e) { note ||= e.message; }
    this.#pages('Your worlds', note || (all.length ? 'A press takes you there. Everything you change is kept.' : 'None yet. Make a new one, or keep the one you are in.'), [
      ['New world', act(() => worlds.make())],
      [own ? 'Start here' : 'Keep this one', act(() => worlds.save()), { about: own ? 'You will stand here next time' : 'As a world of your own' }],
      ...all.map((w) => [w.name, act(() => worlds.open(w.id)), { about: w.about, chosen: w.id === own?.id }]),
    ], () => this.#worlds());
  }

  /** It can't be taken back, so it is asked. */
  #forget() {
    this.#list('Forget browsing?', 'Its history, cookies, sign-ins and answers. What you took out of pages stays.', [
      ['Forget it all', () => { this.#live.browse.forget(); this.panel.tell({ list: null }); }], ['Keep it', () => this.#commands()],
    ]);
  }

  #tools() {
    const live = this.#live;
    if (live.stopped || typeof this.#app.x.e.bxr_command !== 'function') return [];
    const { tools = [] } = JSON.parse(this.#app.x.command('{"op":"tools"}'));
    return tools.map((tool) => {
      const words = tool.name.replaceAll('_', ' ');
      const tries = trials(tool.params);
      // Only words will do for this one, so the agent has to find them.
      if (!tries) return [`${words}...`, () => { live.say(`Use "${tool.name}" for me.`); this.panel.tell({ list: null }); }];
      const turn = (this.#tries.get(tool.name) ?? 0) % tries.length;
      const [args, label] = tries[turn];
      return [label ? `${words} ${label}` : words, async () => {
        this.#tries.set(tool.name, turn + 1);
        try {
          const { reply } = await live.command({ op: 'tool', name: tool.name, args });
          this.#commands(reply.ok ? reply.result : reply.error);
        } catch (e) { this.#commands(e.message); }
      }];
    });
  }
}

/** What is said of making whole things of pictures, while that isn't simply there. */
const SHAPES = {
  ask: () => 'With a back and sides. A download first',
  getting: ({ part }) => (part ? `${Math.round(part * 100)}% has come` : 'Getting ready'),
  failed: () => 'The download failed. Try again',
};

const wordsFor = (effort) => ({ '': 'its own', xhigh: 'extra high' }[effort] ?? effort);

/**
 * Arguments a button can go through, one press each, as `[args, label]`. Null when the tool needs
 * something that can't be guessed.
 */
export function trials(params) {
  const { properties = {}, required = [] } = params ?? {};
  if (!required.length) return [[{}, '']];
  const fixed = {};
  let list = null;
  for (const key of required) {
    const values = range(properties[key]);
    if (!values) return null;
    if (list) fixed[key] = values[0];
    else list = values.map((v) => [key, v]);
  }
  return list.map(([key, v]) => [{ ...fixed, [key]: v }, v === true ? 'on' : v === false ? 'off' : String(v)]);
}

function range(p = {}) {
  if (Array.isArray(p.enum) && p.enum.length) return p.enum;
  if (p.type === 'boolean') return [true, false];
  if (p.type !== 'number' && p.type !== 'integer') return null;
  const low = p.minimum ?? 0, high = p.maximum ?? low + 2;
  const middle = (low + high) / 2;
  return [low, p.type === 'integer' ? Math.round(middle) : middle, high];
}

const asList = (title, note, entries) => ({ title, note, items: entries.map(([text, , more]) => (more ? { text, ...more } : text)) });
const tail = (text, n) => (text.length > n ? `…${text.slice(-n)}` : text);
