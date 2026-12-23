// Builds small glTF and KTX2 files for the tests, and holds a few that need an encoder to make.
const align4 = (n) => (n + 3) & ~3;
export const base64 = (text) => new Uint8Array(Buffer.from(text, 'base64'));

/** A repeatable random number generator, so a fuzz failure can be run again. */
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects typed arrays into one buffer and writes the glTF around them. */
export class Builder {
  constructor() {
    this.parts = [];
    this.size = 0;
    this.json = { asset: { version: '2.0' }, bufferViews: [], accessors: [], meshes: [], nodes: [] };
  }

  view(data, extra = {}) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: bytes.length, ...extra });
    this.parts.push([this.size, bytes]);
    this.size = align4(this.size + bytes.length);
    return this.json.bufferViews.length - 1;
  }

  accessor(data, type, extra = {}) {
    const componentType = { Int8Array: 5120, Uint8Array: 5121, Int16Array: 5122, Uint16Array: 5123, Uint32Array: 5125, Float32Array: 5126 }[data.constructor.name];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    this.json.accessors.push({ bufferView: this.view(data), componentType, count: data.length / width, type, ...extra });
    return this.json.accessors.length - 1;
  }

  /** Adds a mesh of one primitive, placed by `node`. */
  mesh(attributes, { node = {}, ...primitive } = {}) {
    this.json.meshes.push({ primitives: [{ attributes, ...primitive }] });
    this.json.nodes.push({ mesh: this.json.meshes.length - 1, ...node });
    return this;
  }

  buffer() {
    const out = new Uint8Array(this.size);
    for (const [at, bytes] of this.parts) out.set(bytes, at);
    return out;
  }

  glb() {
    const body = this.buffer();
    const json = JSON.stringify({ ...this.json, buffers: this.json.buffers ?? [{ byteLength: this.size }] });
    const text = Buffer.from(json.padEnd(align4(Buffer.byteLength(json)) - Buffer.byteLength(json) + json.length));
    const out = new Uint8Array(28 + text.length + body.length);
    const words = new DataView(out.buffer);
    [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((w, i) => words.setUint32(i * 4, w, true));
    out.set(text, 20);
    words.setUint32(20 + text.length, body.length, true);
    words.setUint32(24 + text.length, 0x004e4942, true);
    out.set(body, 28 + text.length);
    return out;
  }
}

/** A one-metre quad in the XY plane that faces +Z. */
export const QUAD = {
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
  uvs: Float32Array.of(0, 1, 1, 1, 1, 0, 0, 0),
  indices: Uint16Array.of(0, 1, 2, 0, 2, 3),
};

/** A sphere with normals and uvs, as a GLB. */
export function sphere(rings = 12, sectors = 24) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= rings; r++) {
    for (let s = 0; s <= sectors; s++) {
      const a = (r / rings) * Math.PI;
      const b = (s / sectors) * Math.PI * 2;
      positions.push(Math.sin(a) * Math.cos(b), Math.cos(a), -Math.sin(a) * Math.sin(b));
      uvs.push(s / sectors, r / rings);
      if (r === rings || s === sectors) continue;
      const i = r * (sectors + 1) + s;
      if (r > 0) indices.push(i, i + sectors + 1, i + 1);
      if (r < rings - 1) indices.push(i + 1, i + sectors + 1, i + sectors + 2);
    }
  }
  const b = new Builder();
  const position = Float32Array.from(positions);
  return b.mesh(
    { POSITION: b.accessor(position, 'VEC3'), NORMAL: b.accessor(position, 'VEC3'), TEXCOORD_0: b.accessor(Float32Array.from(uvs), 'VEC2') },
    { indices: b.accessor(Uint32Array.from(indices), 'SCALAR') },
  ).glb();
}

/** A KTX2 file. `levels` are `{ data, unpacked }`, largest first. */
export function ktx2({ vkFormat, width, height, levels, scheme = 0, model = 0, transfer = 2, faces = 1, layers = 0 }) {
  const dfdAt = 80 + levels.length * 24;
  const dfdLength = 44;
  let at = align4(dfdAt + dfdLength);
  const places = levels.map(({ data }) => {
    const place = at;
    at = (at + data.length + 15) & ~15;
    return place;
  });
  const out = new Uint8Array(at);
  const view = new DataView(out.buffer);
  out.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  [vkFormat, 1, width, height, 0, layers, faces, levels.length, scheme, dfdAt, dfdLength].forEach((w, i) => view.setUint32(12 + i * 4, w, true));
  view.setUint32(dfdAt, dfdLength, true);
  out[dfdAt + 12] = model;
  out[dfdAt + 14] = transfer;
  levels.forEach(({ data, unpacked = data.length }, i) => {
    view.setUint32(80 + i * 24, places[i], true);
    view.setUint32(88 + i * 24, data.length, true);
    view.setUint32(96 + i * 24, unpacked, true);
    out.set(data, places[i]);
  });
  return out;
}

