/**
 * FastD Font builder: takes a normalized FontSource + parameters,
 * applies vector dithering to remainder glyphs and optional front-letter styling,
 * emits a valid OpenType (.otf) ArrayBuffer with compiled binary GSUB `calt` table.
 */

import { ditherGlyphPath, transformFrontPath } from './dither-engine.js';
import { buildWordStartGsub } from './gsub-calt.js';
import { spliceTables } from './sfnt.js';

/**
 * Cell pitch presets as a divisor of unitsPerEm:
 *   - fine:     44 cells/em (crisp on HiDPI)
 *   - standard: 32 cells/em (88 / 2816 em)
 *   - coarse:   22 cells/em (stronger pattern for 300 PPI e-ink)
 */
export const PITCH_DIVISORS = {
  fine: 44,
  standard: 32,
  coarse: 22,
};

const OFL_URL = 'https://openfontlicense.org';
const OFL_NOTICE = `This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: ${OFL_URL}`;

/**
 * An exported font is a modified version of its base font, so it keeps the base font's copyright, trademark,
 * credits, licence and embedding permissions. If the base font declares no licence at all, SIL OFL 1.1 applies.
 */
export function inheritedLicense(info = {}, baseName = 'the base font') {
  let license = info.license || null;
  let licenseURL = info.licenseURL || null;
  if (!license && !licenseURL) {
    license = OFL_NOTICE; // nothing declared: default to SIL OFL 1.1
    licenseURL = OFL_URL;
  } else if (!license && /openfontlicense\.org|scripts\.sil\.org\/OFL/i.test(licenseURL)) {
    license = OFL_NOTICE; // only the OFL link was given: add the standard notice text
  }
  return {
    copyright: info.copyright || undefined,
    trademark: info.trademark || undefined,
    designer: info.designer || undefined,
    designerURL: info.designerURL || undefined,
    manufacturer: info.manufacturer || undefined,
    manufacturerURL: info.manufacturerURL || undefined,
    license,
    licenseURL: licenseURL || undefined,
    description: `Modified version of ${baseName}, made with FastD Font (https://slc-w.github.io/FastD-Font/): solid word starts, vector-dithered word tails.`,
    tables: { os2: { fsType: info.fsType || 0 } },
  };
}

/**
 * Build a FastD Font `.otf` ArrayBuffer.
 *
 * @param {object} opentype - opentype.js module
 * @param {object} PK - Initialized PathKit WASM instance
 * @param {object} source - Normalized FontSource from loadFontSource()
 * @param {object} options
 *   - method: 'bayer2x2' (default)
 *   - coverage: 5..100 (default 50; 100 = no dithering, only the bold word starts)
 *   - pitch: 'fine' | 'standard' | 'coarse' (default 'standard')
 *   - frontStyle: 'original' | 'lightfront' (from the Bold source) | 'thin_reg' | 'regular' | 'bold_synth' |
 *                 'synth_semibold' | 'synth_bold' (all from the Regular outline) (default 'original')
 *   - fixation: 'light' | 'medium' | 'strong' (default 'medium')
 *   - familyName: string (optional override)
 *   - subsetText: string | null (if set, only builds glyphs needed for this text — fast live preview!)
 *   - onProgress: (done, total) => void (optional)
 */
