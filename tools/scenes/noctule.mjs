// The busiest of Noctule: the owl about, low over the market, a call running through the roofs all the time, moths caught
// on the way, and a wide turn that keeps the middle of the town in view.
export default async (page, { ask, wait, begin }) => {
  const arms = (tilt) => page.evaluate((tilt) => {
    for (const [side, s] of [['left', -1], ['right', 1]]) window.headset.controllers[side].position.set(s * 0.62, 1.38 - (s * tilt) / 2, -0.28);
  }, tilt);
  await arms(0);
  await ask('flight', { action: 'start', mode: 'owl' });
  await wait(800);
  await ask('flight', { action: 'launch' });
  await wait(400);
  await ask('visit', { place: 'market' });
  await wait(700);
  await arms(0.3);
  await page.evaluate(() => { setInterval(() => window.ask('call'), 1100); });
  await begin();
};
