/**
 * Input font loader & normalizer for FastD Font.
 * Handles:
 *   1. Pre-built word-start font (one file that already has .bold/.emph alternates)
 *   2. Static Regular + Bold pair (two .ttf/.otf buffers)
 *   3. Single static .ttf/.otf file
 */

const LETTER_RE = /\p{L}/u;

export function isLetterCodepoint(cp) {
  if (cp == null || cp < 0) return false;
  try {
    return LETTER_RE.test(String.fromCodePoint(cp));
  } catch {
    return false;
  }
}

/** A name-table entry, whichever platform record holds it (opentype.js keeps them per platform). */
function nameEntry(font, key) {
  const n = font.names || {};
  for (const table of [n.windows, n.macintosh, n.unicode, n]) {
    const v = table?.[key];
    if (!v || typeof v !== 'object') continue;
    const s = v.en ?? Object.values(v)[0];
    if (typeof s === 'string' && s.trim()) return s.trim();
  }
  return null;
}

/** Copyright, licence and credit entries of the source font, so an exported font keeps them. */
function readLicenseInfo(font) {
  const info = {};
  for (const key of ['copyright', 'trademark', 'designer', 'designerURL', 'manufacturer', 'manufacturerURL', 'license', 'licenseURL']) {
    info[key] = nameEntry(font, key);
  }
  info.fsType = font.tables?.os2?.fsType ?? 0; // embedding permissions
  return info;
}

function getFontName(font, fallback = 'FastDFont') {
  const n = font.names || {};
  return (
    n.preferredFamily?.en ||
    n.fontFamily?.en ||
    n.fullName?.en ||
    Object.values(n.fontFamily || {})[0] ||
    fallback
  );
}

/**
 * Load and normalize font buffer(s) into a unified FontSource object.
 * @param {object} opentype - opentype.js module
 * @param {object} input - { regularBuffer: ArrayBuffer, boldBuffer?: ArrayBuffer, name?: string }
 */
