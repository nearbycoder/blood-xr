// What an agent does in the background, as this page knows it: a list the live server keeps and sends
// whenever something about it changes. The console on the page and the panel in the headset show it.
import { Log } from './log.js';

const LIVE = ['waiting', 'ready', 'working', 'joining'];
/** A row that has ended says so in one word. */
const ENDS = { done: 'Done', failed: 'It didn\'t work out', stopped: 'Stopped', undone: 'Taken back' };

/**
 * A row is `{ id, title, state, ms }` with, while it goes on, `doing` in plain words, and afterwards `result`,
 * `files` (how many it changed) and `undo` (whether it can be taken back). `state` is waiting, working, joining,
 * ready (finished, and waiting for a good moment), done, failed, stopped or undone.
 *
 * Events: 'change'.
 */
export class Jobs extends EventTarget {
  #live; #logs = new Map(); #at = 0;
  list = [];

  constructor(live) {
    super();
    this.#live = live;
    live.addEventListener('message', ({ detail: m }) => { if (m.type === 'agent_jobs') this.#take(m.jobs); });
    // The server sends it again to whoever comes back.
    live.addEventListener('lost', () => this.#take([]));
  }

  #take(list) {
    this.list = list;
    this.#at = performance.now();
    for (const id of this.#logs.keys()) if (list.length && !list.some((j) => j.id === id)) this.#logs.delete(id);
    this.dispatchEvent(new Event('change'));
  }

  get(id) { return this.list.find((j) => j.id === id); }
  going(job) { return LIVE.includes(job.state); }
  /** Those that go on, which undo leaves alone. */
  get running() { return this.list.filter((j) => this.going(j)); }

  /** The small sign of it all, or nothing. */
  get sign() {
    const { running } = this, ready = running.filter((j) => j.state === 'ready').length;
    if (ready) return ready === 1 ? '1 is ready' : `${ready} are ready`;
    if (running.length) return `${running.length} going on`;
    return this.list.length ? `${this.list.length} finished` : '';
  }

  /** What one is doing or came to, and for how long, on one line. */
  about(job) {
    const minutes = Math.floor((job.ms + (this.going(job) ? performance.now() - this.#at : 0)) / 60_000);
    const time = minutes ? `${minutes} min` : 'less than a minute';
    if (this.going(job)) return [job.ahead > 1 ? `Waits, after ${job.ahead - 1} more` : job.doing, time].filter(Boolean).join('  ·  ');
    const files = job.files ? `${job.files} ${job.files === 1 ? 'file' : 'files'} changed` : '';
    return [ENDS[job.state] ?? '', time, files].filter(Boolean).join('  ·  ');
  }

  /** What it did, step by step. It fills itself. */
  log(id) {
    let log = this.#logs.get(id);
    if (!log) this.#logs.set(id, log = new Log(this.#live, id));
    log.fetch();
    return log;
  }

  stop(id) { this.#send(id, 'stop'); }
  /** Takes a finished one out of the code again. */
  undo(id) { this.#send(id, 'undo'); }
  /** Puts in one that is ready, without waiting for the end of a round. */
  put(id) { this.#send(id, 'put'); }
  #send(job, what) { this.#live.send({ type: 'agent', do: 'job', job, what }); }
}
