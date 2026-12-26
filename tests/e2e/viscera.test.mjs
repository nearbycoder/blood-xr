// Plays demos/viscera, which is Organ Ninja, the way a visitor would: with a mouse, two fingers, two
// controllers and bare hands. The player here sees only what is drawn: it finds the organs among the
// instances the page hands to the GPU.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { aim, enter, fingers, frames, visit as play } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const WIDTH = 1280;
const HEIGHT = 720;
const shot = (page, name) => page.screenshot({ path: `dist/shots/viscera-${name}.png` });

/** Opens the page. `look()` lists the organs still whole, in shares of the page, and `said()` how the round goes. */
async function visit(t, options = {}) {
  const { page, errors, close } = await play('viscera', { frames: 30, ...options });
  t.after(close);
  await page.evaluate((abi) => {
    const { app } = window;
    const { x } = app;
    const each = (shade, see) => {
      for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
        const at = d * abi.DRAW_STRIDE;
        const m = x.draws[at + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE;
        if (x.materials[m + abi.MAT_SHADE] === shade) see(m, x.draws[at + abi.DRAW_FIRST], x.draws[at + abi.DRAW_COUNT]);
      }
    };
    window.count = (shade) => {
      let n = 0;
      each(shade, (_, first, count) => { n += count; });
      return n;
    };
    window.look = () => {
      const seen = [];
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      const bits = new Uint32Array(x.inst.buffer, x.inst.byteOffset);
      each(abi.SHADE_FLESH, (m, first, count) => {
        const kind = x.materials[m + abi.MAT_PARAMS];
        for (let i = first; i < first + count; i++) {
          const o = i * abi.INSTANCE_STRIDE;
          // Once cut, the tint holds the plane of the cut and doesn't end in 255.
          if (bits[o + abi.INST_COLOR] >>> 24 !== 255) continue;
          const p = x.inst.subarray(o, o + 3);
          const eye = [0, 1, 2].map((r) => v[r] * p[0] + v[4 + r] * p[1] + v[8 + r] * p[2] + v[12 + r]);
          seen.push({ x: 0.5 + (0.5 * eye[0] * v[16]) / -eye[2], y: 0.5 - (0.5 * eye[1] * v[21]) / -eye[2], bad: kind === 11 || kind === 12 });
        }
      });
      return seen;
    };
    window.said = () => window.ask('round', { action: 'score' });
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
  }, { ...abi });
  return { page, errors };
}

const said = (page) => page.evaluate(() => window.said());
const until = (page, words, timeout = 10_000) => page.waitForFunction((words) => window.said().includes(words), words, { timeout });
const untilCut = (page, n) => page.waitForFunction((n) => Number(window.said().match(/cut (\d+)/)?.[1]) >= n, n, { timeout: 40_000 });
const cuts = (text) => Number(text.match(/cut (\d+)/)?.[1] ?? 0);

async function press(page, x, y) {
  await page.mouse.move(x * WIDTH, y * HEIGHT);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  // A new screen takes no press for a moment.
  await page.waitForTimeout(500);
}

/** How near `o` comes to the way from one place to another, in heights of the page. */
function nearness(o, from, to) {
  const wide = WIDTH / HEIGHT, [ax, ay, bx, by, px, py] = [from.x * wide, from.y, to.x * wide, to.y, o.x * wide, o.y];
  const long = (bx - ax) ** 2 + (by - ay) ** 2;
  const u = long ? Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / long)) : 0;
  return Math.hypot(ax + u * (bx - ax) - px, ay + u * (by - ay) - py);
}

/** One quick swing through an organ. */
async function swingAt(page, o) {
  await page.mouse.move((o.x - 0.07) * WIDTH, (o.y + 0.02) * HEIGHT);
  await page.waitForTimeout(18);
  for (const u of [-0.03, 0.01, 0.05, 0.08]) {
    await page.mouse.move((o.x + u) * WIDTH, (o.y - u * 0.3) * HEIGHT);
    await page.waitForTimeout(12);
  }
}

/** Both hands swing back and forth in front of the player until `rest`. A fist has its thumb up, `roll` from palm down. */
const wave = (page, kind, lift, roll = 0) => page.evaluate(([kind, lift, roll]) => {
  const { left, right } = window.headset[kind];
  const from = performance.now();
  window.waving = true;
  const swing = () => {
    if (!window.waving) return;
    const a = Math.sin((performance.now() - from) / 90);
    const b = Math.sin((performance.now() - from) / 700) * 0.2 + lift;
    const [s, c] = [Math.sin(roll / 2), Math.cos(roll / 2)];
    for (const [hand, y, z] of [[left, 0.35 * a + 0.05, s], [right, 0.35 * a - 0.05, -s]]) {
      hand.quaternion.set(b * c + y * z, y * c - b * z, z, c);
    }
    requestAnimationFrame(swing);
  };
  swing();
}, [kind, lift, roll]);
const rest = (page) => page.evaluate(() => { window.waving = false; });

