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

test('the light ones look like the guns they stand for, from where they are seen', async (t) => {
  const { page, errors, close } = await open('/demos/dry-fire/guns/look.html?still', { viewport: { width: 400, height: 260 } });
  t.after(close);
  await page.waitForFunction(() => window.ready);
  for (const gun of GUNS) {
    for (const [light, most, away] of [['whole', 4600, 0.75], ['far', 1600, 2.4]]) {
      const seen = await page.evaluate(async ([gun, light, away]) => {
        const { parts } = await (await fetch(`${gun}/gun.json`)).json();
        // As many dots to a degree as a headset has.
        const shown = async (change) => {
          const said = await window.show({ gun, turn: 195, tilt: 12, away, look: [0, -0.03, -0.08], lens: 10.4, ...change });
          return { ...said, picture: await window.look() };
        };
        const full = await shown({}), thin = await shown({ light });
        const empty = (await shown({ hide: Object.keys(parts) })).picture;
        const differ = (p, q, by) => p.reduce((n, v, i) => n + (Math.abs(v - q[i]) > by), 0);
        return { triangles: thin.triangles, problems: thin.problems, off: differ(full.picture, thin.picture, 48) / differ(full.picture, empty, 12) };
      }, [gun, light, away]);
      assert.deepEqual(seen.problems, [], gun);
      assert.ok(seen.triangles > 1000 && seen.triangles <= most, `${gun} ${light} has ${seen.triangles} triangles`);
      t.diagnostic(`${gun} ${light}: ${(seen.off * 100).toFixed(1)}% of its dots look different`);
      assert.ok(seen.off < 0.18, `${(seen.off * 100).toFixed(1)}% of the ${gun} looks different when it is ${light}`);
    }
  }
  assert.deepEqual(errors, []);
});
