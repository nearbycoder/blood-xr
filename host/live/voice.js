// Speech in and out, with what the browser has. Recognition starts only while the person holds the
// talk button: many browsers send the sound to their maker's servers to turn it into text, so the
// page must never listen on its own and always shows when it does.
//
// The Quest's browser has neither. There the page records while the button is held, and the computer
// that serves it turns that into text and answers into sound: tools/live/voice.mjs. That is used
// wherever it is offered, because nothing leaves the local network and the voices are better.
import { Player } from './player.js';

export function createVoice(live) {
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const speech = globalThis.speechSynthesis;
  const can = (document.querySelector('meta[name="bxr-live"]')?.content ?? '').split(' ');
  const computer = can.includes('hear') && Boolean(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);
  const speaker = can.includes('speak') ? new Player() : null;
  const lang = navigator.language || 'en-US';
  /** True once the browser says it can recognise this language without sending sound away. */
  let local = false;
  Recognition?.available?.({ langs: [lang], processLocally: true }).then((r) => { local = r === 'available'; }, () => {});

  let now = null;
  let beeper = null;
  let saying = null;
  /** The request whose answer is being played, and what to say after it. */
  let playing = null, next = null;

  /** Two notes up when listening starts, down when it ends: in a headset there is no page to look at. */
  function beep(from, to) {
    try {
      beeper ??= new AudioContext();
      const t = beeper.currentTime, o = beeper.createOscillator(), g = beeper.createGain();
      o.frequency.setValueAtTime(from, t);
      o.frequency.setValueAtTime(to, t + 0.07);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(g).connect(beeper.destination);
      o.start(t);
      o.stop(t + 0.17);
    } catch { /* silence is fine */ }
  }

  return {
    supported: computer || !!Recognition,
    canSpeak: !!speaker || !!speech,
    /** Times that speech broke off because the network was late. */
    get gaps() { return speaker?.gaps ?? 0; },
    /** Where the sound goes, as a sentence. */
    get where() {
      return computer ? 'Your voice goes to your own computer, not the internet.'
        : local ? 'On this device.' : "Your browser may send the sound to its maker's servers to turn it into text.";
    },
    /**
     * 'granted', 'prompt' or 'denied'. A headset may be unable to show the browser's question over a
     * world, so it has to be asked on the page.
     */
    async microphone() {
      if (!computer) return 'granted';
      return (await navigator.permissions?.query({ name: 'microphone' }).catch(() => null))?.state ?? 'granted';
    },
    /** Asks for the microphone and lets go of it. Resolves to whether it may be used. */
    async allow() {
      try {
        for (const track of (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks()) track.stop();
        return true;
      } catch { return false; }
    },

    /**
     * Listens until `stop`. `to` is who hears it: whoever talks with the agent, or something of its own with
     * `hearing(on)`, `heardSoFar(text)`, `say(text)` and `voiceProblem(text)`. With `soon` it is given the words
     * while they are still being said, also where that means asking the computer again and again.
     */
    start(to = live) {
      if (now) return;
      // Hearing its own answer would confuse it.
      this.quiet();
      // This press is what lets a page make a sound later.
      speaker?.wake();
      if (computer) return record(to);
      const r = new Recognition();
      now = { r, text: '' };
      const mine = now;
      r.lang = lang;
      r.continuous = true;
      r.interimResults = true;
      if (local && 'processLocally' in r) r.processLocally = true;
      r.onresult = (e) => {
        let done = '', maybe = '';
        for (let i = 0; i < e.results.length; i++) {
          if (e.results[i].isFinal) done += e.results[i][0].transcript; else maybe += e.results[i][0].transcript;
        }
        mine.text = done + maybe;
        to.heardSoFar(mine.text, !maybe);
      };
      r.onerror = (e) => { mine.problem = PROBLEMS[e.error] ?? (e.error === 'aborted' ? '' : `Speech recognition failed: ${e.error}.`); };
      r.onend = () => {
        if (now === mine) now = null;
        to.hearing(false);
        beep(660, 440);
        if (mine.text.trim()) to.say(mine.text, 'spoken');
        else if (mine.problem !== '') to.voiceProblem(mine.problem ?? "I didn't hear anything.");
      };
      to.hearing(true);
      beep(440, 660);
      try { r.start(); } catch (e) { now = null; to.hearing(false); to.voiceProblem(`Speech recognition failed: ${e.message}`); }
    },

    /** Ends listening; what was heard is sent once the browser has finished with it. */
    stop() { if (now?.r) now.r.stop(); else now?.done(); },

    /** Reads something aloud. What is being said is finished first. */
    speak(text) {
      if (!speaker) return browser(text);
      if (playing) next = text; else play(text);
    },

    /** Reads the line that shows what a voice is like, at once. */
    sample(id) {
      this.quiet();
      if (speaker) play('', id);
    },

    quiet() {
      next = null;
      if (saying) { saying = null; live.speaking(false); }
      speech?.cancel();
      if (!playing) return;
      playing.abort();
      playing = null;
      speaker.stop();
      live.speaking(false);
    },
  };

  /** Uses the browser's own voice. */
  function browser(text) {
    if (!speech) return;
    speech.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.onstart = () => { if (saying === u) live.speaking(true); };
    u.onend = u.onerror = () => { if (saying === u) { saying = null; live.speaking(false); } };
    // Chrome drops an utterance's events if nothing else holds on to it.
    saying = u;
    speech.speak(u);
  }

  /** Records until `now.done()`, and says what the computer makes of it. */
  async function record(to) {
    let finish;
    const over = new Promise((done) => { finish = done; });
    const mine = now = { done: finish };
    let problem = '', text = '', stream = null, early = 0;
    to.hearing(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((error) => { throw new Error(MICROPHONE[error.name] ?? `The microphone could not be opened: ${error.message}`); });
      const recorder = new MediaRecorder(stream);
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      const stopped = new Promise((done) => { recorder.onstop = done; });
      recorder.start(to.soon ? SLICE : undefined);
      if (to.soon) early = setInterval(async () => {
        // One at a time, or the last would have to wait behind all of them.
        if (mine.asking || !parts.length) return;
        mine.asking = true;
        const so = await words(parts, recorder.mimeType).catch(() => '');
        mine.asking = false;
        if (so && early) to.heardSoFar(so, false);
      }, SOON);
      // Heard only now: what is said before this would be lost.
      beep(440, 660);
      const longest = setTimeout(finish, LONGEST);
      await over;
      clearTimeout(longest);
      clearInterval(early);
      early = 0;
      recorder.stop();
      await stopped;
      beep(660, 440);
      if (!to.soon) to.heardSoFar('…', false);
      text = await words(parts, recorder.mimeType);
      if (!text) problem = "I didn't hear anything.";
    } catch (error) {
      problem = error.message;
    }
    clearInterval(early);
    for (const track of stream?.getTracks() ?? []) track.stop();
    if (now === mine) now = null;
    to.hearing(false);
    if (text) to.say(text, 'spoken');
    else to.voiceProblem(problem);
  }

  /** What the computer hears in a recording, or in as much of it as there is. */
  async function words(parts, type) {
    const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob(parts, { type }).arrayBuffer());
    const reply = await fetch(`/live/hear?language=${encodeURIComponent(lang)}`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav(sound.getChannelData(0)) });
    const answer = await reply.json().catch(() => ({}));
    if (!reply.ok) throw new Error(answer.error ?? 'Your computer could not be reached.');
    return answer.text.trim();
  }

  /** Has the computer say it, and plays that as it comes. */
  async function play(text, sample = '') {
    const mine = playing = new AbortController();
    let heard = false;
    try {
      const reply = await fetch(`/live/speak?${new URLSearchParams({ language: lang, sample })}`, {
        method: 'POST', headers: { 'content-type': 'text/plain' }, body: text, signal: mine.signal,
      });
      if (reply.ok && playing === mine) {
        heard = true;
        await speaker.play(reply.body, (at) => live.speaking(true, at));
      } else if (sample && playing === mine) live.voiceProblem((await reply.json()).error);
    } catch { /* silenced, or the connection went; the answer is on the panel too */ }
    if (playing !== mine) return;
    playing = null;
    live.speaking(false);
    if (next !== null) { const after = next; next = null; play(after); } else if (!heard && !sample) browser(text);
  }
}

const PROBLEMS = {
  'not-allowed': 'The browser refused the microphone. Allow it for this page in the address bar; in a headset, do that once before entering VR.',
  'service-not-allowed': 'This browser does not allow speech recognition on this page. Type instead.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs the internet in this browser, and it could not be reached.',
  'no-speech': "I didn't hear anything.",
  'language-not-supported': 'This browser cannot recognise your language.',
};

const MICROPHONE = {
  NotAllowedError: 'The microphone is not allowed yet. Take off VR, press "Allow microphone" on the page once, and come back.',
  NotFoundError: 'No microphone was found.',
};
/** What the recogniser works at, in samples a second, and the longest recording in milliseconds. */
const RATE = 16_000, LONGEST = 55_000;
/** Milliseconds of sound in a piece of a recording that is heard as it grows, and between two times of asking what is in it. */
const SLICE = 200, SOON = 400;

/** Samples from -1 to 1 as a WAV file with one channel of 16 bits. */
export function wav(samples, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at, text) => { for (let i = 0; i < 4; i++) view.setUint8(at + i, text.charCodeAt(i)); };
  word(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  word(8, 'WAVE');
  word(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return view.buffer;
}
