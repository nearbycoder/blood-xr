// The menu that is there in every headset session, and the same choices on the page.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { PROFILES } from '../../host/xr/profiles.js';
import { open } from './browser.mjs';
import { experiences } from '../../tools/build.mjs';
import { inside, SPOTS } from './menu-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

async function visit(t, path, options) {
  const it = await inside(path, options);
  t.after(it.close);
  return it;
}

const shot = (page, name) => page.screenshot({ path: `dist/shots/menu-${name}.png` });

for (const hands of [false, true]) {
  const how = hands ? 'hands' : 'controllers';
  test(`opens and closes with ${how}, and the world stands still meanwhile`, async (t) => {
    const { page, errors } = await visit(t, '/demos/hello/', { hands });
    const world = () => page.evaluate(({ T, DT, HANDS, STRIDE }) => {
      const { input } = app.x;
      return { time: input[T], dt: input[DT], hands: [input[HANDS], input[HANDS + STRIDE]], overlay: Boolean(app.renderer.overlay) };
    }, { T: abi.IN_TIME, DT: abi.IN_DT, HANDS: abi.IN_HANDS, STRIDE: abi.HAND_STRIDE });
    assert.equal((await world()).overlay, false, 'nothing is drawn until a wrist is turned');
    await page.evaluate(() => me.look());
    assert.equal((await world()).overlay, true);
    await shot(page, `closed-${how}`);
    // Which hands the world saw is gone from its input afterwards, so watch as it runs.
    await page.evaluate(({ HANDS, STRIDE }) => {
      const { frame } = app.x;
      window.saw = [];
      app.x.frame = function () { saw.push([this.input[HANDS], this.input[HANDS + STRIDE], this.input[1]]); return frame.call(this); };
    }, { HANDS: abi.IN_HANDS, STRIDE: abi.HAND_STRIDE });
    await page.evaluate((hands) => (hands ? me.openByFinger() : me.openByRay()), hands);
    assert.equal(await page.evaluate(() => me.isOpen()), true);
    await shot(page, `open-${how}`);
    const one = await world();
    await page.evaluate(() => me.frames(20));
    const two = await world();
    assert.equal(one.time, two.time);
    assert.equal(two.dt, 0);
    assert.deepEqual(await page.evaluate(() => saw.at(-1).slice(0, 2)), [0, 0], 'both hands are the menu\'s');
    assert.ok(two.hands.every((kind) => kind > 0), 'and only while the world runs');

    await page.evaluate(([at, hands]) => (hands ? me.poke(at) : me.ray(at)), [SPOTS.carryOn, hands]);
    await page.evaluate(() => me.frames(6));
    const after = await world();
    assert.equal(await page.evaluate(() => me.isOpen()), false);
    assert.ok(after.time > two.time && after.time - two.time < 1.5, 'time goes on from where it stopped');
    assert.deepEqual(errors, []);
  });
}

for (const hands of [false, true]) {
  const how = hands ? 'a pinch' : 'a ray';
  test(`carried by its bar with ${how}, it stays there, and opens there again`, async (t) => {
    // The atrium can be walked through.
    const { page, errors } = await visit(t, hands ? '/demos/hello/' : '/demos/atrium/', { hands });
    const pool = () => page.evaluate(() => me.pool());
    const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    await page.evaluate((hands) => (hands ? me.openByFinger() : me.openByRay()), hands);
    const before = await pool();
    await page.evaluate(async ([grip, hands]) => {
      const steps = 16;
      if (hands) {
        await me.pinch('right', me.spot(grip, 0.012));
        const { right } = headset.hands;
        const { x, y } = right.position;
        for (let i = 1; i <= steps; i++) { right.position.x = x + 0.2 * i / steps; right.position.y = y + 0.06 * i / steps; await me.frame(); }
        await me.frames(20);
        right.updatePinchValue(0);
      } else {
        const from = me.spot(grip);
        await me.aim('right', from, [0.25, 1.25, -0.15]);
        headset.controllers.right.updateButtonValue('trigger', 1);
        await me.frames(4);
        for (let i = 1; i <= steps; i++) await me.aim('right', [from[0] + 0.25 * i / steps, from[1] + 0.06 * i / steps, from[2]]);
        await me.frames(20);
        headset.controllers.right.updateButtonValue('trigger', 0);
      }
      await me.frames(10);
    }, [SPOTS.grip, hands]);
    const moved = await pool();
    assert.ok(far(moved.pos, before.pos) > 0.12, `it moved ${far(moved.pos, before.pos)} m`);
    await shot(page, `moved-${hands ? 'hands' : 'controllers'}`);

    // Its buttons went with it.
    const carryOn = () => page.evaluate(([at, hands]) => { me.base = me.pool(); return hands ? me.poke(at) : me.ray(at); }, [SPOTS.carryOn, hands]);
    await carryOn();
    assert.equal(await page.evaluate(() => me.isOpen()), false);
    // A step back, by foot. The world doesn't move, and neither does the menu in it.
    await page.evaluate(async () => { headset.position.z += 0.4; await me.frames(5); });
    if (!hands) await page.evaluate(async () => {
      headset.controllers.left.updateAxes('thumbstick', 0, 1);
      await me.frames(15);
      headset.controllers.left.updateAxes('thumbstick', 0, 0);
      await me.frames(5);
    });
    await page.evaluate(() => { app.menu.show(); return me.frames(40); });
    const again = await pool();
    assert.ok(far(again.world, moved.world) < 0.003, `it is ${far(again.world, moved.world)} m from where it was left`);
    if (!hands) assert.ok(far(again.pos, moved.pos) > 0.05, 'the stick did carry the person');
    await carryOn();
    assert.equal(await page.evaluate(() => me.isOpen()), false);
    assert.deepEqual(errors, []);
  });
}

