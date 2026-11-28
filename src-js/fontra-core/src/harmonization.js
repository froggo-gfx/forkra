// G2 harmonization: slides a smooth joint along its tangent until both sides curve equally. Uses Simon Cozens' five-point stencil (PP, P, node, N, NN).

import { applyHandleScales, solveNearestHandleScales } from "./harmonize-nearest.js";
import { calculateTunniPoint, equalizeTensions } from "./tunni-calculations.js";
import { POINT_TYPE_OFF_CURVE_CUBIC } from "./var-path.js";
import {
  addVectors,
  distance,
  dotVector,
  interpolateVectors,
  intersect,
  mulVectorScalar,
  normalizeVector,
  subVectors,
  vectorLength,
} from "./vector.js";

export const HARMONIZE_DEFAULTS = {
  // G2 matches curvature; G3 also matches its rate of change.
  continuity: "G2",
  // On: the smallest change to the four handle lengths that equalizes curvature. Off: target curvature from the outer handles; inner handles move to reach it.
  preserveCurvature: false,
  moveOnCurve: false,
  // Final balance and repair. Off under G3, where it would discard the rate.
  equalizeHandles: true,
  // Handles never shrink below 15% of the nominal handle from the chord. See `cuspFloors`.
  cuspSafetyMargin: 0.85,
  toleranceUnits: 0.01,
  maxIterations: 50,
  // Max reach toward the Tunni point: 1 lands on it; past 1 the curve doubles back.
  maxHandleTension: 1,
  // Handles at the Tunni point press the curve into its control polygon's corner (the squared-off look of short handles).
  comfortableTension: 0.75,
  // Rounds moved points once at the end; the editor turns it on.
  roundCoordinates: false,
};

// All writes go through here so only moved points are rounded.
function writePoint(path, touched, index, point) {
  const [x, y] = path.getPointPosition(index);
  if (x === point.x && y === point.y) {
    return;
  }
  path.setPointPosition(index, point.x, point.y);
  touched.add(index);
}

function crossProduct(vectorA, vectorB) {
  return vectorA.x * vectorB.y - vectorA.y * vectorB.x;
}

function neighborIndex(path, contourIndex, contourPointIndex, offset) {
  const numPoints = path.getNumPointsOfContour(contourIndex);
  let index = contourPointIndex + offset;
  if (path.contourInfo[contourIndex].isClosed) {
    index = ((index % numPoints) + numPoints) % numPoints;
  } else if (index < 0 || index >= numPoints) {
    return undefined;
  }
  return path.getAbsolutePointIndex(contourIndex, 0) + index;
}

function isCubicOffCurve(point) {
  return point?.type === POINT_TYPE_OFF_CURVE_CUBIC;
}

// Edits can break a smooth joint's collinearity without clearing the flag; constructions solve against the tangent, so square it up first.
const REALIGN_TOLERANCE = 1e-9;

// A square-up may not push a handle this close to its Tunni point.
const REALIGN_PARKED_TENSION = 0.99;

// An axis-aligned handle marks an extreme; the rest is squared up against it.
function runsAlongAnAxis(node, handle) {
  const dx = handle.x - node.x;
  const dy = handle.y - node.y;
  return (dx === 0) !== (dy === 0);
}

function turnedOntoLine(node, opposite, handle) {
  const away = subVectors(node, opposite);
  const length = vectorLength(away);
  if (!length) {
    return null;
  }
  return addVectors(node, mulVectorScalar(away, distance(node, handle) / length));
}

// Foot of the perpendicular from `node` onto the handles' line: keeps both handles as drawn.
function footOnLine(node, from, to) {
  const span = subVectors(to, from);
  const spanLengthSquared = dotVector(span, span);
  if (!spanLengthSquared) {
    return null;
  }
  const along = dotVector(subVectors(node, from), span) / spanLengthSquared;
  return addVectors(from, mulVectorScalar(span, along));
}

// Squares up smooth joints, recording moved points in `touched`. Also reaches joints harmonization refuses, such as curve-to-straight.
export function realignSmoothJointsInPlace(path, candidates, touched) {
  for (const pointIndex of candidates) {
    const point = path.getPoint(pointIndex);
    if (!point || point.type || !point.smooth) {
      continue;
    }

    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    const previousIndex = neighborIndex(path, contourIndex, contourPointIndex, -1);
    const nextIndex = neighborIndex(path, contourIndex, contourPointIndex, 1);
    if (previousIndex === undefined || nextIndex === undefined) {
      continue;
    }

    const node = { x: point.x, y: point.y };
    const previous = path.getPoint(previousIndex);
    const next = path.getPoint(nextIndex);
    const previousIsHandle = isCubicOffCurve(previous);
    const nextIsHandle = isCubicOffCurve(next);
    if (!previousIsHandle && !nextIsHandle) {
      continue; // a corner between two straights owns no tangent to repair
    }

    // Already collinear: left alone, so no undo step.
    const bend = crossProduct(subVectors(node, previous), subVectors(next, node));
    const scale = distance(previous, node) * distance(node, next);
    if (scale && Math.abs(bend) / scale < REALIGN_TOLERANCE) {
      continue;
    }

    if (previousIsHandle !== nextIsHandle) {
      // Curve into straight: the straight sets the direction, the handle turns.
      const handleIndex = previousIsHandle ? previousIndex : nextIndex;
      const opposite = previousIsHandle ? next : previous;
      const turned = turnedOntoLine(node, opposite, path.getPoint(handleIndex));
      if (turned) {
        writePoint(path, touched, handleIndex, turned);
      }
      continue;
    }

    const anchorIndex = runsAlongAnAxis(node, next)
      ? nextIndex
      : runsAlongAnAxis(node, previous)
        ? previousIndex
        : undefined;

    if (anchorIndex !== undefined) {
      const turningIndex = anchorIndex === nextIndex ? previousIndex : nextIndex;
      const turned = turnedOntoLine(
        node,
        path.getPoint(anchorIndex),
        path.getPoint(turningIndex)
      );
      if (turned) {
        writePoint(path, touched, turningIndex, turned);
      }
      continue;
    }

    // Neither handle is preferred: the joint moves onto their line unless that carries a far handle across the tangent; then the shorter handle turns first.
    const beyondPrevious = path.getPoint(
      neighborIndex(path, contourIndex, contourPointIndex, -2)
    );
    const beyondNext = path.getPoint(
      neighborIndex(path, contourIndex, contourPointIndex, 2)
    );
    const bends = (joint, before, after) => [
      Math.sign(
        crossProduct(subVectors(joint, before), subVectors(beyondPrevious, before))
      ),
      Math.sign(crossProduct(subVectors(after, joint), subVectors(beyondNext, after))),
    ];
    const sameBends = (a, b) => a[0] === b[0] && a[1] === b[1];
    const arrived = bends(node, previous, next);

    // No option may park a handle on its Tunni point unless it arrived there.
    const startOnCurve = path.getPoint(
      neighborIndex(path, contourIndex, contourPointIndex, -3)
    );
    const endOnCurve = path.getPoint(
      neighborIndex(path, contourIndex, contourPointIndex, 3)
    );
    const tensions = (joint, before, after) =>
      startOnCurve && endOnCurve
        ? [
            handleTension([startOnCurve, beyondPrevious, before, joint], "start"),
            handleTension([startOnCurve, beyondPrevious, before, joint], "end"),
            handleTension([joint, after, beyondNext, endOnCurve], "start"),
            handleTension([joint, after, beyondNext, endOnCurve], "end"),
          ]
        : [];
    const arrivedTensions = tensions(node, previous, next);
    const admissible = ({ joint, before, after }) =>
      sameBends(bends(joint, before, after), arrived) &&
      tensions(joint, before, after).every(
        (tension, k) =>
          tension < REALIGN_PARKED_TENSION || tension <= arrivedTensions[k] + 1e-9
      );

    // Order: joint moves, then shorter handle turns, then longer. If none is admissible the joint stays bent.
    const turns = [
      { index: previousIndex, turned: turnedOntoLine(node, next, previous) },
      { index: nextIndex, turned: turnedOntoLine(node, previous, next) },
    ]
      .filter(({ turned }) => turned)
      .sort(
        (a, b) =>
          distance(node, path.getPoint(a.index)) -
          distance(node, path.getPoint(b.index))
      );
    const foot = footOnLine(node, previous, next);
    const options = [
      ...(foot
        ? [
            {
              index: pointIndex,
              position: foot,
              joint: foot,
              before: previous,
              after: next,
            },
          ]
        : []),
      ...turns.map(({ index, turned }) => ({
        index,
        position: turned,
        joint: node,
        before: index === previousIndex ? turned : previous,
        after: index === previousIndex ? next : turned,
      })),
    ];
    const kept = options.find(admissible);
    if (kept) {
      writePoint(path, touched, kept.index, kept.position);
    }
  }
}

