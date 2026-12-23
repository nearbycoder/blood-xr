// What the in-headset panel says and what its buttons do. The panel itself is `panel.js` and
// `engine/live/panel.blood`; the conversation is `client.js`.
import * as abi from '../abi.js';
import { calls } from './changes.js';
import { Panel } from './panel.js';

const PHASES = { idle: 0, waiting: 0, listening: 1, thinking: 2, answering: 3 };
const YOU = 0, AGENT = 1, NEWS = 2;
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

export class Companion {
  #live; #app; #sent = {}; #log = []; #heard = ''; #hints = 0; #kind = 0; #mode = 0; #next = 0; #passing = null; #meant = null;
  #target = null; #choices = []; #tries = new Map(); #page = 0;
  panel = null;

  constructor(live, app) {
    this.#live = live;
    this.#app = app;
    this.adopt();
    const add = (who, text, seconds) => {
      this.#log.push({ who, text });
      if (this.#log.length > 12) this.#log.shift();
      this.#show({ notice: seconds });
    };
    live.addEventListener('state', () => this.#show());
    live.addEventListener('heard', ({ detail }) => { this.#heard = detail.text; this.#show(); });
    live.addEventListener('said', ({ detail }) => { this.#heard = ''; add(YOU, `You: ${detail.text}`, 6); });
    live.addEventListener('reply', ({ detail }) => add(AGENT, `${this.#name}: ${detail.text}`, 9));
    live.addEventListener('note', ({ detail }) => add(NEWS, brief(detail.text), 6));
  }

  get #name() { return this.#live.state.agent.name || 'Your agent'; }

  /** The app has another instance: make sure it draws the panel, and that there is a panel. */
  adopt() {
    const { x } = this.#app;
    this.panel ??= x.module ? Panel.create(x.module, (name, n) => this.#did(name, n)) : null;
    this.panel?.resume();
    this.wrap(x);
    this.#show();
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
      // Once a visit, say how to get here.
      if (mode && !this.#hints) {
        this.#hints = now + HINT;
        this.#show({ notice: HINT / 1000 });
      }
    }
    if (!mode) return;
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
    const mark = panel.open || this.#live.state.talking;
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
    const chat = state.talking ? [...this.#log, { who: YOU, text: `You: ${this.#heard || '…'}` }] : this.#log;
    const mute = !this.#live.voice?.supported;
    const next = {
      name: state.agent.model ? `${name}, ${state.agent.model}` : name, status, about, chat: chat.slice(-7), change: state.change || 'Nothing has been changed yet.',
      phase: PHASES[state.phase], voice: !mute, button: mute ? 'No speech in this browser' : state.talking ? 'Listening' : 'Hold to talk',
      undo: state.canUndo, redo: state.canRedo, stop: state.agent.working, switch: state.agents.length > 1,
      ask: state.ask && { title: state.ask.title ?? `${name} asks for permission`, text: state.ask.text },
      wrist: this.#wrist(state, name, about, status),
    };
    const change = {};
    for (const [key, value] of Object.entries(next)) {
      const text = JSON.stringify(value);
      if (this.#sent[key] === text) continue;
      this.#sent[key] = text;
      change[key] = value;
    }
    // News that has to be seen stays until it has been.
    if (change.ask) notice = 3600;
    else if (change.ask === null) notice = 0;
    else if (state.ask) notice = undefined;
    else if (state.talking) notice = 3600;
    if (notice !== undefined) change.notice = notice;
    if (Object.keys(change).length) panel.tell(change);
  }

  #wrist(state, name, about, status) {
    if (state.ask) return `${name} asks for permission. Open to read it.`;
    if (state.talking) return this.#heard ? tail(this.#heard, 52) : this.#target ? about : 'Listening';
    const last = this.#log.at(-1);
    if (last && last.who !== YOU && state.phase !== 'thinking') return last.text;
    if (!last && state.connected && this.#hints > 0) {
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
      case 'closed': live.decide(false); break;
      case 'opened': if (live.mute && !live.state.ask) this.#commands(); break;
      case 'commands': this.#page = 0; this.#commands(); break;
      case 'switch': this.#agents(); break;
      case 'voice': this.#voices(); break;
      case 'model': this.#page = 0; this.#models(); break;
      case 'chose': this.#choices[n]?.(); break;
      default:
    }
  }

  #list(title, note, entries) {
    this.#choices = entries.map(([, run]) => run);
    this.panel.tell({ list: { title, note, items: entries.map(([label]) => label) } });
  }

  #agents() {
    const { agents, agent } = this.#live.state;
    this.#list('Who to talk to', '', agents.slice(0, ROOM).map((a) => [a.id === agent.id ? `✓ ${a.name}` : a.name, () => {
      this.#live.choose(a.id);
      this.panel.tell({ list: null });
    }]));
  }

  /** Each press is heard at once, and the list stays, so that voices can be compared. */
  #voices() {
    const live = this.#live;
    const { voices, voice, speed, muted } = live.state;
    const again = (change) => () => { change(); this.#voices(); };
    const paces = [1, 1.25, 1.5, 0.8];
    const say = { 1: 'Its own pace', 1.25: 'Faster', 1.5: 'Much faster', 0.8: 'Slower' };
    this.#list('Voice', muted ? 'Answers are only shown.' : voices.find((v) => v.id === voice)?.about ?? "This computer's own voice.", [
      ...voices.slice(0, ROOM - 2).map((v) => [v.id === voice ? `✓ ${v.name}` : v.name, again(() => {
        live.setVoice(v.id);
        if (muted) live.muted = false;
        live.sampleVoice(v.id);
      })]),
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
    const mark = (on, text) => (on ? `✓ ${text}` : text);
    const shown = list.filter((m) => older === !!m.older);
    const all = shown.map((m) => [mark(m === now, m.name), use(m.id)]);
    if (!older && now?.efforts.length) all.push([`Effort: ${wordsFor(effort)}`, () => this.#efforts()]);
    if (!older && shown.length < list.length) all.push(['Older models', () => { this.#page = 0; this.#models(true); }]);
    const note = !list.length ? `${this.#name} hasn't said which models it has.` : now && !older ? now.about : '';
    this.#pages(older ? 'Older models' : 'Model', note, all, () => this.#models(older));
  }

  #efforts() {
    const { list, model, effort } = this.#live.state.models;
    this.#list('Effort', 'Lower answers sooner. Higher thinks longer.', (list.find((m) => m.id === model)?.efforts ?? []).map((e) => [e === effort ? `✓ ${wordsFor(e)}` : wordsFor(e), () => {
      this.#live.useModel(undefined, e);
      this.panel.tell({ list: null });
    }]));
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
      ['Yes', say('Yes.')], ['No', say('No.')],
      ...(live.state.models.list.length ? [['Model...', () => { this.#page = 0; this.#models(); }]] : []),
      ...(live.state.agent.id ? [[live.state.agent.asks ? 'Approve everything' : 'Ask me first', () => { live.setAsking(!live.state.agent.asks); this.panel.tell({ list: null }); }]] : []), ...this.#tools(),
      ...(live.voice?.canSpeak ? [['Voice', () => this.#voices()]] : []),
    ];
    this.#pages('Commands', note ?? (live.mute
      ? "This browser can't turn speech into text, so choose instead. Point at something, then press."
      : 'Point at something, then press.'), all, () => this.#commands());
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

/** A compiler's or a trap's message, down to what is worth reading in a headset. */
export function brief(text) {
  const [first, ...rest] = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!rest.length) return first ?? '';
  const what = rest.find((l) => /reject|error|refus/i.test(l)) ?? rest[0];
  const where = /([\w./-]+\.blood:\d+)/.exec(text)?.[1].split('/').pop();
  const clean = what.replace(/^\[\w+\]\s*/, '').replace(/^rejected \w+:\s*/, '').replace(/\s*\([^)]*\)/g, '').replace(/ at \S+\.blood:\S+/, '');
  return `${first} ${where ? `${where}: ` : ''}${clean}`;
}

const tail = (text, n) => (text.length > n ? `…${text.slice(-n)}` : text);
