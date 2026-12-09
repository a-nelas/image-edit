// Deterministic randomness helpers shared by effects.
// Everything is seeded so a given seed + params always renders the same image,
// at preview size and at export size alike.

/** Sequential PRNG (mulberry32). Returns a function producing floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stateless integer hash of up to 4 ints -> float in [0, 1). */
export function hash4(x, y, z, w) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h ^= Math.imul(z | 0, 2147483647) ^ Math.imul(w | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Smooth 1D value noise in [0, 1). */
export function noise1(x, seed) {
  const xi = Math.floor(x);
  const t = smooth(x - xi);
  const a = hash4(xi, seed, 11, 0);
  const b = hash4(xi + 1, seed, 11, 0);
  return a + (b - a) * t;
}

/** Smooth 2D value noise in [0, 1). */
export function noise2(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = smooth(x - xi);
  const ty = smooth(y - yi);
  const a = hash4(xi, yi, seed, 7);
  const b = hash4(xi + 1, yi, seed, 7);
  const c = hash4(xi, yi + 1, seed, 7);
  const d = hash4(xi + 1, yi + 1, seed, 7);
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * ty;
}

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function smoothstep(e0, e1, x) {
  if (e1 === e0) return x < e0 ? 0 : 1;
  return smooth(clamp01((x - e0) / (e1 - e0)));
}

/** "#rrggbb" -> [r, g, b] in 0..1 */
export function hexToRgb01(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
