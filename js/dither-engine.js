/**
 * Vector outline dithering & front-letter stroke transforms using PathKit (Skia PathOps WASM).
 * Works in both browser Web Workers and Node.js.
 *
 * All dithering methods support smooth 0%..100% ink coverage.
 */

export const DITHER_METHODS = {
  bayer2x2: {
    id: 'bayer2x2',
    label: 'Bayer 2×2 Ordered (Classic)',
    description: 'Classic 2×2 checkerboard (exact at 25/50/75%, smooth in between).',
  },
  bayer4x4: {
    id: 'bayer4x4',
    label: 'Bayer 4×4 Ordered',
    description: '16-level ordered pixel matrix for finer tonal steps.',
  },
  halftone_dots: {
    id: 'halftone_dots',
    label: 'Halftone Dots (45°)',
    description: 'Print-style 45°-rotated circular dot screen.',
  },
  halftone_diamond: {
    id: 'halftone_diamond',
    label: 'Halftone Diamonds (45°)',
    description: '45°-rotated diamond screen — crisp geometry & compact file size.',
  },
  hatch_diag: {
    id: 'hatch_diag',
    label: 'Diagonal Hatching (45°)',
    description: 'Parallel 45° stripes that preserve thin vertical letter stems.',
  },
  hatch_horiz: {
    id: 'hatch_horiz',
    label: 'Horizontal Line Screen',
    description: 'Classic engraving-style horizontal stripes with tiny file size.',
  },
  crosshatch: {
    id: 'crosshatch',
    label: 'Cross-Hatch (45° + 135°)',
    description: 'Woven diagonal cross-hatching for even gray texture.',
  },
  blue_noise: {
    id: 'blue_noise',
    label: 'Blue-Noise Stipple',
    description: 'Evenly-spaced organic stipple dots with no repeating grid.',
  },
  contour_inline: {
    id: 'contour_inline',
    label: 'Contour / Inline (Stroke-Aware)',
    description: 'Hollows the interior while keeping the outer letter silhouette crisp.',
  },
};

// Precomputed tileable blue-noise / Poisson-disk points in [0, 1) x [0, 1) (16 well-spaced points)
const BLUE_NOISE_TILE = [
  [0.08, 0.14], [0.34, 0.09], [0.61, 0.16], [0.87, 0.11],
  [0.19, 0.38], [0.47, 0.33], [0.74, 0.41], [0.95, 0.35],
  [0.06, 0.63], [0.31, 0.59], [0.58, 0.66], [0.83, 0.61],
  [0.17, 0.87], [0.44, 0.84], [0.71, 0.91], [0.93, 0.85],
];

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/**
 * Convert an opentype.js Path (in font coordinates) to a PathKit SkPath.
 */
export function opentypePathToSkPath(PK, otPath, dx = 0, dy = 0) {
  const sk = PK.NewPath();
  for (const cmd of otPath.commands) {
    switch (cmd.type) {
      case 'M':
        sk.moveTo(cmd.x + dx, cmd.y + dy);
        break;
      case 'L':
        sk.lineTo(cmd.x + dx, cmd.y + dy);
        break;
      case 'Q':
        sk.quadTo(cmd.x1 + dx, cmd.y1 + dy, cmd.x + dx, cmd.y + dy);
        break;
      case 'C':
        sk.cubicTo(cmd.x1 + dx, cmd.y1 + dy, cmd.x2 + dx, cmd.y2 + dy, cmd.x + dx, cmd.y + dy);
        break;
      case 'Z':
        sk.close();
        break;
    }
  }
  sk.simplify();
  return sk;
}