export function loadFontSource(opentype, { regularBuffer, boldBuffer = null, name = null }) {
  const regFont = opentype.parse(regularBuffer);
  const boldFont = boldBuffer ? opentype.parse(boldBuffer) : null;

  const unitsPerEm = regFont.unitsPerEm || 1000;
  const ascender = regFont.ascender || Math.round(unitsPerEm * 0.8);
  const descender = regFont.descender || -Math.round(unitsPerEm * 0.2);
  const familyName = name || getFontName(regFont);

  // Build glyph name lookup for regular font
  const regByName = new Map();
  const numReg = regFont.glyphs.length;
  for (let i = 0; i < numReg; i++) {
    const g = regFont.glyphs.get(i);
    if (g.name) regByName.set(g.name, g);
  }

  // Detect if regularFont is already a pre-built word-start font (.bold or .emph alternates)
  let altSuffix = null;
  if (!boldFont) {
    let boldCount = 0;
    let emphCount = 0;
    for (const gName of regByName.keys()) {
      if (gName.endsWith('.bold') && regByName.has(gName.slice(0, -5))) boldCount++;
      else if (gName.endsWith('.emph') && regByName.has(gName.slice(0, -5))) emphCount++;
    }
    if (boldCount >= 20) altSuffix = '.bold';
    else if (emphCount >= 20) altSuffix = '.emph';
  }

  const sourceType = boldFont ? 'pair' : altSuffix ? 'prebuilt' : 'single';

  // Build unicode -> bold glyph map if a separate bold font was provided
  const boldByUnicode = new Map();
  if (boldFont) {
    const scale = unitsPerEm / (boldFont.unitsPerEm || unitsPerEm);
    for (let i = 0; i < boldFont.glyphs.length; i++) {
      const bg = boldFont.glyphs.get(i);
      const uList = bg.unicodes && bg.unicodes.length ? bg.unicodes : (bg.unicode != null ? [bg.unicode] : []);
      for (const cp of uList) {
        if (!boldByUnicode.has(cp)) {
          boldByUnicode.set(cp, { glyph: bg, scale });
        }
      }
    }
  }

  const notdefRaw = regFont.glyphs.get(0);
  const notdefGlyph = {
    name: '.notdef',
    unicode: undefined,
    unicodes: [],
    advanceWidth: notdefRaw?.advanceWidth || Math.round(unitsPerEm * 0.5),
    path: notdefRaw ? notdefRaw.path : new opentype.Path(),
  };

  // Collect mapped base glyphs (skip .notdef and any pre-existing .bold/.emph alternates)
  const baseGlyphs = [];
  const seenUnicode = new Set();

  for (let i = 1; i < numReg; i++) {
    const g = regFont.glyphs.get(i);
    if (altSuffix && g.name && g.name.endsWith(altSuffix)) continue;

    const uList = (g.unicodes && g.unicodes.length ? g.unicodes : (g.unicode != null ? [g.unicode] : []))
      // U+0000 is reserved for the .null glyph in the output font (opentype.js rejects any other glyph using it)
      .filter((cp) => cp != null && cp > 0 && !seenUnicode.has(cp));
    if (uList.length === 0) continue;

    for (const cp of uList) seenUnicode.add(cp);
    const primaryUnicode = uList[0];

    // Determine whether this glyph should participate in word-start front/remainder pairing
    let hasFront = false;
    let frontPath = null;
    let frontAdvanceWidth = g.advanceWidth || 0;

    if (sourceType === 'prebuilt') {
      const alt = isLetterCodepoint(primaryUnicode) ? regByName.get(g.name + altSuffix) : null;
      if (alt) {
        hasFront = true;
        frontPath = alt.path;
        frontAdvanceWidth = alt.advanceWidth || g.advanceWidth || 0;
      }
    } else if (isLetterCodepoint(primaryUnicode)) {
      hasFront = true;
      if (sourceType === 'pair' && boldByUnicode.has(primaryUnicode)) {
        const { glyph: bg, scale } = boldByUnicode.get(primaryUnicode);
        frontPath = scale === 1 ? bg.path : scalePath(bg.path, scale, opentype.Path);
        frontAdvanceWidth = Math.round((bg.advanceWidth || g.advanceWidth || 0) * scale);
      } else {
        frontPath = g.path;
        frontAdvanceWidth = g.advanceWidth || 0;
      }
    }

    baseGlyphs.push({
      name: g.name || `uni${primaryUnicode.toString(16).toUpperCase().padStart(4, '0')}`,
      unicode: primaryUnicode,
      unicodes: uList,
      advanceWidth: g.advanceWidth || 0,
      path: g.path,
      isLetter: hasFront,
      frontPath,
      frontAdvanceWidth,
    });
  }

  const measureHeight = (ch) => {
    const g = regFont.charToGlyph(ch);
    if (!g || g.index === 0) return null;
    const y2 = g.getBoundingBox().y2;
    return Number.isFinite(y2) && y2 > 0 ? y2 / unitsPerEm : null;
  };
  const xHeightRatio = measureHeight('x');
  const capHeightRatio = measureHeight('H');

  return {
    familyName,
    licenseInfo: readLicenseInfo(regFont),
    sourceType,
    unitsPerEm,
    ascender,
    descender,
    xHeightRatio,
    capHeightRatio,
    notdefGlyph,
    baseGlyphs,
    totalGlyphs: baseGlyphs.length,
    letterCount: baseGlyphs.filter((g) => g.isLetter).length,
  };
}

function scalePath(path, scale, PathClass) {
  const out = new PathClass();
  for (const cmd of path.commands) {
    switch (cmd.type) {
      case 'M':
        out.moveTo(Math.round(cmd.x * scale), Math.round(cmd.y * scale));
        break;
      case 'L':
        out.lineTo(Math.round(cmd.x * scale), Math.round(cmd.y * scale));
        break;
      case 'Q':
        out.quadraticCurveTo(
          Math.round(cmd.x1 * scale),
          Math.round(cmd.y1 * scale),
          Math.round(cmd.x * scale),
          Math.round(cmd.y * scale)
        );
        break;
      case 'C':
        out.curveTo(
          Math.round(cmd.x1 * scale),
          Math.round(cmd.y1 * scale),
          Math.round(cmd.x2 * scale),
          Math.round(cmd.y2 * scale),
          Math.round(cmd.x * scale),
          Math.round(cmd.y * scale)
        );
        break;
      case 'Z':
        out.close();
        break;
    }
  }
  return out;
}
