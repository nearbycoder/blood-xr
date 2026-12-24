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

/** Tells the running world something. The buttons wait until there is one. */
function ask(tool, args) {
  // Only what hovers needs a pedal that lifts.
  if (args.from || args.name || args.shape || args.race) document.body.classList.toggle('lifts', args.from === 'helicopter' || args.name === 'Ring flight');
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

const button = (label, onclick, className = '') => make('button', { type: 'button', textContent: label, onclick, className });

const shelf = make('div', { id: 'shelf', hidden: true });
const open = (on) => { shelf.hidden = !on; more.setAttribute('aria-expanded', String(on)); };
const more = button('Take something', () => open(shelf.hidden));
more.setAttribute('aria-controls', 'shelf');
const shut = (f) => () => { open(false); f(); };
shelf.append(
  make('h2', { textContent: 'For a medal' }),
  make('div', { className: 'grid' }, ...PLAYS.map((name) => button(name, shut(() => ask('play', { name })))), button('Stop playing', shut(() => ask('play', { stop: true })))),
  make('h2', { textContent: 'Tracks, with a car on the line' }),
  make('div', { className: 'grid' }, ...TRACKS.map(([label, shape]) => button(label, shut(() => ask('track', { shape, car: 'comet hopper', ride: true }))))),
  make('h2', { textContent: 'Things' }),
  make('div', { className: 'grid' }, ...THINGS.map(([label, from]) => button(label, shut(() => ask('build', { from }))))),
  make('div', { className: 'grid two' }, button('Undo', () => ask('world', { undo: 1 })), button('Clear everything', shut(() => ask('world', { remove: 'all' })))),
);
/** Five rivals on the track that is there, or on a new one for karts. */
function race() { document.body.classList.add('fires'); ask('track', { race: true }); }
let behind = false;
const bar = make('nav', { id: 'bar', ariaLabel: 'Playground' },
  button('Race', race, 'first'),
  button('Drive', () => ask('track', { shape: 'oval', car: 'comet hopper', ride: true })), more,
  button('Get in or out', () => tap('KeyE')),
  button('View', () => { behind = !behind; ask('world', { view: behind ? 'behind' : 'seat' }); }));
document.body.append(shelf, bar);
addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
world.addEventListener('pointerdown', () => open(false));

// Fingers have no keys, so they get pedals.
if (matchMedia('(pointer: coarse)').matches) {
  // What the world says about driving names these and not keys.
  const tell = setInterval(() => { if (world.app) { clearInterval(tell); world.app.x.restore('@touch', '1'); } }, 200);
  const pedal = (label, code, name) => {
    const b = make('button', { type: 'button', textContent: label, ariaLabel: name, className: 'pedal' });
    const hold = (down) => (e) => { e.preventDefault(); if (down) { b.setPointerCapture?.(e.pointerId); focus(); } key(code, down); };
    b.addEventListener('pointerdown', hold(true));
    for (const up of ['pointerup', 'pointercancel']) b.addEventListener(up, hold(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  document.body.append(
    make('div', { className: 'pedals left' }, pedal('◀', 'KeyA', 'Left'), pedal('▶', 'KeyD', 'Right')),
    make('div', { className: 'pedals right' }, pedal('Fire', 'ShiftLeft', 'Fire'), pedal('Up', 'Space', 'Up'), pedal('Brake', 'KeyS', 'Brake'), pedal('Go', 'KeyW', 'Go')));
}
