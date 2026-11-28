/**
 * Pure-JS binary OpenType GSUB (v1.0) generator for the word-start `calt` feature.
 *
 * Contextual substitution logic (in .fea terms):
 *   For each (position, minWordLen) in reversed thresholds:
 *     ignore sub @letters^position @normal';
 *     sub @letters^(position-1) @normal' @letters^(minWordLen-position) by @emphasis;
 *
 * Uses:
 *   - LookupType 6, Format 3 (Chaining Context Substitution) for each prefix rule
 *   - LookupType 1, Format 2 (Single Substitution) for @normal -> @emphasis
 *   - every lookup is wrapped in an Extension lookup (LookupType 7, 32-bit offsets), so the table stays valid
 *     however big it gets (with plain 16-bit offsets, fonts with ~1,000+ letters overflowed 64 KB and the
 *     exported font was corrupt)
 *   - coverage tables use Format 1 (glyph list) or Format 2 (ranges), whichever is smaller
 */

export const FIXATION_PRESETS = {
  light:  [1, 6, 10, 14, 18],
  medium: [1, 4, 7, 9, 12, 14, 17],
  strong: [1, 3, 5, 7, 9, 11, 13, 15],
};

class ByteWriter {
  constructor(initialSize = 1024) {
    this.buf = new Uint8Array(initialSize);
    this.view = new DataView(this.buf.buffer);
    this.pos = 0;
  }
  ensure(extra) {
    if (this.pos + extra <= this.buf.length) return;
    let next = this.buf.length * 2;
    while (next < this.pos + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buf);
    this.buf = grown;
    this.view = new DataView(this.buf.buffer);
  }
  u16(v) {
    this.ensure(2);
    this.view.setUint16(this.pos, v & 0xffff, false);
    this.pos += 2;
  }
  u32(v) {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, false);
    this.pos += 4;
  }
  tag(str) {
    this.ensure(4);
    for (let i = 0; i < 4; i++) {
      this.buf[this.pos + i] = str.charCodeAt(i);
    }
    this.pos += 4;
  }
  bytes(arr) {
    this.ensure(arr.length);
    this.buf.set(arr, this.pos);
    this.pos += arr.length;
  }
  toUint8Array() {
    return this.buf.slice(0, this.pos);
  }
}

function buildCoverageFormat1(sortedGids) {
  const w = new ByteWriter(4 + sortedGids.length * 2);
  w.u16(1); // coverageFormat = 1
  w.u16(sortedGids.length);
  for (const gid of sortedGids) w.u16(gid);
  return w.toUint8Array();
}

function buildCoverageFormat2(sortedGids) {
  const ranges = []; // [start, end, startCoverageIndex]
  sortedGids.forEach((gid, i) => {
    const last = ranges[ranges.length - 1];
    if (last && gid === last[1] + 1) last[1] = gid;
    else ranges.push([gid, gid, i]);
  });
  const w = new ByteWriter(4 + ranges.length * 6);
  w.u16(2); // coverageFormat = 2
  w.u16(ranges.length);
  for (const [start, end, idx] of ranges) {
    w.u16(start);
    w.u16(end);
    w.u16(idx);
  }
  return w.toUint8Array();
}

/** Coverage table for ascending, unique glyph ids, in whichever format is smaller. */
function buildCoverage(sortedGids) {
  const f1 = buildCoverageFormat1(sortedGids);
  const f2 = buildCoverageFormat2(sortedGids);
  return f2.length < f1.length ? f2 : f1;
}

function buildSingleSubstFormat2(pairs) {
  // pairs: array of [normalGid, emphGid], MUST be sorted ascending by normalGid
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const coverage = buildCoverage(sorted.map((p) => p[0]));
  const headerSize = 6 + sorted.length * 2;
  const w = new ByteWriter(headerSize + coverage.length);
  w.u16(2); // substFormat = 2
  w.u16(headerSize); // coverageOffset
  w.u16(sorted.length); // glyphCount
  for (const [, emphGid] of sorted) w.u16(emphGid);
  w.bytes(coverage);
  return w.toUint8Array();
}

/**
 * Build a LookupType 6 Format 3 subtable (Chaining Context Substitution).
 * All backtrack and lookahead positions use `lettersCovBytes`; the single input
 * position uses `normalCovBytes`.
 * If `singleLookupIndex === null`, emits an ignore rule (substCount = 0).
 */
