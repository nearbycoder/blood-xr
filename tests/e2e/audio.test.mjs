// The audio graph in a real browser: rendered offline and measured, then run live.
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';

/**
 * Has the browser load its set of ear measurements before anything is rendered. An offline render
 * waits for that set, and in Chrome the wait can last for ever when the set is still loading: on a
 * busy laptop 9 of 80 fresh pages stopped that way, and none of 240 that had loaded it first. A live
 * context never waits, so an experience can't be caught by it. Nothing says when loading is done.
 */
async function warm(page) {
  await page.evaluate(() => {
    const ctx = new OfflineAudioContext(2, 128, 48000);
    window.ears = new PannerNode(ctx, { panningModel: 'HRTF' });
  });
  await page.waitForTimeout(500);
}

async function stage(t, script = '') {
  const s = await open('/assets/icon.svg');
  t.after(s.close);
  const { page } = s;
  const url = new URL('/audio-stage.html', page.url()).href;
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="icon" href="data:,"><button>sound</button><script type="module">${script}</script>`,
  }));
  await page.goto(url);
  // The first page asks for a favicon that isn't there.
  s.problems = () => s.errors.filter((e) => !e.includes('404'));
  // `evaluate` counts as a gesture, so what must happen before one has to finish by itself.
  if (script) await page.waitForTimeout(500);
  await warm(page);
  await page.evaluate(async () => {
    const [{ Mixer, toBuffer }, { synthesize }, abi] = await Promise.all([
      import('/host/audio/mixer.js'), import('/host/audio/sounds.js'), import('/host/abi.js'),
    ]);
    // Chrome loads its head measurements when the first panner asks. An offline render that starts
    // meanwhile stays at 0 for ever, about one time in thirty. A live context isn't affected.
    window.warm = new OfflineAudioContext(2, 128, 48000);
    window.warmPanner = new PannerNode(window.warm, { panningModel: 'HRTF' });
    await new Promise((done) => setTimeout(done, 400));
    // Renders `seconds` of a mixer. `script` is a list of [when, (mixer, ctx) => …].
    const render = async (seconds, script) => {
      const ctx = new OfflineAudioContext(2, seconds * 48000, 48000);
      const mixer = new Mixer(ctx);
      for (const [when, act] of script) {
        if (when) ctx.suspend(when).then(() => { act(mixer, ctx); ctx.resume(); });
        else act(mixer, ctx);
      }
      const out = await Promise.race([ctx.startRendering(), new Promise((_, fail) => {
        setTimeout(() => fail(new Error(`the browser stopped rendering at ${ctx.currentTime} s of ${seconds}`)), 30000);
      })]);
      return [out.getChannelData(0), out.getChannelData(1)];
    };
    const energy = (x, from, to) => {
      let e = 0;
      for (let i = Math.round(from * 48000); i < to * 48000; i++) e += x[i] ** 2;
      return 10 * Math.log10(e + 1e-12);
    };
    const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const head = (yaw = 0, x = 0) => new Float32Array([x, 1.6, 0, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    window.lab = { render, energy, peak, head, toBuffer, synthesize, abi };
  });
  return s;
}

test('audio: a voice switch stops that sound, pause stops the rest and play can resume', async (t) => {
  const { page, problems } = await stage(t);
  const result = await page.evaluate(async () => {
    const { render, energy, toBuffer } = window.lab;
    const tone = toBuffer([Float32Array.from({ length: 96000 }, (_, i) => 0.04 * Math.sin(i * 0.1))]);
    const counts = [];
    const [left] = await render(2, [
      [0, (m) => {
        m.play(600, tone, 1, 1);
        m.play(600, tone, 1, 1);
        m.play(601, tone, 1, 1);
        counts.push(m.active);
      }],
      [0.2, (m) => { m.clear(600); counts.push(m.active); }],
      [0.6, (m) => { m.clear(); counts.push(m.active); }],
      [1.5, (m) => { m.play(600, tone, 1, 1); counts.push(m.active); }],
    ]);
    return { counts, remaining: energy(left, 0.42, 0.57), quiet: energy(left, 1.3, 1.48), back: energy(left, 1.7, 1.9) };
  });
  assert.deepEqual(result.counts, [3, 1, 0, 1]);
  assert.ok(result.quiet < -70 && result.remaining > -15 && result.back > -15, JSON.stringify(result));
  assert.deepEqual(problems(), []);
});

test('audio: a full pool of loud voices stays below full scale', async (t) => {
  const { page } = await stage(t);
  const result = await page.evaluate(async () => {
    const { render, peak, head, toBuffer, synthesize, abi } = window.lab;
    const ids = [abi.SND_BURST, abi.SND_IMPACT, abi.SND_BEAT, abi.SND_SHOOT, abi.SND_FAIL, abi.SND_DROP, abi.SND_SLICE, abi.SND_CHIME, abi.SND_GRAB, abi.SND_WHOOSH];
    const buffers = ids.map((id) => toBuffer([synthesize(id, 0)]));
    let most = 0;
    let started = 0;
    const [left, right] = await render(2, [0, 0.1, 0.2, 0.3].map((when) => [when, (mixer) => {
      mixer.listen(head(), 0);
      for (let i = 0; i < 40; i++) started += mixer.play(ids[i % 10], buffers[i % 10], 2, 1, Math.sin(i), 1.6, Math.cos(i));
      most = Math.max(most, mixer.active);
    }]));
    return { peak: Math.max(peak(left), peak(right)), finite: left.every(Number.isFinite), most, started };
  });
  console.log(`  peak ${(20 * Math.log10(result.peak)).toFixed(2)} dBFS with ${result.most} voices, ${result.started} started`);
  assert.ok(result.finite && result.peak < 0.98 && result.peak > 0.3);
  assert.equal(result.most, 32);
  assert.ok(result.started > 32, 'voices are stolen, not refused');
});

test('audio: quiet sounds pass at their own level, and the room is small', async (t) => {
  const { page } = await stage(t);
  const [gain, room, tail] = await page.evaluate(async () => {
    const { render, energy, toBuffer } = window.lab;
    const tone = toBuffer([Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin(i * 0.13) * Math.min(1, i / 500, (24000 - i) / 500))]);
    const [music] = await render(1, [[0, (mixer, ctx) => {
      const source = new AudioBufferSourceNode(ctx, { buffer: tone });
      source.connect(mixer.music);
      source.start();
    }]]);
    const [voice] = await render(2, [[0, (mixer) => mixer.play(1, tone, 1, 1)]]);
    const dry = energy(tone.getChannelData(0), 0, 0.5);
    return [energy(music, 0, 0.6) - dry, energy(voice, 0.51, 1.5) - energy(voice, 0, 0.5), energy(voice, 1.2, 1.9)];
  });
  assert.ok(Math.abs(gain) < 0.5, `the master chain changes level by ${gain} dB`);
  assert.ok(room < -20 && room > -60, `the room is ${room} dB under the sound`);
  assert.ok(tail < -100, 'and gone within a second');
});

test('audio: a short sound comes from where it is, whatever its voice did before', async (t) => {
  const { page } = await stage(t);
  const sides = await page.evaluate(async () => {
    const { render, energy, head, toBuffer, synthesize, abi } = window.lab;
    const click = toBuffer([synthesize(abi.SND_CLICK, 0)]);
    const places = [[-1, 0], [1, 0], [-1, 0], [1, 0]];
    const script = places.map(([x], i) => [i * 0.8, (mixer) => {
      mixer.listen(head(), 0);
      mixer.play(1, click, 1, 1, x, 1.6, 0);
    }]);
    // The same place again after turning round: it changes ears.
    script.push([3.2, (mixer) => mixer.listen(head(Math.PI), 0)]);
    script.push([3.6, (mixer) => mixer.play(1, click, 1, 1, 1, 1.6, 0)]);
    // Eight metres off.
    script.push([4.4, (mixer) => mixer.play(1, click, 1, 1, 8, 1.6, 0)]);
    const [l, r] = await render(5.2, script);
    return [0, 0.8, 1.6, 2.4, 3.6, 4.4].map((at) => [energy(l, at, at + 0.1), energy(r, at, at + 0.1)]);
  });
  const lean = sides.map(([l, r]) => r - l);
  console.log(`  right minus left: ${lean.map((v) => v.toFixed(1))} dB`);
  assert.ok(lean[0] < -3 && lean[1] > 3 && lean[2] < -3 && lean[3] > 3 && lean[4] < -3);
  assert.ok(sides[5][0] < sides[4][0] - 12, 'distance quietens');
});

test('audio: a sound that carries is heard from afar, and the others as before', async (t) => {
  const { page } = await stage(t);
  const levels = await page.evaluate(async () => {
    const { render, energy, head, toBuffer, synthesize, abi } = window.lab;
    const click = toBuffer([synthesize(abi.SND_CLICK, 0)]);
    // [metres to the right, metres it carries], each in a render of its own: a voice used twice starts from its last place.
    const cases = [[1], [1, 1], [16], [16, 1], [16, 4], [16, 16], [2, 16]];
    const out = [];
    for (const [x, carry] of cases) {
      const [, r] = await render(0.4, [[0, (mixer) => {
        mixer.listen(head(), 0);
        mixer.play(1, click, 1, 1, x, 1.6, 0, carry);
      }]]);
      out.push(energy(r, 0, 0.1));
    }
    return out;
  });
  const [near, nearToo, far, farToo, some, all, inside] = levels;
  console.log(`  ${levels.map((v) => v.toFixed(1))} dB`);
  assert.equal(near, nearToo);
  assert.equal(far, farToo);
  // The room answers a far sound less faintly than the way to the ear alone would have it, or it would be 12 dB.
  assert.ok(some - far > 6 && some - far < 12.5, 'carrying four times as far is much louder');
  assert.ok(Math.abs(all - near) < 1 && Math.abs(inside - near) < 1, 'within the distance it is as loud as beside the ear');
});

test('audio: stealing a voice does not click', async (t) => {
  const { page } = await stage(t);
  const step = await page.evaluate(async () => {
    const { render, toBuffer } = window.lab;
    const low = toBuffer([Float32Array.from({ length: 48000 }, (_, i) => 0.3 * Math.sin(i * 0.01) * Math.min(1, i / 2000, (48000 - i) / 2000))]);
    const silent = toBuffer([new Float32Array(4800)]);
    const [x] = await render(1, [
      [0, (mixer) => { for (let i = 0; i < 32; i++) mixer.play(i, low, i ? 0.001 : 0.0009, 1); mixer.play(99, low, 1, 1); }],
      [0.4, (mixer) => { for (let i = 0; i < 40; i++) mixer.play(200 + i, silent, 4, 1); }],
    ]);
    let most = 0;
    for (let i = 2; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]));
    return most;
  });
  // A hard cut of this 0.3 tone would bend the wave by up to 0.3 in one sample.
  assert.ok(step < 0.004, `bends by ${step}`);
});

test('audio: silent until a gesture, then live', async (t) => {
  const { page, problems } = await stage(t, `
    import { createAudio } from '/host/audio/audio.js';
    const audio = (window.audio = createAudio());
    window.before = { played: audio.play(1, 1, 1, 0, 1, 0), resumed: await audio.resume(), context: audio.context };
  `);
  const before = await page.evaluate(() => window.before);
  assert.deepEqual(before, { played: false, resumed: false, context: null });

  await page.evaluate(() => {
    document.querySelector('button').onclick = () => { window.resumed = window.audio.resume(); };
  });
  await page.click('button');
  const after = await page.evaluate(async () => {
    const { audio, lab } = window;
    const on = await window.resumed;
    const queued = audio.voices;
    const input = new Float32Array(1024);
    input.set(lab.head(), lab.abi.IN_HEAD);
    audio.listen(input);
    const all = [];
    for (let id = 1; id <= 12; id++) all.push(audio.play(id, 1, 1, 0.5, 1.4, -1));
    const bad = [audio.play(1, NaN), audio.play(1, 1, 1, NaN, 0, 0), audio.play(1, 0), audio.play(777), audio.play(64)];
    const voices = audio.voices;
    await audio.ready;

    // A minimal WAV, loaded as a user sound.
    const wav = new DataView(new ArrayBuffer(44 + 9600));
    const text = (at, s) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); wav.setUint32(4, 36 + 9600, true); text(8, 'WAVEfmt '); wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 48000, true);
    wav.setUint32(28, 96000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
    text(36, 'data'); wav.setUint32(40, 9600, true);
    await audio.load(64, URL.createObjectURL(new Blob([wav])));
    const loaded = audio.play(64, 1, 1, 0, 1, -1);
    const missing = await audio.load(65, '/nope.wav').then(() => '', (e) => e.message);

    audio.setVolume(0);
    const muted = [audio.voices, audio.play(64)];
    audio.setVolume(0.5);
    const audible = audio.play(64, 1, 0.1);
    await audio.suspend();
    const stale = audio.voices;
    const suspended = audio.play(1);
    const again = await audio.resume();
    const played = audio.play(1);
    await Promise.all([audio.suspend(), audio.resume()]);
    return { on, queued, all, bad, voices, loaded, missing, muted, audible, stale, suspended, again, played, back: audio.running };
  });
  assert.equal(after.on, true);
  assert.equal(after.queued, 0, 'what was asked for earlier is not played late');
  assert.ok(after.all.every(Boolean));
  assert.deepEqual(after.bad, [false, false, false, false, false]);
  assert.equal(after.voices, 12);
  assert.equal(after.loaded, true);
  assert.match(after.missing, /404/);
  assert.deepEqual(after.muted, [0, false]);
  assert.deepEqual([after.audible, after.stale, after.suspended, after.again, after.played, after.back], [true, 0, false, true, true, true]);
  assert.deepEqual(problems(), []);
});

test('music: stems start on one sample, loop on the beat and can be muted', async (t) => {
  const { page } = await stage(t);
  const result = await page.evaluate(async () => {
    const { Mixer } = await import('/host/audio/mixer.js');
    const { createTrack } = await import('/host/audio/music.js');
    // A stand-in for createAudio() on an offline context.
    const ctx = new OfflineAudioContext(2, 48000 * 13, 48000);
    const mixer = new Mixer(ctx);
    const audio = { context: ctx, running: true, musicInput: mixer.music, now: () => ctx.currentTime, heard: () => ctx.currentTime };
    const track = createTrack({ audio, bpm: 180, seed: 4 });
    const early = track.start(0.25);
    await track.ready;
    for (const stem of ['bass', 'chords', 'lead']) track.mute(stem);
    track.start(0.25);
    const seen = [];
    ctx.suspend(5).then(() => { seen.push(track.position()); track.mute('drums'); ctx.resume(); });
    ctx.suspend(7).then(() => { track.mute('drums', false); ctx.resume(); });
    ctx.suspend(12.5).then(() => { track.stop(); ctx.resume(); });
    const x = (await ctx.startRendering()).getChannelData(0);
    const start = x.findIndex((v) => Math.abs(v) > 0.004);
    // The second time round is the first, one loop of samples later.
    const lap = Math.round((32 * 60 * 48000) / track.bpm);
    let drift = 0;
    for (let i = start; i < start + 48000; i++) drift = Math.max(drift, Math.abs(x[i + lap] - x[i]));
    const { energy } = window.lab;
    return {
      early, seen, bpm: track.bpm,
      start: start / 48000, drift, peak: window.lab.peak(x),
      muted: energy(x, 5.3, 6.9), back: energy(x, 7.2, 8.2), stopped: energy(x, 12.8, 13), playing: track.playing,
    };
  });
  assert.equal(result.early, false);
  assert.ok(Math.abs(result.start - 0.256) < 0.001, `heard at ${result.start}`);
  assert.ok(result.drift < result.peak * 0.02, `the second lap is off by ${result.drift} of ${result.peak}`);
  assert.ok(Math.abs(result.seen[0] - 4.75 * 3) < 0.01, `beat ${result.seen[0]}`);
  assert.ok(result.muted < -70 && result.back > -10 && result.stopped < -70 && !result.playing);
});

test('music: the heard clock is smooth, latency-compensated and in step', async (t) => {
  const { page, problems } = await stage(t);
  await page.evaluate(async () => {
    const { createAudio } = await import('/host/audio/audio.js');
    const { createTrack } = await import('/host/audio/music.js');
    window.audio = createAudio();
    window.track = createTrack({ audio: window.audio, bpm: 120, seed: 1 });
    document.querySelector('button').onclick = () => { window.resumed = window.audio.resume(); };
  });
  await page.click('button');
  const { rows, started } = await page.evaluate(async () => {
    const { audio, track } = window;
    await Promise.all([window.resumed, track.ready]);
    const started = track.start(audio.now() + 0.2);
    const rows = [];
    await new Promise((done) => {
      const tick = () => {
        rows.push([performance.now() / 1000, track.position(), audio.now() - audio.heard(), audio.context.outputLatency || audio.context.baseLatency]);
        if (rows.length < 150) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    track.stop();
    return { rows, started };
  });
  assert.equal(started, true);
  assert.ok(rows[0][1] < 0, 'negative before the first beat');
  let worst = 0;
  for (let i = 1; i < rows.length; i++) {
    const beats = rows[i][1] - rows[i - 1][1];
    assert.ok(beats > 0, `never goes back: ${JSON.stringify(rows.slice(Math.max(0, i - 3), i + 3).map((r) => r.map((n) => +n.toFixed(4))))} at ${i}`);
    worst = Math.max(worst, Math.abs(beats / 2 - (rows[i][0] - rows[i - 1][0])));
  }
  const lag = rows.slice(50).reduce((sum, r) => sum + r[2] - r[3], 0) / (rows.length - 50);
  console.log(`  uneven by ${(worst * 1000).toFixed(2)} ms at most; ${(lag * 1000).toFixed(1)} ms past the output latency`);
  assert.ok(worst < 0.004, `jumps by ${worst * 1000} ms`);
  assert.ok(Math.abs(lag - 0.006) < 0.006, `${lag * 1000} ms`);
  assert.deepEqual(problems(), []);
});

test('song: a file plays from any beat, and the beat follows what is heard', async (t) => {
  const { page, problems } = await stage(t);
  // Clicks on every beat at 150 a minute, the first 0.3 s in, and 4 s long.
  const wav = Buffer.alloc(44 + 48000 * 4 * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  [16, 0, 1 | (1 << 16), 0].forEach((v, i) => i % 2 || wav.writeUInt32LE(v, 16 + i * 2));
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(96000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(48000 * 8, 40);
  for (let at = 0.3; at < 3.9; at += 0.4) {
    for (let i = 0; i < 96; i++) wav.writeInt16LE(i % 2 ? -26000 : 26000, 44 + (Math.round(at * 48000) + i) * 2);
  }
  await page.route('**/clicks.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wav }));
  await page.evaluate(async () => {
    const { createAudio } = await import('/host/audio/audio.js');
    const { createSong } = await import('/host/audio/song.js');
    window.audio = createAudio();
    window.make = (from) => createSong({ audio: window.audio, url: new URL('/clicks.wav', location.href), bpm: 150, offset: 0.3, volume: 0.8, from });
    window.early = window.make(0);
    document.querySelector('button').onclick = () => { window.resumed = window.audio.resume(); };
  });
  const early = await page.evaluate(async () => { await window.early.ready; return window.early.playing; });
  assert.equal(early, false);
  await page.click('button');
  const runs = await page.evaluate(async () => {
    const { audio, make } = window;
    await window.resumed;
    // Records what reaches the speakers' side of the graph, with the time on the audio clock.
    const code = `registerProcessor('tap', class extends AudioWorkletProcessor {
      process([input]) { if (input[0]) this.port.postMessage([currentFrame, input[0].slice()]); return true; }
    })`;
    await audio.context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const tap = new AudioWorkletNode(audio.context, 'tap');
    audio.musicInput.connect(tap).connect(audio.context.destination);
    const runs = [];
    for (const from of [-3, 4]) {
      const song = make(from);
      await song.ready;
      const clicks = [];
      let last = 0;
      tap.port.onmessage = ({ data: [frame, samples] }) => {
        const i = samples.findIndex((v) => Math.abs(v) > 0.2);
        if (i >= 0 && frame + i - last > 4800) clicks.push((last = frame + i) / 48000);
      };
      const started = song.start();
      const first = song.position();
      const at = audio.heard();
      await new Promise((done) => setTimeout(done, from < 0 ? 2400 : 900));
      // The beat of every click, by the song's own reckoning of the clock.
      const zero = at - (first * 60) / 150;
      runs.push({ from, started, first, beats: clicks.map((c) => ((c - zero) * 150) / 60) });
      if (from < 0) song.stop();
      else {
        while (song.playing) await new Promise((done) => setTimeout(done, 50));
        runs.at(-1).ended = song.position();
      }
      await new Promise((done) => setTimeout(done, 300));
    }
    return runs;
  });
  for (const { from, started, first, beats } of runs) {
    assert.equal(started, true);
    assert.ok(first < from && first > from - 1, `starts at beat ${first}`);
    assert.ok(beats.length > 1, `${beats.length} clicks`);
    for (const beat of beats) assert.ok(Math.abs(beat - Math.round(beat)) < 0.01, `a click at beat ${beat}`);
  }
  assert.equal(Math.abs(Math.round(runs[0].beats[0])), 0);
  assert.equal(runs[1].ended, 0);
  assert.deepEqual(problems(), []);
});