// Five-point stencil around a smooth cubic joint. Returns `{reason}` instead of throwing.
export function getJointContext(path, pointIndex) {
  const node = path.getPoint(pointIndex);
  if (!node || node.type || !node.smooth) {
    return { reason: "not-smooth" };
  }

  const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
  if (path.getNumPointsOfContour(contourIndex) < 5) {
    // Too short for the stencil; on a closed contour it would alias onto itself.
    return { reason: "not-curve-joint" };
  }

  const indices = {
    PP: neighborIndex(path, contourIndex, contourPointIndex, -2),
    P: neighborIndex(path, contourIndex, contourPointIndex, -1),
    N: neighborIndex(path, contourIndex, contourPointIndex, 1),
    NN: neighborIndex(path, contourIndex, contourPointIndex, 2),
  };

  const stencil = {};
  for (const [name, index] of Object.entries(indices)) {
    const point = index === undefined ? undefined : path.getPoint(index);
    if (!isCubicOffCurve(point)) {
      return { reason: "not-curve-joint" };
    }
    stencil[name] = { x: point.x, y: point.y };
  }

  return {
    contourIndex,
    pointIndex,
    indices,
    node: { x: node.x, y: node.y },
    ...stencil,
  };
}

// Harmonic joint position and the correction to reach it. Null for parallel outer handles or a zero-length handle.
export function calculateHarmonicTarget(ctx) {
  const { PP, P, node, N, NN } = ctx;

  const D = intersect(N, NN, P, PP);
  if (!D) {
    return null;
  }

  const ratio = Math.sqrt(
    (distance(NN, N) / distance(N, D)) * (distance(D, P) / distance(P, PP))
  );
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return null;
  }

  const target = interpolateVectors(N, P, ratio / (ratio + 1));
  return { target, fixup: subVectors(node, target) };
}

// Curvature jump across a joint in 1/units; zero exactly at G2. Tests use it as the reference definition.
export function measureG2Discontinuity(ctx) {
  const { PP, P, node, N, NN } = ctx;

  const incoming = subVectors(node, P);
  const outgoing = subVectors(N, node);
  const incomingLength = vectorLength(incoming);
  const outgoingLength = vectorLength(outgoing);
  if (!incomingLength || !outgoingLength) {
    return Infinity;
  }

  // Signed end curvatures of both cubics, from the five-point stencil.
  const curvatureIn =
    (-2 / 3) * (crossProduct(incoming, subVectors(P, PP)) / incomingLength ** 3);
  const curvatureOut =
    (2 / 3) * (crossProduct(outgoing, subVectors(NN, N)) / outgoingLength ** 3);

  return curvatureStepAcross(curvatureIn, curvatureOut);
}

// Compares sizes, not signs: at an S-bend matching signs would flatten the joint and max out every handle.
function curvatureStepAcross(curvatureIn, curvatureOut) {
  return Math.abs(Math.abs(curvatureIn) - Math.abs(curvatureOut));
}

// Derivative control points at one end: first derivative through 3(P1-P0), 3(P2-P1), 3(P3-P2); second linear through their differences; third constant.
function cubicDerivatives(points, atEnd) {
  const [p0, p1, p2, p3] = points;
  const d1 = mulVectorScalar(subVectors(p1, p0), 3);
  const d2 = mulVectorScalar(subVectors(p2, p1), 3);
  const d3 = mulVectorScalar(subVectors(p3, p2), 3);
  return {
    first: atEnd ? d3 : d1,
    second: mulVectorScalar(atEnd ? subVectors(d3, d2) : subVectors(d2, d1), 2),
    third: mulVectorScalar(addVectors(subVectors(d3, mulVectorScalar(d2, 2)), d1), 2),
  };
}

function curvatureAt(points, atEnd) {
  const { first, second } = cubicDerivatives(points, atEnd);
  const speed = vectorLength(first);
  return speed ? crossProduct(first, second) / speed ** 3 : Infinity;
}

// Curvature change per unit arc length; equal curvature and rate give G3.
function curvatureRateAt(points, atEnd) {
  const { first, second, third } = cubicDerivatives(points, atEnd);
  const speed = vectorLength(first);
  if (!speed) {
    return Infinity;
  }
  return (
    crossProduct(first, third) / speed ** 4 -
    (3 * crossProduct(first, second) * dotVector(first, second)) / speed ** 6
  );
}

// Both take segments as [onCurve, handle, handle, onCurve] in contour order. Zero exactly at G2 (curvature) or G3 (rate).
export function curvatureDiscontinuity(incoming, outgoing) {
  return curvatureStepAcross(curvatureAt(incoming, true), curvatureAt(outgoing, false));
}

export function curvatureRateDiscontinuity(incoming, outgoing) {
  return Math.abs(curvatureRateAt(incoming, true) - curvatureRateAt(outgoing, false));
}

// G3 by moving the inner handles and the joint, outer handles fixed. Linus Romer's construction, with one correction:
// in a frame with the joint at the origin and the tangent on an axis, G3 is two equations in the inner handle lengths.
export function calculateG3Targets(incoming, outgoing) {
  const [A, PP, P, node] = incoming;
  const [, N, NN, C] = outgoing;

  // Tangent between the inner handles, anchored at the joint; splits the difference when not collinear.
  const span = subVectors(N, P);
  if (!vectorLength(span)) {
    return null;
  }
  const axis = normalizeVector(span);

  // Incoming outer handle's side is positive, as the construction assumes.
  const along = (point) => dotVector(subVectors(point, node), axis);
  const sidedness = (point) => crossProduct(axis, subVectors(point, node));
  const flip = sidedness(PP) < 0 ? -1 : 1;
  const across = (point) => flip * sidedness(point);

  const d = across(PP);
  const l = across(NN);
  if (!(d > 0) || !(l > 0)) {
    return null; // an inflection, or an outer handle lying on the tangent
  }

  const b = across(A);
  const c = along(PP);
  const k = along(NN);
  const n = across(C);

  const ratio = Math.sqrt(d / l);
  const ratioPow4 = (d / l) ** 2;
  const denominator = -ratio * (9 * d + b) - ratioPow4 * (n + 9 * l);
  if (!denominator) {
    return null;
  }
  const reachOut = (6 * (c * d - k * l * ratioPow4)) / denominator;
  const reachIn = -ratio * reachOut;

  // Incoming handle behind the joint, outgoing ahead; otherwise no answer.
  if (!(reachIn < 0) || !(reachOut > 0)) {
    return null;
  }

  return {
    P: addVectors(node, mulVectorScalar(axis, reachIn)),
    N: addVectors(node, mulVectorScalar(axis, reachOut)),
  };
}

