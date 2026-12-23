// What a tool call of an agent did, in plain words: a title, one line, and the details for whoever
// opens it. The adapters bring calls of an app's own tools down to a few kinds first:
//   command { command, cwd }, edit { files: [{ path, before, after } or { path, diff }] }, read { path, about },
//   search { what, where }, web { what }, and anything else under its own name.
import { basename } from 'node:path';
import { summary } from '../../../host/live/changes.js';
import { diff, line, printed, readable, visible } from './words.mjs';

/** While it runs, and once it has worked. */
const TITLES = {
  world_describe: ['Looking around', 'Looked around'], world_list: ['Looking for things', 'Looked for things'], world_get: ['Looking closely', 'Looked closely'],
  world_pointing: ['Looking where you point', 'Looked where you point'], world_screenshot: ['Looking at the picture', 'Looked at a picture'],
  scene_plan: ['Reading the room plan', 'Read the room plan'],
  world_edit: ['Changing the world', 'Changed the world'], model_help: ['Reading how to make models', 'Read how to make models'], model_keep: ['Keeping a model', 'Kept a model'], world_undo: ['Undoing', 'Took changes back'],
  background_start: ['Handing it over', 'Handed it over'], background_job: ['Seeing to work in the background', 'Saw to work in the background'],
  experience_tools: ['Looking around', 'Looked at what the experience can do'], experience_call: ['Using the experience', 'Used the experience'],
  browser_find: ['Looking for a picture of it', 'Found a picture and made it'], browser: ['Using the browser', 'Used the browser'], browser_pluck: ['Taking it out of the page', 'Took it out of the page'], browser_look: ['Looking at the page', 'Looked at the page'],
  source_read: ['Reading the code', 'Read the code'], source_write: ['Changing the code', 'Changed the code'], rebuild: ['Building', 'Built it'],
  worlds: ['Seeing to the worlds', 'Saw to the worlds'],
  agent_settings: ['Changing its settings', 'Looked at its settings'], frame_stats: ['Measuring', 'Measured'], live_status: ['Checking the connection', 'Checked the connection'],
  command: ['Running a command', 'Ran a command'], edit: ['Changing a file', 'Changed a file'], read: ['Reading', 'Read a file'], search: ['Searching', 'Searched'], web: ['Using the internet', 'Used the internet'],
};
/** Names adapters pass on as they are, for `doingWords` alone. */
const SAME = { execute: 'command', Bash: 'command', bash: 'command', file: 'edit', Edit: 'edit', Write: 'edit', write: 'edit', Read: 'read', Grep: 'search', Glob: 'search', grep: 'search', find: 'search', fetch: 'web', WebFetch: 'web', WebSearch: 'web' };

/** What a tool does, while it does it. */
export const doingWords = (name) => (TITLES[name] ?? TITLES[SAME[name]])?.[0] ?? 'Working';

/** Longer texts are cut where they are kept: this is for reading, and the whole file is on the computer. */
const MOST = 64_000;
const cut = (text) => (text.length > MOST ? `${text.slice(0, MOST)}\n… and ${text.length - MOST} more characters.` : text);
const part = (title, kind, text) => (text ? [{ title, kind, text: cut(text) }] : []);
const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const names = (files) => (files.length > 2 ? many(files.length, 'file') : files.map((f) => basename(String(f.path ?? ''))).join(' and '));

/** One operation of world_edit, or anything else that is a verb with settings. */
function operation({ op, entity, entities, ...rest }) {
  const on = entity ?? entities;
  return `${op}${on === undefined ? '' : ` ${readable(on)}`}${Object.keys(rest).length ? `: ${readable(rest)}` : ''}`;
}

