// An edit in a few words, for the person it happens around.

const WORDS = {
  position: 'place', move: 'place', rotation: 'turn', turn: 'turn', scale: 'size', grow: 'size', size: 'size', color: 'colour', tint: 'colour',
  opacity: 'opacity', material: 'material', mesh: 'shape', shape: 'shape', shown: 'visibility', name: 'name', parent: 'parent', param: 'setting',
};

/** What to call something in the world: its name, or what is known of it. */
export function calls(e) {
  if (e?.name) return e.name;
  const kind = e?.mesh && !/^mesh:/.test(e.mesh) ? e.mesh.replace(/^shape /, '') : 'thing';
  return e?.color && e.color !== '#ffffff' ? `${kind} ${e.id}, ${e.color}` : `${kind} ${e?.id ?? ''}`.trim();
}

const things = (all = []) => (all.length > 2 ? `${all.length} things` : all.map((e) => (typeof e === 'string' ? `thing ${e}` : calls(e))).join(' and '));

function one(request, reply) {
  switch (request?.op) {
    case 'set': {
      const what = new Set(Object.keys(request).map((k) => WORDS[k]).filter(Boolean));
      return `${things(reply.entities)}: ${[...what].join(', ')}`;
    }
    case 'spawn': return `added ${calls(reply.entities?.[0])}`;
    case 'despawn': return `took away ${things([...(reply.removed ?? []), ...(reply.hidden ?? [])])}`;
    case 'material': return `material ${reply.material}`;
    case 'env': return Object.keys(request).length > 1 ? 'light and sky' : '';
    default: return '';
  }
}

/** Empty when nothing that can be undone was changed. */
export function summary(request, reply) {
  const parts = [].concat(request).map((r, i) => one(r, reply.results?.[i] ?? reply)).filter(Boolean);
  return parts.length > 2 ? `${parts.slice(0, 2).join('; ')} and ${parts.length - 2} more` : parts.join('; ');
}
