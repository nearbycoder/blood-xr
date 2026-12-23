// What the panel in the headset is told of the conversation.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Log } from '../../host/live/log.js';
import { PanelLog, cut } from '../../host/live/panel-log.js';

/** A client with a server that is this test, and a panel that keeps lines as engine/live/panel_feed.blood does. */
function setup() {
  const live = Object.assign(new EventTarget(), { sent: [], state: { agent: {}, talking: false }, send(m) { this.sent.push(m); return true; } });
  live.log = new Log(live);
  const panel = { open: true, seen: true, told: [], lines: [], inside: [], picture() {}, tell(m) {
    this.told.push(m);
    if (m.chat) this.lines = take(this.lines, m.chat);
    if (m.detail) this.inside = take(this.inside, m.detail);
  } };
  const log = new PanelLog(live, () => panel);
  let now = 1000;
  const hear = (message) => live.dispatchEvent(new CustomEvent('message', { detail: message }));
  return { live, panel, log, hear, step: (ms = 300) => { now += ms; log.drawn(now); }, texts: () => panel.lines.map((l) => l.title ?? l.text) };
}

function take(have, { drop = 0, before = [], keep, lines = [] }) {
  let out = [...before, ...have.slice(drop)];
  if (keep !== undefined) out = out.slice(0, keep);
  for (const l of lines) {
    const at = out.findIndex((x) => x.key === l.key);
    if (at < 0) out.push(l); else out[at] = 'who' in l ? l : { ...out[at], ...l };
  }
  assert.equal(new Set(out.map((l) => l.key)).size, out.length, 'no line is there twice');
  return out;
}

const said = (n, text = `line ${n}`) => ({ n, who: 'agent', name: 'Codex', text });
const did = (n, more) => ({ n, who: 'step', title: 'Ran a command', text: 'ls', state: 'done', ms: 1200, peek: 'a b', ...more });
const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => said(from + i));

test('the panel is told only what changed, and ends with the same lines', () => {
  const { live, panel, hear, step, texts } = setup();
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: lines(41, 80), last: true });
  step();
  assert.equal(texts().length, 40);
  assert.equal(panel.told.at(-1).chat.more, true);
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [said(81)] });
  step();
  assert.equal(panel.told.at(-1).chat.lines.length, 1);
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: lines(1, 40) });
  step();
  assert.deepEqual([panel.told.at(-1).chat.before.length, panel.told.at(-1).chat.lines.length, panel.told.at(-1).chat.more], [40, 0, false]);
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [did(82, { state: 'running', ms: 0 })] });
  step();
  assert.equal(texts().at(-1), '● Ran a command');
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [did(82), said(83)] });
  step();
  assert.deepEqual(texts().slice(-2), ['✓ Ran a command', 'Codex: line 83']);
  assert.equal(panel.told.at(-1).chat.lines.length, 2);

  live.log.level = 'answers';
  step();
  assert.equal(texts().length, 82);
  live.log.level = 'all';
  step();
  assert.equal(texts().length, 83);
  assert.equal(panel.lines.at(-2).peek, 'a b');
  const n = panel.told.length;
  step(); step();
  assert.equal(panel.told.length, n, 'nothing new, nothing told');

  hear({ type: 'agent_lines', talk: 2, start: 1, lines: [], last: true });
  step();
  assert.deepEqual(texts(), []);
});

test('closed, it is told nothing, and opened, all of it', () => {
  const { panel, hear, step, texts } = setup();
  panel.open = false;
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: lines(1, 5), last: true });
  step();
  assert.equal(panel.told.length, 0);
  panel.open = true;
  step();
  assert.equal(texts().length, 5);
});

test('words that are still coming are shown a few times a second, and then make way for the line', () => {
  const { panel, hear, step, texts } = setup();
  for (let i = 0; i < 20; i++) { hear({ type: 'agent_progress', turn: 1, text: `word${i} ` }); step(16); }
  assert.ok(panel.told.length <= 3, `${panel.told.length} times`);
  step();
  assert.match(texts().at(-1), /word19$/);
  hear({ type: 'agent_progress', turn: 1, done: true });
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [said(1, 'all of it')] });
  step();
  assert.deepEqual(texts(), ['Codex: all of it']);
});

