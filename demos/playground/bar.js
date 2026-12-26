// What the page can ask of the playground without an agent: things to take, and pedals for fingers.
// Every button sends the same words an agent would.

const THINGS = [
  ['Comet Hopper', 'comet hopper'], ['Kart', 'kart'], ['Car', 'car'], ['Motorcycle', 'motorcycle'], ['Tank', 'tank'], ['Helicopter', 'helicopter'], ['Plane', 'plane'],
  ['Hovercraft', 'hovercraft'], ['Boat', 'boat'], ['Spider', 'spider'], ['Cannon', 'cannon'], ['Catapult', 'catapult'], ['Crane', 'crane'], ['Tower', 'tower'],
  ['Dummy', 'dummy'], ['Ramp', 'ramp'], ['Tree', 'tree'], ['Wall', 'wall'], ['House', 'house'],
];
const TRACKS = [['Oval', 'oval'], ['Kart track', 'kart'], ['Circuit', 'circuit'], ['Mountain road', 'mountain'], ['Figure of eight', 'figure eight']];

/** What there is a medal for, besides the race. */
const PLAYS = ['Time trial', 'Big jump', 'Demolition', 'Ring flight', 'Air race'];

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const world = document.querySelector('blood-xr');

// The host listens to its canvas. These controls also count as a first press.
function wake() {
  const app = world.app;
  if (!app || document.hidden) return;
  if (app.enableAudio) app.enableAudio();
  else app.audio.resume();
}
function listen() {
  const app = world.app;
  if (!app?.audio.context || app.xr || app.error) return;
  if (document.hidden || !document.hasFocus()) app.audio.suspend();
  else wake();
}
addEventListener('blur', listen);
addEventListener('focus', listen);
document.addEventListener('visibilitychange', listen);

/** Tells the running world something. The buttons wait until there is one. */
function ask(tool, args) {
  // Shift fires in a race and lowers a helicopter. Never show both labels for it.
  if (args.from || args.name || args.shape || args.stop || args.remove || args.undo) {
    document.body.classList.toggle('lifts', args.from === 'helicopter' || args.name === 'Ring flight');
    document.body.classList.toggle('fires', args.name === 'Race');
  }
  world.app?.x.restore('@do', `${tool} ${JSON.stringify(args)}`);
  focus();
}

/** Keys reach the world only while it has the focus, which a pressed button takes. */
function focus() { (world.shadowRoot?.querySelector('canvas') ?? world).focus({ preventScroll: true }); }

/** Presses a key of the keyboard for as long as something is held. */
function key(code, down) { window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true })); }
function tap(code) {
  focus();
  key(code, true);
  setTimeout(() => key(code, false), 60);
}

const button = (label, onclick, className = '', short) => {
  const b = make('button', { type: 'button', textContent: label, onclick, className });
  if (short) { b.ariaLabel = label; b.dataset.short = short; }
  return b;
};

const shelf = make('div', { id: 'shelf', hidden: true });
// The World page in the headset saves the same three switches, in this order.
let muted = 0;
const channels = ['Music', 'Voice', 'Effects'].map((name, i) => {
  const b = button(name, () => {
    setMix(muted ^ (1 << i));
    world.app?.x.restore('@mix', String(muted));
  });
  b.ariaLabel = name;
  return b;
});
function setMix(bits) {
  muted = bits;
  channels.forEach((b, i) => {
    const on = !(bits & (1 << i));
    b.setAttribute('aria-pressed', String(on));
    b.textContent = `${b.ariaLabel} ${on ? 'on' : 'off'}`;
  });
}
const open = (on) => {
  if (on) setMix(Number(world.app?.saves()['playground.muted'] ?? muted));
  shelf.hidden = !on;
  more.setAttribute('aria-expanded', String(on));
};
const more = button('Take something', () => open(shelf.hidden), '', 'Take');
more.setAttribute('aria-controls', 'shelf');
open(false);
const shut = (f) => () => { open(false); f(); };
shelf.append(
  make('h2', { textContent: 'For a medal' }),
  make('div', { className: 'grid' }, ...PLAYS.map((name) => button(name, shut(() => ask('play', { name })))), button('Stop playing', shut(() => ask('play', { stop: true })))),
  make('h2', { textContent: 'Sound' }),
  make('div', { className: 'grid', id: 'mix' }, ...channels),
  make('h2', { textContent: 'Tracks, with a car on the line' }),
  make('div', { className: 'grid' }, ...TRACKS.map(([label, shape]) => button(label, shut(() => ask('track', { shape, car: 'comet hopper', ride: true }))))),
  make('h2', { textContent: 'Things' }),
  make('div', { className: 'grid' }, ...THINGS.map(([label, from]) => button(label, shut(() => ask('build', { from }))))),
  make('div', { className: 'grid two' }, button('Undo', () => ask('world', { undo: 1 })), button('Clear everything', shut(() => ask('world', { remove: 'all' })))),
);
const bar = make('nav', { id: 'bar', ariaLabel: 'Playground' },
  button('Race', shut(() => ask('play', { name: 'Race' })), 'first'),
  button('Drive', shut(() => ask('track', { shape: 'oval', car: 'comet hopper', ride: true }))), more,
  button('Get in or out', shut(() => tap('KeyE')), '', 'In / out'),
  button('View', shut(() => ask('world', { view: 'toggle' }))),
  button('Reset', shut(() => tap('KeyR'))));
document.body.append(shelf, bar);
for (const controls of [bar, shelf]) controls.addEventListener('click', wake);
addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
world.addEventListener('pointerdown', () => open(false));

// Fingers have no keys, so they get pedals.
if (matchMedia('(pointer: coarse)').matches) {
  // What the world says about driving names these and not keys.
  const tell = () => world.app.x.restore('@touch', '1');
  if (world.app) tell(); else world.addEventListener('ready', tell, { once: true });
  const pedal = (label, code, name) => {
    const b = make('button', { type: 'button', textContent: label, ariaLabel: name, className: 'pedal' });
    const held = new Set();
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      wake();
      focus();
      if (!held.size) key(code, true);
      held.add(e.pointerId);
    });
    // A touch can unlock audio only on release in some browsers.
    b.addEventListener('pointerup', wake);
    const release = (e) => { if (held.delete(e.pointerId) && !held.size) key(code, false); };
    for (const up of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(up, release);
    addEventListener('blur', () => { if (held.size) { held.clear(); key(code, false); } });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  document.body.append(
    make('div', { className: 'pedals left' }, pedal('◀', 'KeyA', 'Left'), pedal('▶', 'KeyD', 'Right')),
    make('div', { className: 'pedals right' }, pedal('Fire', 'ShiftLeft', 'Fire'), pedal('Down', 'ShiftLeft', 'Down'), pedal('Up', 'Space', 'Up'), pedal('Brake', 'KeyS', 'Brake'), pedal('Go', 'KeyW', 'Go')));
}
