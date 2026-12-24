// The conversation, on a flat page: what was said and done, what "this" means, a text box and a talk button.
import { LEVELS, SIGNS, went } from './log.js';

const STYLE = `
:host { all: initial; position: fixed; left: 16px; bottom: 16px; z-index: 10; width: min(360px, calc(100vw - 32px)); font: 14px/1.45 system-ui, sans-serif; color: #e8e9ec; }
* { box-sizing: border-box; font: inherit; color: inherit; }
section { display: flex; flex-direction: column; max-height: min(72vh, 640px); border-radius: 12px; background: #1b1e24; box-shadow: 0 8px 32px #0008; overflow: hidden; }
header { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 14px; border: 0; background: none; text-align: left; cursor: pointer; }
header i { width: 9px; height: 9px; border-radius: 50%; background: #8a8f99; flex: none; }
header i.on { background: #35b86b; }
header span { flex: 1; font-weight: 600; }
.log { position: relative; display: flex; flex: 1; min-height: 0; }
/* The console places its own lines, or a browser that also does would move them twice. */
ol { flex: 1; min-width: 0; margin: 0; padding: 2px 14px 10px; list-style: none; overflow: auto; overscroll-behavior: contain; overflow-anchor: none; scrollbar-color: #5b6270 transparent; }
ol:empty { padding: 0; }
li { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
li.you { color: #aeb3bd; }
li.you::before { content: 'You  '; font-weight: 600; }
li.agent::before { content: attr(data-name) '  '; font-weight: 600; color: #ff8a92; }
li.news { color: #9ba1ac; font-size: 13px; max-height: 180px; overflow: auto; }
li.remark, li.coming { color: #aeb3bd; }
li.step { white-space: normal; font-size: 13px; color: #aeb3bd; }
button.step { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; align-items: baseline; gap: 0 6px; width: 100%; height: auto; padding: 5px 8px; border-radius: 8px; background: #23262e; font-weight: 400; text-align: left; }
button.step:hover { background: #2c303a; }
.step b { font-weight: 600; color: #e8e9ec; } .step time { color: #9ba1ac; font-variant-numeric: tabular-nums; }
.step .what { grid-column: 2 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .step .what:empty { display: none; }
.step .peek { grid-column: 2 / -1; margin: 2px 0 0; max-height: 6em; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, monospace; }
.failed time, .refused time, .failed .sign, .refused .sign { color: #ff9d84; } .running .sign { color: #ff8a92; }
.inside { margin: 4px 0 0 8px; padding: 0 0 2px 12px; border-left: 2px solid #353a45; }
.inside h4 { margin: 8px 0 4px; font-size: 12px; font-weight: 600; color: #aeb3bd; overflow-wrap: anywhere; }
.inside pre { margin: 0; max-height: 260px; overflow: auto; overscroll-behavior: contain; scrollbar-color: #5b6270 transparent; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, monospace; color: #e8e9ec; }
.inside img { display: block; max-width: 100%; border-radius: 6px; }
.inside .add { display: block; background: #17351f; } .inside .del { display: block; background: #43181c; } .inside .gap { display: block; color: #9ba1ac; }
.inside .error { color: #ff9d84; }
.inside button { height: 28px; margin-top: 6px; font-size: 12px; }
button.latest { position: absolute; right: 18px; bottom: 10px; height: 32px; background: #b3121d; box-shadow: 0 2px 10px #0008; } button.latest:hover { background: #cf1f2b; }
.this { display: flex; align-items: center; gap: 8px; margin: 0 14px 8px; padding: 6px 6px 6px 10px; border-radius: 8px; background: #2a2e37; font-size: 13px; }
.this b { font-weight: 600; } .this span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.live { margin: 0 14px 8px; padding: 8px 10px; border-radius: 8px; background: #7d1119; }
.ask { margin: 0 14px 8px; padding: 10px; border-radius: 8px; background: #2a2e37; }
.ask pre { margin: 6px 0 10px; max-height: 200px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, monospace; }
.ask button + button { margin-left: 8px; }
select { height: 26px; max-width: 150px; border: 0; border-radius: 6px; background: #353a45; }
.model { display: flex; align-items: center; gap: 8px; margin: 0 14px 8px; font-size: 13px; color: #aeb3bd; }
.free { display: flex; align-items: center; gap: 8px; margin: 0 14px 8px; font-size: 13px; color: #aeb3bd; cursor: pointer; }
.free input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: #b3121d; }
.show { display: flex; align-items: center; gap: 8px; margin: 0 14px 8px; font-size: 13px; color: #aeb3bd; } .show select { flex: 1; min-width: 0; max-width: none; } .show button { height: 26px; padding: 0 10px; border-radius: 6px; }
.model select { flex: 1; min-width: 0; max-width: none; } .model select + select { flex: none; }
.voice { display: grid; gap: 8px; margin: 0 14px 8px; padding: 10px; border-radius: 8px; background: #2a2e37; font-size: 13px; }
.voice p { margin: 0; color: #aeb3bd; }
.row { display: flex; align-items: center; gap: 8px; }
.row select { flex: 1; min-width: 0; max-width: none; padding: 0 6px; }
.row input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: #b3121d; }

.jobs { margin: 0 14px 8px; padding: 0; list-style: none; font-size: 13px; }
.jobs li { display: flex; align-items: center; gap: 4px; margin: 4px 0 0; padding: 5px 4px 5px 10px; border-radius: 8px; background: #2a2e37; }
.jobs div { flex: 1; min-width: 0; } .jobs b { font-weight: 600; } .jobs span { display: block; color: #aeb3bd; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jobs li.on b::before { content: '● '; color: #ff8a92; }
.jobs button { flex: none; }
.of { display: flex; align-items: center; gap: 8px; margin: 0 14px 4px; font-size: 13px; } .of b { flex: 1; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
form { display: flex; gap: 8px; padding: 0 10px 10px; }
input { flex: 1; min-width: 0; height: 40px; padding: 0 12px; border: 1px solid #3a3f4a; border-radius: 8px; background: #14161a; }
input::placeholder { color: #9ba1ac; }
button { height: 40px; padding: 0 14px; border: 0; border-radius: 8px; background: #353a45; font-weight: 600; cursor: pointer; }
button:hover { background: #434956; }
button.talk { touch-action: none; user-select: none; -webkit-user-select: none; }
button.talk[aria-pressed=true] { background: #b3121d; }
button.permit { flex: none; margin: 0 10px 8px; }
button.x { height: 26px; padding: 0 8px; background: none; }
:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
[hidden] { display: none !important; }`;