function sampleContourPoly(contour) {
  const pts = [];
  let x = contour.startX;
  let y = contour.startY;
  pts.push([x, y]);
  for (const seg of contour.segs) {
    if (seg.type === 'L') {
      x = seg.x;
      y = seg.y;
      pts.push([x, y]);
    } else if (seg.type === 'C') {
      const x0 = x, y0 = y;
      for (let k = 1; k <= 4; k++) {
        const t = k / 4;
        const mt = 1 - t;
        const px = mt * mt * mt * x0 + 3 * mt * mt * t * seg.x1 + 3 * mt * t * t * seg.x2 + t * t * t * seg.x;
        const py = mt * mt * mt * y0 + 3 * mt * mt * t * seg.y1 + 3 * mt * t * t * seg.y2 + t * t * t * seg.y;
        pts.push([px, py]);
      }
      x = seg.x;
      y = seg.y;
    }
  }
  return pts;
}

function signedArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function reverseContour(contour) {
  const revSegs = [];
  let endX = contour.startX;
  let endY = contour.startY;
  const starts = [];
  for (const seg of contour.segs) {
    starts.push([endX, endY]);
    endX = seg.x;
    endY = seg.y;
  }
  const newStartX = endX;
  const newStartY = endY;
  for (let i = contour.segs.length - 1; i >= 0; i--) {
    const seg = contour.segs[i];
    const [px, py] = starts[i];
    if (seg.type === 'L') {
      revSegs.push({ type: 'L', x: px, y: py });
    } else if (seg.type === 'C') {
      revSegs.push({ type: 'C', x1: seg.x2, y1: seg.y2, x2: seg.x1, y2: seg.y1, x: px, y: py });
    }
  }
  return { startX: newStartX, startY: newStartY, segs: revSegs };
}

/**
 * Convert a PathKit SkPath back into an opentype.js Path (cubic-only for CFF,
 * rounded to integer font units, with proper non-zero WINDING orientation:
 * even nesting depth = CCW outer solid, odd nesting depth = CW inner hole).
 */
export function skPathToOpentypePath(PK, skPath, PathClass) {
  const cmds = skPath.toCmds();
  const contours = [];
  let cur = null;
  let cx = 0;
  let cy = 0;

  for (const c of cmds) {
    const verb = c[0];
    if (verb === PK.MOVE_VERB) {
      if (cur && cur.segs.length) contours.push(cur);
      cx = c[1];
      cy = c[2];
      cur = { startX: cx, startY: cy, segs: [] };
    } else if (verb === PK.LINE_VERB && cur) {
      cx = c[1];
      cy = c[2];
      cur.segs.push({ type: 'L', x: cx, y: cy });
    } else if ((verb === PK.QUAD_VERB || verb === PK.CONIC_VERB) && cur) {
      const qx = c[1], qy = c[2], ex = c[3], ey = c[4];
      const x1 = cx + (2 / 3) * (qx - cx);
      const y1 = cy + (2 / 3) * (qy - cy);
      const x2 = ex + (2 / 3) * (qx - ex);
      const y2 = ey + (2 / 3) * (qy - ey);
      cur.segs.push({ type: 'C', x1, y1, x2, y2, x: ex, y: ey });
      cx = ex;
      cy = ey;
    } else if (verb === PK.CUBIC_VERB && cur) {
      cur.segs.push({ type: 'C', x1: c[1], y1: c[2], x2: c[3], y2: c[4], x: c[5], y: c[6] });
      cx = c[5];
      cy = c[6];
    } else if (verb === PK.CLOSE_VERB && cur) {
      if (Math.hypot(cx - cur.startX, cy - cur.startY) > 0.5) {
        cur.segs.push({ type: 'L', x: cur.startX, y: cur.startY });
      }
      if (cur.segs.length) contours.push(cur);
      cur = null;
    }
  }
  if (cur && cur.segs.length) contours.push(cur);

  const meta = contours.map((ct) => {
    const pts = sampleContourPoly(ct);
    const area = signedArea(pts);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of pts) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    return { ct, pts, area, absArea: Math.abs(area), minX, minY, maxX, maxY };
  });

  const out = new PathClass();
  for (let i = 0; i < meta.length; i++) {
    const m = meta[i];
    if (m.absArea < 1) continue;
    let bestPt = m.pts[0];
    let bestLen = -1;
    for (let k = 0; k < m.pts.length - 1; k++) {
      const len = Math.hypot(m.pts[k + 1][0] - m.pts[k][0], m.pts[k + 1][1] - m.pts[k][1]);
      if (len > bestLen) {
        bestLen = len;
        bestPt = [(m.pts[k][0] + m.pts[k + 1][0]) * 0.5, (m.pts[k][1] + m.pts[k + 1][1]) * 0.5];
      }
    }
    let depth = 0;
    for (let j = 0; j < meta.length; j++) {
      if (i === j || meta[j].absArea <= m.absArea) continue;
      if (
        bestPt[0] >= meta[j].minX && bestPt[0] <= meta[j].maxX &&
        bestPt[1] >= meta[j].minY && bestPt[1] <= meta[j].maxY &&
        pointInPoly(bestPt[0], bestPt[1], meta[j].pts)
      ) {
        depth++;
      }
    }
    const wantPositive = depth % 2 === 0;
    const finalCt = (m.area > 0) === wantPositive ? m.ct : reverseContour(m.ct);

    out.moveTo(Math.round(finalCt.startX), Math.round(finalCt.startY));
    for (const seg of finalCt.segs) {
      if (seg.type === 'L') {
        out.lineTo(Math.round(seg.x), Math.round(seg.y));
      } else if (seg.type === 'C') {
        out.curveTo(
          Math.round(seg.x1), Math.round(seg.y1),
          Math.round(seg.x2), Math.round(seg.y2),
          Math.round(seg.x), Math.round(seg.y)
        );
      }
    }
    out.close();
  }
  return out;
}