// Where buttons are on a panel that hangs 1.05 m in front of eyes 1.6 m up.
const HAND = [0.25, 1.25, -0.3];
const PLAY = [0, 1.606, -1.06];
const CALM = [0, 1.458, -1.046];

const trigger = async (page) => {
  for (const v of [1, 0]) {
    await page.evaluate((v) => window.headset.controllers.right.updateButtonValue('trigger', v), v);
    await page.waitForTimeout(180);
  }
  await page.waitForTimeout(450);
};

test('a visitor plays a classic round with the mouse, from the menu to the result', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await page.waitForTimeout(1500);
  await shot(page, 'menu');
  await press(page, 0.5, 0.495); // Play
  await press(page, 0.5, 0.453); // Classic
  await until(page, 'Playing (Classic, 3 lives left)');

  const from = Date.now();
  // The blade cuts wherever the mouse goes, so a mine on the way to an organ ends the round as well.
  let blade = { x: 0.5, y: 0.296 };
  while (Date.now() - from < 14_000) {
    const seen = await page.evaluate(() => window.look());
    const bad = seen.filter((o) => o.bad);
    const next = seen.find((o) => !o.bad && o.y > 0.05 && o.y < 0.62 && o.x > 0.05 && o.x < 0.95 && !bad.some((b) => (Math.abs(b.x - o.x) < 0.17 && Math.abs(b.y - o.y) < 0.2) || nearness(b, blade, o) < 0.2));
    if (next) { await swingAt(page, next); blade = { x: next.x + 0.08, y: next.y - 0.024 }; } else await page.waitForTimeout(12);
  }
  const played = await said(page);
  t.diagnostic(played);
  await shot(page, 'play');
  assert.ok(cuts(played) >= 8, played);
  assert.ok(await page.evaluate((s) => window.count(s), abi.SHADE_SPLASH) > 4, 'the floor is marked');

  // Nothing moves during a pause, and it goes on after a count.
  await page.keyboard.press('Escape');
  await until(page, 'Paused');
  await page.waitForTimeout(500);
  const still = await page.evaluate(() => window.look());
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(() => window.look()), still);
  await shot(page, 'pause');
  await page.keyboard.press('Escape');

  // Left alone, three get away and it is over.
  await page.mouse.move(WIDTH * 0.02, HEIGHT * 0.97);
  await until(page, 'The round is over', 40_000);
  await page.waitForTimeout(700);
  await shot(page, 'result');
  assert.ok(Number(await page.evaluate(() => window.saved('best classic'))) > 50, 'the best score is kept');
  assert.deepEqual(errors, []);
});

test('ending on the frame of a sweep saves the combo and unlocks the next blades once', async (t) => {
  const { page, errors } = await visit(t, { saves: { blood: '0', cuts: '117' } });
  await page.mouse.move(120, 195);
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await until(page, 'Playing (Calm');
  await page.evaluate((dt) => {
    const { x } = window.app;
    const { frame } = x;
    let i = 0;
    window.ask('throw', { what: 'brain', count: 3 });
    x.frame = function () {
      // Let the row reach the mouse, then allow for a slow machine to send the swing.
      this.input[dt] = ++i <= 46 ? 1 / 60 : 1 / 300;
      frame.call(this);
      if (i === 46) window.ready = true;
      if (i >= 46 && !window.said().includes('cut 0,')) {
        x.frame = frame;
        window.contact = window.said();
        window.result = window.ask('round', { action: 'end' });
      }
    };
  }, abi.IN_DT);
  await page.waitForFunction(() => window.ready);
  await page.mouse.move(1160, 195);
  await page.waitForFunction(() => window.result, null, { timeout: 10_000 });
  const [contact, result] = await page.evaluate(() => [window.contact, window.result]);
  assert.equal(cuts(contact), 3, contact);
  const total = Number(contact.match(/score (\d+)/)[1]) + 18;
  assert.ok(result.includes(`score ${total}, cut 3, missed 0, most in one swing 3`), result);
  await page.waitForFunction((n) => window.saved('best calm') === String(n) && window.saved('cuts') === '120', total);
  assert.match(await page.evaluate(() => window.ask('blades', { which: 'cleavers' })), /hold cleavers/);
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await until(page, 'score 0, cut 0');
  assert.equal(await page.evaluate(() => window.saved('cuts')), '120');
  assert.deepEqual(errors, []);
});