// Selected handles stand for their joint; no selection means every on-curve.
export function expandToJoints(path, pointIndices) {
  const selection = pointIndices?.length
    ? pointIndices
    : Array.from({ length: path.numPoints }, (_, i) => i);

  const joints = new Set();
  for (const pointIndex of selection) {
    const point = path.getPoint(pointIndex);
    if (!point) {
      continue;
    }
    if (!point.type) {
      joints.add(pointIndex);
      continue;
    }
    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    for (const offset of [-1, 1]) {
      const index = neighborIndex(path, contourIndex, contourPointIndex, offset);
      if (index !== undefined && !path.getPoint(index)?.type) {
        joints.add(index);
        break;
      }
    }
  }
  return [...joints].sort((a, b) => a - b);
}

// The two segments at the joint as index quadruples; `nearSide` says where the joint sits. Absent when the contour ends or the far end is off-curve.
function jointSegments(path, ctx) {
  const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(
    ctx.pointIndex
  );
  const candidates = [
    {
      nearSide: "end",
      indices: [
        neighborIndex(path, contourIndex, contourPointIndex, -3),
        ctx.indices.PP,
        ctx.indices.P,
        ctx.pointIndex,
      ],
    },
    {
      nearSide: "start",
      indices: [
        ctx.pointIndex,
        ctx.indices.N,
        ctx.indices.NN,
        neighborIndex(path, contourIndex, contourPointIndex, 3),
      ],
    },
  ];

  return candidates.filter(
    ({ indices }) =>
      !indices.some((index) => index === undefined) &&
      !path.getPoint(indices[0]).type &&
      !path.getPoint(indices[3]).type
  );
}

// Minimum handle length: a fraction of the chord, which does not change while handles are corrected (a handle-based floor would shrink each run).
function cuspFloors(path, ctx, segments, cuspSafetyMargin) {
  const fraction = (1 - cuspSafetyMargin) / 2;
  const floorFor = (nearSide, handleLength) => {
    const segment = segments.find((candidate) => candidate.nearSide === nearSide);
    if (!segment) {
      return (1 - cuspSafetyMargin) * handleLength;
    }
    const points = segmentPositions(path, segment.indices);
    return fraction * distance(points[0], points[3]);
  };
  return {
    P: floorFor("end", distance(ctx.node, ctx.P)),
    N: floorFor("start", distance(ctx.node, ctx.N)),
  };
}

function segmentPositions(path, indices) {
  return indices.map((index) => {
    const [x, y] = path.getPointPosition(index);
    return { x, y };
  });
}

// Reach toward the Tunni point: 1 lands on it; past 1 the handle lines have crossed.
function handleTension(points, nearSide) {
  const tunniPoint = calculateTunniPoint(points);
  if (!tunniPoint) {
    return 0; // parallel handles: they never cross, so nothing to limit
  }
  const [onCurve, handle] =
    nearSide === "start" ? [points[0], points[1]] : [points[3], points[2]];
  const reach = distance(onCurve, tunniPoint);
  return reach ? distance(onCurve, handle) / reach : Infinity;
}

// This joint's tension ceiling, read once on arrival. See `comfortableTension`.
function jointTensionCeiling(path, ctx, comfortableTension, maxHandleTension) {
  // Only the joint's own two handles; including the outer ones would spread squareness along the contour.
  const arrived = [];
  for (const { nearSide, indices } of jointSegments(path, ctx)) {
    arrived.push(handleTension(segmentPositions(path, indices), nearSide));
  }
  return Math.min(maxHandleTension, Math.max(comfortableTension, ...arrived));
}

function tensionAfterStep(path, ctx, segments, fixup, handleBias, ceiling, farArrived) {
  const nodeDelta = mulVectorScalar(fixup, -(1 - handleBias));
  const handleDelta = mulVectorScalar(fixup, handleBias);

  let worst = 0;
  for (const [segmentIndex, { nearSide, indices }] of segments.entries()) {
    const points = segmentPositions(path, indices).map((point, i) => {
      const index = indices[i];
      if (index === ctx.pointIndex) {
        return addVectors(point, nodeDelta);
      }
      if (index === ctx.indices.P || index === ctx.indices.N) {
        return addVectors(point, handleDelta);
      }
      return point;
    });
    // Both ends, since either handle moves the Tunni point. A far handle already past the ceiling may not be pushed further.
    const farSide = nearSide === "start" ? "end" : "start";
    const farAllowance = Math.max(ceiling, farArrived[segmentIndex]) / ceiling;
    worst = Math.max(
      worst,
      handleTension(points, nearSide),
      handleTension(points, farSide) / farAllowance
    );
  }
  return worst;
}

function jointStencil(path, ctx) {
  const segments = jointSegments(path, ctx);
  if (segments.length < 2) {
    return null;
  }
  return {
    incoming: segmentPositions(path, segments[0].indices),
    outgoing: segmentPositions(path, segments[1].indices),
  };
}

// Relative error for the requested condition, so one tight joint does not dominate.
function jointError(stencil, continuity) {
  const { incoming, outgoing } = stencil;
  const length =
    (distance(incoming[0], incoming[3]) + distance(outgoing[0], outgoing[3])) / 2;
  if (!length || !Number.isFinite(length)) {
    return 0;
  }

  const curvatureIn = curvatureAt(incoming, true);
  const curvatureOut = curvatureAt(outgoing, false);
  let error = curvatureStepAcross(curvatureIn, curvatureOut) * length;

  if (continuity === "G3") {
    const rateIn = curvatureRateAt(incoming, true);
    const rateOut = curvatureRateAt(outgoing, false);
    error += Math.abs(rateIn - rateOut) * length ** 2;
  }

  // G1 is scored too: rounding can otherwise walk a bent joint.
  error += jointKink(incoming[2], incoming[3], outgoing[1]);

  // Infinity for a collapsed handle, which would otherwise score zero.
  return Number.isFinite(error) ? error : Infinity;
}

// Angle between the joint's handles in radians; zero at G1. Radians make it addable to curvature times length.
export function gridKinkAllowance(P, node, N) {
  const reach = Math.SQRT2;
  return (
    Math.atan(reach / Math.max(distance(P, node), reach)) +
    Math.atan(reach / Math.max(distance(node, N), reach))
  );
}

// Whole-unit join placement: tries 64 placements around the exact one; prefers straightest, then smallest comb step, then least travel.
export function gridJoinPlacement(exact, farIn, farOut, current = null) {
  const corners = ({ x, y }) =>
    [Math.floor(x) + 0, Math.ceil(x) + 0].flatMap((cx) =>
      [Math.floor(y) + 0, Math.ceil(y) + 0].map((cy) => ({ x: cx, y: cy }))
    );
  // Orthogonal joins (bulb apexes, extremes) keep handles on the axis; only lengths move, to one of the two nearest units.
  // Grid corners would tilt short handles and lose the match.
  const [handleIn, onCurve, handleOut] = exact;
  const axis = ["x", "y"].find(
    (a) =>
      Math.abs(handleIn[a] - onCurve[a]) < 1e-6 &&
      Math.abs(handleOut[a] - onCurve[a]) < 1e-6
  );
  if (axis) {
    const along = axis === "x" ? "y" : "x";
    const lengths = (handle) => {
      // Measured from the rounded on-curve, so whole-unit input is unchanged.
      const exactEnd = handle[along];
      const sign = Math.sign(exactEnd - onCurve[along]) || 1;
      const base = Math.round(onCurve[along]);
      return [Math.floor(exactEnd), Math.ceil(exactEnd)]
        .map((end) => end - base)
        .filter(
          (length, i, all) => all.indexOf(length) === i && Math.sign(length) === sign
        );
    };
    const placements = [];
    // The on-curve takes its nearest unit, independent of the handles.
    for (const point of [
      { x: Math.round(onCurve.x) + 0, y: Math.round(onCurve.y) + 0 },
    ])
      for (const a of lengths(handleIn))
        for (const b of lengths(handleOut))
          placements.push([
            { [axis]: point[axis], [along]: point[along] + a },
            point,
            { [axis]: point[axis], [along]: point[along] + b },
          ]);
    return bestJoinPlacement(placements, exact, farIn, farOut, current);
  }
  const candidates = exact.map(corners);
  const placements = [];
  for (const a of candidates[0])
    for (const b of candidates[1])
      for (const c of candidates[2]) placements.push([a, b, c]);
  return bestJoinPlacement(placements, exact, farIn, farOut, current);
}

