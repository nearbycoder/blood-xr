// The artery's centre line, for a page that moves the visitor along it: `centre(s)` is where to put the
// head, s metres in, with app.controls.place(...centre(s)). The same curve as `centre` in shape.blood.

/** How far in a visitor can go: inside the heart. */
export const FARTHEST = 57;

const soft = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** [x, y, z] of the centre line, `s` metres from the start. */
export function centre(s) {
  const wind = 1 - soft(36, 46, s);
  return [1.2 * wind * Math.sin(0.2 * s), 1.6 + 0.45 * wind * Math.sin(0.15 * s), -s];
}