/** The one line, from what it was given and, once there is one, from what came back. */
function about(tool, input, reply) {
  switch (tool) {
    case 'world_edit': return (reply && summary(input.operations, reply)) || many([].concat(input.operations ?? []).length, 'change');
    case 'world_undo': return input.redo ? 'put changes back' : input.steps > 1 ? many(input.steps, 'step') : '';
    case 'background_start': return String(input.title ?? '');
    case 'background_job': return [input.do, input.message].filter(Boolean).join(': ');
    case 'world_list': return [input.name, input.mesh, input.material].filter(Boolean).join(', ');
    case 'world_get': return readable(input.entities ?? '');
    case 'experience_call': return [String(input.name ?? '').replaceAll('_', ' '), input.args && readable(input.args)].filter(Boolean).join(': ');
    case 'source_read': return input.path ?? 'which files there are';
    case 'source_write': return `${input.content === undefined ? `${many(input.edits?.length ?? 0, 'edit')} in ${input.path}` : `wrote ${input.path}`}${input.rebuild ? ', then built it' : ''}`;
    case 'browser': return [input.do, input.to].filter(Boolean).join(' ');
    case 'browser_find': return input.next ? 'another one' : String(input.find ?? '');
    case 'browser_pluck': return reply?.taking ? `a ${readable(reply.taking)}` : '';
    case 'model_keep': return `${input.model ?? ''}, ${input.in === 'source' ? 'in the code' : 'in your library'}`;
    case 'rebuild': return input.show ? 'and put it into the world' : reply?.ms ? `in ${(reply.ms / 1000).toFixed(1)} s` : '';
    case 'agent_settings': return readable(input);
    case 'command': return input.command ?? '';
    case 'edit': return names(input.files ?? []);
    case 'read': return [basename(String(input.path ?? '')), input.about].filter(Boolean).join(', ');
    case 'search': return [input.what, input.where && `in ${input.where}`].filter(Boolean).join(' ');
    case 'web': return input.what ?? '';
    // The title of the rest says it all.
    default: return TITLES[tool] ? '' : readable(input ?? '');
  }
}

/** What it was given, laid out to be read. */
function given(tool, input, { before } = {}) {
  switch (tool) {
    case 'world_edit': return part('Changes', 'text', visible([].concat(input.operations ?? []).map(operation).join('\n')));
    case 'source_write': {
      const text = input.content === undefined
        ? (Array.isArray(input.edits) ? input.edits : []).map((e, i, all) => `${all.length > 1 ? `@ edit ${i + 1}\n` : ''}${diff(String(e?.find ?? ''), String(e?.replace ?? ''))}`).join('\n')
        : diff(before ?? '', String(input.content));
      return part(String(input.path), 'diff', visible(text));
    }
    case 'command': return [...part(input.cwd ? `Command, in ${input.cwd}` : 'Command', 'command', visible(input.command ?? ''))];
    case 'edit': return (input.files ?? []).slice(0, 20).flatMap((f) => part(String(f.path), 'diff', visible(f.diff ?? diff(f.before ?? '', f.after ?? ''))));
    default: {
      const { say, ...rest } = input && typeof input === 'object' ? input : { value: input };
      return part('Asked for', 'text', visible(Object.keys(rest).length ? readable(rest) : ''));
    }
  }
}

/** The JSON of a tool of ours, out of the tag that marks it as the world's. */
function parsed(text) {
  const inside = /^<from-world id="\w+">\n([^]*)\n<\/from-world id="\w+">$/.exec(text)?.[1] ?? text;
  try { return JSON.parse(inside); } catch { return inside; }
}

/** A result for people. A pairing code is for whoever sits at the computer. */
function came(tool, value) {
  if (tool === 'live_status' && value && typeof value === 'object') { const { to_connect: _, ...rest } = value; return readable(rest); }
  return typeof value === 'string' ? value : readable(value);
}

/** A call that has begun: `{ title, text, parts }`. */
export function begun(tool, input = {}) {
  return { title: TITLES[tool]?.[0] ?? `Using ${line(tool, 60)}`, text: line(about(tool, input)), parts: given(tool, input) };
}

/**
 * One that has ended. `content` is what came back, as MCP has it: `{ type: 'text', text }` and
 * `{ type: 'image', data, mimeType }`. `more.before` is the file as it was.
 */
export function ended(tool, input = {}, content = [], failed = false, more = {}) {
  const texts = content.filter((c) => c?.type === 'text' && c.text).map((c) => parsed(String(c.text)));
  const pictures = content.filter((c) => c?.type === 'image' && typeof c.data === 'string' && /^image\/(jpeg|png|webp)$/.test(c.mimeType));
  const reply = texts.find((t) => t && typeof t === 'object');
  const words = printed(texts.map((t) => came(tool, t)).join('\n\n')).trimEnd();
  const now = failed ? TITLES[tool]?.[0] ?? `Using ${line(tool, 60)}` : TITLES[tool]?.[1] ?? `Used ${line(tool, 60)}`;
  return {
    title: tool === 'agent_settings' && !failed && Object.keys(input).length ? 'Changed its settings' : now,
    text: line(about(tool, input, failed ? undefined : reply)),
    parts: [
      ...given(tool, input, more), ...pictures.map((c) => ({ title: 'Picture', kind: 'picture', data: c.data, type: c.mimeType })),
      ...part(failed ? 'What went wrong' : tool === 'command' ? 'What it wrote' : 'What came back', failed ? 'error' : 'text', words),
    ],
  };
}