// An 8 by 8 grid of quads, 1000 units apart, facing +Z. Made with meshoptimizer 1.3.0: 16-bit
// positions, octahedral-filtered normals and a TRIANGLES index stream.
export const MESHOPT = {
  "count": 81,
  "indexCount": 384,
  "positions": "oP8HAC8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy8vfy8vLy8vLy/AAAAAL6oGBoiIiI9oiIg9iPaIiIiPaIg9PYiI9oiIiI9oPT2IiIj2iIiIjz09aIiIiPaIiIg9wAAAAAhVAQAAMAAvDAADAC8vAMAAMC8vAAwAAy8vAADAAC9VAQAAMAAGDAADAAgIAMAAMAgIAAwAAwgIAADAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "normals": "oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfwA=",
  "indices": "4f4N/hP+Ev4S/hL+Ev4S/hL+Df4T/hL+Ev4S/hL+Ev4S/g3+E/4S/hL+Ev4S/hL+Ev4N/hP+Ev4S/hL+Ev4S/hL+Df4T/hL+Ev4S/hL+Ev4S/g3+E/4S/hL+Ev4S/hL+Ev4N/hP+Ev4S/hL+Ev4S/hL+Df4T/hL+Ev4S/hL+Ev4SDxTzBPIC8gLyAvIC8gLyAg8E8wTyAvIC8gLyAvIC8gIPBPME8gLyAvIC8gLyAvICDwTzBPIC8gLyAvIC8gLyAg8E8wTyAvIC8gLyAvIC8gIPBPME8gLyAvIC8gLyAvICDwTzBPIC8gLyAvIC8gLyAg8E8wTyAvIC8gLyAvIC8gIAdodWZ3iphmWJaJgBaQAA"
};

// 16 by 16 with all mips: red on the left, blue on the right. Made with Basis Universal 1.16.4.
export const ETC1S =
  'q0tUWCAyMLsNChoKAAAAAAEAAAAQAAAAEAAAAAAAAAAAAAAAAQAAAAUAAAABAAAAyAAAACwAAAD0AAAAJAAAABgBAAAAAAAA8gAAAAAAAAAPAgAAAAAAAAMAAAAAAAAAAAAAAAAAAAANAgAAAAAAAAIAAAAAAAAAAAAAAAAAAAAMAgAAAAAAAAEAAAAAAAAAAAAAAAAAAAALAgAAAAAAAAEAAAAAAAAAAAAAAAAAAAAKAgAAAAAAAAEAAAAAAAAAAAAAAAAAAAAsAAAAAAAAAAIAKACjAQIAAwMAAAAAAAAAAAAAAAA/AAAAAAAAAAAA/////x8AAABLVFh3cml0ZXIAQmFzaXMgVW5pdmVyc2FsIDEuMTYAAAcAAwA7AAAADQAAADIAAAAAAAAAAAAAAAAAAAADAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAACDAEwABAABBUPRaDh2CfgBRAAAAAIBABsvlhgFMARAAAAAAQVvohwBMABAAAAACQEtC9zpOjoXP0eQurKqqqrq+vr5+fX19BQBBRAABAAAAEMMNuD/FB0AEAAEAACCQxUTAhIABAAAgADYeRRQOwEQAAAAAAABSAAgACx+vFTHmBAA=';
export const ETC1S_ALPHA =
  'q0tUWCAyMLsNChoKAAAAAAEAAAAQAAAAEAAAAAAAAAAAAAAAAQAAAAUAAAABAAAAyAAAADwAAAAEAQAAJAAAACgBAAAAAAAAFwEAAAAAAABQAgAAAAAAAA0AAAAAAAAAAAAAAAAAAABJAgAAAAAAAAcAAAAAAAAAAAAAAAAAAABFAgAAAAAAAAQAAAAAAAAAAAAAAAAAAABBAgAAAAAAAAQAAAAAAAAAAAAAAAAAAAA/AgAAAAAAAAIAAAAAAAAAAAAAAAAAAAA8AAAAAAAAAAIAOACjAQIAAwMAAAAAAAAAAAAAAAA/AAAAAAAAAAAA/////0AAPw8AAAAAAAAAAP////8fAAAAS1RYd3JpdGVyAEJhc2lzIFVuaXZlcnNhbCAxLjE2AAANAAgASwAAAB0AAAA3AAAAAAAAAAAAAAAAAAAABgAAAAYAAAAHAAAAAAAAAAAAAAADAAAAAwAAAAQAAAAAAAAAAAAAAAIAAAACAAAAAgAAAAAAAAAAAAAAAgAAAAIAAAACAAAAAAAAAAAAAAABAAAAAQAAAAEAAAAewBMAAQAAQaNRUCNFcGkBRAEYAAAQhDF1I1ge4AN4AjAAABAsCQQEwrf/CEAEBAAAAEEQ5eFTsoTTdzsDFMVe/1TZdLB+/0RDFgcIBaIEAAAAAIKSzVMOs7CEgYGBgbZVTRKA/wfYNgBBRAABAAAAEMMNuD/FDUAEBgEAAEFYiNFxScDbAAIAhoAX8glOoTTC28QBMAVAAAAAAIAcAQIHox8AvwGPAO8BCTwO+epzABZod2X4BlooOl0Z+AI=';
export const UASTC =
  'q0tUWCAyMLsNChoKAAAAAAEAAAAQAAAAEAAAAAAAAAAAAAAAAQAAAAUAAAACAAAAyAAAACwAAAD0AAAAJAAAAAAAAAAAAAAAAAAAAAAAAACQAQAAAAAAACcAAAAAAAAAAAEAAAAAAABjAQAAAAAAAC0AAAAAAAAAQAAAAAAAAABKAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAxAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAYAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACmAQIAAwMAAAAAAAAAAAAAAAB/AAAAAAAAAAAA/////x8AAABLVFh3cml0ZXIAQmFzaXMgVW5pdmVyc2FsIDEuMTYAACi1L/0gEIEAAFcUhvM/s6gCAAAAAAAAAAAotS/9IBCBAABbss7T3bRx7vX/8f/x//H/KLUv/SAQgQAAIUBjo8IgD6wA7gDuAO4A7ii1L/0gQCUBANhbgYsi2w4yELlLtPUCrSdhh6d52sPDwwMAAAACAIbCK8F5ASi1L/1gAADtAAB4l9sD5T/apACCR/q/MKsDBAC8IVAALDZzghdwAQ==';
