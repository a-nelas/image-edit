// Misprint
// ------------------------------------------------------------
// Simulates an inkjet print gone wrong: the image is split into print-head
// passes (bands) separated by bare paper, each pass smeared and dragged along
// the print direction, inks running dry or sputtering back to life, clogged
// and over-firing nozzles drawing thin streaks, channels out of register,
// stochastic ink grain and overspray fuzz, all laid onto textured paper.
//
// Internally the image is processed in a "print frame": rows are stacked
// across the print direction and each row runs along it. Every random
// decision is either drawn from a seeded PRNG in a fixed order or hashed from
// resolution-independent coordinates, so a preview and a full-size export
// with the same seed look the same.

import { mulberry32, hash4, noise1, noise2, clamp01, smoothstep, hexToRgb01 } from '../lib/random.js';

const NOZZLES = 56; // nozzle rows per pass; resolution independent

/** Edge-clamped sliding box blur of radius r over n samples. */
function boxBlur(src, dst, n, r) {
  if (r < 1) {
    dst.set(src.subarray(0, n));
    return;
  }
  const last = n - 1;
  const w = 2 * r + 1;
  let acc = 0;
  for (let k = -r; k <= r; k++) acc += src[k < 0 ? 0 : k > last ? last : k];
  for (let i = 0; i < n; i++) {
    dst[i] = acc / w;
    const add = i + r + 1;
    const sub = i - r;
    acc += src[add > last ? last : add] - src[sub < 0 ? 0 : sub];
  }
}

/** Gain of one nozzle row of one ink channel within a pass. */
function nozzleGain(bandSeed, n, ch, streaks, clogs) {
  if (hash4(bandSeed, n, ch, 101) < clogs * 0.35) return 0.1 * hash4(bandSeed, n, ch, 102); // clogged
  const r = hash4(bandSeed, n, ch, 202);
  if (r < streaks * 0.12) return 1.45 + r * 3; // over-firing nozzle
  return 1 + (hash4(bandSeed, n, ch, 303) - 0.5) * streaks * 0.4;
}

/** Nozzle rows where the head scrapes the paper and leaves a dark line in every ink. */
function isDragLine(bandSeed, n, streaks) {
  return hash4(bandSeed, n, 99, 404) < streaks * 0.07;
}

