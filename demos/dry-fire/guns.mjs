// Packs every gun's description into guns.blood: node demos/dry-fire/guns.mjs
// Run it after changing a gun.json or rounds.json, or adding a folder. The order here is the order on the wall.
import { readFileSync, writeFileSync } from 'node:fs';

const here = (path) => new URL(path, import.meta.url);
const IDS = ['pistol', 'revolver', 'pump', 'classic', 'frontier', 'double', 'lever', 'bolt', 'carbine', 'battle', 'smg', 'flintlock'];

const pack = (path) => JSON.stringify(JSON.parse(readFileSync(here(path), 'utf8')));
/** Who made the model, as CC BY asks: from the table in CREDITS.md, which has the links in full and spells the names as
 * their owners do. The font has no n with an acute. */
const makers = new Map(readFileSync(here('CREDITS.md'), 'utf8').split('\n').map((line) => line.split('|').map((cell) => cell.trim())).filter((cells) => /^`\w+`$/.test(cells[1] ?? '')).map(([, id, from, by, licence]) => {
  const [, address] = from.match(/\((.*?)\)/);
  return [id.slice(1, -1), `Changed from a model by ${by}, ${licence.match(/\[(.*?)\]/)[1]}.\n${address.replace('https://', '')}`.replaceAll('ń', 'n')];
}));
const credit = (id) => makers.get(id) ?? (() => { throw new Error(`CREDITS.md has no line for ${id}`); })();

const raw = (text) => (text.includes('"#') ? (() => { throw new Error('A description can\'t hold "#'); })() : `r#"${text}"#`);

const lines = [
  '/// Made by guns.mjs from guns/. Change the gun.json files, not this.',
  'namespace dry_fire',
  '',
  `pub const GUNS: u64 = ${IDS.length}`,
  '',
  `pub const ROUNDS: str = ${raw(pack('guns/rounds.json'))}`,
  '',
  '/// The description of one gun.',
  'pub fn gun_source(i: u64) -> str {',
  ...IDS.map((id, i) => `    if i == ${i} { return ${raw(pack(`guns/${id}/gun.json`))} }`),
  '    "{}"',
  '}',
  '',
  '/// Whose model the gun was made from. The licence of most asks that this can be read where the gun is seen.',
  'pub fn gun_credit(i: u64) -> str {',
  ...IDS.map((id, i) => `    if i == ${i} { return ${JSON.stringify(credit(id))} }`),
  '    ""',
  '}',
  '',
];
writeFileSync(here('guns.blood'), lines.join('\n'));
