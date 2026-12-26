// A copy of the repository with its own bridge, and an MCP client speaking to it as an agent would.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromeArgs, headless, wait } from './browser.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const iwer = readFileSync(join(root, 'node_modules/iwer/build/iwer.min.js'), 'utf8');

export function copyRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bxr-live-')));
  for (const part of ['engine', 'demos', 'host', 'tools', 'assets', 'package.json', 'package.lock', 'workspace.blood', 'docs/MODELS.md']) {
    cpSync(join(root, part), join(dir, part), { recursive: true });
  }
  mkdirSync(join(dir, 'home'));
  // A build that was stopped may still be writing its last file.
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/** Starts tools/live/mcp.mjs and speaks MCP to it. `era` picks the handshake, and `env` adds to its environment. */
export async function startAgent(dir, args = [], { era = '2026-07-28', port = 0, voice = false, env = {} } = {}) {
  const child = spawn(process.execPath, [join(dir, 'tools/live/mcp.mjs'), '--port', String(port), ...args], {
    env: { ...process.env, BXR_LIVE_HOME: join(dir, 'home'), BXR_LIVE_VOICE: voice ? '' : 'off', BXR_LIVE_BROWSER: 'off', ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const waiting = new Map();
  const notices = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    if (m.id === undefined) return void notices.push(m);
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w.fail(Object.assign(new Error(m.error.message), m.error)); else w.done(m.result);
  });
  child.on('exit', () => { for (const w of waiting.values()) w.fail(new Error(`The server exited.\n${errors}`)); });
  let id = 0;
  const modern = era === '2026-07-28';
  const request = (method, params = {}) => new Promise((done, fail) => {
    waiting.set(++id, { done, fail });
    const meta = { ...params._meta, ...(modern ? { 'io.modelcontextprotocol/protocolVersion': era, 'io.modelcontextprotocol/clientCapabilities': {} } : {}) };
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: meta } })}\n`);
  });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  if (!modern) {
    await request('initialize', { protocolVersion: era, capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    notify('notifications/initialized');
  }
  /** Calls a tool. Returns { data, text, image, error }, with `data` the first JSON in the reply. */
  const call = async (name, args = {}) => {
    const result = await request('tools/call', { name, arguments: args });
    const texts = result.content.filter((c) => c.type === 'text').map((c) => c.text);
    const json = texts.map((t) => { try { return JSON.parse(t.replace(/^<from-world[^>]*>\n|\n<\/from-world[^>]*>$/g, '')); } catch { return null; } });
    return { data: json.find(Boolean), all: json, text: texts.join('\n'), image: result.content.find((c) => c.type === 'image'), error: !!result.isError };
  };
  return { request, notify, call, notices, lastId: () => id, get errors() { return errors; }, stop: () => new Promise((done) => { if (child.exitCode !== null) return done(); child.once('exit', done); child.stdin.end(); }) };
}

/** Opening a cold copy may still be compiling the world. Use openBrowser's machine-specific timeout. */
export async function connected(page) {
  try {
    await page.waitForFunction(() => window.app?.live?.state.connected);
  } catch (cause) {
    // Keep the pairing URL and everything the agent was told out of CI logs.
    const state = await page.evaluate(() => {
      const app = window.app;
      return { document: document.readyState, player: !!app, world: !!app?.x, frames: app?.frames,
        bridge: !!app?.live, phase: app?.live?.state?.phase, stopped: app?.live?.state?.stopped, error: app?.error?.name };
    }).catch(() => 'page unavailable');
    throw new Error(`Live connection failed ${JSON.stringify(state)}`, { cause });
  }
}

export async function openBrowser({ headset = false, args = [], ...context } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless, args: [...chromeArgs(), ...args] });
  const tab = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...context });
  tab.setDefaultTimeout(wait(30_000));
  await tab.addInitScript(() => {
    Object.defineProperty(window, 'app', { get: () => document.querySelector('blood-xr')?.app, configurable: true });
  });
  if (headset) {
    await tab.addInitScript({ content: `${iwer};
      // The emulator doesn't know ☰. A real Quest 3 lists it thirteenth, after five that have no name.
      const { buttons } = IWER.metaQuest3.controllerConfig.layout.left.gamepad;
      if (buttons.length === 7) for (const id of ['7', '8', '9', '10', '11', 'menu']) buttons.push({ id, type: 'binary' });
      window.headset = new IWER.XRDevice(IWER.metaQuest3);
      window.headset.installRuntime({ forceInstall: true });
      window.headset.position.set(0, 1.6, 0);
      localStorage.setItem('bxr.menu', 'seen');` });
  }
  return { browser, tab, close: () => browser.close() };
}

/** Pixels of a base64 JPEG, decoded by the page. */
export const pixels = (page, image) => page.evaluate(async (data) => {
  const blob = await (await fetch(`data:image/jpeg;base64,${data}`)).blob();
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
  c.drawImage(bmp, 0, 0);
  const { data: d } = c.getImageData(0, 0, bmp.width, bmp.height);
  let red = 0, green = 0, blue = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 1.6 * d[i + 1] && d[i] > 1.6 * d[i + 2] && d[i] > 60) red++;
    if (d[i + 1] > 1.5 * d[i] && d[i + 1] > 1.5 * d[i + 2] && d[i + 1] > 60) green++;
    if (d[i + 2] > 1.5 * d[i] && d[i + 2] > 1.25 * d[i + 1] && d[i + 2] > 60) blue++;
  }
  return { width: bmp.width, height: bmp.height, red, green, blue };
}, image);