export default {
  id: 'misprint',
  version: 7, // bump when defaults change so saved settings from older versions are dropped
  name: 'Misprint',
  tagline: 'Clogged nozzles, dry cartridges, smeared passes and paper the printer gave up on.',

  params: [
    { key: 'seed', label: 'Seed', type: 'seed', default: 1337 },
    {
      key: 'direction', label: 'Print direction', type: 'select', default: 'vertical',
      options: [['vertical', 'Vertical passes'], ['horizontal', 'Horizontal passes']],
    },
    {
      key: 'layout', label: 'Pass content', type: 'select', default: 'slices',
      options: [['slices', 'Own slice'], ['squeeze', 'Squeezed copy']],
      hint: 'A stride error makes every pass print the whole picture squashed into its width.',
    },

    { group: 'Ink' },
    { key: 'cyan', label: 'Cyan level', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { key: 'magenta', label: 'Magenta level', type: 'range', min: 0, max: 1, step: 0.01, default: 1 },
    { key: 'yellow', label: 'Yellow level', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35 },
    { key: 'black', label: 'Black level', type: 'range', min: 0, max: 1, step: 0.01, default: 0.3 },
    { key: 'autoLevels', label: 'Auto levels', type: 'range', min: 0, max: 1, step: 0.01, default: 0.85, hint: "Stretch the picture's tones first so dull or grey photos still read through the failing inks." },
    { key: 'drift', label: 'Ink drift', type: 'range', min: 0, max: 1, step: 0.01, default: 0.7, hint: "Cyan is strong where the print starts and runs dry across it, so the print turns from blue to pink." },
    { key: 'detail', label: 'Image detail', type: 'range', min: 0, max: 1, step: 0.01, default: 0.85, hint: "How much of the picture's light and shade the strongest ink carries, so it reads even when other inks are dry." },
    { key: 'density', label: 'Ink density', type: 'range', min: 0.2, max: 2, step: 0.01, default: 0.9 },
    { key: 'contrast', label: 'Contrast', type: 'range', min: 0.5, max: 3, step: 0.05, default: 1, hint: 'Tone curve on the ink: higher keeps highlights clean and separates mid-tones from shadows.' },
    { key: 'floor', label: 'Ink floor', type: 'range', min: 0, max: 0.6, step: 0.01, default: 0.2, hint: 'A pink wash every pass lays down, even on the white parts of the picture.' },
    { key: 'blackGen', label: 'Black generation', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35, hint: 'How much of the darkness is printed with black ink instead of CMY.' },
    { key: 'flicker', label: 'Ink flicker', type: 'range', min: 0, max: 1, step: 0.01, default: 0.25, hint: 'Ink level varies from pass to pass.' },
    { key: 'sputter', label: 'Sputter', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35, hint: 'Chance a pass has a slanted stretch where a dry ink bursts back.' },

    { group: 'Passes' },
    { key: 'passes', label: 'Pass count', type: 'range', min: 2, max: 60, step: 1, default: 5 },
    { key: 'gap', label: 'Gap between passes', type: 'range', min: 0, max: 0.85, step: 0.01, default: 0.28 },
    { key: 'passJitter', label: 'Pass size jitter', type: 'range', min: 0, max: 1, step: 0.01, default: 0.25 },
    { key: 'shift', label: 'Pass offset', type: 'range', min: 0, max: 0.3, step: 0.005, default: 0.01, hint: 'Each pass slides along the print direction.' },
    { key: 'ragged', label: 'Ragged ends', type: 'range', min: 0, max: 1, step: 0.01, default: 0.18, hint: 'Passes start late or stop early.' },
    { key: 'edgeSoft', label: 'Pass edge softness', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0.1 },
    { key: 'edgeLines', label: 'Edge lines', type: 'range', min: 0, max: 1, step: 0.01, default: 0.4, hint: 'Thin line printed by the outermost nozzles, just outside each pass.' },

    { group: 'Smear' },
    { key: 'smear', label: 'Smear', type: 'range', min: 0, max: 0.6, step: 0.005, default: 0.006 },
    { key: 'drag', label: 'Ink drag', type: 'range', min: 0, max: 1, step: 0.01, default: 0.08, hint: 'Wet ink trails behind the moving head.' },
    { key: 'misregister', label: 'Misregistration', type: 'range', min: 0, max: 1, step: 0.01, default: 0.25 },

    { group: 'Nozzles & grain' },
    { key: 'streaks', label: 'Nozzle streaks', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { key: 'clogs', label: 'Clogged nozzles', type: 'range', min: 0, max: 1, step: 0.01, default: 0.1 },
    { key: 'grain', label: 'Ink grain', type: 'range', min: 0, max: 1, step: 0.01, default: 0.22 },
    { key: 'grainSize', label: 'Grain size', type: 'range', min: 0.5, max: 6, step: 0.1, default: 1.4 },
    { key: 'overspray', label: 'Overspray', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5, hint: 'Faint mist of ink bleeding into the gaps.' },

    { group: 'Paper' },
    { key: 'paperColor', label: 'Paper', type: 'color', default: '#efece3' },
    { key: 'paperTexture', label: 'Paper texture', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { key: 'softness', label: 'Camera softness', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35, hint: 'Slight blur of a phone snapshot of the print.' },
    { key: 'vignette', label: 'Photographed light', type: 'range', min: 0, max: 1, step: 0.01, default: 0.3, hint: 'Uneven light, as if you snapped the print with a phone.' },

    { group: 'Ink colours', collapsed: true },
    { key: 'inkC', label: 'Cyan ink', type: 'color', default: '#00a0e3' },
    { key: 'inkM', label: 'Magenta ink', type: 'color', default: '#e3227c' },
    { key: 'inkY', label: 'Yellow ink', type: 'color', default: '#ffe600' },
    { key: 'inkK', label: 'Black ink', type: 'color', default: '#262230' },
  ],

  presets: [
    { name: 'Dying printer', values: {} },
    {
      name: 'Tired office printer',
      values: {
        cyan: 0.85, magenta: 1, yellow: 0.8, black: 0.9, density: 1, flicker: 0.15, sputter: 0.15,
        passes: 34, gap: 0.06, passJitter: 0.2, shift: 0.004, ragged: 0.08, edgeSoft: 0.2,
        smear: 0.01, drag: 0.05, misregister: 0.25, streaks: 0.55, clogs: 0.45, grain: 0.35,
        overspray: 0.2, vignette: 0.1, floor: 0.03, detail: 0.3, edgeLines: 0.3,
      },
    },
    {
      name: 'Out of cyan',
      values: {
        cyan: 0, magenta: 1, yellow: 0.9, black: 0.8, flicker: 0.1, sputter: 0.25,
        passes: 22, gap: 0.04, shift: 0.005, ragged: 0.15, smear: 0.02, drag: 0.1,
        streaks: 0.45, clogs: 0.2, grain: 0.4, overspray: 0.15, floor: 0.05, detail: 0.5,
      },
    },
    {
      name: 'Magenta only',
      values: {
        cyan: 0, magenta: 1, yellow: 0, black: 0, blackGen: 0, flicker: 0.2, sputter: 0,
        passes: 12, gap: 0.2, smear: 0.04, drag: 0.2, grain: 0.6,
      },
    },
    {
      name: 'Stride error',
      values: { layout: 'squeeze', passes: 4, gap: 0.3, sputter: 0.6 },
    },
    {
      name: 'Total failure',
      values: {
        cyan: 0.25, yellow: 0.08, black: 0.35, detail: 0.3, autoLevels: 0, density: 1.15, contrast: 1, blackGen: 0.6, flicker: 0.35,
        sputter: 0.4, passes: 8, gap: 0.32, passJitter: 0.4, shift: 0.03, ragged: 0.5, edgeSoft: 0.12,
        smear: 0.16, drag: 0.35, misregister: 0.3, clogs: 0.3, grain: 0.55, floor: 0.05, streaks: 0.6, overspray: 0.35,
      },
    },
    {
      name: 'Head crash',
      values: {
        passes: 5, gap: 0.45, passJitter: 0.7, shift: 0.18, ragged: 0.8, smear: 0.45, drag: 0.85,
        misregister: 0.7, sputter: 0.7, flicker: 0.6, streaks: 0.85, overspray: 0.55,
      },
    },
    {
      name: 'Ghost pass',
      values: {
        cyan: 0.5, magenta: 0.7, yellow: 0.4, black: 0.3, density: 0.55, passes: 16, gap: 0.55,
        smear: 0.06, drag: 0.5, overspray: 0.9, grain: 0.75, grainSize: 2.2, streaks: 0.3,
      },
    },
  ],

  /** Keeps "Surprise me" results from coming out as a blank sheet. */
  tidyRandom(p) {
    const inks = ['cyan', 'magenta', 'yellow', 'black'];
    if (Math.max(...inks.map((k) => p[k])) < 0.5) p[inks[Math.floor(Math.random() * 4)]] = 1;
    p.gap = Math.min(p.gap, 0.65);
    p.density = Math.max(p.density, 0.7);
    return p;
  },

  render(src, p) {
    const w0 = src.width;
    const h0 = src.height;
    const data = src.data;
    const vertical = p.direction !== 'horizontal';
    const W = vertical ? h0 : w0; // samples along the print direction
    const H = vertical ? w0 : h0; // rows stacked across it
    const N = W * H;
    const S = Math.max(W, H);
    const unit = S / 1000;
    const seed = p.seed | 0;
    const rng = mulberry32(Math.imul(seed, 2654435761) ^ 0x5bd1e995);
    const levels = [p.cyan, p.magenta, p.yellow, p.black];
    const squeeze = p.layout === 'squeeze';
    // Ink drift across the print (u = 0 where the passes start, 1 where they end):
    // cyan starts strong and runs dry, yellow and black thin out, magenta takes over.
    const dr = p.drift;
    const ends = [
      [Math.min(1, p.cyan + dr * 0.55), p.cyan * (1 - dr * 0.9)],
      [p.magenta * (1 - dr * 0.4), p.magenta],
      [p.yellow, p.yellow * (1 - dr * 0.85)],
      [Math.min(1, p.black * (1 + dr * 0.5)), p.black * (1 - dr * 0.5)],
    ];
    const levelAt = (ch, u) => {
      const e = ends[ch];
      return e[0] + (e[1] - e[0]) * smoothstep(0, 1, u);
    };
    // Only the strongest colour ink(s) carry the picture's light and shade ("Image detail");
    // the weaker inks keep their true separations so the original colours still show through.
    const strongest = Math.max(p.cyan, p.magenta, p.yellow);
    const carry = [p.cyan, p.magenta, p.yellow].map((l) => (strongest > 0 && l >= strongest - 0.05 ? 1 : 0));

    // 1. Separate into CMYK, in the print frame, through the contrast curve.
    const tone = new Uint8Array(256);
    for (let n = 0; n < 256; n++) tone[n] = Math.pow(n / 255, p.contrast) * 255 + 0.5;
    // Auto levels: find the 1st and 99th percentile of brightness and stretch to fill 0..1.
    let lo = 0;
    let hi = 1;
    if (p.autoLevels > 0) {
      const hist = new Uint32Array(256);
      const stride = Math.max(1, Math.floor(Math.sqrt(N / 250000))) * 4;
      let count = 0;
      for (let o = 0; o < data.length; o += stride) {
        hist[(data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29) >> 8]++;
        count++;
      }
      let acc = 0;
      let a = -1;
      let b = 255;
      for (let n = 0; n < 256; n++) {
        acc += hist[n];
        if (a < 0 && acc >= count * 0.01) a = n;
        if (acc >= count * 0.99) { b = n; break; }
      }
      if (b - a > 8) {
        lo = (a / 255) * p.autoLevels;
        hi = 1 - (1 - b / 255) * p.autoLevels;
      }
    }
    const span01 = Math.max(1e-3, hi - lo);
    const lv = (x) => { const y = (x - lo) / span01; return y < 0 ? 0 : y > 1 ? 1 : y; };

    const cmyk = new Uint8Array(N * 4);
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const o = (vertical ? i * w0 + j : j * w0 + i) * 4;
        const a = data[o + 3] / 255;
        const r = lv(1 - a + (a * data[o]) / 255);
        const g = lv(1 - a + (a * data[o + 1]) / 255);
        const b = lv(1 - a + (a * data[o + 2]) / 255);
        const k = (1 - Math.max(r, g, b)) * p.blackGen;
        const d = 1 - k;
        const q = (j * W + i) * 4;
        // "Image detail": every colour ink also carries the picture's darkness, so the
        // image still reads when only one or two inks are left working.
        const dark = 1 - (0.299 * r + 0.587 * g + 0.114 * b);
        const sep = d > 1e-4 ? [(1 - r - k) / d, (1 - g - k) / d, (1 - b - k) / d] : [1, 1, 1];
        for (let c = 0; c < 3; c++) {
          const v = carry[c] ? sep[c] + (dark - sep[c]) * p.detail : sep[c];
          cmyk[q + c] = (v < 0 ? 0 : v > 1 ? 1 : v) * 255 + 0.5;
        }
        cmyk[q + 3] = k * 255 + 0.5;
      }
    }

    // 2. Plan the print: misregistration per channel, then the passes.
    //    Fixed number of rng() calls per item so one slider doesn't reshuffle the rest.
    const misAcross = [];
    const misAlong = [];
    for (let c = 0; c < 4; c++) {
      misAcross.push((rng() * 2 - 1) * p.misregister * 0.01);
      misAlong.push((rng() * 2 - 1) * p.misregister * 0.018);
    }

    const bands = [];
    const passH = 1 / Math.max(1, p.passes);
    let v = -rng() * passH * 0.5;
    while (v < 1) {
      const h = passH * (1 + (rng() * 2 - 1) * p.passJitter * 0.7);
      const gapFrac = Math.min(0.92, p.gap * (0.4 + rng() * 1.2));
      const inkH = h * (1 - gapFrac);
      const start = v + (h - inkH) * rng();
      const band = {
        start,
        end: start + inkH,
        seed: (rng() * 2147483647) | 0,
        shift: (rng() * 2 - 1) * p.shift,
        smear: p.smear * (0.35 + rng() * 1.3),
        drag: p.drag * (0.5 + rng()),
        health: [],
        cutA: 0,
        cutB: 0,
        sputter: null,
      };
      for (let c = 0; c < 4; c++) {
        const wobble = clamp01(0.5 + (rng() - 0.5) * p.flicker) * 2; // 0..2, 1 = steady
        const dropout = rng() < p.flicker * 0.2 ? 0.15 : 1;
        band.health.push(wobble * dropout); // flicker multiplier; ink level comes from levelAt()
      }
      const r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng();
      if (r1 < p.ragged * 0.8) band.cutA = r2 * p.ragged * 0.45;
      if (r3 < p.ragged * 0.8) band.cutB = r4 * p.ragged * 0.45;
      const s0 = rng(), sc = Math.floor(rng() * 4), sa = rng() * 0.85, sl = 0.08 + rng() * 0.45, sb = rng();
      const slant = (rng() * 2 - 1) * 0.15;
      const pick = rng();
      if (s0 < p.sputter) {
        // Usually a dry ink bursts back to life: cyan or black, giving the dark blue block
        // seen in magenta-heavy failed prints (yellow only when it's the sole dry ink).
        // With no dry ink, or now and then, a healthy ink falters instead.
        let weak = [0, 3].filter((c) => levels[c] < 0.85);
        if (!weak.length && levels[2] < 0.85) weak = [2];
        let ch;
        let level;
        if (!weak.length || sb < 0.15) {
          ch = sc;
          level = levels[ch] * 0.35;
        } else {
          ch = weak[Math.floor(pick * weak.length)];
          level = 0.7 + sb * 0.4;
        }
        band.sputter = { ch, a: sa, b: sa + sl, level, slant };
      }
      bands.push(band);
      v += h;
    }

    // 3. Lay down each ink.
    const ink = new Float32Array(N);
    const spray = p.overspray > 0 ? new Float32Array(N) : null;
    const rowA = new Float32Array(W);
    const rowB = new Float32Array(W);
    const cutAt = new Float32Array(W);
    const edgeAt = new Float32Array(W);
    const ink8 = [new Uint8Array(N), new Uint8Array(N), new Uint8Array(N), new Uint8Array(N)];

    for (let ch = 0; ch < 4; ch++) {
      ink.fill(0);
      const offAcross = Math.round(misAcross[ch] * S);
      const offAlong = misAlong[ch] * S;
      let anyInk = false;

      for (const band of bands) {
        const j0 = Math.max(0, Math.round(band.start * H));
        const j1 = Math.min(H, Math.round(band.end * H));
        if (j1 <= j0) continue;
        const span = Math.round(band.end * H) - Math.round(band.start * H);
        const jStart = Math.round(band.start * H);

        // Along-the-pass multipliers: ragged start/end, edge softness. Sputter is slanted,
        // so it depends on the position across the pass too and is applied per row below.
        const sp = band.sputter && band.sputter.ch === ch ? band.sputter : null;
        const flick = band.health[ch];
        for (let i = 0; i < W; i++) {
          const x = i / W;
          const rag = (noise1(x * 40, band.seed) - 0.5) * 0.04;
          let cut = 1;
          if (band.cutA > 0) cut *= smoothstep(band.cutA - 0.01, band.cutA + 0.02, x + rag);
          if (band.cutB > 0) cut *= 1 - smoothstep(1 - band.cutB - 0.02, 1 - band.cutB + 0.01, x + rag);
          cutAt[i] = cut * p.density;
          edgeAt[i] = p.edgeSoft * (0.35 + 1.3 * noise1(x * 25, band.seed + 1)) + 1e-4;
        }

        const shiftPx = Math.round(band.shift * W + offAlong);
        const smearR = band.smear * W * 0.5;
        const tau = band.drag * 0.2 * W;
        const decay = tau >= 1 ? Math.exp(-1 / tau) : 0;

        const floor = ch === 3 ? p.floor * 0.25 : p.floor;
        for (let j = j0; j < j1; j++) {
          const t = (j - jStart + 0.5) / span;
          const nz = Math.min(NOZZLES - 1, Math.floor(t * NOZZLES));
          const edgeNozzle = nz === 0 || nz === NOZZLES - 1;
          const dragLine = isDragLine(band.seed, nz, p.streaks);
          const gain = nozzleGain(band.seed, nz, ch, p.streaks, p.clogs);
          const health = flick * levelAt(ch, (j + 0.5) / H);
          const maxHealth = sp ? Math.max(health, sp.level) : health;
          if (!dragLine && (gain <= 0.001 || maxHealth <= 0.001)) continue;

          // Sample the source row, slid along by the pass offset + misregistration.
          let srcRow = (squeeze ? Math.round(t * (H - 1)) : j) + offAcross;
          srcRow = srcRow < 0 ? 0 : srcRow >= H ? H - 1 : srcRow;
          const base = srcRow * W * 4 + ch;
          for (let i = 0; i < W; i++) {
            let si = i - shiftPx;
            si = si < 0 ? 0 : si >= W ? W - 1 : si;
            rowA[i] = floor + (1 - floor) * (tone[cmyk[base + si * 4]] / 255);
          }

          // Smear (two box passes ~ triangle blur), varied a little per nozzle.
          const r = Math.round(smearR * (0.75 + 0.5 * hash4(band.seed, nz, 3, 0)));
          if (r >= 1) {
            boxBlur(rowA, rowB, W, r);
            boxBlur(rowB, rowA, W, r);
          }

          // Drag: wet ink trails behind the head (one-sided exponential).
          if (decay > 0) {
            let y = rowA[0];
            for (let i = 0; i < W; i++) {
              y = y * decay + rowA[i] * (1 - decay);
              rowA[i] = y + (rowA[i] - y) * 0.3;
            }
          }

          const off = j * W;
          const tilt = sp ? sp.slant * (t - 0.5) : 0;
          const edgeFloor = edgeNozzle ? p.edgeLines * 0.75 : 0;
          for (let i = 0; i < W; i++) {
            const e = edgeAt[i];
            let edge = smoothstep(0, e, t) * smoothstep(0, e, 1 - t);
            if (edge < edgeFloor) edge = edgeFloor;
            let h = health;
            if (sp) {
              const x = i / W + tilt;
              const inside = smoothstep(sp.a - 0.012, sp.a + 0.004, x) * (1 - smoothstep(sp.b - 0.004, sp.b + 0.012, x));
              h += (sp.level - h) * inside;
            }
            // Scrape lines push the colour inks hard (dark purple-ish), not the black.
            let m = h * gain;
            if (dragLine) {
              // Scrapes come and go along the pass rather than running its full length.
              const seg = smoothstep(0.38, 0.5, noise1((i / W) * 3, band.seed + nz * 7));
              const hard = ch === 3 ? h * 1.3 : Math.max(h, 0.6) * 1.6;
              m += (hard - m) * seg;
            }
            ink[off + i] = rowA[i] * m * cutAt[i] * edge;
          }
          anyInk = true;
        }
      }
      if (!anyInk) continue;

      // Overspray: a faint blurred mist of the ink spreading across pass gaps.
      if (spray) {
        const R = Math.max(1, Math.round(0.03 * H * (0.25 + p.overspray)));
        const acc = new Float64Array(W);
        const win = 2 * R + 1;
        const rowIdx = (k) => (k < 0 ? 0 : k >= H ? H - 1 : k) * W;
        for (let k = -R; k <= R; k++) {
          const o = rowIdx(k);
          for (let i = 0; i < W; i++) acc[i] += ink[o + i];
        }
        for (let j = 0; j < H; j++) {
          const o = j * W;
          for (let i = 0; i < W; i++) spray[o + i] = acc[i] / win;
          const add = rowIdx(j + R + 1);
          const sub = rowIdx(j - R);
          for (let i = 0; i < W; i++) acc[i] += ink[add + i] - ink[sub + i];
        }
        const amt = p.overspray * 0.9;
        for (let q = 0; q < N; q++) {
          const s = spray[q] * amt;
          if (s > ink[q]) ink[q] = s;
        }
      }

      // Grain: stochastic ink dots plus fine per-pixel texture, then quantise.
      const grain = p.grain;
      const inv = 1 / Math.max(1, p.grainSize * unit);
      const out = ink8[ch];
      for (let j = 0; j < H; j++) {
        const cy = Math.floor(j * inv);
        const off = j * W;
        for (let i = 0; i < W; i++) {
          let val = ink[off + i];
          if (val <= 0.002) continue;
          if (grain > 0) {
            const n = hash4(Math.floor(i * inv), cy, ch, seed);
            const dot = n < val ? 1 : 0;
            val += (dot - val) * grain * 0.75;
            val *= 1 - grain * 0.35 * hash4(i, j, ch + 17, seed);
          }
          out[off + i] = clamp01(val) * 255 + 0.5;
        }
      }
    }

    // 4. Compose onto paper (subtractive: each ink filters the light).
    const result = new ImageData(w0, h0);
    const od = result.data;
    const paper = hexToRgb01(p.paperColor);
    const inks = [p.inkC, p.inkM, p.inkY, p.inkK].map(hexToRgb01);
    const absorb = inks.map((c) => [1 - c[0], 1 - c[1], 1 - c[2]]);
    const tex = p.paperTexture;
    const mottle = 1 / (0.06 * Math.max(w0, h0));
    const fibre = 1 / Math.max(1, 1.6 * unit);
    const vig = p.vignette;
    const [c0, c1, c2, c3] = ink8;
    for (let y = 0; y < h0; y++) {
      const ny = y / h0 - 0.62;
      for (let x = 0; x < w0; x++) {
        const idx = vertical ? x * W + y : y * W + x;
        let shade = 1;
        if (tex > 0) {
          shade -= tex * (0.08 * noise2(x * mottle, y * mottle, seed) + 0.06 * noise2(x * fibre, y * fibre, seed + 3));
        }
        if (vig > 0) {
          const nx = x / w0 - 0.58;
          shade *= 1 - vig * 0.85 * Math.min(1, (nx * nx + ny * ny) * 2.2);
        }
        let r = paper[0] * shade;
        let g = paper[1] * shade;
        let b = paper[2] * shade;
        for (let c = 0; c < 4; c++) {
          const k = c === 0 ? c0[idx] : c === 1 ? c1[idx] : c === 2 ? c2[idx] : c3[idx];
          if (k === 0) continue;
          const f = k / 255;
          const ab = absorb[c];
          r *= 1 - f * ab[0];
          g *= 1 - f * ab[1];
          b *= 1 - f * ab[2];
        }
        const o = (y * w0 + x) * 4;
        od[o] = r * 255 + 0.5;
        od[o + 1] = g * 255 + 0.5;
        od[o + 2] = b * 255 + 0.5;
        od[o + 3] = 255;
      }
    }
    if (p.softness > 0) blurRGB(od, w0, h0, Math.round(p.softness * 2.2 * unit));
    return result;
  },
};

/** In-place separable box blur of the RGB channels of RGBA data. */
function blurRGB(d, w, h, r) {
  if (r < 1) return;
  const n = Math.max(w, h);
  const src = new Float32Array(n);
  const dst = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      const o = y * w * 4 + c;
      for (let x = 0; x < w; x++) src[x] = d[o + x * 4];
      boxBlur(src, dst, w, r);
      for (let x = 0; x < w; x++) d[o + x * 4] = dst[x] + 0.5;
    }
    for (let x = 0; x < w; x++) {
      const o = x * 4 + c;
      for (let y = 0; y < h; y++) src[y] = d[o + y * w * 4];
      boxBlur(src, dst, h, r);
      for (let y = 0; y < h; y++) d[o + y * w * 4] = dst[y] + 0.5;
    }
  }
}
