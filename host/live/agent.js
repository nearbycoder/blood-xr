// The page's side of an agent app that runs on the person's computer: which one, what it is doing,
// a stop button, and its requests for permission. The live server adds this file to a page only
// when it was started with --agent. What the agent answers arrives as before, as a 'reply' of app.live.
//
// It is an EventTarget, so an in-world panel can import it and draw its own:
//   'state'     { state, agent, name, queued, choices, error }   state: off, starting, ready, working, waiting, failed
//   'progress'  { turn, text } or { turn, doing } or { turn, done, stopped }
//   'request'   { id, name, what, title, text, details, seconds }
//   'resolved'  { id, allowed }
//   agent.choose(id), agent.stop(), agent.renew(), agent.answer(id, allow)

class Agent extends EventTarget {
  #socket = null;
  state = { state: 'off', agent: null, name: null, queued: 0, choices: [] };
  requests = new Map();

  /** Listens on the page's one socket to the live server. */
  attach(socket) {
    this.#socket = socket;
    socket.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const kind = /^agent_(\w+)$/.exec(m.type)?.[1];
      if (!kind) return;
      const { type, ...detail } = m;
      if (kind === 'state') this.state = detail;
      if (kind === 'request') this.requests.set(m.id, detail);
      if (kind === 'resolved') this.requests.delete(m.id);
      this.dispatchEvent(new CustomEvent(kind, { detail }));
    });
    // Requests are sent again on connecting, if they are still open.
    socket.addEventListener('close', () => {
      for (const id of [...this.requests.keys()]) { this.requests.delete(id); this.dispatchEvent(new CustomEvent('resolved', { detail: { id, allowed: false } })); }
    });
  }

  #send(message) { if (this.#socket?.readyState === 1) this.#socket.send(JSON.stringify({ type: 'agent', ...message })); }
  choose(agent) { this.#send({ do: 'choose', agent }); }
  stop() { this.#send({ do: 'stop' }); }
  /** A new conversation with the same agent. */
  renew() { this.#send({ do: 'new' }); }
  answer(id, allow) { this.#send({ do: 'answer', id, allow: allow === true }); }
}

export const agent = new Agent();

// client.js opens the socket and keeps it to itself. This file is loaded first, so it can watch for
// that one address being opened. When client.js calls `agent.attach(ws)` itself, this can go.
const Real = globalThis.WebSocket;
globalThis.WebSocket = class extends Real {
  constructor(url, protocols) {
    super(url, protocols);
    if (String(url).endsWith('/live/socket')) agent.attach(this);
  }
};

const STYLE = `
:host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 11; width: min(340px, calc(100vw - 32px)); font: 14px/1.45 system-ui, sans-serif; color: #e8e9ec; }
* { box-sizing: border-box; font: inherit; color: inherit; }
section { padding: 12px 14px; border-radius: 12px; background: #1b1e24; box-shadow: 0 8px 32px #0008; }
.row { display: flex; align-items: center; gap: 8px; }
select { flex: 1; min-width: 0; height: 36px; padding: 0 8px; border: 1px solid #3a3f4a; border-radius: 8px; background: #14161a; font-weight: 600; }
button { height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: #353a45; font-weight: 600; cursor: pointer; }
button:hover { background: #434956; }
p { margin: 8px 0 0; color: #aeb3bd; overflow-wrap: anywhere; max-height: 7.3em; overflow: auto; }
p.bad { color: #ff9aa1; }
article { margin-top: 12px; padding-top: 12px; border-top: 1px solid #3a3f4a; }
article b { font-weight: 600; } article .row { margin-top: 10px; }
pre { margin: 8px 0; padding: 8px 10px; max-height: 30vh; overflow: auto; border-radius: 8px; background: #14161a; font: 12px/1.45 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
summary { cursor: pointer; color: #aeb3bd; }
.yes { background: #1f6b41; } .yes:hover { background: #278552; }
:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
[hidden] { display: none !important; }
@media (max-width: 760px) { :host { bottom: auto; top: 16px; } }`;

const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

function createPanel() {
  const host = make('bxr-live-agent');
  const root = host.attachShadow({ mode: 'closed' });
  const pick = make('select', { ariaLabel: 'Agent' });
  const stop = make('button', { type: 'button', textContent: 'Stop', hidden: true });
  const fresh = make('button', { type: 'button', textContent: 'New', title: 'Start a new conversation', hidden: true });
  const line = make('p', { role: 'status' });
  const asks = make('div');
  root.append(make('style', { textContent: STYLE }), make('section', {}, make('div', { className: 'row' }, pick, fresh, stop), line, asks));
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());
  pick.onchange = () => { if (pick.value) agent.choose(pick.value); };
  stop.onclick = () => agent.stop();
  fresh.onclick = () => agent.renew();

  const WORDS = { off: 'Pick one to talk to. It runs on your computer.', starting: 'Starting', ready: 'Ready. Say or type something.', working: 'Working', waiting: 'Waiting for you to allow something.' };
  let said = '', turn = 0;
  const show = () => {
    const s = agent.state;
    const choices = s.agent && !s.choices.some((c) => c.id === s.agent) ? [{ id: s.agent, name: s.name }, ...s.choices] : s.choices;
    pick.replaceChildren(...(s.agent ? [] : [make('option', { value: '', textContent: choices.length ? 'Choose an agent' : 'No agent found' })]),
      ...choices.map((c) => make('option', { value: c.id, textContent: c.name, selected: c.id === s.agent })));
    const busy = ['starting', 'working', 'waiting'].includes(s.state);
    stop.hidden = !busy;
    fresh.hidden = busy || !s.agent;
    line.className = s.state === 'failed' ? 'bad' : '';
    line.textContent = `${s.error?.text ?? WORDS[s.state] ?? ''}${s.queued ? ` ${s.queued} more waiting.` : ''}`;
  };
  agent.addEventListener('state', show);
  agent.addEventListener('progress', ({ detail: p }) => {
    if (p.done) return;
    if (p.turn !== turn || p.doing) said = '';
    turn = p.turn;
    said += p.text ?? '';
    line.textContent = p.doing ?? said;
    line.scrollTop = line.scrollHeight;
  });
  const cards = new Map();
  agent.addEventListener('request', ({ detail: r }) => {
    // A stray press of Enter or Space must not allow anything, so nothing here takes the focus.
    const yes = make('button', { type: 'button', className: 'yes', textContent: 'Allow once', onclick: (e) => { if (e.isTrusted) agent.answer(r.id, true); } });
    const no = make('button', { type: 'button', textContent: 'Refuse', onclick: () => agent.answer(r.id, false) });
    const card = make('article', { ariaLive: 'assertive' }, make('b', { textContent: `${r.name} asks: ${r.title}` }),
      ...(r.text ? [make('pre', { textContent: r.text })] : []),
      ...(r.details && r.details !== '{}' ? [make('details', { open: !r.text || r.what === 'file' }, make('summary', { textContent: 'All of it' }), make('pre', { textContent: r.details }))] : []),
      make('div', { className: 'row' }, no, yes));
    cards.get(r.id)?.remove();
    cards.set(r.id, card);
    asks.append(card);
  });
  agent.addEventListener('resolved', ({ detail }) => { cards.get(detail.id)?.remove(); cards.delete(detail.id); });
  show();
  document.body.append(host);
}

if (document.body) createPanel(); else addEventListener('DOMContentLoaded', createPanel, { once: true });
