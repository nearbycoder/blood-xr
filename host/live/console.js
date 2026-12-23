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
li.agent::before { content: 'Agent  '; font-weight: 600; color: #ff8a92; }
li.note { color: #9ba1ac; font-size: 13px; max-height: 180px; overflow: auto; }
.this { display: flex; align-items: center; gap: 8px; margin: 0 14px 8px; padding: 6px 6px 6px 10px; border-radius: 8px; background: #2a2e37; font-size: 13px; }
.this b { font-weight: 600; } .this span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.live { margin: 0 14px 8px; padding: 8px 10px; border-radius: 8px; background: #7d1119; }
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

const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export function createConsole(live) {
  const host = make('bxr-live-console');
  const root = host.attachShadow({ mode: 'closed' });
  const dot = make('i'), title = make('span', { textContent: 'Connecting' });
  const mute = make('button', { type: 'button', className: 'x', textContent: 'Sound on', title: 'Read answers aloud' });
  const head = make('header', {}, dot, title, mute);
  const log = make('ol', { ariaLive: 'polite' });
  const what = make('span'), drop = make('button', { type: 'button', className: 'x', textContent: 'Clear' });
  const chosen = make('div', { className: 'this', hidden: true }, make('b', { textContent: 'This:' }), what, drop);
  const hearing = make('div', { className: 'live', hidden: true, role: 'status' });
  const box = make('input', { placeholder: 'Ask for a change', maxLength: 2000, ariaLabel: 'Message to the agent', autocomplete: 'off' });
  const talk = make('button', { type: 'button', className: 'talk', textContent: 'Hold to talk', ariaPressed: 'false' });
  const send = make('button', { textContent: 'Send', hidden: live.voice.supported });
  talk.hidden = !live.voice.supported;
  const form = make('form', {}, box, talk, send);
  root.append(make('style', { textContent: STYLE }), make('section', {}, head, log, chosen, hearing, form));
  document.body.append(host);

  const add = (kind, text) => {
    log.append(make('li', { className: kind, textContent: text }));
    while (log.children.length > 100) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  };
  const where = () => (live.voice.local ? 'On this device.' : "Your browser may send the sound to its maker's servers to turn it into text.");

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
  mute.onclick = () => {
    live.muted = !live.muted;
    mute.textContent = live.muted ? 'Sound off' : 'Sound on';
    if (live.muted) live.voice.quiet();
  };
  drop.onclick = () => live.clearPicked();

  live.addEventListener('state', ({ detail: s }) => {
    dot.className = s.connected ? 'on' : '';
    title.textContent = !s.connected ? 'Reconnecting' : s.agentListening ? 'Agent is listening' : 'Connected';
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
