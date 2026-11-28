/**
 * Browser Web Worker for non-blocking FastD Font subset previews & full builds.
 * Load as: new Worker('./js/worker.js', { type: 'module' })
 */

import * as opentype from '../vendor/opentype.min.mjs';
import { loadFontSource } from './font-loader.js';
import { buildFastDFont } from './font-builder.js';

let pkPromise = null;
const sourceCache = new Map();

async function getPathKit() {
  if (!pkPromise) {
    pkPromise = (async () => {
      // Load Emscripten UMD script in module worker via fetch + Function fallback
      const jsUrl = new URL('../vendor/pathkit.js', import.meta.url);
      const wasmUrl = new URL('../vendor/pathkit.wasm', import.meta.url);
      const code = await (await fetch(jsUrl)).text();
      const factory = new Function('module', 'exports', code + '\nreturn typeof PathKitInit !== "undefined" ? PathKitInit : module.exports;');
      const mod = { exports: {} };
      const PathKitInit = factory(mod, mod.exports);
      return await PathKitInit({
        locateFile: () => wasmUrl.href,
      });
    })();
  }
  return pkPromise;
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data;
  try {
    if (type === 'load') {
      const { sourceId, regularBuffer, boldBuffer, name } = payload;
      const source = loadFontSource(opentype, { regularBuffer, boldBuffer, name });
      sourceCache.set(sourceId, source);
      self.postMessage({
        id,
        ok: true,
        result: {
          sourceId,
          familyName: source.familyName,
          sourceType: source.sourceType,
          unitsPerEm: source.unitsPerEm,
          xHeightRatio: source.xHeightRatio,
          capHeightRatio: source.capHeightRatio,
          totalGlyphs: source.totalGlyphs,
          letterCount: source.letterCount,
        },
      });
    } else if (type === 'preview' || type === 'build') {
      const { sourceId, options } = payload;
      const source = sourceCache.get(sourceId);
      if (!source) throw new Error(`Font source "${sourceId}" not loaded`);
      const PK = await getPathKit();

      const result = buildFastDFont(opentype, PK, source, {
        ...options,
        onProgress:
          type === 'build'
            ? (done, total) => {
                self.postMessage({ id, type: 'progress', done, total });
              }
            : null,
      });

      self.postMessage(
        {
          id,
          ok: true,
          result: {
            buffer: result.buffer,
            familyName: result.familyName,
            stats: result.stats,
          },
        },
        [result.buffer]
      );
    } else {
      throw new Error(`Unknown worker message type: ${type}`);
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    });
  }
};
