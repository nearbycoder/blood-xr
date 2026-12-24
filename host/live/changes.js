// An edit in a few words, for the person it happens around.

const WORDS = {
  position: 'place', move: 'place', rotation: 'turn', turn: 'turn', scale: 'size', grow: 'size', size: 'size', color: 'colour', tint: 'colour',
  opacity: 'opacity', material: 'material', mesh: 'shape', shape: 'shape', shown: 'visibility', name: 'name', parent: 'parent', param: 'setting',
};

/** What to call something in the world: its name, or what can be seen of it. */
export function calls(e) {
  if (e?.name) return e.name;
  const kind = e?.mesh && !/^mesh:/.test(e.mesh) ? e.mesh.replace(/^shape /, '') : 'thing';
  const hue = colour(e?.color);
  return `the ${hue ? `${hue} ` : ''}${kind}`;
}

/** A word for `#rrggbb`. */
export function colour(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex ?? '')) return '';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low;
  if (span < 36 || span < high * 0.18) return high > 210 ? 'white' : high < 48 ? 'black' : 'grey';
  const turn = high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  // Dark orange is what people call brown.
  if (turn > 0.3 && turn < 1 && high < 160) return 'brown';
  return ['red', 'orange', 'yellow', 'green', 'turquoise', 'blue', 'purple', 'pink', 'red'][
    [0.3, 0.7, 1.15, 2.6, 3.2, 4.2, 4.9, 5.6, 6].findIndex((end) => turn <= end)];
}

const things = (all = []) => (all.length > 1 ? `${all.length} things` : all.map((e) => (typeof e === 'string' ? 'something' : calls(e))).join(''));

function one(request, reply) {
  switch (request?.op) {
    case 'set': {
      const what = new Set(Object.keys(request).map((k) => WORDS[k]).filter(Boolean));
      return `${things(reply.entities)}: ${[...what].join(', ')}`;
    }
    case 'paint': return `painted a surface${colour(reply.entities?.[0]?.color) && ` ${colour(reply.entities[0].color)}`}`;
    case 'spawn': return `added ${calls(reply.entities?.[0])}`;
    case 'model': return `made ${reply.name ?? request.name}`;
    case 'despawn': return `took away ${things([...(reply.removed ?? []), ...(reply.hidden ?? [])])}`;
    case 'material': return `material ${reply.material}`;
    case 'does': return request.rules?.length ? `${things(reply.entities)}: what happens with it` : `${things(reply.entities)}: no rules any more`;
    case 'again': return 'started again';
    case 'env': return Object.keys(request).length > 1 ? 'light and sky' : '';
    default: return '';
  }
}

/** Empty when nothing that can be undone was changed. */
export function summary(request, reply) {
  const parts = [].concat(request).map((r, i) => one(r, reply.results?.[i] ?? reply)).filter(Boolean);
  return parts.length > 2 ? `${parts.slice(0, 2).join('; ')} and ${parts.length - 2} more` : parts.join('; ');
}
