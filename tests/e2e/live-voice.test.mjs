// A browser without speech of its own, as in a Quest: the page records, and the computer that serves
// it hears and speaks. Chrome plays a spoken sentence into the page as its microphone.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { Voice } from '../../tools/live/voice.mjs';
import { copyRepo, openBrowser, startAgent } from './live-kit.mjs';

const skip = !new Voice('').available && 'this computer has no recogniser that tools/live/voice.mjs can use';

for (const headset of [false, true]) {
  test(`what is said ${headset ? 'in a headset' : 'on the page'} reaches the agent, and its answer is spoken`, { skip, timeout: 90_000 }, async (t) => {
    const repo = copyRepo();
    t.after(repo.remove);
    const said = join(repo.dir, 'said.wav');
    execFileSync('say', ['-o', said, '--data-format=LEI16@48000', 'Make the red cubes twice as big.']);
    const agent = await startAgent(repo.dir, [], { voice: true });
    t.after(() => agent.stop());
    const { tab, close } = await openBrowser({
      headset, permissions: ['microphone'],
      args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${said}`],
    });
    t.after(close);
    await tab.addInitScript(() => {
      delete window.webkitSpeechRecognition;
      delete window.SpeechRecognition;
      Object.defineProperty(window, 'speechSynthesis', { value: undefined });
    });
    const page = await tab.newPage();
    const { data } = await agent.call('live_status');
    await page.goto(data.to_connect.address);
    await page.waitForFunction(() => window.app?.live?.state.connected, null, { timeout: 30_000 });
    const button = (value) => page.evaluate(([on, inside]) => {
      if (inside) window.headset.controllers.left.updateButtonValue('y-button', on);
      else window.app.live.talk(on === 1);
    }, [value, headset]);
    if (headset) {
      await page.getByRole('button', { name: 'Enter VR' }).click();
      await page.waitForFunction(() => window.app.x.input[3] === 1);
    }
    await page.evaluate(() => window.app.live.addEventListener('note', (e) => { (window.notes ??= []).push(e.detail.text); }));
    const wait = agent.call('wait_for_user', { timeout_seconds: 40 });
    await button(1);
    await page.waitForFunction(() => window.app.live.state.talking);
    // The sentence takes two seconds and then starts again.
    await page.waitForTimeout(4500);
    await button(0);
    const heard = await wait;
    assert.match(heard.data?.text ?? JSON.stringify(await page.evaluate(() => window.notes)), /red cubes twice as big/i);
    assert.equal(heard.data.how, 'spoken');
    assert.equal(await page.evaluate(() => window.app.live.state.talking), false);

    const speaking = page.waitForFunction(() => window.app.live.state.phase === 'answering', null, { timeout: 20_000 });
    const { data: reply } = await agent.call('say', { text: 'Done. They are bigger now.' });
    assert.equal(reply?.spoken ?? true, true);
    await speaking;
    await page.waitForFunction(() => window.app.live.state.phase !== 'answering', null, { timeout: 20_000 });
  });
}