test('each level of picture takes effect at once and says so to the world', async (t) => {
  const { page, errors, choices } = await visit(t, '/demos/hello/');
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.picture);
  await shot(page, 'quality');
  const session = await page.evaluate(() => { window.before = app.session; return Boolean(before); });
  assert.ok(session);
  const { quest3 } = PROFILES;
  for (const [name, level, wanted] of [
    ['smooth', abi.QUALITY_SMOOTH, quest3.levels.smooth], ['balanced', abi.QUALITY_BALANCED, quest3.levels.balanced],
    ['sharp', abi.QUALITY_SHARP, quest3.levels.sharp], ['auto', abi.QUALITY_AUTO, quest3],
  ]) {
    await page.evaluate((at) => me.ray(at), SPOTS[name]);
    const seen = await page.evaluate(async (Q) => {
      await me.frames(10);
      const { renderer } = app;
      const gl = renderer.gl;
      return {
        level: app.x.input[Q], chosen: app.quality.chosen, scale: renderer.scale, samples: renderer.samples, foveation: renderer.foveation,
        hz: app.session.frameRate, same: app.session === before, open: me.isOpen(), error: gl.getError(), fps: app.quality.fps,
      };
    }, abi.IN_CHOICES + abi.CHOICE_QUALITY);
    assert.deepEqual([seen.level, seen.chosen, seen.scale, seen.samples], [level, level, wanted.scale, wanted.samples], name);
    // With the menu open there are words to read, so the edges are never softer than one step.
    if (level) assert.deepEqual([seen.foveation, seen.hz], [Math.min(wanted.foveation, 1 / 3), wanted.hz], name);
    assert.deepEqual([seen.same, seen.open, seen.error], [true, true, 0], name);
    assert.ok(seen.fps > 5, `${seen.fps} frames a second`);
    assert.equal((await choices()).quality, level);
    if (name === 'sharp') await shot(page, 'quality-sharp');
  }
  assert.deepEqual(errors, []);
});

test('a headset that can\'t carry a level says so and doesn\'t take it', async (t) => {
  const { page, choices } = await visit(t, '/demos/hello/', { device: 'metaQuest2' });
  assert.equal(await page.evaluate(() => app.xr.profile.name), PROFILES.quest2.name);
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.picture);
  await page.evaluate((at) => me.ray(at), SPOTS.sharp);
  assert.equal(await choices(), null);
  await shot(page, 'quality-quest2');
  await page.evaluate((at) => me.ray(at), SPOTS.balanced);
  assert.equal((await choices()).quality, abi.QUALITY_BALANCED);
});

test('goes to all the worlds, back again and out, all with the headset on', async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  const arrive = async (path) => {
    await page.waitForURL(`**${path}`);
    await page.waitForFunction((name) => app.x && !app.menu.open && app.base.endsWith(name), path);
    await page.evaluate(() => me.frames(20));
  };
  await page.evaluate(() => { window.before = app.session; return me.openByRay(); });
  await shot(page, 'root');
  // Nothing to go back to yet, so there is only All worlds.
  await page.evaluate((at) => me.ray(at), SPOTS.home);
  await page.waitForTimeout(700);
  await shot(page, 'all-worlds');
  await page.evaluate((at) => me.ray(at), SPOTS.hall);
  await arrive('/demos/atrium/');
  assert.ok(await page.evaluate(() => app.session === before));
  await page.evaluate(() => me.openByRay());
  await shot(page, 'atrium');
  // Here it is only Back: this is all the worlds.
  await page.evaluate((at) => me.ray(at), SPOTS.back);
  await arrive('/demos/hello/');
  assert.ok(await page.evaluate(() => app.session === before));

  // This is where it began, so there is no Back again.
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.leave);
  await page.waitForFunction(() => !app.session && !app.renderer.overlay);
  assert.equal(await page.evaluate(() => app.x.input[1] > 0 && document.querySelector('blood-xr').state), 'running');
  assert.deepEqual(errors, []);
});

