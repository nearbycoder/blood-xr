// The thick of a late hour: as many of the dead as there is room for, a machine pistol in each hand, both held down and swept
// over them in the same pattern every time, lanterns going up.
export default async (page, { ask, wait }) => {
  await ask('night', { action: 'start', endless: true });
  await wait(300);
  await ask('guns', { gun: 'machine pistol', hand: 'both' });
  await page.evaluate(() => {
    const crowd = [['walker', 4], ['runner', 2], ['coffin bearer', 1], ['lantern bearer', 2], ['limper', 1], ['crawler', 1]];
    const more = () => { for (const [kind, count] of crowd) window.ask('raise', { kind, count }); };
    more();
    const from = performance.now();
    let last = 0;
    setInterval(() => {
      const t = (performance.now() - from) / 1000;
      if (t - last > 2) {
        last = t;
        if (!window.ask('night', { action: 'score' }).startsWith('Playing')) {
          window.ask('night', { action: 'start', endless: true });
          window.ask('guns', { gun: 'machine pistol', hand: 'both' });
        }
        more();
      }
      for (const [side, s] of [['left', -1], ['right', 1]]) {
        const [across, up] = [s * 0.12 + 0.42 * Math.sin(t * 1.1 + s), -0.06 + 0.05 * Math.sin(t * 1.7 + s * 2)];
        const hand = [s * 0.18, 1.34, -0.34];
        window.aim(`controllers.${side}`, hand, [hand[0] + Math.sin(across), hand[1] + Math.tan(up), hand[2] - Math.cos(across)]);
        // Two seconds of fire in three, so that a crowd gathers.
        window.headset.controllers[side].updateButtonValue('trigger', t % 3 < 2 ? 1 : 0);
      }
    }, 16);
  });
};
