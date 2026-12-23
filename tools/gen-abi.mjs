// Writes host/abi.js from engine/abi/abi.blood, the single source of truth. --check only compares.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);

export function generate() {
  const source = readFileSync(new URL('engine/abi/abi.blood', root), 'utf8');
  const lines = [...source.matchAll(/^pub const (\w+): (?:u32|u64|f32) = (-?[\d.]+)$/gm)];
  const declared = source.match(/^pub const /gm).length;
  if (lines.length !== declared) throw new Error(`parsed ${lines.length} of ${declared} constants`);
  return (
    '// The Blood XR host contract. Generated from engine/abi/abi.blood by tools/gen-abi.mjs;\n' +
    '// edit that file instead. Meanings and units are documented there.\n\n' +
    lines.map(([, name, value]) => `export const ${name} = ${value};\n`).join('')
  );
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const target = new URL('host/abi.js', root);
  const next = generate();
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== next) {
      console.error('host/abi.js is stale: run node tools/gen-abi.mjs');
      process.exit(1);
    }
  } else writeFileSync(target, next);
}
