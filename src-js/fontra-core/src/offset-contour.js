import { Bezier } from "bezier-js";
import { offsetCubicSide } from "./offset-cubic.js";
import {
  normalizeVector,
  rotateVector90CW,
  subVectors,
  vectorLength,
} from "./vector.js";

export function buildContourSegments(points, closed) {
  const segments = [];
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  if (onCurveIndices.length < 2) {
    return segments;
  }
  for (let i = 0; i < onCurveIndices.length - 1; i++) {
    segments.push(makeSegment(points, onCurveIndices[i], onCurveIndices[i + 1]));
  }
  if (closed) {
    const lastIdx = onCurveIndices[onCurveIndices.length - 1];
    const firstIdx = onCurveIndices[0];
    segments.push(makeWrappingSegment(points, lastIdx, firstIdx));
  }
  return segments;
}

// A smooth on-curve whose only handle is on `curveSegment`, with a straight on its other side; it takes its direction from the straight.
export function isStraightControlledSmoothPoint(point, straightSegment, curveSegment) {
  return (
    point?.smooth === true &&
    straightSegment?.controlPoints.length === 0 &&
    curveSegment?.controlPoints.length > 0
  );
}

// Which segment ends couple to a shared offset. A straight with a straight-controlled smooth point couples both ends, or its handle would rotate with the width.
function coupledEnds(
  segment,
  prevSegment,
  nextSegment,
  isCoupled,
  forcedCouplingPoints
) {
  const startPoint = segment?.startPoint;
  const endPoint = segment?.endPoint;
  if (!startPoint || !endPoint || startPoint === endPoint) {
    return [];
  }
  if (!isCoupled(startPoint) || !isCoupled(endPoint)) {
    return [];
  }
  const isStraight = segment.controlPoints.length === 0;
  const forced =
    isStraight &&
    (forcedCouplingPoints.has(startPoint) || forcedCouplingPoints.has(endPoint));
  const startControlled = isStraightControlledSmoothPoint(
    startPoint,
    segment,
    prevSegment
  );
  const endControlled = isStraightControlledSmoothPoint(endPoint, segment, nextSegment);
  if (!forced && !startControlled && !endControlled) {
    return [];
  }
  return [startPoint, endPoint];
}

// Points whose offsets are shared, each mapped to its whole group. Groups sharing a point merge.
export function collectCoupledPointGroups(
  segments,
  isClosed,
  isCoupled = () => true,
  forcedCouplingPoints = new Set()
) {
  const groupByPoint = new Map();
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const prevSegment =
      isClosed || i > 0 ? segments[(i - 1 + segments.length) % segments.length] : null;
    const nextSegment =
      isClosed || i < segments.length - 1 ? segments[(i + 1) % segments.length] : null;
    const ends = coupledEnds(
      segment,
      prevSegment,
      nextSegment,
      isCoupled,
      forcedCouplingPoints
    );
    if (ends.length < 2) {
      continue;
    }
    const group = [];
    for (const point of [
      ...(groupByPoint.get(ends[0]) || [ends[0]]),
      ...(groupByPoint.get(ends[1]) || [ends[1]]),
    ]) {
      if (!group.includes(point)) {
        group.push(point);
      }
    }
    for (const point of group) {
      groupByPoint.set(point, group);
    }
  }
  return groupByPoint;
}

export function straightSegmentNormal(straightSegment) {
  return rotateVector90CW(
    normalizeVector(subVectors(straightSegment.endPoint, straightSegment.startPoint))
  );
}

