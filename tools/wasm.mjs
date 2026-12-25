// What the bytes of a wasm file are, from a build that kept its function names (`--symbols`).

/** `{ functions: [{ name, bytes }], data, names }`: every function, the bytes of its data, and those that only the names take. */
export function contents(wasm) {
  let at = 8;
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = wasm[at++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
  };
  const text = () => {
    const length = number();
    return Buffer.from(wasm.subarray(at, (at += length))).toString('utf8');
  };
  const code = [];
  const called = new Map();
  let imported = 0, data = 0, names = 0;
  while (at < wasm.length) {
    const from = at;
    const id = wasm[at++];
    const size = number();
    const end = at + size;
    if (id === 2) imported = WebAssembly.Module.imports(new WebAssembly.Module(wasm)).filter((i) => i.kind === 'function').length;
    if (id === 10) for (let n = number(); n > 0; n--) { const bytes = number(); code.push(bytes); at += bytes; }
    if (id === 11) data += end - from;
    if (id === 0 && text() === 'name') {
      names += end - from;
      while (at < end) {
        const kind = wasm[at++];
        const stop = number() + at;
        if (kind === 1) for (let n = number(); n > 0; n--) called.set(number(), text());
        at = stop;
      }
    }
    at = end;
  }
  return { functions: code.map((bytes, i) => ({ name: called.get(i + imported) ?? '', bytes })), data, names };
}

/** The Blood package of a function: `blood$bxr.geo_bxr.geo.face$<hash>` and `blood$std.hash.blake3_tag$<hash>`. */
export function packageOf(name) {
  const from = /^blood\$(?:(std)\.|(.+?)_\2\.)/.exec(name);
  return from?.[1] ?? from?.[2] ?? (name.startsWith('bxr_') ? 'exports' : 'runtime');
}

/** A function's name as its source has it, the same in two builds: without the hashes and the package said twice. */
export function plain(name) {
  return name.replace(/^blood\$(?:(.+?)_(?=\1\.))?/, '').replace(/[$_][0-9a-f]{12,}(?![0-9a-z])/g, '').replace(/(\.llvm)?\.\d+$/, '').replace(/[$_]+$/, '') || '(no name)';
}

const sum = (list, key) => {
  const total = new Map();
  for (const f of list) total.set(key(f.name), (total.get(key(f.name)) ?? 0) + f.bytes);
  return [...total].sort((a, b) => b[1] - a[1]);
};

/** Bytes of code by package, largest first, as `[[name, bytes]]`. */
export const byPackage = (wasm) => sum(contents(wasm).functions, packageOf);

/** Bytes of code by function. Copies of one for different types count together. */
export const byFunction = (wasm) => sum(contents(wasm).functions, plain);

/** What differs between two lists of `[name, bytes]`, the largest change first: `[[name, before, after]]`. */
export function changed(before, after) {
  const [a, b] = [new Map(before), new Map(after)];
  return [...new Set([...a.keys(), ...b.keys()])].map((name) => [name, a.get(name) ?? 0, b.get(name) ?? 0])
    .filter(([, x, y]) => x !== y).sort((p, q) => Math.abs(q[2] - q[1]) - Math.abs(p[2] - p[1]));
}

/**
 * What a build that visitors download first may have by mistake, as sentences. A game's `tool` answers an agent. Where
 * something that visitors reach calls it, the compiler copies it in there, so its own name is gone. What is left to go by
 * is what it reads its arguments with, and the JSON reader, which a saved game may need as well.
 */
export function strays(wasm) {
  const list = byFunction(wasm);
  const all = (test) => list.filter(([name]) => test.test(name)).reduce((n, [, bytes]) => n + bytes, 0);
  const reader = all(/^std\.(json(?!\.Writer)|num\.parse_f64|\w*parse_f64|f64_(scan|eisel|stage2)|\w*exact_f64|nearest_f64|scale10_f64|big64|scan_number|decimal$)/);
  const said = [];
  if (all(/^bxr\.live\.(text|number)_arg$/)) said.push('It reads the arguments of agent tools, so something that visitors reach calls the game\'s `tool`.');
  if (all(/^std\.json\.decode/)) said.push(`The JSON reader is in it, ${(reader / 1024).toFixed(1)} KB with its numbers. Only a world that reads models or JSON of its own needs it.`);
  return said;
}
