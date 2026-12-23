// The conversation, on a flat page: what was said, what "this" means, a text box and a talk button.

const STYLE = `
:host { all: initial; position: fixed; left: 16px; bottom: 16px; z-index: 10; width: min(360px, calc(100vw - 32px)); font: 14px/1.45 system-ui, sans-serif; color: #e8e9ec; }
* { box-sizing: border-box; font: inherit; color: inherit; }
section { display: flex; flex-direction: column; max-height: min(60vh, 520px); border-radius: 12px; background: #1b1e24; box-shadow: 0 8px 32px #0008; overflow: hidden; }
header { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 14px; border: 0; background: none; text-align: left; cursor: pointer; }
header i { width: 9px; height: 9px; border-radius: 50%; background: #8a8f99; flex: none; }
header i.on { background: #35b86b; }
header span { flex: 1; font-weight: 600; }
ol { flex: 1; min-height: 0; margin: 0; padding: 2px 14px 10px; list-style: none; overflow: auto; overscroll-behavior: contain; }
ol:empty { padding: 0; }
li { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
li.you { color: #aeb3bd; }
li.you::before { content: 'You  '; font-weight: 600; }
li.agent::before { content: attr(data-name) '  '; font-weight: 600; color: #ff8a92; }
li.note { color: #9ba1ac; font-size: 13px; max-height: 180px; overflow: auto; }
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
.model select { flex: 1; min-width: 0; max-width: none; } .model select + select { flex: none; }
.voice { display: grid; gap: 8px; margin: 0 14px 8px; padding: 10px; border-radius: 8px; background: #2a2e37; font-size: 13px; }
.voice p { margin: 0; color: #aeb3bd; }
.row { display: flex; align-items: center; gap: 8px; }
.row select { flex: 1; min-width: 0; max-width: none; padding: 0 6px; }
.row input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: #b3121d; }
form { display: flex; gap: 8px; padding: 0 10px 10px; }
input { flex: 1; min-width: 0; height: 40px; padding: 0 12px; border: 1px solid #3a3f4a; border-radius: 8px; background: #14161a; }
input::placeholder { color: #9ba1ac; }
button { height: 40px; padding: 0 14px; border: 0; border-radius: 8px; background: #353a45; font-weight: 600; cursor: pointer; }
button:hover { background: #434956; }
button.talk { touch-action: none; user-select: none; -webkit-user-select: none; }
button.talk[aria-pressed=true] { background: #b3121d; }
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
  const head = make('header', {}, dot, title, who, halt, tune);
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
  const model = make('div', { className: 'model', hidden: true }, make('span', { textContent: 'Model' }), which, effort);
  const log = make('ol', { ariaLive: 'polite' });
  const what = make('span'), drop = make('button', { type: 'button', className: 'x', textContent: 'Clear' });
  const chosen = make('div', { className: 'this', hidden: true }, make('b', { textContent: 'This:' }), what, drop);
  const hearing = make('div', { className: 'live', hidden: true, role: 'status' });
  const box = make('input', { placeholder: 'Ask for a change', maxLength: 2000, ariaLabel: 'Message to the agent', autocomplete: 'off' });
  const talk = make('button', { type: 'button', className: 'talk', textContent: 'Hold to talk', ariaPressed: 'false' });
  const send = make('button', { textContent: 'Send', hidden: live.voice.supported });
  talk.hidden = !live.voice.supported;
  const form = make('form', {}, box, talk, send);
  document.body.append(host);

  let called = '';
  const add = (kind, text) => {
    const line = make('li', { className: kind, textContent: text });
    if (kind === 'agent') line.dataset.name = called || 'Agent';
    log.append(line);
    while (log.children.length > 100) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  };
  const where = () => live.voice.where;
  const permit = make('button', { type: 'button', textContent: 'Allow microphone', hidden: true });
  permit.onclick = async () => {
    permit.hidden = await live.voice.allow();
    add('note', permit.hidden ? 'The microphone is ready, in VR too.' : 'The browser refused the microphone. Allow it for this page next to the address.');
  };
  root.append(make('style', { textContent: STYLE }), make('section', {}, head, voices, model, freely, log, asking, chosen, hearing, permit, form));
  if (live.voice.supported) live.voice.microphone().then((state) => { permit.hidden = state !== 'prompt'; });

  // One button at a time: talk while the box is empty, send once it isn't.
  const swap = () => { if (live.voice.supported) { talk.hidden = box.value !== ''; send.hidden = !talk.hidden; } };
  box.oninput = swap;
  form.onsubmit = (e) => { e.preventDefault(); live.say(box.value); box.value = ''; swap(); };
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
    freely.hidden = !s.agent.id;
    free.checked = !s.agent.asks;
    asking.hidden = !s.ask;
    if (s.ask) { asks.textContent = s.ask.title ?? `${name} asks for permission`; wish.textContent = s.ask.text; }
    called = s.agent.name;
    dot.className = s.connected ? 'on' : '';
    title.textContent = !s.connected ? 'Reconnecting' : s.phase === 'thinking' ? `${name} is working` : s.agentListening ? `${name} is listening` : 'Connected';
    title.title = s.connected && !s.agentListening ? 'Messages are kept until the agent looks. Ask it to wait for you.' : '';
    talk.ariaPressed = String(s.talking);
    hearing.hidden = !s.talking;
    if (s.talking) hearing.textContent = `Listening. ${where()}`;
  });
  live.addEventListener('heard', ({ detail }) => { hearing.textContent = detail.text || `Listening. ${where()}`; });
  live.addEventListener('said', ({ detail }) => add('you', detail.text));
  live.addEventListener('reply', ({ detail }) => add('agent', detail.text));
  live.addEventListener('note', ({ detail }) => add('note', detail.text));
  live.addEventListener('picked', ({ detail }) => {
    chosen.hidden = !detail;
    if (detail) what.textContent = detail.name ?? `${detail.mesh}, ${detail.color} (${detail.id})`;
  });
  return host;
}
