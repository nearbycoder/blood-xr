// Builds an experience and the host in native/host.c without a browser in sight, into dist/native.
//
//   node native/build.mjs hello            for this computer
//   node native/build.mjs hello --android  for android-arm64: a library, a command and an APK
//
// Android needs an NDK: set ANDROID_NDK_HOME. The APK needs ANDROID_HOME with a platform and
// build-tools too, and a Java for its signing tool (JAVA_HOME). Without those it is left out.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HERE } from '../tools/apart.mjs';
import { toolEnv } from '../tools/build.mjs';
import { withoutLive } from '../tools/live/publish.mjs';
import { moment } from '../tools/perf.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/native');
const FRAMES = 300;
const API = 29; // Android 10, which Horizon OS on Quest 2 is long past
const WARNINGS = ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror'];

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options });

/** The published sources, in a folder of their own that keeps the compiler's cache. */
function sources(name) {
  const at = join(out, 'source');
  for (const part of ['engine', `demos/${name}`, 'workspace.blood', 'package.lock']) {
    rmSync(join(at, part), { recursive: true, force: true });
    cpSync(join(root, part), join(at, part), { recursive: true, preserveTimestamps: true });
  }
  const exports = join(at, 'demos', name, 'exports.blood');
  writeFileSync(exports, withoutLive(readFileSync(exports, 'utf8')));
  return at;
}

/** The contract's numbers for C, from the same file host/abi.js comes from. */
function header() {
  const lines = [...readFileSync(join(root, 'engine/abi/abi.blood'), 'utf8').matchAll(/^pub const (\w+): (u32|u64|f32) = (-?[\d.]+)$/gm)];
  return `/* Generated from engine/abi/abi.blood by native/build.mjs. */\n#pragma once\n${lines.map(([, name, type, value]) => `#define ${name} ${value}${type === 'f32' ? 'f' : value.startsWith('-') ? '' : 'u'}\n`).join('')}`;
}

/** Input for every host to play: each frame as its IN_WORDS floats. */
export const script = () => Array.from({ length: FRAMES }, (_, n) => moment(n));

function prepare() {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'abi.h'), header());
  writeFileSync(join(out, 'input.bin'), Buffer.concat(script().map((f) => Buffer.from(f.buffer))));
}

/** The same published code as a WebAssembly module, to compare with. */
export function buildWasm(name) {
  prepare();
  const wasm = join(out, `${name}.wasm`);
  run('blood', ['build', `demos/${name}`, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', ...HERE, '-o', wasm], { cwd: sources(name), env: toolEnv() });
  return wasm;
}

export function buildHere(name) {
  prepare();
  const library = join(out, `lib${name}.${process.platform === 'darwin' ? 'dylib' : 'so'}`);
  const host = join(out, 'bxr_host');
  run('blood', ['build', `demos/${name}`, '--emit', 'cdylib', ...HERE, '-o', library], { cwd: sources(name), env: toolEnv() });
  run('cc', [...WARNINGS, `-I${out}`, join(root, 'native/host.c'), '-o', host, ...(process.platform === 'linux' ? ['-ldl'] : [])]);
  return { library, host };
}

export function buildAndroid(name) {
  prepare();
  const ndk = process.env.ANDROID_NDK_HOME;
  if (!ndk) throw new Error('Set ANDROID_NDK_HOME to an Android NDK.');
  const [platform] = readdirSync(join(ndk, 'toolchains/llvm/prebuilt'));
  const bin = join(ndk, 'toolchains/llvm/prebuilt', platform, 'bin');
  const clang = join(bin, 'clang');
  const library = join(out, `lib${name}.android.so`);
  run('blood', ['build', `demos/${name}`, '--target', 'android-arm64', '--emit', 'cdylib', ...HERE, '-o', library], {
    cwd: sources(name),
    env: { ...toolEnv(), BLOOD_CC: join(root, 'native/cc-android.sh'), BXR_NDK_CLANG: clang },
  });
  // Google Play wants libraries that load on devices with 16 KB pages.
  const forAndroid = [...WARNINGS, `--target=aarch64-linux-android${API}`, '-Wl,-z,max-page-size=16384', `-I${out}`, join(root, 'native/host.c')];
  const host = join(out, 'bxr_host.android');
  run(clang, [...forAndroid, '-o', host]);
  const activity = join(out, 'libbxr_host.so');
  run(clang, [...forAndroid, '-DBXR_ACTIVITY', '-fvisibility=hidden', '-shared', '-fPIC', '-landroid', '-llog', '-o', activity]);
  return { library, host, apk: pack(library, activity) };
}

/** An APK with no Java in it, made without Gradle. Null without the Android SDK. */
function pack(library, activity) {
  const sdk = process.env.ANDROID_HOME;
  if (!sdk || !existsSync(join(sdk, 'build-tools'))) return null;
  const newest = (folder, wanted) => readdirSync(join(sdk, folder)).filter((d) => wanted.test(d)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  const tools = join(sdk, 'build-tools', newest('build-tools', /^\d/));
  const jar = join(sdk, 'platforms', newest('platforms', /^android-\d+$/), 'android.jar');
  const work = join(out, 'apk');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'lib/arm64-v8a'), { recursive: true });
  mkdirSync(join(work, 'assets'));
  cpSync(library, join(work, 'lib/arm64-v8a/libexperience.so'));
  cpSync(activity, join(work, 'lib/arm64-v8a/libbxr_host.so'));
  cpSync(join(out, 'input.bin'), join(work, 'assets/input.bin'));
  const loose = join(out, 'loose.apk');
  const apk = join(out, 'check.apk');
  rmSync(loose, { force: true });
  run(join(tools, 'aapt2'), ['link', '--manifest', join(root, 'native/AndroidManifest.xml'), '-I', jar, '-A', join(work, 'assets'), '-o', loose]);
  // Stored, not squeezed: Android maps the libraries straight out of the APK.
  run('zip', ['-q', '-0', '-r', loose, 'lib'], { cwd: work });
  run(join(tools, 'zipalign'), ['-f', '-P', '16', '4', loose, apk]);
  // A throwaway key: good for a test on your own device, never for a store.
  const key = join(out, 'throwaway.p12');
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/') : '';
  if (!existsSync(key)) {
    run(`${java}keytool`, ['-genkeypair', '-keystore', key, '-storetype', 'PKCS12', '-storepass', 'throwaway', '-alias', 'check', '-keyalg', 'EC', '-validity', '365', '-dname', 'CN=check']);
  }
  run(join(tools, 'apksigner'), ['sign', '--ks', key, '--ks-pass', 'pass:throwaway', apk]);
  rmSync(loose);
  return apk;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!name) {
    console.error('usage: node native/build.mjs NAME [--android]');
    process.exit(2);
  }
  console.log(process.argv.includes('--android') ? buildAndroid(name) : buildHere(name));
}
