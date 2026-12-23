// Does an experience do the same without a browser? Plays one recorded session into the WebAssembly
// build in Node, into the native build here and, with --android, into the Android build on the device
// or emulator that `adb` sees. Every frame's instances, draws and views have to match, bit for bit.
//
//   node native/check.mjs hello [--android]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as abi from '../host/abi.js';
import { Experience } from '../host/core.js';
import { buildAndroid, buildHere, buildWasm, script } from './build.mjs';

const out = new URL('../dist/native/', import.meta.url).pathname;

function mix(h, words) {
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
  return h >>> 0;
}
const bits = (floats) => new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
const hex = (h) => (h >>> 0).toString(16).padStart(8, '0');

/** What native/host.c does, in JavaScript. */
async function inNode(wasm) {
  const x = await Experience.load(readFileSync(wasm));
  // Not every experience writes every word, and these start as whatever the memory held.
  x.out.fill(0);
  x.env.fill(0);
  let hash = 2166136261;
  const frames = script();
  for (const input of frames) {
    x.input.set(input);
    x.frame();
    hash = mix(hash, x.out);
    hash = mix(hash, bits(x.inst.subarray(0, x.out[abi.OUT_INSTANCES] * abi.INSTANCE_STRIDE)));
    hash = mix(hash, x.draws.subarray(0, x.out[abi.OUT_DRAWS] * abi.DRAW_STRIDE));
    hash = mix(hash, bits(x.env));
    hash = mix(hash, bits(x.input.subarray(abi.IN_HEAD, abi.IN_HEAD + 7)));
    hash = mix(hash, bits(x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 2 * abi.VIEW_STRIDE)));
  }
  let shapes = 2166136261;
  x.sync({
    setMesh(id, vertices, indices) { shapes = mix(mix(shapes, bits(vertices)), indices); },
    setMaterials(table, count) { shapes = mix(shapes, bits(table.subarray(0, count * abi.MATERIAL_STRIDE))); },
  });
  const { out: o } = x;
  return {
    frames: frames.length, instances: o[abi.OUT_INSTANCES], draws: o[abi.OUT_DRAWS], triangles: o[abi.OUT_TRIANGLES],
    meshes: o[abi.OUT_MESH_COUNT], hash: hex(hash), shapes: hex(shapes),
  };
}

const [name = 'hello'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const results = [['WebAssembly in Node', await inNode(buildWasm(name))]];
const here = buildHere(name);
const text = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
results.push(['native here', JSON.parse(text(here.host, [here.library, join(out, 'input.bin')]))]);

if (process.argv.includes('--android')) {
  const { library, host, apk } = buildAndroid(name);
  const adb = process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, 'platform-tools/adb') : 'adb';
  const folder = '/data/local/tmp/bloodxr';
  text(adb, ['shell', 'mkdir', '-p', folder]);
  for (const file of [library, host, join(out, 'input.bin')]) text(adb, ['push', file, folder]);
  const at = (file) => `${folder}/${basename(file)}`;
  results.push(['Android, over adb', JSON.parse(text(adb, ['shell', `chmod 755 ${at(host)} && ${at(host)} ${at(library)} ${folder}/input.bin; rm -r ${folder}`]))]);
  if (apk) {
    text(adb, ['install', '-r', apk]);
    text(adb, ['logcat', '-c']);
    text(adb, ['shell', 'am', 'start', '-W', '-n', 'com.bloodxr.check/android.app.NativeActivity']);
    let line = '';
    for (let i = 0; i < 100 && !line; i++) {
      line = text(adb, ['logcat', '-d', '-v', 'raw', '-s', 'bloodxr']).split('\n').find((l) => l && !l.startsWith('---')) ?? '';
      if (!line) await new Promise((done) => setTimeout(done, 100));
    }
    text(adb, ['uninstall', 'com.bloodxr.check']);
    results.push(['Android, as an APK', JSON.parse(line || '{}')]);
  }
}

const [[, first]] = results;
let same = true;
for (const [where, r] of results) {
  const matches = r.hash === first.hash && r.shapes === first.shapes && r.frames === first.frames;
  same &&= matches;
  console.log(`${matches ? '✔' : '✖'} ${where.padEnd(20)} ${r.frames} frames, ${r.instances} instances in ${r.draws} draws, ${r.triangles} triangles, ${r.meshes} meshes; frames ${r.hash}, meshes ${r.shapes}`);
}
if (!same) process.exitCode = 1;