function addRect(path, x, y, w, h) {
  path.moveTo(x, y);
  path.lineTo(x + w, y);
  path.lineTo(x + w, y + h);
  path.lineTo(x, y + h);
  path.close();
}

function addDiamond(path, cx, cy, halfDiag) {
  path.moveTo(cx, cy - halfDiag);
  path.lineTo(cx + halfDiag, cy);
  path.lineTo(cx, cy + halfDiag);
  path.lineTo(cx - halfDiag, cy);
  path.close();
}

// 4-cubic circle approximation (exact to <0.02% radius error, clean CFF curves)
function addCircle(path, cx, cy, r) {
  const k = r * 0.55228475;
  path.moveTo(cx + r, cy);
  path.cubicTo(cx + r, cy + k, cx + k, cy + r, cx, cy + r);
  path.cubicTo(cx - k, cy + r, cx - r, cy + k, cx - r, cy);
  path.cubicTo(cx - r, cy - k, cx - k, cy - r, cx, cy - r);
  path.cubicTo(cx + k, cy - r, cx + r, cy - k, cx + r, cy);
  path.close();
}

function buildBayer2x2Mask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  const r0 = Math.floor(bounds.fTop / cell);
  const r1 = Math.ceil(bounds.fBottom / cell);
  const c0 = Math.floor(bounds.fLeft / cell);
  const c1 = Math.ceil(bounds.fRight / cell);
  const ranks = [
    [0, 2],
    [3, 1],
  ];

  if (coverage === 25 || coverage === 50 || coverage === 75) {
    const op = coverage === 75 ? PK.PathOp.DIFFERENCE : PK.PathOp.INTERSECT;
    for (let row = r0; row < r1; row++) {
      const rm = ((row % 2) + 2) % 2;
      const y = row * cell;
      for (let col = c0; col < c1; col++) {
        const cm = ((col % 2) + 2) % 2;
        const emit =
          coverage === 50
            ? (rm + cm) % 2 === 0
            : coverage === 25
            ? ranks[rm][cm] === 0
            : ranks[rm][cm] === 3;
        if (emit) addRect(mask, col * cell, y, cell, cell);
      }
    }
    return { mask, op };
  }

  const isLight = coverage < 50;
  const op = isLight ? PK.PathOp.INTERSECT : PK.PathOp.DIFFERENCE;
  const fracInHalf = isLight ? coverage / 50 : (100 - coverage) / 50;
  const side = Math.max(1, cell * Math.sqrt(Math.max(0.01, Math.min(1, fracInHalf))));
  const pad = (cell - side) * 0.5;

  for (let row = r0; row < r1; row++) {
    const rm = ((row % 2) + 2) % 2;
    const y = row * cell + pad;
    for (let col = c0; col < c1; col++) {
      const cm = ((col % 2) + 2) % 2;
      const isChecker = (rm + cm) % 2 === 0;
      if (isLight ? isChecker : !isChecker) {
        addRect(mask, col * cell + pad, y, side, side);
      }
    }
  }
  return { mask, op };
}