function bestJoinPlacement(placements, exact, farIn, farOut, current) {
  const endCurvature = (a, b, c) => {
    const d1 = { x: b.x - a.x, y: b.y - a.y };
    const d2 = { x: c.x - 2 * b.x + a.x, y: c.y - 2 * b.y + a.y };
    const speed = Math.hypot(d1.x, d1.y);
    return speed ? Math.abs((2 / 3) * (d1.x * d2.y - d1.y * d2.x)) / speed ** 3 : 0;
  };
  const score = ([handleIn, onCurve, handleOut]) => {
    const u = { x: onCurve.x - handleIn.x, y: onCurve.y - handleIn.y };
    const v = { x: handleOut.x - onCurve.x, y: handleOut.y - onCurve.y };
    const lengths = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
    if (!lengths) return null;
    const kink = Math.acos(
      Math.min(1, Math.max(-1, (u.x * v.x + u.y * v.y) / lengths))
    );
    const kIn = endCurvature(onCurve, handleIn, farIn);
    const kOut = endCurvature(onCurve, handleOut, farOut);
    const larger = Math.max(kIn, kOut);
    return {
      bent: kink,
      step: larger ? Math.abs(kIn - kOut) / larger : 0,
      travel: [handleIn, onCurve, handleOut].reduce(
        (sum, point, k) => sum + Math.hypot(point.x - exact[k].x, point.y - exact[k].y),
        0
      ),
    };
  };
  const better = (a, b) =>
    !b ||
    a.bent < b.bent - 1e-12 ||
    (a.bent <= b.bent + 1e-12 &&
      (a.step < b.step - 1e-9 || (a.step <= b.step + 1e-9 && a.travel < b.travel)));
  let best = null;
  let bestScore = current ? score(current.map(({ x, y }) => ({ x, y }))) : null;
  for (const placement of placements) {
    const trial = score(placement);
    if (trial && better(trial, bestScore)) {
      best = placement;
      bestScore = trial;
    }
  }
  return best ? { points: best, step: bestScore.step } : null;
}

// Curvature discontinuity relative to the joint's curvature (the comb step). Sizes compared, so S-bends read the comb length difference.
function relativeCurvatureStep(path, ctx) {
  const stencil = jointStencil(path, ctx);
  if (!stencil) {
    return 0;
  }
  const inside = curvatureAt(stencil.incoming, true);
  const outside = curvatureAt(stencil.outgoing, false);
  const scale = (Math.abs(inside) + Math.abs(outside)) / 2;
  if (!scale || !Number.isFinite(scale)) {
    return 0;
  }
  const step = curvatureStepAcross(inside, outside) / scale;
  return Number.isFinite(step) ? step : Infinity;
}

function jointKink(P, node, N) {
  const incoming = subVectors(node, P);
  const outgoing = subVectors(N, node);

  // A collapsed handle has no direction (atan2 of zeros reads smooth), so it scores Infinity.
  if (!vectorLength(incoming) || !vectorLength(outgoing)) {
    return Infinity;
  }

  const kink = Math.atan2(
    Math.abs(crossProduct(incoming, outgoing)),
    dotVector(incoming, outgoing)
  );
  return Number.isFinite(kink) ? kink : Infinity;
}

// Distance from the goal over all candidates, ranked: tension breaches and creases outrank curvature discontinuity. Used by search, gate and both commands.
function scoreJoints(path, candidates, continuity, limits, arrival) {
  let broken = 0;
  let crossed = 0;
  let creased = 0;
  let residual = 0;
  for (const pointIndex of candidates) {
    const ctx = getJointContext(path, pointIndex);
    if (ctx.reason) {
      // A joint readable on arrival and unreadable now counts as broken; one unreadable on arrival is not counted.
      if (arrival?.has(pointIndex)) {
        broken += 1;
      }
      continue;
    }

    if (
      !vectorLength(subVectors(ctx.node, ctx.P)) ||
      !vectorLength(subVectors(ctx.node, ctx.N))
    ) {
      broken += 1;
      continue;
    }

    // Seven-point stencil when both segments exist (needed for the rate); otherwise the five-point curvature.
    const stencil = jointStencil(path, ctx);
    if (stencil) {
      residual += jointError(stencil, continuity);
    } else {
      const discontinuity = measureG2Discontinuity(ctx);
      residual += Number.isFinite(discontinuity) ? discontinuity : 0;
    }
    // A crease at a smooth point is a defect: curvature continuity without a common tangent is meaningless.
    if (jointKink(ctx.P, ctx.node, ctx.N) > gridKinkAllowance(ctx.P, ctx.node, ctx.N)) {
      creased += 1;
    }

    for (const { nearSide, indices } of jointSegments(path, ctx)) {
      const points = segmentPositions(path, indices);
      if (handleTension(points, nearSide) > limits.maxHandleTension) {
        crossed += 1;
      }
    }
  }
  return { broken, crossed, creased, residual, travel: 0 };
}

// Ranked, not summed: broken, crossed, creased, residual, travel. The last two break ties in the whole-unit search.
const SCORE_RANKS = ["broken", "crossed", "creased", "residual", "travel"];

// Values this close are equal on that rank.
const RANK_TIE = 1e-9;

function tied(a, b) {
  return Math.abs(a - b) <= RANK_TIE * Math.max(1, Math.abs(a), Math.abs(b));
}

function isBetter(candidate, incumbent) {
  for (const rank of SCORE_RANKS) {
    if (!tied(candidate[rank], incumbent[rank])) {
      return candidate[rank] < incumbent[rank];
    }
  }
  return false;
}

function g3Attempt(stencil, nodePosition, limits) {
  const [A, PP] = stencil.incoming;
  const [, , NN, C] = stencil.outgoing;
  const targets = calculateG3Targets(
    [A, PP, stencil.incoming[2], nodePosition],
    [nodePosition, stencil.outgoing[1], NN, C]
  );
  if (!targets) {
    return null;
  }
  if (
    distance(nodePosition, targets.P) < limits.floors.P ||
    distance(nodePosition, targets.N) < limits.floors.N
  ) {
    return null;
  }
  const solvedIn = [A, PP, targets.P, nodePosition];
  const solvedOut = [nodePosition, targets.N, NN, C];
  if (
    handleTension(solvedIn, "end") > limits.maxHandleTension ||
    handleTension(solvedOut, "start") > limits.maxHandleTension
  ) {
    return null;
  }
  return targets;
}

function g3HeldSolve(stencil, limits) {
  const targets = g3Attempt(stencil, stencil.incoming[3], limits);
  return targets ? { targets } : null;
}

