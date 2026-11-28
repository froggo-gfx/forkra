import { VarPackedPath } from "./var-path.js";
import { insetRect, rectFromPoints, sectRect, unionRect } from "./rectangle.ts";

export function solveCubicBezier(p1, p2, p3, p4, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;

  const r_x =
    p1[0] * mt2 * mt + 3 * p2[0] * mt2 * t + 3 * p3[0] * mt * t2 + p4[0] * t2 * t;
  const r_y =
    p1[1] * mt2 * mt + 3 * p2[1] * mt2 * t + 3 * p3[1] * mt * t2 + p4[1] * t2 * t;

  const r1_x =
    (p2[0] - p1[0]) * mt2 + 2 * (p3[0] - p2[0]) * mt * t + (p4[0] - p3[0]) * t2;
  const r1_y =
    (p2[1] - p1[1]) * mt2 + 2 * (p3[1] - p2[1]) * mt * t + (p4[1] - p3[1]) * t2;
  const r1 = [r1_x * 3, r1_y * 3];

  const r2_x = (p3[0] - 2 * p2[0] + p1[0]) * mt + (p4[0] - 2 * p3[0] + p2[0]) * t;
  const r2_y = (p3[1] - 2 * p2[1] + p1[1]) * mt + (p4[1] - 2 * p3[1] + p2[1]) * t;
  const r2 = [r2_x * 6, r2_y * 6];

  return { r: [r_x, r_y], r1: r1, r2: r2 };
}

export function solveQuadraticBezier(p1, p2, p3, t) {
  const mt = 1 - t;

  const r_x = p1[0] * mt * mt + 2 * p2[0] * mt * t + p3[0] * t * t;
  const r_y = p1[1] * mt * mt + 2 * p2[1] * mt * t + p3[1] * t * t;

  const r1_x = 2 * (p2[0] - p1[0]) * mt + 2 * (p3[0] - p2[0]) * t;
  const r1_y = 2 * (p2[1] - p1[1]) * mt + 2 * (p3[1] - p2[1]) * t;
  const r1 = [r1_x * 2, r1_y * 2];

  const r2_x = 2 * (p1[0] - 2 * p2[0] + p3[0]);
  const r2_y = 2 * (p1[1] - 2 * p2[1] + p3[1]);
  const r2 = [r2_x * 2, r2_y * 2];

  return { r: [r_x, r_y], r1: r1, r2: r2 };
}

// Returns the absolute value; take Math.sign(...) for a signed height.
export function solveCubicBezierCurvature(r1, r2) {
  const dx = r1[0],
    dy = r1[1];
  const d2x = r2[0],
    d2y = r2[1];
  const cross = dx * d2y - dy * d2x;
  const mag_r1_sq = dx * dx + dy * dy;
  if (mag_r1_sq === 0) {
    return 0;
  }
  const mag_r1 = Math.sqrt(mag_r1_sq);
  // curvature = |r' x r''| / |r'|^3
  return Math.abs(cross) / (mag_r1 * mag_r1 * mag_r1);
}

export function solveQuadraticBezierCurvature(r1, r2) {
  const dx = r1[0],
    dy = r1[1];
  const d2x = r2[0],
    d2y = r2[1];
  const cross = dx * d2y - dy * d2x;
  const mag_r1_sq = dx * dx + dy * dy;
  if (mag_r1_sq === 0) {
    return 0;
  }
  const mag_r1 = Math.sqrt(mag_r1_sq);
  return Math.abs(cross) / (mag_r1 * mag_r1 * mag_r1);
}

export function calculateCurvatureForSegment(p1, p2, p3, p4, steps = 20) {
  const curvs = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const { r1, r2 } = solveCubicBezier(p1, p2, p3, p4, t);
    const k = solveCubicBezierCurvature(r1, r2);
    curvs.push({ t, curvature: k });
  }
  return curvs;
}