test('two fingers are two blades', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  const finger = await fingers(page);
  const touch = (type, points) => finger(type, points.map(([x, y]) => ({ x: x * WIDTH, y: y * HEIGHT })));
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await page.waitForTimeout(400);
  await touch('touchStart', [[0.1, 0.9], [0.9, 0.9]]);
  let both = 0;
  for (let i = 0; i < 60; i++) {
    const a = i % 2 ? 0.08 : 0.46;
    await touch('touchMove', [[a, 0.3 + (i % 5) * 0.06], [1 - a, 0.3 + (i % 5) * 0.06]]);
    await page.waitForTimeout(40);
    both = Math.max(both, await page.evaluate((s) => window.count(s), abi.SHADE_STEEL));
  }
  await shot(page, 'fingers');
  await touch('touchEnd', []);
  assert.equal(both, 2);
  assert.ok(cuts(await said(page)) >= 2, await said(page));
  assert.deepEqual(errors, []);
});

test('a two-finger sweep leaves a clear result and a clean retry after turning the phone', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { viewport: { width: 390, height: 844 }, saves: { blood: '2' } });
  const touch = await fingers(page);
  const tap = async (x, y) => {
    await touch('touchStart', [{ x, y }]);
    await frames(page, 5);
    await touch('touchEnd');
    await frames(page, 5);
  };
  const counts = () => page.evaluate((shades) => shades.map(window.count),
    [abi.SHADE_STEEL, abi.SHADE_FLESH, abi.SHADE_BLOOD, abi.SHADE_SPLASH]);
  await page.evaluate((dt) => {
    const { x } = window.app;
    const frame = x.frame.bind(x);
    window.dt = 1 / 60;
    x.frame = () => { x.input[dt] = window.dt; frame(); };
  }, abi.IN_DT);
  await tap(195, 419); // Play
  await frames(page, 25);
  await tap(195, 442); // Timed
  await until(page, 'Playing (Timed');
  const row = [{ x: 54, y: 239 }, { x: 336, y: 239 }];
  await touch('touchStart', row);
  await frames(page, 6);
  await page.evaluate(() => {
    window.ask('throw', { what: 'heart', count: 6 });
    window.ask('fountain');
  });
  await frames(page, 46);
  // Keep the spray in the air even on machines that take a while to deliver touch events.
  await page.evaluate(() => { window.dt = 1 / 300; });
  await touch('touchMove', row.reverse());
  await untilCut(page, 6);
  const [blades, pieces, drops] = await counts();
  assert.equal(blades, 2);
  assert.ok(pieces >= 12 && drops > 100);
  await touch('touchEnd');
  await frames(page, 4);
  assert.equal((await counts())[0], 0, 'lifting the fingers puts the blades away');
  await page.evaluate(() => window.ask('round', { action: 'end' }));
  await frames(page, 3);
  assert.deepEqual((await counts()).slice(0, 3), [0, 0, 0], 'nothing flies across the result');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => { window.dt = 1 / 60; });
  await frames(page, 25);
  await tap(422, 285); // Play again
  await until(page, 'Playing (Timed');
  assert.match(await said(page), /score 0, cut 0, missed 0/);
  assert.deepEqual(await counts(), [0, 0, 0, 0]);
  assert.deepEqual(errors, []);
});

test('in a headset a swing presses nothing, and both controllers have a blade', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.left', [-0.25, 1.0, -0.2], [-0.4, 0.2, -1.2]);
  await aim(page, 'controllers.right', HAND, PLAY);
  await enter(page, 'vr');
  await shot(page, 'xr-menu');

  // Swinging across the menu with the trigger going up and down.
  await wave(page, 'controllers', 0.1);
  await page.evaluate(() => { for (const s of ['left', 'right']) window.headset.controllers[s].position.set(s === 'left' ? -0.1 : 0.1, 1.5, -0.2); });
  for (let i = 0; i < 24; i++) {
    await page.evaluate((v) => { for (const s of ['left', 'right']) window.headset.controllers[s].updateButtonValue('trigger', v); }, (i + 1) % 2);
    await page.waitForTimeout(70);
  }
  await rest(page);
  assert.match(await said(page), /^Nobody is playing/);
  assert.equal(await page.evaluate((s) => window.count(s), abi.SHADE_STEEL), 0, 'the blades are put away');

  // The main menu is still there: its first button and then the last game start a calm round.
  await aim(page, 'controllers.left', [-0.25, 1.0, -0.2], [-0.4, 0.2, -1.2]);
  await aim(page, 'controllers.right', HAND, PLAY);
  await page.waitForTimeout(500);
  await trigger(page);
  await aim(page, 'controllers.right', HAND, CALM);
  await page.waitForTimeout(300);
  await shot(page, 'xr-modes');
  await trigger(page);
  await until(page, 'Playing (Calm');
  assert.equal(await page.evaluate((s) => window.count(s), abi.SHADE_STEEL), 2);
  await page.evaluate(() => { for (const s of ['left', 'right']) window.headset.controllers[s].position.set(s === 'left' ? -0.22 : 0.22, 1.15, -0.35); });
  await wave(page, 'controllers', 0.15);
  await untilCut(page, 6);
  await shot(page, 'xr');

  // B opens the pause menu.
  await rest(page);
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('b-button', 1));
  await until(page, 'Paused');
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('b-button', 0));
  await page.waitForTimeout(400);
  await shot(page, 'xr-pause');
  assert.deepEqual(errors, []);
});

