// Added to pages by tools/dev.mjs, and never part of a published one. It reloads the page after a
// build, and shows what went wrong on top of the experience.
let shown = null;
let build = null;

const sheet = `
  :host { all: initial; position: fixed; inset: auto 16px 16px; z-index: 2147483647; }
  section { max-height: 60vh; overflow: auto; padding: 18px 20px; border-radius: 10px; background: #1b1c20; color: #f4f1ea;
    border: 1px solid #c4262e; font: 14px/1.5 ui-monospace, Menlo, Consolas, monospace; box-shadow: 0 8px 40px #0009; }
  h1 { margin: 0 0 10px; font: 600 15px system-ui; color: #ff9d96; }
  pre { margin: 0; white-space: pre-wrap; font: inherit; }`;

function show(title, text) {
  hide();
  shown = document.createElement('div');
  const box = shown.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  const section = document.createElement('section');
  const heading = document.createElement('h1');
  const body = document.createElement('pre');
  style.textContent = sheet;
  section.setAttribute('role', 'alert');
  heading.textContent = title;
  body.textContent = text;
  section.append(heading, body);
  box.append(style, section);
  document.documentElement.append(shown);
}

function hide() {
  shown?.remove();
  shown = null;
}

/** `hello.update` for each Blood function on the stack, innermost first. */
function functions(error) {
  const found = String(error.stack).matchAll(/blood\$(?:std\.(\S+?)|\S+?_(\S+?))\$[0-9a-f]{8,}/g);
  return [...found].filter((m) => m[2]).map((m) => m[2]).slice(0, 6);
}

function trapped(error) {
  const where = functions(error);
  show('The experience stopped', `${error.message}${where.length ? `\n\nin ${where.join('\ncalled by ')}` : ''}\n\nSave a fix and it starts again.`);
}

function problem(error) {
  // The build has already said more about it.
  if (shown) return;
  if (error instanceof WebAssembly.RuntimeError) trapped(error);
  else show('Something went wrong on the page', error?.stack ?? String(error));
}

addEventListener('error', (e) => problem(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => problem(e.reason));
// `run` logs a trap when the page gave it no `onError`.
const log = console.error;
console.error = (...args) => {
  log.apply(console, args);
  if (args[0] instanceof WebAssembly.RuntimeError) trapped(args[0]);
};

const events = new EventSource('/__dev/events');
events.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.kind === 'reload') location.reload();
  else if (message.kind === 'failed') {
    const last = build ? '' : ' It appears here as soon as it does.';
    show(`${message.name} did not compile.${last}`, message.text);
    build ??= 'failed';
  } else if (message.kind === 'built') {
    const first = build === null;
    const same = build === message.id;
    build = message.id;
    // The page has just loaded this build, or the change made no difference to it.
    if (first) return;
    if (same) hide();
    else if (dispatchEvent(new CustomEvent('bxr:build', { detail: message, cancelable: true }))) location.reload();
    else hide();
  }
};