test('from one world straight into another, past the hall', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  const listed = JSON.parse(readFileSync('site/worlds.json', 'utf8')).filter((w) => !w.hidden && w.id !== 'atrium');
  // The tabs, from left to right, and what the menu was told is on each.
  await page.evaluate(() => { window.before = app.session; window.told = []; const { menu } = app, tell = menu.tell.bind(menu); menu.tell = (key, text) => { if (key === '@worlds') told.push(text.split('\n')); return tell(key, text); }; return me.openByRay(); });
  await page.evaluate((at) => me.ray(at), SPOTS.home);
  const drawn = (group) => page.waitForFunction((g) => { const [head, , ...names] = told.at(-1) ?? ['']; const n = head.split(' '); return Number(n[3]) > 0 && n[4] === g && names; }, String(group)).then((it) => it.jsonValue());
  assert.deepEqual(await drawn(0), listed.filter((w) => w.group === 'play').slice(0, 6).map((w) => w.name));
  await shot(page, 'worlds-play');
  await page.evaluate((at) => me.ray(at), SPOTS.group(2));
  const make = listed.filter((w) => w.group === 'make');
  assert.deepEqual(await drawn(2), make.slice(0, 6).map((w) => w.name));
  await page.evaluate(() => me.frames(30));
  await shot(page, 'worlds-make');
  await page.evaluate((at) => me.ray(at), SPOTS.world(1));
  await page.waitForFunction((id) => app.x && !app.menu.open && app.base.endsWith(`/demos/${id}/`), make[1].id, { timeout: 30_000 });
  await page.evaluate(() => me.frames(20));
  assert.ok(await page.evaluate(() => app.session === before));
  // And back to where it began, by the same menu.
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.back);
  await page.waitForFunction(() => app.x && app.base.endsWith('/demos/hello/') && !app.menu.open);
  assert.deepEqual(errors, []);
});

/** What the page can say about being in the person's own room. */
const where = (page) => page.evaluate(() => ({ mode: app.mode, room: app.inRoom, menu: Boolean(app.menu?.open), session: Boolean(app.session) }));

test('the real world is the person\'s own room, with the menu there, and the world waits as it was', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  await page.waitForFunction(() => navigator.userActivation && app.session);
  // The emulator's trigger isn't a press to the browser, and a real one is.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: window.pressed ?? true }) });
    window.left = 0;
    document.querySelector('blood-xr').addEventListener('leave', () => { left++; });
    window.first = app.session;
    window.world = app.x;
  });
  await page.evaluate(() => me.openByRay());
  await shot(page, 'ways-out');
  const time = await page.evaluate((T) => app.x.input[T], abi.IN_TIME);
  await page.evaluate((at) => me.ray(at), SPOTS.room);
  await page.waitForFunction(() => app.inRoom && app.menu.open);
  await page.evaluate(() => { me.watch(); return me.frames(40); });
  assert.deepEqual(await where(page), { mode: 'immersive-ar', room: true, menu: true, session: true });
  const drawn = await page.evaluate((abi) => ({ blend: app.x.input[abi.IN_BLEND], stats: app.renderer.stats.draws, overlay: app.renderer.overlay.drawCount }), { ...abi });
  assert.equal(drawn.blend, abi.BLEND_ALPHA);
  // Once for each eye, unless both are drawn at the same time.
  assert.ok([1, 2].includes(drawn.stats / drawn.overlay), `only the menu is drawn: ${JSON.stringify(drawn)}`);
  await shot(page, 'room');

  // It can be put away to look round, and ☰ or the wrist brings it back.
  await page.evaluate(async (at) => { me.ahead(); await me.ray(at); await me.frames(30); }, SPOTS.room);
  assert.equal((await where(page)).menu, false);
  assert.equal(await page.evaluate(() => app.renderer.overlay?.drawCount ?? 0), 0, 'nothing but the room');
  await page.evaluate(() => me.openByRay());
  await shot(page, 'room-again');
  await page.evaluate((at) => me.ray(at), SPOTS.carryOn);
  await page.waitForFunction(() => app.mode === 'immersive-vr' && !app.inRoom && !app.menu.open);
  const back = await page.evaluate(async (T) => { const now = app.x.input[T]; await me.frames(10); return { now, same: app.x === world, left, another: app.session !== first, moves: app.x.input[T] > now }; }, abi.IN_TIME);
  assert.ok(back.same && back.another && back.moves, JSON.stringify(back));
  assert.equal(back.left, 0, 'to the page the person never left');
  assert.ok(back.now - time < 1.5, `the world's clock stood still, but it moved ${back.now - time} s`);
  await page.evaluate(() => app.leave());
  await page.waitForFunction(() => left === 1);
  assert.deepEqual(errors, []);
});