/** The speeds that tools/live/voices.mjs knows. */
const PACES = [[0.8, 'Slower'], [1, 'Its own'], [1.25, 'Faster'], [1.5, 'Much faster']];

const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export function createConsole(live) {
  const host = make('bxr-live-console');
  const root = host.attachShadow({ mode: 'closed' });
  const dot = make('i'), title = make('span', { textContent: 'Connecting' });
  const tune = make('button', { type: 'button', className: 'x', textContent: 'Voice', ariaExpanded: 'false', hidden: !live.voice.canSpeak });
  const who = make('select', { hidden: true, ariaLabel: 'Which agent' });
  const halt = make('button', { type: 'button', className: 'x', textContent: 'Stop', hidden: true });
  const web = make('button', { type: 'button', className: 'x', textContent: 'Browser', title: 'A web browser in the world, to take pictures from', hidden: true });
  web.onclick = () => { if (live.browse.open) live.browse.close(); else live.browse.show(''); };
  const seen = make('input', { type: 'checkbox' }), forget = make('button', { type: 'button', className: 'x', textContent: 'Forget browsing', title: 'Its history, cookies and sign-ins. What you took out of pages stays.' });
  const browsing = make('div', { className: 'free', hidden: true }, make('label', { title: 'A window of its own, with a profile of its own' }, seen, 'Browser window on the computer'), forget);
  seen.onchange = () => live.browse.inWindow(seen.checked);
  forget.onclick = () => { if (confirm('Forget the history, cookies and sign-ins of the browser in the world? What you took out of pages stays.')) live.browse.forget(); };
  const head = make('header', {}, dot, title, who, halt, web, tune);
  const voice = make('select', { ariaLabel: 'Voice' }), try_ = make('button', { type: 'button', className: 'x', textContent: 'Hear it' });
  const pace = make('select', { ariaLabel: 'How fast' }, ...PACES.map(([value, textContent]) => make('option', { value, textContent })));
  const aloud = make('input', { type: 'checkbox' });
  const about = make('p');
  const choice = make('div', { className: 'row' }, voice, try_), speed = make('label', { className: 'row' }, 'Pace', pace);
  const voices = make('div', { className: 'voice', hidden: true }, choice, about, speed, make('label', { className: 'row' }, aloud, 'Read answers aloud'));
  const wish = make('pre'), asks = make('b');
  const refuse = make('button', { type: 'button', textContent: 'Refuse' }), allow = make('button', { type: 'button', textContent: 'Allow once' });
  const asking = make('div', { className: 'ask', hidden: true, role: 'alertdialog' }, asks, wish, refuse, allow);
  const which = make('select', { ariaLabel: 'Model' }), effort = make('select', { ariaLabel: 'How hard it thinks' });
  const free = make('input', { type: 'checkbox' });
  const freely = make('label', { className: 'free', hidden: true, title: 'It can then run commands and change files on your computer without a question.' }, free, 'Approve everything');
  const ever = make('input', { type: 'checkbox' });
  const forever = make('label', { className: 'free', hidden: true, title: 'A page can hide orders for an agent. With this it isn\'t asked about what it does after reading one.' }, ever, 'Also after reading the web');
  const model = make('div', { className: 'model', hidden: true }, make('span', { textContent: 'Model' }), which, effort);
  const log = make('ol', { ariaLive: 'polite', tabIndex: 0, ariaLabel: 'Conversation' });
  const latest = make('button', { type: 'button', className: 'latest', textContent: 'Latest ↓', hidden: true });
  const much = make('select', { ariaLabel: 'How much to show' }, ...LEVELS.map(([value, words]) => make('option', { value, textContent: words, selected: value === live.log.level })));
  const anew = make('button', { type: 'button', textContent: 'New conversation' });
  const show = make('div', { className: 'show', hidden: true }, make('span', { textContent: 'Show' }), much, anew);
  const jobs = make('ul', { className: 'jobs', hidden: true, ariaLabel: 'In the background' });
  const name = make('b'), back = make('button', { type: 'button', className: 'x', textContent: 'Back to the conversation' }), of = make('div', { className: 'of', hidden: true }, name, back);
  const talkLog = make('div', { className: 'log' }, log, latest), jobLog = make('div', { className: 'log', hidden: true });
  const what = make('span'), drop = make('button', { type: 'button', className: 'x', textContent: 'Clear' });
  const chosen = make('div', { className: 'this', hidden: true }, make('b', { textContent: 'This:' }), what, drop);
  const hearing = make('div', { className: 'live', hidden: true, role: 'status' });
  const box = make('input', { placeholder: 'Ask for a change', maxLength: 2000, ariaLabel: 'Message to the agent', autocomplete: 'off' });
  const talk = make('button', { type: 'button', className: 'talk', textContent: 'Hold to talk', ariaPressed: 'false' });
  const send = make('button', { textContent: 'Send', hidden: live.voice.supported });
  talk.hidden = !live.voice.supported;
  const form = make('form', {}, box, talk, send);
  document.body.append(host);

  const view = conversation(live.log, log, latest);
  const where = () => live.voice.where;
  const permit = make('button', { type: 'button', className: 'permit', textContent: 'Allow microphone', hidden: true });
  permit.onclick = async () => {
    permit.hidden = await live.voice.allow();
    live.dispatchEvent(new CustomEvent('note', { detail: { text: permit.hidden ? 'The microphone is ready, in VR too.' : 'The browser refused the microphone. Allow it for this page next to the address.' } }));
  };
  root.append(make('style', { textContent: STYLE }), make('section', {}, head, voices, model, freely, forever, browsing, show, of, talkLog, jobLog, jobs, asking, chosen, hearing, permit, form));
  if (live.voice.supported) live.voice.microphone().then((state) => { permit.hidden = state !== 'prompt'; });

  // One button at a time: talk while the box is empty, send once it isn't.
  const swap = () => { if (live.voice.supported) { talk.hidden = box.value !== ''; send.hidden = !talk.hidden; } };
  box.oninput = swap;
  form.onsubmit = (e) => { e.preventDefault(); view.down(); live.say(box.value); box.value = ''; swap(); };
  // Typing a message must not also walk the player around.
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());
  const press = (on) => (e) => {
    if (e.type.startsWith('key') && (e.key !== ' ' && e.key !== 'Enter' || e.repeat)) return;
    e.preventDefault();
    if (e.pointerId !== undefined && on) talk.setPointerCapture(e.pointerId);
    live.talk(on);
  };
  talk.onpointerdown = talk.onkeydown = press(true);
  talk.onpointerup = talk.onpointercancel = talk.onkeyup = press(false);
  tune.onclick = () => { voices.hidden = !voices.hidden; tune.ariaExpanded = String(!voices.hidden); };
  // Hearing it is how to choose.
  voice.onchange = () => { live.setVoice(voice.value); live.sampleVoice(voice.value); };
  try_.onclick = () => live.sampleVoice(voice.value);
  pace.onchange = () => { live.setSpeed(Number(pace.value)); live.sampleVoice(voice.value); };
  aloud.onchange = () => { live.muted = !aloud.checked; };
  drop.onclick = () => live.clearPicked();

  refuse.onclick = () => live.decide(false);
  allow.onclick = () => live.decide(true);
  halt.onclick = () => live.stop();
  who.onchange = () => live.choose(who.value);
  which.onchange = () => live.useModel(which.value);
  effort.onchange = () => live.useModel(undefined, effort.value);
  free.onchange = () => live.setAsking(!free.checked);
  ever.onchange = () => live.setAsking(false, ever.checked);
  much.onchange = () => { live.log.level = much.value; };
  live.log.addEventListener('change', () => { much.value = live.log.level; });
  anew.onclick = () => live.renew();
  background(live, { jobs, of, name, back, talkLog, jobLog });
  let listed = '', offered = '', voiced = '';
  const offer = ({ list, model: now, effort: how }) => {
    const text = JSON.stringify([list, now, how]);
    if (text === offered) return;
    offered = text;
    const option = (value, words, about = '') => make('option', { value, textContent: words, title: about, selected: value === now });
    const older = list.filter((m) => m.older), found = list.find((m) => m.id === now);
    model.hidden = !list.length;
    which.replaceChildren(...(found ? [] : [make('option', { textContent: now || 'Its own choice', selected: true, disabled: true })]), ...list.filter((m) => !m.older).map((m) => option(m.id, m.name, m.about)));
    if (older.length) which.append(make('optgroup', { label: 'Older' }, ...older.map((m) => option(m.id, m.name, m.about))));
    effort.hidden = !found?.efforts.length;
    effort.replaceChildren(...(how ? [] : [make('option', { textContent: 'Its own effort', selected: true, disabled: true })]), ...(found?.efforts ?? []).map((e) => make('option', { value: e, textContent: `${e === 'xhigh' ? 'extra high' : e} effort`, selected: e === how })));
  };

  live.addEventListener('state', ({ detail: s }) => {
    const name = s.agent.name || 'Your agent';
    halt.hidden = !s.agent.working;
    web.hidden = browsing.hidden = !s.browser;
    seen.checked = !!s.browserWindow;
    who.hidden = s.agents.length < 2;
    const list = JSON.stringify([s.agents, s.agent.id]);
    if (list !== listed) {
      listed = list;
      who.replaceChildren(...s.agents.map((a) => make('option', { value: a.id, textContent: a.name, selected: a.id === s.agent.id })));
    }
    if (JSON.stringify(s.voices) !== voiced) {
      voiced = JSON.stringify(s.voices);
      voice.replaceChildren(...s.voices.map((v) => make('option', { value: v.id, textContent: v.name })));
    }
    choice.hidden = about.hidden = speed.hidden = !s.voices.length;
    voice.value = s.voice;
    about.textContent = s.voices.find((v) => v.id === s.voice)?.about ?? '';
    pace.value = s.speed;
    aloud.checked = !s.muted;
    tune.textContent = s.muted ? 'Voice off' : 'Voice';
    offer(s.models);
    freely.hidden = show.hidden = !s.agent.id;
    free.checked = !s.agent.asks;
    forever.hidden = freely.hidden || s.agent.asks;
    ever.checked = s.agent.always;
    asking.hidden = !s.ask;
    if (s.ask) { asks.textContent = s.ask.title ?? `${name} asks for permission`; wish.textContent = s.ask.text; refuse.textContent = s.ask.no ?? 'Refuse'; allow.textContent = s.ask.yes ?? 'Allow once'; }
    dot.className = s.connected ? 'on' : '';
    title.textContent = !s.connected ? 'Reconnecting' : s.phase === 'thinking' ? `${name} is working` : s.agentListening ? `${name} is listening` : 'Connected';
    title.title = s.connected && !s.agentListening ? 'Messages are kept until the agent looks. Ask it to wait for you.' : '';
    talk.ariaPressed = String(s.talking);
    hearing.hidden = !s.talking;
    if (s.talking) hearing.textContent = `Listening. ${where()}`;
  });
  live.addEventListener('heard', ({ detail }) => { hearing.textContent = detail.text || `Listening. ${where()}`; });
  live.addEventListener('picked', ({ detail }) => {
    chosen.hidden = !detail;
    if (detail) what.textContent = detail.name ?? `${detail.mesh}, ${detail.color} (${detail.id})`;
  });
  return host;
}