function buildChainContextFormat3(backtrackCount, lookaheadCount, lettersCovBytes, normalCovBytes, singleLookupIndex) {
  const substCount = singleLookupIndex === null ? 0 : 1;
  // Layout:
  //   u16 substFormat (3)
  //   u16 backtrackGlyphCount
  //   u16 backtrackCoverageOffsets[backtrackCount]
  //   u16 inputGlyphCount (1)
  //   u16 inputCoverageOffsets[1]
  //   u16 lookaheadGlyphCount
  //   u16 lookaheadCoverageOffsets[lookaheadCount]
  //   u16 seqLookupCount (0 or 1)
  //   SequenceLookupRecord[seqLookupCount] (4 bytes each)
  //   [normalCovBytes]
  //   [lettersCovBytes] (if backtrackCount + lookaheadCount > 0)
  const headerSize =
    2 +
    2 + backtrackCount * 2 +
    2 + 2 +
    2 + lookaheadCount * 2 +
    2 + substCount * 4;

  const needLetters = backtrackCount + lookaheadCount > 0;
  const normalOffset = headerSize;
  const lettersOffset = headerSize + normalCovBytes.length;

  const w = new ByteWriter(headerSize + normalCovBytes.length + (needLetters ? lettersCovBytes.length : 0));
  w.u16(3); // substFormat = 3
  w.u16(backtrackCount);
  for (let i = 0; i < backtrackCount; i++) w.u16(lettersOffset);
  w.u16(1); // inputGlyphCount
  w.u16(normalOffset);
  w.u16(lookaheadCount);
  for (let i = 0; i < lookaheadCount; i++) w.u16(lettersOffset);
  w.u16(substCount);
  if (singleLookupIndex !== null) {
    w.u16(0); // sequenceIndex
    w.u16(singleLookupIndex); // lookupListIndex
  }
  w.bytes(normalCovBytes);
  if (needLetters) w.bytes(lettersCovBytes);
  return w.toUint8Array();
}

function buildScriptList(scripts = ['DFLT', 'cyrl', 'grek', 'latn']) {
  const sorted = [...scripts].sort();
  // ScriptList:
  //   u16 scriptCount
  //   ScriptRecord[scriptCount]: tag(4) + u16 offset (6 bytes each)
  //   Single shared Script table (points to defaultLangSys)
  //   Single shared LangSys table (references feature 0)
  const scriptTableOffset = 2 + sorted.length * 6;
  // Script table: defaultLangSysOffset(2) + langSysCount(2) = 4 bytes
  // LangSys table: lookupOrderOffset(2) + requiredFeatureIndex(2) + featureIndexCount(2) + featureIndices[1](2) = 8 bytes
  const w = new ByteWriter(scriptTableOffset + 4 + 8);
  w.u16(sorted.length);
  for (const tag of sorted) {
    w.tag(tag);
    w.u16(scriptTableOffset);
  }
  // Shared Script table
  w.u16(4); // defaultLangSysOffset relative to Script table
  w.u16(0); // langSysCount
  // Shared LangSys table
  w.u16(0); // lookupOrderOffset (NULL)
  w.u16(0xffff); // requiredFeatureIndex (none)
  w.u16(1); // featureIndexCount
  w.u16(0); // featureIndex 0 -> 'calt'
  return w.toUint8Array();
}

function buildFeatureList(caltLookupIndices) {
  // FeatureList:
  //   u16 featureCount (1)
  //   FeatureRecord[0]: 'calt'(4) + u16 offset(8)
  //   FeatureTable: featureParamsOffset(2) + lookupIndexCount(2) + lookupListIndices[N]
  const w = new ByteWriter(8 + 4 + caltLookupIndices.length * 2);
  w.u16(1);
  w.tag('calt');
  w.u16(8);
  w.u16(0); // featureParamsOffset
  w.u16(caltLookupIndices.length);
  for (const idx of caltLookupIndices) w.u16(idx);
  return w.toUint8Array();
}

/**
 * LookupList in which every lookup is an Extension lookup (type 7). Each Extension subtable holds a 32-bit offset
 * to the real subtable; the real subtables are returned separately, to be placed after the LookupList.
 * @param {Array<{type: number, subtables: Uint8Array[]}>} lookups
 * @param {number} lookupListPos - absolute position of the LookupList inside the GSUB table
 * @returns {{ lookupList: Uint8Array, payload: Uint8Array }}
 */
