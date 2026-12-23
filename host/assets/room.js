// A room described by its half size, then lamp centres relative to the room, their radiance and size.
// The right square uses the same folded directions as the Atrium. The left holds a tiling sheet of
// pitting, scratches and grain. All levels are linear, so either renderer can upload the same bytes.
export function roomPicture(url) {
  const [lightMap, shapes] = url.slice(9).split('~');
  const a = lightMap.split(',').map(Number);
  const boxes = shapes ? shapes.split(',').map(Number) : [];
  if (boxes.length % 9 || boxes.length > 24 * 9 || !boxes.every(Number.isFinite)) throw Error('Invalid reflection bounds');
  if (a.length < 3 || a.length > 3 + 64 * 7 || (a.length - 3) % 7 || !a.every(Number.isFinite)
      || Math.min(...a.slice(0, 3)) <= 0) throw Error('Invalid room or lamp');
  const n = 512;
  const pixels = new Uint8ClampedArray(8 * n * n);
  let seed = 237;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const fold = x => 255 * x / (1 + 0.98 * x);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let at = 4 * (j * n * 2 + i);
      pixels[at] = 255 * random();
      pixels[at + 2] = 255 * random();
      pixels[at + 3] = 255;
      at += n * 4;
      let x = (i + 0.5) * 2 / n - 1, z = (j + 0.5) * 2 / n - 1;
      const y = 1 - Math.abs(x) - Math.abs(z);
      if (y < 0) {
        const ox = x;
        x = Math.sign(x) * (1 - Math.abs(z));
        z = Math.sign(z) * (1 - Math.abs(ox));
      }
      const d = 1 / Math.max(Math.abs(x) / a[0], Math.abs(y) / a[1], Math.abs(z) / a[2]);
      const u = d * x, v = d * y, w = d * z;
      const rib = Math.abs((u + w) % 1) < 0.11;
      const light = (rib ? 0.3 : 1) * (0.016 + 0.04 * Math.max(0, y));
      let r = light, g = light * 1.5, b = light * 2;
      for (let k = 3; k < a.length; k += 7) {
        // Project a fitting onto the wall behind it. A bright core and a broad pool on the wall.
        const lx = a[k], ly = a[k+1], lz = a[k+2];
        const t = Math.max(Math.abs(lx) / a[0], Math.abs(ly) / a[1], Math.abs(lz) / a[2], 0.01);
        const dx = u * t - lx, dy = v * t - ly, dz = w * t - lz;
        const q = (dx*dx + dy*dy + dz*dz) / Math.max(a[k+6] ** 2, 0.001);
        const power = 1 / (1 + q*q*q) + 0.13 / (1 + q);
        r += a[k+3] * power;
        g += a[k+4] * power;
        b += a[k+5] * power;
      }
      let nearest = d;
      for (let k = 0; k < boxes.length; k += 9) {
        const ix = 1 / (x || 1e-7), iy = 1 / (y || 1e-7), iz = 1 / (z || 1e-7);
        const px = boxes[k] * ix, py = boxes[k+1] * iy, pz = boxes[k+2] * iz;
        const hx = Math.abs(boxes[k+3] * ix), hy = Math.abs(boxes[k+4] * iy), hz = Math.abs(boxes[k+5] * iz);
        const front = Math.max(px-hx, py-hy, pz-hz);
        if (front <= 0 || front >= nearest || front > Math.min(px+hx, py+hy, pz+hz)) continue;
        nearest = front;
        const shade = front === py-hy ? 1.2 : front === px-hx ? 0.81 : 0.64;
        r = boxes[k+6] * shade; g = boxes[k+7] * shade; b = boxes[k+8] * shade;
      }
      pixels[at] = fold(r);
      pixels[at+1] = fold(g);
      pixels[at+2] = fold(b);
      pixels[at+3] = 255;
    }
  }
  for (let k = 0; k < 780; k++) {
    let x = random() * n, y = random() * n;
    const angle = random() * 3.14, length = 4 + random() ** 4 * 110;
    for (let t = 0; t < length; t++) {
      pixels[4 * ((x & 511) + 1024 * (y & 511)) + 1] = 255 * (0.4 + random() * 0.6);
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
  }
  const levels = [new Uint8Array(pixels.buffer)];
  for (let h = n; h > 1; h /= 2) {
    const src = levels.at(-1), dst = new Uint8Array(2 * h * h);
    for (let j = 0; j < h / 2; j++) for (let i = 0; i < h; i++) {
      const at = 8 * (j * h * 2 + i);
      for (let k = 0; k < 4; k++) {
        const p = at + k, q = p + 8*h;
        dst[(j*h+i)*4+k] = (src[p]+src[p+4]+src[q]+src[q+4]+2) >> 2;
      }
    }
    levels.push(dst);
  }
  return { format: 0x8058, width: n * 2, height: n, levels };
}
