import { effects, getEffect, defaultParams } from './effects/index.js';

const PREVIEW_MAX = 1200; // longest side of the live preview
const EXPORT_MAX = 4096; // longest side of the downloaded PNG

const $ = (id) => document.getElementById(id);
const els = {
  stage: $('stage'), frame: $('frame'), out: $('out'), orig: $('orig'), divider: $('divider'),
  compare: $('compare'), status: $('status'), effects: $('effects'), tagline: $('tagline'),
  presets: $('presets'), controls: $('controls'), surprise: $('surprise'), reset: $('reset'),
  file: $('file'), download: $('download'), dropzone: $('dropzone'),
};

const state = {
  effect: effects[0],
  params: {},
  source: null, // full-resolution original (canvas, capped at EXPORT_MAX)
  preview: null, // ImageData at preview size
  name: 'demo',
  split: 0.5,
  comparing: false,
  exporting: false,
};

/* ------------------------------------------------------------------ */
/* Rendering: a Web Worker per job stream, with a main-thread fallback */
/* ------------------------------------------------------------------ */

class Runner {
  constructor() {
    this.seq = 0;
    this.jobs = new Map();
    try {
      this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        const job = this.jobs.get(e.data.id);
        if (!job) return;
        this.jobs.delete(e.data.id);
        if (e.data.error) job.reject(new Error(e.data.error));
        else job.resolve({ image: e.data.image, ms: e.data.ms });
      };
      this.worker.onerror = (e) => {
        // Module workers unavailable (e.g. opened from file://): fall back to the main thread.
        console.warn('Worker failed, rendering on the main thread instead.', e.message || e);
        e.preventDefault?.();
        this.worker.terminate();
        this.worker = null;
        for (const [, job] of this.jobs) this.runInline(job.args).then(job.resolve, job.reject);
        this.jobs.clear();
      };
    } catch {
      this.worker = null;
    }
  }

  run(effectId, params, image, transfer = false) {
    const args = { effectId, params, image };
    if (!this.worker) return this.runInline(args);
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.jobs.set(id, { resolve, reject, args });
      this.worker.postMessage({ id, ...args }, transfer ? [image.data.buffer] : []);
    });
  }

  async runInline({ effectId, params, image }) {
    await new Promise((r) => setTimeout(r, 0));
    const t0 = performance.now();
    const out = getEffect(effectId).render(image, params);
    return { image: out, ms: performance.now() - t0 };
  }

  dispose() {
    this.worker?.terminate();
  }
}

const previewRunner = new Runner();
let busy = false;
let dirty = false;

function requestRender() {
  dirty = true;
  saveParams();
  if (!busy) pump();
}

async function pump() {
  if (!state.preview) return;
  busy = true;
  setStatus('Rendering…', true);
  let last = null;
  while (dirty) {
    dirty = false;
    try {
      last = await previewRunner.run(state.effect.id, { ...state.params }, state.preview);
      drawOutput(last.image);
    } catch (err) {
      console.error(err);
      setStatus('Render failed — see console');
      busy = false;
      return;
    }
  }
  busy = false;
  if (!state.exporting && last) {
    setStatus(`${state.source.width}×${state.source.height} · preview ${last.image.width}×${last.image.height} · ${Math.round(last.ms)} ms`);
  }
}

function drawOutput(image) {
  const c = els.out;
  if (c.width !== image.width || c.height !== image.height) {
    c.width = image.width;
    c.height = image.height;
  }
  c.getContext('2d').putImageData(image, 0, 0);
  fitFrame();
}

function setStatus(text, working = false) {
  els.status.textContent = text;
  els.status.classList.toggle('busy', working);
}

/* ------------------------------------------------------------------ */
/* Image loading                                                       */
/* ------------------------------------------------------------------ */

function setSource(drawable, w, h, name) {
  const s = Math.min(1, EXPORT_MAX / Math.max(w, h));
  const full = document.createElement('canvas');
  full.width = Math.max(1, Math.round(w * s));
  full.height = Math.max(1, Math.round(h * s));
  const fctx = full.getContext('2d');
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(drawable, 0, 0, full.width, full.height);

  const ps = Math.min(1, PREVIEW_MAX / Math.max(full.width, full.height));
  const pw = Math.max(1, Math.round(full.width * ps));
  const ph = Math.max(1, Math.round(full.height * ps));
  els.orig.width = pw;
  els.orig.height = ph;
  const octx = els.orig.getContext('2d', { willReadFrequently: true });
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(full, 0, 0, pw, ph);

  state.source = full;
  state.preview = octx.getImageData(0, 0, pw, ph);
  state.name = name;
  fitFrame(pw, ph);
  requestRender();
}

