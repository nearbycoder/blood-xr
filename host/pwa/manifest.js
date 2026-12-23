// The web app manifest that lets an experience be installed from a headset's browser.

/**
 * A manifest as an object, for a page in the same folder. `icons` are paths, or `{ src, sizes, type,
 * purpose }`. An SVG is enough for Chrome; add a 512-pixel PNG for anything older.
 */
export function createManifest({
  name, shortName = name, description, icons = [], background = '#14161a', color = background, start = './',
}) {
  if (!name) throw new Error('A manifest needs a name.');
  return {
    id: start,
    name,
    short_name: shortName,
    ...(description && { description }),
    start_url: start,
    scope: './',
    display: 'standalone',
    background_color: background,
    theme_color: color,
    icons: icons.map((icon) => (typeof icon === 'string' ? describe(icon) : icon)),
  };
}

function describe(src) {
  const size = /(\d+)(?:x\d+)?\.\w+$/.exec(src)?.[1];
  const type = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp' }[src.split('.').pop()];
  if (type === 'image/svg+xml') return { src, sizes: 'any', type };
  if (!type || !size) throw new Error(`Name the icon ${src} with its size, as in icon-512.png, or describe it in full.`);
  return { src, sizes: `${size}x${size}`, type };
}
