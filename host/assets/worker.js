import { decode } from './decode.js';

self.onmessage = async ({ data: { id, kind, url, support } }) => {
  try {
    const { value, transfer } = await decode(kind, url, support);
    self.postMessage({ id, value }, transfer);
  } catch (e) {
    self.postMessage({ id, error: e.message, retry: !!e.retry });
  }
};
self.postMessage({ ready: true });