function buildBayer4x4Mask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  // Slightly smaller sub-cell so 4x4 macro-tile doesn't look overly chunky
  const sub = Math.max(4, Math.round(cell * 0.75));
  const r0 = Math.floor(bounds.fTop / sub);
  const r1 = Math.ceil(bounds.fBottom / sub);
  const c0 = Math.floor(bounds.fLeft / sub);
  const c1 = Math.ceil(bounds.fRight / sub);

  // Number of filled cells out of 16 (continuous threshold)
  const level = (coverage / 100) * 16;
  const isLight = coverage <= 50;
  const op = isLight ? PK.PathOp.INTERSECT : PK.PathOp.DIFFERENCE;

  for (let row = r0; row < r1; row++) {
    const rm = ((row % 4) + 4) % 4;
    const y = row * sub;
    for (let col = c0; col < c1; col++) {
      const cm = ((col % 4) + 4) % 4;
      const rank = BAYER_4X4[rm][cm]; // 0..15
      if (isLight) {
        if (rank < level) {
          const frac = Math.min(1, level - rank);
          const side = Math.max(1, sub * Math.sqrt(frac));
          const pad = (sub - side) * 0.5;
          addRect(mask, col * sub + pad, y + pad, side, side);
        }
      } else {
        // Subtract cells with rank >= level
        if (rank >= level) {
          const frac = Math.min(1, rank + 1 - level);
          const side = Math.max(1, sub * Math.sqrt(frac));
          const pad = (sub - side) * 0.5;
          addRect(mask, col * sub + pad, y + pad, side, side);
        }
      }
    }
  }
  mask.simplify();
  return { mask, op };
}

function buildHalftoneScreenMask(PK, bounds, cell, coverage, shape = 'dot') {
  const mask = PK.NewPath();
  // 45-degree staggered lattice with spacing S = cell * sqrt(2)
  const spacing = cell * 1.41421356;
  const halfStep = spacing * 0.5;
  const cellArea = spacing * halfStep; // area per dot in staggered 45-deg grid

  const isLight = coverage <= 50;
  const op = isLight ? PK.PathOp.INTERSECT : PK.PathOp.DIFFERENCE;
  const targetFrac = isLight ? coverage / 100 : (100 - coverage) / 100;
  const targetArea = targetFrac * cellArea;

  const r0 = Math.floor(bounds.fTop / halfStep) - 1;
  const r1 = Math.ceil(bounds.fBottom / halfStep) + 1;
  const c0 = Math.floor(bounds.fLeft / spacing) - 1;
  const c1 = Math.ceil(bounds.fRight / spacing) + 1;

  if (shape === 'dot') {
    const radius = Math.max(1, Math.sqrt(targetArea / Math.PI));
    for (let row = r0; row <= r1; row++) {
      const y = row * halfStep;
      const xShift = (((row % 2) + 2) % 2) * halfStep;
      for (let col = c0; col <= c1; col++) {
        addCircle(mask, col * spacing + xShift, y, radius);
      }
    }
  } else {
    // Diamond area = 2 * halfDiag^2
    const halfDiag = Math.max(1, Math.sqrt(targetArea * 0.5));
    for (let row = r0; row <= r1; row++) {
      const y = row * halfStep;
      const xShift = (((row % 2) + 2) % 2) * halfStep;
      for (let col = c0; col <= c1; col++) {
        addDiamond(mask, col * spacing + xShift, y, halfDiag);
      }
    }
  }
  return { mask, op };
}