// Normal at an on-curve: the clockwise miter bisector. A one-handle smooth point takes the straight's normal.
export function calculateContourNormalAtPoint(points, closed, pointIndex) {
  if (!points || points.length < 2) {
    return { x: 0, y: 1 };
  }
  const point = points[pointIndex];
  if (!point || point.type) {
    return { x: 0, y: 1 };
  }

  const segments = buildContourSegments(points, closed);
  let incomingSegment = null;
  let outgoingSegment = null;
  for (const segment of segments) {
    if (segment.endPoint === point) {
      incomingSegment = segment;
    }
    if (segment.startPoint === point) {
      outgoingSegment = segment;
    }
  }

  const dir1 = incomingSegment ? segmentEndDirection(incomingSegment) : null;
  const dir2 = outgoingSegment ? segmentStartDirection(outgoingSegment) : null;

  if (!dir1 && dir2) {
    return rotateVector90CW(dir2);
  }
  if (dir1 && !dir2) {
    return rotateVector90CW(dir1);
  }
  if (!dir1 && !dir2) {
    return { x: 0, y: 1 };
  }

  if (isStraightControlledSmoothPoint(point, incomingSegment, outgoingSegment)) {
    return straightSegmentNormal(incomingSegment);
  }
  if (isStraightControlledSmoothPoint(point, outgoingSegment, incomingSegment)) {
    return straightSegmentNormal(outgoingSegment);
  }

  const dot = dir1.x * dir2.x + dir1.y * dir2.y;
  const cross = dir1.x * dir2.y - dir1.y * dir2.x;
  const halfAngle = Math.atan2(cross, dot) / 2;
  const cosH = Math.cos(halfAngle);
  const sinH = Math.sin(halfAngle);
  const bisector = normalizeVector({
    x: dir1.x * cosH - dir1.y * sinH,
    y: dir1.x * sinH + dir1.y * cosH,
  });
  return rotateVector90CW(bisector);
}

// A corner moves to where its offset segments cross: square to the moving segment if the other stays, else along the bisector at offset / cos(half turn).
// The miter limit caps cusps.
export const MITER_TRAVEL_LIMIT = 4;

// Corner bisector and the miter scale (1 / cos(half turn)) where the side's edges meet; Infinity for reversed arms.
export function cornerMiter(dir1, dir2) {
  const dot = dir1.x * dir2.x + dir1.y * dir2.y;
  const cross = dir1.x * dir2.y - dir1.y * dir2.x;
  const halfAngle = Math.atan2(cross, dot) / 2;
  const cosH = Math.cos(halfAngle);
  const sinH = Math.sin(halfAngle);
  const bisector = {
    x: dir1.x * cosH - dir1.y * sinH,
    y: dir1.x * sinH + dir1.y * cosH,
  };
  const cosHalfTurn = Math.abs(cosH);
  return {
    normal: { x: bisector.y, y: -bisector.x },
    scale: cosHalfTurn > 0 ? 1 / cosHalfTurn : Infinity,
  };
}

export function cornerMiterIsHeld(scale) {
  return !Number.isFinite(scale) || scale > MITER_TRAVEL_LIMIT;
}

// Whether a corner side has a gap between its edge ends, from the geometry. `sideSign`: 1 left, -1 right.
export function cornerSideIsOuter(dir1, dir2, sideSign) {
  const n1 = rotateVector90CW(dir1);
  const n2 = rotateVector90CW(dir2);
  const between = { x: sideSign * (n2.x - n1.x), y: sideSign * (n2.y - n1.y) };
  return dir1.x * between.x + dir1.y * between.y >= 0;
}

export function cornerArmDirections(points, closed, pointIndex) {
  const adjacent = adjacentSegments(points, closed, pointIndex);
  if (!adjacent?.incoming || !adjacent?.outgoing) {
    return null;
  }
  const dir1 = segmentEndDirection(adjacent.incoming);
  const dir2 = segmentStartDirection(adjacent.outgoing);
  return dir1 && dir2 ? { dir1, dir2 } : null;
}

// tan(half turn): 0 straight, 1 right angle, capped at the miter limit.
export function cornerHalfTurnTangent(dir1, dir2) {
  const dot = dir1.x * dir2.x + dir1.y * dir2.y;
  const cross = dir1.x * dir2.y - dir1.y * dir2.x;
  const halfTurn = Math.abs(Math.atan2(cross, dot)) / 2;
  return Math.min(Math.tan(halfTurn), MITER_TRAVEL_LIMIT);
}

function adjacentSegments(points, closed, pointIndex) {
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) onCurveIndices.push(i);
  }
  const position = onCurveIndices.indexOf(pointIndex);
  const count = onCurveIndices.length;
  if (position < 0 || count < 2) {
    return null;
  }
  const segments = buildContourSegments(points, closed);
  const incoming = closed
    ? segments[(position - 1 + count) % count]
    : position > 0
      ? segments[position - 1]
      : null;
  const outgoing = closed
    ? segments[position]
    : position < count - 1
      ? segments[position]
      : null;
  const endsOf = (segment) =>
    segment
      ? [points.indexOf(segment.startPoint), points.indexOf(segment.endPoint)]
      : null;
  return {
    incoming,
    outgoing,
    incomingEnds: endsOf(incoming),
    outgoingEnds: endsOf(outgoing),
  };
}

