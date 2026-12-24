// The guns of demos/dry-fire by themselves, as the engine draws them on demos/dry-fire/guns/look.html.
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';

const GUNS = ['pistol', 'revolver', 'pump', 'classic', 'frontier', 'double', 'lever', 'bolt', 'carbine', 'battle', 'smg', 'flintlock'];

for (const renderer of ['WebGL2', 'WebGPU']) {
  test(`all twelve guns are drawn by ${renderer}, shut and open`, async (t) => {
    const { page, errors, close } = await open(`/demos/dry-fire/guns/look.html?still${renderer === 'WebGPU' ? '&gpu' : ''}`, { viewport: { width: 400, height: 260 } });
    t.after(close);
    await page.waitForFunction(() => window.ready);
    for (const gun of GUNS) {
      const seen = await page.evaluate(async (gun) => {
        const { parts } = await (await fetch(`${gun}/gun.json`)).json();
        const shown = async (change) => {
          const said = await window.show({ gun, turn: 200, tilt: 15, away: 0.5, look: [0, -0.03, -0.08], lens: 40, ...change });
          return { ...said, picture: await window.look() };
        };
        const shut = await shown({});
        const open = await shown({ pose: Object.fromEntries(Object.keys(parts).map((n) => [n, 1])) });
        const [a, b] = [shut.picture, open.picture];
        // What is not the floor or the sky behind it, and what moved.
        const empty = (await shown({ hide: Object.keys(parts) })).picture;
        const differ = (p, q) => p.reduce((n, v, i) => n + (Math.abs(v - q[i]) > 12), 0) / p.length;
        return { triangles: shut.triangles, problems: open.problems, gun: differ(a, empty), moved: differ(a, b) };
      }, gun);
      assert.deepEqual(seen.problems, [], gun);
      assert.ok(seen.triangles > 15000 && seen.triangles < 42000, `${gun} has ${seen.triangles} triangles`);
      assert.ok(seen.gun > 0.02, `only ${seen.gun} of the picture is the ${gun}`);
      assert.ok(seen.moved > 0.002, `only ${seen.moved} of the picture changed when the ${gun} was opened`);
    }
    assert.deepEqual(errors, []);
  });
}
