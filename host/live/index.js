// Live editing on a page the bridge serves. `host/run.js` loads this only when it finds the
// bridge's mark, so a published page never does.
import { Client } from './client.js';
import { createConsole } from './console.js';
import { createVoice } from './voice.js';

/**
 * Connects a running app. Returns an EventTarget, also at `app.live`, that both the console on the page
 * and the panel in the headset are made from:
 *
 *   say(text, how)      send the agent a message, with where the person looks and points
 *   talk(on)            push-to-talk; true while the button is held
 *   undo(redo)          take back the last edit, or put it back
 *   setAgent({ id, name, working, agents: [{ id, name }] })
 *                       who is on the other end, whether it is busy, and who else could be; any part of it
 *   ask({ id, text, title, seconds } | null)
 *                       ask the person to allow one thing
 *   renew()             an empty conversation with the same agent
 *   setVoice(id)        read answers in one of `state.voices`; sampleVoice(id) reads a line in one, to choose by
 *   setSpeed(n)         0.8, 1, 1.25 or 1.5 times the voice's own pace
 *   muted               true to only show answers
 *   state               everything below, now
 *   log                 the conversation, with what each tool call did; see log.js
 *
 *   'state'    { connected, agentListening, talking, device,
 *                phase: 'idle' | 'listening' | 'waiting' | 'thinking' | 'answering',
 *                agent: { id, name, working }, agents, ask,
 *                stopped, change, canUndo, canRedo,
 *                voices: [{ id, name, about }], voice, speed, muted }    no voices when there is no choice
 *   'heard'    { text, final }      what speech recognition makes of it so far
 *   'said'     { text, how }        a message that was sent
 *   'reply'    { text, spoken }     what the agent answered
 *   'spoken'   { at }               an answer begins to be heard, as performance.now() counts
 *   'note'     { text }             builds, traps and other news
 *   'choose'   { id }               the person picked another agent
 *   'renew'                         the person wants a new conversation
 *   'stop'     { agent }            the person wants the agent to stop working
 *   'decision' { id, allow }        the answer to `ask`; false unless they pressed "Allow once"
 */
export function start(app, canvas, { console: showConsole = true } = {}) {
  // One conversation a page: the first experience on it.
  if (document.documentElement.dataset.bxrLive) return null;
  document.documentElement.dataset.bxrLive = 'on';
  const live = new Client(app, canvas);
  live.voice = createVoice(live);
  app.live = live;
  if (showConsole) createConsole(live);
  // Before the first message can arrive.
  dispatchEvent(new CustomEvent('bxr-live', { detail: live }));
  live.connect();
  return live;
}
