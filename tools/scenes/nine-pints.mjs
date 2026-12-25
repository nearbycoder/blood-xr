// The loudest there is: the giant's party with its fireworks and fountains begun again and again, seen from the practice green
// with the whole fairground in front, while the head sweeps from side to side and balls are putted.
export default async (page, { ask, wait, begin }) => {
  await page.evaluate(() => {
    const from = performance.now();
    setInterval(() => {
      const a = 0.35 * Math.sin(((performance.now() - from) / 1000) * 0.9);
      window.headset.quaternion.set(0.05, Math.sin(a), 0, Math.cos(a));
    }, 11);
  });
  await begin();
  for (let i = 0; i < 4; i++) {
    await ask('party');
    await ask('putt', { speed: 2 });
    await wait(2600);
  }
};