export function resolveOffsetTravel(
  points,
  closed,
  pointIndex,
  fallbackNormal,
  isTravelling
) {
  const adjacent = adjacentSegments(points, closed, pointIndex);
  if (!adjacent) {
    return { normal: fallbackNormal, factor: 1 };
  }
  const isOffset = (ends) =>
    !!ends && ends.every((end) => end >= 0 && isTravelling(end));
  const incomingOffset = isOffset(adjacent.incomingEnds);
  const outgoingOffset = isOffset(adjacent.outgoingEnds);

  if (incomingOffset && outgoingOffset) {
    const dir1 = segmentEndDirection(adjacent.incoming);
    const dir2 = segmentStartDirection(adjacent.outgoing);
    if (!dir1 || !dir2) {
      return { normal: fallbackNormal, factor: 1 };
    }
    const dot = dir1.x * dir2.x + dir1.y * dir2.y;
    const cross = dir1.x * dir2.y - dir1.y * dir2.x;
    const cosHalfTurn = Math.abs(Math.cos(Math.atan2(cross, dot) / 2));
    return {
      normal: fallbackNormal,
      factor:
        cosHalfTurn > 1 / MITER_TRAVEL_LIMIT ? 1 / cosHalfTurn : MITER_TRAVEL_LIMIT,
    };
  }
  if (incomingOffset) {
    return {
      normal: rotateVector90CW(segmentEndDirection(adjacent.incoming)),
      factor: 1,
    };
  }
  if (outgoingOffset) {
    return {
      normal: rotateVector90CW(segmentStartDirection(adjacent.outgoing)),
      factor: 1,
    };
  }
  return { normal: fallbackNormal, factor: 1 };
}

// The bar lies on the bisector at half-width / cos(half turn), ending on the drawn outline points.
// Where the outline does not take the corner (folded arms, past the miter limit), each arm holds its own edge end. Returns {normal, scale}.
export function cornerEdgePointPlacement(points, closed, pointIndex) {
  const point = points?.[pointIndex];
  if (!point || point.type || point.smooth) {
    return null;
  }
  const adjacent = adjacentSegments(points, closed, pointIndex);
  if (!adjacent?.incoming || !adjacent?.outgoing) {
    return null;
  }
  if (
    isStraightControlledSmoothPoint(point, adjacent.incoming, adjacent.outgoing) ||
    isStraightControlledSmoothPoint(point, adjacent.outgoing, adjacent.incoming)
  ) {
    return null;
  }
  const dir1 = segmentEndDirection(adjacent.incoming);
  const dir2 = segmentStartDirection(adjacent.outgoing);
  if (!dir1) {
    return null;
  }
  const held = { normal: rotateVector90CW(dir1), scale: 1 };
  if (!dir2) {
    return held;
  }
  const join = cornerMiter(dir1, dir2);
  return cornerMiterIsHeld(join.scale) ? held : join;
}

// de Casteljau point at t; shared with the ribbon so both evaluate identically.
export function cubicPointAt(points, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * points[0].x + b * points[1].x + c * points[2].x + d * points[3].x,
    y: a * points[0].y + b * points[1].y + c * points[2].y + d * points[3].y,
  };
}

// Unnormalized derivative at t; zero when both handles collapse.
export function cubicVelocityAt([p0, p1, p2, p3], t) {
  const u = 1 - t;
  return {
    x: 3 * (u * u * (p1.x - p0.x) + 2 * u * t * (p2.x - p1.x) + t * t * (p3.x - p2.x)),
    y: 3 * (u * u * (p1.y - p0.y) + 2 * u * t * (p2.y - p1.y) + t * t * (p3.y - p2.y)),
  };
}

// Split at t in glyph coordinates (serif-geometry.js has its own copy in serif frame). Returns {first, second}.
export function splitCubicAt([p0, p1, p2, p3], t) {
  const lerp = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const a = lerp(p0, p1);
  const b = lerp(p1, p2);
  const c = lerp(p2, p3);
  const d = lerp(a, b);
  const e = lerp(b, c);
  const at = lerp(d, e);
  return { first: [p0, a, d, at], second: [at, e, c, p3] };
}

