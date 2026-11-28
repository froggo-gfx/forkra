// A Fontra contour is an ordered list of unpacked points. On-curve points have no `type`.

export function cubicPoint(points, t) {
  const [p0, p1, p2, p3] = points;
  const u = 1 - t;
  return {
    x: u ** 3 * p0.x + 3 * u ** 2 * t * p1.x + 3 * u * t ** 2 * p2.x + t ** 3 * p3.x,
    y: u ** 3 * p0.y + 3 * u ** 2 * t * p1.y + 3 * u * t ** 2 * p2.y + t ** 3 * p3.y,
  };
}

export function cubicDerivative(points, t) {
  const [p0, p1, p2, p3] = points;
  const u = 1 - t;
  return {
    x:
      3 * u ** 2 * (p1.x - p0.x) +
      6 * u * t * (p2.x - p1.x) +
      3 * t ** 2 * (p3.x - p2.x),
    y:
      3 * u ** 2 * (p1.y - p0.y) +
      6 * u * t * (p2.y - p1.y) +
      3 * t ** 2 * (p3.y - p2.y),
  };
}

function interiorQuadraticRoots(a, b, c) {
  const roots = [];
  const EPS = 1e-12;
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) < EPS) {
      return roots;
    }
    const t = -c / b;
    if (t > 0 && t < 1) {
      roots.push(t);
    }
    return roots;
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return roots;
  }
  const sqrtD = Math.sqrt(discriminant);
  for (const t of [(-b - sqrtD) / (2 * a), (-b + sqrtD) / (2 * a)]) {
    if (t > 0 && t < 1) {
      roots.push(t);
    }
  }
  return roots;
}

export function cubicExtremaParameters(points) {
  const [p0, p1, p2, p3] = points;
  // Derivative of one cubic axis: a t^2 + b t + c, with
  //   a = 3(-p0 + 3p1 - 3p2 + p3), b = 6(p0 - 2p1 + p2), c = 3(p1 - p0).
  const roots = [];
  for (const axis of ["x", "y"]) {
    const a = 3 * (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]);
    const b = 6 * (p0[axis] - 2 * p1[axis] + p2[axis]);
    const c = 3 * (p1[axis] - p0[axis]);
    roots.push(...interiorQuadraticRoots(a, b, c));
  }
  roots.sort((a, b) => a - b);
  return roots.filter((t, i) => i === 0 || t - roots[i - 1] > 1e-9);
}

function lerpPoint(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function splitCubic(points, t) {
  const p01 = lerpPoint(points[0], points[1], t);
  const p12 = lerpPoint(points[1], points[2], t);
  const p23 = lerpPoint(points[2], points[3], t);
  const p012 = lerpPoint(p01, p12, t);
  const p123 = lerpPoint(p12, p23, t);
  const middle = lerpPoint(p012, p123, t);

  return {
    left: [points[0], p01, p012, middle],
    right: [middle, p123, p23, points[3]],
  };
}

// Cubic pieces carry their on-curve indices; lines are kept and non-mergeable.
export function contourToCubicPieces(contour) {
  const { points, isClosed } = contour;
  const pieces = [];

  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  if (onCurveIndices.length === 0) {
    return pieces;
  }

  const numSegments = isClosed ? onCurveIndices.length : onCurveIndices.length - 1;

  for (let s = 0; s < numSegments; s++) {
    const startPointIndex = onCurveIndices[s];
    const endPointIndex = onCurveIndices[(s + 1) % onCurveIndices.length];
    // For the closing segment the off-curves sit after endPointIndex.
    const offCurves = [];
    if (s + 1 < onCurveIndices.length) {
      for (let i = startPointIndex + 1; i < endPointIndex; i++) {
        offCurves.push(points[i]);
      }
    } else {
      for (let i = startPointIndex + 1; i < points.length; i++) {
        offCurves.push(points[i]);
      }
    }
    const p0 = points[startPointIndex];
    const p3 = points[endPointIndex];
    if (offCurves.length === 0) {
      pieces.push({
        kind: "line",
        mergeable: false,
        points: [p0, p3],
        startPointIndex,
        endPointIndex,
        sourceSegmentIndex: s,
      });
    } else if (offCurves.length === 2 && offCurves.every((p) => p.type === "cubic")) {
      pieces.push({
        kind: "cubic",
        mergeable: true,
        points: [p0, offCurves[0], offCurves[1], p3],
        startPointIndex,
        endPointIndex,
        sourceSegmentIndex: s,
      });
    } else {
      pieces.push({
        kind: "other",
        mergeable: false,
        points: [p0, ...offCurves, p3],
        startPointIndex,
        endPointIndex,
        sourceSegmentIndex: s,
      });
    }
  }
  return pieces;
}

// Points this close are equal for comparing results.
const SAME_POINT_DISTANCE = 0.01;

// Default minimum spacing for extrema; callers usually pass the tolerance.
const DEFAULT_EXTREMA_MIN_DISTANCE = 1;

// Axis-aligned tangent test, relative to the tangent's length.
function isAxisAligned(tangent) {
  const length = Math.hypot(tangent.x, tangent.y);
  if (length === 0) {
    return false;
  }
  return (
    Math.abs(tangent.x) / length < AXIS_ALIGNED_RATIO ||
    Math.abs(tangent.y) / length < AXIS_ALIGNED_RATIO
  );
}

// Folds within half a unit are accepted (whole-unit drawings do not fold back exactly).
const FIT_EXACT_ENOUGH = 0.5;
const FIT_BALANCED_RATIO = 1.5;

// Coarse grid of starting handle lengths (in thirds of the chord) and how many cells to refine.
const FIT_GRID_STEPS = 8;
const FIT_REFINED_STARTS = 2;

// One cubic holds at most about a quarter turn; wider spans are refused before fitting.
const MAX_SPAN_TURN_DEGREES = 170;

function spanTurnDegrees(pieces) {
  let total = 0;
  let previousTangent = null;
  for (const piece of pieces) {
    const start = pieceStartTangent(piece);
    const end = pieceEndTangent(piece);
    if (previousTangent) {
      total += angleBetweenDegrees(previousTangent, start);
    }
    total += angleBetweenDegrees(start, end);
    previousTangent = end;
  }
  return total;
}

function fitGridMultiplier(index) {
  return 0.15 + (3.0 - 0.15) * (index / (FIT_GRID_STEPS - 1));
}

// Fits within this of each other tie; the more even one wins.
const FIT_ERROR_TIE = 0.05;

// About 0.3 degrees.
const AXIS_ALIGNED_RATIO = 0.006;

function hasNonEmptyAttrs(point) {
  return !!point.attrs && Object.keys(point.attrs).length > 0;
}

// The result must match the original's end curvatures; a collapsed handle makes a hook distance checks miss.
// Handle lengths are not compared: halving a curve at its apex gives unequal handles.
const FIT_ALLOWANCE = 0.2;

// Curvatures compared as bends (curvature times chord). Below this bend a curve is nearly straight.
// shortcut: fixed floor; tie it to grid resolution if near-straight joints misbehave.
const FLAT_BEND = 0.05;

function signedCurvature(points, t) {
  const [p0, p1, p2, p3] = points;
  const d = cubicDerivative(points, t);
  const u = 1 - t;
  const dd = {
    x: 6 * u * (p2.x - 2 * p1.x + p0.x) + 6 * t * (p3.x - 2 * p2.x + p1.x),
    y: 6 * u * (p2.y - 2 * p1.y + p0.y) + 6 * t * (p3.y - 2 * p2.y + p1.y),
  };
  const speed = Math.hypot(d.x, d.y);
  return speed === 0 ? 0 : (d.x * dd.y - d.y * dd.x) / speed ** 3;
}

function chordOf(points) {
  return Math.hypot(points[3].x - points[0].x, points[3].y - points[0].y);
}

// Miss as a share of the original's curvature, or of the flat bend near straights.
function curvatureMiss(k, originalK, length) {
  return Math.abs(k - originalK) / Math.max(Math.abs(originalK), FLAT_BEND / length);
}

function curvaturesAgree(k, originalK, length) {
  return curvatureMiss(k, originalK, length) <= FIT_ALLOWANCE;
}

// Miss at one end (0 or 1). Inflection ends require a real handle rather than matching curvature.
function endCurvatureMiss(candidate, end, originalK, length, atInflection) {
  if (atInflection) {
    const [p, h] =
      end === 0 ? [candidate[0], candidate[1]] : [candidate[3], candidate[2]];
    return Math.hypot(h.x - p.x, h.y - p.y) >= 1 ? 0 : Infinity;
  }
  return curvatureMiss(signedCurvature(candidate, end), originalK, length);
}

// Distance to the end tangents' crossing if ahead of both ends, else the chord. `startDir` leaves p0, `endDir` arrives at p3.
function handleReaches(p0, startDir, p3, endDir) {
  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const den = startDir.x * endDir.y - startDir.y * endDir.x;
  if (Math.abs(den) > 1e-12) {
    const dx = p3.x - p0.x;
    const dy = p3.y - p0.y;
    const s = (dx * endDir.y - dy * endDir.x) / den;
    const u = (dx * startDir.y - dy * startDir.x) / den;
    if (s > 0 && u > 0) {
      return [s, u];
    }
  }
  return [chord, chord];
}

function unitVector(v) {
  const length = Math.hypot(v.x, v.y);
  return length === 0 ? null : { x: v.x / length, y: v.y / length };
}

function startDirection(points) {
  return (
    unitVector(directionBetween(points[0], points[1])) ??
    unitVector(directionBetween(points[0], points[2]))
  );
}

function endDirection(points) {
  return (
    unitVector(directionBetween(points[2], points[3])) ??
    unitVector(directionBetween(points[1], points[3]))
  );
}

function handleTensionsOf(points) {
  const startDir = startDirection(points);
  const endDir = endDirection(points);
  if (!startDir || !endDir) {
    return null;
  }
  const [r0, r3] = handleReaches(points[0], startDir, points[3], endDir);
  return [
    Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) / r0,
    Math.hypot(points[3].x - points[2].x, points[3].y - points[2].y) / r3,
  ];
}

