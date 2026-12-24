// Packs every gun's description into guns.blood: node demos/dry-fire/guns.mjs
// Run it after changing a gun.json or rounds.json, or adding a folder. The order here is the order on the wall.
import { readFileSync, writeFileSync } from 'node:fs';

const here = (path) => new URL(path, import.meta.url);
const IDS = ['pistol', 'revolver', 'pump', 'classic', 'frontier', 'double', 'lever', 'bolt', 'carbine', 'battle', 'smg', 'flintlock'];

const pack = (path) => JSON.stringify(JSON.parse(readFileSync(here(path), 'utf8')));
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
];
writeFileSync(here('guns.blood'), lines.join('\n'));
