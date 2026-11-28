import {
  addVectors,
  distance,
  dotVector,
  interpolateVectors,
  intersect,
  normalizeVector,
  subVectors,
  vectorLength,
} from "./vector.js";

function cross(vectorA, vectorB) {
  return vectorA.x * vectorB.y - vectorA.y * vectorB.x;
}

export function snapToGrid(point) {
  return {
    x: Math.round(point.x),
    y: Math.round(point.y),
  };
}

function lineIntersection(p1, p2, p3, p4) {
  const dx1 = p2.x - p1.x;
  const dy1 = p2.y - p1.y;
  const dx2 = p4.x - p3.x;
  const dy2 = p4.y - p3.y;
  const det = dx1 * dy2 - dy1 * dx2;
  const epsilon = 1e-10;
  if (Math.abs(det) < epsilon) {
    return null;
  }
  const dx3 = p1.x - p3.x;
  const dy3 = p1.y - p3.y;
  const t = (dy3 * dx2 - dx3 * dy2) / det;
  const intersection = { x: p1.x + t * dx1, y: p1.y + t * dy1 };
  intersection.t1 = t;
  intersection.t2 = (dx1 * dy3 - dy1 * dx3) / -det;
  return intersection;
}

// Tunni tension: tau = 2(a*c) / (a*d + b*c).
// a=AC, b=AT, c=BD, d=BT, T = intersection of lines AC and BD.
export function calculateSegmentTension(
  offCurvePointA,
  onCurvePointA,
  offCurvePointB,
  onCurvePointB
) {
  const epsilon = 1e-10;
  const a = Math.hypot(
    offCurvePointA.x - onCurvePointA.x,
    offCurvePointA.y - onCurvePointA.y
  );
  if (Math.abs(a) < epsilon) {
    return 0;
  }
  const pointT = lineIntersection(
    onCurvePointA,
    offCurvePointA,
    onCurvePointB,
    offCurvePointB
  );
  if (!pointT) {
    return 0;
  }
  const b = Math.hypot(pointT.x - onCurvePointA.x, pointT.y - onCurvePointA.y);
  const c = Math.hypot(
    offCurvePointB.x - onCurvePointB.x,
    offCurvePointB.y - onCurvePointB.y
  );
  if (Math.abs(c) < epsilon) {
    return 0;
  }
  const d = Math.hypot(pointT.x - onCurvePointB.x, pointT.y - onCurvePointB.y);
  const numerator = 2 * (a * c);
  const denominator = a * d + b * c;
  if (Math.abs(denominator) < epsilon) {
    return 0;
  }
  return numerator / denominator;
}

export function calculateControlHandlePoint(segmentPoints) {
  if (segmentPoints.length !== 4) {
    throw new Error("Segment must have exactly 4 points");
  }

  const [p1, p2, p3, p4] = segmentPoints;

  const tunniPoint = {
    x: (p2.x + p3.x) / 2,
    y: (p2.y + p3.y) / 2,
  };

  return tunniPoint;
}

export function calculateTunniPoint(segmentPoints) {
  if (segmentPoints.length !== 4) {
    throw new Error("Segment must have exactly 4 points");
  }

  const [p1, p2, p3, p4] = segmentPoints;

  const dir1 = normalizeVector(subVectors(p2, p1));
  const dir2 = normalizeVector(subVectors(p3, p4));

  const line1Start = p1;
  const line1End = addVectors(p1, dir1);
  const line2Start = p4;
  const line2End = addVectors(p4, dir2);

  const intersection = intersect(line1Start, line1End, line2Start, line2End);

  return intersection;
}