// Slightly over 1 is grid noise.
const TENSION_CEILING = 1.02;

function isBalanced(points) {
  const tensions = handleTensionsOf(points);
  if (!tensions) {
    return false;
  }
  const [t1, t2] = tensions;
  const mean = (t1 + t2) / 2;
  return mean > 0 && Math.abs(t1 - t2) <= FIT_ALLOWANCE * mean;
}

function withinCeiling(points) {
  const tensions = handleTensionsOf(points);
  return !!tensions && tensions[0] <= TENSION_CEILING && tensions[1] <= TENSION_CEILING;
}

function endCurvaturesAgree(candidate, originalPieces) {
  const length = chordOf(candidate);
  const first = originalPieces[0];
  const last = originalPieces.at(-1);
  return (
    endCurvatureMiss(
      candidate,
      0,
      signedCurvature(first.points, 0),
      length,
      !!first.startsAtInflection
    ) <= FIT_ALLOWANCE &&
    endCurvatureMiss(
      candidate,
      1,
      signedCurvature(last.points, 1),
      length,
      !!last.endsAtInflection
    ) <= FIT_ALLOWANCE
  );
}

// The original is an exact list of pieces, so its end curvatures are read from its first and last piece.
function fitsOriginal(candidate, originalPieces, tolerance) {
  return (
    withinCeiling(candidate) &&
    endCurvaturesAgree(candidate, originalPieces) &&
    maxCubicDeviation(originalPieces, candidate) <= tolerance
  );
}

// Nearest whole-unit cubic from p0 to p3 with the given end directions that fits the original. Null if none. Cached by geometry.
const gridFitCache = new Map();

function gridFit(originalPieces, p0, startDir, p3, endDir, options = {}) {
  const key = [
    fitCacheKey(originalPieces, startDir, endDir),
    p0.x,
    p0.y,
    p3.x,
    p3.y,
    !!options.balanced,
    !!originalPieces[0].startsAtInflection,
    !!originalPieces.at(-1).endsAtInflection,
  ].join(";");
  if (!gridFitCache.has(key)) {
    if (gridFitCache.size >= FIT_CACHE_LIMIT) {
      gridFitCache.clear();
    }
    gridFitCache.set(
      key,
      gridFitUncached(originalPieces, p0, startDir, p3, endDir, options)
    );
  }
  const fitted = gridFitCache.get(key);
  return fitted && fitted.map((point) => ({ ...point }));
}

function gridFitUncached(originalPieces, p0, startDir, p3, endDir, options = {}) {
  const requireBalance = options.balanced ?? false;
  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  if (chord === 0) {
    return null;
  }
  const k0 = signedCurvature(originalPieces[0].points, 0);
  const k3 = signedCurvature(originalPieces.at(-1).points, 1);
  const build = (a, b, round) => {
    const h1 = { x: p0.x + startDir.x * a, y: p0.y + startDir.y * a };
    const h2 = { x: p3.x - endDir.x * b, y: p3.y - endDir.y * b };
    return round ? [p0, roundPoint(h1), roundPoint(h2), p3] : [p0, h1, h2, p3];
  };
  const startsAtInflection = !!originalPieces[0].startsAtInflection;
  const endsAtInflection = !!originalPieces.at(-1).endsAtInflection;
  const miss = (candidate) =>
    Math.max(
      endCurvatureMiss(candidate, 0, k0, chord, startsAtInflection),
      endCurvatureMiss(candidate, 1, k3, chord, endsAtInflection)
    );

  // Length pairs within the allowance, nearest first; if none, refine the best few (fitting regions can be narrow).
  const STEPS = 30;
  const searchPolyline = piecesPolyline(originalPieces, SEARCH_POLYLINE_STEPS);
  const coarse = [];
  for (let i = 1; i <= STEPS; i++) {
    for (let j = 1; j <= STEPS; j++) {
      const a = (chord * 1.2 * i) / STEPS;
      const b = (chord * 1.2 * j) / STEPS;
      coarse.push({ a, b, miss: miss(build(a, b, false)) });
    }
  }
  const fitting = coarse
    .filter((cell) => cell.miss <= FIT_ALLOWANCE)
    .map((cell) => ({
      ...cell,
      error: deviationAgainst(
        originalPieces,
        build(cell.a, cell.b, false),
        searchPolyline,
        SEARCH_POLYLINE_STEPS
      ),
    }))
    .sort((x, y) => x.error - y.error);
  coarse.sort((x, y) => x.miss - y.miss);
  const matched = [
    ...fitting.slice(0, 3),
    ...coarse.slice(0, 3).map((start) => {
      let { a, b, miss: best } = start;
      let step = (chord * 1.2) / STEPS / 2;
      for (let round = 0; round < 60 && step > 0.01; round++) {
        let improved = false;
        for (const [da, db] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
        ]) {
          const na = a + da * step;
          const nb = b + db * step;
          if (na <= 0 || nb <= 0) {
            continue;
          }
          const m = miss(build(na, nb, false));
          if (m < best) {
            ({ a, b } = { a: na, b: nb });
            best = m;
            improved = true;
          }
        }
        if (!improved) {
          step /= 2;
        }
      }
      return { a, b };
    }),
  ];

  // Rounding moves curvature, so whole-unit neighbours are tried and the nearest fitting one kept.
  const polyline = piecesPolyline(originalPieces);
  let best = null;
  const tried = new Set();
  for (const { a, b } of matched) {
    // The coarse step is 1/40 of the chord; the neighbourhood covers a step either way.
    const reach = Math.max(2, (chord * 1.2) / STEPS);
    for (let da = -reach; da <= reach; da += 0.5) {
      for (let db = -reach; db <= reach; db += 0.5) {
        if (a + da <= 0 || b + db <= 0) {
          continue;
        }
        const candidate = build(a + da, b + db, true);
        const key = `${candidate[1].x},${candidate[1].y},${candidate[2].x},${candidate[2].y}`;
        if (tried.has(key)) {
          continue;
        }
        tried.add(key);
        if (
          miss(candidate) > FIT_ALLOWANCE ||
          !withinCeiling(candidate) ||
          (requireBalance && !isBalanced(candidate))
        ) {
          continue;
        }
        const error = deviationAgainst(originalPieces, candidate, polyline);
        if (!best || error < best.error) {
          best = { candidate, error };
        }
      }
    }
  }
  return best?.candidate ?? null;
}

