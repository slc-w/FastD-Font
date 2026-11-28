/**
 * Minimal SFNT (OpenType / TrueType) binary table parser & builder.
 * Lets us splice custom OpenType tables (like GSUB) into opentype.js output
 * while maintaining valid table ordering, 4-byte padding, and checksums.
 */

const CHECKSUM_MAGIC = 0xb1b0afba;

function calcTableChecksum(bytes) {
  let sum = 0;
  const len = bytes.length;
  const nLongs = Math.floor(len / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < nLongs; i++) {
    sum = (sum + view.getUint32(i * 4, false)) >>> 0;
  }
  const rem = len % 4;
  if (rem > 0) {
    let last = 0;
    for (let i = 0; i < rem; i++) {
      last |= bytes[nLongs * 4 + i] << (24 - i * 8);
    }
    sum = (sum + (last >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

export function parseSfnt(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const sfntVersion = view.getUint32(0, false);
  const numTables = view.getUint16(4, false);
  const tables = new Map();

  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = String.fromCharCode(
      bytes[off],
      bytes[off + 1],
      bytes[off + 2],
      bytes[off + 3]
    );
    const offset = view.getUint32(off + 8, false);
    const length = view.getUint32(off + 12, false);
    tables.set(tag, bytes.slice(offset, offset + length));
  }

  return { sfntVersion, tables };
}

export function buildSfnt(sfntVersion, tablesMap) {
  const tags = Array.from(tablesMap.keys()).sort();
  const numTables = tags.length;

  // Compute OpenType searchRange, entrySelector, rangeShift
  let maxPow2 = 1;
  let entrySelector = 0;
  while (maxPow2 * 2 <= numTables) {
    maxPow2 *= 2;
    entrySelector++;
  }
  const searchRange = maxPow2 * 16;
  const rangeShift = numTables * 16 - searchRange;

  // Prepare table data (zero head.checkSumAdjustment before checksumming)
  const prepared = new Map();
  let totalSize = 12 + numTables * 16;
  for (const tag of tags) {
    const src = tablesMap.get(tag);
    const copy = new Uint8Array(src.length);
    copy.set(src);
    if (tag === 'head' && copy.length >= 12) {
      copy[8] = 0;
      copy[9] = 0;
      copy[10] = 0;
      copy[11] = 0;
    }
    prepared.set(tag, copy);
    totalSize += (copy.length + 3) & ~3;
  }

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Offset table
  view.setUint32(0, sfntVersion, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, rangeShift, false);

  let dataOffset = 12 + numTables * 16;
  let headOffset = -1;

  for (let i = 0; i < numTables; i++) {
    const tag = tags[i];
    const data = prepared.get(tag);
    const checksum = calcTableChecksum(data);
    const dirOff = 12 + i * 16;

    out[dirOff] = tag.charCodeAt(0);
    out[dirOff + 1] = tag.charCodeAt(1);
    out[dirOff + 2] = tag.charCodeAt(2);
    out[dirOff + 3] = tag.charCodeAt(3);
    view.setUint32(dirOff + 4, checksum, false);
    view.setUint32(dirOff + 8, dataOffset, false);
    view.setUint32(dirOff + 12, data.length, false);

    out.set(data, dataOffset);
    if (tag === 'head') headOffset = dataOffset;
    dataOffset += (data.length + 3) & ~3;
  }

  if (headOffset >= 0) {
    const fontChecksum = calcTableChecksum(out);
    const adjustment = (CHECKSUM_MAGIC - fontChecksum) >>> 0;
    view.setUint32(headOffset + 8, adjustment, false);
  }

  return out.buffer;
}

export function spliceTables(arrayBuffer, extraTables) {
  const { sfntVersion, tables } = parseSfnt(arrayBuffer);
  for (const [tag, data] of Object.entries(extraTables)) {
    tables.set(tag, data instanceof Uint8Array ? data : new Uint8Array(data));
  }
  return buildSfnt(sfntVersion, tables);
}
