/**
 * FastD Font — Main UI controller (/index.html)
 *
 * Layout: Preview (horizontally scrolling word line with embedded 6-column equal-width iPhone-style
 * drum wheel strip: Base font, Length, Weight | Pattern, Coverage, Pitch aligned on 50%) → Review.
 */

import { FIXATION_PRESETS } from './gsub-calt.js';

const FONT_ORDER = ['inter', 'merriweather', 'tinos', 'fira-code', 'jetbrains-mono', 'opendyslexic'];

// Coverage steps: 5–100% in 5s. 100% = no dithering.
function coverageItems(step) {
  const out = [];
  for (let v = step; v <= 100; v += step) out.push({ id: v, label: `${v}%` });
  return out;
}

// Samples: one click sets the theme, the Review tab and every wheel
const SAMPLE_PRESETS = [
  { theme: 'dark', sample: 'code', font: 'fira-code', length: 'medium', frontStyle: 'regular', method: 'halftone_dots', coverage: 20, pitch: 'fine' },
  { theme: 'light', sample: 'book', font: 'tinos', length: 'strong', frontStyle: 'synth_semibold', method: 'halftone_diamond', coverage: 40, pitch: 'coarse' },
  { theme: 'eink', sample: 'paragraph', font: 'inter', length: 'strong', frontStyle: 'synth_bold', method: 'halftone_dots', coverage: 25, pitch: 'standard' },
];

const WHEELS = [
  {
    key: 'font',
    elKey: 'wheelFont',
    stateKey: 'activeId',
    items: [],
  },
  {
    key: 'length',
    elKey: 'wheelLength',
    stateKey: 'length',
    items: [
      { id: 'light', label: 'Short' },
      { id: 'medium', label: 'Medium' },
      { id: 'strong', label: 'Long' },
    ],
  },
  {
    key: 'weight',
    elKey: 'wheelWeight',
    stateKey: 'frontStyle',
    items: [
      { id: 'thin_reg', label: 'Light', weight: 300 },
      { id: 'regular', label: 'Regular', weight: 400 },
      { id: 'synth_semibold', label: 'Semibold', weight: 600 },
      { id: 'synth_bold', label: 'Bold', weight: 700 },
    ],
  },
  {
    key: 'pattern',
    elKey: 'wheelPattern',
    stateKey: 'method',
    items: [
      { id: 'halftone_dots', label: 'Dots' },
      { id: 'halftone_diamond', label: 'Diamonds' },
      { id: 'crosshatch', label: 'Cross-hatch' },
      { id: 'blue_noise', label: 'Stipple' },
    ],
  },
  {
    key: 'coverage',
    elKey: 'wheelCoverage',
    stateKey: 'coverage',
    items: coverageItems(5),
  },
  {
    key: 'pitch',
    elKey: 'wheelPitch',
    stateKey: 'pitch',
    items: [
      { id: 'fine', label: 'Fine' },
      { id: 'standard', label: 'Standard' },
      { id: 'coarse', label: 'Coarse' },
    ],
  },
];

const SPECIMEN = 'I am the bold young traveler exploring mysterious wildflower territories, photographing extraordinarily beautiful places.'.split(' ');
const DEFAULT_ACTIVE = SPECIMEN.indexOf('extraordinarily');

// Review sample texts live in samples/ as plain files, each with its own credit and licence (samples/README.md),
// so no third-party text is part of the app's code.
const SAMPLE_FILES = { paragraph: './samples/text.txt', book: './samples/moby-dick.txt', code: './samples/q_rsqrt.c' };
const SAMPLES = { paragraph: '', book: '', code: '' };

async function loadSamples() {
  await Promise.all(
    Object.entries(SAMPLE_FILES).map(async ([key, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        SAMPLES[key] = (await res.text()).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
      } catch (err) {
        console.warn(`Could not load sample ${url}:`, err);
      }
    })
  );
}

const $ = (id) => document.getElementById(id);
const els = {
  themeSwitch: $('themeSwitch'),
  specLine: $('specLine'),
  featTable: $('featTable'),
  wheelFont: $('wheelFont'),
  wheelLength: $('wheelLength'),
  wheelWeight: $('wheelWeight'),
  wheelPattern: $('wheelPattern'),
  wheelCoverage: $('wheelCoverage'),
  wheelPitch: $('wheelPitch'),
  sampleTabs: $('sampleTabs'),
  sizeRange: $('sizeRange'),
  sizeValue: $('sizeValue'),
  origName: $('origName'),
  fastName: $('fastName'),
  fastLabel: $('fastLabel'),
  origScroll: $('origScroll'),
  fastScroll: $('fastScroll'),
  origText: $('origText'),
  fastText: $('fastText'),
  pasteBtn: $('pasteBtn'),
  dropZone: $('dropZone'),
  uploadRegular: $('uploadRegular'),
  sourceMeta: $('sourceMeta'),
  exportBtn: $('exportBtn'),
  exportProgress: $('exportProgress'),
  progressFill: $('progressFill'),
  progressText: $('progressText'),
  exportHint: $('exportHint'),
};

/* ---------- Worker bridge ---------- */

const worker = new Worker('./js/worker.js', { type: 'module' });
let nextReqId = 1;
const pending = new Map();

worker.onmessage = (event) => {
  const msg = event.data;
  const entry = pending.get(msg.id);
  if (!entry) return;
  if (msg.type === 'progress') {
    entry.onProgress?.(msg.done, msg.total);
    return;
  }
  pending.delete(msg.id);
  if (msg.ok) entry.resolve(msg.result);
  else entry.reject(new Error(msg.error || 'Worker error'));
};

function callWorker(type, payload, transfer = [], onProgress = null) {
  return new Promise((resolve, reject) => {
    const id = nextReqId++;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, type, payload }, transfer);
  });
}

/* ---------- State ---------- */

const state = {
  manifest: [],
  activeId: null,
  sourceId: null,
  sourceType: null,
  upload: { regular: null, bold: null, listFamily: null },
  loadSeq: 0,
  fontSwitchTimer: null,
  specScale: 1,
  fontScales: new Map([
    ['inter', 1.0009],
    ['merriweather', 0.9821],
    ['tinos', 1.1564],
    ['fira-code', 1.046],
    ['jetbrains-mono', 0.9951],
    ['opendyslexic', 0.9236],
  ]),

  length: 'medium',
  frontStyle: 'synth_bold',
  method: 'halftone_dots',
  coverage: 50,
  pitch: 'standard',

  sample: 'paragraph',
  sampleList: [],
  sampleFaces: new Map(),
  sampleSources: new Map(),
  sampleFacesReady: false,
  sampleFacesBusy: false,
  sampleFacesAgain: false,
  exporting: false,
  texts: {}, // the user's edits, per tab
  activeIdx: DEFAULT_ACTIVE,
  wordEls: [],
  dragging: false,
  userScroll: false,
  snapTimer: null,
  lastSpecSourceId: null,
  lastSpecLength: null,
  wheels: [],

  previewSeq: 0,
  previewTimer: null,
  previewFace: null,
  origFace: null,
  buildCache: new Map(),
  progressTimer: null,
};

