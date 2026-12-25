// Two guns at once from behind the bench: the machine pistol in the right hand and the pistol in the left, both emptied into the
// table and loaded again by easy hands, again and again, with melons bursting, cases on the floor and the ammunition out.
export default async (page, { ask, wait, abi }) => {
  const where = async () => JSON.parse(await ask('where'));
  await page.waitForFunction(() => JSON.parse(window.ask('where')).guns.every((g) => g.here), null, { timeout: 45_000 }).catch(() => {});
  await ask('helpers', { easy: true });
  await ask('bring_gun', { id: 'smg' });
  await wait(700);
  const { guns } = await where();
  // The room is turned about the player when it starts, so what is asked for in its places has to be moved.
  await page.evaluate(() => window.headset.position.set(0, 1.6, 0));
  await wait(300);
  const origin = await page.evaluate((head) => [0, 1.6, 0].map((v, i) => window.app.x.input[head + i] - v), abi.IN_HEAD);
  const put = (side, place) => page.evaluate(([side, at]) => {
    const c = window.headset.controllers[side];
    c.position.set(...at);
    c.quaternion.set(0, 0, 0, 1);
  }, [side, place.map((v, i) => v - origin[i])]);
  const squeeze = (side) => page.evaluate((side) => window.headset.controllers[side].updateButtonValue('squeeze', 1), side);
  for (const [side, id] of [['left', 'pistol'], ['right', 'smg']]) await put(side, guns.find((g) => g.id === id).grip);
  await wait(400);
  await squeeze('left');
  await squeeze('right');
  await wait(400);
  await put('left', [-0.16, 1.38, -0.42]);
  await put('right', [0.14, 1.38, -0.42]);
  await wait(400);
  const held = (await where()).hands.map((h) => h.gun).join();
  if (held !== 'pistol,smg') throw new Error(`The hands should hold both guns, and hold ${held || 'nothing'}.`);
  await page.evaluate(() => {
    const { left, right } = window.headset.controllers;
    let n = 0;
    setInterval(() => {
      const k = n++ % 100; // Six seconds a round of it.
      const sway = Math.sin(n * 0.09) * 0.1;
      const upright = Math.sqrt(1 - sway * sway - 0.0013);
      right.quaternion.set(-0.035, sway, 0, upright);
      left.quaternion.set(-0.035, -sway, 0, upright);
      right.updateButtonValue('trigger', k < 60 ? 1 : 0);
      left.updateButtonValue('trigger', k < 60 && k % 6 < 3 ? 1 : 0);
      const load = k >= 62 && k % 6 === 2 ? 1 : 0;
      left.updateButtonValue('y-button', load);
      right.updateButtonValue('b-button', load);
      if (k === 61) window.ask('tidy');
    }, 60);
  });
  await wait(6500);
};