// Control points moving the Tunni point to `tunniPoint`, keeping handle directions. equalizeDistances equalizes the distances past it; useArithmeticMean averages the originals.
export function calculateControlPointsFromTunni(
  tunniPoint,
  segmentPoints,
  equalizeDistances = false,
  useArithmeticMean = false,
  gridSnapEnabled = false
) {
  const [p1, p2, p3, p4] = segmentPoints;

  const dir1 = normalizeVector(subVectors(p2, p1));
  const dir2 = normalizeVector(subVectors(p3, p4));

  const line1Start = p1;
  const line1End = addVectors(p1, dir1);
  const line2Start = p4;
  const line2End = addVectors(p4, dir2);

  const intersection = intersect(line1Start, line1End, line2Start, line2End);

  if (!intersection) {
    return [p2, p3];
  }

  const origDist1 = distance(p1, p2);
  const origDist2 = distance(p4, p3);

  let targetDist1 = origDist1;
  let targetDist2 = origDist2;

  if (useArithmeticMean) {
    const arithmeticMean = (origDist1 + origDist2) / 2;
    targetDist1 = arithmeticMean;
    targetDist2 = arithmeticMean;
  }

  const distToIntersection1 = distance(p1, intersection);
  const distToIntersection2 = distance(p4, intersection);

  const distToTunni1 = distance(p1, tunniPoint);
  const distToTunni2 = distance(p4, tunniPoint);

  const additionalDist1 = distToTunni1 - distToIntersection1;
  const additionalDist2 = distToTunni2 - distToIntersection2;

  let finalAdditionalDist1 = additionalDist1;
  let finalAdditionalDist2 = additionalDist2;

  if (equalizeDistances) {
    const avgAdditionalDist = (additionalDist1 + additionalDist2) / 2;
    finalAdditionalDist1 = avgAdditionalDist;
    finalAdditionalDist2 = avgAdditionalDist;
  }

  const newDistance1 = targetDist1 + finalAdditionalDist1;
  const newDistance2 = targetDist2 + finalAdditionalDist2;

  const newP2 = {
    x: p1.x + newDistance1 * dir1.x,
    y: p1.y + newDistance1 * dir1.y,
  };

  const newP3 = {
    x: p4.x + newDistance2 * dir2.x,
    y: p4.y + newDistance2 * dir2.y,
  };

  if (gridSnapEnabled) {
    return [snapToGrid(newP2), snapToGrid(newP3)];
  }

  return [newP2, newP3];
}

export function calculateEqualizedControlPoints(segmentPoints) {
  const [p1, p2, p3, p4] = segmentPoints;

  const pt = calculateTunniPoint(segmentPoints);
  if (!pt) return [p2, p3];

  const dist1ToPt = distance(p1, pt);
  const dist4ToPt = distance(p4, pt);
  if (dist1ToPt <= 0 || dist4ToPt <= 0) return [p2, p3];

  const t1 = distance(p1, p2) / dist1ToPt;
  const t2 = distance(p4, p3) / dist4ToPt;

  const targetTension = (t1 + t2) / 2;

  const dir1 = normalizeVector(subVectors(p2, p1));
  const dir2 = normalizeVector(subVectors(p3, p4));

  const newDist1 = targetTension * dist1ToPt;
  const newDist2 = targetTension * dist4ToPt;

  const newP2 = {
    x: p1.x + newDist1 * dir1.x,
    y: p1.y + newDist1 * dir1.y,
  };

  const newP3 = {
    x: p4.x + newDist2 * dir2.x,
    y: p4.y + newDist2 * dir2.y,
  };

  return [newP2, newP3];
}

export function balanceSegment(segmentPoints) {
  const [p1, p2, p3, p4] = segmentPoints;
  const unchanged = [p1, p2, p3, p4];

  const tunniPoint = calculateTunniPoint(segmentPoints);
  if (!tunniPoint) {
    return unchanged; // parallel handle lines: they never cross
  }

  // S-shaped segments have no common tension.
  const chord = subVectors(p4, p1);
  const sideOfStart = cross(chord, subVectors(p2, p1));
  const sideOfEnd = cross(chord, subVectors(p3, p1));
  if (sideOfStart * sideOfEnd < 0) {
    return unchanged;
  }

  // Both handles at one fraction of the way to the Tunni point, by least squares (one projection).
  const rayStart = subVectors(tunniPoint, p1);
  const rayEnd = subVectors(tunniPoint, p4);
  const reachStart = vectorLength(rayStart);
  const reachEnd = vectorLength(rayEnd);
  if (!reachStart || !reachEnd) {
    return unchanged;
  }

  const tensionStart = distance(p1, p2) / reachStart;
  const tensionEnd = distance(p4, p3) / reachEnd;

  const startSquared = reachStart * reachStart;
  const endSquared = reachEnd * reachEnd;
  const between = dotVector(rayStart, rayEnd);
  // Always positive: 4a + 4b > 6*sqrt(a*b).
  const weightTotal = 4 * startSquared + 6 * between + 4 * endSquared;
  if (!weightTotal) {
    return unchanged;
  }

  const balanced =
    ((4 * startSquared + 3 * between) * tensionStart +
      (4 * endSquared + 3 * between) * tensionEnd) /
    weightTotal;

  // Clamped between the two tensions.
  const ratio = Math.min(
    Math.max(balanced, Math.min(tensionStart, tensionEnd)),
    Math.max(tensionStart, tensionEnd)
  );
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return unchanged;
  }

  return [
    p1,
    interpolateVectors(p1, tunniPoint, ratio),
    interpolateVectors(p4, tunniPoint, ratio),
    p4,
  ];
}