// A handle past its Tunni point means crossed handle lines; shortening it first gives the slide a sane start.
function enforceHandleTension(path, ctx, maxHandleTension, touched) {
  let reduced = false;

  for (const { nearSide, indices } of jointSegments(path, ctx)) {
    const points = segmentPositions(path, indices);
    if (handleTension(points, nearSide) <= maxHandleTension) {
      continue;
    }

    const [onCurve, handle, handleIndex] =
      nearSide === "start"
        ? [points[0], points[1], indices[1]]
        : [points[3], points[2], indices[2]];
    const tunniPoint = calculateTunniPoint(points);
    const toHandle = subVectors(handle, onCurve);
    const toTunni = subVectors(tunniPoint, onCurve);

    // Only when the handle points at the Tunni point.
    if (dotVector(toHandle, toTunni) <= 0) {
      continue;
    }

    const reach = maxHandleTension * vectorLength(toTunni);
    const shortened = addVectors(
      onCurve,
      mulVectorScalar(normalizeVector(toHandle), reach)
    );
    writePoint(path, touched, handleIndex, shortened);
    reduced = true;
  }

  return reduced;
}

function applyFixup(path, ctx, fixup, handleBias, touched) {
  if (handleBias < 1) {
    const delta = mulVectorScalar(fixup, -(1 - handleBias));
    const node = addVectors(ctx.node, delta);
    writePoint(path, touched, ctx.pointIndex, node);
  }
  if (handleBias > 0) {
    const delta = mulVectorScalar(fixup, handleBias);
    for (const name of ["P", "N"]) {
      const handle = addVectors(ctx[name], delta);
      writePoint(path, touched, ctx.indices[name], handle);
    }
  }
}

export function harmonizePath(path, pointIndices, options = {}) {
  const newPath = path.copy();
  return {
    path: newPath,
    report: harmonizePathInPlace(newPath, pointIndices, options),
  };
}

// In-place variant for the editor: writes go through setPointPosition so changes stay fine-grained (assigning a new path records a live VarPackedPath).
const ROUNDING_SETTLE_ATTEMPTS = 40;

// Fixed pass count keeps the search continuous in its input.
const GRID_SEARCH_PASSES = 3;

// Picks the best whole-unit position as a whole; rounding each coordinate can produce an invalid joint.
function snapToGrid(path, touched, jointResidual, isBetter) {
  const exact = new Map();
  for (const index of touched) {
    const [x, y] = path.getPointPosition(index);
    exact.set(index, { x, y });
    path.setPointPosition(index, Math.round(x), Math.round(y));
  }

  const indices = [...touched].sort((a, b) => a - b);
  let best = jointResidual();

  for (let pass = 0; pass < GRID_SEARCH_PASSES; pass++) {
    let improved = false;
    for (const index of indices) {
      const { x, y } = exact.get(index);
      const [heldX, heldY] = path.getPointPosition(index);
      let chosenX = heldX;
      let chosenY = heldY;
      for (const candidateX of [Math.floor(x), Math.ceil(x)]) {
        for (const candidateY of [Math.floor(y), Math.ceil(y)]) {
          if (candidateX === chosenX && candidateY === chosenY) {
            continue;
          }
          path.setPointPosition(index, candidateX, candidateY);
          const score = jointResidual();
          if (isBetter(score, best)) {
            best = score;
            chosenX = candidateX;
            chosenY = candidateY;
            improved = true;
          }
        }
      }
      path.setPointPosition(index, chosenX, chosenY);
    }
    if (!improved) {
      break;
    }
  }
}

// Nearest answer over a selection; also moves outer handles, which are inner handles of neighbours, hence the sweep.
export function harmonizeNearestInPlace(path, pointIndices, options = {}) {
  const {
    toleranceUnits,
    maxIterations,
    maxHandleTension,
    comfortableTension,
    roundCoordinates,
  } = {
    ...HARMONIZE_DEFAULTS,
    ...options,
  };

  const candidates = pointIndices?.length
    ? [...new Set(pointIndices)].sort((a, b) => a - b)
    : expandToJoints(path, undefined);

  const touched = new Set();
  const states = new Map();
  for (const pointIndex of candidates) {
    states.set(pointIndex, {
      pointIndex,
      contourIndex: path.getContourIndex(pointIndex),
      status: undefined,
      reason: undefined,
      construction: "nearest",
      everMoved: false,
    });
  }

  // Arrival discontinuity, to tell joints this command broke from ones already unreadable.
  const arrival = new Map();
  const ceilings = new Map();
  for (const pointIndex of candidates) {
    const ctx = getJointContext(path, pointIndex);
    if (!ctx.reason) {
      arrival.set(pointIndex, relativeCurvatureStep(path, ctx));
      ceilings.set(
        pointIndex,
        jointTensionCeiling(path, ctx, comfortableTension, maxHandleTension)
      );
    }
  }

  // Distance moved from the original drawing; breaks ties toward less change.
  const startedAt = Array.from(path.coordinates);
  const travelSoFar = () => {
    let travel = 0;
    for (let index = 0; index < path.numPoints; index++) {
      const [x, y] = path.getPointPosition(index);
      travel += Math.hypot(x - startedAt[index * 2], y - startedAt[index * 2 + 1]);
    }
    return travel;
  };

  const scoreLimits = { maxHandleTension };
  const jointResidual = () => ({
    ...scoreJoints(path, candidates, "G2", scoreLimits, arrival),
    travel: travelSoFar(),
  });

  for (let pass = 0; pass < maxIterations; pass++) {
    let anyMoved = false;

    for (const pointIndex of candidates) {
      const state = states.get(pointIndex);
      const ctx = getJointContext(path, pointIndex);
      if (ctx.reason) {
        state.status = "skipped";
        state.reason = ctx.reason;
        continue;
      }
      const stencil = jointStencil(path, ctx);
      if (!stencil) {
        state.status = "skipped";
        state.reason = "not-curve-joint";
        continue;
      }

      const segments = jointSegments(path, ctx);
      const [incoming, outgoing] = segments;
      const seven = [
        stencil.incoming[0],
        stencil.incoming[1],
        stencil.incoming[2],
        stencil.incoming[3],
        stencil.outgoing[1],
        stencil.outgoing[2],
        stencil.outgoing[3],
      ];

      const solved = solveNearestHandleScales(seven, {
        maxHandleTension: ceilings.get(pointIndex) ?? maxHandleTension,
      });
      state.status = solved.status === "solved" ? "harmonized" : solved.status;
      state.reason = solved.reason;
      if (solved.status === "skipped") {
        continue;
      }

      // Handle point indices in solver order: A -> PP, node -> P, node -> N, C -> NN.
      const handleIndices = [
        incoming.indices[1],
        incoming.indices[2],
        outgoing.indices[1],
        outgoing.indices[2],
      ];
      const placed = applyHandleScales(seven, solved.scales);
      const placedHandles = [placed[1], placed[2], placed[4], placed[5]];

      for (let k = 0; k < 4; k++) {
        const [x, y] = path.getPointPosition(handleIndices[k]);
        const target = placedHandles[k];
        if (Math.hypot(target.x - x, target.y - y) > toleranceUnits) {
          anyMoved = true;
          state.everMoved = true;
        }
        writePoint(path, touched, handleIndices[k], target);
      }
    }

    if (!anyMoved) {
      break;
    }
  }

  if (roundCoordinates) {
    snapToGrid(path, touched, jointResidual, isBetter);
  }

  // Handles back where they started: nothing was done.
  for (const state of states.values()) {
    if (state.status === "harmonized" && !state.everMoved) {
      state.status = "skipped";
      state.reason = "below-grid";
    }
  }

  return [...states.values()];
}