test('a finger on the button isn\'t a press to the browser, so the menu asks for one', { timeout: 60_000 }, async (t) => {
  const { page } = await visit(t, '/demos/hello/');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: window.pressed ?? false }) });
    window.first = app.session;
  });
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.room);
  await page.evaluate(() => me.frames(20));
  assert.deepEqual(await where(page), { mode: 'immersive-vr', room: false, menu: true, session: true });
  assert.ok(await page.evaluate(() => app.session === first));
  await shot(page, 'once-more');
  await page.evaluate((at) => { window.pressed = true; return me.ray(at); }, SPOTS.room);
  await page.waitForFunction(() => app.inRoom && app.menu.open);
});

test('from the room to all the worlds, and off with the headset there', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  await page.evaluate(() => { Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: true }) }); return me.openByRay(); });
  await page.evaluate(async ([home, hall]) => { await me.ray(home); await me.frames(30); await me.ray(hall); }, [SPOTS.home, SPOTS.hall]);
  await page.waitForFunction(() => app.x && app.base.endsWith('/demos/atrium/') && !app.menu.open);
  // The address has moved on. The session that did that ends here, and the page must not be loaded again for it.
  await page.evaluate(async () => { await me.frames(20); window.kept = true; app.menu.show(); await me.frames(10); await app.see(true); me.watch(); await me.frames(40); });
  assert.deepEqual(await where(page), { mode: 'immersive-ar', room: true, menu: true, session: true });
  await page.evaluate(async (at) => { me.ahead(); await me.ray(at); }, SPOTS.back);
  await page.waitForFunction(() => app.x && app.base.endsWith('/demos/hello/') && app.mode === 'immersive-vr' && !app.inRoom);
  assert.ok(await page.evaluate(() => window.kept && location.pathname.endsWith('/demos/hello/')));
  assert.deepEqual(errors, []);
});

test('a browser that won\'t show the room ends VR, and offers it no more', { timeout: 60_000 }, async (t) => {
  const { page, enter } = await visit(t, '/demos/hello/');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: true }) });
    const { xr } = navigator, ask = xr.requestSession.bind(xr);
    window.asked = [];
    xr.requestSession = (mode, init) => {
      asked.push(mode);
      return mode === 'immersive-ar' ? Promise.reject(new DOMException('No press.', 'SecurityError')) : ask(mode, init);
    };
    window.left = 0;
    document.querySelector('blood-xr').addEventListener('leave', () => { left++; });
    return me.openByRay();
  });
  await page.evaluate((at) => me.ray(at), SPOTS.room);
  await page.waitForFunction(() => left === 1);
  assert.deepEqual(await where(page), { mode: null, room: false, menu: false, session: false });
  assert.deepEqual(await page.evaluate(() => asked), ['immersive-ar']);
  await page.waitForFunction(() => document.querySelector('blood-xr').state === 'running');
  await enter();
  await page.evaluate(() => me.openByRay());
  await shot(page, 'one-way-out');
  // Where the room was is now part of the one way out.
  await page.evaluate((at) => me.ray(at), SPOTS.room);
  await page.waitForFunction(() => left === 2);
  assert.deepEqual(await page.evaluate(() => asked), ['immersive-ar', 'immersive-vr']);
});

test('each session says once by the left hand what ☰ does', { timeout: 60_000 }, async (t) => {
  const { page, enter } = await visit(t, '/demos/hello/');
  const said = () => page.evaluate(async () => {
    headset.controllers.left.position.set(-0.2, 1.4, -0.45);
    let frames = 0;
    for (let i = 0; i < 40; i++) { await me.frame(); if (app.renderer.overlay) frames++; }
    return frames > 20;
  });
  assert.equal(await said(), true);
  await shot(page, 'told');
  // Whoever has opened it knows. Another world in the same session says nothing either.
  await page.evaluate(async () => { await me.press('left', 'menu', 60); await me.frames(10); await me.press('left', 'menu', 60); await me.frames(40); });
  assert.equal(await said(), false);
  await page.evaluate(() => app.goHome());
  await page.waitForFunction(() => app.x && app.base.endsWith('/demos/atrium/'));
  await page.evaluate(() => me.frames(20));
  assert.equal(await said(), false);
  await page.evaluate(() => { document.querySelector('blood-xr').marked = true; app.leave(); });
  await page.waitForFunction(() => !document.querySelector('blood-xr').marked && document.querySelector('blood-xr').app?.frames > 5);
  await enter();
  assert.equal(await said(), true);
});

test('a world opened from another page\'s link knows the way back', async (t) => {
  const it = await open('/demos/atrium/', { headset: true });
  t.after(it.close);
  const { page } = it;
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await page.evaluate(() => { location.href = '../hello/'; });
  await page.waitForURL('**/demos/hello/');
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await page.evaluate(async () => {
    window.app = document.querySelector('blood-xr').app;
    await app.enter('vr').catch(() => {});
  });
  await page.getByRole('button', { name: 'Enter VR' }).click().catch(() => {});
  await page.waitForFunction(() => app.session && app.menu);
  await page.evaluate(() => app.back());
  // The address follows once the world is there to see.
  await page.waitForFunction(() => app.base.endsWith('/demos/atrium/') && location.pathname.endsWith('/demos/atrium/'));
  assert.ok(await page.evaluate(() => Boolean(app.session)));
});