export function areDistancesEqualized(segmentPoints) {
  const [p1, p2, p3, p4] = segmentPoints;

  const dist1 = distance(p1, p2);
  const dist2 = distance(p4, p3);

  const tolerance = 0.01;
  return Math.abs(dist1 - dist2) < tolerance;
}

export function areTensionsEqualized(segmentPoints, tolerance = 0.01) {
  const [p1, p2, p3, p4] = segmentPoints;
  const trueTunni = calculateTunniPoint(segmentPoints);
  if (!trueTunni) {
    return true;
  }
  const distStartToTunni = distance(p1, trueTunni);
  const distEndToTunni = distance(p4, trueTunni);
  if (distStartToTunni <= 0 || distEndToTunni <= 0) {
    return true;
  }
  const tension1 = distance(p1, p2) / distStartToTunni;
  const tension2 = distance(p4, p3) / distEndToTunni;
  return Math.abs(tension1 - tension2) < tolerance;
}

export function calculateControlHandleDistance(segmentPoints) {
  if (!Array.isArray(segmentPoints) || segmentPoints.length !== 4) {
    throw new Error("Segment must be an array of exactly 4 points");
  }

  const controlPoint1 = segmentPoints[1];
  const controlPoint2 = segmentPoints[2];

  if (
    !controlPoint1 ||
    !controlPoint2 ||
    typeof controlPoint1.x !== "number" ||
    typeof controlPoint1.y !== "number" ||
    typeof controlPoint2.x !== "number" ||
    typeof controlPoint2.y !== "number"
  ) {
    throw new Error("Control points must have valid x and y coordinates");
  }

  return distance(controlPoint1, controlPoint2);
}

export function calculateOnCurvePointsFromTunni(
  tunniPoint,
  segmentPoints,
  equalizeDistances = true,
  gridSnapEnabled = false
) {
  const [p1, p2, p3, p4] = segmentPoints;

  const dir1 = normalizeVector(subVectors(p2, p1));
  const dir2 = normalizeVector(subVectors(p3, p4));

  const origDist1 = distance(p1, p2);
  const origDist2 = distance(p4, p3);

  const distToTunni1 = distance(p1, tunniPoint);
  const distToTunni2 = distance(p4, tunniPoint);

  const ratio1 = origDist1 / distToTunni1;
  const ratio2 = origDist2 / distToTunni2;

  let finalRatio1, finalRatio2;

  if (equalizeDistances) {
    const avgRatio = (ratio1 + ratio2) / 2;
    finalRatio1 = avgRatio;
    finalRatio2 = avgRatio;
  } else {
    finalRatio1 = ratio1;
    finalRatio2 = ratio2;
  }

  const newDist1 = distToTunni1 * finalRatio1;
  const newDist2 = distToTunni2 * finalRatio2;

  const newP1 = {
    x: tunniPoint.x - newDist1 * dir1.x,
    y: tunniPoint.y - newDist1 * dir1.y,
  };

  const newP4 = {
    x: tunniPoint.x - newDist2 * dir2.x,
    y: tunniPoint.y - newDist2 * dir2.y,
  };

  if (gridSnapEnabled) {
    return [snapToGrid(newP1), p2, p3, snapToGrid(newP4)];
  }
  return [newP1, p2, p3, newP4];
}

// tau = 2ac/(ad+bc) is the harmonic mean of t1 = a/b and t2 = c/d (b, d the reaches to T), so magnitude and balance are independent.

const TENSION_EPSILON = 1e-10;

export function harmonicMeanTension(tensions) {
  const sum = tensions.start + tensions.end;
  return sum > TENSION_EPSILON ? (2 * tensions.start * tensions.end) / sum : 0;
}