function subCubic(points, a, b) {
  const right = a > 0 ? splitCubic(points, a).right : points;
  return b < 1 ? splitCubic(right, (b - a) / (1 - a)).left : right;
}

// Interior roots of cross(B', B''), a quadratic in t.
export function cubicInflectionParameters(points) {
  const [p0, p1, p2, p3] = points;
  const a = { x: p1.x - p0.x, y: p1.y - p0.y };
  const b = { x: p2.x - 2 * p1.x + p0.x, y: p2.y - 2 * p1.y + p0.y };
  const c = {
    x: p3.x - 3 * p2.x + 3 * p1.x - p0.x,
    y: p3.y - 3 * p2.y + 3 * p1.y - p0.y,
  };
  const cross = (u, v) => u.x * v.y - u.y * v.x;
  return interiorQuadraticRoots(cross(b, c), cross(a, c), cross(a, b));
}

// Inflections far enough from the ends and each other, as for extrema.
function cubicInflectionCuts(points, minDistance) {
  const kept = [];
  const keptPoints = [points[0], points[3]];
  for (const t of cubicInflectionParameters(points)) {
    const at = cubicPoint(points, t);
    const crowded = keptPoints.some(
      (other) => Math.hypot(at.x - other.x, at.y - other.y) <= minDistance
    );
    if (!crowded) {
      kept.push(t);
      keptPoints.push(at);
    }
  }
  return kept;
}

// Cuts mergeable cubics at inflections; merges stop there if they cannot hold the whole S. Unmerged parts are rejoined by `rejoinInflectionCuts`.
function cutAtInflections(pieces, minDistance, sourcePointMap) {
  const result = [];
  let counter = 0;
  for (const piece of pieces) {
    if (piece.kind !== "cubic" || !piece.mergeable) {
      result.push(piece);
      continue;
    }
    const exact = piece.sourcePoints ?? piece.points;
    const ts = cubicInflectionCuts(exact, minDistance);
    if (!ts.length) {
      result.push(piece);
      continue;
    }
    const bounds = [0, ...ts, 1];
    // Cut points are whole units, so merges fit their actual endpoints.
    const cutPoints = bounds.map((t, i) =>
      i === 0 || i === bounds.length - 1 ? null : roundPoint(cubicPoint(exact, t))
    );
    let startKey = piece.startKey;
    for (let i = 0; i < bounds.length - 1; i++) {
      const isLast = i === bounds.length - 2;
      let endKey = piece.endKey;
      if (!isLast) {
        endKey = `inflection-${piece.sourceSegmentIndex}-${counter++}`;
        sourcePointMap.set(endKey, {
          point: cutPoints[i + 1],
          sourceSegmentIndex: piece.sourceSegmentIndex,
          t: bounds[i + 1],
        });
      }
      const [q0, q1, q2, q3] = subCubic(piece.points, bounds[i], bounds[i + 1]);
      result.push({
        kind: "cubic",
        mergeable: true,
        points: [cutPoints[i] ?? q0, q1, q2, cutPoints[i + 1] ?? q3],
        sourcePoints: subCubic(exact, bounds[i], bounds[i + 1]),
        startPointIndex: i === 0 ? piece.startPointIndex : null,
        endPointIndex: isLast ? piece.endPointIndex : null,
        startKey,
        endKey,
        sourceSegmentIndex: piece.sourceSegmentIndex,
        startsAtInflection: i > 0,
        endsAtInflection: !isLast,
        inflectionParent: piece,
        parentRange: [bounds[i], bounds[i + 1]],
      });
      startKey = endKey;
    }
  }
  return result;
}

// Rejoins consecutive unmerged parts so an unused cut leaves the curve as drawn.
function rejoinInflectionCuts(pieces) {
  const result = [];
  let i = 0;
  while (i < pieces.length) {
    const parent = pieces[i].inflectionParent;
    if (!parent || pieces[i].merged) {
      result.push(pieces[i]);
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < pieces.length &&
      pieces[j].inflectionParent === parent &&
      !pieces[j].merged
    ) {
      j++;
    }
    const first = pieces[i];
    const last = pieces[j - 1];
    const a = first.parentRange[0];
    const b = last.parentRange[1];
    if (j - i === 1) {
      result.push(first);
    } else if (a === 0 && b === 1) {
      result.push(parent);
    } else {
      result.push({
        ...first,
        points: subCubic(parent.points, a, b),
        sourcePoints: subCubic(parent.sourcePoints ?? parent.points, a, b),
        endPointIndex: last.endPointIndex,
        endKey: last.endKey,
        endsAtInflection: last.endsAtInflection,
        parentRange: [a, b],
      });
    }
    i = j;
  }
  return result;
}

// Splits at extrema and fits each part on whole units with axis handles; null if any part fails.
// Parts leaving a corner need balanced handles: an extremum a unit from a corner is usually the curve leaning past it.
function fitExtremaSplit(points, ts, tolerance, corners = {}) {
  const bounds = [0, ...ts, 1];
  const ends = bounds.map((t, i) => {
    if (i === 0) {
      return { point: points[0], leave: startDirection(points) };
    }
    if (i === bounds.length - 1) {
      return { point: points[3], arrive: endDirection(points) };
    }
    const exact = cubicPoint(points, t);
    const tangent = cubicDerivative(points, t);
    const axis =
      Math.abs(tangent.x) < Math.abs(tangent.y)
        ? { x: 0, y: Math.sign(tangent.y) }
        : { x: Math.sign(tangent.x), y: 0 };
    const point = { x: roundCoordinate(exact.x), y: roundCoordinate(exact.y) };
    return { point, leave: axis, arrive: axis };
  });
  if (ends.some((end) => (end.leave ?? end.arrive) === null)) {
    return null;
  }
  const parts = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const original = [{ points: subCubic(points, bounds[i], bounds[i + 1]) }];
    const touchesCorner =
      (i === 0 && !!corners.start) || (i === bounds.length - 2 && !!corners.end);
    if (!touchesCorner) {
      // Between smooth points: cut exactly, at the same whole-unit points as the neighbours.
      const [, h1, h2] = original[0].points;
      parts.push({
        points: [ends[i].point, h1, h2, ends[i + 1].point],
        sourcePoints: original[0].points,
        t: bounds[i + 1],
      });
      continue;
    }
    const fitted = gridFit(
      original,
      ends[i].point,
      ends[i].leave,
      ends[i + 1].point,
      ends[i + 1].arrive,
      {
        balanced:
          (i === 0 && !!corners.start) || (i === bounds.length - 2 && !!corners.end),
      }
    );
    if (!fitted || !fitsOriginal(fitted, original, tolerance)) {
      return null;
    }
    parts.push({ points: fitted, sourcePoints: original[0].points, t: bounds[i + 1] });
  }
  return parts;
}

function fittingExtrema(points, tolerance, corners = {}) {
  const candidates = interiorExtremaParameters(points, tolerance);
  if (!corners.start && !corners.end) {
    // Between smooth points every extremum gets a point; the fit test applies only to curves leaving corners.
    if (!candidates.length) {
      return { ts: [], parts: null };
    }
    const bounds = [0, ...candidates, 1];
    const parts = bounds.slice(0, -1).map((t, i) => {
      const exact = subCubic(points, t, bounds[i + 1]);
      return { points: exact, sourcePoints: exact, t: bounds[i + 1] };
    });
    return { ts: candidates, parts };
  }
  // All together first: one at a time, a part still spans the next extremum and cannot fit.
  const together =
    candidates.length > 1 && fitExtremaSplit(points, candidates, tolerance, corners);
  if (together) {
    return { ts: candidates, parts: together };
  }
  let kept = [];
  let parts = null;
  for (const t of candidates) {
    const tried = fitExtremaSplit(points, [...kept, t], tolerance, corners);
    if (tried) {
      kept = [...kept, t];
      parts = tried;
    }
  }
  return { ts: kept, parts };
}

