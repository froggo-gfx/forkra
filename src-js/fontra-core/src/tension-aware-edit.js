import { buildContourSegments, collectCoupledPointGroups } from "./offset-contour.js";
import { calculateTunniPoint } from "./tunni-calculations.js";
import {
  addVectors,
  distance,
  dotVector,
  mulVectorScalar,
  normalizeVector,
  subVectors,
} from "./vector.js";

// Tension-aware edit corrections, pure geometry: no handle turns, every handle keeps its tension, tension points slide along their straight.
// Takes the path before the edit and the ordinary result, and corrects the latter.

const EPSILON = 1e-9;

// Beyond this the tangent crossing is unstable; use the chord.
const MAX_REACH_CHORDS = 2;

// Segments as point indices (offset-contour.js builds them as point objects).
export function buildIndexedSegments(points, closed) {
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  const segments = [];
  if (onCurveIndices.length < 2) {
    return segments;
  }
  const controlsBetween = (from, to) => {
    const controls = [];
    for (let i = from; i < to; i++) {
      if (points[i]?.type) {
        controls.push(i);
      }
    }
    return controls;
  };
  for (let i = 0; i < onCurveIndices.length - 1; i++) {
    const startIndex = onCurveIndices[i];
    const endIndex = onCurveIndices[i + 1];
    segments.push({
      startIndex,
      endIndex,
      controlIndices: controlsBetween(startIndex + 1, endIndex),
    });
  }
  if (closed) {
    const startIndex = onCurveIndices[onCurveIndices.length - 1];
    const endIndex = onCurveIndices[0];
    segments.push({
      startIndex,
      endIndex,
      controlIndices: [
        ...controlsBetween(startIndex + 1, points.length),
        ...controlsBetween(0, endIndex),
      ],
    });
  }
  return segments;
}

export function isCubicSegment(segment) {
  return segment?.controlIndices?.length === 2;
}

export function samePosition(pointA, pointB) {
  return pointA.x === pointB.x && pointA.y === pointB.y;
}

function handleDirection(handlePoint, onCurvePoint) {
  const delta = subVectors(handlePoint, onCurvePoint);
  if (Math.hypot(delta.x, delta.y) < EPSILON) {
    return null;
  }
  return normalizeVector(delta);
}

// Null without a crossing, behind either end, or past twice the chord.
function tangentReaches(startPoint, startDirection, endPoint, endDirection) {
  if (!startDirection || !endDirection) {
    return null;
  }
  // Only directions matter, so a unit-length handle suffices.
  const crossing = calculateTunniPoint([
    startPoint,
    addVectors(startPoint, startDirection),
    addVectors(endPoint, endDirection),
    endPoint,
  ]);
  if (!crossing) {
    return null;
  }
  const startReach = dotVector(subVectors(crossing, startPoint), startDirection);
  const endReach = dotVector(subVectors(crossing, endPoint), endDirection);
  if (startReach < EPSILON || endReach < EPSILON) {
    return null;
  }
  const chord = distance(startPoint, endPoint);
  if (chord < EPSILON) {
    return null;
  }
  if (startReach > MAX_REACH_CHORDS * chord || endReach > MAX_REACH_CHORDS * chord) {
    return null;
  }
  return { crossing, startReach, endReach, chord };
}

// Handle length as a fraction of the way to the Tunni point; null where unusable.
export function segmentTensions(points, segment) {
  if (!isCubicSegment(segment)) {
    return null;
  }
  const [firstControl, secondControl] = segment.controlIndices;
  const startPoint = points[segment.startIndex];
  const endPoint = points[segment.endIndex];
  const startDirection = handleDirection(points[firstControl], startPoint);
  const endDirection = handleDirection(points[secondControl], endPoint);
  const reaches = tangentReaches(startPoint, startDirection, endPoint, endDirection);
  if (!reaches) {
    return null;
  }
  return {
    start: distance(points[firstControl], startPoint) / reaches.startReach,
    end: distance(points[secondControl], endPoint) / reaches.endReach,
  };
}