test('the way back survives taking the headset off half way', async (t) => {
  const { page, enter } = await visit(t, '/demos/hello/');
  const arrive = (name) => page.waitForFunction((name) => app.x && app.base.endsWith(`/demos/${name}/`) && !app.menu?.open, name);
  await page.evaluate(() => app.goHome());
  await arrive('atrium');
  // Off comes the headset, and the browser loads the atrium's own page.
  await page.evaluate(() => { document.querySelector('h1, blood-xr').marked = true; app.leave(); });
  await page.waitForFunction(() => !document.querySelector('blood-xr').marked && document.querySelector('blood-xr').app?.frames > 5);
  await enter();
  await page.evaluate(() => { window.before = app.session; app.back(); });
  await arrive('hello');
  await page.evaluate(() => me.frames(10));
  assert.ok(await page.evaluate(() => app.session === before && location.pathname.endsWith('/demos/hello/')));
  assert.equal(await page.evaluate(async () => (await import('/host/navigate.js')).canGoBack()), false, 'and there it ends');
});

test('choices last: after a reload, in another world and on the page', async (t) => {
  const { page, choices, enter } = await visit(t, '/demos/hello/');
  await page.evaluate(() => me.openByRay());
  await page.evaluate((at) => me.ray(at), SPOTS.moving);
  await page.evaluate((at) => me.ray(at), SPOTS.row(0.118, 1));
  await page.evaluate((at) => me.ray(at), SPOTS.row(0.054, 2));
  await shot(page, 'moving');
  await page.evaluate((at) => me.ray(at), SPOTS.row(-0.074, 1));
  const kept = await choices();
  assert.deepEqual([kept.moved, kept.movement, kept.turning, kept.darken, kept.runByHand], [1, 1, 1, 0, 1]);
  await page.goto(page.url().replace('hello', 'atrium'));
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await enter();
  const got = await page.evaluate((at) => Array.from(app.x.input.slice(at, at + 5)), abi.IN_CHOICES);
  assert.deepEqual(got.slice(0, 3), [1, 1, 1]);
  assert.equal(got[4], 0);
  await page.evaluate(() => app.leave());
  await page.waitForFunction(() => !app.session);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog');
  assert.ok(await dialog.getByRole('group', { name: 'Moving' }).getByRole('radio', { name: 'Walk' }).isChecked());
  assert.ok(await dialog.getByRole('group', { name: 'Turning' }).getByRole('radio', { name: '45°' }).isChecked());
  assert.ok(!(await dialog.getByRole('checkbox', { name: 'Darken' }).isChecked()));
});

test('the page has the same choices, and a way back to the site', async (t) => {
  const it = await open('/demos/hello/');
  t.after(it.close);
  const { page, errors } = it;
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  assert.equal(await page.getByRole('link', { name: 'Blood XR' }).evaluate((a) => a.href), new URL('/', page.url()).href);
  // Games keep their pause in the other corner, on a phone too.
  const { width, height } = page.viewportSize();
  for (const wide of [390, width]) {
    await page.setViewportSize({ width: wide, height });
    const { x } = await page.getByRole('link', { name: 'Blood XR' }).boundingBox();
    assert.ok(x > wide * 0.4, `the way back is ${x} px from the left of ${wide}`);
  }
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog');
  await page.waitForTimeout(350);
  await shot(page, 'flat');
  await dialog.getByRole('group', { name: 'Picture' }).getByRole('radio', { name: 'Smooth' }).check();
  await dialog.getByRole('slider', { name: 'Volume' }).fill('0.5');
  const seen = await page.evaluate(() => ({ kept: JSON.parse(localStorage.getItem('bxr.choices')) }));
  assert.equal(seen.kept.quality, abi.QUALITY_SMOOTH);
  assert.equal(seen.kept.volume, 0.5);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  // A page with settings of its own can leave ours out.
  await page.evaluate(() => { document.querySelector('blood-xr').setAttribute('menu', 'off'); });
  assert.equal(await page.getByRole('button', { name: 'Settings' }).count(), 0);
  assert.deepEqual(errors, []);
});

test('a world can do without the menu, or have it on the right', async (t) => {
  const { page } = await visit(t, '/demos/hello/');
  await page.evaluate((none) => { app.x.wants |= none; app.arrived(); }, abi.WANT_NO_MENU);
  await page.evaluate(() => me.look());
  assert.equal(await page.evaluate(() => app.renderer.overlay), null);
  await page.evaluate(([none, right]) => { app.x.wants = (app.x.wants & ~none) | right; app.arrived(); }, [abi.WANT_NO_MENU, abi.WANT_MENU_RIGHT]);
  await page.evaluate(() => me.frames(40));
  assert.equal(await page.evaluate(() => app.renderer.overlay), null, 'the left wrist is the world\'s');
  await page.evaluate(async () => { await me.away('left'); await me.look('right', [0.05, 1.45, -0.34]); });
  assert.notEqual(await page.evaluate(() => app.renderer.overlay), null);
});