test('what is inside a tool call comes in pieces, and again when it has ended', async () => {
  const { live, panel, log, hear, step } = setup();
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [did(1, { state: 'running', ms: 0 })], last: true });
  step();
  log.open(panel.lines[0].key);
  assert.equal(panel.told.at(-1).detail.fresh, true);
  assert.deepEqual(live.sent.at(-1), { type: 'agent', do: 'open', n: 1 });
  hear({ type: 'agent_step', talk: 1, n: 1, parts: [{ part: 0, title: 'Command', kind: 'command', from: 0, text: 'ls', size: 2 }] });
  assert.deepEqual(panel.inside.map((l) => l.text), ['Command', 'ls']);

  hear({ type: 'agent_lines', talk: 1, start: 1, lines: [did(1)] });
  await null; await null;
  assert.deepEqual(live.sent.at(-1), { type: 'agent', do: 'open', n: 1 }, 'it asks for the result');
  const long = Array.from({ length: 900 }, (_, i) => `row ${i}\n`).join('');
  hear({ type: 'agent_step', talk: 1, n: 1, parts: [{ part: 0, title: 'Command', kind: 'command', from: 0, text: 'ls', size: 2 }, { part: 1, title: 'What came back', kind: 'text', from: 0, text: long.slice(0, 6000), size: long.length }] });
  const more = panel.inside.at(-1);
  assert.equal(more.who, 9);
  log.more(more.key);
  assert.deepEqual(live.sent.at(-1), { type: 'agent', do: 'open', n: 1, part: 1, from: 6000 });
  hear({ type: 'agent_step', talk: 1, n: 1, parts: [{ part: 1, title: 'What came back', kind: 'text', from: 6000, text: long.slice(6000), size: long.length }] });
  assert.equal(panel.inside.slice(3).map((l) => l.text).join(''), long);
  assert.ok(panel.told.at(-1).detail.lines.length < panel.inside.length - 3, 'the beginning is not sent again');
});

test('a long text is cut at the ends of its lines, and never inside a character', () => {
  const text = `${'a line of it\n'.repeat(300)}${'😀'.repeat(1700)}`;
  const pieces = cut(text);
  assert.equal(pieces.join(''), text);
  for (const p of pieces) assert.ok(!/^[\udc00-\udfff]/.test(p));
  assert.deepEqual(cut(text.slice(0, 3000)).slice(0, 2), pieces.slice(0, 2));
  assert.deepEqual(cut(''), ['']);
});

test('what goes on in the background stays out of the conversation, and has a log of its own', () => {
  const { live, hear, step, texts } = setup();
  const job = new Log(live, 'job1');
  hear({ type: 'agent_lines', talk: 1, start: 1, lines: lines(1, 3), last: true });
  hear({ type: 'agent_lines', talk: 7, start: 1, lines: [did(1)], job: 'job1' });
  hear({ type: 'agent_lines', talk: 8, start: 1, lines: [did(1)], job: 'job2' });
  live.dispatchEvent(new CustomEvent('note', { detail: { text: 'Something new.' } }));
  step();
  assert.deepEqual(texts(), ['Codex: line 1', 'Codex: line 2', 'Codex: line 3', 'Something new.']);
  assert.deepEqual(job.lines.map((l) => l.title), ['Ran a command']);
  job.open(job.lines[0]);
  assert.deepEqual(live.sent.at(-1), { type: 'agent', do: 'open', n: 1, job: 'job1' });
  hear({ type: 'agent_step', talk: 7, n: 1, parts: [{ title: '', kind: 'text', text: 'ls', size: 2 }], job: 'job1' });
  assert.equal(job.lines[0].parts.length, 1);
});