function writeHandle(
  afterPoints,
  controlIndex,
  onCurvePoint,
  direction,
  length,
  round
) {
  const target = addVectors(
    onCurvePoint,
    mulVectorScalar(direction, Math.max(length, 0))
  );
  const x = round(target.x);
  const y = round(target.y);
  const handle = afterPoints[controlIndex];
  if (handle.x === x && handle.y === y) {
    return false;
  }
  afterPoints[controlIndex] = { ...handle, x, y };
  return true;
}

// Rules 1 and 2: keeps tensions on segments whose ends moved (chord ratio when the crossing is unusable). Mutates afterPoints.
export function restoreSegmentTensions(
  beforePoints,
  afterPoints,
  closed,
  { round = Math.round } = {}
) {
  let changed = false;
  for (const segment of buildIndexedSegments(beforePoints, closed)) {
    if (!isCubicSegment(segment)) {
      continue;
    }
    const [firstControl, secondControl] = segment.controlIndices;
    const beforeStart = beforePoints[segment.startIndex];
    const beforeEnd = beforePoints[segment.endIndex];
    const afterStart = afterPoints[segment.startIndex];
    const afterEnd = afterPoints[segment.endIndex];
    // Equal end deltas: the segment moved whole.
    const startDelta = subVectors(afterStart, beforeStart);
    const endDelta = subVectors(afterEnd, beforeEnd);
    if (
      Math.abs(startDelta.x - endDelta.x) < EPSILON &&
      Math.abs(startDelta.y - endDelta.y) < EPSILON
    ) {
      continue;
    }
    // A collapsed handle keeps its old direction and stays collapsed.
    const startDirection =
      handleDirection(afterPoints[firstControl], afterStart) ||
      handleDirection(beforePoints[firstControl], beforeStart);
    const endDirection =
      handleDirection(afterPoints[secondControl], afterEnd) ||
      handleDirection(beforePoints[secondControl], beforeEnd);
    if (!startDirection || !endDirection) {
      continue;
    }
    const beforeChord = distance(beforeStart, beforeEnd);
    const afterChord = distance(afterStart, afterEnd);
    if (beforeChord < EPSILON || afterChord < EPSILON) {
      continue;
    }
    const tensions = segmentTensions(beforePoints, segment);
    const afterReaches = tensions
      ? tangentReaches(afterStart, startDirection, afterEnd, endDirection)
      : null;
    let startLength;
    let endLength;
    if (tensions && afterReaches) {
      startLength = tensions.start * afterReaches.startReach;
      endLength = tensions.end * afterReaches.endReach;
    } else {
      const ratio = afterChord / beforeChord;
      startLength = distance(beforePoints[firstControl], beforeStart) * ratio;
      endLength = distance(beforePoints[secondControl], beforeEnd) * ratio;
    }
    changed =
      writeHandle(
        afterPoints,
        firstControl,
        afterStart,
        startDirection,
        startLength,
        round
      ) || changed;
    changed =
      writeHandle(
        afterPoints,
        secondControl,
        afterEnd,
        endDirection,
        endLength,
        round
      ) || changed;
  }
  return changed;
}

// Minimum straight length; slides may not cross the far end.
const MIN_STRAIGHT_LENGTH = 1;

function neighbourSegment(segments, segmentIndex, atStart, closed) {
  const count = segments.length;
  if (atStart) {
    if (segmentIndex === 0 && !closed) {
      return null;
    }
    return segments[(segmentIndex - 1 + count) % count];
  }
  if (segmentIndex === count - 1 && !closed) {
    return null;
  }
  return segments[(segmentIndex + 1) % count];
}

