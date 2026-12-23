# Working in this repository

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It holds the contract, the interfaces and
the speed rules. `demos/hello` is a complete small example.

## Commands

```sh
export PATH="$HOME/.blood/bin:$PATH"   # Blood 0.0.19, pinned in workspace.blood
blood pkg lock                         # after adding a package or a dependency
blood check engine/phys                # typecheck and ownership
blood test engine/phys                 # tests in one package
node tools/build.mjs hello             # demos/hello -> dist/hello.wasm (needs wasm-ld)
npm test                               # JavaScript unit tests
npm run e2e                            # Chrome with an emulated headset
node tools/serve.mjs                   # http://localhost:8080
```

`blood guide`, `blood guide std` and `blood guide traps` work offline. `blood map --sig 'math.*'`
prints a package's signatures.

## Blood, learned here

- There are no operators on vectors: `a.add(b.scale(t))`. The right-handed maths is in `math`.
- No global state. An experience's state lives in a `std.hot` box that the host holds a handle to.
  The handle is a 64-bit number with a generation in its high bits; never truncate it.
- `for i in 0..n` needs `n: u64`, or a suffix: `0..12u64`. There is no `as`: use `x.to_f32()`.
- Closures can't be stored in a local or a field. Pass them straight to a call, or use a `fn`.
- Overflow, bounds and shifts trap. Use `@overflow(wrap)` on hashes and random number generators.
- Indexing `v[i]` borrows; `v.get(i)` clones. `Vec.push` moves.
- `priv` hides an item in its file. Write `pub` on everything others use, with a `///` line.
- A struct with field defaults can be written `Material { roughness: 0.2 }`.
- Wrap warm-frame tests around `std.perf.heap_allocs()`, and build inputs before measuring.

## Style

- Comments say why, or what a reader can't see. No banners about history or authorship.
- Names are plain words. Units are metres, seconds and radians.
- JavaScript is plain ES modules: no build step, no runtime dependencies.
- Never claim a speed that hasn't been measured, and say what it was measured on.