test('the first visit shows how to open it, once', async (t) => {
  const { page } = await visit(t, '/demos/hello/', { hint: true });
  await page.waitForFunction(() => app.renderer.overlay, null, { timeout: 10000 });
  await page.waitForTimeout(500);
  await shot(page, 'hint');
  await page.evaluate(async () => { headset.primaryInputMode = 'hand'; await me.frames(20); });
  await shot(page, 'hint-hands');
  await page.evaluate(async () => { headset.primaryInputMode = 'controller'; await me.frames(10); });
  await page.evaluate(() => me.openByRay());
  assert.equal(await page.evaluate(() => localStorage.getItem('bxr.menu')), 'seen');
});

test('music waits with the world, and goes on from the same beat', async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  const beat = () => page.evaluate((i) => app.x.input[i], abi.IN_BEAT);
  // A world that asks for music, without building one.
  await page.evaluate(({ EVENT_MUSIC, EVENT_STRIDE, OUT_EVENTS }) => {
    const { x } = app;
    const { frame } = x;
    x.frame = function () {
      frame.call(this);
      const at = this.out[OUT_EVENTS]++ * EVENT_STRIDE;
      this.events[at] = EVENT_MUSIC;
      this.eventFloats[at + 1] = 120;
      this.events[at + 2] = 7;
      this.eventFloats[at + 3] = 0.5;
      x.frame = frame;
    };
  }, abi);
  await page.waitForFunction((i) => app.x.input[i] > 2, abi.IN_BEAT);
  await page.evaluate(() => me.openByRay());
  const held = await beat();
  await page.waitForTimeout(700);
  assert.equal(await beat(), held);
  await page.evaluate((at) => me.ray(at), SPOTS.carryOn);
  await page.waitForFunction(([i, held]) => app.x.input[i] > held, [abi.IN_BEAT, held]);
  const now = await beat();
  assert.ok(now - held < 3, `${held}, then ${now}`);
  assert.deepEqual(errors, []);
});

/** Points a controller at something a game shows, and pulls the trigger. */
const pull = (page, at) => page.evaluate(async (at) => {
  await me.aim('right', at, [0.22, 1.2, -0.35]);
  await me.frames(30);
  await me.press('right', 'trigger', 200);
  await me.frames(6);
}, at);

test('a song in Kerf waits in its own pause, and slicing never brings the menu out', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/slicer/');
  await page.evaluate(() => { window.screenNow = () => JSON.parse(JSON.parse(app.x.command('{"op":"tool","name":"screen"}')).result); });
  const beat = () => page.evaluate((i) => app.x.input[i], abi.IN_BEAT);
  const arrives = (name) => page.waitForFunction((name) => screenNow().screen === name, name, { timeout: 20_000 });
  const press = async (act) => {
    const it = await page.waitForFunction((act) => { const now = screenNow(); return now.ready && now.items.find((i) => i.act === act); }, act, { timeout: 20_000 });
    await pull(page, (await it.jsonValue()).at);
  };
  await press('songs');
  await arrives('songs');
  await press('play');
  await arrives('playing');
  await page.waitForFunction((i) => app.x.input[i] > -20, abi.IN_BEAT);
  // Both blades, back and forth across the face, wrists turning over.
  const seen = await page.evaluate(async () => {
    const { left, right } = headset.controllers;
    let shown = 0;
    const from = performance.now();
    while (performance.now() - from < 6000) {
      const s = (performance.now() - from) / 1000;
      for (const [d, side] of [[left, -1], [right, 1]]) {
        const swing = Math.sin(s * 9 + side), turn = Math.sin(s * 2.3 + side) * 1.6;
        d.position.set(side * 0.12 + swing * 0.3, 1.35 + 0.15 * Math.sin(s * 5), -0.4);
        d.quaternion.set(0, Math.sin(turn / 2), 0, Math.cos(turn / 2));
      }
      await me.frame();
      if (app.renderer.overlay) shown++;
    }
    return shown;
  });
  // Only the line about ☰, until the hand is under way.
  assert.ok(seen < 30, `${seen} frames`);
  assert.equal(await page.evaluate(() => app.renderer.overlay), null);
  await page.evaluate(async () => { app.menu.show(); await me.frames(30); });
  assert.equal(await page.evaluate(() => screenNow().screen), 'paused');
  const held = await beat();
  await shot(page, 'slicer');
  await page.waitForTimeout(1000);
  assert.equal(await beat(), held);
  await page.evaluate(async () => { app.menu.show(false); await me.away('left'); await me.away('right'); });
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => screenNow().screen), 'paused', 'nobody is thrown back into a song');
  await shot(page, 'slicer-after');
  await press('resume');
  await arrives('playing');
  await page.waitForFunction(([i, held]) => app.x.input[i] > held + 1, [abi.IN_BEAT, held], { timeout: 20_000 });
  assert.deepEqual(errors, []);
});