/** The list of what goes on in the background, and the steps of one of them in the place of the conversation. */
function background(live, { jobs, of, name, back, talkLog, jobLog }) {
  const rows = new Map(), views = new Map();
  let open = null, clock = 0;
  const look = (id) => {
    open = id;
    of.hidden = jobLog.hidden = id === null;
    talkLog.hidden = id !== null;
    if (id === null) return;
    name.textContent = live.jobs.get(id).title;
    let view = views.get(id);
    if (!view) {
      const list = make('ol', { tabIndex: 0, ariaLabel: 'What it did' }), latest = make('button', { type: 'button', className: 'latest', textContent: 'Latest ↓', hidden: true });
      const log = live.jobs.log(id);
      log.level = live.log.level;
      views.set(id, view = { list, latest, ...conversation(log, list, latest) });
    }
    jobLog.replaceChildren(view.list, view.latest);
    view.down();
  };
  back.onclick = () => look(null);
  live.addEventListener('said', () => look(null));
  const button = (words, run) => make('button', { type: 'button', className: 'x', textContent: words, onclick: run });
  const show = () => {
    const { list } = live.jobs;
    jobs.hidden = !list.length;
    for (const [id, row] of rows) if (!live.jobs.get(id)) { row.item.remove(); rows.delete(id); views.delete(id); if (open === id) look(null); }
    for (const job of list) {
      let row = rows.get(job.id);
      if (!row) {
        const title = make('b'), about = make('span'), item = make('li', {}, make('div', {}, title, about));
        rows.set(job.id, row = { item, title, about, state: '' });
        jobs.prepend(item);
      }
      const about = live.jobs.about(job), going = live.jobs.going(job), state = `${job.state} ${job.undo}`;
      row.title.textContent = job.title;
      row.about.textContent = about;
      row.about.title = [about, job.result].filter(Boolean).join('\n');
      if (row.state === state) continue;
      // Its buttons stay the same ones while somebody may be about to press them.
      row.state = state;
      row.item.className = going ? 'on' : '';
      row.item.replaceChildren(row.item.firstChild, button('Steps', () => look(job.id)),
        ...(job.state === 'ready' ? [button('Put it in', () => live.jobs.put(job.id))] : []),
        ...(going ? [button('Stop', () => live.jobs.stop(job.id))] : job.undo ? [button('Take back', () => live.jobs.undo(job.id))] : []));
    }
    const running = live.jobs.running.length > 0;
    if (running && !clock) clock = setInterval(show, 10_000);
    if (!running) { clearInterval(clock); clock = 0; }
  };
  live.jobs.addEventListener('change', show);
}

