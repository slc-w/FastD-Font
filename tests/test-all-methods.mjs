/**
 * Test every dithering method at 20/50/80% and every bundled base font in fonts/base/manifest.json.
 * Run: npm run test:all
 */

import fs from 'node:fs';
import path from 'node:path';
import * as opentype from '../vendor/opentype.min.mjs';
import { loadFontSource } from '../js/font-loader.js';
import { buildFastDFont } from '../js/font-builder.js';
import { DITHER_METHODS } from '../js/dither-engine.js';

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
  const PK = await loadPathKitInit()({
    wasmBinary: fs.readFileSync(path.join(ROOT, 'vendor', 'pathkit.wasm')),
  });

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'fonts', 'base', 'manifest.json'), 'utf8'));
  const sample = 'The quick brown fox jumps over the lazy dog. 12345';

  // 1. Test every bundled base font
  for (const entry of manifest) {
    const regBuf = toArrayBuffer(fs.readFileSync(path.join(ROOT, entry.regular)));
    const boldBuf = entry.bold ? toArrayBuffer(fs.readFileSync(path.join(ROOT, entry.bold))) : null;
    const src = loadFontSource(opentype, { regularBuffer: regBuf, boldBuffer: boldBuf, name: entry.name });
    const res = buildFastDFont(opentype, PK, src, {
      method: 'bayer2x2',
      coverage: 50,
      subsetText: sample,
    });
    const parsed = opentype.parse(res.buffer);
    if (!parsed.tables.gsub) throw new Error(`${entry.id}: missing GSUB`);
    console.log(`[FONT] ${entry.id.padEnd(16)} type=${src.sourceType.padEnd(7)} upm=${src.unitsPerEm} glyphs=${src.totalGlyphs} subset=${res.stats.buildMs}ms (${res.stats.byteLength} B)`);
  }

  // 2. Every dithering method at 20%, 50%, 80% on the first bundled font
  const baseBuf = toArrayBuffer(fs.readFileSync(path.join(ROOT, manifest[0].regular)));
  const baseSrc = loadFontSource(opentype, { regularBuffer: baseBuf });

  for (const methodId of Object.keys(DITHER_METHODS)) {
    const times = [];
    for (const cov of [20, 50, 80]) {
      const res = buildFastDFont(opentype, PK, baseSrc, {
        method: methodId,
        coverage: cov,
        subsetText: 'I like reading fonts.',
      });
      const parsed = opentype.parse(res.buffer);
      if (!parsed.tables.gsub) throw new Error(`${methodId}@${cov}: missing GSUB`);
      times.push(`${cov}%:${res.stats.buildMs}ms`);
    }
    console.log(`[METHOD] ${methodId.padEnd(18)} ${times.join(' | ')}`);
  }

  console.log('All base fonts and all dithering methods passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