/* ---------- Small helpers ---------- */

function setOn(group, isOn) {
  for (const b of group.querySelectorAll('button')) {
    const on = Boolean(isOn(b));
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode etc. */
  }
}

function clamp(min, max, value) {
  return Math.max(min, Math.min(max, value));
}

const TARGET_OPTICAL = 0.61; // Inter baseline: 0.65 * 0.546 + 0.35 * 0.728
function computeSpecScale(meta) {
  const x = meta?.xHeightRatio;
  const cap = meta?.capHeightRatio;
  let optical = null;
  if (x > 0 && cap > 0) optical = 0.65 * x + 0.35 * cap;
  else if (x > 0) optical = (x / 0.546) * TARGET_OPTICAL;
  else if (cap > 0) optical = (cap / 0.728) * TARGET_OPTICAL;
  if (!optical || !Number.isFinite(optical)) return 1;
  return clamp(0.75, 1.35, TARGET_OPTICAL / optical);
}

function boldCountForWord(word, presetId) {
  const thresholds = FIXATION_PRESETS[presetId] || FIXATION_PRESETS.medium;
  const match = word.match(/^\p{L}+/u);
  const len = match ? match[0].length : word.length;
  let count = 0;
  for (const minLen of thresholds) {
    if (len >= minLen) count++;
  }
  return Math.max(1, Math.min(len, count));
}

function normalizeWheelDelta(e) {
  if (e.deltaMode === 1) return e.deltaY * 33;
  if (e.deltaMode === 2) return e.deltaY * 300;
  return e.deltaY;
}

/* ---------- Theme ---------- */

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  setOn(els.themeSwitch, (b) => b.dataset.themeBtn === theme);
  storageSet('fastfont-theme', theme);
}

/* ---------- iPhone-style drum wheels ---------- */

function itemHeight(vp) {
  const first = vp.firstElementChild;
  return first && first.offsetHeight > 0 ? first.offsetHeight : 26;
}

// Option text: names with spaces wrap at the space; a single word gets a <wbr> at its camelCase join
// ("Open|Dyslexic") so it can break there instead.
function wheelLabel(label) {
  const t = document.createElement('span');
  t.className = 'wo-t';
  const text = String(label);
  (/\s/.test(text) ? [text] : text.split(/(?<=[a-z])(?=[A-Z])/)).forEach((part, i) => {
    if (i) t.append(document.createElement('wbr'));
    t.append(part);
  });
  return t;
}

// Last resort for a label that still overflows its cell after wrapping (e.g. one long word): shrink it to fit.
function fitWheelText(wheel) {
  for (const opt of wheel.opts) {
    const t = opt.firstElementChild;
    if (!t) continue;
    t.style.removeProperty('--fit');
    const cw = opt.clientWidth - 2, ch = opt.clientHeight - 2;
    if (cw <= 0 || ch <= 0) continue;
    // Shrinking can change where the text wraps, so re-measure a few times.
    let fit = 1;
    for (let i = 0; i < 4; i++) {
      const ratio = Math.min(cw / t.scrollWidth, ch / t.offsetHeight);
      if (ratio >= 1) break;
      fit = Math.max(0.6, fit * ratio * 0.97);
      t.style.setProperty('--fit', fit.toFixed(3));
      if (fit === 0.6) break;
    }
  }
}

const refitWheels = () => state.wheels.forEach(fitWheelText);

function populateWheelOptions(wheel) {
  const { vp, def } = wheel;
  vp.textContent = '';
  wheel.opts = def.items.map((item, idx) => {
    const opt = document.createElement('div');
    opt.className = 'wheel-opt';
    opt.setAttribute('role', 'option');
    opt.setAttribute('aria-selected', 'false');
    opt.dataset.idx = String(idx);
    opt.dataset.val = String(item.id);
    opt.append(wheelLabel(item.label));
    if (item.title) opt.title = item.title;
    if (item.weight) opt.style.fontWeight = String(item.weight);
    if (item.family) opt.style.fontFamily = `"${item.family}", sans-serif`;
    if (item.scale) opt.style.setProperty('--font-scale', item.scale.toFixed(4));
    vp.append(opt);
    return opt;
  });
  requestAnimationFrame(() => fitWheelText(wheel));
}

