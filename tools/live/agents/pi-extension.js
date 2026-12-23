// Loaded by Pi, for one session, with `--extension`. It adds the tools for the world and asks the
// person before Pi does anything else with an effect. An error in here blocks the tool, as Pi promises.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOOKS = new Set(['read', 'grep', 'find', 'ls']);
// These only pass on calls that come through here themselves.
const CARRIES = new Set(['codemode', 'tool_search']);

function inside(cwd, path = '.') {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const root = real(cwd), at = real(resolve(cwd, String(path).replace(/^@/, '').replace(/^~(?=\/|$)/, homedir())));
  return (at === root || at.startsWith(root + sep)) && !/(^|[/\\])\.env(\.|$)/.test(at);
}

export function requestFor(name, input, cwd) {
  if (name.startsWith('mcp__blood_xr__') || CARRIES.has(name)) return null;
  if (LOOKS.has(name)) return inside(cwd, input.path) ? null : { what: 'file', title: 'Read a file outside the project', text: String(input.path), more: input };
  if (name === 'bash') return { what: 'command', title: 'Run a command', text: input.command, more: input };
  if (name === 'write' || name === 'edit') return { what: 'file', title: 'Change a file', text: input.path, more: input };
  return { what: 'tool', title: `Use ${name}`, text: '', more: input };
}

export default function (pi) {
  pi.registerMcpServer('blood-xr', {
    command: process.env.BXR_LIVE_NODE ?? 'node', args: [fileURLToPath(new URL('../mcp.mjs', import.meta.url)), '--join', process.env.BXR_LIVE_JOIN],
    exposure: 'direct', description: 'The 3D world the person is in: see it, change it, and change its source.',
  });
  // Its presence is how Blood XR knows that this file was loaded.
  pi.registerCommand('blood-xr-asks', { description: 'Blood XR asks before tools are used', handler: async () => {} });
  pi.on('tool_call', async (event, ctx) => {
    const request = requestFor(event.toolName, event.input ?? {}, ctx.cwd);
    if (!request || await ctx.ui.confirm('blood-xr', JSON.stringify(request))) return;
    return { block: true, reason: 'The person did not allow this. Carry on without it, or say what you need and why.' };
  });
}