// G3 where it has an answer, else G2; harmonizePathInPlace keeps the better.
function harmonizeByJointInPlace(path, pointIndices, options = {}) {
  const {
    continuity,
    handleBias: rawHandleBias,
    cuspSafetyMargin,
    toleranceUnits,
    maxIterations,
    maxHandleTension,
    comfortableTension,
    roundCoordinates,
  } = {
    ...HARMONIZE_DEFAULTS,
    ...options,
  };

  const touched = new Set();

  // Reject strings, out-of-range values and NaN; null/undefined mean unset (Number(null) is 0, a different mode).
  const numericBias = rawHandleBias == null ? NaN : Number(rawHandleBias);
  const handleBias = Number.isFinite(numericBias)
    ? Math.min(1, Math.max(0, numericBias))
    : 1;

  const candidates = pointIndices?.length
    ? [...new Set(pointIndices)].sort((a, b) => a - b)
    : expandToJoints(path, undefined);

  // Repeats only because of rounding, which the sweep does not see; rounding stays outside the sweep or it never settles.
  const attempts = roundCoordinates ? ROUNDING_SETTLE_ATTEMPTS : 1;
  const seen = new Set();
  let states = [];
  let best = null;
  let bestStates = null;

  const arrivalCurvature = new Map();
  for (const pointIndex of candidates) {
    const ctx = getJointContext(path, pointIndex);
    if (!ctx.reason) {
      arrivalCurvature.set(pointIndex, relativeCurvatureStep(path, ctx));
    }
  }

  const startedAt = Array.from(path.coordinates);
  const travelSoFar = () => {
    let travel = 0;
    for (let index = 0; index < path.numPoints; index++) {
      const [x, y] = path.getPointPosition(index);
      travel += Math.hypot(x - startedAt[index * 2], y - startedAt[index * 2 + 1]);
    }
    return travel;
  };

  const scoreLimits = { maxHandleTension };
  const jointResidual = () => ({
    ...scoreJoints(path, candidates, continuity, scoreLimits, arrivalCurvature),
    travel: travelSoFar(),
  });

  const original = Array.from(path.coordinates);

  best = { score: jointResidual(), coordinates: Array.from(path.coordinates) };

  for (let attempt = 0; attempt < attempts; attempt++) {
    states = candidates.map((pointIndex) => {
      const state = {
        pointIndex,
        contourIndex: path.getContourIndex(pointIndex),
        status: undefined,
        reason: undefined,
        iterations: 0,
        floors: undefined,
        segments: [],
        tensionReduced: false,
        everMoved: false,
        quiet: false,
        tensionLimited: false,
        clamped: false,
        construction: "g2",
        mode: continuity === "G3" ? "g3" : "g2",
        done: false,
      };

      let ctx = getJointContext(path, pointIndex);
      if (ctx.reason) {
        return state;
      }

      state.tensionReduced = enforceHandleTension(path, ctx, maxHandleTension, touched);
      if (state.tensionReduced) {
        ctx = getJointContext(path, pointIndex);
      }

      state.segments = jointSegments(path, ctx);
      // After the over-tension repair, so a crossed handle does not raise its own ceiling.
      state.tensionCeiling = jointTensionCeiling(
        path,
        ctx,
        comfortableTension,
        maxHandleTension
      );
      state.floors = cuspFloors(path, ctx, state.segments, cuspSafetyMargin);
      state.farArrived = state.segments.map(({ nearSide, indices }) =>
        handleTension(
          segmentPositions(path, indices),
          nearSide === "start" ? "end" : "start"
        )
      );
      return state;
    });

    function settle(state, status, reason) {
      state.status = status;
      state.reason = reason;
      state.done = true;
    }

    for (let pass = 0; pass < maxIterations; pass++) {
      let anyMoved = false;

      for (const state of states) {
        if (state.done) {
          continue;
        }

        let ctx = getJointContext(path, state.pointIndex);
        if (ctx.reason) {
          settle(state, "skipped", ctx.reason);
          continue;
        }

        // Enforced every pass: a neighbour's step can push a shared handle back over.
        if (enforceHandleTension(path, ctx, maxHandleTension, touched)) {
          state.tensionReduced = true;
          state.quiet = false;
          anyMoved = true;
          ctx = getJointContext(path, state.pointIndex);
          if (ctx.reason) {
            settle(state, "skipped", ctx.reason);
            continue;
          }
        }

        if (state.mode === "g3") {
          const stencil = jointStencil(path, ctx);
          const limits = {
            floors: state.floors,
            maxHandleTension: state.tensionCeiling,
          };
          let outcome = null;
          if (stencil) {
            outcome = g3HeldSolve(stencil, limits);
          }
          if (outcome) {
            const movement = Math.max(
              distance(outcome.targets.P, ctx.P),
              distance(outcome.targets.N, ctx.N)
            );
            if (movement < toleranceUnits) {
              state.quiet = true;
              continue;
            }
            state.quiet = false;
            writePoint(path, touched, ctx.indices.P, outcome.targets.P);
            writePoint(path, touched, ctx.indices.N, outcome.targets.N);
            state.construction = "g3";
            state.iterations += 1;
            anyMoved = true;
            continue;
          }
          state.mode = "g2";
        }

        const solution = calculateHarmonicTarget(ctx);
        if (!solution) {
          settle(state, "skipped", "degenerate");
          continue;
        }

        const fixupLength = vectorLength(solution.fixup);
        if (fixupLength < toleranceUnits) {
          state.quiet = true;
          continue;
        }
        state.quiet = false;

        // One handle grows and the other shrinks by |fixup| whatever the bias; scale back if the shrinking one would pass its floor.
        let scale = 1;
        for (const name of ["P", "N"]) {
          const length = distance(ctx.node, ctx[name]);
          const shrunk = distance(ctx.node, addVectors(ctx[name], solution.fixup));
          if (shrunk < length && shrunk < state.floors[name]) {
            scale = Math.min(scale, (length - state.floors[name]) / fixupLength);
          }
        }
        const clamped = scale < 1;
        scale = Math.max(scale, 0);

        // The growing handle may not pass its Tunni point; tension is monotone in the step, so bisect.
        let tensionLimited = false;
        if (
          scale > 0 &&
          tensionAfterStep(
            path,
            ctx,
            state.segments,
            mulVectorScalar(solution.fixup, scale),
            handleBias,
            state.tensionCeiling,
            state.farArrived
          ) > state.tensionCeiling
        ) {
          let low = 0;
          let high = scale;
          for (let step = 0; step < 24; step++) {
            const mid = (low + high) / 2;
            const tension = tensionAfterStep(
              path,
              ctx,
              state.segments,
              mulVectorScalar(solution.fixup, mid),
              handleBias,
              state.tensionCeiling,
              state.farArrived
            );
            if (tension > state.tensionCeiling) {
              high = mid;
            } else {
              low = mid;
            }
          }
          scale = low;
          tensionLimited = true;
        }

        if (scale > 0) {
          applyFixup(
            path,
            ctx,
            mulVectorScalar(solution.fixup, scale),
            handleBias,
            touched
          );
          state.iterations += 1;
          anyMoved = true;
        }
        // A limited step does not finish the joint; the next pass measures again.
        state.tensionLimited = state.tensionLimited || tensionLimited;
        state.clamped = state.clamped || clamped;
      }

      if (!anyMoved) {
        break;
      }
    }

    // Quiet on the last pass means finished.
    for (const state of states) {
      if (state.done) {
        continue;
      }
      if (state.quiet) {
        if (state.iterations) {
          settle(state, "harmonized", undefined);
        } else {
          settle(state, "skipped", "already-harmonic");
        }
      } else if (state.tensionLimited) {
        settle(state, "partial", "tension-limited");
      } else if (state.clamped) {
        settle(state, "partial", "clamped");
      } else {
        settle(state, "partial", "not-converged");
      }
    }

    if (roundCoordinates) {
      // Round once, at the end, only moved points.
      snapToGrid(path, touched, jointResidual, isBetter);
    }

    const coordinates = Array.from(path.coordinates);

    // Whether any attempt moved each joint, to tell a sub-grid correction from a rejected one. Recorded before the best-state gate.
    for (const state of states) {
      if (state.everMoved) {
        continue;
      }
      const ctx = getJointContext(path, state.pointIndex);
      const stencil = ctx.reason
        ? [state.pointIndex]
        : [state.pointIndex, ...Object.values(ctx.indices)];
      state.everMoved = stencil.some(
        (index) =>
          original[index * 2] !== coordinates[index * 2] ||
          original[index * 2 + 1] !== coordinates[index * 2 + 1]
      );
    }

    const score = jointResidual();
    if (isBetter(score, best.score)) {
      best = { score, coordinates };
      bestStates = states;
    }
    const key = coordinates.join(",");
    if (seen.has(key)) {
      break;
    }
    seen.add(key);
  }

  // Restore the best state; the input counts as a candidate, so running twice is a no-op.
  states = bestStates ?? states;
  for (let index = 0; index < path.numPoints; index++) {
    const [x, y] = path.getPointPosition(index);
    const bestX = best.coordinates[index * 2];
    const bestY = best.coordinates[index * 2 + 1];
    if (bestX !== x || bestY !== y) {
      path.setPointPosition(index, bestX, bestY);
      touched.add(index);
    }
  }

  // Verdicts describe the kept drawing. A converged joint may have nothing to write if its correction is below the grid.
  for (const state of states) {
    if (state.status !== "harmonized" && state.status !== "partial") {
      continue;
    }
    const ctx = getJointContext(path, state.pointIndex);
    const stencil = ctx.reason
      ? [state.pointIndex]
      : [state.pointIndex, ...Object.values(ctx.indices)];
    const moved = stencil.some((index) => {
      const [x, y] = path.getPointPosition(index);
      return original[index * 2] !== x || original[index * 2 + 1] !== y;
    });
    if (!moved) {
      state.status = "skipped";
      state.reason = state.everMoved ? "reverted" : "below-grid";
    }
  }

  return states.map(
    ({
      pointIndex,
      contourIndex,
      status,
      reason,
      iterations,
      tensionReduced,
      construction,
    }) => ({
      pointIndex,
      contourIndex,
      status,
      reason,
      iterations,
      tensionReduced,
      construction,
    })
  );
}