// Splits pieces at interior extrema and classifies points that must survive.
// Returns pieces, protectedPointKeys (indices; inserted extrema get string keys) and sourcePointMap (key -> {point, sourceSegmentIndex, t}).
export function classifySimplifyContour(contour, options = {}) {
  const insertExtrema = options.insertExtrema ?? true;
  const extremaMinDistance = options.tolerance ?? DEFAULT_EXTREMA_MIN_DISTANCE;
  const { points, isClosed } = contour;
  const basePieces = contourToCubicPieces(contour);
  const protectedPointKeys = new Set();
  const sourcePointMap = new Map();

  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }

  for (const [onCurveOrdinal, pointIndex] of onCurveIndices.entries()) {
    const point = points[pointIndex];
    const isOpenEndpoint =
      !isClosed &&
      (onCurveOrdinal === 0 || onCurveOrdinal === onCurveIndices.length - 1);
    if (isOpenEndpoint || point.smooth !== true || hasNonEmptyAttrs(point)) {
      protectedPointKeys.add(pointIndex);
    }
  }

  // Points already on an extremum are protected, or a circle's extrema would not separate its runs.
  const extremaKeys = new Set();
  for (const piece of basePieces) {
    if (piece.kind !== "cubic") {
      continue;
    }
    if (isAxisAligned(cubicDerivative(piece.points, 0))) {
      protectedPointKeys.add(piece.startPointIndex);
      extremaKeys.add(piece.startPointIndex);
    }
    if (isAxisAligned(cubicDerivative(piece.points, 1))) {
      protectedPointKeys.add(piece.endPointIndex);
      extremaKeys.add(piece.endPointIndex);
    }
  }

  const pieces = [];
  let insertedCounter = 0;
  for (const piece of basePieces) {
    const startKey = piece.startPointIndex;
    if (piece.kind !== "cubic") {
      pieces.push({ ...piece, startKey, endKey: piece.endPointIndex });
      continue;
    }
    const { ts: extremaTs, parts } = insertExtrema
      ? fittingExtrema(piece.points, extremaMinDistance, {
          start: points[piece.startPointIndex].smooth !== true,
          end: points[piece.endPointIndex].smooth !== true,
        })
      : { ts: [], parts: null };
    if (!extremaTs.length) {
      pieces.push({ ...piece, startKey, endKey: piece.endPointIndex });
      continue;
    }
    // Written as fitted, measured as the exact curve.
    let currentStartKey = startKey;
    let currentStartPointIndex = piece.startPointIndex;
    for (const [i, part] of parts.entries()) {
      const isLast = i === parts.length - 1;
      let endKey = piece.endPointIndex;
      if (!isLast) {
        endKey = `extrema-${piece.sourceSegmentIndex}-${i}-${insertedCounter++}`;
        sourcePointMap.set(endKey, {
          point: part.points[3],
          sourceSegmentIndex: piece.sourceSegmentIndex,
          t: part.t,
        });
        protectedPointKeys.add(endKey);
        extremaKeys.add(endKey);
      }
      pieces.push({
        kind: "cubic",
        mergeable: true,
        points: part.points,
        sourcePoints: part.sourcePoints,
        startPointIndex: currentStartPointIndex,
        endPointIndex: isLast ? piece.endPointIndex : null,
        startKey: currentStartKey,
        endKey,
        sourceSegmentIndex: piece.sourceSegmentIndex,
      });
      currentStartKey = endKey;
      currentStartPointIndex = null;
    }
  }

  const cutPieces =
    (options.insertInflections ?? true)
      ? cutAtInflections(pieces, extremaMinDistance, sourcePointMap)
      : pieces;

  // Runs never wrap the seam, so start at a protected point; all masters rotate alike.
  const rotated =
    isClosed && cutPieces.length && !protectedPointKeys.has(cutPieces[0].startKey)
      ? rotateToProtectedStart(cutPieces, protectedPointKeys)
      : cutPieces;

  return {
    pieces: rotated,
    protectedPointKeys,
    extremaKeys,
    sourcePointMap,
    isClosed,
  };
}

function rotateToProtectedStart(pieces, protectedPointKeys) {
  const start = pieces.findIndex((piece) => protectedPointKeys.has(piece.startKey));
  if (start <= 0) {
    return pieces;
  }
  return [...pieces.slice(start), ...pieces.slice(0, start)];
}

// Runs of mergeable cubics bounded by protected points, lines or contour ends. Single pieces are copied unchanged.
export function buildSimplifyRuns(analysis) {
  const { pieces, protectedPointKeys } = analysis;
  const extremaKeys = analysis.extremaKeys ?? new Set();
  const runs = [];
  let currentRun = null;

  const flushRun = () => {
    if (currentRun && currentRun.pieces.length >= 2) {
      currentRun.betweenExtrema =
        extremaKeys.has(currentRun.startKey) && extremaKeys.has(currentRun.endKey);
      runs.push(currentRun);
    }
    currentRun = null;
  };

  for (const piece of pieces) {
    if (piece.kind !== "cubic" || !piece.mergeable) {
      flushRun();
      continue;
    }
    if (!currentRun) {
      currentRun = { pieces: [], startKey: piece.startKey };
    }
    currentRun.pieces.push(piece);
    if (protectedPointKeys.has(piece.endKey)) {
      currentRun.endKey = piece.endKey;
      flushRun();
    }
  }
  flushRun();
  // Do not wrap a run across the closed-contour seam (piece order boundary).
  return runs;
}

const SAMPLE_TS = [0.125, 0.25, 0.5, 0.75, 0.875];
const DEFAULT_MAX_TANGENT_ANGLE = 1; // degrees

function vectorLength(v) {
  return Math.hypot(v.x, v.y);
}

function distanceToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  let t = 0;
  if (lengthSquared > 0) {
    t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
    t = Math.min(1, Math.max(0, t));
  }
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

// shortcut: 64-segment polyline; increase for tolerances under 0.01 units.
const CANDIDATE_POLYLINE_STEPS = 64;

function candidatePolyline(candidate, steps = CANDIDATE_POLYLINE_STEPS) {
  const polyline = [];
  for (let i = 0; i <= steps; i++) {
    polyline.push(cubicPoint(candidate, i / steps));
  }
  return polyline;
}

// The search ranks at a quarter detail; the winner is re-measured at full detail.
const SEARCH_POLYLINE_STEPS = 16;

// Largest distance from the original's samples to the candidate. `reverse` also measures candidate to original, catching bulges;
// the inner search skips it, acceptance always uses it.
export function maxCubicDeviation(originalPieces, candidate, options = {}) {
  const reverse = options.reverse ?? true;
  return deviationAgainst(
    originalPieces,
    candidate,
    reverse ? (options.originalPolyline ?? piecesPolyline(originalPieces)) : null
  );
}

// Pass `originalPolyline` when measuring many candidates against one run; null skips the reverse direction.
function deviationAgainst(originalPieces, candidate, originalPolyline, steps) {
  const polyline = candidatePolyline(candidate, steps);
  let maxDistance = 0;
  // Stops searching once a segment within the current maximum is found.
  for (const piece of originalPieces) {
    for (const t of SAMPLE_TS) {
      maxDistance = Math.max(
        maxDistance,
        nearestDistance(cubicPoint(piece.points, t), polyline, maxDistance)
      );
    }
  }
  if (originalPolyline) {
    for (const point of polyline) {
      maxDistance = Math.max(
        maxDistance,
        nearestDistance(point, originalPolyline, maxDistance)
      );
    }
  }
  return maxDistance;
}

// With `floor`, stops at the first segment within it.
function nearestDistance(point, polyline, floor = -1) {
  const floorSquared = floor >= 0 ? floor * floor : -1;
  let nearest = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    let t = 0;
    if (lengthSquared > 0) {
      t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
    }
    const ex = point.x - (a.x + dx * t);
    const ey = point.y - (a.y + dy * t);
    const d = ex * ex + ey * ey;
    if (d < nearest) {
      nearest = d;
      if (d <= floorSquared) {
        break;
      }
    }
  }
  return Math.sqrt(nearest);
}

