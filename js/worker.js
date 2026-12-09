// Runs effects off the main thread so the UI stays responsive.
import { getEffect } from './effects/index.js';

self.onmessage = (e) => {
  const { id, effectId, params, image } = e.data;
  try {
    const t0 = performance.now();
    const out = getEffect(effectId).render(image, params);
    self.postMessage({ id, image: out, ms: performance.now() - t0 }, [out.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String((err && err.stack) || err) });
  }
};