function makeSegment(points, startIdx, endIdx) {
  return {
    startPoint: points[startIdx],
    endPoint: points[endIdx],
    controlPoints: points.slice(startIdx + 1, endIdx).filter((point) => point.type),
  };
}

function makeWrappingSegment(points, lastIdx, firstIdx) {
  return {
    startPoint: points[lastIdx],
    endPoint: points[firstIdx],
    controlPoints: [
      ...points.slice(lastIdx + 1).filter((point) => point.type),
      ...points.slice(0, firstIdx).filter((point) => point.type),
    ],
  };
}

function segmentStartDirection(segment) {
  if (!segment.controlPoints.length) {
    return normalizeVector(subVectors(segment.endPoint, segment.startPoint));
  }
  const bezier = createBezierFromSegment(segment);
  const deriv = bezier.derivative(0);
  return normalizeVector({ x: deriv.x, y: deriv.y });
}

function segmentEndDirection(segment) {
  if (!segment.controlPoints.length) {
    return normalizeVector(subVectors(segment.endPoint, segment.startPoint));
  }
  const bezier = createBezierFromSegment(segment);
  const deriv = bezier.derivative(1);
  return normalizeVector({ x: deriv.x, y: deriv.y });
}

function createBezierFromSegment(segment) {
  return new Bezier(segment.startPoint, ...segment.controlPoints, segment.endPoint);
}

// Moves on-curves along their normals and rebuilds affected handles: directions kept, lengths scaled by 1 + d·kappa, as the generator does.
export function offsetContourAlongNormals(
  points,
  closed,
  offsetsByIndex,
  workingPoints,
  {
    round = Math.round,
    normalAt = null,
    rebuildHandles = true,
    offsetCorners = false,
  } = {}
) {
  const pointDeltas = new Map();
  const pointOffsets = new Map();
  let changed = false;
  for (const [pointIndex, offset] of offsetsByIndex) {
    const original = points[pointIndex];
    const working = workingPoints?.[pointIndex];
    if (!original || !working || original.type) continue;
    const normal = normalAt
      ? normalAt(pointIndex)
      : calculateContourNormalAtPoint(points, closed, pointIndex);
    // At a corner handles follow the offset, the point the miter length.
    const travel = offsetCorners
      ? resolveOffsetTravel(points, closed, pointIndex, normal, (index) =>
          offsetsByIndex.has(index)
        )
      : { normal, factor: 1 };
    const distance = offset * travel.factor;
    const delta = { x: travel.normal.x * distance, y: travel.normal.y * distance };
    pointDeltas.set(pointIndex, delta);
    pointOffsets.set(pointIndex, offset);
    working.x = round(original.x + delta.x);
    working.y = round(original.y + delta.y);
    changed = true;
  }
  if (rebuildHandles && pointDeltas.size) {
    offsetSegmentHandles(
      points,
      closed,
      workingPoints,
      pointDeltas,
      pointOffsets,
      round
    );
  }
  return changed;
}

// Same distance along each normal keeps segments constant or tapered offsets; interpolating endpoint deltas would shear curves.
function offsetSegmentHandles(
  points,
  closed,
  workingPoints,
  pointDeltas,
  pointOffsets,
  round
) {
  const onCurveIndices = points
    .map((point, index) => (point?.type ? null : index))
    .filter((index) => index !== null);
  const segmentCount = closed ? onCurveIndices.length : onCurveIndices.length - 1;
  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
    const startIndex = onCurveIndices[segmentIndex];
    const endIndex = onCurveIndices[(segmentIndex + 1) % onCurveIndices.length];
    const startMoved = pointDeltas.has(startIndex);
    const endMoved = pointDeltas.has(endIndex);
    if (!startMoved && !endMoved) continue;
    const controlIndices = getControlPointIndicesBetween(
      points,
      startIndex,
      endIndex,
      closed
    );
    if (!controlIndices.length) continue;
    if (
      controlIndices.length !== 2 ||
      !rebuildSegmentHandles(
        points,
        workingPoints,
        startIndex,
        endIndex,
        controlIndices,
        startMoved ? pointOffsets.get(startIndex) || 0 : 0,
        endMoved ? pointOffsets.get(endIndex) || 0 : 0,
        round
      )
    ) {
      // Single-handle or degenerate segments carry their handles with the endpoints.
      carrySegmentHandles(
        points,
        workingPoints,
        controlIndices,
        pointDeltas.get(startIndex),
        pointDeltas.get(endIndex),
        round
      );
    }
  }
}

