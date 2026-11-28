import { Bezier } from "bezier-js";
import { PathHitTester } from "./path-hit-tester.js";
import { VarPackedPath } from "./var-path.js";

// Max overlap past the corner, in font units. Each corner uses the largest whole distance that stays in the black.
const OVERLAP_DISTANCE = 10;

// Outer corners are white at every distance; they still split with this overlap so all sources get the same points.
const MIN_OVERLAP_DISTANCE = 1;

// Slanted, so that the test ray does not run along a straight outline edge.
const BLACK_TEST_RAY = { x: 0.8191520442889918, y: 0.573576436351046 };

// Each side continues past the corner along its own path: curves are extrapolated (de Casteljau with t outside 0..1),
// keeping curvature at the corner; straights are lengthened.
function lerpPoint(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// de Casteljau at t, both halves. t outside [0, 1] is legal: the halves are then the curve continued, not cut.
function splitCubicAtT(points, t) {
  const [p1, p2, p3, p4] = points;
  const p12 = lerpPoint(p1, p2, t);
  const p23 = lerpPoint(p2, p3, t);
  const p34 = lerpPoint(p3, p4, t);
  const p123 = lerpPoint(p12, p23, t);
  const p234 = lerpPoint(p23, p34, t);
  const p1234 = lerpPoint(p123, p234, t);
  return [
    [p1, p12, p123, p1234],
    [p1234, p234, p34, p4],
  ];
}

function cubicArcLength(points) {
  const [p1, p2, p3, p4] = points;
  return new Bezier(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y, p4.x, p4.y).length();
}

function extendLine(from, to, distance) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!length) {
    return { x: to.x, y: to.y };
  }
  return {
    x: to.x + (dx / length) * distance,
    y: to.y + (dy / length) * distance,
  };
}

function extendSegment(segment, startDistance, endDistance) {
  if (segment.kind !== "cubic") {
    // Lines and quadratics extend along their chord.
    const [first] = segment.points;
    const last = segment.points[segment.points.length - 1];
    const points = [...segment.points];
    if (endDistance) {
      points[points.length - 1] = extendLine(first, last, endDistance);
    }
    if (startDistance) {
      points[0] = extendLine(last, first, startDistance);
    }
    return { ...segment, points };
  }
  let points = segment.points;
  if (endDistance) {
    points = extendCubic(points, endDistance, true);
  }
  if (startDistance) {
    points = extendCubic(points, startDistance, false);
  }
  return { ...segment, points };
}

// Parameter step for a distance in font units, by bisection on added arc length (parameter is not arc length,
// and extrapolated cubics bend harder further out).
const EXTENSION_SEARCH_STEPS = 40;