/** This near to an end counts as being there. */
const NEAR = 30;

/** Shows a log in `list`, and stays where the person has scrolled to while lines come and go. */
function conversation(log, list, latest) {
  const items = new Map(), opened = new WeakSet();
  const coming = make('li', { className: 'coming', hidden: true });
  let end = true, clock = 0;
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < NEAR;

  /** Keeps the line that is at the top of the view where it is, whatever `change` does above it. */
  const still = (change) => {
    const top = list.getBoundingClientRect().top;
    const held = end ? null : [...list.children].find((e) => e.getBoundingClientRect().bottom > top);
    const was = held?.getBoundingClientRect().top;
    change();
    if (end) list.scrollTop = list.scrollHeight;
    else if (held?.isConnected) list.scrollTop += held.getBoundingClientRect().top - was;
    latest.hidden = end;
  };

  const tell = (item, line) => {
    // Written again only when something about it has changed: somebody may be reading what is open.
    const now = `${line.rev} ${log.level} ${opened.has(line)}`;
    if (item.told === now) return;
    item.told = now;
    if (line.who !== 'step') {
      item.className = line.who;
      if (line.name) item.dataset.name = line.name;
      if (item.textContent !== line.text) item.textContent = line.text;
      return;
    }
    item.className = `step ${line.state}`;
    if (!item.firstChild) {
      const button = make('button', { type: 'button', className: 'step' }, make('span', { className: 'sign' }), make('b'), make('time'), make('span', { className: 'what' }), make('span', { className: 'peek' }));
      button.onclick = () => {
        // What was pressed stays under the pointer, and opens downwards.
        if (opened.has(line)) opened.delete(line); else { opened.add(line); end = false; }
        still(() => tell(item, line));
      };
      item.append(button);
    }
    const [button] = item.children, [sign, title, time, what, peek] = button.children;
    sign.textContent = SIGNS[line.state] ?? '';
    title.textContent = line.title;
    time.textContent = went(line);
    what.textContent = line.text;
    peek.hidden = log.level !== 'all' || !line.peek || opened.has(line);
    peek.textContent = peek.hidden ? '' : line.peek;
    const open = opened.has(line);
    button.ariaExpanded = String(open);
    item.children[1]?.remove();
    if (!open) return;
    const inside = make('div', { className: 'inside' });
    item.append(inside);
    if (line.parts) return inside.append(...line.parts.flatMap((p, i) => detail(line, p, i)));
    inside.textContent = 'One moment.';
    log.open(line).then(null, (e) => { inside.textContent = e.message; });
  };

  const detail = (line, p, i) => {
    const title = make('h4', { textContent: p.title });
    if (p.kind === 'picture') return [title, make('img', { src: `data:${p.type};base64,${p.data}`, alt: 'What the agent saw' })];
    const text = make('pre', { className: p.kind, tabIndex: 0 });
    if (p.kind === 'diff') text.append(...p.text.split('\n').map((l) => make('span', { className: { '+': 'add', '-': 'del', '@': 'gap' }[l[0]] ?? '', textContent: `${l[0] === '@' ? l.slice(2) : l}\n` })));
    else text.textContent = p.text;
    if (p.text.length >= p.size || !p.size) return [title, text];
    const more = make('button', { type: 'button', textContent: `Show more (${Math.round((100 * p.text.length) / p.size)}% shown)` });
    more.onclick = () => { more.disabled = true; log.further(line, i).then(null, (e) => { more.textContent = e.message; more.disabled = false; }); };
    return [title, text, more];
  };

  const write = () => still(() => {
    const { shown } = log, there = new Set(shown);
    for (const [line, item] of items) if (!there.has(line)) { item.remove(); items.delete(line); }
    let before = null;
    for (const line of shown) {
      let item = items.get(line);
      if (!item) items.set(line, item = make('li'));
      tell(item, line);
      const place = before ? before.nextSibling : list.firstChild;
      if (place !== item) list.insertBefore(item, place);
      before = item;
    }
    list.append(coming);
    // A clock runs only while something does.
    const running = shown.some((l) => l.state === 'running');
    if (running && !clock) clock = setInterval(() => { for (const [line, item] of items) if (line.state === 'running') item.querySelector('time').textContent = went(line); }, 1000);
    if (!running) { clearInterval(clock); clock = 0; }
    // With little to show there is nothing to scroll, and so no way to ask for more.
    if (list.scrollHeight < list.clientHeight + 300) log.older();
  });

  log.addEventListener('change', write);
  log.addEventListener('opened', ({ detail: { line } }) => {
    const item = items.get(line);
    if (!item) return;
    const at = [...item.querySelectorAll('pre')].map((p) => p.scrollTop);
    still(() => tell(item, line));
    item.querySelectorAll('pre').forEach((p, i) => { p.scrollTop = at[i] ?? 0; });
  });
  log.addEventListener('coming', () => still(() => { coming.textContent = log.coming.trim(); coming.hidden = !coming.textContent; }));
  list.addEventListener('scroll', () => {
    end = atEnd();
    latest.hidden = end;
    if (list.scrollTop < 300) log.older();
  }, { passive: true });
  const down = () => { end = true; list.scrollTop = list.scrollHeight; latest.hidden = true; };
  latest.onclick = down;
  return { down };
}
