import { Bezier } from "bezier-js";
import {
  chordLengthParameterize,
  generateBezierPoints,
  parameterizeAgainstCubic,
} from "./fit-cubic.js";
import { cubicPointAt, splitCubicAt } from "./offset-contour.js";

// Slides an on-curve along its contour, keeping its slot, attributes and the point count. The traveled segment keeps its shape; the far one is refit.
// Contours are {points, isClosed}; cubic off-curves have type "cubic". The closing segment's handles sit at the array tail.

// {previous, next} segments beside an on-curve; null at an open end. Segment: {startIndex, endIndex, handles, points, kind: "line" | "cubic"}.
export function getAdjacentSegments(contour, pointIndex) {
  const { points, isClosed } = contour;
  const point = points?.[pointIndex];
  if (!point || point.type) {
    return { previous: null, next: null };
  }
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  const k = onCurveIndices.indexOf(pointIndex);
  if (k < 0) {
    return { previous: null, next: null };
  }
  const segment = (fromK, toK) => {
    const startIndex = onCurveIndices[fromK];
    const endIndex = onCurveIndices[toK];
    // The wrapping segment's handles are at the array tail.
    const handles =
      endIndex > startIndex
        ? points.slice(startIndex + 1, endIndex)
        : points.slice(startIndex + 1);
    return {
      startIndex,
      endIndex,
      handles,
      points: [points[startIndex], ...handles, points[endIndex]],
      kind: handles.length === 0 ? "line" : "cubic",
    };
  };
  const last = onCurveIndices.length - 1;
  return {
    previous:
      k > 0 ? segment(k - 1, k) : isClosed && last > 0 ? segment(last, k) : null,
    next: k < last ? segment(k, k + 1) : isClosed && last > 0 ? segment(k, 0) : null,
  };
}

export function projectPointToSegment(segment, pointer) {
  if (segment.kind === "line") {
    const [a, b] = segment.points;
    const span = { x: b.x - a.x, y: b.y - a.y };
    const length2 = span.x * span.x + span.y * span.y;
    const t = length2
      ? Math.min(
          1,
          Math.max(
            0,
            ((pointer.x - a.x) * span.x + (pointer.y - a.y) * span.y) / length2
          )
        )
      : 0;
    return { t, point: { x: a.x + span.x * t, y: a.y + span.y * t } };
  }
  const projected = new Bezier(segment.points).project(pointer);
  const t = Math.min(1, Math.max(0, projected.t));
  return { t, point: { x: projected.x, y: projected.y } };
}