async function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    setStatus('That file is not an image');
    return;
  }
  setStatus('Loading…', true);
  try {
    const bmp = await createImageBitmap(file);
    setSource(bmp, bmp.width, bmp.height, file.name.replace(/\.[^.]+$/, '') || 'image');
    bmp.close?.();
  } catch (err) {
    // Some formats only decode through <img>.
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setSource(img, img.naturalWidth, img.naturalHeight, file.name.replace(/\.[^.]+$/, '') || 'image');
      URL.revokeObjectURL(url);
    };
    img.onerror = () => setStatus('Could not decode that image');
    img.src = url;
  }
}

/** A stylised studio portrait (a stand-in "professional photo") so the page has something to edit on first load. */
function demoImage() {
  const W = 720, H = 900;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#a7bacd');
  bg.addColorStop(1, '#5a6f8d');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(360, 380, 40, 360, 380, 420);
  glow.addColorStop(0, 'rgba(255,255,255,0.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  // Jacket, shirt and tie.
  g.fillStyle = '#1f2a44';
  g.beginPath();
  g.moveTo(40, H);
  g.bezierCurveTo(70, 700, 200, 640, 360, 630);
  g.bezierCurveTo(520, 640, 650, 700, 680, H);
  g.fill();
  g.fillStyle = '#f2f2f2';
  g.beginPath(); g.moveTo(296, 640); g.lineTo(360, 810); g.lineTo(424, 640); g.fill();
  g.fillStyle = '#8a1f3a';
  g.beginPath(); g.moveTo(348, 662); g.lineTo(372, 662); g.lineTo(384, 830); g.lineTo(360, 860); g.lineTo(336, 830); g.fill();

  // Neck and head.
  g.fillStyle = '#c3896c';
  g.fillRect(312, 520, 96, 132);
  const skin = g.createRadialGradient(330, 370, 20, 360, 400, 195);
  skin.addColorStop(0, '#f2caa9');
  skin.addColorStop(1, '#b57a5e');
  g.fillStyle = skin;
  g.beginPath(); g.ellipse(360, 400, 135, 175, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(226, 410, 20, 38, 0, 0, Math.PI * 2); g.ellipse(494, 410, 20, 38, 0, 0, Math.PI * 2); g.fill();

  // Hair.
  g.fillStyle = '#3a2618';
  g.beginPath(); g.ellipse(360, 300, 152, 112, 0, Math.PI, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(360, 290, 147, 70, 0, 0, Math.PI); g.fill();

  // Brows, eyes, nose, mouth.
  g.fillStyle = '#2a1a14';
  for (const x of [300, 420]) {
    g.fillRect(x - 30, 364, 60, 9);
    g.beginPath(); g.ellipse(x, 402, 16, 9, 0, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = '#9a6450';
  g.lineWidth = 5;
  g.beginPath(); g.moveTo(360, 410); g.lineTo(346, 462); g.lineTo(366, 466); g.stroke();
  g.strokeStyle = '#8c4a42';
  g.lineWidth = 7;
  g.beginPath(); g.arc(360, 478, 44, 0.22 * Math.PI, 0.78 * Math.PI); g.stroke();
  return c;
}

/* ------------------------------------------------------------------ */
/* Layout and before/after compare                                     */
/* ------------------------------------------------------------------ */

function fitFrame(w = els.out.width || els.orig.width, h = els.out.height || els.orig.height) {
  if (!w || !h) return;
  const foot = els.stage.querySelector('.stage-foot');
  const pad = 28;
  const availW = els.stage.clientWidth - pad * 2;
  const availH = els.stage.clientHeight - foot.offsetHeight - pad * 2;
  const s = Math.max(0.05, Math.min(availW / w, availH / h));
  els.frame.style.width = `${Math.floor(w * s)}px`;
  els.frame.style.height = `${Math.floor(h * s)}px`;
}

function applySplit() {
  const pct = (state.split * 100).toFixed(2);
  els.orig.style.clipPath = `inset(0 ${(100 - pct).toFixed(2)}% 0 0)`;
  els.divider.style.left = `${pct}%`;
}

function setComparing(on) {
  state.comparing = on;
  els.compare.setAttribute('aria-pressed', String(on));
  els.orig.hidden = !on;
  els.divider.hidden = !on;
  applySplit();
}

els.compare.addEventListener('click', () => setComparing(!state.comparing));

els.frame.addEventListener('pointerdown', (e) => {
  if (!state.comparing) return;
  els.frame.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const r = els.frame.getBoundingClientRect();
    state.split = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    applySplit();
  };
  move(e);
  const up = () => {
    els.frame.removeEventListener('pointermove', move);
    els.frame.removeEventListener('pointerup', up);
    els.frame.removeEventListener('pointercancel', up);
  };
  els.frame.addEventListener('pointermove', move);
  els.frame.addEventListener('pointerup', up);
  els.frame.addEventListener('pointercancel', up);
});

new ResizeObserver(() => fitFrame()).observe(els.stage);

/* ------------------------------------------------------------------ */
/* Controls, generated from each effect's param schema                 */
/* ------------------------------------------------------------------ */

const inputs = new Map();

const decimals = (step) => (String(step).split('.')[1] || '').length;

function buildEffectTabs() {
  els.effects.innerHTML = '';
  for (const fx of effects) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = fx.name;
    b.setAttribute('aria-current', String(fx === state.effect));
    b.addEventListener('click', () => selectEffect(fx.id));
    els.effects.append(b);
  }
  const soon = document.createElement('span');
  soon.className = 'soon';
  soon.textContent = 'more effects soon';
  els.effects.append(soon);
}

function buildControls() {
  const fx = state.effect;
  els.tagline.textContent = fx.tagline || '';
  els.controls.innerHTML = '';
  inputs.clear();

  let container = els.controls;
  for (const p of fx.params) {
    if (p.group) {
      const d = document.createElement('details');
      d.open = !p.collapsed;
      const s = document.createElement('summary');
      s.textContent = p.group;
      d.append(s);
      els.controls.append(d);
      container = d;
      continue;
    }

    const row = document.createElement('div');
    row.className = 'row';
    const id = `p-${p.key}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = p.label;
    if (p.hint) label.title = `${p.hint} (double-click to reset)`;
    else label.title = 'Double-click to reset';
    label.addEventListener('dblclick', () => setParam(p.key, p.default, true));
    row.append(label);

    let input;
    let output = null;
    if (p.type === 'range') {
      output = document.createElement('output');
      output.htmlFor = id;
      input = document.createElement('input');
      input.type = 'range';
      input.min = p.min;
      input.max = p.max;
      input.step = p.step;
      input.addEventListener('input', () => setParam(p.key, parseFloat(input.value)));
      row.append(output, input);
    } else if (p.type === 'select') {
      input = document.createElement('select');
      for (const [value, text] of p.options) input.add(new Option(text, value));
      input.addEventListener('change', () => setParam(p.key, input.value));
      row.append(input);
    } else if (p.type === 'color') {
      input = document.createElement('input');
      input.type = 'color';
      input.addEventListener('input', () => setParam(p.key, input.value));
      row.append(input);
    } else if (p.type === 'seed') {
      const wrap = document.createElement('div');
      wrap.className = 'seed';
      input = document.createElement('input');
      input.type = 'number';
      input.min = 0;
      input.step = 1;
      input.addEventListener('change', () => setParam(p.key, Math.abs(parseInt(input.value, 10) || 0)));
      const dice = document.createElement('button');
      dice.type = 'button';
      dice.textContent = '🎲';
      dice.title = 'New random seed';
      dice.setAttribute('aria-label', 'New random seed');
      dice.addEventListener('click', () => setParam(p.key, newSeed(), true));
      wrap.append(input, dice);
      row.append(wrap);
    }
    input.id = id;
    inputs.set(p.key, { p, input, output });
    container.append(row);
  }
  syncControls();
}

function syncControls() {
  for (const [key, { p, input, output }] of inputs) {
    const v = state.params[key];
    input.value = v;
    if (output) output.textContent = Number(v).toFixed(decimals(p.step));
  }
}

function setParam(key, value, sync = false) {
  state.params[key] = value;
  const ctl = inputs.get(key);
  if (ctl?.output) ctl.output.textContent = Number(value).toFixed(decimals(ctl.p.step));
  if (sync && ctl) ctl.input.value = value;
  markPreset(null);
  requestRender();
}

const newSeed = () => Math.floor(Math.random() * 99999);

function buildPresets() {
  els.presets.innerHTML = '';
  for (const preset of state.effect.presets || []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = preset.name;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      const keep = { seed: state.params.seed, direction: state.params.direction };
      state.params = { ...defaultParams(state.effect), ...preset.values, ...keep };
      syncControls();
      markPreset(preset.name);
      requestRender();
    });
    els.presets.append(b);
  }
}

function markPreset(name) {
  for (const b of els.presets.children) b.setAttribute('aria-pressed', String(b.textContent === name));
}

els.reset.addEventListener('click', () => {
  state.params = { ...defaultParams(state.effect), seed: state.params.seed };
  syncControls();
  markPreset(state.effect.presets?.[0]?.name ?? null);
  requestRender();
});

els.surprise.addEventListener('click', () => {
  const next = { ...state.params, seed: newSeed() };
  for (const p of state.effect.params) {
    if (p.type !== 'range') continue;
    const span = p.max - p.min;
    // Half the time stay near the default, half the time go anywhere.
    let v = Math.random() < 0.5
      ? p.default + (Math.random() - 0.5) * span * 0.5
      : p.min + Math.random() * span;
    v = Math.min(p.max, Math.max(p.min, Math.round(v / p.step) * p.step));
    next[p.key] = Number(v.toFixed(decimals(p.step)));
  }
  state.params = state.effect.tidyRandom ? state.effect.tidyRandom(next) : next;
  syncControls();
  markPreset(null);
  requestRender();
});

function selectEffect(id) {
  state.effect = getEffect(id);
  state.params = loadParams(state.effect);
  buildEffectTabs();
  buildControls();
  buildPresets();
  requestRender();
}

/* Remember settings between visits. */
const storageKey = (fx) => `image-edit:${fx.id}:v${fx.version || 1}`;
function saveParams() {
  try { localStorage.setItem(storageKey(state.effect), JSON.stringify(state.params)); } catch {}
}
function loadParams(fx) {
  const defaults = defaultParams(fx);
  try {
    // Drop settings saved by older versions of this effect (or of the app).
    for (const k of Object.keys(localStorage)) {
      if ((k.startsWith(`image-edit:${fx.id}`) && k !== storageKey(fx)) || k.startsWith('misprint:')) localStorage.removeItem(k);
    }
    const saved = JSON.parse(localStorage.getItem(storageKey(fx)) || 'null');
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(defaults)) if (k in saved) defaults[k] = saved[k];
    }
  } catch {}
  return defaults;
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

els.download.addEventListener('click', async () => {
  if (!state.source || state.exporting) return;
  state.exporting = true;
  els.download.disabled = true;
  const { width, height } = state.source;
  setStatus(`Rendering ${width}×${height}…`, true);
  const runner = new Runner();
  try {
    const img = state.source.getContext('2d').getImageData(0, 0, width, height);
    const { image, ms } = await runner.run(state.effect.id, { ...state.params }, img, true);
    const c = document.createElement('canvas');
    c.width = image.width;
    c.height = image.height;
    c.getContext('2d').putImageData(image, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.name}-${state.effect.id}-${state.params.seed}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    setStatus(`Saved ${image.width}×${image.height} PNG · ${(ms / 1000).toFixed(1)} s`);
  } catch (err) {
    console.error(err);
    setStatus('Export failed — see console');
  } finally {
    runner.dispose();
    state.exporting = false;
    els.download.disabled = false;
  }
});

/* ------------------------------------------------------------------ */
/* File input, drag & drop, paste                                      */
/* ------------------------------------------------------------------ */

els.file.addEventListener('change', () => {
  if (els.file.files[0]) loadFile(els.file.files[0]);
  els.file.value = '';
});

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  els.dropzone.hidden = false;
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.dropzone.hidden = true;
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  els.dropzone.hidden = true;
  const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
  if (file) loadFile(file);
});

window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) loadFile(item.getAsFile());
});

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

state.params = loadParams(state.effect);
buildEffectTabs();
buildControls();
buildPresets();
const demo = demoImage();
setSource(demo, demo.width, demo.height, 'demo');
