// Effect registry. To add an effect, create a module in this folder that
// default-exports { id, name, tagline, params, presets, render(imageData, params) }
// and list it here. The UI builds its controls from `params` automatically.
//
// Param types:
//   { key, label, type: 'range', min, max, step, default, hint? }
//   { key, label, type: 'select', options: [[value, label], ...], default }
//   { key, label, type: 'color', default: '#rrggbb' }
//   { key, label, type: 'seed', default }
//   { group: 'Heading', collapsed? }   starts a new control group
//
// render() must be deterministic for a given seed and look the same at any
// resolution (scale pixel distances by image size), because the preview is
// rendered small and the download at full size.

import failedPrint from './failed-print.js';

export const effects = [failedPrint];

export function getEffect(id) {
  return effects.find((e) => e.id === id) || effects[0];
}

export function defaultParams(effect) {
  const out = {};
  for (const p of effect.params) if (p.key) out[p.key] = p.default;
  return out;
}
