// Nearest-answer harmonization: four handle multipliers must give equal curvature, so take the smallest change.
// Unknowns are log multipliers; capped, undershot minimum-norm Gauss-Newton steps.
// Handles may not pass their tangent crossing or drop below one unit; both limits computed once.
import { calculateTunniPoint } from "./tunni-calculations.js";

// Fixed residual scale keeps the system conditioned regardless of units.
const RESIDUAL_SCALE = 200;

const DERIVATIVE_STEP = 1e-4;

const MAX_LOG_STEP = 0.4;

const UNDERSHOOT = 0.9;

const MATCHED = 1e-6;

const MAX_ITERATIONS = 80;

function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function length(v) {
  return Math.hypot(v.x, v.y);
}

function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

function endCurvature([p0, p1, p2, p3], atEnd) {
  const [a, b, c] = atEnd ? [p3, p2, p1] : [p0, p1, p2];
  const first = { x: 3 * (b.x - a.x), y: 3 * (b.y - a.y) };
  const second = { x: 6 * (c.x - 2 * b.x + a.x), y: 6 * (c.y - 2 * b.y + a.y) };
  const speed = length(first);
  if (speed < 1e-9) {
    return 0;
  }
  // Reversing negates signed curvature, so the backward end is negated.
  const k = cross(first, second) / (speed * speed * speed);
  return atEnd ? -k : k;
}

// Handles in `scales` order: A -> PP, node -> P, node -> N, C -> NN.
function handlesOf(stencil) {
  const [A, PP, P, node, N, NN, C] = stencil;
  const one = (from, handle) => {
    const delta = subtract(handle, from);
    const len = length(delta) || 1e-9;
    return { from, ux: delta.x / len, uy: delta.y / len, length: len };
  };
  return [one(A, PP), one(node, P), one(node, N), one(C, NN)];
}

function buildStencil(stencil, handles, scales) {
  const placed = handles.map((h, k) => ({
    x: h.from.x + h.ux * h.length * scales[k],
    y: h.from.y + h.uy * h.length * scales[k],
  }));
  return [
    stencil[0],
    placed[0],
    placed[1],
    stencil[3],
    placed[2],
    placed[3],
    stencil[6],
  ];
}

function segmentsOf(points) {
  return [points.slice(0, 4), points.slice(3, 7)];
}

function curvatureStepOf(points) {
  const [incoming, outgoing] = segmentsOf(points);
  const kIn = endCurvature(incoming, true);
  const kOut = endCurvature(outgoing, false);
  return (
    Math.abs(Math.abs(kIn) - Math.abs(kOut)) /
    Math.max(Math.abs(kIn), Math.abs(kOut), 1e-12)
  );
}

// Compares sizes: at an S-bend `across` picks kIn = -kOut, elsewhere kIn = kOut.
function residualOf(points, across) {
  const [incoming, outgoing] = segmentsOf(points);
  return (
    (endCurvature(incoming, true) - across * endCurvature(outgoing, false)) *
    RESIDUAL_SCALE
  );
}

function bendsAcross(points) {
  const [incoming, outgoing] = segmentsOf(points);
  return endCurvature(incoming, true) * endCurvature(outgoing, false) < 0 ? -1 : 1;
}

// Max multiplier per handle from its tangent crossing; no crossing, no ceiling.
function ceilingScales(stencil, handles, maxHandleTension) {
  const [incoming, outgoing] = segmentsOf(stencil);
  const reach = (segment, nearSide) => {
    const crossing = calculateTunniPoint(segment);
    if (!crossing) {
      return Infinity;
    }
    const onCurve = nearSide === "start" ? segment[0] : segment[3];
    return length(subtract(crossing, onCurve));
  };
  const reaches = [
    reach(incoming, "start"),
    reach(incoming, "end"),
    reach(outgoing, "start"),
    reach(outgoing, "end"),
  ];
  // A handle already past its crossing may not grow, and is not pulled back.
  return reaches.map((r, k) =>
    Number.isFinite(r)
      ? Math.max((maxHandleTension * r) / handles[k].length, 1)
      : Infinity
  );
}

export function solveNearestHandleScales(stencil, options = {}) {
  const {
    maxHandleTension = 1,
    minHandleLength = 1,
    iterations = MAX_ITERATIONS,
    outerHandlesHold = false,
    // 1 or 0 per handle in stencil order. A serif easing moves only its own two.
    dials: requestedDials = null,
  } = options;

  const handles = handlesOf(stencil);
  const scales = [1, 1, 1, 1];
  const arrived = curvatureStepOf(stencil);
  if (arrived <= MATCHED) {
    return {
      scales,
      status: "skipped",
      reason: "already-harmonic",
      curvatureStep: arrived,
    };
  }

  const across = bendsAcross(stencil);
  const dials = requestedDials ?? (outerHandlesHold ? [0, 1, 1, 0] : [1, 1, 1, 1]);
  const ceilings = ceilingScales(stencil, handles, maxHandleTension);
  const floors = handles.map((h, k) =>
    Math.min(minHandleLength / h.length, ceilings[k])
  );
  const onALimit = () =>
    scales.some(
      (s, k) => dials[k] && (s >= ceilings[k] - 1e-12 || s <= floors[k] + 1e-12)
    );

  for (let iteration = 0; iteration < iterations; iteration++) {
    const residual = residualOf(buildStencil(stencil, handles, scales), across);
    if (Math.abs(residual) < 1e-10) {
      break;
    }

    const jacobian = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      if (!dials[k]) {
        continue;
      }
      const stepped = scales.slice();
      stepped[k] *= Math.exp(DERIVATIVE_STEP);
      const other = residualOf(buildStencil(stencil, handles, stepped), across);
      jacobian[k] = (other - residual) / DERIVATIVE_STEP;
    }

    // Minimum-norm step along the Jacobian; the epsilon keeps the division finite.
    let normal = 1e-7;
    for (let k = 0; k < 4; k++) {
      normal += jacobian[k] * jacobian[k];
    }
    const multiplier = -residual / normal;

    let largest = 0;
    for (let k = 0; k < 4; k++) {
      largest = Math.max(largest, Math.abs(jacobian[k] * multiplier));
    }
    if (largest === 0) {
      break;
    }
    const damping = largest > MAX_LOG_STEP ? MAX_LOG_STEP / largest : 1;

    for (let k = 0; k < 4; k++) {
      if (!dials[k]) {
        continue;
      }
      scales[k] *= Math.exp(jacobian[k] * multiplier * damping * UNDERSHOOT);
      scales[k] = Math.min(ceilings[k], Math.max(floors[k], scales[k]));
    }
  }

  const curvatureStep = curvatureStepOf(buildStencil(stencil, handles, scales));
  if (curvatureStep <= MATCHED) {
    return { scales, status: "solved", reason: undefined, curvatureStep };
  }
  return {
    scales,
    status: "partial",
    // Stops at a limit, or when the sides curve opposite ways and no length can match.
    reason: onALimit() ? "tension-limited" : "degenerate",
    curvatureStep,
  };
}

export function applyHandleScales(stencil, scales) {
  return buildStencil(stencil, handlesOf(stencil), scales);
}
