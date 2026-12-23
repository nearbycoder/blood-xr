// The agent apps this can start, and what each says about itself. Nothing here opens an app's
// files: the version and the sign-in come from commands of its own.
import { execFile } from 'node:child_process';
import { AcpAgent } from './acp.mjs';
import { ClaudeAgent } from './claude.mjs';
import { CodexAgent } from './codex.mjs';
import { PiAgent } from './pi.mjs';
import { AgentFault, agentEnv, checkArgs, which } from './process.mjs';

const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

// OpenCode allows everything unless told otherwise, so tell it to ask. The last match wins.
// `execute` runs code that can reach the internet without a question, so it goes; our tools are then offered one by one.
// Its automations would start turns that nobody spoke.
const OPENCODE_RULES = [
  { action: '*', resource: '*', effect: 'ask' },
  { action: 'execute', resource: '*', effect: 'deny' }, { action: 'automation_*', resource: '*', effect: 'deny' },
  ...['read', 'glob', 'grep', 'blood-xr_*'].map((action) => ({ action, resource: '*', effect: 'allow' })),
  { action: 'read', resource: '*.env', effect: 'ask' }, { action: 'read', resource: '*.env.*', effect: 'ask' },
  { action: 'external_directory', resource: '*', effect: 'ask' },
];

function openCodeEnv() {
  const own = json(process.env.OPENCODE_CONFIG_CONTENT ?? '{}');
  if (!own) throw new AgentFault('failed', 'OPENCODE_CONFIG_CONTENT is set here but is not plain JSON, so the permission rules can\'t be added to it.');
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...own, permissions: [...(own.permissions ?? []), ...OPENCODE_RULES] }) };
}

/**
 * `least` is the oldest version known to have what is used here, where its makers' documents say.
 * `signedIn` runs the app's own command and returns true, false or null when it doesn't say.
 */
export const APPS = [
  {
    id: 'claude', name: 'Claude Code', command: 'claude', least: '2.1.302', install: 'https://code.claude.com/docs/en/setup', login: 'claude auth login', agent: ClaudeAgent,
    status: ['auth', 'status', '--json'], signedIn: ({ out }) => json(out)?.loggedIn ?? null,
  },
  {
    id: 'codex', name: 'Codex', command: 'codex', install: 'https://learn.chatgpt.com/docs/codex-cli', login: 'codex login', agent: CodexAgent,
    status: ['login', 'status'], signedIn: ({ out, code }) => (/not logged in/i.test(out) ? false : code === 0 && /logged in/i.test(out) ? true : null),
  },
  {
    id: 'agy', name: 'Antigravity', command: 'agy', install: 'https://antigravity.google/docs/cli', login: 'agy login', agent: AcpAgent, args: ['acp'],
  },
  {
    id: 'pi', name: 'Pi', command: 'pi', least: '1.6.0', install: 'https://pi.dev', login: 'pi auth login <provider>', agent: PiAgent,
  },
  {
    id: 'opencode', name: 'OpenCode', command: 'opencode', least: '2.0.0', install: 'https://opencode.ai/docs', login: 'opencode auth login', agent: AcpAgent, args: ['acp'], env: openCodeEnv,
    status: ['auth', 'list', '--format', 'json'], signedIn: ({ out }) => { const list = json(out); return Array.isArray(list) ? list.length > 0 : null; },
  },
  {
    id: 'cursor', name: 'Cursor', command: 'cursor-agent', install: 'https://cursor.com/docs/cli', login: 'cursor-agent login', agent: AcpAgent, args: ['acp'],
    status: ['status', '--format', 'json'], signedIn: ({ out }) => json(out)?.isAuthenticated ?? null,
  },
  {
    id: 'grok', name: 'Grok', command: 'grok', install: 'https://docs.x.ai/build/overview', login: 'grok login', agent: AcpAgent, args: ['--no-auto-update', '--permission-mode', 'default', 'agent', 'stdio'],
    status: ['models'], signedIn: ({ out }) => (/not authenticated/i.test(out) ? false : /logged in|authenticated/i.test(out) ? true : null),
  },
];

/** Splits a command line the way a person quotes one. No shell sees it. */
export function splitCommand(text) {
  const parts = [...text.matchAll(/(?:"([^"]*)"|'([^']*)'|[^\s"']+)+/g)].map(([whole]) => whole.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
  if (!parts.length) throw new AgentFault('failed', '--agent-command takes a command, such as "my-agent acp".');
  return parts;
}

/** An app of the person's own that speaks the Agent Client Protocol. */
export function customApp(text) {
  const [command, ...args] = splitCommand(text);
  checkArgs(command, args);
  return { id: 'custom', name: command.split(/[\\/]/).pop(), command, login: null, agent: AcpAgent, args };
}

/** Runs one of an app's own short commands. */
export function run(exe, args, seconds = 15) {
  checkArgs(exe, args);
  return new Promise((done) => {
    execFile(exe, args, { timeout: seconds * 1000, env: agentEnv(), maxBuffer: 4 << 20 }, (error, stdout, stderr) => {
      done({ code: error ? (typeof error.code === 'number' ? error.code : null) : 0, out: `${stdout}\n${stderr}`.trim() === String(stdout).trim() ? stdout : `${stdout}${stderr}` });
    }).stdin?.end();
  });
}

const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

/** `{ exe, version, old, signedIn }` for one app. `signedIn` is null when it has no command that says. */
export async function inspect(app) {
  const exe = which(app.command);
  if (!exe) return { exe: null, version: null, old: false, signedIn: null };
  if (app.id === 'custom') return { exe, version: null, old: false, signedIn: null };
  const [v, s] = await Promise.all([run(exe, ['--version']), app.status ? run(exe, app.status) : null]);
  const version = /\d+\.\d+(\.\d+)?/.exec(v.out)?.[0] ?? null;
  return { exe, version, old: !!(app.least && version && older(version, app.least)), signedIn: s ? app.signedIn(s) : null };
}

/** The lines `--agents` prints. */
export async function describeApps(apps = APPS) {
  const rows = await Promise.all(apps.map(async (app) => {
    const i = await inspect(app);
    const state = !i.exe ? 'not installed'
      : i.old ? `too old: needs ${app.least} or newer`
        : i.signedIn === true ? 'says it is signed in'
          : i.signedIn === false ? `says it is not signed in: run ${app.login}`
            : 'has no command that says whether it is signed in';
    return [app.id, app.name, i.version ?? '', state];
  }));
  const wide = [0, 1, 2].map((c) => Math.max(...rows.map((r) => r[c].length)));
  return rows.map((r) => `  ${r[0].padEnd(wide[0])}  ${r[1].padEnd(wide[1])}  ${r[2].padEnd(wide[2])}  ${r[3]}`);
}