function rebuildSegmentHandles(
  points,
  workingPoints,
  startIndex,
  endIndex,
  controlIndices,
  d0,
  d3,
  round
) {
  const p0 = points[startIndex];
  const p3 = points[endIndex];
  const p1 = points[controlIndices[0]];
  const p2 = points[controlIndices[1]];
  const q0 = workingPoints?.[startIndex];
  const q3 = workingPoints?.[endIndex];
  const handle1 = workingPoints?.[controlIndices[0]];
  const handle2 = workingPoints?.[controlIndices[1]];
  if (!p0 || !p1 || !p2 || !p3 || !q0 || !q3 || !handle1 || !handle2) return false;
  const u0 = normalizeVector(subVectors(p1, p0));
  const u1 = normalizeVector(subVectors(p2, p3));
  if (!vectorLength(u0) || !vectorLength(u1)) return false;
  const { startLength, endLength } = offsetCubicSide({
    p0,
    p1,
    p2,
    p3,
    d0,
    d3,
    q0,
    q3,
    u0,
    u1,
  });
  handle1.x = round(q0.x + u0.x * startLength);
  handle1.y = round(q0.y + u0.y * startLength);
  handle2.x = round(q3.x + u1.x * endLength);
  handle2.y = round(q3.y + u1.y * endLength);
  return true;
}

function carrySegmentHandles(
  points,
  workingPoints,
  controlIndices,
  startDelta,
  endDelta,
  round
) {
  for (let i = 0; i < controlIndices.length; i++) {
    const controlIndex = controlIndices[i];
    const originalPoint = points[controlIndex];
    const workingPoint = workingPoints?.[controlIndex];
    if (!originalPoint || !workingPoint) continue;
    const t = controlIndices.length === 1 ? 0.5 : i / (controlIndices.length - 1);
    workingPoint.x = round(
      originalPoint.x + interpolateDelta(startDelta?.x || 0, endDelta?.x || 0, t)
    );
    workingPoint.y = round(
      originalPoint.y + interpolateDelta(startDelta?.y || 0, endDelta?.y || 0, t)
    );
  }
}

function getControlPointIndicesBetween(points, startIndex, endIndex, closed) {
  const indices = [];
  let index = startIndex + 1;
  while (index !== endIndex) {
    if (index >= points.length) {
      if (!closed) break;
      index = 0;
      if (index === endIndex) break;
    }
    if (points[index]?.type) indices.push(index);
    index++;
  }
  return indices;
}

const interpolateDelta = (a, b, t) => a + (b - a) * t;

// Adds every point coupled to the given indices (groups chain through shared points).
export function expandIndicesToCoupledGroups(points, closed, pointIndices) {
  const groupByPoint = collectCoupledPointGroups(
    buildContourSegments(points, closed),
    closed
  );
  const expanded = new Set(pointIndices);
  if (!groupByPoint.size) return expanded;
  for (const pointIndex of pointIndices) {
    for (const member of groupByPoint.get(points[pointIndex]) || []) {
      const memberIndex = points.indexOf(member);
      if (memberIndex >= 0) expanded.add(memberIndex);
    }
  }
  return expanded;
}

// Per-frame travel for a base expansion drag: cursor travel projected onto the clicked point's normal. No floor: inward drags may cusp.
export function computeContourExpandOffsets(
  points,
  closed,
  selectedIndices,
  clickedIndex,
  delta
) {
  const offsets = new Map();
  const clicked = points?.[clickedIndex];
  if (!clicked || clicked.type || !selectedIndices?.size) return offsets;
  const travelling = expandIndicesToCoupledGroups(points, closed, selectedIndices);
  // Project onto the clicked point's actual travel direction (which depends on which segments are offset), not the miter.
  const { normal } = resolveOffsetTravel(
    points,
    closed,
    clickedIndex,
    calculateContourNormalAtPoint(points, closed, clickedIndex),
    (index) => travelling.has(index)
  );
  if (!(Math.hypot(normal.x, normal.y) > 1e-6)) return offsets;
  const projected = delta.x * normal.x + delta.y * normal.y;
  for (const pointIndex of travelling) {
    if (points[pointIndex] && !points[pointIndex].type) {
      offsets.set(pointIndex, projected);
    }
  }
  return offsets;
}
