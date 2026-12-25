import assert from 'node:assert/strict';
import test from 'node:test';
import { Ear } from '../../host/audio/ear.js';

/** The heard time in each of `frames` frames, 1/60 s apart, of a clock that moves 21 ms at a time. */
function listen(frames, latencyAt, clockAt = (t) => t) {
  const ear = new Ear();
  return Array.from({ length: frames }, (_, i) => {
    const t = 5 + i / 60;
    return ear.heard(Math.floor(clockAt(t) / 0.0213) * 0.0213, latencyAt(i), t);
  });
}
const steps = (heard) => heard.slice(1).map((h, i) => h - heard[i]);

test('a guess at the delay that jumps doesn\'t move the music back, and is believed in the end', () => {
  // As a Mac without a sound card told it: 8 ms, for one frame 16, and later 16 for good.
  const heard = listen(400, (i) => (i === 45 || i > 100 ? 0.016 : 0.008));
  for (const step of steps(heard)) assert.ok(Math.abs(step - 1 / 60) < 0.004, `${step * 1000} ms in one frame`);
  const late = heard.slice(-60).reduce((sum, h, i) => sum + (5 + (340 + i) / 60 - h), 0) / 60;
  assert.ok(Math.abs(late - 0.016 - 0.0213 / 2) < 0.002, `${late * 1000} ms behind`);
});

test('headphones that come on are followed at once', () => {
  const heard = listen(100, (i) => (i < 50 ? 0.01 : 0.2));
  assert.ok(Math.abs(heard[50] - heard[49] - 1 / 60 + 0.19) < 0.005);
});

test('after it stood still, the clock is taken as it is', () => {
  const ear = new Ear();
  ear.heard(1, 0.01, 1);
  ear.forget();
  assert.ok(Math.abs(ear.heard(1.05, 0.01, 9) - 1.04) < 1e-9);
});
