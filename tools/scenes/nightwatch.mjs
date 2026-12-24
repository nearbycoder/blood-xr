// The thick of a night: both swarms full, five divers and the Count, while a player draws and looses without a pause across all of
// them, in the same pattern every time.
export default async (page, { ask, wait }) => {
  await ask('begin');
  await wait(300);
  await ask('hour', { share: 0.6 });
  await page.evaluate(() => {
    const more = () => {
      const said = window.ask('send', { what: 'swarm', from: 'left', bats: 26 });
      if (said.startsWith('Nothing')) { window.ask('begin'); window.ask('hour', { share: 0.6 }); }
      window.ask('send', { what: 'count', from: 'middle' });
      window.ask('send', { what: 'swarm', from: 'right', bats: 26 });
      for (const from of ['left', 'middle', 'right', 'left', 'right']) window.ask('send', { what: 'diver', from });
    };
    more();
    const { left, right } = window.headset.controllers;
    const bow = [-0.08, 1.45, -0.5];
    const begun = performance.now();
    let last = 0;
    let hour = 0;
    setInterval(() => {
      const t = (performance.now() - begun) / 1000;
      if (t - last > 1.5) { last = t; more(); }
      if (t - hour > 9) { hour = t; window.ask('hour', { share: 0.6 }); }
      const n = Math.floor(t / 0.7);
      const u = (t % 0.7) / 0.7;
      const [yaw, pitch] = [0.75 * Math.sin(n * 2.4), 0.16 + 0.12 * Math.sin(n * 1.3)];
      const way = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      const back = u < 0.2 ? 0.2 : 0.2 + 0.44 * Math.min((u - 0.2) / 0.5, 1);
      left.position.set(...bow);
      left.updateButtonValue('trigger', 0);
      right.position.set(...bow.map((v, i) => v - way[i] * back));
      right.updateButtonValue('trigger', u > 0.1 && u < 0.85 ? 1 : 0);
    }, 14);
  });
};