export function equalizeTensions(tensions, amount) {
  const r1 = 1 / tensions.start;
  const r2 = 1 / tensions.end;
  const mid = (r1 + r2) / 2;
  return {
    start: 1 / (r1 + amount * (mid - r1)),
    end: 1 / (r2 + amount * (mid - r2)),
  };
}

export function shiftTensions(tensions, increment, maxTension = Infinity) {
  return {
    start: Math.min(tensions.start + increment, Math.max(tensions.start, maxTension)),
    end: Math.min(tensions.end + increment, Math.max(tensions.end, maxTension)),
  };
}

// Shared increment giving harmonic mean `target`; bracketed bisection with a fixed trip count (the mean is monotone).
const TENSION_SHIFT_STEPS = 40;

export function shiftTensionsToMean(tensions, target, maxTension = Infinity) {
  if (!Number.isFinite(target) || target < 0) {
    return tensions;
  }
  // Zero is the bottom: the shorter handle sits on its point; below it the mean reads zero.
  if (target <= TENSION_EPSILON) {
    return shiftTensions(tensions, -Math.min(tensions.start, tensions.end), maxTension);
  }
  const saturated = shiftTensions(tensions, Infinity, maxTension);
  target = Math.min(target, harmonicMeanTension(saturated));
  let low = -Math.min(tensions.start, tensions.end);
  let high = Number.isFinite(maxTension)
    ? Math.max(saturated.start - tensions.start, saturated.end - tensions.end)
    : target + Math.max(tensions.start, tensions.end);
  for (let step = 0; step < TENSION_SHIFT_STEPS; step++) {
    const middle = (low + high) / 2;
    if (harmonicMeanTension(shiftTensions(tensions, middle, maxTension)) < target) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return shiftTensions(tensions, (low + high) / 2, maxTension);
}

// Curvature gizmo: anchors on the curve and drags along the ray toward the true Tunni point, where the curve swells.

const CURVATURE_EPSILON = 1e-10;

// Collapsed handles use the published construction axis.
function handleDirections(segmentPoints, handleAxes) {
  const [p1, p2, p3, p4] = segmentPoints;
  const drawn = [subVectors(p2, p1), subVectors(p3, p4)];
  // normalizeVector returns zero vectors unchanged.
  const asDirection = (vector) =>
    vector && Math.hypot(vector.x, vector.y) > CURVATURE_EPSILON
      ? normalizeVector(vector)
      : null;
  return drawn.map(
    (vector, index) => asDirection(vector) ?? asDirection(handleAxes?.[index])
  );
}

function tangentIntersection(segmentPoints, handleAxes) {
  const directions = handleDirections(segmentPoints, handleAxes);
  if (!directions[0] || !directions[1]) {
    return null;
  }
  const [start, , , end] = segmentPoints;
  return intersect(
    start,
    addVectors(start, directions[0]),
    end,
    addVectors(end, directions[1])
  );
}

// At the point furthest from the chord; on an S the larger bump wins.
export function calculateCurvatureGizmoPoint(segmentPoints) {
  const [p1, p2, p3, p4] = segmentPoints;
  const pointAt = (t) => {
    const s = 1 - t;
    const [w1, w2, w3, w4] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    return {
      x: w1 * p1.x + w2 * p2.x + w3 * p3.x + w4 * p4.x,
      y: w1 * p1.y + w2 * p2.y + w3 * p3.y + w4 * p4.y,
    };
  };
  const middle = {
    x: (p1.x + 3 * p2.x + 3 * p3.x + p4.x) / 8,
    y: (p1.y + 3 * p2.y + 3 * p3.y + p4.y) / 8,
  };
  const chord = subVectors(p4, p1);
  if (!(vectorLength(chord) > CURVATURE_EPSILON)) {
    return middle;
  }
  // Extreme where the curve is parallel to the chord: cross(chord, B'(t)) = 0, a quadratic in t.
  const a = cross(chord, subVectors(p2, p1));
  const b = cross(chord, subVectors(p3, p2));
  const c = cross(chord, subVectors(p4, p3));
  const quadratic = a - 2 * b + c;
  const linear = 2 * (b - a);
  const roots = [];
  if (Math.abs(quadratic) > CURVATURE_EPSILON) {
    const discriminant = linear * linear - 4 * quadratic * a;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      roots.push(
        (-linear + root) / (2 * quadratic),
        (-linear - root) / (2 * quadratic)
      );
    }
  } else if (Math.abs(linear) > CURVATURE_EPSILON) {
    roots.push(-a / linear);
  }
  const reach = (point) => Math.abs(cross(chord, subVectors(point, p1)));
  const bumps = roots
    .filter((t) => t > 0 && t < 1)
    .map((t) => ({ t, reach: reach(pointAt(t)) }))
    .sort((one, other) => other.reach - one.reach);
  const best = bumps[0];
  if (!best || !(best.reach > CURVATURE_EPSILON)) {
    return middle;
  }
  // Near flat, or with two similar bumps, the apex jumps; the gizmo slides toward the middle in proportion to flatness.
  const chordLength = vectorLength(chord);
  const flatness = best.reach / (chordLength * chordLength);
  const sway = bumps.length > 1 ? 1 - bumps[1].reach / best.reach : 1;
  const weight = Math.min(1, flatness / GIZMO_APEX_FLATNESS) * sway;
  return pointAt(0.5 + (best.t - 0.5) * weight);
}

