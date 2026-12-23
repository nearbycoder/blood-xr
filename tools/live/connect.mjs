// Adds the live editing tools to an agent you start yourself, with that app's own command.
// `node tools/live/connect.mjs claude`, and `--undo` to take them out again. It shows the command
// and asks before running it, and never edits an app's files itself.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { APPS } from './agents/apps.mjs';
import { agentEnv, checkArgs, which } from './agents/process.mjs';

const NAME = 'blood-xr';
const SERVER = fileURLToPath(new URL('./mcp.mjs', import.meta.url));

// What each app's own command takes, from its --help. `undo: null` means it has no command for that.
const WAYS = {
  claude: { add: (server) => ['mcp', 'add', '--scope', 'user', NAME, '--', ...server], undo: ['mcp', 'remove', '--scope', 'user', NAME] },
  codex: { add: (server) => ['mcp', 'add', NAME, '--', ...server], undo: ['mcp', 'remove', NAME] },
  agy: { add: (server) => ['mcp', 'add', NAME, '--', ...server], undo: ['mcp', 'remove', NAME] },
  pi: { add: (server) => ['mcp', 'add', NAME, '--exposure', 'direct', '--', ...server], undo: ['mcp', 'remove', NAME] },
  opencode: { add: (server) => ['mcp', 'add', '--global', NAME, '--', ...server], undo: null, by_hand: `OpenCode has no command to remove a server. Delete "${NAME}" under "mcp", "servers" in ~/.config/opencode/opencode.json.` },
  cursor: { add: null, undo: null, by_hand: `Cursor has no command to add or remove a server. Put this in ~/.cursor/mcp.json, or take "${NAME}" out of it to undo. In the terminal app, then run: cursor-agent mcp enable ${NAME}` },
  grok: { add: (server) => ['mcp', 'add', NAME, '--', ...server], undo: ['mcp', 'remove', NAME] },
};

const USAGE = `Usage: node tools/live/connect.mjs <agent> [--undo] [--local] [--yes]

  <agent>   ${Object.keys(WAYS).join(', ')}. Any other name prints settings to paste.
  --undo    take the tools out again
  --local   this computer only: leave out --wifi, so no headset can connect
  --yes     don't ask before running the command`;

/** The settings most apps that take MCP servers understand. */
const pasted = (server) => JSON.stringify({ mcpServers: { [NAME]: { command: server[0], args: server.slice(1) } } }, null, 2);

/** `{ command, args }` to run, or `{ text }` to show when there is nothing to run. */
export function plan(agent, { undo = false, local = false } = {}) {
  const server = ['node', SERVER, ...(local ? [] : ['--wifi'])];
  const app = APPS.find((a) => a.id === agent), way = WAYS[agent];
  if (!way) return { text: `${undo ? `Take "${NAME}" out of your agent's list of MCP servers.` : `Add this to your agent's list of MCP servers. The name of the outer key differs between apps.\n\n${pasted(server)}`}` };
  const args = undo ? way.undo : way.add?.(server);
  if (!args) return { text: `${way.by_hand}${undo ? '' : `\n\n${pasted(server)}`}` };
  return { command: app.command, args };
}

const quoted = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`);

export async function connect(argv, { input = process.stdin, output = process.stdout } = {}) {
  const say = (line) => output.write(`${line}\n`);
  const options = {};
  let agent = null;
  for (const a of argv) {
    if (['--undo', '--local', '--yes'].includes(a)) options[a.slice(2)] = true;
    else if (a.startsWith('-') || agent) { say(USAGE); return a === '--help' || a === '-h' ? 0 : 2; } else agent = a;
  }
  if (!agent) { say(USAGE); return 2; }
  const { command, args, text } = plan(agent, options);
  if (text) { say(text); return 0; }
  const exe = which(command);
  const app = APPS.find((a) => a.id === agent);
  if (!exe) { say(`${app.name} is not installed here: there is no "${command}" on the PATH. See ${app.install}`); return 1; }
  checkArgs(exe, args);
  say(`This will run ${app.name}'s own command, which changes its settings for you on this computer:\n\n  ${[command, ...args].map(quoted).join(' ')}\n`);
  if (!options.yes) {
    const ask = createInterface({ input, output });
    // The end of the input counts as no.
    const reply = await Promise.race([ask.question('Run it? [y/N] '), new Promise((no) => { ask.once('close', () => no('')); })]);
    ask.close();
    if (!/^y(es)?$/i.test(reply.trim())) { say('\nNothing was changed.'); return 1; }
  }
  const code = await new Promise((done) => {
    const child = spawn(exe, args, { env: agentEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => output.write(d));
    child.stderr.on('data', (d) => output.write(d));
    child.on('error', (e) => { say(e.message); done(1); });
    child.on('close', (c) => done(c ?? 1));
  });
  if (code) say(`\n${app.name} did not accept that, and says why above.${options.undo ? '' : ` If the tools are there already, take them out first: node tools/live/connect.mjs ${agent} --undo`}`);
  else if (options.undo) say(`\nDone. ${app.name} no longer has the tools.`);
  else say(`\nDone. Start ${app.name} in this folder and say: "Start live editing for hello and wait for me."\nTo undo: node tools/live/connect.mjs ${agent} --undo`);
  return code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await connect(process.argv.slice(2));
