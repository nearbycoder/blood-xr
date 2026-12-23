// Live editing on a page the bridge serves. `host/run.js` loads this only when it finds the
// bridge's mark, so a published page never does.
import { Client } from './client.js';
import { createConsole } from './console.js';
import { createVoice } from './voice.js';

/**
 * Connects a running app. Returns an EventTarget:
 *
 *   say(text, how)      send the agent a message, with where the person looks and points
 *   talk(on)            push-to-talk; true while the button is held
 *   'state'  { connected, agentListening, talking, device }
 *   'heard'  { text, final }      what speech recognition makes of it so far
 *   'said'   { text, how }        a message that was sent
 *   'reply'  { text, spoken }     what the agent answered
 *   'note'   { text }             builds, traps and other news
 *
 * An in-headset panel needs nothing else.
 */
export function start(app, canvas, { console: showConsole = true } = {}) {
  // One conversation a page: the first experience on it.
  if (document.documentElement.dataset.bxrLive) return null;
  document.documentElement.dataset.bxrLive = 'on';
  const live = new Client(app, canvas);
  live.voice = createVoice(live);
  app.live = live;
  if (showConsole) createConsole(live);
  live.connect();
  return live;
}