// Straights trace as lines; "other" pieces (quadratic splines from boolean ops) trace through implied on-curves.
function piecesPolyline(pieces, steps = CANDIDATE_POLYLINE_STEPS) {
  const polyline = [];
  for (const piece of pieces) {
    const [p0, p1] = piece.points;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      polyline.push(
        piece.kind === "line"
          ? { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t }
          : piece.kind === "other"
            ? quadSplinePoint(piece.points, t)
            : cubicPoint(piece.points, t)
      );
    }
  }
  return polyline;
}

function quadSplinePoint(points, t) {
  const count = points.length - 2;
  const k = Math.min(Math.floor(t * count), count - 1);
  const u = t * count - k;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const q = points[k + 1];
  const a = k === 0 ? points[0] : mid(points[k], q);
  const b = k === count - 1 ? points.at(-1) : mid(q, points[k + 2]);
  const mt = 1 - u;
  return {
    x: mt * mt * a.x + 2 * mt * u * q.x + u * u * b.x,
    y: mt * mt * a.y + 2 * mt * u * q.y + u * u * b.y,
  };
}

// Estimates the split parameter from the joint handles' collinearity. Null if unusable.
function estimateSplitParameter(leftPoints, rightPoints) {
  const joint = leftPoints[3];
  const before =
    Math.abs(leftPoints[2].x - joint.x) + Math.abs(leftPoints[2].y - joint.y);
  const after =
    Math.abs(rightPoints[1].x - joint.x) + Math.abs(rightPoints[1].y - joint.y);
  const total = before + after;
  if (before === 0 || after === 0 || total === 0) {
    return null;
  }
  const t = before / total;
  return t > 0 && t < 1 ? t : null;
}

// Undoes a de Casteljau split, keeping the end tangents.
function unsplitCubic(leftPoints, rightPoints, t) {
  const p0 = leftPoints[0];
  const p3 = rightPoints[3];
  return [
    p0,
    {
      x: p0.x + (leftPoints[1].x - p0.x) / t,
      y: p0.y + (leftPoints[1].y - p0.y) / t,
    },
    {
      x: p3.x + (rightPoints[2].x - p3.x) / (1 - t),
      y: p3.y + (rightPoints[2].y - p3.y) / (1 - t),
    },
    p3,
  ];
}

// Fits one cubic [p0, c1, c2, p3] to a run with fixed ends and tangents. Starts from a pairwise fold (exact for a cut-up curve), refined by pattern search.
// Cached by geometry, since each tolerance refits.
// shortcut: size-capped Map cleared when full; use an LRU if it ever holds a whole font's fits.
const fitCache = new Map();
const FIT_CACHE_LIMIT = 4096;

function fitCacheKey(pieces, startTangent, endTangent) {
  const parts = [startTangent.x, startTangent.y, endTangent.x, endTangent.y];
  for (const piece of pieces) {
    for (const point of piece.points) {
      parts.push(point.x, point.y);
    }
    parts.push("|");
  }
  return parts.join(",");
}

export function fitCubicToSpan(originalPieces, startTangent, endTangent) {
  if (
    originalPieces.length > 1 &&
    spanTurnDegrees(originalPieces) > MAX_SPAN_TURN_DEGREES
  ) {
    return null;
  }
  const cacheKey = fitCacheKey(originalPieces, startTangent, endTangent);
  if (fitCache.has(cacheKey)) {
    return fitCache.get(cacheKey);
  }
  const fitted = fitCubicToSpanUncached(originalPieces, startTangent, endTangent);
  if (fitCache.size >= FIT_CACHE_LIMIT) {
    fitCache.clear();
  }
  fitCache.set(cacheKey, fitted);
  return fitted;
}

function fitCubicToSpanUncached(originalPieces, startTangent, endTangent) {
  const p0 = originalPieces[0].points[0];
  const p3 = originalPieces.at(-1).points[3];
  const startLength = vectorLength(startTangent);
  const endLength = vectorLength(endTangent);
  if (startLength === 0 || endLength === 0) {
    return null;
  }
  const startDir = { x: startTangent.x / startLength, y: startTangent.y / startLength };
  const endDir = { x: endTangent.x / endLength, y: endTangent.y / endLength };

  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const base = chord / 3 || Math.max(startLength, endLength) / 3 || 1;

  const buildCandidate = (alphaL, alphaR) => [
    p0,
    { x: p0.x + startDir.x * alphaL, y: p0.y + startDir.y * alphaL },
    { x: p3.x - endDir.x * alphaR, y: p3.y - endDir.y * alphaR },
    p3,
  ];

  // Two-way measure, as acceptance uses; one-way lets lopsided candidates pass.
  const searchSteps = SEARCH_POLYLINE_STEPS;
  const searchPolyline = piecesPolyline(originalPieces, searchSteps);
  const measure = (alphaL, alphaR) =>
    deviationAgainst(
      originalPieces,
      buildCandidate(alphaL, alphaR),
      searchPolyline,
      searchSteps
    );

  // Pattern search; halves the step when no neighbour improves.
  const search = (start) => {
    let best = start;
    let bestError = measure(best[0], best[1]);
    let step = Math.max(best[0], best[1]) / 4;
    const minStep = base * 1e-6;
    // shortcut: the round cap also stops searches improving by vanishing amounts; raise only if fits stop short.
    for (let round = 0; round < 200 && step > minStep; round++) {
      let improved = false;
      for (const [dL, dR] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]) {
        const alphaL = best[0] + dL * step;
        const alphaR = best[1] + dR * step;
        if (alphaL <= 0 || alphaR <= 0) {
          continue;
        }
        const error = measure(alphaL, alphaR);
        if (error < bestError) {
          bestError = error;
          best = [alphaL, alphaR];
          improved = true;
        }
      }
      if (!improved) {
        step /= 2;
      }
    }
    return { lengths: best, error: bestError };
  };

  // The fold is exact for a cut-up curve (common after extrema insertion); within 0.01 units it skips the grid.
  const starts = [];
  let folded = originalPieces[0].points;
  for (const piece of originalPieces.slice(1)) {
    const t = estimateSplitParameter(folded, piece.points);
    if (t === null) {
      folded = null;
      break;
    }
    folded = unsplitCubic(folded, piece.points, t);
  }
  if (folded) {
    const alphaL = Math.hypot(folded[1].x - p0.x, folded[1].y - p0.y);
    const alphaR = Math.hypot(folded[2].x - p3.x, folded[2].y - p3.y);
    if (
      alphaL > 0 &&
      alphaR > 0 &&
      Number.isFinite(alphaL) &&
      Number.isFinite(alphaR)
    ) {
      // Judged at full detail; only an even fold is accepted, since a lopsided one can pass the threshold and still be wrong.
      const foldedCandidate = buildCandidate(alphaL, alphaR);
      const lopsided =
        Math.max(alphaL, alphaR) / Math.min(alphaL, alphaR) > FIT_BALANCED_RATIO;
      if (
        !lopsided &&
        maxCubicDeviation(originalPieces, foldedCandidate) < FIT_EXACT_ENOUGH
      ) {
        return foldedCandidate;
      }
      starts.push([alphaL, alphaR]);
    }
  }

  // Narrow valleys: a coarse grid finds them, the best few are refined.
  const gridErrors = [];
  for (let i = 0; i < FIT_GRID_STEPS; i++) {
    for (let j = 0; j < FIT_GRID_STEPS; j++) {
      const lengths = [base * fitGridMultiplier(i), base * fitGridMultiplier(j)];
      gridErrors.push({ lengths, error: measure(lengths[0], lengths[1]) });
    }
  }
  gridErrors.sort((a, b) => a.error - b.error);
  starts.push(...gridErrors.slice(0, FIT_REFINED_STARTS).map((entry) => entry.lengths));

  const results = starts.map(search).map((result) => ({
    ...result,
    // Re-measured at full detail.
    error: maxCubicDeviation(
      originalPieces,
      buildCandidate(result.lengths[0], result.lengths[1])
    ),
  }));
  const lowestError = Math.min(...results.map((result) => result.error));
  // Max distance has a flat floor; among near-ties take the most even pair.
  const imbalance = ({ lengths: [left, right] }) =>
    Math.abs(left - right) / (left + right);
  const best = results
    .filter((result) => result.error <= lowestError + FIT_ERROR_TIE)
    .sort((a, b) => imbalance(a) - imbalance(b))[0].lengths;

  return buildCandidate(best[0], best[1]);
}