// Rule 3: a one-handle smooth point beside a straight slides along it until the near leg's ratio matches the far leg's. Mutates afterPoints.
export function slideTensionPoints(
  beforePoints,
  afterPoints,
  closed,
  { round = Math.round, axis = null, slideBothTensionPoints = false } = {}
) {
  const segments = buildIndexedSegments(beforePoints, closed);
  // Measured against one snapshot, so slides do not affect each other.
  const measured = afterPoints.map((point) => ({ ...point }));
  let changed = false;
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex];
    if (!isCubicSegment(segment)) {
      continue;
    }
    for (const atStart of [true, false]) {
      const straight = neighbourSegment(segments, segmentIndex, atStart, closed);
      if (!straight) {
        continue;
      }
      const nearIndex = atStart ? segment.startIndex : segment.endIndex;
      const farIndex = atStart ? segment.endIndex : segment.startIndex;
      const nearControl = segment.controlIndices[atStart ? 0 : 1];
      const farControl = segment.controlIndices[atStart ? 1 : 0];
      // A curve on that side excludes the point; a corner qualifies.
      if (isCubicSegment(straight)) {
        continue;
      }
      const anchorIndex =
        straight.startIndex === nearIndex ? straight.endIndex : straight.startIndex;
      // Straights across the scaled axis are not tracks (unless slideBothTensionPoints); one anchored by a corner at its far end is.
      if (
        axis &&
        !slideBothTensionPoints &&
        Math.abs(beforePoints[nearIndex][axis] - beforePoints[anchorIndex][axis]) <
          EPSILON &&
        segments.some(
          (other) =>
            other !== straight &&
            isCubicSegment(other) &&
            (other.startIndex === anchorIndex || other.endIndex === anchorIndex)
        )
      ) {
        continue;
      }
      const beforeAxis = handleDirection(
        beforePoints[nearIndex],
        beforePoints[anchorIndex]
      );
      const afterAxis = handleDirection(measured[nearIndex], measured[anchorIndex]);
      if (!beforeAxis || !afterAxis) {
        continue;
      }
      // Positions the edit changed stand; otherwise the slide applies, so a whole stem carries its tension points.
      const alongBefore = dotVector(
        subVectors(beforePoints[nearIndex], beforePoints[anchorIndex]),
        beforeAxis
      );
      // Measured before the edit: dragging a tension point tilts the straight.
      const alongAfter = dotVector(
        subVectors(measured[nearIndex], measured[anchorIndex]),
        beforeAxis
      );
      if (Math.abs(alongAfter - alongBefore) > EPSILON) {
        continue;
      }
      // Either end moving changes the corner.
      const nearDelta = subVectors(measured[nearIndex], beforePoints[nearIndex]);
      const farDelta = subVectors(measured[farIndex], beforePoints[farIndex]);
      if (
        Math.abs(nearDelta.x - farDelta.x) < EPSILON &&
        Math.abs(nearDelta.y - farDelta.y) < EPSILON
      ) {
        continue;
      }
      const nearPoint = beforePoints[nearIndex];
      const afterNear = measured[nearIndex];
      const nearDirection =
        handleDirection(measured[nearControl], afterNear) ||
        handleDirection(beforePoints[nearControl], nearPoint);
      const beforeFar = beforePoints[farIndex];
      const afterFar = measured[farIndex];
      const beforeFarDirection = handleDirection(beforePoints[farControl], beforeFar);
      const afterFarDirection =
        handleDirection(measured[farControl], afterFar) || beforeFarDirection;
      const beforeReaches = tangentReaches(
        nearPoint,
        nearDirection,
        beforeFar,
        beforeFarDirection
      );
      const afterReaches = tangentReaches(
        afterNear,
        nearDirection,
        afterFar,
        afterFarDirection
      );
      if (!beforeReaches || !afterReaches) {
        continue;
      }
      // The near leg follows only the far leg's length, so an apex drag leaves the stem top in place.
      if (Math.abs(afterReaches.endReach - beforeReaches.endReach) < EPSILON) {
        continue;
      }
      const ratio = afterReaches.endReach / beforeReaches.endReach;
      const nearReach = beforeReaches.startReach * ratio;
      const wanted = subVectors(
        afterReaches.crossing,
        mulVectorScalar(nearDirection, nearReach)
      );
      // Projected onto the straight's line.
      const anchor = measured[anchorIndex];
      const travel = Math.max(
        dotVector(subVectors(wanted, anchor), afterAxis),
        MIN_STRAIGHT_LENGTH
      );
      const target = addVectors(anchor, mulVectorScalar(afterAxis, travel));
      const x = round(target.x);
      const y = round(target.y);
      if (measured[nearIndex].x !== x || measured[nearIndex].y !== y) {
        // The handle moves with its point, or the restore would flip it.
        const slide = subVectors({ x, y }, measured[nearIndex]);
        afterPoints[nearIndex] = { ...afterPoints[nearIndex], x, y };
        const handle = afterPoints[nearControl];
        afterPoints[nearControl] = {
          ...handle,
          x: handle.x + slide.x,
          y: handle.y + slide.y,
        };
        changed = true;
      }
    }
  }
  return changed;
}