// Bulge height / chord below which the gizmo starts sliding toward the middle.
const GIZMO_APEX_FLATNESS = 0.08;

// Alt drag: one handle follows the drag along its line; the other adjusts to keep the leading end's curvature (Harmonic Move).
// Start curvature: (2/3) cross(P1-P0, P2-P1) / |P1-P0|^3.
export function calculateHarmonicHandleDrag(segmentPoints, delta, lead) {
  if (lead === 1) {
    const reversed = calculateHarmonicHandleDrag(
      [...segmentPoints].reverse(),
      delta,
      0
    );
    return reversed ? [reversed[1], reversed[0]] : null;
  }
  const [p0, p1, p2, p3] = segmentPoints;
  const nearLength = distance(p0, p1);
  const farLength = distance(p3, p2);
  if (!(nearLength > CURVATURE_EPSILON) || !(farLength > CURVATURE_EPSILON)) {
    return null;
  }
  const u = normalizeVector(subVectors(p1, p0));
  const v = normalizeVector(subVectors(p2, p3));
  const alongChord = cross(u, subVectors(p3, p0));
  const perFarUnit = cross(u, v);
  if (Math.abs(perFarUnit) < CURVATURE_EPSILON) {
    return null;
  }
  const kept = (alongChord + farLength * perFarUnit) / (nearLength * nearLength);
  const nextNear = Math.max(nearLength + dotVector(delta, u), 0);
  // Stops at zero; a negative length would reverse the curve.
  const nextFar = Math.max((kept * nextNear * nextNear - alongChord) / perFarUnit, 0);
  return [
    { x: p0.x + u.x * nextNear, y: p0.y + u.y * nextNear },
    { x: p3.x + v.x * nextFar, y: p3.y + v.y * nextFar },
  ];
}

// The handle whose line the drag follows more closely, chosen once per gesture.
export function harmonicDragLead(segmentPoints, delta) {
  const [p0, p1, p2, p3] = segmentPoints;
  const u = normalizeVector(subVectors(p1, p0));
  const v = normalizeVector(subVectors(p2, p3));
  return Math.abs(dotVector(delta, u)) >= Math.abs(dotVector(delta, v)) ? 0 : 1;
}

// Null for parallel handle lines: no Tunni point, no control.
export function calculateCurvatureGizmoAxis(segmentPoints, handleAxes) {
  const tunniPoint = tangentIntersection(segmentPoints, handleAxes);
  if (!tunniPoint) {
    return null;
  }
  const toTunni = subVectors(tunniPoint, calculateCurvatureGizmoPoint(segmentPoints));
  const reach = Math.hypot(toTunni.x, toTunni.y);
  if (!(reach > CURVATURE_EPSILON)) {
    return null;
  }
  return { x: toTunni.x / reach, y: toTunni.y / reach };
}

