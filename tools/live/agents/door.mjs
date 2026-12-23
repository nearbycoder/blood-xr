// How a hosted app reaches the tools of the Bridge that is already running. The app starts
// `mcp.mjs --join <folder>`, which only carries lines between the app and a socket in that folder.
// The folder can be opened by this user alone and holds the key, so neither ever shows in a
// process list or an environment.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_LINE = 4 << 20;
const socketOf = (folder) => (process.platform === 'win32' ? `\\\\.\\pipe\\${basename(folder)}` : join(folder, 'door'));

/** Calls `line(text)` for each line, or `close` when one is too long. */
function eachLine(socket, line) {
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    if (rest.length > MAX_LINE) return socket.destroy();
    for (const l of lines) if (l.trim()) line(l);
  });
}

export class Door {
  #server; #sockets = new Set();

  /** `serve(write)` returns a function that takes each line the app sends. */
  static async open(serve) {
    const door = new Door();
    // A socket's path has to fit in about 100 bytes, which a long TMPDIR would use up.
    const base = tmpdir().length > 70 && process.platform !== 'win32' ? '/tmp' : tmpdir();
    door.folder = mkdtempSync(join(base, 'bxr-'));
    chmodSync(door.folder, 0o700);
    const key = randomBytes(32);
    door.put('key', key.toString('hex'));
    door.#server = createServer((socket) => {
      door.#sockets.add(socket);
      socket.on('close', () => door.#sockets.delete(socket));
      socket.on('error', () => socket.destroy());
      const late = setTimeout(() => socket.destroy(), 5000);
      let receive = null;
      eachLine(socket, (text) => {
        if (receive) return receive(text);
        clearTimeout(late);
        const given = Buffer.from(text.trim(), 'hex');
        if (given.length !== key.length || !timingSafeEqual(given, key)) return socket.destroy();
        receive = serve((m) => { if (socket.writable) socket.write(`${JSON.stringify(m)}\n`); });
      });
    });
    await new Promise((ok, no) => { door.#server.once('error', no); door.#server.listen(socketOf(door.folder), ok); });
    if (process.platform !== 'win32') chmodSync(socketOf(door.folder), 0o600);
    return door;
  }

  /** The command that joins, for an app's list of MCP servers. */
  get command() { return { command: process.execPath, args: [fileURLToPath(new URL('../mcp.mjs', import.meta.url)), '--join', this.folder] }; }

  /** Writes a file beside the key, for an app that takes its settings as a file. */
  put(name, text) {
    const file = join(this.folder, name);
    writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
    return file;
  }

  close() {
    for (const s of this.#sockets) s.destroy();
    this.#server?.close();
    rmSync(this.folder, { recursive: true, force: true });
  }
}

/** The app's end: standard input and output, joined to the door. */
export function joinDoor(folder, input = process.stdin, output = process.stdout) {
  const socket = connect(socketOf(folder));
  socket.write(`${readFileSync(join(folder, 'key'), 'utf8').trim()}\n`);
  input.pipe(socket);
  socket.pipe(output);
  return new Promise((done, fail) => { socket.on('error', fail); socket.on('close', done); });
}
