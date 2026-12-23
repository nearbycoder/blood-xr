// Joins an agent app that runs on the person's computer to `app.live`, and so to the console on the
// page and the panel in the headset: which one, whether it is busy, stopping it, and its requests for
// permission. The live server adds this file to a page only when it was started with --agent.
//
// It is an EventTarget too, for anything that wants more than `app.live` shows:
//   'state'     { state, agent, name, queued, choices, error }   state: off, starting, ready, working, waiting, failed
//   'progress'  { turn, text } or { turn, doing } or { turn, done, stopped }
//   'request'   { id, name, what, title, text, details, seconds }
//   'resolved'  { id, allowed }
//   agent.choose(id), agent.stop(), agent.renew(), agent.answer(id, allow)

const BUSY = ['starting', 'working', 'waiting'];

class Agent extends EventTarget {
  #socket = null; #live = null; #asked = null; #remark = ''; #last = '';
  state = { state: 'off', agent: null, name: null, queued: 0, choices: [] };
  /** Open requests by id, oldest first. The person sees one at a time. */
  requests = new Map();

  /** Listens on the page's one socket to the live server. */
  attach(socket) {
    this.#drop();
    this.#socket = socket;
    socket.addEventListener('message', (e) => {
      if (socket !== this.#socket) return;
      const m = JSON.parse(e.data);
      const kind = /^agent_(state|progress|request|resolved)$/.exec(m.type)?.[1];
      if (!kind) return;
      const { type, ...detail } = m;
      this.#take(kind, detail);
      this.dispatchEvent(new CustomEvent(kind, { detail }));
    });
    // The server takes the loss of the page the person spoke on as a refusal. This page forgets.
    socket.addEventListener('close', () => { if (socket === this.#socket) this.#drop(); });
  }

  /** Joins the client of the running experience: `app.live`. */
  join(live) {
    if (live === this.#live) return;
    this.#live = live;
    live.addEventListener('choose', (e) => { if (e.detail.id) this.choose(e.detail.id); });
    live.addEventListener('stop', () => this.stop());
    live.addEventListener('decision', ({ detail }) => {
      if (detail.id !== this.#asked) return;
      this.#asked = null;
      this.requests.delete(detail.id);
      if (this.#socket?.readyState !== 1) return this.#drop();
      this.answer(detail.id, detail.allow);
      // Not from within the event: the client is still putting this question away.
      queueMicrotask(() => this.#ask());
    });
    this.#show();
    this.#ask();
  }

  #take(kind, m) {
    if (kind === 'state') { this.state = m; this.#show(); } else if (kind === 'request') {
      this.requests.set(m.id, { ...m, until: performance.now() + m.seconds * 1000 });
      this.#ask();
    } else if (kind === 'resolved') {
      this.requests.delete(m.id);
      if (this.#asked === m.id) { this.#asked = null; this.#live?.ask(null); }
      this.#ask();
    } else this.#tell(m);
  }

  #show() {
    const { state, agent, name, choices } = this.state;
    const agents = choices.map((c) => ({ id: c.id, name: c.name }));
    if (agent && !agents.some((a) => a.id === agent)) agents.unshift({ id: agent, name });
    // A list needs something to be on before one is chosen.
    if (!agent && agents.length) agents.unshift({ id: '', name: 'Choose an agent' });
    this.#live?.setAgent({ id: agent ?? '', name: name ?? '', working: BUSY.includes(state), agents });
  }

  /** Puts the oldest open request to the person. A second would refuse the first, so it waits. */
  #ask() {
    if (this.#asked !== null || !this.#live) return;
    const [next] = this.requests.values();
    if (!next) return;
    this.#asked = next.id;
    this.#live.ask({
      id: next.id, title: `${next.name} asks: ${next.title}`, text: [next.text, next.details].filter(Boolean).join('\n\n'),
      seconds: Math.max(0, (next.until - performance.now()) / 1000),
    });
  }

  /** What it does on the way goes in the transcript. Its last words arrive as its answer. */
  #tell({ text, doing, done }) {
    if (text) this.#remark += text;
    if (doing) {
      const line = this.#remark.trim() || doing;
      if (line !== this.#last) this.#live?.dispatchEvent(new CustomEvent('note', { detail: { text: line } }));
      this.#last = line;
    }
    if (doing || done) this.#remark = '';
    if (done) this.#last = '';
  }

  #drop() {
    this.requests.clear();
    this.#remark = this.#last = '';
    if (this.#asked !== null) { this.#asked = null; this.#live?.ask(null); }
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
// that one address being opened. When client.js hands on what it doesn't know, this can go.
const Real = globalThis.WebSocket;
globalThis.WebSocket = class extends Real {
  constructor(url, protocols) {
    super(url, protocols);
    if (!String(url).endsWith('/live/socket')) return;
    agent.attach(this);
    // The client that opened it is only now being given to its app.
    const find = () => [...document.querySelectorAll('blood-xr')].map((e) => e.app).concat(globalThis.app).find((a) => a?.live)?.live;
    const look = () => { const live = find(); if (live) agent.join(live); else if (this.readyState < 2) setTimeout(look, 100); };
    look();
  }
};