function buildHorizontalHatchMask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  const pitch = cell * 1.25;
  const stripeH = Math.max(1, pitch * (coverage / 100));
  const x0 = bounds.fLeft - pitch;
  const w = bounds.fRight - bounds.fLeft + pitch * 2;
  const r0 = Math.floor(bounds.fTop / pitch) - 1;
  const r1 = Math.ceil(bounds.fBottom / pitch) + 1;
  for (let r = r0; r <= r1; r++) {
    addRect(mask, x0, r * pitch, w, stripeH);
  }
  return { mask, op: PK.PathOp.INTERSECT };
}

function addDiagonalStripes(mask, bounds, pitch, stripeW, sign = 1) {
  // Stripes along direction (1, sign) with perpendicular normal (-sign, 1) / sqrt(2)
  const invSqrt2 = Math.SQRT1_2;
  const nx = -sign * invSqrt2;
  const ny = invSqrt2;
  const dx = invSqrt2;
  const dy = sign * invSqrt2;

  // Project bounding box corners onto normal and tangent
  const corners = [
    [bounds.fLeft, bounds.fTop],
    [bounds.fRight, bounds.fTop],
    [bounds.fRight, bounds.fBottom],
    [bounds.fLeft, bounds.fBottom],
  ];
  let minN = Infinity, maxN = -Infinity, minT = Infinity, maxT = -Infinity;
  for (const [cx, cy] of corners) {
    const pn = cx * nx + cy * ny;
    const pt = cx * dx + cy * dy;
    if (pn < minN) minN = pn;
    if (pn > maxN) maxN = pn;
    if (pt < minT) minT = pt;
    if (pt > maxT) maxT = pt;
  }
  const padT = pitch * 2;
  const t0 = minT - padT;
  const t1 = maxT + padT;
  const k0 = Math.floor(minN / pitch) - 1;
  const k1 = Math.ceil(maxN / pitch) + 1;

  for (let k = k0; k <= k1; k++) {
    const n0 = k * pitch;
    const n1 = n0 + stripeW;
    const p1x = t0 * dx + n0 * nx, p1y = t0 * dy + n0 * ny;
    const p2x = t1 * dx + n0 * nx, p2y = t1 * dy + n0 * ny;
    const p3x = t1 * dx + n1 * nx, p3y = t1 * dy + n1 * ny;
    const p4x = t0 * dx + n1 * nx, p4y = t0 * dy + n1 * ny;
    mask.moveTo(p1x, p1y);
    mask.lineTo(p2x, p2y);
    mask.lineTo(p3x, p3y);
    mask.lineTo(p4x, p4y);
    mask.close();
  }
}

function buildDiagonalHatchMask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  const pitch = cell * 1.25;
  const stripeW = Math.max(1, pitch * (coverage / 100));
  addDiagonalStripes(mask, bounds, pitch, stripeW, 1);
  return { mask, op: PK.PathOp.INTERSECT };
}

function buildCrossHatchMask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  const pitch = cell * 1.6;
  // Two orthogonal stripe sets of fraction f cover 1 - (1 - f)^2 = coverage/100
  const frac = 1 - Math.sqrt(Math.max(0, 1 - coverage / 100));
  const stripeW = Math.max(1, pitch * frac);
  addDiagonalStripes(mask, bounds, pitch, stripeW, 1);
  addDiagonalStripes(mask, bounds, pitch, stripeW, -1);
  mask.simplify();
  return { mask, op: PK.PathOp.INTERSECT };
}

