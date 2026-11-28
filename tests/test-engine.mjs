/**
 * Node.js integration test for the pure-JS FastD Font engine.
 * Builds subset previews from the bundled Inter Regular and verifies the output structure via
 * opentype.js. Built fonts are saved to tests/out/ for inspection (e.g. with HarfBuzz or fontTools).
 * Run: npm test
 */

import fs from 'node:fs';
import path from 'node:path';
import * as opentype from '../vendor/opentype.min.mjs';
import { loadFontSource } from '../js/font-loader.js';
import { buildFastDFont } from '../js/font-builder.js';
import { buildWordStartGsub } from '../js/gsub-calt.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'tests', 'out');
fs.mkdirSync(OUT_DIR, { recursive: true });

function loadPathKitInit() {
  const code = fs.readFileSync(path.join(ROOT, 'vendor', 'pathkit.js'), 'utf8');
  const mod = { exports: {} };
  const fn = new Function('module', 'exports', 'require', '__filename', '__dirname', code + '\nreturn typeof PathKitInit !== "undefined" ? PathKitInit : module.exports;');
  return fn(mod, mod.exports, () => ({}), path.join(ROOT, 'vendor', 'pathkit.js'), path.join(ROOT, 'vendor'));
}

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

async function run() {
  const PathKitInit = loadPathKitInit();
  const PK = await PathKitInit({
    wasmBinary: fs.readFileSync(path.join(ROOT, 'vendor', 'pathkit.wasm')),
  });

  const basePath = path.join(ROOT, 'fonts', 'base', 'inter', 'Inter-Regular.ttf');
  const regBuf = toArrayBuffer(fs.readFileSync(basePath));
  const source = loadFontSource(opentype, { regularBuffer: regBuf });

  console.log('Loaded source:', {
    familyName: source.familyName,
    sourceType: source.sourceType,
    unitsPerEm: source.unitsPerEm,
    totalGlyphs: source.totalGlyphs,
    letterCount: source.letterCount,
  });

  // 1. Fast subset preview test
  const previewText = 'I like reading fonts. FastD Font pure JS! café Straße Україна aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const sub50 = buildFastDFont(opentype, PK, source, {
    method: 'bayer2x2',
    coverage: 50,
    pitch: 'standard',
    frontStyle: 'original',
    fixation: 'medium',
    subsetText: previewText,
  });
  console.log('Subset 50% preview:', sub50.stats);
  fs.writeFileSync(path.join(OUT_DIR, 'preview-50.otf'), Buffer.from(sub50.buffer));

  // 2. Subset 25% + LightFront test
  const sub25Thin = buildFastDFont(opentype, PK, source, {
    method: 'bayer2x2',
    coverage: 25,
    pitch: 'standard',
    frontStyle: 'lightfront',
    fixation: 'medium',
    subsetText: previewText,
  });
  console.log('Subset 25% LightFront preview:', sub25Thin.stats);
  fs.writeFileSync(path.join(OUT_DIR, 'preview-25-thin.otf'), Buffer.from(sub25Thin.buffer));

  // 3. Subset 75% test
  const sub75 = buildFastDFont(opentype, PK, source, {
    method: 'bayer2x2',
    coverage: 75,
    pitch: 'standard',
    frontStyle: 'original',
    fixation: 'medium',
    subsetText: previewText,
  });
  console.log('Subset 75% preview:', sub75.stats);
  fs.writeFileSync(path.join(OUT_DIR, 'preview-75.otf'), Buffer.from(sub75.buffer));

  // 4. Optional: a system font, when present (Windows Arial)
  const arialPath = 'C:/Windows/Fonts/arial.ttf';
  if (fs.existsSync(arialPath)) {
    const arialBuf = toArrayBuffer(fs.readFileSync(arialPath));
    const arialSource = loadFontSource(opentype, { regularBuffer: arialBuf, name: 'ArialTest' });
    console.log('Loaded Arial single:', {
      sourceType: arialSource.sourceType,
      unitsPerEm: arialSource.unitsPerEm,
      totalGlyphs: arialSource.totalGlyphs,
      letterCount: arialSource.letterCount,
    });
    const arialSub = buildFastDFont(opentype, PK, arialSource, {
      method: 'bayer2x2',
      coverage: 50,
      frontStyle: 'bold_synth',
      subsetText: 'I like reading fonts. FastD Font!',
    });
    console.log('Arial single bold_synth subset:', arialSub.stats);
    fs.writeFileSync(path.join(OUT_DIR, 'arial-synth-50.otf'), Buffer.from(arialSub.buffer));
  }

  // Re-parse with opentype.js to verify structural integrity
  for (const fname of ['preview-50.otf', 'preview-25-thin.otf', 'preview-75.otf']) {
    const f = opentype.parse(toArrayBuffer(fs.readFileSync(path.join(OUT_DIR, fname))));
    if (!f.tables.gsub) throw new Error(`${fname}: missing GSUB table!`);
    console.log(`opentype.js parsed ${fname}: ${f.glyphs.length} glyphs, GSUB lookups=${f.tables.gsub.lookups.length}`);
  }

  // Large fonts: the calt table must stay valid past 64 KB of rules (regression test for corrupt full exports).
  checkLargeGsub();

  console.log('Node.js engine test passed!');
}

/**
 * Builds the GSUB for a synthetic 6,000-letter font (far bigger than any bundled font) and walks every offset:
 * all lookups must be Extension lookups whose 32-bit offsets land on a valid subtable inside the table.
 */
function checkLargeGsub() {
  const N = 6000;
  const pairs = [];
  for (let i = 0; i < N; i++) pairs.push([1 + i * 2, 1 + N * 2 + i]); // letters interleaved with other glyphs
  const bytes = buildWordStartGsub(pairs, 'strong');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => v.getUint16(o, false);
  const lookupList = u16(8);
  const count = u16(lookupList);
  const seenTypes = new Set();
  for (let i = 0; i < count; i++) {
    const lookup = lookupList + u16(lookupList + 2 + i * 2);
    if (u16(lookup) !== 7) throw new Error(`lookup ${i} is type ${u16(lookup)}, expected Extension (7)`);
    for (let j = 0; j < u16(lookup + 4); j++) {
      const ext = lookup + u16(lookup + 6 + j * 2);
      const type = u16(ext + 2);
      const target = ext + v.getUint32(ext + 4, false);
      if (target >= bytes.length) throw new Error(`lookup ${i}: extension offset points outside the table`);
      const format = u16(target);
      if ((type === 6 && format !== 3) || (type === 1 && format !== 2)) throw new Error(`lookup ${i}: bad subtable (type ${type}, format ${format})`);
      seenTypes.add(type);
    }
  }
  if (!seenTypes.has(1) || !seenTypes.has(6)) throw new Error('GSUB is missing its chain or single lookups');
  console.log(`Large GSUB (${N} letters): ${bytes.length} bytes, ${count} Extension lookups, all offsets valid`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
