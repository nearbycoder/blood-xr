// Joins an agent app that runs on the person's computer to `app.live`, and so to the console on the
// page and the panel in the headset: which one, whether it is busy, stopping it, and its requests for
// permission. The live server adds this file to a page only when it was started with --agent.
//
// It is an EventTarget too, for anything that wants more than `app.live` shows:
//   'state'     { state, agent, name, queued, choices, error }   state: off, starting, ready, working, waiting, failed
//   'models'    { agent, model, effort, models }   what it can use and uses now
//   'progress'  { turn, text } or { turn, doing } or { turn, done, stopped }
//   'request'   { id, name, what, title, text, details, seconds }
//   'resolved'  { id, allowed }
//   agent.choose(id), agent.stop(), agent.use(model, effort), agent.asking(on), agent.renew(), agent.answer(id, allow)

const BUSY = ['starting', 'working', 'waiting'];

class Agent extends EventTarget {
  #live = null; #asked = null; #remark = ''; #last = '';
  state = { state: 'off', agent: null, name: null, queued: 0, choices: [] };
  models = null;
  /** Open requests by id, oldest first. The person sees one at a time. */
  requests = new Map();

  /** Joins `app.live`, and listens to what the server tells it that it doesn't know itself. */
  join(live) {
    this.#live = live;
    live.addEventListener('message', ({ detail: { type, ...detail } }) => {
      const kind = /^agent_(state|models|progress|request|resolved)$/.exec(type)?.[1];
      if (!kind) return;
      this.#take(kind, detail);
      this.dispatchEvent(new CustomEvent(kind, { detail }));
    });
    // The server takes the loss of the page the person spoke on as a refusal. This page forgets.
    live.addEventListener('lost', () => this.#drop());
    live.addEventListener('choose', (e) => { if (e.detail.id) this.choose(e.detail.id); });
    live.addEventListener('model', ({ detail }) => this.use(detail.model, detail.effort));
    live.addEventListener('asking', ({ detail }) => this.asking(detail.on));
    live.addEventListener('stop', () => this.stop());
    live.addEventListener('decision', ({ detail }) => {
      if (detail.id !== this.#asked) return;
      this.#asked = null;
      this.requests.delete(detail.id);
      this.answer(detail.id, detail.allow);
      // Not from within the event: the client is still putting this question away.
      queueMicrotask(() => this.#ask());
    });
    this.#show();
    this.#ask();
  }

  #take(kind, m) {
    if (kind === 'state') { this.state = m; this.#show(); } else if (kind === 'models') { this.models = m; this.#show(); } else if (kind === 'request') {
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
    const m = this.models?.agent === agent ? this.models : null;
    this.#live?.setAgent({
      id: agent ?? '', name: name ?? '', working: BUSY.includes(state), agents, model: this.state.model ?? '', asks: this.state.asks !== false, web: this.state.web === true,
      models: { list: m?.models ?? [], model: m?.model ?? '', effort: m?.effort ?? '' },
    });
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

  #send(message) { this.#live?.send({ type: 'agent', ...message }); }
  choose(agent) { this.#send({ do: 'choose', agent }); }
  use(model, effort) { this.#send({ do: 'model', model, effort }); }
  /** Off, whatever the agent wants to do on the computer is allowed without a question. */
  asking(on) { this.#send({ do: 'asking', on: on !== false }); }
  stop() { this.#send({ do: 'stop' }); }
  /** A new conversation with the same agent. */
  renew() { this.#send({ do: 'new' }); }
  answer(id, allow) { this.#send({ do: 'answer', id, allow: allow === true }); }
}

export const agent = new Agent();

// The server puts this file in the page ahead of the experience, so it is here to be told.
addEventListener('bxr-live', (e) => agent.join(e.detail));