// Puts a smooth point's handle back on its straight after removing the coupling tilt; never turns hand-placed handles. Mutates afterPoints.
export function recollinearizeStraightHandles(
  beforePoints,
  afterPoints,
  closed,
  { round = Math.round } = {}
) {
  const segments = buildIndexedSegments(beforePoints, closed);
  let changed = false;
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex];
    if (!isCubicSegment(segment)) {
      continue;
    }
    for (const atStart of [true, false]) {
      const straight = neighbourSegment(segments, segmentIndex, atStart, closed);
      if (!straight || isCubicSegment(straight)) {
        continue;
      }
      const pointIndex = atStart ? segment.startIndex : segment.endIndex;
      // Corners own their direction.
      if (!beforePoints[pointIndex].smooth) {
        continue;
      }
      const controlIndex = segment.controlIndices[atStart ? 0 : 1];
      const anchorIndex =
        straight.startIndex === pointIndex ? straight.endIndex : straight.startIndex;
      const beforeAxis = handleDirection(
        beforePoints[pointIndex],
        beforePoints[anchorIndex]
      );
      const beforeHandle = handleDirection(
        beforePoints[controlIndex],
        beforePoints[pointIndex]
      );
      const afterAxis = handleDirection(
        afterPoints[pointIndex],
        afterPoints[anchorIndex]
      );
      if (!beforeAxis || !beforeHandle || !afterAxis) {
        continue;
      }
      // The axis is unsigned; use the drawing's side.
      const sign = dotVector(beforeHandle, beforeAxis) >= 0 ? 1 : -1;
      const length = distance(afterPoints[controlIndex], afterPoints[pointIndex]);
      changed =
        writeHandle(
          afterPoints,
          controlIndex,
          afterPoints[pointIndex],
          mulVectorScalar(afterAxis, sign),
          length,
          round
        ) || changed;
    }
  }
  return changed;
}

// Full correction: the slide first (the restore reads on-curve positions), only for scales; drags skip it unless Alt is held.
export function applyTensionAwareEdit(beforePoints, afterPoints, closed, options = {}) {
  const { slide = true } = options;
  // Coupling first: it places the straights the slide travels on.
  const carried = carryCoupledStraights(beforePoints, afterPoints, closed, options);
  // Then square handles against the final straights.
  const squared = recollinearizeStraightHandles(
    beforePoints,
    afterPoints,
    closed,
    options
  );
  const slid = slide
    ? slideTensionPoints(beforePoints, afterPoints, closed, options)
    : false;
  const restored = restoreSegmentTensions(beforePoints, afterPoints, closed, options);
  return carried || squared || slid || restored;
}

// Minimum curve bounding box per axis; the scale stops when one reaches it.
export const MIN_CURVE_EXTENT = 2;

function bodiesOfContour(points, closed) {
  const segments = buildIndexedSegments(points, closed);
  const bodyOf = new Map();
  const bodies = [];
  const join = (indexA, indexB) => {
    const bodyA = bodyOf.get(indexA);
    const bodyB = bodyOf.get(indexB);
    if (bodyA && bodyB) {
      if (bodyA === bodyB) return;
      for (const index of bodyB) {
        bodyA.add(index);
        bodyOf.set(index, bodyA);
      }
      bodies.splice(bodies.indexOf(bodyB), 1);
      return;
    }
    const body = bodyA || bodyB || new Set();
    if (!bodyA && !bodyB) bodies.push(body);
    for (const index of [indexA, indexB]) {
      body.add(index);
      bodyOf.set(index, body);
    }
  };
  for (const segment of segments) {
    if (!isCubicSegment(segment)) {
      join(segment.startIndex, segment.endIndex);
    }
  }
  return { segments, bodies, bodyOf };
}

