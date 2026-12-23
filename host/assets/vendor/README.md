# Vendored decoders

Each one is fetched only when an asset needs it. `tests/unit/assets-vendor.test.mjs` checks the
hashes, so a change here has to be deliberate.

| File | Source | Licence | SHA-256 |
|---|---|---|---|
| `meshopt_decoder.js` | npm `meshoptimizer@1.3.0`, `meshopt_decoder.mjs`, unchanged | MIT | `10b313edaa0e322b0c1b46443f6c8b186b42139fe1eca189d50c09511d0ebedc` |
| `fzstd.js` | npm `fzstd@0.1.1`, `esm/index.mjs`, unchanged | MIT | `1a901fc5a58c349bbdb4f2aa1e688637ef56891ec58243a9f0cd863166b0d2a4` |
| `basis_transcoder.js` | `BinomialLLC/basis_universal` tag `1.16.4` (`900e40fb5d2502927360fe2f31762bdbb624455f`), `webgl/transcoder/build`, with `export default BASIS;` added at the end | Apache-2.0 | `f09ea701e164e22e0c4a3059d1c0ecb2cd7bd5b676b53ebfa03b2d521cf36db0` |
| `basis_transcoder.wasm` | the same folder, unchanged | Apache-2.0, with Zstandard under BSD | `57edc886080bbcda30a399c9d56efed5813335c8ac968a6f9bb080826c1d099c` |

The upstream `basis_transcoder.js`, before the added line, is
`a7bb97ecab372f4ad63db3ae74fcfe5e436f0cce02646ec1d3c4feb8b898face`.

Basis is pinned to 1.16.4 because its wasm is 473 KB; the current release is over 1 MB, and what it
adds (HDR, XUASTC) this engine doesn't use.