function buildBlueNoiseMask(PK, bounds, cell, coverage) {
  const mask = PK.NewPath();
  // Macro-tile holds 16 well-spaced points -> tile side = 4 * cell
  const tile = cell * 4;
  const areaPerPoint = (tile * tile) / BLUE_NOISE_TILE.length;
  const isLight = coverage <= 50;
  const op = isLight ? PK.PathOp.INTERSECT : PK.PathOp.DIFFERENCE;
  const targetFrac = isLight ? coverage / 100 : (100 - coverage) / 100;
  const radius = Math.max(1, Math.sqrt((targetFrac * areaPerPoint) / Math.PI));

  const tx0 = Math.floor(bounds.fLeft / tile) - 1;
  const tx1 = Math.ceil(bounds.fRight / tile) + 1;
  const ty0 = Math.floor(bounds.fTop / tile) - 1;
  const ty1 = Math.ceil(bounds.fBottom / tile) + 1;

  for (let ty = ty0; ty <= ty1; ty++) {
    const oy = ty * tile;
    for (let tx = tx0; tx <= tx1; tx++) {
      const ox = tx * tile;
      for (const [px, py] of BLUE_NOISE_TILE) {
        addCircle(mask, ox + px * tile, oy + py * tile, radius);
      }
    }
  }
  return { mask, op };
}

/**
 * Contour / Inline (Stroke-Aware): keeps an outer wall of thickness proportional to coverage,
 * hollowing out the center so thin stems stay legible at small sizes.
 */
function applyContourInline(PK, skGlyph, cell, coverage) {
  // Max wall thickness is roughly 1.3 * cell (solid at 100%, crisp hairline at 10%)
  const wall = Math.max(2, cell * 1.15 * (coverage / 100));
  const border = skGlyph.copy().stroke({
    width: wall * 2,
    cap: PK.StrokeCap.ROUND,
    join: PK.StrokeJoin.ROUND,
    miter_limit: 4,
  });
  if (!border) return skGlyph.copy();
  const result = PK.MakeFromOp(skGlyph, border, PK.PathOp.INTERSECT);
  border.delete();
  return result || skGlyph.copy();
}

/**
 * Apply vector dithering to an opentype.js Path.
 * @param {object} PK - Initialized PathKit instance
 * @param {object} otPath - opentype.Path
 * @param {Function} PathClass - opentype.Path constructor
 * @param {object} opts - { method, coverage, cellUnits }
 */
/** Flatten a PathKit path into closed polygons (curves sampled), straight from its verbs: no simplify. */
function skPathPolygons(PK, sk) {
  const polys = [];
  let cur = null;
  let cx = 0, cy = 0;
  const to = (x, y) => { cur.push(x, y); cx = x; cy = y; };
  for (const c of sk.toCmds()) {
    const v = c[0];
    if (v === PK.MOVE_VERB) { cur = [c[1], c[2]]; polys.push(cur); cx = c[1]; cy = c[2]; }
    else if (!cur) continue;
    else if (v === PK.LINE_VERB) to(c[1], c[2]);
    else if (v === PK.QUAD_VERB) {
      const x0 = cx, y0 = cy;
      for (let i = 1; i <= 6; i++) { const t = i / 6, m = 1 - t; to(m * m * x0 + 2 * m * t * c[1] + t * t * c[3], m * m * y0 + 2 * m * t * c[2] + t * t * c[4]); }
    } else if (v === PK.CUBIC_VERB) {
      const x0 = cx, y0 = cy;
      for (let i = 1; i <= 8; i++) { const t = i / 8, m = 1 - t; to(m * m * m * x0 + 3 * m * m * t * c[1] + 3 * m * t * t * c[3] + t * t * t * c[5], m * m * m * y0 + 3 * m * m * t * c[2] + 3 * m * t * t * c[4] + t * t * t * c[6]); }
    } else if (v === PK.CONIC_VERB) to(c[3], c[4]);
  }
  return polys;
}