// A run: a maximal chain of curve segments; its end on-curves belong to bodies, interior ones to none.
function runsOfContour(segments, bodyOf) {
  const runs = [];
  let current = null;
  const flush = () => {
    if (current) runs.push(current);
    current = null;
  };
  for (const segment of segments) {
    if (!isCubicSegment(segment)) {
      flush();
      continue;
    }
    if (!current) {
      current = { startIndex: segment.startIndex, interior: [], endIndex: null };
    } else {
      current.interior.push(segment.startIndex);
    }
    current.endIndex = segment.endIndex;
  }
  flush();
  // On a closed contour, runs that meet are one.
  if (runs.length > 1) {
    const first = runs[0];
    const last = runs[runs.length - 1];
    if (last.endIndex === first.startIndex && !bodyOf.get(first.startIndex)) {
      last.interior.push(first.startIndex, ...first.interior);
      last.endIndex = first.endIndex;
      runs.shift();
    }
  }
  return runs;
}

// Rule 4: straights are rigid links along the scaled axis; curves absorb the change.
export function solveRigidLinkScale(contours, axis, factor, origin) {
  const perContour = contours.map(({ points, isClosed }) => {
    const { segments, bodies, bodyOf } = bodiesOfContour(points, isClosed);
    return {
      points,
      isClosed,
      segments,
      bodies,
      bodyOf,
      runs: runsOfContour(segments, bodyOf),
    };
  });

  const allBodies = [];
  let hasDistributableRun = false;
  for (const contour of perContour) {
    for (const body of contour.bodies) {
      const coordinates = [...body].map((index) => contour.points[index][axis]);
      allBodies.push({
        body,
        min: Math.min(...coordinates),
        max: Math.max(...coordinates),
        displacement: 0,
      });
    }
    for (const run of contour.runs) {
      if (contour.bodyOf.get(run.startIndex) !== contour.bodyOf.get(run.endIndex)) {
        hasDistributableRun = true;
      }
    }
  }
  // Only lengths along the scaled axis are held. Without such straights, the plain scale plus tension correction.
  if (!allBodies.some((entry) => entry.max - entry.min > EPSILON)) {
    return solvePlainAxisScale(contours, axis, factor, origin);
  }
  if (!hasDistributableRun || allBodies.length < 2) {
    return null;
  }

  allBodies.sort((a, b) => a.min - b.min);
  const gaps = [];
  let gapTotal = 0;
  for (let i = 0; i < allBodies.length - 1; i++) {
    const gap = Math.max(0, allBodies[i + 1].min - allBodies[i].max);
    gaps.push(gap);
    gapTotal += gap;
  }
  if (gapTotal < EPSILON) {
    return null;
  }

  const lowest = allBodies[0].min;
  const highest = allBodies[allBodies.length - 1].max;
  const scaled = (coordinate) => origin + (coordinate - origin) * factor;
  const change = scaled(highest) - scaled(lowest) - (highest - lowest);

  allBodies[0].displacement = scaled(lowest) - lowest;
  for (let i = 0; i < gaps.length; i++) {
    allBodies[i + 1].displacement =
      allBodies[i].displacement + (change * gaps[i]) / gapTotal;
  }
  const displacementOf = new Map();
  for (const entry of allBodies) {
    displacementOf.set(entry.body, entry.displacement);
  }

  return perContour.map((contour) => {
    const coordinates = new Map();
    const place = (index, value) => coordinates.set(index, value);
    for (const body of contour.bodies) {
      const displacement = displacementOf.get(body);
      for (const index of body) {
        place(index, contour.points[index][axis] + displacement);
      }
    }
    for (const run of contour.runs) {
      const startBefore = contour.points[run.startIndex][axis];
      const endBefore = contour.points[run.endIndex][axis];
      const startAfter = coordinates.get(run.startIndex) ?? startBefore;
      const endAfter = coordinates.get(run.endIndex) ?? endBefore;
      const span = endBefore - startBefore;
      for (const index of run.interior) {
        if (Math.abs(span) < EPSILON) {
          place(index, contour.points[index][axis] + (startAfter - startBefore));
          continue;
        }
        const t = (contour.points[index][axis] - startBefore) / span;
        place(index, startAfter + t * (endAfter - startAfter));
      }
    }
    return coordinates;
  });
}

// The scale stops at the first failing cubic.
export function curvesAreAboveFloor(points, closed) {
  for (const segment of buildIndexedSegments(points, closed)) {
    if (!isCubicSegment(segment)) continue;
    const involved = [
      segment.startIndex,
      ...segment.controlIndices,
      segment.endIndex,
    ].map((index) => points[index]);
    const xs = involved.map((point) => point.x);
    const ys = involved.map((point) => point.y);
    if (
      Math.max(...xs) - Math.min(...xs) < MIN_CURVE_EXTENT &&
      Math.max(...ys) - Math.min(...ys) < MIN_CURVE_EXTENT
    ) {
      return false;
    }
  }
  return true;
}