function paintDrum(wheel) {
  const { vp, opts } = wheel;
  if (!opts.length) return 0;
  const h = itemHeight(vp);
  const pos = vp.scrollTop / h;
  const activeIdx = clamp(0, opts.length - 1, Math.round(pos));

  for (let i = 0; i < opts.length; i++) {
    const opt = opts[i];
    const dist = i - pos;
    const abs = Math.min(2, Math.abs(dist));
    const angle = clamp(-55, 55, dist * -26);
    const scale = 1 - abs * 0.08;
    const opacity = Math.max(0.28, 1 - abs * 0.38);

    opt.style.transform = `perspective(220px) rotateX(${angle.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
    opt.style.opacity = opacity.toFixed(3);
    opt.style.visibility = Math.abs(dist) > 2.2 ? 'hidden' : 'visible';

    const sel = i === activeIdx;
    opt.classList.toggle('is-selected', sel);
    opt.setAttribute('aria-selected', String(sel));
  }
  return activeIdx;
}

function scheduleFontSelect(id, delayMs = 60) {
  clearTimeout(state.fontSwitchTimer);
  state.fontSwitchTimer = setTimeout(() => {
    if (id === state.activeId) return;
    if (id === 'upload') loadUploaded();
    else loadBundled(id);
  }, delayMs);
}

function commitWheelIndex(wheel, idx) {
  const item = wheel.def.items[clamp(0, wheel.def.items.length - 1, idx)];
  if (!item || state[wheel.def.stateKey] === item.id) return false;
  if (wheel.key === 'font') {
    scheduleFontSelect(item.id, 60);
    return true;
  }
  state[wheel.def.stateKey] = item.id;
  schedulePreview(wheel.key === 'coverage' ? 60 : 0);
  return true;
}

function selectWheelIndex(wheel, idx, { smooth = true, trigger = true } = {}) {
  const { vp, def } = wheel;
  if (!def.items.length) return;
  const next = clamp(0, def.items.length - 1, idx);
  const h = itemHeight(vp);
  const top = next * h;

  clearTimeout(wheel.settleTimer);
  if (smooth && Math.abs(vp.scrollTop - top) >= 0.5) {
    wheel.targetIdx = next;
    vp.scrollTo({ top, behavior: 'smooth' });
    wheel.settleTimer = setTimeout(() => {
      wheel.targetIdx = null;
      paintDrum(wheel);
    }, 260);
  } else {
    wheel.targetIdx = null;
    vp.scrollTop = top;
  }

  paintDrum(wheel);
  if (trigger) commitWheelIndex(wheel, next);
}

function syncWheels(smooth = false) {
  for (const wheel of state.wheels) {
    if (wheel.dragging || !wheel.def.items.length) continue;
    const curVal = state[wheel.def.stateKey];
    const idx = Math.max(0, wheel.def.items.findIndex((it) => it.id === curVal));
    selectWheelIndex(wheel, idx, { smooth, trigger: false });
  }
}

function buildWheels() {
  state.wheels = WHEELS.map((def) => {
    const vp = els[def.elKey];
    const wheel = {
      key: def.key,
      def,
      vp,
      opts: [],
      itemsSig: '',
      targetIdx: null,
      settleTimer: null,
      dragging: false,
    };

    populateWheelOptions(wheel);

    // Scroll: live 3D drum curvature every frame; commit value unless animating to targetIdx.
    vp.addEventListener(
      'scroll',
      () => {
        const activeIdx = paintDrum(wheel);
        if (wheel.targetIdx !== null) {
          if (Math.abs(vp.scrollTop - wheel.targetIdx * itemHeight(vp)) < 1) {
            clearTimeout(wheel.settleTimer);
            wheel.targetIdx = null;
          } else {
            clearTimeout(wheel.settleTimer);
            wheel.settleTimer = setTimeout(() => {
              wheel.targetIdx = null;
              paintDrum(wheel);
            }, 140);
          }
          return;
        }
        if (!wheel.dragging) commitWheelIndex(wheel, activeIdx);
      },
      { passive: true }
    );

    // Wheel: prevent page scroll & Windows 100px jumps; step 1 item per detent.
    let accum = 0;
    let wheelTimer = null;
    vp.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!wheel.opts.length) return;
        const dy = normalizeWheelDelta(e);
        if (dy === 0) return;
        if (accum !== 0 && Math.sign(dy) !== Math.sign(accum)) accum = 0;
        accum += dy;
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => { accum = 0; }, 180);

        const threshold = wheel.key === 'coverage' ? 45 : 55;
        if (Math.abs(accum) >= threshold) {
          const dir = accum > 0 ? 1 : -1;
          accum = 0;
          const base = wheel.targetIdx !== null ? wheel.targetIdx : Math.round(vp.scrollTop / itemHeight(vp));
          selectWheelIndex(wheel, base + dir, { smooth: true });
        }
      },
      { passive: false }
    );

    // Mouse drag (touch scrolling stays 100% native via scroll-snap-type: y mandatory)
    let startY = 0;
    let startScroll = 0;
    let moved = false;
    let pressedOpt = null;

    vp.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !wheel.opts.length) return;
      wheel.dragging = true;
      moved = false;
      startY = e.clientY;
      startScroll = vp.scrollTop;
      pressedOpt = e.target.closest('.wheel-opt');
      clearTimeout(wheel.settleTimer);
      wheel.targetIdx = null;
      try { vp.setPointerCapture(e.pointerId); } catch {}
    });

    vp.addEventListener('pointermove', (e) => {
      if (!wheel.dragging) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) > 4) {
        moved = true;
        vp.classList.add('is-dragging');
      }
      if (moved) {
        vp.scrollTop = startScroll - dy;
        const activeIdx = paintDrum(wheel);
        commitWheelIndex(wheel, activeIdx);
      }
    });

    const endDrag = (e) => {
      if (!wheel.dragging) return;
      wheel.dragging = false;
      vp.classList.remove('is-dragging');
      try { if (e && vp.hasPointerCapture(e.pointerId)) vp.releasePointerCapture(e.pointerId); } catch {}

      if (!moved && pressedOpt) {
        selectWheelIndex(wheel, Number(pressedOpt.dataset.idx), { smooth: true });
      } else {
        const snapIdx = Math.round(vp.scrollTop / itemHeight(vp));
        selectWheelIndex(wheel, snapIdx, { smooth: true });
      }
      pressedOpt = null;
    };
    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);

    // Touch / pen tap on an adjacent option rolls to it
    vp.addEventListener('click', (e) => {
      if (e.pointerType === 'mouse') return;
      const opt = e.target.closest('.wheel-opt');
      if (!opt) return;
      selectWheelIndex(wheel, Number(opt.dataset.idx), { smooth: true });
    });

    // Keyboard navigation
    vp.addEventListener('keydown', (e) => {
      if (!wheel.opts.length) return;
      const base = wheel.targetIdx !== null ? wheel.targetIdx : Math.round(vp.scrollTop / itemHeight(vp));
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectWheelIndex(wheel, base - 1, { smooth: true });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectWheelIndex(wheel, base + 1, { smooth: true });
      } else if (e.key === 'Home') {
        e.preventDefault();
        selectWheelIndex(wheel, 0, { smooth: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        selectWheelIndex(wheel, def.items.length - 1, { smooth: true });
      }
    });

    new ResizeObserver(() => {
      if (wheel.dragging || !wheel.opts.length) return;
      const curIdx = wheel.targetIdx !== null
        ? wheel.targetIdx
        : Math.max(0, def.items.findIndex((it) => it.id === state[def.stateKey]));
      vp.scrollTop = curIdx * itemHeight(vp);
      fitWheelText(wheel);
      paintDrum(wheel);
    }).observe(vp);


    return wheel;
  });
}

function syncControls() {
  setOn(els.sampleTabs, (b) => b.dataset.sample === state.sample);
}


/* ---------- Samples ---------- */

const STYLE_TAGS = { thin_reg: 'Light', regular: 'Reg', synth_semibold: 'Semi', synth_bold: 'Bold' };
const itemLabel = (key, id) => WHEELS.find((w) => w.key === key).items.find((it) => it.id === id)?.label ?? id;

// Same name the builder gives the font: "FastD <Base> <length><weight><coverage><pitch>", e.g. "FastD Fira Code MReg20F"
function presetFontName(p) {
  const entry = state.manifest.find((m) => m.id === p.font);
  const uploaded = p.font === 'upload' ? state.upload.regular?.name : null;
  const base = (uploaded || entry?.name || p.font).replace(/\s*\(.*?\)\s*$/, '').replace(/[^A-Za-z0-9 _-]/g, '').trim();
  const len = { light: 'S', medium: 'M', strong: 'L' }[p.length];
  const pitch = { fine: 'F', standard: 'S', coarse: 'C' }[p.pitch];
  return `FastD ${base} ${len}${STYLE_TAGS[p.frontStyle]}${p.coverage}${pitch}`;
}

// Export file name: "FastD Fira Code MReg20F" -> "FastD_FiraCode_MReg20F.otf"
function fontFileName(familyName) {
  const parts = familyName.split(' ').filter(Boolean);
  const safe = (str) => str.replace(/[^A-Za-z0-9-]+/g, '');
  if (parts.length < 3 || parts[0] !== 'FastD') return `${safe(familyName) || 'FastDFont'}.otf`;
  const code = parts.pop();
  parts.shift();
  return `FastD_${safe(parts.join(''))}_${safe(code)}.otf`;
}

// Samples = the built-in SAMPLE_PRESETS (always shown, can't be removed) + the user's own cards: "+" saves the
// current settings, "−" removes one of the user's cards. The user's cards are kept in this browser (localStorage).
// Each card is drawn in the font it makes.
const SAMPLES_KEY = 'fastfont-samples';
const PRESET_KEYS = ['theme', 'sample', 'font', 'length', 'frontStyle', 'method', 'coverage', 'pitch'];
const presetSig = (p) => PRESET_KEYS.map((k) => p[k]).join('|');
const BUILTIN_SIGS = new Set(SAMPLE_PRESETS.map(presetSig));
const allSamples = () => [...SAMPLE_PRESETS, ...state.sampleList];

function isValidPreset(p) {
  if (!p || typeof p !== 'object' || !PRESET_KEYS.every((k) => p[k] != null)) return false;
  const has = (key, id) => WHEELS.find((w) => w.key === key).items.some((it) => it.id === id);
  return ['eink', 'light', 'dark'].includes(p.theme) && p.sample in SAMPLES &&
    state.manifest.some((m) => m.id === p.font) && has('length', p.length) && has('weight', p.frontStyle) &&
    has('pattern', p.method) && has('pitch', p.pitch) && Number.isInteger(p.coverage) && p.coverage >= 5 && p.coverage <= 100;
}

function loadSampleList() {
  try {
    const saved = JSON.parse(storageGet(SAMPLES_KEY) || 'null');
    if (Array.isArray(saved)) {
      return saved
        .filter((p) => isValidPreset(p) && !BUILTIN_SIGS.has(presetSig(p))) // older saves also held the built-ins
        .map((p) => Object.fromEntries(PRESET_KEYS.map((k) => [k, p[k]])));
    }
  } catch {
    /* damaged entry: start with no saved cards */
  }
  return [];
}

// Cards of an uploaded font only live in this tab (the file itself isn't stored), so they aren't saved.
const saveSampleList = () => storageSet(SAMPLES_KEY, JSON.stringify(state.sampleList.filter((p) => p.font !== 'upload')));

function renderSamplePresets() {
  const list = $('samplePresets');
  list.textContent = '';
  for (const [i, p] of allSamples().entries()) {
    const userIdx = i - SAMPLE_PRESETS.length; // < 0 for the built-in samples
    const item = document.createElement('div');
    item.className = 'sample-item';
    item.dataset.theme = p.theme; // the card wears its sample's theme colours
    item.dataset.sig = presetSig(p);

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sample-btn';
    const name = document.createElement('span');
    name.className = 'sample-name';
    // base font on the first line, the settings code ("MReg20F") on the second; the "FastD" prefix is left off
    const full = presetFontName(p);
    const short = full.replace(/^FastD /, '');
    const cut = short.lastIndexOf(' ');
    for (const part of [short.slice(0, cut), short.slice(cut + 1)]) {
      const line = document.createElement('span');
      line.textContent = part;
      name.append(line);
    }
    const theme = { eink: 'E-ink', light: 'Light', dark: 'Dark' }[p.theme];
    const tab = document.querySelector(`[data-sample="${p.sample}"]`)?.textContent || p.sample;
    b.title = [theme, tab, itemLabel('length', p.length), itemLabel('weight', p.frontStyle),
      itemLabel('pattern', p.method), `${p.coverage}%`, itemLabel('pitch', p.pitch)].join(' · '); // settings on hover
    b.append(name);
    b.addEventListener('click', () => applyPreset(p));

    item.append(b);
    if (userIdx >= 0) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'sample-del';
      del.title = 'Remove this sample';
      del.setAttribute('aria-label', `Remove sample ${full}`);
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
      del.addEventListener('click', () => removeSample(userIdx));
      item.append(del);
    }
    list.append(item);
  }
  if (state.sampleFacesReady) buildPresetFaces();
}

function addCurrentSample() {
  if (!state.activeId || (state.activeId === 'upload' && !state.upload.regular)) return;
  const p = {
    theme: document.documentElement.dataset.theme,
    sample: state.sample,
    font: state.activeId,
    length: state.length,
    frontStyle: state.frontStyle,
    method: state.method,
    coverage: state.coverage,
    pitch: state.pitch,
  };
  const list = $('samplePresets');
  const existing = list.querySelector(`.sample-item[data-sig="${CSS.escape(presetSig(p))}"]`);
  if (!existing) {
    state.sampleList.push(p);
    saveSampleList();
    renderSamplePresets();
  }
  const card = existing || list.lastElementChild;
  card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  card.classList.remove('flash');
  void card.offsetWidth; // restart the highlight
  card.classList.add('flash');
}

function removeSample(i) {
  state.sampleList.splice(i, 1);
  saveSampleList();
  renderSamplePresets();
}

function updateAddSampleBtn() {
  const btn = $('addSample');
  btn.disabled = !state.activeId;
  btn.title = state.activeId === 'upload'
    ? 'Save the current settings as a sample (uploaded fonts are kept until you reload the page)'
    : 'Save the current settings as a sample';
}

// Set each card's name in that sample's own FastD Font (built in the worker, one after another, after the main
// font has loaded so the page itself is never kept waiting). Faces are cached, so re-renders reuse them.
// Worker source for a sample's font (a bundled font, or the uploaded file), loaded once and reused.
async function sampleSource(font) {
  const sourceId = `preset:${font}`;
  if (!state.sampleSources.has(font)) {
    let buf;
    let name;
    if (font === 'upload') {
      buf = state.upload.regular.buffer.slice(0);
      name = state.upload.regular.name;
    } else {
      const entry = state.manifest.find((m) => m.id === font);
      buf = await fetch(entry.regular).then((r) => r.arrayBuffer());
      name = entry.name.replace(/\s*\(.*?\)\s*$/, '');
    }
    state.sampleSources.set(font, await callWorker('load', { sourceId, regularBuffer: buf, boldBuffer: null, name }, [buf]));
  }
  return { sourceId, meta: state.sampleSources.get(font) };
}

async function buildPresetFaces() {
  state.sampleFacesReady = true;
  if (state.sampleFacesBusy) {
    state.sampleFacesAgain = true;
    return;
  }
  state.sampleFacesBusy = true;
  do {
    state.sampleFacesAgain = false;
    for (const item of [...document.querySelectorAll('#samplePresets .sample-item')]) {
      const nameEl = item.querySelector('.sample-name');
      const p = allSamples().find((x) => presetSig(x) === item.dataset.sig);
      if (!nameEl || !p || nameEl.classList.contains('has-face')) continue;
      try {
        let face = state.sampleFaces.get(item.dataset.sig);
        if (!face) {
          const { sourceId, meta } = await sampleSource(p.font);
          const res = await callWorker('preview', {
            sourceId,
            options: { method: p.method, coverage: p.coverage, pitch: p.pitch, frontStyle: p.frontStyle, fixation: p.length, subsetText: nameEl.textContent },
          });
          const fam = `FFSample_${state.sampleFaces.size}`;
          const ff = new FontFace(fam, res.buffer);
          await ff.load();
          document.fonts.add(ff);
          // same optical size for every font (x-/cap-height matched, as in the Customize line)
          face = { fam, size: `calc(10px * ${computeSpecScale(meta).toFixed(4)})` };
          state.sampleFaces.set(item.dataset.sig, face);
        }
        nameEl.style.fontFamily = `"${face.fam}", sans-serif`;
        nameEl.style.fontSize = face.size;
        nameEl.classList.add('has-face');
      } catch (err) {
        console.warn('Sample preview failed:', err); // the card keeps the UI font
      }
    }
  } while (state.sampleFacesAgain);
  state.sampleFacesBusy = false;
}


function applyPreset(p) {
  setTheme(p.theme);
  Object.assign(state, { length: p.length, frontStyle: p.frontStyle, method: p.method, pitch: p.pitch, coverage: p.coverage });
  syncWheels(true);
  if (state.activeId !== p.font) loadBundled(p.font); // builds the preview once the font has loaded
  setSample(p.sample);
}

/* ---------- Specimen line (pure horizontal word scroll; start/tail border pinned to centre) ---------- */

function buildSpecimenWords() {
  const pad = () => {
    const p = document.createElement('span');
    p.className = 'spec-pad';
    p.setAttribute('aria-hidden', 'true');
    return p;
  };
  els.specLine.append(pad());
  state.wordEls = SPECIMEN.map((word, i) => {
    const w = document.createElement('span');
    w.className = 'spec-word';
    w.dataset.idx = String(i);
    w.textContent = word;
    els.specLine.append(w);
    return w;
  });
  els.specLine.append(pad());
}

function splitContentX(el) {
  const word = el.textContent;
  const n = boldCountForWord(word, state.length);
  const textNode = el.firstChild;
  const rect = el.getBoundingClientRect();
  const scale = el.offsetWidth ? rect.width / el.offsetWidth : 1;
  let offset = el.offsetWidth;
  if (textNode && n < word.length) {
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, n);
    const r = range.getBoundingClientRect();
    if (r.width > 0 && scale > 0) offset = (r.right - rect.left) / scale;
  }
  return el.offsetLeft + offset;
}

function setActive(idx) {
  const i = Math.max(0, Math.min(state.wordEls.length - 1, idx));
  if (i !== state.activeIdx || !state.wordEls[i].classList.contains('is-active')) {
    state.activeIdx = i;
    state.wordEls.forEach((w, k) => w.classList.toggle('is-active', k === i));
  }
}

function snapToActive(smooth = true) {
  const el = state.wordEls[state.activeIdx];
  if (!el) return;
  const line = els.specLine;
  const max = line.scrollWidth - line.clientWidth;
  const target = Math.max(0, Math.min(max, splitContentX(el) - line.clientWidth / 2));
  if (!smooth) {
    clearTimeout(state.snapTimer);
    state.userScroll = false;
    if (Math.abs(line.scrollLeft - target) > 0.5) line.scrollLeft = target;
  } else if (Math.abs(line.scrollLeft - target) > 0.5) {
    line.scrollTo({ left: target, behavior: 'smooth' });
  }
}

function selectWord(idx, smooth = true) {
  setActive(idx);
  snapToActive(smooth);
}

function nearestWordIdx() {
  const centre = els.specLine.scrollLeft + els.specLine.clientWidth / 2;
  let best = state.activeIdx;
  let bestDist = Infinity;
  state.wordEls.forEach((w, i) => {
    const left = w.offsetLeft;
    const right = left + w.offsetWidth;
    const dist = centre < left ? left - centre : centre > right ? centre - right : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  });
  return best;
}

function bindSpecimenLine() {
  const line = els.specLine;

  // Snap the nearest word onto the ticks only once a user scroll has really finished. Real phones keep
  // scrolling after the finger lifts (momentum), with gaps between scroll events; snapping on a short timer
  // cut those flings short, so the last words were hard to reach. Use `scrollend` where supported, and a
  // longer idle fallback after a touch.
  let touching = false;
  let lastTouchEnd = 0;
  let lastWheel = 0;
  const hasScrollEnd = 'onscrollend' in window;
  const settle = () => {
    clearTimeout(state.snapTimer);
    if (touching || state.dragging || !state.userScroll) return;
    state.userScroll = false;
    snapToActive(true);
  };
  const scheduleSnap = () => {
    clearTimeout(state.snapTimer);
    const now = performance.now();
    const afterTouch = now - lastTouchEnd < 2000;
    const wheeling = now - lastWheel < 200; // mouse-wheel ticks: short debounce, as before
    const delay = wheeling ? 140 : hasScrollEnd ? 900 : afterTouch ? 350 : 140; // with scrollend this is a safety net
    state.snapTimer = setTimeout(settle, delay);
  };
  line.addEventListener('scrollend', () => {
    if (performance.now() - lastWheel < 200) return; // each wheel tick ends its own tiny scroll; let the debounce decide
    settle();
  });

  line.addEventListener(
    'scroll',
    () => {
      if (state.dragging) return;
      // Momentum after a swipe is still the user's scroll, even if a scrollend/snap happened in between.
      if (touching || performance.now() - lastTouchEnd < 2500) state.userScroll = true;
      if (!state.userScroll) return;
      setActive(nearestWordIdx());
      scheduleSnap();
    },
    { passive: true }
  );

  line.addEventListener('touchstart', () => { touching = true; state.userScroll = true; }, { passive: true });
  const touchEnd = () => { touching = false; lastTouchEnd = performance.now(); scheduleSnap(); };
  line.addEventListener('touchend', touchEnd, { passive: true });
  line.addEventListener('touchcancel', touchEnd, { passive: true });

  // Vertical mouse wheel scrolls the line sideways
  line.addEventListener(
    'wheel',
    (e) => {
      state.userScroll = true;
      lastWheel = performance.now();
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        line.scrollLeft += e.deltaY;
      }
      scheduleSnap();
    },
    { passive: false }
  );

  // Mouse drag to scroll; click without movement selects word
  let startX = 0;
  let startScroll = 0;
  let moved = false;
  let pressedWord = null;
  line.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    state.dragging = true;
    moved = false;
    startX = e.clientX;
    startScroll = line.scrollLeft;
    pressedWord = e.target.closest('.spec-word');
    try { line.setPointerCapture(e.pointerId); } catch {}
    line.classList.add('dragging');
  });
  line.addEventListener('pointermove', (e) => {
    if (!state.dragging) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 4) moved = true;
    if (moved) {
      line.scrollLeft = startScroll - dx;
      setActive(nearestWordIdx());
    }
  });
  const endDrag = () => {
    if (!state.dragging) return;
    state.dragging = false;
    line.classList.remove('dragging');
    state.userScroll = false;
    if (!moved && pressedWord) selectWord(Number(pressedWord.dataset.idx));
    else snapToActive(true);
    pressedWord = null;
  };
  line.addEventListener('pointerup', endDrag);
  line.addEventListener('pointercancel', endDrag);

  // Touch / pen taps
  line.addEventListener('click', (e) => {
    if (e.pointerType === 'mouse') return;
    const w = e.target.closest('.spec-word');
    if (!w) return;
    state.userScroll = false;
    selectWord(Number(w.dataset.idx));
  });

  line.addEventListener('keydown', (e) => {
    state.userScroll = false;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      selectWord(state.activeIdx + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      selectWord(e.key === 'Home' ? 0 : state.wordEls.length - 1);
    }
  });

  new ResizeObserver(() => snapToActive(false)).observe(line);
}

/* ---------- Font wheel & sources ---------- */

function renderFontWheel(smooth = false) {
  updateAddSampleBtn();
  const fontWheel = state.wheels.find((w) => w.key === 'font');
  if (!fontWheel) return;

  const items = [];
  if (state.upload.regular) {
    items.push({
      id: 'upload',
      label: state.upload.regular.name,
      family: state.upload.listFamily,
      scale: state.fontScales.get('upload') ?? 1,
      title: `Uploaded: ${state.upload.regular.fileName}`,
    });
  }
  for (const m of state.manifest) {
    items.push({
      id: m.id,
      label: m.name.replace(/\s*\(.*?\)\s*$/, ''),
      family: `FFList_${m.id}`,
      scale: state.fontScales.get(m.id) ?? 1,
      title: `${m.category}: ${m.description}`,
    });
  }

  const sig = items.map((it) => `${it.id}:${it.label}:${it.family || ''}`).join('|');
  if (fontWheel.itemsSig !== sig) {
    clearTimeout(fontWheel.settleTimer);
    fontWheel.targetIdx = null;
    fontWheel.itemsSig = sig;
    fontWheel.def.items = items;
    populateWheelOptions(fontWheel);
  }

  if (!items.length) return;
  const idx = Math.max(0, items.findIndex((it) => it.id === state.activeId));
  if (!fontWheel.dragging && fontWheel.targetIdx === null) {
    selectWheelIndex(fontWheel, idx, { smooth, trigger: false });
    requestAnimationFrame(() => paintDrum(fontWheel));
  }
}

function loadListFaces() {
  for (const m of state.manifest) {
    const face = new FontFace(`FFList_${m.id}`, `url("${m.regular}")`);
    face
      .load()
      .then((f) => {
        document.fonts.add(f);
        requestAnimationFrame(refitWheels); // names are measured in their own face once it has loaded
      })
      .catch(() => {});
  }
}

async function setOriginalFace(buffer, label) {
  const fam = `FFOrig_${Date.now()}`;
  const face = new FontFace(fam, buffer.slice(0));
  await face.load();
  document.fonts.add(face);
  if (state.origFace) document.fonts.delete(state.origFace);
  state.origFace = face;
  els.origText.style.fontFamily = `"${fam}", sans-serif`;
  els.origName.textContent = `· ${label}`;
}

async function loadSource(sourceId, regularBuffer, boldBuffer, name) {
  const token = ++state.loadSeq;
  state.sourceId = null;
  els.exportBtn.disabled = true;
  els.sourceMeta.textContent = 'Reading font…';
  els.fastName.textContent = '· Building…';

  try {
    await setOriginalFace(regularBuffer, name);
    const regCopy = regularBuffer.slice(0);
    const boldCopy = boldBuffer ? boldBuffer.slice(0) : null;
    const meta = await callWorker(
      'load',
      { sourceId, regularBuffer: regCopy, boldBuffer: boldCopy, name },
      boldCopy ? [regCopy, boldCopy] : [regCopy]
    );
    if (token !== state.loadSeq) return;

    state.sourceId = sourceId;
    state.sourceType = meta.sourceType;
    state.specScale = computeSpecScale(meta);
    const fontId = sourceId.startsWith('upload:')
      ? 'upload'
      : sourceId.startsWith('bundled:')
        ? sourceId.slice('bundled:'.length)
        : null;
    if (fontId) {
      state.fontScales.set(fontId, state.specScale);
      const opt = els.wheelFont.querySelector(`.wheel-opt[data-val="${CSS.escape(fontId)}"]`);
      if (opt) opt.style.setProperty('--font-scale', state.specScale.toFixed(4));
    }
    els.sourceMeta.textContent = `${meta.totalGlyphs.toLocaleString()} glyphs · ${meta.unitsPerEm} UPM`;
    els.exportBtn.disabled = state.exporting;
    syncControls();

    await runPreview();
  } catch (err) {
    console.error(err);
    if (token === state.loadSeq) els.sourceMeta.textContent = `Could not read this font: ${err.message}`;
  }
}

async function loadBundled(id) {
  const entry = state.manifest.find((m) => m.id === id);
  if (!entry) return;
  state.activeId = id;
  renderFontWheel(false);
  const regBuf = await fetch(entry.regular).then((r) => r.arrayBuffer());
  if (state.activeId !== id) return;
  await loadSource(`bundled:${entry.id}`, regBuf, null, entry.name.replace(/\s*\(.*?\)\s*$/, ''));
}

async function loadUploaded() {
  const { regular } = state.upload;
  if (!regular) return;
  state.activeId = 'upload';
  renderFontWheel(false);
  await loadSource(`upload:${regular.fileName}:${Date.now()}`, regular.buffer, null, regular.name);
}

// A new upload replaces the old file: drop the old file's cards, worker source, faces and cached builds.
function forgetUploadSamples() {
  state.sampleList = state.sampleList.filter((p) => p.font !== 'upload');
  state.sampleSources.delete('upload');
  for (const k of [...state.sampleFaces.keys()]) if (k.split('|')[2] === 'upload') state.sampleFaces.delete(k);
  for (const k of [...state.buildCache.keys()]) if (k.startsWith('["preset:upload"')) state.buildCache.delete(k);
  renderSamplePresets();
}

async function handleUploadedFile(regFile) {
  const read = async (file) => ({
    name: file.name.replace(/\.(ttf|otf)$/i, ''),
    fileName: file.name,
    buffer: await file.arrayBuffer(),
  });
  if (regFile) {
    state.upload.regular = await read(regFile);
    forgetUploadSamples();
    const fam = `FFList_upload_${Date.now()}`;
    try {
      const face = new FontFace(fam, state.upload.regular.buffer.slice(0));
      await face.load();
      document.fonts.add(face);
      state.upload.listFamily = fam;
    } catch {
      state.upload.listFamily = null;
    }
  }
  await loadUploaded();
}

/* ---------- Live preview ---------- */

function previewOptions() {
  const text = els.fastText.textContent || SAMPLES[state.sample];
  return {
    method: state.method,
    coverage: state.coverage,
    pitch: state.pitch,
    frontStyle: state.frontStyle,
    fixation: state.length,
    subsetText: `${SPECIMEN.join(' ')}\n${text}`,
  };
}

function schedulePreview(delayMs = 80) {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(runPreview, delayMs);
}

async function runPreview() {
  clearTimeout(state.previewTimer);
  if (!state.sourceId) return;
  const seq = ++state.previewSeq;
  els.fastName.textContent = '· Updating…';

  try {
    const res = await callWorker('preview', { sourceId: state.sourceId, options: previewOptions() });
    if (seq !== state.previewSeq) return;
    const fam = `FFLive_${seq}`;
    const face = new FontFace(fam, res.buffer);
    await face.load();
    if (seq !== state.previewSeq) return;

    const oldFace = state.previewFace;
    document.fonts.add(face);
    state.previewFace = face;

    const stack = `"${fam}", sans-serif`;
    els.specLine.style.setProperty('--spec-scale', state.specScale.toFixed(4));
    els.specLine.style.fontFamily = stack;
    els.fastText.style.fontFamily = stack;
    if (oldFace) document.fonts.delete(oldFace);
    els.fastName.textContent = `· ${res.familyName}`;
    els.exportBtn.title = `Export ${fontFileName(res.familyName)}`;
    els.fastLabel.title = `${res.stats.glyphCount} glyphs (${res.stats.ditheredCount} dithered), built in ${res.stats.buildMs} ms`;

    // Smooth-slide only when Word-start Length changes on the same font; font swaps snap synchronously.
    const lengthOnly =
      state.lastSpecSourceId === state.sourceId &&
      state.lastSpecLength !== null &&
      state.lastSpecLength !== state.length;
    state.lastSpecSourceId = state.sourceId;
    state.lastSpecLength = state.length;
    if (lengthOnly) {
      requestAnimationFrame(() => snapToActive(true));
    } else {
      snapToActive(false);
      requestAnimationFrame(() => snapToActive(false));
    }
  } catch (err) {
    console.error(err);
    if (seq === state.previewSeq) els.fastName.textContent = `· Preview failed: ${err.message}`;
  }
}

/* ---------- Export ---------- */

// Exports the full font for the current Customize settings. Builds in the worker with a progress pop-up.
async function exportFont() {
  if (state.exporting || !state.sourceId) return;
  state.exporting = true;
  els.exportBtn.disabled = true;
  const sourceId = state.sourceId;
  const opts = {
    method: state.method,
    coverage: state.coverage,
    pitch: state.pitch,
    frontStyle: state.frontStyle,
    fixation: state.length,
    subsetText: null,
  };

  clearTimeout(state.progressTimer);
  els.exportHint.hidden = true;
  els.exportProgress.hidden = false;
  els.progressFill.style.width = '3%';
  els.progressText.textContent = 'Building full font…';

  try {
    const key = JSON.stringify([sourceId, opts]);
    let result = state.buildCache.get(key);
    if (!result) {
      result = await callWorker('build', { sourceId, options: opts }, [], (done, total) => {
        const pct = Math.min(99, Math.round((done / Math.max(1, total)) * 100));
        els.progressFill.style.width = `${pct}%`;
        els.progressText.textContent = `Dithering glyphs… ${done.toLocaleString()} / ${total.toLocaleString()}`;
      });
      state.buildCache.set(key, result);
    }

    const filename = fontFileName(result.familyName);
    const url = URL.createObjectURL(new Blob([result.buffer], { type: 'font/otf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    els.progressFill.style.width = '100%';
    els.exportHint.hidden = false;
    els.progressText.textContent = `Saved ${filename} · ${(result.stats.byteLength / 1024).toFixed(0)} KB`;
  } catch (err) {
    console.error(err);
    els.progressText.textContent = `Export failed: ${err.message}`;
  } finally {
    state.exporting = false;
    els.exportBtn.disabled = !state.sourceId;
    state.progressTimer = setTimeout(() => {
      els.exportProgress.hidden = true;
    }, 8000);
  }
}

/* ---------- Compare ---------- */

/* Code view: syntax highlighting + line numbers. Tokens never split a word, so the FastD Font's calt word
   starts are unaffected. Line numbers live in a separate gutter column, so they are not part of the text. */
const JS_KEYWORDS = new Set(
  ('const let var function return export import from if else for of in new await async class extends this null undefined true false typeof' +
    ' float double long int short char void unsigned signed struct while').split(' ') // JS + C
);
const TOKEN_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|(\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?[fFlLuU]?)\b)|([A-Za-z_$][\w$]*)/g;

function highlightCode(text) {
  const frag = document.createDocumentFragment();
  const push = (str, cls) => {
    if (!str) return;
    if (!cls) return frag.append(str);
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = str;
    frag.append(s);
  };
  let last = 0;
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text))) {
    push(text.slice(last, m.index));
    let cls = null;
    if (m[1]) cls = 'tk-c';
    else if (m[2]) cls = 'tk-s';
    else if (m[3]) cls = 'tk-n';
    else if (JS_KEYWORDS.has(m[4])) cls = 'tk-k';
    else if (/^\s*\(/.test(text.slice(TOKEN_RE.lastIndex))) cls = 'tk-f';
    else if (text[m.index - 1] === '.') cls = 'tk-p';
    push(m[0], cls);
    last = TOKEN_RE.lastIndex;
  }
  push(text.slice(last));
  return frag;
}

function updateGutter(scroller, text) {
  let g = scroller.querySelector('.code-gutter');
  if (!g) {
    g = document.createElement('div');
    g.className = 'code-gutter';
    g.setAttribute('aria-hidden', 'true');
    scroller.prepend(g);
  }
  const lines = text.split('\n').length;
  if (g.dataset.lines !== String(lines)) {
    g.dataset.lines = String(lines);
    g.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
  }
}

function renderCode(el, scroller, text) {
  el.textContent = '';
  el.append(highlightCode(text));
  updateGutter(scroller, text);
}

// Caret position as a character offset, so the editable pane can be re-highlighted without losing it.
function caretOffset(root) {
  const sel = getSelection();
  if (!sel.rangeCount || !root.contains(sel.focusNode)) return null;
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().length;
}

function setCaret(root, offset) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  let node;
  while ((node = walker.nextNode())) {
    if (left <= node.length) {
      const r = document.createRange();
      r.setStart(node, left);
      r.collapse(true);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    left -= node.length;
  }
}

function rehighlightPane(el, scroller) {
  if (state.sample !== 'code') return;
  const offset = document.activeElement === el ? caretOffset(el) : null;
  renderCode(el, scroller, el.textContent);
  if (offset !== null) setCaret(el, offset);
}

function setSample(key) {
  state.sample = key in SAMPLES ? key : 'paragraph';
  showText(state.texts[state.sample] ?? SAMPLES[state.sample]);
  syncControls();
  schedulePreview(0);
}

// Put the same text in both panes (code view: highlighted, with line numbers)
function showText(text) {
  const isCode = state.sample === 'code';
  for (const [el, scroller] of [[els.origText, els.origScroll], [els.fastText, els.fastScroll]]) {
    el.classList.toggle('is-code', isCode);
    scroller.classList.toggle('has-gutter', isCode);
    if (isCode) renderCode(el, scroller, text);
    else el.textContent = text;
  }
  els.origScroll.scrollTop = 0;
  els.fastScroll.scrollTop = 0;
}

// Show a short note in place of the Original font name for a few seconds
function flashPaneNote(msg) {
  const el = $('origName');
  if (!el.dataset.note) el.dataset.prev = el.textContent;
  el.dataset.note = '1';
  el.textContent = msg;
  clearTimeout(state.noteTimer);
  state.noteTimer = setTimeout(() => {
    if (el.textContent === msg) el.textContent = el.dataset.prev; // unless the font name changed meanwhile
    delete el.dataset.note;
  }, 4000);
}

// Paste button: replace the current tab's text with the clipboard text
async function pasteFromClipboard() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // No clipboard access (permission denied or unsupported): let the user paste with the keyboard instead
    // select the text so the keyboard paste replaces it
    els.origText.focus();
    getSelection().selectAllChildren(els.origText);
    flashPaneNote('· Clipboard blocked: press Ctrl+V (⌘V) to paste');
    return;
  }
  text = text.replace(/\r\n?/g, '\n');
  if (!text.trim()) return flashPaneNote('· The clipboard has no text');
  state.texts[state.sample] = text;
  showText(text);
  schedulePreview(0);
}

// Review text size: the slider is logarithmic (0–1000 → 5–40 px), so small sizes get more travel for finer steps.
const SIZE_MIN = 5;
const SIZE_MAX = 40;
const sliderToPx = (v) => Math.round(SIZE_MIN * (SIZE_MAX / SIZE_MIN) ** (v / 1000));
const pxToSlider = (px) => Math.round((1000 * Math.log(px / SIZE_MIN)) / Math.log(SIZE_MAX / SIZE_MIN));

function setSize(px) {
  document.documentElement.style.setProperty('--size', `${px}px`);
  els.sizeValue.textContent = `${px}px`;
  els.sizeRange.setAttribute('aria-valuetext', `${px} pixels`);
}

function bindSyncedScroll() {
  let from = null;
  const sync = (src, dst, tag) => {
    if (from && from !== tag) return;
    from = tag;
    const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
    dst.scrollTop = ratio * Math.max(1, dst.scrollHeight - dst.clientHeight);
    requestAnimationFrame(() => {
      if (from === tag) from = null;
    });
  };
  els.origScroll.addEventListener('scroll', () => sync(els.origScroll, els.fastScroll, 'orig'), { passive: true });
  els.fastScroll.addEventListener('scroll', () => sync(els.fastScroll, els.origScroll, 'fast'), { passive: true });
}

/* ---------- Events ---------- */

function bindEvents() {
  els.themeSwitch.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-theme-btn]');
    if (b) setTheme(b.dataset.themeBtn);
  });

  bindSpecimenLine();

  // Base font upload / drop on Preview card
  els.uploadRegular.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleUploadedFile(file);
    e.target.value = '';
  });
  els.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropZone.classList.add('dragover');
  });
  els.dropZone.addEventListener('dragleave', () => els.dropZone.classList.remove('dragover'));
  els.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropZone.classList.remove('dragover');
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => /\.(ttf|otf)$/i.test(f.name));
    const regFile = files.find((f) => !/bold|heavy|semi|demi|black/i.test(f.name)) || files[0];
    if (regFile) handleUploadedFile(regFile);
  });

  // Compare
  els.sampleTabs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sample]');
    if (b) setSample(b.dataset.sample);
  });
  els.sizeRange.addEventListener('input', () => setSize(sliderToPx(Number(els.sizeRange.value))));
  // Both panes are editable; an edit in one is mirrored into the other and kept for this tab.
  const panes = [
    [els.origText, els.origScroll, els.fastText, els.fastScroll],
    [els.fastText, els.fastScroll, els.origText, els.origScroll],
  ];
  for (const [el, scroller, other, otherScroller] of panes) {
    el.addEventListener('input', (e) => {
      const text = el.textContent;
      state.texts[state.sample] = text;
      if (state.sample === 'code') {
        renderCode(other, otherScroller, text);
        updateGutter(scroller, text);
        clearTimeout(state.highlightTimer);
        if (!e.isComposing) state.highlightTimer = setTimeout(() => rehighlightPane(el, scroller), 250);
      } else {
        other.textContent = text;
      }
      schedulePreview(200);
    });
    // Enter (code view) and paste insert plain text nodes, so the panes only ever hold text. (Browsers turn
    // an inserted newline into <br>/<div>, and pasted rich text into styled markup.)
    const insertPlainText = (str) => {
      const sel = getSelection();
      if (!sel.rangeCount || !el.contains(sel.anchorNode)) return;
      const r = sel.getRangeAt(0);
      r.deleteContents();
      const node = document.createTextNode(str);
      r.insertNode(node);
      r.setStartAfter(node);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    el.addEventListener('keydown', (e) => {
      if (state.sample !== 'code' || e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      insertPlainText('\n');
    });
    el.addEventListener('paste', (e) => {
      e.preventDefault();
      insertPlainText((e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n'));
    });
  }
  els.pasteBtn.addEventListener('click', pasteFromClipboard);
  bindSyncedScroll();

  // Export
  $('addSample').addEventListener('click', addCurrentSample);
  els.exportBtn.addEventListener('click', exportFont);
}

/* ---------- Init ---------- */

async function init() {
  const saved = storageGet('fastfont-theme');
  setTheme(['light', 'dark', 'eink'].includes(saved) ? saved : 'eink'); // E-ink by default

  buildSpecimenWords();
  buildWheels();
  const startPx = 12; // default Review text size (desktop and phone)
  els.sizeRange.value = String(pxToSlider(startPx));
  setSize(startPx);
  await loadSamples();
  setSample('paragraph');
  setActive(DEFAULT_ACTIVE);
  syncControls();
  syncWheels(false);
  requestAnimationFrame(() => syncWheels(false));
  bindEvents();
  snapToActive(false);

  try {
    const manifest = await (await fetch('./fonts/base/manifest.json')).json();
    const rank = (id) => {
      const idx = FONT_ORDER.indexOf(id);
      return idx === -1 ? FONT_ORDER.length : idx;
    };
    state.manifest = manifest.slice().sort((a, b) => rank(a.id) - rank(b.id));
    renderFontWheel(false);
    loadListFaces();
    state.sampleList = loadSampleList();
    renderSamplePresets();
    document.fonts.ready.then(refitWheels); // the UI font (Inter UI) also changes text widths
    if (state.manifest.length) await loadBundled(state.manifest[0].id);
    buildPresetFaces();
  } catch (err) {
    console.error(err);
    els.sourceMeta.textContent = `Could not load the font list: ${err.message}`;
  }
}

init();