test('two controllers hack a giant to pieces, which ends the act', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await enter(page, 'vr');
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.ask('throw', { what: 'giant' })), 'Up it comes.');
  await page.evaluate(() => { for (const s of ['left', 'right']) window.headset.controllers[s].position.set(s === 'left' ? -0.18 : 0.18, 1.25, -0.42); });
  await page.waitForTimeout(1900);
  await wave(page, 'controllers', 0.12);
  // Twelve hits and the bonus for all of them.
  await page.waitForFunction(() => Number(window.said().match(/score (\d+)/)?.[1]) >= 260, null, { timeout: 15_000 });
  await shot(page, 'giant');
  await rest(page);
  assert.deepEqual(errors, []);
});

test('a controller returning across a throw has to swing again to cut it', async (t) => {
  const { page, errors } = await visit(t, { headset: true, saves: { blood: '0' } });
  await aim(page, 'controllers.left', [-0.5, 0.9, -0.2], [-1, 0, -1]);
  await aim(page, 'controllers.right', [-0.4, 1.34, -0.45], [-0.4, 1.34, -1.5]);
  await enter(page);
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await until(page, 'Playing (Calm');
  const [inGap, back, swung] = await page.evaluate((abi) => new Promise((resolve) => {
    const { x } = window.app;
    const { frame } = x;
    const tracked = abi.IN_HANDS + abi.HAND_STRIDE + abi.HAND_TRACKED;
    const side = (x) => window.aim('controllers.right', [x, 1.34, -0.45], [x, 1.34, -1.5]);
    let i = 0, blades, returned;
    window.ask('throw', { what: 'brain' });
    x.frame = function () {
      // The source stays listed. WebXR loses both poses for four frames just before the apex.
      this.input[abi.IN_DT] = 1 / 60;
      if (++i >= 38 && i <= 41) this.input[tracked] = 0;
      frame.call(this);
      if (i === 40) { blades = window.count(abi.SHADE_STEEL); side(0.4); }
      if (i === 44) { returned = window.said(); side(-0.4); }
      if (i === 48) {
        x.frame = frame;
        resolve([blades, returned, window.said()]);
      }
    };
  }), { ...abi });
  assert.equal(inGap, 1);
  assert.equal(cuts(back), 0, back);
  assert.ok(cuts(swung) >= 1, swung);
  assert.deepEqual(errors, []);
});

test('bare hands press with a pinch and cut with a blade in each', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const pinch = async () => {
    for (const v of [1, 0]) {
      await page.evaluate((v) => window.headset.hands.right.updatePinchValue(v), v);
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(450);
  };
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await aim(page, 'hands.left', [-0.25, 0.85, -0.1], [-0.3, 0.8, -1.5]);
  await aim(page, 'hands.right', HAND, PLAY);
  await enter(page, 'vr');
  await page.waitForTimeout(500);
  await pinch();
  await aim(page, 'hands.right', HAND, CALM);
  await page.waitForTimeout(400);
  await shot(page, 'hands-modes');
  await pinch();
  await until(page, 'Playing (Calm');
  await page.evaluate(() => {
    const { left, right } = window.headset.hands;
    left.position.set(-0.22, 1.15, -0.35);
    right.position.set(0.22, 1.15, -0.35);
  });
  // An open hand, held like the blade it is.
  await wave(page, 'hands', 0.15, Math.PI / 2);
  await untilCut(page, 4);
  await shot(page, 'hands');
  assert.deepEqual(errors, []);
});

test('in the player’s own room only the well is there', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.left', [-0.22, 1.15, -0.35], [-0.3, 1.3, -1.5]);
  await aim(page, 'controllers.right', [0.22, 1.15, -0.35], [0.3, 1.3, -1.5]);
  await enter(page, 'ar');
  // The pool is tile that is always flooded, and the floor and both walls are gone.
  assert.equal(await page.evaluate((s) => window.count(s), abi.SHADE_TILE), 1);
  await page.evaluate(() => window.ask('round', { action: 'start', mode: 'calm' }));
  await wave(page, 'controllers', 0.15);
  await untilCut(page, 4);
  await shot(page, 'ar');
  assert.deepEqual(errors, []);
});