/**
 * Filled area of a PathKit path by scanline integration over the flattened outline. Deliberately avoids Skia's
 * simplify/ops, which can misfire on the same inputs we are checking.
 *   rule 'evenodd' — how skPathToOpentypePath reads raw op output (it re-orients contours by nesting depth)
 *   rule 'nonzero' — how a font rasterizer fills the final glyph outline
 */
export function skPathFillArea(PK, sk, lines = 160, rule = 'evenodd') {
  const b = sk.getBounds();
  const h = b.fBottom - b.fTop;
  if (!(h > 0) || !(b.fRight > b.fLeft)) return 0;
  const edges = [];
  for (const poly of skPathPolygons(PK, sk)) {
    const n = poly.length / 2;
    for (let i = 0; i < n; i++) {
      const x1 = poly[2 * i], y1 = poly[2 * i + 1];
      const j = (i + 1) % n;
      const x2 = poly[2 * j], y2 = poly[2 * j + 1];
      if (y1 !== y2) edges.push(x1, y1, x2, y2);
    }
  }
  const step = h / lines;
  const phase = step * 0.0137; // tiny offset keeps scanlines off lattice rows
  // Bucket each edge into the scanlines it crosses, so every edge is visited only where it matters.
  const buckets = Array.from({ length: lines }, () => []);
  for (let e = 0; e < edges.length; e += 4) {
    const lo = Math.min(edges[e + 1], edges[e + 3]);
    const hi = Math.max(edges[e + 1], edges[e + 3]);
    const k0 = Math.max(0, Math.ceil((lo - b.fTop - phase) / step - 0.5));
    const k1 = Math.min(lines - 1, Math.floor((hi - b.fTop - phase) / step - 0.5));
    for (let k = k0; k <= k1; k++) buckets[k].push(e);
  }
  let area = 0;
  const xs = [];
  const order = [];
  for (let k = 0; k < lines; k++) {
    const y = b.fTop + (k + 0.5) * step + phase;
    xs.length = 0;
    for (const e of buckets[k]) {
      const y1 = edges[e + 1], y2 = edges[e + 3];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        const x1 = edges[e], x2 = edges[e + 2];
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1), y2 > y1 ? 1 : -1);
      }
    }
    order.length = 0;
    for (let i = 0; i < xs.length; i += 2) order.push(i);
    order.sort((p, q) => xs[p] - xs[q]);
    let wind = 0;
    for (let i = 0; i < order.length; i++) {
      if (wind !== 0 && i > 0) area += (xs[order[i]] - xs[order[i - 1]]) * step;
      wind = rule === 'nonzero' ? wind + xs[order[i] + 1] : wind ^ 1;
    }
  }
  return area;
}

/**
 * Glyph ∘ mask boolean op, verified. Skia's path ops occasionally misfire when a glyph edge lines up exactly with
 * a mask edge (seen on CFF fonts such as Nimbus Sans: the 's' came back as solid-with-holes at 69% ink instead of
 * 50%). The ink ratio of a correct result tracks the coverage closely, so if it is far off, retry with the glyph
 * nudged by a fraction of a unit (and the result moved back) and keep the closest result.
 */
const NUDGES = [[0.5, 0.5], [1, 0], [0.13, 0.07], [0.31, 0.77], [0.71, 0.23]];
function opWithCoverageCheck(PK, skGlyph, maskObj, coverage, makeGlyph) {
  let result = PK.MakeFromOp(skGlyph, maskObj.mask, maskObj.op);
  const glyphArea = skPathFillArea(PK, skGlyph);
  if (glyphArea < 1) return result;
  const target = coverage / 100;
  const errOf = (p) => (p ? Math.abs(skPathFillArea(PK, p) / glyphArea - target) : Infinity);
  let bestErr = errOf(result);
  if (bestErr <= 0.12) return result;
  for (const [dx, dy] of NUDGES) {
    const moved = makeGlyph(dx, dy);
    const r = PK.MakeFromOp(moved, maskObj.mask, maskObj.op);
    moved.delete();
    if (!r) continue;
    r.transform(1, 0, -dx, 0, 1, -dy, 0, 0, 1);
    const err = errOf(r);
    if (err < bestErr) {
      if (result) result.delete();
      result = r;
      bestErr = err;
      if (err <= 0.12) break;
    } else {
      r.delete();
    }
  }
  return result;
}