function buildExtensionLookupList(lookups, lookupListPos) {
  const headerSize = 2 + lookups.length * 2;
  const tableSizes = lookups.map((lk) => 6 + lk.subtables.length * 2 + lk.subtables.length * 8);
  const lookupListSize = headerSize + tableSizes.reduce((a, b) => a + b, 0);
  let payloadPos = lookupListPos + lookupListSize; // absolute position of the next real subtable

  const w = new ByteWriter(lookupListSize);
  const payload = new ByteWriter(1024);
  w.u16(lookups.length);
  let tableOff = headerSize;
  for (const size of tableSizes) {
    w.u16(tableOff);
    tableOff += size;
  }
  for (const lk of lookups) {
    const tableStart = lookupListPos + w.pos; // absolute position of this Lookup table
    const n = lk.subtables.length;
    w.u16(7); // lookupType = Extension Substitution
    w.u16(0); // lookupFlag
    w.u16(n);
    for (let i = 0; i < n; i++) w.u16(6 + n * 2 + i * 8); // offsets to the Extension subtables below
    for (let i = 0; i < n; i++) {
      const extPos = tableStart + 6 + n * 2 + i * 8;
      w.u16(1); // substFormat
      w.u16(lk.type); // extensionLookupType
      w.u32(payloadPos - extPos); // extensionOffset (32-bit, from this Extension subtable)
      payload.bytes(lk.subtables[i]);
      payloadPos += lk.subtables[i].length;
      if (payloadPos % 2) {
        payload.bytes([0]); // keep subtables 2-byte aligned
        payloadPos++;
      }
    }
  }
  return { lookupList: w.toUint8Array(), payload: payload.toUint8Array() };
}

/**
 * Build a complete binary GSUB table for word-start emphasis.
 * @param {Array<[number, number]>} pairs - Array of [normalGid, emphGid]
 * @param {number[] | string} fixation - Preset name ('light'|'medium'|'strong') or array of minimum word lengths
 * @returns {Uint8Array}
 */
export function buildWordStartGsub(pairs, fixation = 'medium') {
  if (!pairs.length) {
    throw new Error('Cannot build GSUB table with zero glyph pairs');
  }
  const thresholds = Array.isArray(fixation)
    ? fixation
    : (FIXATION_PRESETS[fixation] || FIXATION_PRESETS.medium);

  const normalGids = [...new Set(pairs.map((p) => p[0]))].sort((a, b) => a - b);
  const allLetterGids = [...new Set(pairs.flatMap((p) => p))].sort((a, b) => a - b);

  const normalCov = buildCoverage(normalGids);
  const lettersCov = buildCoverage(allLetterGids);

  const singleSubstIndex = thresholds.length;
  const lookups = [];
  const caltLookupIndices = [];

  // Emit prefix rules in reverse order (longest prefix first), exact match to prefix.fea
  for (let i = thresholds.length - 1; i >= 0; i--) {
    const position = i + 1;
    const minimum = thresholds[i];
    const ignoreSubtable = buildChainContextFormat3(position, 0, lettersCov, normalCov, null);
    const matchSubtable = buildChainContextFormat3(
      position - 1,
      Math.max(0, minimum - position),
      lettersCov,
      normalCov,
      singleSubstIndex
    );
    caltLookupIndices.push(lookups.length);
    lookups.push({ type: 6, subtables: [ignoreSubtable, matchSubtable] });
  }

  // Final lookup: Single Substitution @normal -> @emphasis
  lookups.push({ type: 1, subtables: [buildSingleSubstFormat2(pairs)] });

  const scriptList = buildScriptList();
  const featureList = buildFeatureList(caltLookupIndices);

  // GSUB v1.0 header: major(2) + minor(2) + scriptListOff(2) + featureListOff(2) + lookupListOff(2) = 10 bytes
  const scriptOff = 10;
  const featureOff = scriptOff + scriptList.length;
  const lookupOff = featureOff + featureList.length;
  const { lookupList, payload } = buildExtensionLookupList(lookups, lookupOff);

  const w = new ByteWriter(lookupOff + lookupList.length + payload.length);
  w.u16(1); // majorVersion
  w.u16(0); // minorVersion
  w.u16(scriptOff);
  w.u16(featureOff);
  w.u16(lookupOff);
  w.bytes(scriptList);
  w.bytes(featureList);
  w.bytes(lookupList);
  w.bytes(payload);
  return w.toUint8Array();
}
