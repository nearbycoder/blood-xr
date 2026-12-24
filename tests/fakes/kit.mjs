// A PATH with only fake agent apps on it, and a stand-in for the bridge.
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Own } from '../../tools/live/own.mjs';

const SPEAKS = { claude: 'claude', codex: 'codex', pi: 'pi', agy: 'acp', opencode: 'acp', 'cursor-agent': 'acp', grok: 'acp', 'my-agent': 'acp' };
export const repo = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

/** Installs the named fakes for one test, and takes them away again after it. */
export function install(t, names = Object.keys(SPEAKS)) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'bxr-fakes-')));
  const bin = join(folder, 'bin');
  mkdirSync(bin);
  for (const name of names) {
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${join(repo, 'tests/fakes', `${SPEAKS[name] ?? name}.mjs`)}' '${name}' "$@"\n`);
    chmodSync(file, 0o755);
  }
  const before = { PATH: process.env.PATH, FAKE_FOLDER: process.env.FAKE_FOLDER };
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  process.env.FAKE_FOLDER = folder;
  // Hooks run in the order they were added, and what uses the folder has to end before it goes. An agent that was
  // told to end may still write its last line, so the folder is tried again for a second.
  const ends = [];
  const undo = async () => { for (const end of ends.reverse()) await end(); process.env.PATH = before.PATH; if (before.FAKE_FOLDER === undefined) delete process.env.FAKE_FOLDER; else process.env.FAKE_FOLDER = before.FAKE_FOLDER; rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); };
  t.after(undo);
  return {
    ends, folder, bin, home: join(folder, 'home'),
    set: (what) => writeFileSync(join(folder, 'set.json'), JSON.stringify(what)),
    get log() { return existsSync(join(folder, 'log.jsonl')) ? readFileSync(join(folder, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []; },
  };
}

/** A bridge with one page, which keeps what it was sent. */
export function fakeBridge({ mode = 'flat', root = repo, browse, screenshot = {}, kept = join(tmpdir(), 'bxr-no-code') } = {}) {
  const sent = [], said = [], edits = [];
  const keep = (m) => { sent.push(m); bridge.emit('sent', m); };
  const peer = { name: 'Quest 3', experience: 'hello', mode, problems: [], ws: { send: (text) => keep(JSON.parse(text)) } };
  const bridge = Object.assign(new EventEmitter(), {
    root, browse, peers: [peer], speaker: peer, experience: 'hello', hearing: false, wifi: false, addresses: ['http://localhost:1'],
    pairing: { code: () => ({ code: '123456', seconds: 300 }), link: () => 'link', paired: [] },
    choose: () => [peer], speakSoon() {}, tell: keep, sent, said, edits,
    // Worlds of theirs with code of their own: the folders are real, and nobody has a copy of one.
    own: new Own(root, kept), worlds: { from: () => [] }, part() {},
    codeOf: (p) => bridge.own.of(p.world?.id) ?? p.experience,
    async ask(_, method, params) {
      if (method === 'say') { said.push(params.text); bridge.emit('spoken', params.text); return { reply: { ok: true } }; }
      if (method === 'screenshot') return screenshot;
      if (method === 'here') return { here: bridge.here !== false };
      const op = params?.request?.op;
      if (params?.request?.name === '@busy') return { reply: { ok: true, result: bridge.round ?? '' } };
      if (op === 'describe') return { reply: { ok: true, entities: 2, named: [{ id: '1:2', name: 'cube' }], meshes: [{ mesh: 'box', size: [0.3, 0.3, 0.3], used_by: 2 }], materials: [{ material: 'red', used_by: 2 }] } };
      if (op === 'tools') return { reply: { ok: true, tools: [{ name: 'spin', description: 'Set how fast the ring turns.' }] } };
      edits.push({ method, params });
      return { reply: { ok: true, results: [{ ok: true }] } };
    },
    /** The person says something; resolves with what is said back. */
    say: (text) => new Promise((done) => { bridge.once('spoken', done); bridge.emit('said', { text, how: 'spoken', device: peer.name, pointing: { best: '1:2', right_hand: { id: '1:2', name: 'cube', mesh: 'box', material: 'red', scale: [2, 1, 1] } } }); }),
    /** Resolves with the next message to the page that `is` accepts. */
    until: (is) => new Promise((done) => { const f = (m) => { if (is(m)) { bridge.off('sent', f); done(m); } }; bridge.on('sent', f); }),
  });
  return bridge;
}