export function ditherGlyphPath(PK, otPath, PathClass, opts = {}) {
  if (!otPath || !otPath.commands || otPath.commands.length === 0) {
    return new PathClass();
  }
  const method = opts.method || 'bayer2x2';
  const coverage = opts.coverage ?? 50;
  const cell = Math.max(4, Math.round(opts.cellUnits || 32));

  if (coverage >= 100) return otPath;
  if (coverage <= 0) return new PathClass();

  const skGlyph = opentypePathToSkPath(PK, otPath);
  const bounds = skGlyph.getBounds();
  if (bounds.fRight <= bounds.fLeft || bounds.fBottom <= bounds.fTop) {
    skGlyph.delete();
    return new PathClass();
  }

  let result;
  if (method === 'contour_inline') {
    result = applyContourInline(PK, skGlyph, cell, coverage);
    skGlyph.delete();
  } else {
    let maskObj;
    switch (method) {
      case 'bayer4x4':
        maskObj = buildBayer4x4Mask(PK, bounds, cell, coverage);
        break;
      case 'halftone_dots':
        maskObj = buildHalftoneScreenMask(PK, bounds, cell, coverage, 'dot');
        break;
      case 'halftone_diamond':
        maskObj = buildHalftoneScreenMask(PK, bounds, cell, coverage, 'diamond');
        break;
      case 'hatch_diag':
        maskObj = buildDiagonalHatchMask(PK, bounds, cell, coverage);
        break;
      case 'hatch_horiz':
        maskObj = buildHorizontalHatchMask(PK, bounds, cell, coverage);
        break;
      case 'crosshatch':
        maskObj = buildCrossHatchMask(PK, bounds, cell, coverage);
        break;
      case 'blue_noise':
        maskObj = buildBlueNoiseMask(PK, bounds, cell, coverage);
        break;
      case 'bayer2x2':
      default:
        maskObj = buildBayer2x2Mask(PK, bounds, cell, coverage);
        break;
    }
    result = opWithCoverageCheck(PK, skGlyph, maskObj, coverage, (dx, dy) => opentypePathToSkPath(PK, otPath, dx, dy));
    skGlyph.delete();
    maskObj.mask.delete();
  }

  if (!result) return otPath;
  const outPath = skPathToOpentypePath(PK, result, PathClass);
  result.delete();
  return outPath;
}

/**
 * Transform a front-letter glyph outline:
 *   - 'original': unchanged
 *   - 'lightfront': erode edges inward by `amountUnits`
 *   - 'bold_synth': expand edges outward by `amountUnits` (for single-static-font uploads)
 */
export function transformFrontPath(PK, otPath, PathClass, style = 'original', amountUnits = 0) {
  if (style === 'original' || !amountUnits || !otPath || !otPath.commands.length) {
    return otPath;
  }
  const skGlyph = opentypePathToSkPath(PK, otPath);
  const border = skGlyph.copy().stroke({
    width: Math.abs(amountUnits) * 2,
    cap: PK.StrokeCap.ROUND,
    join: PK.StrokeJoin.ROUND,
    miter_limit: 4,
  });

  if (!border) {
    skGlyph.delete();
    return otPath;
  }

  const op = style === 'lightfront' ? PK.PathOp.DIFFERENCE : PK.PathOp.UNION;
  const result = PK.MakeFromOp(skGlyph, border, op);
  skGlyph.delete();
  border.delete();

  if (!result) return otPath;
  const outPath = skPathToOpentypePath(PK, result, PathClass);
  result.delete();
  return outPath;
}
