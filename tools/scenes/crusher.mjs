// The busiest there is: both claws beat a car, take it by both sides, carry it into the rollers and beat at what hangs out of
// them, over and over in the same pattern. Sheets bend, glass and sparks fly and the mill turns.
export default async (page) => {
  await page.evaluate(() => {
    const from = performance.now();
    /** Where the hands are after `t` seconds, and whether they hold on: how far out, up and ahead. */
    const path = (t) => {
      if (t < 1.6) return [0.10, 1.17, (t * 3.1) % 1 < 0.5 ? -0.20 : -0.46, 1];
      if (t < 2.0) return [0.16, 1.17, -0.33, 0];
      if (t < 2.5) return [0.12, 1.16, -0.35, t > 2.2 ? 1 : 0];
      if (t < 3.2) return [0.12, 1.16 + (t - 2.5) * 0.5, -0.35, 1];
      if (t < 4.2) return [0.12, 1.5, -0.35 - (t - 3.2) * 0.33, 1];
      if (t < 5.8) return [0.10, 1.42, (t * 3.1) % 1 < 0.5 ? -0.42 : -0.62, 1];
      return [0.18, 1.3, -0.25, 0];
    };
    setInterval(() => {
      const [x, y, z, on] = path(((performance.now() - from) / 1000) % 6.5);
      for (const [side, s] of [['left', -1], ['right', 1]]) {
        const c = window.headset.controllers[side];
        c.position.set(s * x, y, z);
        c.updateButtonValue('trigger', on);
      }
    }, 11);
  });
};