export function buildFastDFont(opentype, PK, source, options = {}) {
  const t0 = performance.now();
  const method = options.method || 'bayer2x2';
  const coverage = options.coverage ?? 50;
  const pitch = options.pitch || 'standard';
  const frontStyle = options.frontStyle || 'original';
  const fixation = options.fixation || 'medium';
  const subsetText = options.subsetText || null;
  const onProgress = options.onProgress || null;

  const upm = source.unitsPerEm;
  const pitchDiv = PITCH_DIVISORS[pitch] || PITCH_DIVISORS.standard;
  const cellUnits = Math.max(4, Math.round(upm / pitchDiv));

  // Scale erosion/expansion proportionally to unitsPerEm (values are in 2816-unit em, e.g. 24/2816 em)
  const erodeUnits = Math.max(2, Math.round((upm * 24) / 2816));
  const thinRegUnits = Math.max(2, Math.round((upm * 14) / 2816));
  // Regular-outline weights: grow the Regular glyph outward, so word starts keep the Regular letter shapes.
  const SYNTH_EXPAND = { bold_synth: 18, synth_semibold: 34, synth_bold: 52 }; // per 2816 em, per side
  const expandUnits = SYNTH_EXPAND[frontStyle] ? Math.max(2, Math.round((upm * SYNTH_EXPAND[frontStyle]) / 2816)) : 0;

  // Filter glyphs if subsetText is provided (live preview mode)
  let selectedGlyphs = source.baseGlyphs;
  if (subsetText) {
    const needed = new Set([0x20]); // always include space
    for (const ch of subsetText) {
      needed.add(ch.codePointAt(0));
    }
    selectedGlyphs = source.baseGlyphs.filter((g) =>
      g.unicodes.some((cp) => needed.has(cp))
    );
  }

  const glyphs = [];
  // GID 0: .notdef
  glyphs.push(
    new opentype.Glyph({
      name: '.notdef',
      advanceWidth: source.notdefGlyph.advanceWidth,
      path: source.notdefGlyph.path,
    })
  );

  const pairs = []; // [normalGid, emphGid]
  const pendingFronts = [];
  const totalWork = selectedGlyphs.length;
  let ditheredCount = 0;

  for (let i = 0; i < selectedGlyphs.length; i++) {
    const g = selectedGlyphs[i];
    const normalGid = glyphs.length;

    let remainderPath = g.path;
    // 100% coverage is the special case of no dithering: the tail keeps the solid outline
    if (g.isLetter && coverage >= 100) {
      pendingFronts.push({ g, normalGid });
    } else if (g.isLetter) {
      remainderPath = ditherGlyphPath(PK, g.path, opentype.Path, {
        method,
        coverage,
        cellUnits,
      });
      ditheredCount++;
      pendingFronts.push({ g, normalGid });
    }

    glyphs.push(
      new opentype.Glyph({
        name: g.name,
        unicode: g.unicode,
        unicodes: g.unicodes,
        advanceWidth: g.advanceWidth,
        path: remainderPath,
      })
    );

    if (onProgress && (i % 40 === 0 || i === totalWork - 1)) {
      onProgress(i + 1, totalWork);
    }
  }

  // Append front (.emph) alternate glyphs
  for (const { g, normalGid } of pendingFronts) {
    const emphGid = glyphs.length;
    const useRegularBase = frontStyle === 'regular' || frontStyle === 'thin_reg' || !!SYNTH_EXPAND[frontStyle];
    let baseFrontPath = useRegularBase ? g.path : (g.frontPath || g.path);
    let frontAdvance = useRegularBase ? g.advanceWidth : (g.frontAdvanceWidth || g.advanceWidth);

    let finalFrontPath = baseFrontPath;
    if (frontStyle === 'lightfront') {
      finalFrontPath = transformFrontPath(PK, baseFrontPath, opentype.Path, 'lightfront', erodeUnits);
    } else if (frontStyle === 'thin_reg') {
      finalFrontPath = transformFrontPath(PK, g.path, opentype.Path, 'lightfront', thinRegUnits);
      frontAdvance = g.advanceWidth;
    } else if (SYNTH_EXPAND[frontStyle]) {
      finalFrontPath = transformFrontPath(PK, g.path, opentype.Path, 'bold_synth', expandUnits);
      frontAdvance = g.advanceWidth;
    }

    glyphs.push(
      new opentype.Glyph({
        name: `${g.name}.emph`,
        advanceWidth: frontAdvance,
        path: finalFrontPath,
      })
    );
    pairs.push([normalGid, emphGid]);
  }

  const cleanBase = (options.familyName || source.familyName || 'FastDFont').replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'FastDFont';
  const styleTagMap = { lightfront: 'Semi', bold_synth: 'Med', synth_semibold: 'Semi', synth_bold: 'Bold', regular: 'Reg', thin_reg: 'Light' };
  const styleTag = styleTagMap[frontStyle] || '';
  // e.g. "FastD Fira Code MReg20F": FastD, base name, then word-start length (Short/Medium/Long), word-start weight,
  // coverage %, pitch (Fine/Standard/Coarse)
  const lengthTag = { light: 'S', medium: 'M', strong: 'L' }[fixation] || 'C'; // C = custom thresholds
  const pitchTag = { fine: 'F', standard: 'S', coarse: 'C' }[pitch] || '';
  const familyName = options.familyName || `FastD ${cleanBase} ${lengthTag}${styleTag}${coverage}${pitchTag}`;

  const font = new opentype.Font({
    familyName,
    styleName: 'Regular',
    unitsPerEm: upm,
    ascender: source.ascender,
    descender: source.descender,
    ...inheritedLicense(source.licenseInfo, cleanBase),
    glyphs,
  });

  let buffer = font.toArrayBuffer();

  // Splice our binary OpenType GSUB `calt` table if we have any letter pairs
  if (pairs.length > 0) {
    const gsubBytes = buildWordStartGsub(pairs, fixation);
    buffer = spliceTables(buffer, { GSUB: gsubBytes });
  }

  const buildMs = Math.round(performance.now() - t0);
  return {
    buffer,
    familyName,
    stats: {
      glyphCount: glyphs.length,
      ditheredCount,
      frontCount: pairs.length,
      cellUnits,
      unitsPerEm: upm,
      byteLength: buffer.byteLength,
      buildMs,
      isSubset: Boolean(subsetText),
    },
  };
}
