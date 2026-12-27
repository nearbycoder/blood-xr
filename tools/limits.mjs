// How large a published world may be, in KB of 1024 bytes: [what every visitor gets, what a page fetches to
// change things by hand]. This is the only list of them. tests/e2e/published.test.mjs holds every build to it,
// and so does .github/check-site.mjs before a site goes out, because Linux builds the site and its files are 5
// to 20 KB larger than a Mac's.
//
// Over a limit, look at what brought it in: `node tools/live/publish.mjs <id> --symbols`.

// The largest of these is atrium: 820 KB, and 1664 KB to change, of which 76 KB is for rules without code. Packing
// a running world for the build that can be changed takes 38 KB of each.
const USUAL = [832, 1696];

const LARGER = {
  // A builder of anything, its physics and what is ready-made, with hands and legs that walk.
  playground: [1856, 2464],
  // It was 811 KB before it had a word in it. The font and its layout are about 32 KB of what its shift added.
  // Tearing parts off, nine wrecks, orders and a mill that chews took it to 877 KB.
  crusher: [912, 1744],
  // Seven nights and an endless one, with skies, enemies, arrows and a menu: 1029 KB, where one night was 743.
  nightwatch: [1056, 1808],
  // Guns and a horde.
  graveshift: [1200, 1984],
  // Its bricks, their physics and eight plans.
  brickyard: [1200, 1984],
  // Nine scenes.
  'red-line': [1200, 2048],
  // Nine holes with a shape and a rule of its own each: 1095 KB, and 1815 KB to change.
  'nine-pints': [1200, 1984],
  // 38 wonders that each do something to the whole room, and nearly all of it code.
  apothecary: [1472, 2352],
  // The works, parts and sounds of twelve guns.
  'dry-fire': [1376, 2208],
};

/** The limit of a world's build in KB. A build has to stay under it. */
export const limit = (id, edit = false) => (Object.hasOwn(LARGER, id) ? LARGER[id] : USUAL)[Number(edit)];

/** What to say of a build of `bytes` that is too large, or nothing. */
export function tooLarge(id, bytes, edit = false) {
  const most = limit(id, edit);
  if (bytes < most * 1024) return '';
  return `is ${(bytes / 1024).toFixed(1)} KB (${bytes} bytes), and its limit is ${most} KB. `
    + `\`node tools/live/publish.mjs ${id}${edit ? ' --edit' : ''} --symbols\` says what is in it`;
}
