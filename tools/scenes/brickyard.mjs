// Both cannons, bombs, and the whole castle in pieces on the table: every brick in the air or lying, smoke, and the panel open.
// The castle is brought down by the same volley each time, and flies back in between.
const VOLLEY = [[-0.2, 0.22, 1.02], [-0.06, 0.06, 1.0], [-0.13, 0.13, 0.98], [-0.2, 0.22, 0.97], [0, 0.1, 0.97]];

export default async (page, { ask, wait }) => {
  const point = (left, right, y) => page.evaluate(([left, right, y]) => {
    window.aim('controllers.left', [-0.25, 1.2, -0.2], [left, y, -0.70]);
    window.aim('controllers.right', [0.25, 1.2, -0.2], [right, y, -0.70]);
  }, [left, right, y]);
  const pull = (v) => page.evaluate((v) => { for (const side of ['left', 'right']) window.headset.controllers[side].updateButtonValue('trigger', v); }, v);
  // Looking down at the table.
  await page.evaluate(() => window.headset.quaternion.set(-Math.sin(0.21), 0, 0, Math.cos(0.21)));
  await point(-0.2, 0.22, 1.02);
  await wait(1200);
  for (let k = 0; k < 2; k++) {
    await ask('bring_down', { with: k ? 'cannon' : 'bombs' });
    await wait(500);
    for (const [left, right, y] of VOLLEY) {
      await point(left, right, y);
      await wait(120);
      await pull(1);
      await wait(80);
      await pull(0);
      await wait(260);
    }
    await wait(700);
    if (!k) { await ask('bring_down', { with: 'rewind' }); await wait(3300); }
  }
};