function tangentAngleDegrees(candidate, originalPieces) {
  const first = originalPieces[0].points;
  const last = originalPieces.at(-1).points;
  const angleAt = (candidateVector, originalVector) => {
    const angle = (v) => Math.atan2(v.y, v.x);
    let delta = Math.abs(angle(candidateVector) - angle(originalVector));
    if (delta > Math.PI) {
      delta = 2 * Math.PI - delta;
    }
    return (delta * 180) / Math.PI;
  };
  const startError = angleAt(
    { x: candidate[1].x - candidate[0].x, y: candidate[1].y - candidate[0].y },
    { x: first[1].x - first[0].x, y: first[1].y - first[0].y }
  );
  const endError = angleAt(
    { x: candidate[3].x - candidate[2].x, y: candidate[3].y - candidate[2].y },
    { x: last[3].x - last[2].x, y: last[3].y - last[2].y }
  );
  return Math.max(startError, endError);
}

export function canMergeCubicPieces(originalPieces, tolerance, options = {}) {
  const maxTangentAngle = options.maxTangentAngle ?? DEFAULT_MAX_TANGENT_ANGLE;
  const first = originalPieces[0].points;
  const last = originalPieces.at(-1).points;
  const startTangent = { x: first[1].x - first[0].x, y: first[1].y - first[0].y };
  const endTangent = { x: last[3].x - last[2].x, y: last[3].y - last[2].y };
  const candidate = fitCubicToSpan(originalPieces, startTangent, endTangent);
  if (!candidate) {
    return false;
  }
  if (maxCubicDeviation(originalPieces, candidate) > tolerance) {
    return false;
  }
  if (tangentAngleDegrees(candidate, originalPieces) > maxTangentAngle) {
    return false;
  }
  return true;
}

// Greedy: longest span first, shortening on rejection; copies the first piece if nothing merges.
export function simplifyRun(run, options = {}) {
  return applyRunPlan(run, planRunMerges(run, options), options);
}

// The only place results are rounded to whole units.
function roundCoordinate(value) {
  return Math.round(value);
}

function directionBetween(a, b) {
  return { x: b.x - a.x, y: b.y - a.y };
}

function angleBetweenDegrees(v1, v2) {
  if (vectorLength(v1) === 0 || vectorLength(v2) === 0) {
    return 0;
  }
  let delta = Math.abs(Math.atan2(v1.y, v1.x) - Math.atan2(v2.y, v2.x));
  if (delta > Math.PI) {
    delta = 2 * Math.PI - delta;
  }
  return (delta * 180) / Math.PI;
}

function pieceEndTangent(piece) {
  const points = piece.points;
  return directionBetween(points.at(-2), points.at(-1));
}

function pieceStartTangent(piece) {
  return directionBetween(piece.points[0], piece.points[1]);
}

// Drops on-curves mid-straight within tolerance, without attributes, not at open ends. All masters must agree.
export function removeStraightLinePoints(contours, options = {}) {
  const tolerance = options.tolerance ?? DEFAULT_EXTREMA_MIN_DISTANCE;

  const removablePerContour = contours.map((contour) => {
    const { points, isClosed } = contour;
    const onCurveIndices = points
      .map((point, i) => (point.type ? -1 : i))
      .filter((i) => i >= 0);
    const removable = new Set();
    const minimum = isClosed ? 3 : 2;
    if (onCurveIndices.length <= minimum) {
      return removable;
    }
    for (const [ordinal, pointIndex] of onCurveIndices.entries()) {
      const isEnd = ordinal === 0 || ordinal === onCurveIndices.length - 1;
      if ((!isClosed && isEnd) || hasNonEmptyAttrs(points[pointIndex])) {
        continue;
      }
      // Both neighbours on-curve: both segments are lines.
      const previous = points[(pointIndex - 1 + points.length) % points.length];
      const next = points[(pointIndex + 1) % points.length];
      if (previous.type || next.type) {
        continue;
      }
      if (distanceToSegment(points[pointIndex], previous, next) <= tolerance) {
        removable.add(pointIndex);
      }
    }
    return removable;
  });

  // All masters must agree, and their point counts must match.
  const counts = contours.map((contour) => contour.points.length);
  if (counts.some((count) => count !== counts[0])) {
    return contours;
  }
  const agreed = [...removablePerContour[0]].filter((pointIndex) =>
    removablePerContour.every((removable) => removable.has(pointIndex))
  );
  if (!agreed.length) {
    return contours;
  }
  const drop = new Set(agreed);
  return contours.map((contour) => ({
    points: contour.points.filter((_, i) => !drop.has(i)),
    isClosed: contour.isClosed,
  }));
}

// Adds an on-curve at every interior extremum. Runs after merging (merges can create extrema), making Simplify idempotent. Masters must agree.
export function insertExtremaPoints(contours, options = {}) {
  const minDistance = options.tolerance ?? DEFAULT_EXTREMA_MIN_DISTANCE;
  const piecesPerContour = contours.map((contour) =>
    contour.points.length && !contour.points[0].type
      ? contourToCubicPieces(contour)
      : null
  );
  if (piecesPerContour.some((pieces) => pieces === null)) {
    // A contour starting off-curve cannot be indexed safely; leave all masters alone.
    return contours;
  }

  const splitsPerContour = piecesPerContour.map((pieces, contourIndex) =>
    pieces.map((piece) => {
      const points = contours[contourIndex].points;
      return piece.kind === "cubic"
        ? fittingExtrema(piece.points, minDistance, {
            start: points[piece.startPointIndex].smooth !== true,
            end: points[piece.endPointIndex].smooth !== true,
          })
        : { ts: [], parts: null };
    })
  );
  const rootsPerContour = splitsPerContour.map((splits) =>
    splits.map((split) => split.ts)
  );
  const numSegments = rootsPerContour[0].length;
  if (rootsPerContour.some((roots) => roots.length !== numSegments)) {
    return contours;
  }
  // Drop a segment's extrema unless every master finds the same count.
  for (let s = 0; s < numSegments; s++) {
    const count = rootsPerContour[0][s].length;
    if (rootsPerContour.some((roots) => roots[s].length !== count)) {
      for (const roots of rootsPerContour) {
        roots[s] = [];
      }
    }
  }
  if (rootsPerContour.every((roots) => roots.every((ts) => !ts.length))) {
    return contours;
  }

  return contours.map((contour, contourIndex) => {
    const pieces = piecesPerContour[contourIndex];
    const roots = rootsPerContour[contourIndex];
    const points = [];
    for (const [s, piece] of pieces.entries()) {
      points.push(contour.points[piece.startPointIndex]);
      if (piece.kind !== "cubic" || !roots[s].length) {
        points.push(...piece.points.slice(1, -1));
        continue;
      }
      const parts = splitsPerContour[contourIndex][s].parts;
      for (const [i, part] of parts.entries()) {
        points.push(
          { ...part.points[1], type: "cubic" },
          { ...part.points[2], type: "cubic" }
        );
        if (i < parts.length - 1) {
          points.push({ x: part.points[3].x, y: part.points[3].y, smooth: true });
        }
      }
    }
    if (!contour.isClosed) {
      points.push(contour.points.at(-1));
    }
    return { points: points.map(roundPoint), isClosed: contour.isClosed };
  });
}

// Interior extrema worth a point: drops those within `minDistance` of an end or of each other (matters near cusps).
function interiorExtremaParameters(points, minDistance = DEFAULT_EXTREMA_MIN_DISTANCE) {
  const kept = [];
  const keptPoints = [points[0], points[3]];
  for (const t of cubicExtremaParameters(points)) {
    const splitPoint = cubicPoint(points, t);
    const crowded = keptPoints.some(
      (other) =>
        Math.hypot(splitPoint.x - other.x, splitPoint.y - other.y) <= minDistance
    );
    if (!crowded) {
      kept.push(t);
      keptPoints.push(splitPoint);
    }
  }
  return kept;
}