// Copies moved points one by one; whole-path assignment does not survive the recorder.
function writeBack(path, working) {
  for (let index = 0; index < path.numPoints; index++) {
    const [x, y] = path.getPointPosition(index);
    const [newX, newY] = working.getPointPosition(index);
    if (newX !== x || newY !== y) {
      path.setPointPosition(index, newX, newY);
    }
  }
}

const STRUCTURAL_SKIPS = new Set([
  "not-smooth",
  "not-curve-joint",
  "generated-contour",
  "open-contour-end",
]);

// Each construction sweeps until it settles, then searches nearby whole-unit positions.
// The on-curve slide moves each joint along its handles' line to equal curvature, stopping at the cusp floor; the construction does the rest.
function slideOnCurvesInPlace(path, candidates, options) {
  const { cuspSafetyMargin, roundCoordinates } = options;
  for (const pointIndex of candidates) {
    const ctx = getJointContext(path, pointIndex);
    if (ctx.reason) {
      continue;
    }
    const solution = calculateHarmonicTarget(ctx);
    if (!solution) {
      continue;
    }
    const floors = cuspFloors(path, ctx, jointSegments(path, ctx), cuspSafetyMargin);
    const toward = solution.target;
    const wanted = distance(ctx.node, toward);
    if (!wanted) {
      continue;
    }
    const shortened = distance(toward, ctx.P) < distance(ctx.node, ctx.P) ? "P" : "N";
    const room = Math.max(0, distance(ctx.node, ctx[shortened]) - floors[shortened]);
    const travel = Math.min(wanted, room);
    let node = interpolateVectors(ctx.node, toward, travel / wanted);
    if (roundCoordinates) {
      node = { x: Math.round(node.x), y: Math.round(node.y) };
    }
    if (node.x !== ctx.node.x || node.y !== ctx.node.y) {
      path.setPointPosition(pointIndex, node.x, node.y);
    }
  }
}

export function harmonizePathInPlace(path, pointIndices, options = {}) {
  const { continuity, preserveCurvature, moveOnCurve, equalizeHandles, ...rest } = {
    ...HARMONIZE_DEFAULTS,
    ...options,
  };

  const candidates = pointIndices?.length
    ? [...new Set(pointIndices)].sort((a, b) => a - b)
    : expandToJoints(path, undefined);

  // G3 has one construction; the nearest answer and the slide are G2 only.
  const construction =
    continuity === "G2" && preserveCurvature ? "nearest" : "canonical";
  const slides = continuity === "G2" && moveOnCurve;

  const startedPress = Array.from(path.coordinates);

  // Score the drawing as it arrived, so the finishing pass cannot be refused by the constructions' own gate.
  const arrival = new Map();
  for (const pointIndex of candidates) {
    if (!getJointContext(path, pointIndex).reason) {
      arrival.set(pointIndex, true);
    }
  }
  const scoreLimits = { maxHandleTension: rest.maxHandleTension };
  const scoreOf = (candidatePath, travel) => ({
    ...scoreJoints(candidatePath, candidates, continuity, scoreLimits, arrival),
    travel,
  });
  const handed = scoreOf(path, 0);

  // Runs on a copy and writes back only moved points, so repeated writes are not each recorded.
  const working = path.copy();

  // Squares up bent joints first; constructions solve against the tangent.
  realignSmoothJointsInPlace(working, candidates, new Set());

  // The slide runs first when enabled.
  if (slides) {
    slideOnCurvesInPlace(working, candidates, rest);
  }

  // Finishing pass: one balance, then one repair. Balancing last would undo the joint. The repair is off under G3 (it ignores the rate).
  const finishes = equalizeHandles && continuity === "G2";

  const report =
    construction === "nearest"
      ? harmonizeNearestInPlace(working, candidates, { ...rest, continuity })
      : harmonizeByJointInPlace(working, candidates, {
          ...rest,
          continuity,
          handleBias: 1,
        });

  // Balance only real joints, including ones that arrived harmonic.
  const reached = finishes
    ? report
        .filter((state) => !STRUCTURAL_SKIPS.has(state.reason))
        .map((state) => state.pointIndex)
    : [];
  let repaired = null;
  if (reached.length) {
    // The finish must not crease a smooth joint or turn a bend into an inflection; such joints keep the construction result.
    const unfinished = working.copy();
    const creasedAt = (candidate) =>
      new Set(
        reached.filter((index) => {
          const ctx = getJointContext(candidate, index);
          return (
            !ctx.reason &&
            jointKink(ctx.P, ctx.node, ctx.N) >
              gridKinkAllowance(ctx.P, ctx.node, ctx.N)
          );
        })
      );
    const bendsAt = (candidate, index) => {
      const ctx = getJointContext(candidate, index);
      if (ctx.reason) {
        return "";
      }
      const side = (from, to, beyond) =>
        Math.sign(crossProduct(subVectors(to, from), subVectors(beyond, to)));
      return `${side(ctx.P, ctx.node, ctx.PP)}/${side(ctx.node, ctx.N, ctx.NN)}`;
    };
    const creasedBefore = creasedAt(working);
    const bendsBefore = new Map(
      reached.map((index) => [index, bendsAt(working, index)])
    );
    balancePathInPlace(working, reached);
    repaired = harmonizeNearestInPlace(working, reached, {
      ...rest,
      continuity,
    });
    const creasedNow = creasedAt(working);
    const creasedByFinish = reached.filter(
      (index) =>
        (creasedNow.has(index) && !creasedBefore.has(index)) ||
        bendsAt(working, index) !== bendsBefore.get(index)
    );
    if (creasedByFinish.length) {
      // Balancing moves whole segments, so creased joints are restored with their whole stencil.
      for (const index of creasedByFinish) {
        const ctx = getJointContext(unfinished, index);
        for (const pointIndex of [index, ...Object.values(ctx.indices ?? {})]) {
          const [x, y] = unfinished.getPointPosition(pointIndex);
          working.setPointPosition(pointIndex, x, y);
        }
      }
      repaired = repaired.filter(
        (state) => !creasedByFinish.includes(state.pointIndex)
      );
    }
  }

  // Gate: a press that does not beat its input is refused whole (its steps share handles).
  let travel = 0;
  for (let index = 0; index < working.numPoints; index++) {
    const [x, y] = working.getPointPosition(index);
    travel += Math.hypot(x - startedPress[index * 2], y - startedPress[index * 2 + 1]);
  }
  if (!travel) {
    return report;
  }
  // Only strictly worse is refused; ties are kept (square-ups score as ties).
  if (isBetter(handed, scoreOf(working, 0))) {
    for (const state of report) {
      if (state.status === "skipped") {
        continue;
      }
      state.status = "skipped";
      state.reason = "reverted";
    }
    return report;
  }

  writeBack(path, working);

  if (!repaired) {
    // Joints settled by square-up or slide read already-harmonic or below-grid; verdicts describe the kept drawing.
    for (const state of report) {
      if (
        state.status !== "skipped" ||
        !["already-harmonic", "below-grid"].includes(state.reason)
      ) {
        continue;
      }
      const ctx = getJointContext(path, state.pointIndex);
      const stencil = ctx.reason
        ? [state.pointIndex]
        : [state.pointIndex, ...Object.values(ctx.indices)];
      if (
        stencil.some((index) => {
          const [x, y] = path.getPointPosition(index);
          return startedPress[index * 2] !== x || startedPress[index * 2 + 1] !== y;
        })
      ) {
        state.status = "harmonized";
        state.reason = undefined;
      }
    }
    return report;
  }

  const repairedByPoint = new Map(repaired.map((state) => [state.pointIndex, state]));
  for (const state of report) {
    if (state.status === "skipped" && STRUCTURAL_SKIPS.has(state.reason)) {
      continue;
    }

    // Against where the press started; the steps can return the drawing unchanged.
    const ctx = getJointContext(path, state.pointIndex);
    const stencil = ctx.reason
      ? [state.pointIndex]
      : [state.pointIndex, ...Object.values(ctx.indices)];
    const moved = stencil.some((index) => {
      const [x, y] = path.getPointPosition(index);
      return startedPress[index * 2] !== x || startedPress[index * 2 + 1] !== y;
    });

    const after = repairedByPoint.get(state.pointIndex);
    if (after?.status === "partial") {
      state.status = "partial";
      state.reason = after.reason;
    } else if (state.status === "partial") {
    } else if (moved) {
      state.status = "harmonized";
      state.reason = undefined;
    } else if (state.status === "harmonized") {
      state.status = "skipped";
      state.reason = "below-grid";
    }
  }
  return report;
}

