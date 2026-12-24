// Starts an experience: node tools/new.mjs <name> [--template empty|game|site|ar]
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APART, blood, ownWorlds, readable, root } from './build.mjs';

const folder = join(root, 'templates');

export const templates = () => readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

// Words Blood keeps for itself, and namespaces an experience would collide with.
const TAKEN = new Set(`bxr break const continue else ensures enum false fn for if let loop match math move mut namespace priv region
  requires return self std struct template test true while`.split(/\s+/));

/** Why nothing can be called `name`, or null. */
export function refused(name) {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || name.length > 40) {
    return `"${name}" won't work as a name. Use up to 40 lowercase letters, digits and single dashes, starting with a letter: apple-cart`;
  }
  if (TAKEN.has(name) || APART.includes(name)) return `"${name}" already means something in Blood. Pick another name.`;
  return null;
}

/** Why `name` can't be used for a new experience, or null. */
export function refuse(name) {
  if (!name) return 'Give it a name: node tools/new.mjs apple-cart';
  const no = refused(name);
  if (no) return no;
  if (ownWorlds().includes(name)) return `worlds/${name} is somebody's own world already.`;
  if (existsSync(join(root, 'demos', name))) return `demos/${name} already exists.`;
  return null;
}

/** Adds `demos/<name>` to a workspace that doesn't already cover it. */
export function register(source, name) {
  const list = /members:\s*\[([^\]]*)\]/.exec(source);
  if (!list) throw new Error('workspace.blood has no list of members.');
  const members = [...list[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (members.some((m) => m === `demos/${name}` || m === 'demos/*' || m === 'demos/**')) return source;
  const all = [...members, `demos/${name}`].map((m) => `"${m}"`).join(', ');
  return source.replace(list[0], () => `members: [${all}]`);
}

/** Writes the files of a new experience. */
export function create(name, template) {
  const at = join(root, 'demos', name);
  const namespace = name.replaceAll('-', '_');
  const title = name[0].toUpperCase() + name.slice(1).replaceAll('-', ' ');
  cpSync(join(folder, template), at, { recursive: true });
  for (const file of ['package.blood', 'index.html', 'hands.blood', 'player_tests.blood']) cpSync(join(folder, file), join(at, file));
  cpSync(join(root, 'demos/hello/exports.blood'), join(at, 'exports.blood'));
  for (const file of readdirSync(at)) {
    const path = join(at, file);
    const text = readFileSync(path, 'utf8')
      .replace(/^namespace \S+/m, `namespace ${namespace}`)
      .replace(/^( *name: )"template"/m, `$1"${name}"`)
      .replaceAll('{{name}}', name).replaceAll('{{title}}', title);
    writeFileSync(path, text);
  }
  const workspace = join(root, 'workspace.blood');
  const before = readFileSync(workspace, 'utf8');
  const after = register(before, name);
  if (after !== before) writeFileSync(workspace, after);
  return at;
}

async function main(args) {
  let template = 'game';
  let name;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--template') template = args[++i];
    else if (args[i].startsWith('--template=')) template = args[i].slice(11);
    else if (args[i].startsWith('-') || name) return `Unknown option ${args[i]}. Usage: node tools/new.mjs <name> [--template ${templates().join('|')}]`;
    else name = args[i];
  }
  const no = refuse(name);
  if (no) return no;
  if (!templates().includes(template)) return `There is no template "${template}". Templates: ${templates().join(', ')}.`;

  create(name, template);
  for (const step of [['pkg', 'lock'], ['check', `demos/${name}`]]) {
    const { ok, text } = await blood(step);
    if (!ok) return `${readable(text)}\n\ndemos/${name} was created, but \`blood ${step.join(' ')}\` failed, as shown above.`;
  }
  console.log(`Created demos/${name} from the ${template} template. The code to change is demos/${name}/game.blood.\n
  node tools/dev.mjs ${name}     build it, open it, and rebuild on every save
  blood test demos/${name}     run its tests`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problem = await main(process.argv.slice(2));
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
}