function sameContour(a, b) {
  return (
    !!a &&
    !!b &&
    a.isClosed === b.isClosed &&
    a.points.length === b.points.length &&
    a.points.every((point, i) => {
      const other = b.points[i];
      return (
        Math.abs(point.x - other.x) <= SAME_POINT_DISTANCE &&
        Math.abs(point.y - other.y) <= SAME_POINT_DISTANCE &&
        (point.type ?? null) === (other.type ?? null)
      );
    })
  );
}

function roundPoint(point) {
  const out = { ...point, x: roundCoordinate(point.x), y: roundCoordinate(point.y) };
  if (out.type === undefined) {
    delete out.type;
  }
  return out;
}

// With `keepSourceIndex`, surviving on-curves keep their original index.
export function rebuildSimplifiedContour(analysis, simplifiedPieces, options = {}) {
  const { sourcePointMap, isClosed } = analysis;
  const originalPoints = analysis.contour.points;

  const makeOnCurvePoint = (key, incomingPiece, outgoingPiece) => {
    let point;
    if (typeof key === "number") {
      const original = originalPoints[key];
      point = { x: roundCoordinate(original.x), y: roundCoordinate(original.y) };
      if (options.keepSourceIndex) {
        point.sourceIndex = key;
      }
      if (original.smooth === true) {
        // Smooth only if still tangent-continuous, allowing the grid's bend: rounding turns a handle by up to atan(0.7 / length).
        const gridBend = (tangent) =>
          (Math.atan(0.7 / Math.max(vectorLength(tangent), 0.7)) * 180) / Math.PI;
        const stillSmooth =
          incomingPiece &&
          outgoingPiece &&
          angleBetweenDegrees(
            pieceEndTangent(incomingPiece),
            pieceStartTangent(outgoingPiece)
          ) <=
            Math.max(
              DEFAULT_MAX_TANGENT_ANGLE,
              gridBend(pieceEndTangent(incomingPiece)) +
                gridBend(pieceStartTangent(outgoingPiece))
            );
        if (stillSmooth) {
          point.smooth = true;
        }
      }
      if (hasNonEmptyAttrs(original)) {
        point.attrs = original.attrs;
      }
    } else {
      // Inserted extrema are smooth by construction.
      const inserted = sourcePointMap.get(key).point;
      point = {
        x: roundCoordinate(inserted.x),
        y: roundCoordinate(inserted.y),
        smooth: true,
      };
    }
    return point;
  };

  const points = [];
  const numPieces = simplifiedPieces.length;
  for (const [i, piece] of simplifiedPieces.entries()) {
    const prevPiece = simplifiedPieces[(i - 1 + numPieces) % numPieces];
    const nextPiece = simplifiedPieces[(i + 1) % numPieces];
    if (i === 0) {
      points.push(makeOnCurvePoint(piece.startKey, isClosed ? prevPiece : null, piece));
    }
    for (const handle of piece.points.slice(1, -1)) {
      const out = {
        x: roundCoordinate(handle.x),
        y: roundCoordinate(handle.y),
      };
      // Fitted candidate handles carry no `type`; take it from the piece.
      const type = handle.type ?? (piece.kind === "cubic" ? "cubic" : undefined);
      if (type) {
        out.type = type;
      }
      points.push(out);
    }
    // Except the closing piece, whose end is the first point.
    const isClosingPiece = isClosed && i === numPieces - 1;
    if (!isClosingPiece) {
      points.push(makeOnCurvePoint(piece.endKey, piece, nextPiece));
    }
  }

  return { points, isClosed };
}

// Returns a new {points, isClosed}, or null if nothing changes.
export function simplifyContour(contour, options = {}) {
  const analysis = classifySimplifyContour(contour, options);
  analysis.contour = contour;
  const runs = buildSimplifyRuns(analysis);

  const runByFirstPiece = new Map();
  for (const run of runs) {
    runByFirstPiece.set(run.pieces[0], run);
  }

  const finalPieces = [];
  for (let i = 0; i < analysis.pieces.length; i++) {
    const piece = analysis.pieces[i];
    const run = runByFirstPiece.get(piece);
    if (run) {
      const simplifiedRun = simplifyRun(run, options);
      finalPieces.push(...simplifiedRun);
      i += run.pieces.length - 1;
    } else {
      finalPieces.push(piece);
    }
  }

  const rebuilt = insertExtremaPoints(
    removeStraightLinePoints(
      [rebuildSimplifiedContour(analysis, finalPieces)],
      options
    ),
    options
  )[0];
  // Judged by comparing with the original: extrema insertion alone counts, and a merge split back apart does not.
  return sameContour(rebuilt, contour) ? null : rebuilt;
}

// Caches span fits on the run: deciding and applying a merge, and every master, ask for the same fit.
function fitSpan(run, start, end) {
  const cache = (run.fits ??= new Map());
  const key = `${start}:${end}`;
  if (!cache.has(key)) {
    const candidatePieces = run.pieces.slice(start, end);
    // Measured against the exact curves, not their whole-unit fits.
    const targets = candidatePieces.map((piece) =>
      piece.sourcePoints ? { ...piece, points: piece.sourcePoints } : piece
    );
    const first = targets[0].points;
    const last = targets.at(-1).points;
    // Check the rounded endpoints too: fractional extrema beside rounded handles can tilt an axis tangent.
    const p0 = roundPoint(candidatePieces[0].points[0]);
    const p3 = roundPoint(candidatePieces.at(-1).points[3]);
    const fitted = fitCubicToSpan(
      targets,
      { x: first[1].x - first[0].x, y: first[1].y - first[0].y },
      { x: last[3].x - last[2].x, y: last[3].y - last[2].y }
    );
    const startDir = startDirection(first);
    const endDir = endDirection(last);
    cache.set(key, {
      pieces: candidatePieces,
      targets,
      candidate: fitted && [p0, roundPoint(fitted[1]), roundPoint(fitted[2]), p3],
      // The closest fit is often lopsided; then the closest one that keeps the curve is used, built on demand.
      keeping: () =>
        startDir &&
        endDir &&
        (targets.length < 2 || spanTurnDegrees(targets) <= MAX_SPAN_TURN_DEGREES)
          ? gridFit(targets, p0, startDir, p3, endDir)
          : null,
    });
  }
  return cache.get(key);
}

// Closest fit, else the closest that keeps curvature; either must fit the original. Null if none.
function acceptedMerge(run, start, end, tolerance, maxTangentAngle) {
  const span = fitSpan(run, start, end);
  const accepts = (candidate) =>
    candidate &&
    fitsOriginal(candidate, span.targets, tolerance) &&
    tangentAngleDegrees(candidate, span.targets) <= maxTangentAngle;
  if (accepts(span.candidate)) {
    return span.candidate;
  }
  if (span.keepingCandidate === undefined) {
    span.keepingCandidate = span.keeping();
  }
  return accepts(span.keepingCandidate) ? span.keepingCandidate : null;
}

export function planRunMerges(run, options = {}) {
  const pieces = run.pieces;
  const tolerance = options.tolerance ?? 0.5;
  const maxTangentAngle = options.maxTangentAngle ?? DEFAULT_MAX_TANGENT_ANGLE;
  const spans = [];
  let start = 0;
  while (start < pieces.length) {
    // Prefer the run's end, then an inflection (where the curve really turns over), then drawn points.
    const inflectionEnds = [];
    const otherEnds = [];
    for (let end = pieces.length - 1; end > start; end--) {
      (pieces[end - 1].endsAtInflection ? inflectionEnds : otherEnds).push(end);
    }
    let acceptedEnd = start + 1;
    for (const end of [pieces.length, ...inflectionEnds, ...otherEnds]) {
      if (end - start === 1) {
        // A single part stops only at the run's end or an inflection.
        if (end === pieces.length || pieces[end - 1].endsAtInflection) {
          break;
        }
        continue;
      }
      if (acceptedMerge(run, start, end, tolerance, maxTangentAngle)) {
        acceptedEnd = end;
        break;
      }
    }
    spans.push([start, acceptedEnd]);
    start = acceptedEnd;
  }
  const keepsDrawnPoint = spans
    .slice(0, -1)
    .some(([, end]) => !pieces[end - 1].endsAtInflection);
  if (run.betweenExtrema && keepsDrawnPoint) {
    return planBetweenExtrema(run, maxTangentAngle) ?? spans;
  }
  return spans;
}