// Only the component along the axis counts; both tensions change equally. Null where the control does not exist.
export function calculateCurvatureDragScale(segmentPoints, handleAxes = null) {
  const tunniPoint = tangentIntersection(segmentPoints, handleAxes);
  const directions = handleDirections(segmentPoints, handleAxes);
  if (!tunniPoint || !directions[0] || !directions[1]) {
    return null;
  }
  const [startPoint, controlPoint1, controlPoint2, endPoint] = segmentPoints;
  // Reach along the handle axis: splayed handles meet behind both ends. A reach behind is no limit.
  const reaches = [
    signedReach(startPoint, directions[0], tunniPoint),
    signedReach(endPoint, directions[1], tunniPoint),
  ];
  const lengths = [
    distance(startPoint, controlPoint1),
    distance(endPoint, controlPoint2),
  ];
  // Without a reach ahead, the handle length is the unit.
  const units = reaches.map((reach, index) =>
    reach > CURVATURE_EPSILON ? reach : lengths[index]
  );
  if (units.some((unit) => !(unit > CURVATURE_EPSILON))) {
    return null;
  }
  return {
    directions,
    reaches,
    units,
    lengths,
    tensions: units.map((unit, index) => lengths[index] / unit),
  };
}

export function calculateControlPointsFromCurvatureDelta(
  delta,
  segmentPoints,
  {
    maxTension = 1,
    axisSegmentPoints = segmentPoints,
    allowCollapse = false,
    handleAxes = null,
    axisHandleAxes = handleAxes,
  } = {}
) {
  const axis = calculateCurvatureGizmoAxis(axisSegmentPoints, axisHandleAxes);
  const scale = calculateCurvatureDragScale(segmentPoints, handleAxes);
  if (!axis || !scale) {
    return null;
  }
  const { directions, units, tensions } = scale;
  const [startPoint, , , endPoint] = segmentPoints;
  const [startReach, endReach] = scale.reaches;
  const [startUnit, endUnit] = units;
  const [startTension, endTension] = tensions;

  // Half the summed reach converts drag distance to tension, so each handle tracks the pointer.
  let increment = (2 * dotVector(delta, axis)) / (startUnit + endUnit);

  increment = Math.max(
    increment,
    -(allowCollapse
      ? Math.max(startTension, endTension)
      : Math.min(startTension, endTension))
  );

  const place = (from, direction, unit, tension, reach) => {
    const movedTension = Math.max(
      reach > CURVATURE_EPSILON
        ? Math.min(tension + increment, Math.max(tension, maxTension))
        : tension + increment,
      0
    );
    const length = movedTension * unit;
    return { x: from.x + direction.x * length, y: from.y + direction.y * length };
  };
  return [
    place(startPoint, directions[0], startUnit, startTension, startReach),
    place(endPoint, directions[1], endUnit, endTension, endReach),
  ];
}

// Tension is a fraction of the reach to the tangent intersection, so callers must check it lies ahead of both ends.
export function hasForwardTangentIntersection(segmentPoints) {
  if (segmentPoints?.length !== 4 || segmentPoints.some((point) => !point)) {
    return false;
  }
  const [startPoint, controlPoint1, controlPoint2, endPoint] = segmentPoints;
  const tunniPoint = calculateTunniPoint(segmentPoints);
  if (!tunniPoint) {
    return false;
  }
  const directions = handleDirections(segmentPoints);
  if (!directions[0] || !directions[1]) {
    return false;
  }
  return (
    signedReach(startPoint, directions[0], tunniPoint) > CURVATURE_EPSILON &&
    signedReach(endPoint, directions[1], tunniPoint) > CURVATURE_EPSILON
  );
}

// Signed: negative when behind the on-curve.
function signedReach(onCurvePoint, direction, tunniPoint) {
  return dotVector(subVectors(tunniPoint, onCurvePoint), direction);
}

// Each handle is tension times its distance to the tangent crossing: 0 chamfer, 1 on the corner.
export function computeTunniHandleLengths(
  startPoint,
  startDir,
  endPoint,
  endDir,
  tension
) {
  const dir1 = normalizeVector(startDir);
  const dir2 = normalizeVector(endDir);
  const line1End = addVectors(startPoint, dir1);
  const line2End = addVectors(endPoint, dir2);

  const intersection = intersect(startPoint, line1End, endPoint, line2End);
  if (
    intersection &&
    Number.isFinite(intersection.t1) &&
    Number.isFinite(intersection.t2)
  ) {
    const distStartToTunni = Math.abs(intersection.t1);
    const distEndToTunni = Math.abs(intersection.t2);
    return {
      startLen: distStartToTunni * tension,
      endLen: distEndToTunni * tension,
    };
  }

  const distTotal = distance(startPoint, endPoint);
  const fallbackLen = (distTotal * tension) / 2;
  return { startLen: fallbackLen, endLen: fallbackLen };
}