// The nearer of the two projections, measured on the mouse-down snapshot. Returns {side, t, point} or null.
export function chooseSlideInterval(adjacent, pointer, originalPoint) {
  const candidates = [];
  for (const side of ["previous", "next"]) {
    const segment = adjacent[side];
    if (!segment) {
      continue;
    }
    const { t, point } = projectPointToSegment(segment, pointer);
    candidates.push({
      side,
      t,
      point,
      distance: Math.hypot(pointer.x - point.x, pointer.y - point.y),
    });
  }
  if (!candidates.length) {
    return null;
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const { side, t, point } = candidates[0];
  return { side, t, point };
}

// Splits at t; returns the replacement handles (five points for a cubic, one for a line) and the split location.
export function splitSegmentAt(segmentPoints, t) {
  const parameter = Math.min(1, Math.max(0, t));
  if (segmentPoints.length === 2) {
    const [a, b] = segmentPoints;
    const point = {
      x: a.x + (b.x - a.x) * parameter,
      y: a.y + (b.y - a.y) * parameter,
    };
    return { replacement: [point], point };
  }
  const { first, second } = splitCubicAt(segmentPoints, parameter);
  const [, h1, h2, at] = first;
  const [, h3, h4] = second;
  const point = { x: at.x, y: at.y };
  return {
    replacement: [
      { x: h1.x, y: h1.y, type: "cubic" },
      { x: h2.x, y: h2.y, type: "cubic" },
      point,
      { x: h3.x, y: h3.y, type: "cubic" },
      { x: h4.x, y: h4.y, type: "cubic" },
    ],
    point,
  };
}

// Contour with the point slid to t (clamped 0..1). The traveled segment takes the kept piece; the far one is refit (refitFarSegment).
// Returns {points, isClosed, movedPointIndex} or null.
export function makeSlideCandidate(contour, pointIndex, side, t) {
  const adjacent = getAdjacentSegments(contour, pointIndex);
  const segment = side === "previous" ? adjacent.previous : adjacent.next;
  const point = contour.points?.[pointIndex];
  if (!segment || !point || point.type) {
    return null;
  }
  const { replacement, point: destination } = splitSegmentAt(segment.points, t);
  // Toward the previous on-curve keep the first piece, toward the next the second.
  const handles =
    replacement.length === 1
      ? []
      : side === "previous"
        ? replacement.slice(0, 2)
        : replacement.slice(3);
  const newPoints = [...contour.points];
  newPoints[pointIndex] = { ...point, x: destination.x, y: destination.y };
  // Kept handles overwrite the slots, preserving each slot's attributes (ribbon handle ids).
  const firstHandleIndex = segment.startIndex + 1;
  for (let i = 0; i < handles.length; i++) {
    const slot = firstHandleIndex + i;
    newPoints[slot] = { ...contour.points[slot], x: handles[i].x, y: handles[i].y };
  }
  refitFarSegment(newPoints, adjacent, side, replacement, destination);
  return { points: newPoints, isClosed: contour.isClosed, movedPointIndex: pointIndex };
}

// Refits the far segment to the passed piece plus the old far segment: handle directions from the path tangents, lengths by least squares.
// At a corner it keeps its own handle directions.
function refitFarSegment(newPoints, adjacent, side, replacement, destination) {
  const far = side === "previous" ? adjacent.next : adjacent.previous;
  const traveled = side === "previous" ? adjacent.previous : adjacent.next;
  if (!far?.handles.length) return;
  if (isCornerBetween(traveled, far, side)) {
    dragCornerFarSegment(newPoints, far, side, destination);
    return;
  }
  const fit = passedFitTarget(far, traveled, side, replacement, destination);
  if (!fit) return;
  const { samples, leftTangent, rightTangent } = fit;
  // fitCubic stops early with visible drift; iterate to convergence.
  let parameters = chordLengthParameterize(samples);
  let bezier;
  for (let i = 0; i < FIT_ITERATIONS; i++) {
    bezier = generateBezierPoints(samples, parameters, leftTangent, rightTangent);
    parameters = parameterizeAgainstCubic(bezier, samples, parameters);
  }
  const [, h1, h2] = bezier;
  const first = far.startIndex + 1;
  newPoints[first] = { ...newPoints[first], x: h1.x, y: h1.y };
  newPoints[first + 1] = { ...newPoints[first + 1], x: h2.x, y: h2.y };
}

// Corner test from geometry (drawn contours often omit `smooth`). Flagged-smooth points stay smooth.
function isCornerBetween(traveled, far, side) {
  const point = side === "previous" ? far.points[0] : far.points.at(-1);
  if (point.smooth === true) return false;
  const alongTraveled =
    side === "previous"
      ? unitToward(point, [...traveled.points].reverse())
      : unitToward(point, traveled.points);
  const alongFar =
    side === "previous"
      ? unitToward(point, far.points)
      : unitToward(point, [...far.points].reverse());
  if (!alongTraveled || !alongFar) return false;
  const dot = alongTraveled.x * alongFar.x + alongTraveled.y * alongFar.y;
  return dot > -Math.cos(CORNER_ANGLE_TOLERANCE);
}

// Smooth: the far segment must draw the passed piece too.
function passedFitTarget(far, traveled, side, replacement, destination) {
  const passed =
    traveled.kind === "line"
      ? side === "previous"
        ? [destination, traveled.points.at(-1)]
        : [traveled.points[0], destination]
      : side === "previous"
        ? [destination, replacement[3], replacement[4], traveled.points.at(-1)]
        : [traveled.points[0], replacement[0], replacement[1], destination];
  const pieces = side === "previous" ? [passed, far.points] : [far.points, passed];
  const leftTangent = unitToward(pieces[0][0], pieces[0]);
  const rightTangent = unitToward(pieces[1].at(-1), [...pieces[1]].reverse());
  if (!leftTangent || !rightTangent) return null;
  const samples = [];
  for (const [p, piece] of pieces.entries()) {
    for (let i = p ? 1 : 0; i <= FIT_SAMPLES; i++) {
      samples.push(evaluatePiece(piece, i / FIT_SAMPLES));
    }
  }
  return { samples, leftTangent, rightTangent };
}

// Corner: the far segment keeps its shape, its point end dragged with the drag fading to the far anchor. Only handle lengths change.
function dragCornerFarSegment(newPoints, far, side, destination) {
  const [p0, p1, p2, p3] = far.points;
  const point = side === "previous" ? p0 : p3;
  const shift = { x: destination.x - point.x, y: destination.y - point.y };
  const [w1, w2] = side === "previous" ? [2 / 3, 1 / 3] : [1 / 3, 2 / 3];
  const start = side === "previous" ? destination : p0;
  const end = side === "previous" ? p3 : destination;
  const handleAlong = (anchor, oldAnchor, handle, weight) => {
    const direction = unitToward(oldAnchor, [handle]);
    if (!direction) return { x: anchor.x, y: anchor.y };
    const dragged = { x: handle.x + shift.x * weight, y: handle.y + shift.y * weight };
    const length = Math.max(
      0,
      (dragged.x - anchor.x) * direction.x + (dragged.y - anchor.y) * direction.y
    );
    return { x: anchor.x + direction.x * length, y: anchor.y + direction.y * length };
  };
  const h1 = handleAlong(start, p0, p1, w1);
  const h2 = handleAlong(end, p3, p2, w2);
  const first = far.startIndex + 1;
  newPoints[first] = { ...newPoints[first], x: h1.x, y: h1.y };
  newPoints[first + 1] = { ...newPoints[first + 1], x: h2.x, y: h2.y };
}

// Radians; directions this close to opposite count as smooth.
const CORNER_ANGLE_TOLERANCE = 0.01;
const FIT_SAMPLES = 32;
const FIT_ITERATIONS = 50;

function unitToward(from, points) {
  for (const p of points) {
    const length = Math.hypot(p.x - from.x, p.y - from.y);
    if (length > 1e-9)
      return { x: (p.x - from.x) / length, y: (p.y - from.y) / length };
  }
  return null;
}

function evaluatePiece(piece, t) {
  if (piece.length === 2) {
    return {
      x: piece[0].x + (piece[1].x - piece[0].x) * t,
      y: piece[0].y + (piece[1].y - piece[0].y) * t,
    };
  }
  return cubicPointAt(piece, t);
}

function isSmoothBetween(adjacent) {
  return (
    !!adjacent.previous &&
    !!adjacent.next &&
    !isCornerBetween(adjacent.previous, adjacent.next, "previous")
  );
}

// Slidable segments. A tension point slides only along its straight. Returns {previous, next}.
export function getSlidableSegments(contour, pointIndex) {
  const adjacent = getAdjacentSegments(contour, pointIndex);
  if (!isSmoothBetween(adjacent) || adjacent.previous.kind === adjacent.next.kind) {
    return adjacent;
  }
  return adjacent.previous.kind === "line"
    ? { previous: adjacent.previous, next: null }
    : { previous: null, next: adjacent.next };
}

// Can slide with other selected points: a smooth point with segments on both sides, or a bare corner.
export function canSlideTogether(contour, pointIndex) {
  const adjacent = getAdjacentSegments(contour, pointIndex);
  const segments = [adjacent.previous, adjacent.next].filter(Boolean);
  if (!segments.length) return false;
  return (
    isSmoothBetween(adjacent) || segments.every((segment) => segment.kind === "line")
  );
}

// Same sides and segment kinds; masters that disagree are refused.
export function slideIntervalsCompatible(adjacentA, adjacentB) {
  for (const side of ["previous", "next"]) {
    const a = adjacentA?.[side];
    const b = adjacentB?.[side];
    if (!a !== !b || (a && b && a.kind !== b.kind)) {
      return false;
    }
  }
  return true;
}

export function slidePointOnContour(contour, pointIndex, pointer, options = {}) {
  const adjacent = getAdjacentSegments(contour, pointIndex);
  if (!adjacent.previous && !adjacent.next) {
    return null;
  }
  const destination = chooseSlideInterval(
    adjacent,
    pointer,
    contour.points[pointIndex]
  );
  if (!destination) {
    return null;
  }
  const candidate = makeSlideCandidate(
    contour,
    pointIndex,
    destination.side,
    destination.t
  );
  return candidate ? { ...candidate, side: destination.side, t: destination.t } : null;
}

// Rounds moved points without breaking smooth points: handles stay on one line through the rounded position (the unmoved handle's, else the longer's).
export function roundSlideCandidate(contour, candidate) {
  const original = contour.points;
  const moved = (i) =>
    candidate.points[i].x !== original[i]?.x ||
    candidate.points[i].y !== original[i]?.y;
  const points = candidate.points.map((point, i) =>
    moved(i) ? { ...point, x: Math.round(point.x), y: Math.round(point.y) } : point
  );
  const count = points.length;
  const at = (i) => (i + count) % count;
  for (let i = 0; i < count; i++) {
    if (original[i].type) continue;
    const before = at(i - 1);
    const after = at(i + 1);
    if (!contour.isClosed && (i === 0 || i === count - 1)) continue;
    if (!original[before].type || !original[after].type) continue;
    if (!moved(i) && !moved(before) && !moved(after)) continue;
    // Smooth by flag or by geometry; flagged points whose handles drifted are straightened too.
    const inward = unitToward(original[i], [original[before]]);
    const outward = unitToward(original[i], [original[after]]);
    if (!inward || !outward) continue;
    const straight =
      inward.x * outward.x + inward.y * outward.y <= -Math.cos(CORNER_ANGLE_TOLERANCE);
    if (!straight && original[i].smooth !== true) continue;
    const anchor = points[i];
    const length = (j) => Math.hypot(points[j].x - anchor.x, points[j].y - anchor.y);
    let keep;
    if (!moved(before) && !moved(i)) keep = before;
    else if (!moved(after) && !moved(i)) keep = after;
    else keep = length(before) >= length(after) ? before : after;
    const other = keep === before ? after : before;
    const direction = unitToward(anchor, [points[keep]]);
    if (!direction) continue;
    // Of the four whole-unit spots around the exact one, the one bending least (the generator would round again).
    const reach = length(other);
    const exact = {
      x: anchor.x - direction.x * reach,
      y: anchor.y - direction.y * reach,
    };
    let best = null;
    let bestBend = Infinity;
    for (const x of [Math.floor(exact.x), Math.ceil(exact.x)])
      for (const y of [Math.floor(exact.y), Math.ceil(exact.y)]) {
        const away = { x: anchor.x - x, y: anchor.y - y };
        const span = Math.hypot(away.x, away.y);
        if (!span) continue;
        const bend = Math.acos(
          Math.min(1, (away.x * direction.x + away.y * direction.y) / span)
        );
        if (bend < bestBend - 1e-12) {
          best = { x: x + 0, y: y + 0 };
          bestBend = bend;
        }
      }
    if (!best) continue;
    points[other] = { ...points[other], ...best };
  }
  return { ...candidate, points };
}