test('a round of Organ Ninja waits in its own pause', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/viscera/');
  await page.evaluate(() => { window.ask = (args) => JSON.parse(app.x.command(JSON.stringify({ op: 'tool', name: 'round', args }))).result; });
  const said = () => page.evaluate(() => ask({ action: 'score' }));
  await page.evaluate(() => ask({ action: 'start', mode: 'calm' }));
  await page.waitForTimeout(1500);
  assert.doesNotMatch(await said(), /Paused/);
  await page.evaluate(() => me.openByRay());
  assert.match(await said(), /Paused/);
  await page.evaluate((at) => me.ray(at), SPOTS.carryOn);
  assert.equal(await page.evaluate(() => me.isOpen()), false);
  await page.waitForTimeout(1000);
  assert.match(await said(), /Paused/);
  await shot(page, 'viscera-after');
  assert.deepEqual(errors, []);
});

test('how to turn, chosen in the menu, is how the world turns', async (t) => {
  const { page, errors } = await visit(t, '/demos/atrium/');
  /** Holds the right stick over for some frames, and says how far each one turned the world, in degrees. */
  const turn = (frames) => page.evaluate(async ([HEAD, frames]) => {
    const yaw = (b) => 2 * Math.atan2(b[HEAD + 4], b[HEAD + 6]);
    const facing = () => yaw(app.x.input) - yaw(me.raw);
    const { right } = headset.controllers;
    const by = [];
    let was = facing();
    right.updateAxes('thumbstick', 1, 0);
    for (let i = 0; i < frames; i++) {
      await me.frame();
      const now = facing();
      by.push(Math.atan2(Math.sin(now - was), Math.cos(now - was)) * 180 / Math.PI);
      was = now;
    }
    right.updateAxes('thumbstick', 0, 0);
    await me.frames(20);
    return by.map((v) => Math.abs(v)).filter((v) => v > 0.01);
  }, [abi.IN_HEAD, frames]);
  const choose = async (n) => {
    await page.evaluate(() => me.openByRay());
    await page.evaluate((at) => me.ray(at), SPOTS.moving);
    await page.evaluate((at) => me.ray(at), SPOTS.row(0.054, n));
    await page.evaluate(async () => { app.menu.show(false); await me.away('right'); });
  };
  const smooth = await turn(30);
  assert.ok(smooth.length > 10 && Math.max(...smooth) < 15, `smoothly at first: ${smooth}`);
  await choose(1);
  const steps = await turn(30);
  assert.ok(steps.length === 1 && Math.abs(steps[0] - 30) < 0.1, `one step of 30 degrees: ${steps}`);
  await choose(0);
  const again = await turn(30);
  assert.ok(again.length > 10 && Math.max(...again) < 15, `smoothly again: ${again}`);
  assert.deepEqual(errors, []);
});

test('things are changed by hand from the menu, and all put back', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  const things = async () => { await page.evaluate(() => me.openByRay()); await page.evaluate((at) => me.ray(at), SPOTS.things); };
  await things();
  await shot(page, 'things');
  await page.evaluate((at) => me.ray(at), SPOTS.change);
  await page.waitForFunction(() => app.editing && !me.isOpen());
  await page.evaluate(() => { app.x.command(JSON.stringify({ op: 'set', entity: '1:2', color: '#2040ff' })); });
  await page.waitForFunction(() => app.changes === 1);
  await things();
  await shot(page, 'things-changed');
  await page.evaluate((at) => me.ray(at), SPOTS.restore);
  assert.equal(await page.evaluate(() => app.changes), 1, 'it takes a second press');
  await page.evaluate((at) => me.ray(at), SPOTS.restore);
  await page.waitForFunction(() => app.changes === 0);
  await page.evaluate((at) => me.ray(at), SPOTS.change);
  await page.waitForFunction(() => !app.editing);
  assert.equal(await page.evaluate(() => me.isOpen()), true);
  // When the build that can be changed can't be had, the menu stays and says so.
  await page.evaluate(() => { app.edit = async () => { throw new Error('no connection'); }; });
  await page.evaluate((at) => me.ray(at), SPOTS.change);
  await page.evaluate(() => me.frames(10));
  assert.deepEqual(await page.evaluate(() => [app.editing, me.isOpen()]), [false, true]);
  await shot(page, 'things-absent');
  assert.deepEqual(errors, []);
});