// Vertical rule: no straight is held. On-curves take the plain scale; handles keep each curve's tension and tangents, so the width never changes.
export function solvePlainAxisScale(contours, axis, factor, origin) {
  return contours.map(({ points }) => {
    const coordinates = new Map();
    for (let index = 0; index < points.length; index++) {
      if (points[index].type) continue;
      coordinates.set(index, origin + (points[index][axis] - origin) * factor);
    }
    return coordinates;
  });
}

// Each handle takes its segment's factor along the axis, keeping proportions. Segments without extent move with their point. Mutates afterPoints.
export function scaleSegmentHandles(beforePoints, afterPoints, closed, axis) {
  for (const segment of buildIndexedSegments(beforePoints, closed)) {
    if (!isCubicSegment(segment)) {
      continue;
    }
    const spanBefore =
      beforePoints[segment.endIndex][axis] - beforePoints[segment.startIndex][axis];
    const spanAfter =
      afterPoints[segment.endIndex][axis] - afterPoints[segment.startIndex][axis];
    // No extent: factor 1.
    const factor = Math.abs(spanBefore) < EPSILON ? 1 : spanAfter / spanBefore;
    const owners = [segment.startIndex, segment.endIndex];
    segment.controlIndices.forEach((controlIndex, side) => {
      const owner = owners[side];
      afterPoints[controlIndex] = {
        ...afterPoints[controlIndex],
        [axis]:
          afterPoints[owner][axis] +
          (beforePoints[controlIndex][axis] - beforePoints[owner][axis]) * factor,
      };
    });
  }
}

function moveOnCurveWithHandles(points, segments, index, delta, round) {
  const target = addVectors(points[index], delta);
  const x = round(target.x);
  const y = round(target.y);
  if (points[index].x === x && points[index].y === y) {
    return false;
  }
  const applied = subVectors({ x, y }, points[index]);
  points[index] = { ...points[index], x, y };
  for (const segment of segments) {
    if (!isCubicSegment(segment)) continue;
    for (const [end, control] of [
      [segment.startIndex, segment.controlIndices[0]],
      [segment.endIndex, segment.controlIndices[1]],
    ]) {
      if (end !== index) continue;
      points[control] = {
        ...points[control],
        x: points[control].x + applied.x,
        y: points[control].y + applied.y,
      };
    }
  }
  return true;
}

// Coupling rule: a one-handle smooth point takes the straight's direction. Only motion across the straight is carried. Mutates afterPoints.
export function carryCoupledStraights(
  beforePoints,
  afterPoints,
  closed,
  { round = Math.round } = {}
) {
  const pointSegments = buildContourSegments(beforePoints, closed);
  const groups = collectCoupledPointGroups(pointSegments, closed);
  if (!groups.size) {
    return false;
  }
  const indexOfPoint = new Map(beforePoints.map((point, index) => [point, index]));
  const segments = buildIndexedSegments(beforePoints, closed);
  const seen = new Set();
  let changed = false;
  for (const group of groups.values()) {
    const indices = group.map((point) => indexOfPoint.get(point));
    const key = [...indices].sort((a, b) => a - b).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const deltas = indices.map((index) =>
      subVectors(afterPoints[index], beforePoints[index])
    );
    const movedAt = deltas.findIndex((delta) => Math.hypot(delta.x, delta.y) > EPSILON);
    if (movedAt < 0) continue;
    const source = deltas[movedAt];
    for (let i = 0; i < indices.length; i++) {
      if (Math.hypot(deltas[i].x, deltas[i].y) > EPSILON) continue;
      const direction = handleDirection(
        beforePoints[indices[movedAt]],
        beforePoints[indices[i]]
      );
      const across = direction
        ? subVectors(source, mulVectorScalar(direction, dotVector(source, direction)))
        : source;
      if (Math.hypot(across.x, across.y) < EPSILON) continue;
      changed =
        moveOnCurveWithHandles(afterPoints, segments, indices[i], across, round) ||
        changed;
    }
  }
  return changed;
}