// Closest whole-unit cubic for a span regardless of tolerance, meeting extremum curvature, the tension ceiling and tangents. Null if none.
function closestFit(run, start, end, maxTangentAngle) {
  const span = fitSpan(run, start, end);
  if (span.keepingCandidate === undefined) {
    span.keepingCandidate = span.keeping();
  }
  let best = null;
  for (const candidate of [span.candidate, span.keepingCandidate]) {
    if (
      !candidate ||
      !withinCeiling(candidate) ||
      !endCurvaturesAgree(candidate, span.targets) ||
      tangentAngleDegrees(candidate, span.targets) > maxTangentAngle
    ) {
      continue;
    }
    const deviation = maxCubicDeviation(span.targets, candidate);
    if (!best || deviation < best.deviation) {
      best = { candidate, deviation };
    }
  }
  return best;
}

// A run between two extrema keeps no drawn point: one S-curve, or two curves split at an inflection, whichever is closer.
// Spans carry `true` so applying the plan uses the same fit at any tolerance. Null if neither fits.
function planBetweenExtrema(run, maxTangentAngle) {
  const n = run.pieces.length;
  const options = [[[0, n]]];
  for (let i = 1; i < n; i++) {
    if (run.pieces[i - 1].endsAtInflection) {
      options.push([
        [0, i],
        [i, n],
      ]);
    }
  }
  let best = null;
  for (const spans of options) {
    let deviation = 0;
    for (const [start, end] of spans) {
      if (end - start === 1) {
        continue;
      }
      const fit = closestFit(run, start, end, maxTangentAngle);
      deviation = fit ? Math.max(deviation, fit.deviation) : Infinity;
    }
    if (deviation < (best?.deviation ?? Infinity)) {
      best = { spans, deviation };
    }
  }
  return best ? best.spans.map(([start, end]) => [start, end, true]) : null;
}

export function applyRunPlan(run, spans, options = {}) {
  const pieces = run.pieces;
  const result = [];
  const maxTangentAngle = options.maxTangentAngle ?? DEFAULT_MAX_TANGENT_ANGLE;
  for (const [start, end, closest] of spans) {
    if (end - start === 1) {
      result.push(pieces[start]);
      continue;
    }
    const candidatePieces = run.pieces.slice(start, end);
    const candidate = closest
      ? closestFit(run, start, end, maxTangentAngle)?.candidate
      : acceptedMerge(run, start, end, options.tolerance ?? 0.5, maxTangentAngle);
    if (!candidate) {
      result.push(...candidatePieces);
      continue;
    }
    result.push({
      kind: "cubic",
      mergeable: true,
      points: candidate,
      startKey: candidatePieces[0].startKey,
      endKey: candidatePieces.at(-1).endKey,
      startPointIndex: candidatePieces[0].startPointIndex,
      endPointIndex: candidatePieces.at(-1).endPointIndex,
      sourceSegmentIndex: candidatePieces[0].sourceSegmentIndex,
      merged: true,
      mergedPieces: candidatePieces,
    });
  }
  return rejoinInflectionCuts(result);
}

// Simplifies one contour across compatible masters; runs merge only where all masters agree. Null if incompatible or unchanged.
export function simplifyContourCompatible(contours, options = {}) {
  if (!contours.length) {
    return null;
  }
  const analyze = (insertExtrema, insertInflections) =>
    contours.map((contour) => {
      const analysis = classifySimplifyContour(contour, {
        ...options,
        insertExtrema,
        insertInflections,
      });
      analysis.contour = contour;
      return analysis;
    });
  const structurallyEqual = (analyses) =>
    analyses.every(
      (analysis) =>
        analysis.pieces.length === analyses[0].pieces.length &&
        analysis.pieces.every((piece, i) => piece.kind === analyses[0].pieces[i].kind)
    );

  // Differing extrema would change point counts, so inflections and then extrema are dropped until masters agree.
  const insertExtrema = options.insertExtrema ?? true;
  const attempts = [
    [insertExtrema, options.insertInflections ?? true],
    [insertExtrema, false],
    [false, false],
  ];
  let analyses = null;
  for (const [extrema, inflections] of attempts) {
    const tried = analyze(extrema, inflections);
    if (structurallyEqual(tried)) {
      analyses = tried;
      break;
    }
  }
  if (!analyses) {
    return null;
  }

  const runsPerMaster = analyses.map(buildSimplifyRuns);
  const referenceRuns = runsPerMaster[0];
  const runSpanKey = (run) =>
    `${run.pieces[0].sourceSegmentIndex}:${run.pieces.length}`;
  for (const runs of runsPerMaster.slice(1)) {
    if (
      runs.length !== referenceRuns.length ||
      runs.some((run, i) => runSpanKey(run) !== runSpanKey(referenceRuns[i]))
    ) {
      return null;
    }
  }

  // A run merges only if every master plans identical boundaries.
  const sharedPlans = referenceRuns.map((referenceRun, runIndex) => {
    const plans = runsPerMaster.map((runs) => planRunMerges(runs[runIndex], options));
    const referencePlan = plans[0];
    const allAgree = plans.every(
      (plan) =>
        plan.length === referencePlan.length &&
        plan.every(
          ([s, e], i) => s === referencePlan[i][0] && e === referencePlan[i][1]
        )
    );
    if (allAgree) {
      return referencePlan;
    }
    return referenceRun.pieces.map((_, i) => [i, i + 1]);
  });

  const results = analyses.map((analysis, masterIndex) => {
    const runs = runsPerMaster[masterIndex];
    const runByFirstPiece = new Map();
    for (const [runIndex, run] of runs.entries()) {
      runByFirstPiece.set(run.pieces[0], { run, runIndex });
    }
    const finalPieces = [];
    for (let i = 0; i < analysis.pieces.length; i++) {
      const piece = analysis.pieces[i];
      const entry = runByFirstPiece.get(piece);
      if (entry) {
        const simplifiedRun = applyRunPlan(
          entry.run,
          sharedPlans[entry.runIndex],
          options
        );
        finalPieces.push(...simplifiedRun);
        i += entry.run.pieces.length - 1;
      } else {
        finalPieces.push(piece);
      }
    }
    return rebuildSimplifiedContour(analysis, finalPieces, options);
  });

  const finalResults = insertExtremaPoints(
    removeStraightLinePoints(results, options),
    options
  );
  const changed = finalResults.some((result, i) => !sameContour(result, contours[i]));
  return changed ? finalResults : null;
}

// Balancing can move the curve; keep it only within tolerance, else restore Simplify's handles.
export function keepBalancedWithinTolerance(original, simplified, balanced, tolerance) {
  const originalPolyline = piecesPolyline(contourToCubicPieces(original));
  const simplifiedPieces = contourToCubicPieces(simplified);
  const points = balanced.points.map((point) => ({ ...point }));
  for (const piece of contourToCubicPieces(balanced)) {
    if (piece.kind !== "cubic") {
      continue;
    }
    const before = simplifiedPieces.find(
      (other) => other.startPointIndex === piece.startPointIndex
    );
    const moved = piece.points.some(
      (point, i) => point.x !== before.points[i].x || point.y !== before.points[i].y
    );
    if (!moved) {
      continue;
    }
    const departure = Math.max(
      ...candidatePolyline(piece.points).map((point) =>
        nearestDistance(point, originalPolyline)
      )
    );
    if (departure <= tolerance) {
      continue;
    }
    for (const index of offCurveIndicesBetween(balanced, piece)) {
      points[index] = { ...simplified.points[index] };
    }
  }
  return { ...balanced, points };
}

function offCurveIndicesBetween(contour, piece) {
  const indices = [];
  const n = contour.points.length;
  for (
    let i = (piece.startPointIndex + 1) % n;
    i !== piece.endPointIndex;
    i = (i + 1) % n
  ) {
    indices.push(i);
  }
  return indices;
}
