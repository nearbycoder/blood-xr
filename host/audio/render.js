// Synthesis away from the frame loop: in a worker where there is one, else here in small bites.
// The same file is the worker's own script.
import { SOUNDS, VARIATIONS, synthesize } from './sounds.js';

/** Calls `emit(id, variation, samples)` for every built-in sound as each is ready. */
export async function renderSounds(emit) {
  const worker = spawn({ kind: 'sounds' });
  if (worker) {
    try {
      await worker((m) => emit(m.id, m.variation, m.samples));
      return;
    } catch {
      // Blocked by the page's policy, say. The sounds still have to come from somewhere.
    }
  }
  for (const id of SOUNDS) {
    for (let variation = 0; variation < VARIATIONS; variation++) {
      await new Promise((done) => setTimeout(done));
      emit(id, variation, synthesize(id, variation));
    }
  }
}

/** Resolves to `renderTrack(options)` from score.js. */
export async function renderTrackAway(options) {
  const worker = spawn({ kind: 'track', options });
  if (worker) {
    try {
      let track;
      await worker((m) => { track = m.track; });
      return track;
    } catch {}
  }
  const { renderTrack } = await import('./score.js');
  return renderTrack(options);
}

function spawn(job) {
  let worker;
  try {
    worker = new Worker(new URL('./render.js', import.meta.url), { type: 'module', name: 'bxr-audio' });
  } catch {
    return null;
  }
  return (receive) => new Promise((done, fail) => {
    worker.onerror = (e) => { e.preventDefault(); worker.terminate(); fail(new Error(e.message)); };
    worker.onmessage = ({ data }) => {
      if (data.done) {
        worker.terminate();
        done();
      } else receive(data);
    };
    worker.postMessage(job);
  });
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope && self.name === 'bxr-audio') {
  self.onmessage = async ({ data }) => {
    if (data.kind === 'sounds') {
      for (const id of SOUNDS) {
        for (let variation = 0; variation < VARIATIONS; variation++) {
          const samples = synthesize(id, variation);
          self.postMessage({ id, variation, samples }, [samples.buffer]);
        }
      }
    } else {
      const { renderTrack } = await import('./score.js');
      const track = renderTrack(data.options);
      self.postMessage({ track }, Object.values(track.stems).flat().map((c) => c.buffer));
    }
    self.postMessage({ done: true });
  };
}
