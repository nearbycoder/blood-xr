// Where things are for the person, in words that an agent can say to them: "They are 3 m behind you."

/** More than this many is a crowd, and the nearest say enough. */
const MOST = 6;

const metres = (d) => (d < 0.95 ? `${Math.max(Math.round(d * 10), 1) * 10} cm` : `${d < 3 ? Math.round(d * 2) / 2 : Math.round(d)} m`);

/** Where `at` is for somebody at `position` who faces `facing`, both [x, y, z]. */
export function whereFrom({ position: [x, y, z], facing: [fx, , fz] }, [ax, ay, az]) {
  const dx = ax - x, dy = ay - y, dz = az - z, away = Math.hypot(dx, dz);
  const high = dy > 1 ? ', above them' : dy < -2.5 ? ', below them' : '';
  if (away < 0.6) return high ? `right ${high.slice(2)}` : 'right where they stand';
  // Looking straight up or down there is no ahead, so -z has to do.
  const long = Math.hypot(fx, fz), [nx, nz] = long > 0.01 ? [fx / long, fz / long] : [0, -1];
  const turn = Math.atan2(dx * -nz + dz * nx, dx * nx + dz * nz) * 180 / Math.PI, side = turn > 0 ? 'right' : 'left', off = Math.abs(turn);
  const way = off < 20 ? 'in front of them' : off < 60 ? `in front of them, to the ${side}` : off < 120 ? `to their ${side}` : off < 160 ? `behind them, to the ${side}` : 'behind them';
  return `${metres(away)} ${way}${high}`;
}

/** What requests put somewhere, by name: `[{ name, position }]`. What hangs on something else is where that is. */
export function placed(requests) {
  const out = new Map();
  for (const r of [].concat(requests)) {
    const name = r?.name ?? r?.entity;
    if (!['spawn', 'model', 'set'].includes(r?.op) || r.parent || typeof name !== 'string' || !Array.isArray(r.position) || !r.position.every(Number.isFinite)) continue;
    if (!name.includes('/')) out.set(name, r.position);
  }
  return [...out].map(([name, position]) => ({ name, position }));
}

/** `{ "tom": "2 m in front of them" }` for the nearest of `things`, and a word about it if none is in view. */
export function whereabouts(person, things) {
  if (!things.length) return {};
  const far = ({ position: [x, , z] }) => Math.hypot(x - person.position[0], z - person.position[2]);
  const near = [...things].sort((a, b) => far(a) - far(b)).slice(0, MOST);
  const where = Object.fromEntries(near.map((t) => [t.name, whereFrom(person, t.position)]));
  const unseen = Object.values(where).every((w) => !w.includes('in front'));
  return { for_the_person: where, ...(unseen ? { note_where: 'None of it is in front of them, so say where it is, or move it to where they look.' } : {}) };
}