test('a world whose things have rules starts again from the menu, and nobody is moved', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, '/demos/hello/');
  const ask = (request) => page.evaluate((r) => JSON.parse(app.x.command(JSON.stringify(r))), request);
  const now = () => page.evaluate(({ HEAD, CHANGES }) => {
    const { counters } = JSON.parse(app.x.command('{"op":"describe"}')), { out } = app.x;
    return { pushed: counters.pushed, lift: JSON.parse(app.x.command('{"op":"outline","entity":"lift"}')).center[1], stand: [...app.x.input.slice(HEAD, HEAD + 7)], kept: app.x.command('{"op":"changes"}'), revision: out[CHANGES], changes: app.changes };
  }, { HEAD: abi.IN_HEAD, CHANGES: abi.OUT_CHANGES });
  // Whoever has stepped aside finds the wrist elsewhere.
  const open = () => page.evaluate(async () => { app.menu.show(); me.ahead(); await me.frames(40); return me.isOpen(); });
  const made = await ask([{ op: 'spawn', shape: 'box', name: 'lift', position: [0, 3, -4], size: 0.3 },
    { op: 'does', entity: 'lift', rules: [{ when: 'start', then: { count: 'pushed' } }, { when: { every: 0.5 }, then: [{ count: 'pushed' }, { go: [0, 1, 0], seconds: 0.2 }] }] }]);
  assert.equal(made.ok, true, JSON.stringify(made));
  await page.evaluate(async () => { headset.position.x += 0.4; await me.frames(5); });
  await page.waitForFunction(() => app.changes > 0 && JSON.parse(app.x.command('{"op":"describe"}')).counters.pushed > 2);
  assert.equal(await open(), true);
  await shot(page, 'start-again');
  const before = await now();
  assert.ok(Math.abs(before.lift - 4) < 0.001);
  await page.evaluate((at) => me.ray(at), SPOTS.again);
  assert.equal(await page.evaluate(() => me.isOpen()), false);
  const after = await now();
  assert.ok(after.pushed < before.pushed, `${after.pushed} after ${before.pushed}`);
  assert.deepEqual([after.kept, after.revision, after.changes], [before.kept, before.revision, before.changes]);
  assert.ok(after.stand.every((v, i) => Math.abs(v - before.stand[i]) < 0.02), 'they stand where they stood');
  // "Carry on" next to it only goes on.
  await page.waitForFunction(() => JSON.parse(app.x.command('{"op":"describe"}')).counters.pushed > 1);
  assert.equal(await open(), true);
  const { pushed } = await now();
  await page.evaluate((at) => me.ray(at), SPOTS.goOn);
  assert.equal(await page.evaluate(() => me.isOpen()), false);
  assert.ok((await now()).pushed >= pushed);
  assert.deepEqual(errors, []);
});

test('the open menu counts as reading, whatever else is being read', async (t) => {
  const { page } = await visit(t, '/demos/hello/');
  const reading = () => page.evaluate(async () => { await me.frames(3); return [app.reading, app.quality.reading]; });
  assert.deepEqual(await reading(), [false, false]);
  await page.evaluate(() => { app.menu.show(); });
  assert.deepEqual(await reading(), [true, true]);
  // The agent's panel says on every frame whether it has words to read. Neither undoes the other.
  await page.evaluate(() => { app.reading = false; });
  assert.deepEqual(await reading(), [true, true]);
  await page.evaluate(() => { app.reading = true; app.menu.show(false); });
  assert.deepEqual(await reading(), [true, true]);
  await page.evaluate(() => { app.reading = false; });
  assert.deepEqual(await reading(), [false, false]);
});

// Standing still means frames in which no time passes, and code that divides by it.
for (const name of experiences().filter((n) => n !== 'bench-world')) {
  test(`every world waits for the menu unharmed: ${name}`, async (t) => {
    const { page, errors } = await visit(t, `/demos/${name}/`);
    const wrong = await page.evaluate(async ({ OUT_DRAWS, OUT_INSTANCES, INSTANCE_STRIDE }) => {
      const broken = () => {
        const { inst, out, input } = app.x;
        for (let i = 0; i < out[OUT_INSTANCES] * INSTANCE_STRIDE; i++) if (i % INSTANCE_STRIDE < 11 && i % INSTANCE_STRIDE !== 3 && !Number.isFinite(inst[i])) return `instance word ${i}`;
        return input.slice(8, 80).every(Number.isFinite) ? '' : 'the head';
      };
      await me.frames(30);
      const before = app.x.out[OUT_DRAWS];
      headset.controllers.left.updateAxes('thumbstick', 0.3, -0.9);
      await me.frames(5);
      app.menu.show();
      await me.frames(60);
      if (!me.isOpen()) return 'it didn\'t open';
      if (broken()) return `while it waited: ${broken()}`;
      app.menu.show(false);
      await me.frames(40);
      return broken() || (before && !app.x.out[OUT_DRAWS] ? 'nothing is drawn' : '');
    }, abi);
    assert.equal(wrong, '');
    assert.deepEqual(errors, []);
  });
}