export function calculateCurvatureForQuadraticSegment(p1, p2, p3, steps = 20) {
  const curvs = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const { r1, r2 } = solveQuadraticBezier(p1, p2, p3, t);
    const k = solveQuadraticBezierCurvature(r1, r2);
    curvs.push({ t, curvature: k });
  }
  return curvs;
}

const _rgbOfHex = new Map();

function _hexToRgb(hex) {
  let rgb = _rgbOfHex.get(hex);
  if (!rgb) {
    const h = (hex || "#000000").replace("#", "");
    rgb = [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
    _rgbOfHex.set(hex, rgb);
  }
  return rgb;
}

function interpolateColor(color1, color2, t) {
  const a = _hexToRgb(color1);
  const b = _hexToRgb(color2);
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgba(${r}, ${g}, ${bl}, 1)`;
}

const COLOR_STEPS = 32;

// Maps a turn (curvature times local length, radians) to a colour, geometrically from flatTurn to tightTurn, clamped.
// Turns are scale-free, so colours do not change with size.
export function curvatureToColor(
  normalizedCurvature,
  flatTurn,
  tightTurn,
  colorStops = ["#8b939c", "#f29400", "#e3004f"]
) {
  if (!Array.isArray(colorStops) || colorStops.length === 0) {
    return "rgba(0,0,0,1)";
  }
  if (colorStops.length === 1) {
    return interpolateColor(colorStops[0], colorStops[0], 0);
  }

  const flat = Math.max(1e-9, flatTurn);
  const tight = Math.max(1e-9, tightTurn);
  const turn = Math.max(0, normalizedCurvature);

  let t = 0;
  if (tight > flat) {
    t = turn > 0 ? Math.log(turn / flat) / Math.log(tight / flat) : 0;
  } else {
    t = turn >= flat ? 1 : 0;
  }
  t = Math.round(Math.max(0, Math.min(1, t)) * COLOR_STEPS) / COLOR_STEPS;

  const segments = colorStops.length - 1;
  const segIndex = Math.min(Math.floor(t * segments), segments - 1);
  const localT = t * segments - segIndex;
  return interpolateColor(colorStops[segIndex], colorStops[segIndex + 1], localT);
}

export function calculateSegmentBudget(
  numCurves,
  zoomFactor,
  baseSegments = 600,
  minSegmentsPerCurve = 8
) {
  const zoomAdjustedBudget = Math.ceil(baseSegments * Math.sqrt(zoomFactor));

  const stepsPerSegment = Math.max(
    Math.floor(zoomAdjustedBudget / Math.max(numCurves, 1)),
    minSegmentsPerCurve
  );

  return stepsPerSegment;
}

// True arc length by the midpoint rule, for the normalizer (the step budget uses the control-polygon estimate).
export function segmentArcLength(kind, pts, steps = 32) {
  let length = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const { r1 } =
      kind === "cubic" ? solveCubicBezier(...pts, t) : solveQuadraticBezier(...pts, t);
    length += Math.hypot(r1[0], r1[1]) / steps;
  }
  return length;
}

export function estimateCurveLength(p1, p2, p3, p4 = null) {
  if (p4) {
    return (
      Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
      Math.hypot(p3[0] - p2[0], p3[1] - p2[1]) +
      Math.hypot(p4[0] - p3[0], p4[1] - p3[1])
    );
  } else {
    return (
      Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
      Math.hypot(p3[0] - p2[0], p3[1] - p2[1])
    );
  }
}

export function adjustStepsForCurve(
  baseSteps,
  curveLength,
  averageLength,
  maxAdjustment = 2.0
) {
  if (averageLength === 0) return baseSteps;

  const ratio = curveLength / averageLength;
  const adjustment = Math.min(Math.max(ratio, 1.0 / maxAdjustment), maxAdjustment);

  return Math.max(Math.floor(baseSteps * adjustment), 3);
}

export function countCurveSegments(path) {
  let count = 0;

  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    const contour = path.getContour(contourIndex);
    const startPoint = path.getAbsolutePointIndex(contourIndex, 0);
    const numPoints = contour.pointTypes.length;

    for (let i = 0; i < numPoints; i++) {
      const pointIndex = startPoint + i;
      const pointType = path.pointTypes[pointIndex];

      if ((pointType & VarPackedPath.POINT_TYPE_MASK) !== VarPackedPath.ON_CURVE) {
        continue;
      }

      const next1 = path.getAbsolutePointIndex(contourIndex, (i + 1) % numPoints);
      const next2 = path.getAbsolutePointIndex(contourIndex, (i + 2) % numPoints);
      const next3 = path.getAbsolutePointIndex(contourIndex, (i + 3) % numPoints);

      const t1 = path.pointTypes[next1];
      const t2 = path.pointTypes[next2];
      const t3 = path.pointTypes[next3];

      const isCubic =
        (t1 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_CUBIC &&
        (t2 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_CUBIC &&
        (t3 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE;

      const isQuadratic =
        (t1 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_QUAD &&
        (t2 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE;

      if (isCubic || isQuadratic) {
        count++;
      }
    }
  }

  return count;
}

function _isOnCurve(t) {
  return (t & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE;
}

function _segmentKind(t1, t2, t3) {
  const isCubic =
    (t1 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_CUBIC &&
    (t2 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_CUBIC &&
    (t3 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE;
  const isQuadratic =
    (t1 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.OFF_CURVE_QUAD &&
    (t2 & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE;
  return { isCubic, isQuadratic };
}

const DEGREE = Math.PI / 180;

// Soft-clamps a fringe height (in peak heights). Below the anchor heights are unchanged; above, they approach the ceiling exponentially.
export function softCeilingRatio(ratio, ceiling) {
  // No room or an infinite ceiling: plain rule, so the anchor stays exact.
  if (!(ceiling > 1) || !Number.isFinite(ceiling) || ratio <= 1) {
    return ratio;
  }
  const room = ceiling - 1;
  return 1 + room * (1 - Math.exp(-(ratio - 1) / room));
}

// Rungs sqrt(2) apart so a zoom range shares one comb; rounded up so it is never too coarse.
export function speedPunkStepRung(steps) {
  let k = 4;
  while (Math.round(2 ** (k / 2)) < steps) {
    k++;
  }
  return Math.round(2 ** (k / 2));
}

const speedPunkCache = new WeakMap();
let speedPunkSegmentCache = null;
const SPEEDPUNK_RESULTS_PER_OWNER = 6;

// Cached per step rung until the owner changes. `variant` keys path-affecting settings; `holdRung` reuses the last comb while zooming.
export function cachedSpeedPunkSamples(
  owner,
  makePath,
  params = {},
  variant = "",
  { holdRung = false } = {}
) {
  let entry = speedPunkCache.get(owner);
  if (!entry || entry.variant !== variant) {
    const path = makePath();
    entry = {
      variant,
      path,
      curveCount: path?.numContours ? countCurveSegments(path) : 0,
      results: new Map(),
    };
    speedPunkCache.set(owner, entry);
  }
  if (!entry.curveCount) {
    return [];
  }
  const contourSegmentBudget = speedPunkStepRung(
    calculateSegmentBudget(
      1,
      params.zoomFactor ?? 1,
      params.baseSegmentBudget ?? 600,
      1
    )
  );
  // Divided by the magnification in the layer.
  // shortcut: a rung keeps the minimum of its first zoom (within sqrt(2)); revisit for contours with enough curves for it to matter.
  const { zoomFactor, baseSegmentBudget, minSegmentsPerCurve, ...rest } = params;
  const settingsKey = JSON.stringify(rest);
  if (holdRung && entry.lastSettingsKey === settingsKey) {
    return entry.lastSamples;
  }
  const key = JSON.stringify({ ...rest, contourSegmentBudget });
  let samples = entry.results.get(key);
  if (samples) {
    entry.results.delete(key);
  } else {
    samples = computeSpeedPunkSamples(
      entry.path,
      { ...params, contourSegmentBudget },
      (speedPunkSegmentCache ??= new SpeedPunkSegmentCache())
    );
    if (entry.results.size >= SPEEDPUNK_RESULTS_PER_OWNER) {
      entry.results.delete(entry.results.keys().next().value);
    }
  }
  entry.results.set(key, samples);
  entry.lastSettingsKey = settingsKey;
  entry.lastSamples = samples;
  return samples;
}

export function computeSpeedPunkSamples(path, params = {}, segmentCache = null) {
  const peakHeightGlyphUnits = params.peakHeightGlyphUnits ?? 24;
  // Turn that draws a fringe of exactly the peak height. A cubic quadrant turns 90 degrees.
  const referenceTurn = Math.max(1e-9, (params.referenceTurnDegrees ?? 90) * DEGREE);
  const colorFlatTurn = Math.max(1e-9, (params.colorFlatTurnDegrees ?? 30) * DEGREE);
  const colorTightTurn = Math.max(1e-9, (params.colorTightTurnDegrees ?? 120) * DEGREE);
  const sharpness = Math.max(0.1, params.sharpness ?? 1);
  // Ceiling in peak heights.
  const heightCeilingRatio = params.heightCeilingRatio ?? 2;
  const illustrationPosition = params.illustrationPosition ?? "outsideOfCurve";
  const colorStops = params.colorStops ?? ["#8b939c", "#f29400", "#e3004f"];
  const baseSegmentBudget = params.baseSegmentBudget ?? 600;
  const minSegmentsPerCurve = params.minSegmentsPerCurve ?? 5;
  const zoomFactor = params.zoomFactor ?? 1;
  const adaptToCurveLength = params.adaptStepsToCurveLength ?? false;

  if (!path || !path.numContours) {
    return [];
  }

  const totalCurveCount = countCurveSegments(path);
  if (totalCurveCount === 0) {
    return [];
  }

  // The step budget is per contour, so redrawing another contour does not resample this one.
  const contourSegmentBudget =
    params.contourSegmentBudget ??
    calculateSegmentBudget(1, zoomFactor, baseSegmentBudget, 1);
  const segments = collectCurveSegments(path);
  const curvesInContour = new Map();
  const lengthInContour = new Map();
  for (const { contourIndex, points } of segments) {
    curvesInContour.set(contourIndex, (curvesInContour.get(contourIndex) ?? 0) + 1);
    lengthInContour.set(
      contourIndex,
      (lengthInContour.get(contourIndex) ?? 0) + estimateCurveLength(...points)
    );
  }
  const stepsFor = (contourIndex) =>
    params.stepsPerSegment ??
    Math.max(
      Math.floor(contourSegmentBudget / curvesInContour.get(contourIndex)),
      minSegmentsPerCurve
    );
  const averageCurveLengthIn = (contourIndex) =>
    lengthInContour.get(contourIndex) / curvesInContour.get(contourIndex);

  // Normalizer: curvature times local length (the turn), scale-invariant. Each on-curve takes the mean length of its segments, so fringes are continuous
  // and redrawing a segment also changes its neighbours' fringes.
  const lengthsAtPoint = new Map();
  for (const segment of segments) {
    segment.arcLength = segmentArcLength(segment.kind, segment.points);
    for (const index of [segment.startPointIndex, segment.endPointIndex]) {
      if (!lengthsAtPoint.has(index)) {
        lengthsAtPoint.set(index, []);
      }
      lengthsAtPoint.get(index).push(segment.arcLength);
    }
  }
  const meanLengthAt = (index) => {
    const lengths = lengthsAtPoint.get(index);
    return lengths.reduce((a, b) => a + b, 0) / lengths.length;
  };

  const settings = {
    peakHeightGlyphUnits,
    referenceTurn,
    colorFlatTurn,
    colorTightTurn,
    sharpness,
    heightCeilingRatio,
    illustrationPosition,
    colorStops,
  };
  const settingsKey = segmentCache ? JSON.stringify(settings) : "";

  const quads = [];
  for (const segment of segments) {
    const pts = segment.points;
    const startLength = meanLengthAt(segment.startPointIndex);
    const endLength = meanLengthAt(segment.endPointIndex);
    const stepsPerSegment = stepsFor(segment.contourIndex);
    const steps = adaptToCurveLength
      ? adjustStepsForCurve(
          stepsPerSegment,
          estimateCurveLength(...pts),
          averageCurveLengthIn(segment.contourIndex)
        )
      : stepsPerSegment;
    // A comb depends only on its points, step count, end lengths and settings.
    const key = segmentCache
      ? `${segment.kind}|${pts.flat().join(",")}|${steps}|${startLength}|${endLength}|${settingsKey}`
      : null;
    let segmentQuads = segmentCache?.get(key);
    if (!segmentQuads) {
      segmentQuads = combSegment(
        segment.kind,
        pts,
        steps,
        startLength,
        endLength,
        settings
      );
      segmentCache?.set(key, segmentQuads);
    }
    for (const quad of segmentQuads) {
      quads.push(quad);
    }
  }

  return quads;
}

function combSegment(kind, pts, steps, startLength, endLength, settings) {
  const solve = kind === "cubic" ? solveCubicBezier : solveQuadraticBezier;
  const outside = settings.illustrationPosition === "outsideOfCurve";
  const onCurve = [];
  const offCurve = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const { r, r1, r2 } = solve(...pts, t);
    const absK = solveCubicBezierCurvature(r1, r2);
    const [x, y] = r;
    const turn = absK * (startLength + (endLength - startLength) * t);
    onCurve.push({ x, y, turn });

    let nx = outside ? -r1[1] : r1[1];
    let ny = outside ? r1[0] : -r1[0];
    const mag = Math.hypot(nx, ny) || 1;
    nx /= mag;
    ny /= mag;

    // Height is the peak height at the reference turn, proportional otherwise, soft-capped above the anchor.
    const heightRatio = softCeilingRatio(
      Math.pow(turn / settings.referenceTurn, settings.sharpness),
      settings.heightCeilingRatio
    );
    const h = -heightRatio * settings.peakHeightGlyphUnits;
    offCurve.push({ x: x + nx * h, y: y + ny * h });
  }

  const quads = [];
  for (let s = 0; s < onCurve.length - 1; s++) {
    const a = onCurve[s];
    const b = onCurve[s + 1];
    quads.push({
      points: [
        [a.x, a.y],
        [b.x, b.y],
        [offCurve[s + 1].x, offCurve[s + 1].y],
        [offCurve[s].x, offCurve[s].y],
      ],
      color: curvatureToColor(
        a.turn,
        settings.colorFlatTurn,
        settings.colorTightTurn,
        settings.colorStops
      ),
    });
  }
  return quads;
}

export function speedPunkFillGroups(quads) {
  const groups = new Map();
  for (const quad of quads) {
    let group = groups.get(quad.color);
    if (!group) {
      group = { color: quad.color, quads: [] };
      groups.set(quad.color, group);
    }
    group.quads.push(quad);
  }
  return [...groups.values()];
}

// Cancels shared edges; thousands of thin quads otherwise make the CPU antialias interior edges.
export function* speedPunkFillContours(quads) {
  for (let start = 0; start < quads.length;) {
    let end = start + 1;
    while (end < quads.length) {
      const previous = quads[end - 1].points;
      const next = quads[end].points;
      if (
        previous[1][0] !== next[0][0] ||
        previous[1][1] !== next[0][1] ||
        previous[2][0] !== next[3][0] ||
        previous[2][1] !== next[3][1]
      ) {
        break;
      }
      end++;
    }
    const points = [quads[start].points[0]];
    for (let i = start; i < end; i++) {
      points.push(quads[i].points[1]);
    }
    points.push(quads[end - 1].points[2]);
    for (let i = end - 1; i >= start; i--) {
      points.push(quads[i].points[3]);
    }
    yield points;
    start = end;
  }
}

// Distant same-colour pieces rasterize faster as separate paths. Touching bounds (with an AA gap) stay together. Use only at >= 1 device px per unit.
export function groupSpeedPunkContours(contours) {
  const groups = [];
  for (const contour of contours) {
    const group = {
      contours: [contour],
      bounds: rectFromPoints(contour.map(([x, y]) => ({ x, y }))),
    };
    for (let i = 0; i < groups.length;) {
      const other = groups[i];
      if (!sectRect(insetRect(group.bounds, -2, -2), other.bounds)) {
        i++;
        continue;
      }
      group.contours.push(...other.contours);
      group.bounds = unionRect(group.bounds, other.bounds);
      groups.splice(i, 1);
      i = 0; // Enlarged bounds may now touch a group already visited.
    }
    groups.push(group);
  }
  return groups;
}

// Per-segment combs, bounded by quad count as well as entry count.
export class SpeedPunkSegmentCache {
  constructor(limit = 20000, quadBudget = 60000) {
    this.limit = limit;
    this.quadBudget = quadBudget;
    this.entries = new Map();
    this.quadCount = 0;
    this.misses = 0;
  }

  get(key) {
    const value = this.entries.get(key);
    if (value) {
      this.entries.delete(key);
      this.entries.set(key, value);
    } else {
      this.misses++;
    }
    return value;
  }

  set(key, value) {
    const old = this.entries.get(key);
    if (old) {
      this.quadCount -= old.length;
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    this.quadCount += value.length;
    while (
      this.entries.size > this.limit ||
      (this.quadCount > this.quadBudget && this.entries.size > 1)
    ) {
      const oldestKey = this.entries.keys().next().value;
      this.quadCount -= this.entries.get(oldestKey).length;
      this.entries.delete(oldestKey);
    }
  }
}

// Each curve segment once, in contour order, with absolute end point indices so neighbours are found by identity.
function collectCurveSegments(path) {
  const segments = [];
  forEachCurveSegment(
    path,
    (kind, points, startPointIndex, endPointIndex, contourIndex) => {
      segments.push({ kind, points, startPointIndex, endPointIndex, contourIndex });
    }
  );
  return segments;
}

function forEachCurveSegment(path, cb) {
  for (let contourIndex = 0; contourIndex < (path?.numContours ?? 0); contourIndex++) {
    const contour = path.getContour(contourIndex);
    const numPoints = contour.pointTypes.length;

    for (let i = 0; i < numPoints; i++) {
      const pointIndex = path.getAbsolutePointIndex(contourIndex, i);
      if (!_isOnCurve(path.pointTypes[pointIndex])) {
        continue;
      }
      const next1 = path.getAbsolutePointIndex(contourIndex, (i + 1) % numPoints);
      const next2 = path.getAbsolutePointIndex(contourIndex, (i + 2) % numPoints);
      const next3 = path.getAbsolutePointIndex(contourIndex, (i + 3) % numPoints);
      const { isCubic, isQuadratic } = _segmentKind(
        path.pointTypes[next1],
        path.pointTypes[next2],
        path.pointTypes[next3]
      );
      if (!isCubic && !isQuadratic) {
        continue;
      }
      const pointIndices = isCubic
        ? [pointIndex, next1, next2, next3]
        : [pointIndex, next1, next2];
      cb(
        isCubic ? "cubic" : "quadratic",
        pointIndices.map((index) => {
          const point = path.getPoint(index);
          return [point.x, point.y];
        }),
        pointIndex,
        isCubic ? next3 : next2,
        contourIndex
      );
    }
  }
}
