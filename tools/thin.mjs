// For the scripts that write small sounds into a module (`demos/*/sounds.mjs`, `engine/*/sounds.mjs`).

/**
 * Keeps one sample in every `by`, after taking out what the lower rate can't hold. `by` needn't be whole:
 * 48,000 a second made into 11,000 falls between the samples there are.
 */
export function thin(x, by) {
  const half = Math.ceil(by * 12);
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    const mid = i * by;
    const first = Math.ceil(mid - half);
    let sum = 0;
    for (let k = first; k <= mid + half; k++) {
      const d = k - mid;
      const sinc = Math.abs(d) > 1e-6 ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
      sum += (x[k] ?? 0) * sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
    }
    return sum;
  });
}
