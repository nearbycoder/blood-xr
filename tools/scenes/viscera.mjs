// The thick of a round with the most blood there is: six organs up every 0.9 seconds whatever the round throws, both blades going
// back and forth through them in the same pattern every time, and the well going up every 5 seconds.
export default async (page, { ask, wait }) => {
  await ask('blood', { amount: 'flood' });
  await ask('round', { action: 'start', mode: 'timed' });
  await wait(300);
  await page.evaluate(() => {
    const kinds = ['heart', 'liver', 'leg', 'lungs', 'arm', 'blood bag', 'brain', 'stomach', 'kidney'];
    const from = performance.now();
    let [next, thrown, gush] = [0, 0, 2];
    setInterval(() => {
      const t = (performance.now() - from) / 1000;
      if (t > next) { next = t + 0.9; for (let i = 0; i < 2; i++) window.ask('throw', { what: kinds[thrown++ % kinds.length], count: 3 }); }
      if (t > gush) { gush = t + 5; window.ask('fountain'); }
      for (const [side, s] of [['left', -1], ['right', 1]]) {
        const [across, up] = [s * 0.1 - 0.62 * Math.sin(t * 9 + s), 0.12 + 0.22 * Math.sin(t * 2.3 + s)];
        const hand = [s * 0.2, 1.22, -0.3];
        window.aim(`controllers.${side}`, hand, [hand[0] + Math.sin(across), hand[1] + Math.tan(up), hand[2] - Math.cos(across)]);
      }
    }, 11);
  });
};