function extendCubic(points, distance, atEnd) {
  const base = cubicArcLength(points);
  if (!base) {
    return points;
  }
  const extendedBy = (step) => {
    const extended = atEnd
      ? splitCubicAtT(points, 1 + step)[0]
      : splitCubicAtT(points, -step)[1];
    return { extended, added: cubicArcLength(extended) - base };
  };
  let high = distance / base;
  for (
    let i = 0;
    i < EXTENSION_SEARCH_STEPS && extendedBy(high).added < distance;
    i++
  ) {
    high *= 2;
  }
  let low = 0;
  for (let i = 0; i < EXTENSION_SEARCH_STEPS; i++) {
    const middle = (low + high) / 2;
    if (extendedBy(middle).added < distance) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return extendedBy((low + high) / 2).extended;
}

// Nonzero fill at a point: winding of the crossings ahead. measureRay assumes the ray starts in a span, so it cannot be used.
function makeBlackTest(path) {
  const hitTester = new PathHitTester(path, path.getControlBounds());
  return (point) => {
    let winding = 0;
    for (const crossing of hitTester.rayIntersections(point, BLACK_TEST_RAY)) {
      const along =
        (crossing.x - point.x) * BLACK_TEST_RAY.x +
        (crossing.y - point.y) * BLACK_TEST_RAY.y;
      if (along > 0) {
        winding += crossing.winding;
      }
    }
    return winding !== 0;
  };
}

function edgeIsBlack(a, b, isBlack) {
  // One sample per unit: the longest edge is 2 * OVERLAP_DISTANCE.
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  for (let i = 1; i < steps; i++) {
    if (!isBlack(lerpPoint(a, b, i / steps))) {
      return false;
    }
  }
  return true;
}

// Stops at the first white unit, so a tail that leaves and re-enters the black does not count.
function cornerDistance(incoming, outgoing, isBlack) {
  let distance = MIN_OVERLAP_DISTANCE;
  for (let d = 1; d <= OVERLAP_DISTANCE; d++) {
    const incomingTip = extendSegment(incoming, 0, d).points.at(-1);
    const outgoingTip = extendSegment(outgoing, d, 0).points[0];
    if (
      !isBlack(incomingTip) ||
      !isBlack(outgoingTip) ||
      !edgeIsBlack(incomingTip, outgoingTip, isBlack)
    ) {
      break;
    }
    distance = Math.max(distance, d);
  }
  return distance;
}

// Segments between on-curves, with their start and end point indices.
function contourSegments(points, isClosed) {
  const onCurveIndices = points
    .map((point, index) => (point.type ? -1 : index))
    .filter((index) => index >= 0);
  if (onCurveIndices.length < 2) {
    return [];
  }
  const segments = [];
  const lastPair = isClosed ? onCurveIndices.length : onCurveIndices.length - 1;
  for (let i = 0; i < lastPair; i++) {
    const startIndex = onCurveIndices[i];
    const endIndex = onCurveIndices[(i + 1) % onCurveIndices.length];
    const controlIndices = [];
    for (
      let j = (startIndex + 1) % points.length;
      j !== endIndex;
      j = (j + 1) % points.length
    ) {
      controlIndices.push(j);
    }
    const controls = controlIndices.map((j) => points[j]);
    segments.push({
      startIndex,
      endIndex,
      controlIndices,
      kind: controls.length === 2 ? "cubic" : controls.length === 1 ? "quad" : "line",
      points: [points[startIndex], ...controls, points[endIndex]],
    });
  }
  return segments;
}

function overlapContour(unpacked, selectedIndices, isBlack) {
  const { points, isClosed } = unpacked;
  const segments = contourSegments(points, isClosed);
  if (!segments.length) {
    return null;
  }
  // Only joins of two segments are corners: open ends have no second side, and smooth points have no corner to open.
  const corners = new Set(
    [...selectedIndices].filter(
      (index) =>
        !points[index]?.type &&
        !points[index].smooth &&
        segments.some((segment) => segment.startIndex === index) &&
        segments.some((segment) => segment.endIndex === index)
    )
  );
  if (!corners.size) {
    return null;
  }
  const distances = new Map();
  for (const corner of corners) {
    distances.set(
      corner,
      cornerDistance(
        segments.find((segment) => segment.endIndex === corner),
        segments.find((segment) => segment.startIndex === corner),
        isBlack
      )
    );
  }
  const extended = segments.map((segment) =>
    extendSegment(
      segment,
      distances.get(segment.startIndex) ?? 0,
      distances.get(segment.endIndex) ?? 0
    )
  );

  // Keep type, name and smooth flags; bare positions would turn extended handles into corners.
  const newPoints = [];
  const carry = (index, position) => ({
    ...points[index],
    x: position.x,
    y: position.y,
  });
  for (const segment of extended) {
    const [start, ...rest] = segment.points;
    const end = rest.pop();
    // The corner splits into two crossing, non-smooth points.
    newPoints.push({
      ...carry(segment.startIndex, start),
      ...(corners.has(segment.startIndex) ? { smooth: false } : {}),
    });
    rest.forEach((control, i) => {
      newPoints.push(carry(segment.controlIndices[i], control));
    });
    if (corners.has(segment.endIndex)) {
      newPoints.push({ ...carry(segment.endIndex, end), smooth: false });
    } else if (!isClosed && segment === extended.at(-1)) {
      newPoints.push(carry(segment.endIndex, end));
    }
  }
  return { points: newPoints, isClosed };
}

export function addOverlap(path, selectedPointIndices) {
  if (!(path instanceof VarPackedPath)) {
    throw new Error("Path is not a VarPackedPath instance");
  }
  if (!Array.isArray(selectedPointIndices) || !selectedPointIndices.length) {
    return path;
  }
  const newPath = path.copy();
  const selected = new Set(selectedPointIndices);
  // The source path, so that one corner's overlap does not count as black for the next.
  const isBlack = makeBlackTest(path);
  for (let contourIndex = 0; contourIndex < newPath.numContours; contourIndex++) {
    const startPoint = newPath.getAbsolutePointIndex(contourIndex, 0);
    const numPoints = newPath.getNumPointsOfContour(contourIndex);
    const contourSelection = [];
    for (let i = 0; i < numPoints; i++) {
      if (selected.has(startPoint + i)) {
        contourSelection.push(i);
      }
    }
    if (!contourSelection.length) {
      continue;
    }
    const result = overlapContour(
      newPath.getUnpackedContour(contourIndex),
      contourSelection,
      isBlack
    );
    if (result) {
      newPath.setUnpackedContour(contourIndex, result);
    }
  }
  return newPath;
}
