// Speech in and out, with what the browser has. Recognition starts only while the person holds the
// talk button: many browsers send the sound to their maker's servers to turn it into text, so the
// page must never listen on its own and always shows when it does.

export function createVoice(live) {
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const speech = globalThis.speechSynthesis;
  const lang = navigator.language || 'en-US';
  /** True once the browser says it can recognise this language without sending sound away. */
  let local = false;
  Recognition?.available?.({ langs: [lang], processLocally: true }).then((r) => { local = r === 'available'; }, () => {});

  let now = null;
  let beeper = null;
  let saying = null;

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
    supported: !!Recognition,
    canSpeak: !!speech,
    get local() { return local; },

    start() {
      if (now) return;
      // Hearing its own answer would confuse it.
      speech?.cancel();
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
        live.heardSoFar(mine.text, !maybe);
      };
      r.onerror = (e) => { mine.problem = PROBLEMS[e.error] ?? (e.error === 'aborted' ? '' : `Speech recognition failed: ${e.error}.`); };
      r.onend = () => {
        if (now === mine) now = null;
        live.hearing(false);
        beep(660, 440);
        if (mine.text.trim()) live.say(mine.text, 'spoken');
        else if (mine.problem !== '') live.voiceProblem(mine.problem ?? "I didn't hear anything.");
      };
      live.hearing(true);
      beep(440, 660);
      try { r.start(); } catch (e) { now = null; live.hearing(false); live.voiceProblem(`Speech recognition failed: ${e.message}`); }
    },

    /** Ends listening; what was heard is sent once the browser has finished with it. */
    stop() { now?.r.stop(); },

    speak(text) {
      speech.cancel();
      const u = new SpeechSynthesisUtterance(text.slice(0, 1000));
      u.lang = lang;
      u.onstart = () => { if (saying === u) live.speaking(true); };
      u.onend = u.onerror = () => { if (saying === u) { saying = null; live.speaking(false); } };
      // Chrome drops an utterance's events if nothing else holds on to it.
      saying = u;
      speech.speak(u);
    },

    quiet() { speech?.cancel(); },
  };
}

const PROBLEMS = {
  'not-allowed': 'The browser refused the microphone. Allow it for this page in the address bar; in a headset, do that once before entering VR.',
  'service-not-allowed': 'This browser does not allow speech recognition on this page. Type instead.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs the internet in this browser, and it could not be reached.',
  'no-speech': "I didn't hear anything.",
  'language-not-supported': 'This browser cannot recognise your language.',
};