// Balances only the segments a selection touches. A separate command: it is not a step of harmonization.
export function balancePathInPlace(path, pointIndices) {
  const report = [];
  const seen = new Set();
  const touched = new Set();
  const candidates = pointIndices?.length
    ? [...new Set(pointIndices)].sort((a, b) => a - b)
    : expandToJoints(path, undefined);

  for (const pointIndex of candidates) {
    const point = path.getPoint(pointIndex);
    if (!point || point.type) {
      continue;
    }
    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    for (const offset of [-3, 0]) {
      const indices = [0, 1, 2, 3].map((step) =>
        neighborIndex(path, contourIndex, contourPointIndex, offset + step)
      );
      if (indices.some((index) => index === undefined)) {
        continue;
      }
      const start = indices[0];
      if (seen.has(start)) {
        continue;
      }
      seen.add(start);
      const points = indices.map((index) => path.getPoint(index));
      if (points[0].type || points[3].type || !points[1].type || !points[2].type) {
        report.push({
          segmentIndex: start,
          contourIndex,
          status: "skipped",
          reason: "not-curve-segment",
        });
        continue;
      }
      const positions = segmentPositions(path, indices);
      // Tension is meaningful only when the handle lines cross ahead of both handles; S-segments are refused.
      if (!crossesAheadOfBothHandles(positions)) {
        report.push({
          segmentIndex: start,
          contourIndex,
          status: "skipped",
          reason: "no-forward-crossing",
        });
        continue;
      }
      // No balance for: both handles past their crossing, both collapsed, or neither reaching it.
      const startTension = handleTension(positions, "start");
      const endTension = handleTension(positions, "end");
      if (
        (!startTension && !endTension) ||
        (startTension > 1 && endTension > 1) ||
        (startTension < 0.01 && endTension < 0.01)
      ) {
        report.push({
          segmentIndex: start,
          contourIndex,
          status: "skipped",
          reason: "degenerate",
        });
        continue;
      }
      // Rounded, then balanced again from the rounded position.
      let settled = positions;
      for (let pass = 0; pass < 3; pass++) {
        const tensions = {
          start: handleTension(settled, "start"),
          end: handleTension(settled, "end"),
        };
        const balanced = balanceSegmentPreservingTension(settled, tensions);
        const rounded = [
          settled[0],
          { x: Math.round(balanced[1].x), y: Math.round(balanced[1].y) },
          { x: Math.round(balanced[2].x), y: Math.round(balanced[2].y) },
          settled[3],
        ];
        const still =
          rounded[1].x === settled[1].x &&
          rounded[1].y === settled[1].y &&
          rounded[2].x === settled[2].x &&
          rounded[2].y === settled[2].y;
        settled = rounded;
        if (still) {
          break;
        }
      }
      const placed = [settled[1], settled[2]];
      const moved = [0, 1].filter(
        (i) => placed[i].x !== positions[i + 1].x || placed[i].y !== positions[i + 1].y
      );
      if (!moved.length) {
        report.push({
          segmentIndex: start,
          contourIndex,
          status: "skipped",
          reason: "already-balanced",
        });
        continue;
      }
      for (const i of [0, 1]) {
        writePoint(path, touched, indices[i + 1], placed[i]);
      }
      report.push({ segmentIndex: start, contourIndex, status: "balanced" });
    }
  }

  return report;
}

function crossesAheadOfBothHandles(points) {
  const tunniPoint = calculateTunniPoint(points);
  if (!tunniPoint) {
    return false;
  }
  const ahead = (onCurve, handle) =>
    (tunniPoint.x - onCurve.x) * (handle.x - onCurve.x) +
      (tunniPoint.y - onCurve.y) * (handle.y - onCurve.y) >
    0;
  return ahead(points[0], points[1]) && ahead(points[3], points[2]);
}

// Both handles take the harmonic mean tension along their own directions.
function balanceSegmentPreservingTension(points, tensions) {
  const tunniPoint = calculateTunniPoint(points);
  if (!tunniPoint) {
    return points;
  }
  const equal = equalizeTensions(tensions, 1);
  const place = (anchor, tension) => {
    const ray = subVectors(tunniPoint, anchor);
    return { x: anchor.x + ray.x * tension, y: anchor.y + ray.y * tension };
  };
  return [
    points[0],
    place(points[0], equal.start),
    place(points[3], equal.end),
    points[3],
  ];
}

export function balancePath(path, pointIndices) {
  const working = path.copy();
  const report = balancePathInPlace(working, pointIndices);
  return { path: working, report };
}

function report({
  pointIndex,
  contourIndex,
  status,
  reason,
  iterations,
  tensionReduced,
  construction,
}) {
  return {
    pointIndex,
    contourIndex,
    status,
    reason,
    iterations,
    tensionReduced,
    construction,
  };
}

export { scoreJoints as scoreJointsForTest, isBetter as isBetterForTest };
