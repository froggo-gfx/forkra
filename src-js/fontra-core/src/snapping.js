import { cubicVelocityAt } from "./offset-contour.js";

// A kind is a direction, not a source: lines running the same way pull equally. The exceptions below are sources switched on and off as a group.
export const KIND = Object.freeze({
  ORTHOGONAL: "orthogonal",
  DIAGONAL: "diagonal",
  INTERSECTION: "intersection",
  // Off-curves: a handle states a direction, not a place, so aligning to one is opt-in.
  OFF_CURVE: "offCurve",
  // A curve continued past its end: the candidate is a shape, so it has its own geometry.
  CURVATURE: "curvature",
  // Generated geometry that moves with the drag: weightless by default; raise the weight to snap to the outline being made.
  OWN_GENERATED: "ownGenerated",
  OTHER: "other",
});

export function makeLineCandidate({ x, y, angle, kind, source, permanent }) {
  const radians = (angle * Math.PI) / 180;
  return {
    type: "line",
    x,
    y,
    dx: Math.cos(radians),
    dy: Math.sin(radians),
    kind,
    permanent: !!permanent,
    source: source || { x, y },
  };
}

export function makePointCandidate({ x, y, kind, source, permanent }) {
  return {
    type: "point",
    x,
    y,
    kind,
    permanent: !!permanent,
    source: source || { x, y },
  };
}

// Keeps the cubic's control points; evaluated outside [0, 1] it continues the curve. `extend`: parameter distance past each end (1 doubles the curve).
export function makeCurveCandidate({ points, kind, extend, source, permanent }) {
  return {
    type: "curve",
    points,
    extend: extend ?? SNAP_PARAMETERS.curvatureExtend,
    kind,
    permanent: !!permanent,
    source: source || points[3],
  };
}

function cubicAt(points, t) {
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

function cubicTangentAt(points, t) {
  const { x: dx, y: dy } = cubicVelocityAt(points, t);
  const length = Math.hypot(dx, dy);
  return length < 1e-12 ? { dx: 1, dy: 0 } : { dx: dx / length, dy: dy / length };
}

// Only the runs outside the drawn segment.
function projectionSpans(candidate) {
  const extend = Math.max(candidate.extend, 0);
  return [
    [-extend, 0],
    [1, 1 + extend],
  ];
}

const PROJECTION_SAMPLES = 24;
const PROJECTION_REFINEMENTS = 20;

// Fixed sweep and bisection counts keep the result continuous in its input.
export function projectOntoCurve(candidate, point) {
  const { points } = candidate;
  let best = null;
  for (const [from, to] of projectionSpans(candidate)) {
    if (to - from < 1e-12) {
      continue;
    }
    for (let i = 0; i <= PROJECTION_SAMPLES; i++) {
      const t = from + ((to - from) * i) / PROJECTION_SAMPLES;
      const at = cubicAt(points, t);
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      if (!best || distance < best.distance) {
        best = { t, distance, from, to };
      }
    }
  }
  if (!best) {
    const at = cubicAt(points, 1);
    return { ...at, t: 1 };
  }
  const step = (best.to - best.from) / PROJECTION_SAMPLES;
  let low = Math.max(best.from, best.t - step);
  let high = Math.min(best.to, best.t + step);
  for (let i = 0; i < PROJECTION_REFINEMENTS; i++) {
    const middle = (low + high) / 2;
    const a = (low + middle) / 2;
    const b = (middle + high) / 2;
    const da = Math.hypot(
      cubicAt(points, a).x - point.x,
      cubicAt(points, a).y - point.y
    );
    const db = Math.hypot(
      cubicAt(points, b).x - point.x,
      cubicAt(points, b).y - point.y
    );
    if (da < db) {
      high = middle;
    } else {
      low = middle;
    }
  }
  const t = (low + high) / 2;
  return { ...cubicAt(points, t), t };
}

export function projectOntoLine(candidate, point) {
  const vx = point.x - candidate.x;
  const vy = point.y - candidate.y;
  const along = vx * candidate.dx + vy * candidate.dy;
  return {
    x: candidate.x + along * candidate.dx,
    y: candidate.y + along * candidate.dy,
  };
}

export function distanceToCandidate(candidate, point) {
  if (candidate.type === "point") {
    return Math.hypot(point.x - candidate.x, point.y - candidate.y);
  }
  const foot =
    candidate.type === "curve"
      ? projectOntoCurve(candidate, point)
      : projectOntoLine(candidate, point);
  return Math.hypot(point.x - foot.x, point.y - foot.y);
}

// Where a candidate puts a snapped point; shared by resolver, rounding and readout.
export function projectOntoCandidate(candidate, point) {
  if (candidate.type === "point") {
    return { x: candidate.x, y: candidate.y };
  }
  if (candidate.type === "curve") {
    const foot = projectOntoCurve(candidate, point);
    return { x: foot.x, y: foot.y };
  }
  return projectOntoLine(candidate, point);
}

export const MIN_CROSSING_ANGLE_DEG = 15;

function kindWeight(kind) {
  return SNAP_PARAMETERS.weights[kind] ?? SNAP_PARAMETERS.weights[KIND.OTHER];
}

export function crossLines(a, b) {
  // Only two lines make a crossing.
  if (a.type !== "line" || b.type !== "line") {
    return null;
  }
  // Weightless kinds cannot form crossings, or a zero weight would not mean zero.
  if (!kindWeight(a.kind) || !kindWeight(b.kind)) {
    return null;
  }
  const cross = a.dx * b.dy - a.dy * b.dx;
  const sinLimit = Math.sin((MIN_CROSSING_ANGLE_DEG * Math.PI) / 180);
  if (Math.abs(cross) < sinLimit) {
    return null;
  }
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / cross;
  const x = a.x + t * a.dx;
  const y = a.y + t * a.dy;
  // A crossing is its own kind, regardless of which directions produced it.
  return {
    ...makePointCandidate({
      x,
      y,
      kind: KIND.INTERSECTION,
      source: a.source,
      permanent: a.permanent && b.permanent,
    }),
    sources: [a, b],
  };
}

export const SNAP_PARAMETERS_DEFAULTS = Object.freeze({
  reachPixels: 12,
  holdBonus: 1.3,
  noSnapPull: 0.97,
  pointerWeight: 0.5,
  pointerFalloffReaches: 8,
  overruleMargin: 1.6,
  overruleFrames: 4,
  acquireSpeedPixels: 600,
  escapeSpeedPixels: 1400,
  // No snapping until the cursor moves this far: a dragged point starts on its neighbours' guides.
  startTravelPixels: 12,
  // Switches as 0/1 so they persist like the numbers. Diagonals are off by default; the diagonal key snaps to diagonals only.
  diagonalsEnabled: 0,
  // Off-curves cast no rays until enabled.
  offCurveSources: 0,
  // Curve continuation is held under a key, not left on.
  curvatureEnabled: 0,
  curvatureExtend: 1,
  // Fixed-edge-point drags pin one edge, so snapping fights them; off by default with its own switch.
  snapDuringFixedEdgePoint: 0,
  // Other modified drags state their own geometry; each has its own switch, all off.
  snapDuringAlt: 0,
  snapDuringTangentEdgePoint: 0,
  snapDuringTensionAware: 0,
  snapDuringPowerTensionAware: 0,
  snapDuringIndependentEdgePoint: 0,
  snapDuringPointSlide: 0,
  snapDuringHandleLength: 0,
  // Alt drags of corners still snap: a corner has no tangent to hold.
  altCornersSnap: 1,
  // Per-kind reach as a multiple of reachPixels, so reach and precedence are independent.
  reaches: Object.freeze({
    [KIND.ORTHOGONAL]: 1,
    [KIND.DIAGONAL]: 1,
    [KIND.INTERSECTION]: 1,
    [KIND.OFF_CURVE]: 1,
    [KIND.CURVATURE]: 1,
    [KIND.OWN_GENERATED]: 1,
    [KIND.OTHER]: 1,
  }),
  weights: Object.freeze({
    [KIND.ORTHOGONAL]: 1.0,
    [KIND.DIAGONAL]: 0.8,
    // Just above a single constraint.
    [KIND.INTERSECTION]: 1.05,
    [KIND.OFF_CURVE]: 0.7,
    [KIND.CURVATURE]: 1.0,
    // Collected and shown in the readout, but never wins until raised.
    [KIND.OWN_GENERATED]: 0,
    [KIND.OTHER]: 0.3,
  }),
});

// Live values read every frame, so the tuning panel applies immediately.
export const SNAP_PARAMETERS = {
  ...SNAP_PARAMETERS_DEFAULTS,
  reaches: { ...SNAP_PARAMETERS_DEFAULTS.reaches },
  weights: { ...SNAP_PARAMETERS_DEFAULTS.weights },
};

// Two writers (panel and toggle keys), so the panel is notified of outside changes.
const parameterListeners = new Set();

export function subscribeSnapParameters(listener) {
  parameterListeners.add(listener);
  return () => parameterListeners.delete(listener);
}

function notifySnapParameters() {
  for (const listener of parameterListeners) {
    listener();
  }
}

export function setSnapParameter(path, value) {
  if (path.startsWith("reaches.")) {
    SNAP_PARAMETERS.reaches[path.slice("reaches.".length)] = value;
  } else if (path.startsWith("weights.")) {
    SNAP_PARAMETERS.weights[path.slice("weights.".length)] = value;
  } else {
    SNAP_PARAMETERS[path] = value;
  }
  notifySnapParameters();
}

export function resetSnapParameters() {
  Object.assign(SNAP_PARAMETERS, SNAP_PARAMETERS_DEFAULTS);
  SNAP_PARAMETERS.reaches = { ...SNAP_PARAMETERS_DEFAULTS.reaches };
  SNAP_PARAMETERS.weights = { ...SNAP_PARAMETERS_DEFAULTS.weights };
  notifySnapParameters();
}

function falloff(u) {
  return u >= 1 ? 0 : 1 - u * u;
}

function sameCandidate(a, b) {
  if (!a || !b || a.type !== b.type || a.kind !== b.kind) {
    return false;
  }
  if (a.type === "curve") {
    // Projections are equal when built on the same four points.
    return a.points.every(
      (point, i) =>
        Math.abs(point.x - b.points[i].x) < 1e-9 &&
        Math.abs(point.y - b.points[i].y) < 1e-9
    );
  }
  if (a.type === "point") {
    return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
  }
  const parallel = Math.abs(a.dx * b.dy - a.dy * b.dx) < 1e-9;
  return parallel && Math.abs((b.x - a.x) * a.dy - (b.y - a.y) * a.dx) < 1e-9;
}

export function reachForKind(kind, pixelUnit) {
  return SNAP_PARAMETERS.reachPixels * (SNAP_PARAMETERS.reaches[kind] ?? 1) * pixelUnit;
}

export function candidatePull(candidate, cursor, { pixelUnit, held }) {
  const reach = reachForKind(candidate.kind, pixelUnit);
  const weight = kindWeight(candidate.kind);
  const bonus = sameCandidate(candidate, held) ? SNAP_PARAMETERS.holdBonus : 1;
  return weight * bonus * falloff(distanceToCandidate(candidate, cursor) / reach);
}

// The release floor is a distance test, so the weight is divided out; weight only ranks candidates. Weightless kinds still never snap.
function clearsFloor(candidate, pull) {
  const weight = kindWeight(candidate.kind);
  return weight > 0 && pull / weight > SNAP_PARAMETERS.noSnapPull;
}

// Equivalent geometry shares one target; the source only feeds the marker.
function candidateKey(candidate) {
  const number = (value) => Math.round(value * 1e9) / 1e9;
  let geometry;
  if (candidate.type === "line") {
    const sign =
      candidate.dx < -1e-9 || (Math.abs(candidate.dx) < 1e-9 && candidate.dy < 0)
        ? -1
        : 1;
    geometry = [
      candidate.dx * sign,
      candidate.dy * sign,
      (candidate.x * candidate.dy - candidate.y * candidate.dx) * sign,
    ];
  } else if (candidate.type === "curve") {
    geometry = [...candidate.points.flatMap((p) => [p.x, p.y]), candidate.extend];
  } else {
    geometry = [candidate.x, candidate.y];
  }
  return `${candidate.type}:${candidate.kind}:${geometry.map(number).join(",")}`;
}

function compareSources(a, b, cursor) {
  return (
    Math.hypot(a.x - cursor.x, a.y - cursor.y) -
      Math.hypot(b.x - cursor.x, b.y - cursor.y) ||
    a.x - b.x ||
    a.y - b.y ||
    String(a.id || "").localeCompare(String(b.id || ""))
  );
}

function compareScored(a, b, cursor) {
  const actualPoint = (c) => c.type === "point" && !c.sources;
  return (
    Number(actualPoint(b.candidate)) - Number(actualPoint(a.candidate)) ||
    b.pull - a.pull ||
    compareSources(a.candidate.source, b.candidate.source, cursor) ||
    candidateKey(a.candidate).localeCompare(candidateKey(b.candidate))
  );
}

export function resolveSnap(candidates, cursor, options) {
  const { constraint } = options;
  if (constraint) {
    // A held line already fixes one degree of freedom; this searches for the second. Shift is never overruled.
    const onConstraint = projectOntoLine(constraint, cursor);
    const targets = [];
    let near = null;
    for (const candidate of candidates) {
      const sourcePull = candidatePull(candidate, cursor, options);
      const crossing =
        candidate.type === "point" && distanceToCandidate(constraint, candidate) < 1e-9
          ? candidate
          : crossLines(constraint, candidate);
      if (!crossing) {
        continue;
      }
      const pull = candidatePull(crossing, cursor, options);
      if (
        sourcePull > 0 &&
        pull > 0 &&
        (!near ||
          pull > near.pull ||
          (pull === near.pull &&
            compareSources(candidate.source, near.candidate.source, cursor) < 0))
      ) {
        near = {
          candidate,
          pull,
          kind: candidate.kind,
          position: { x: crossing.x, y: crossing.y },
        };
      }
      if (clearsFloor(candidate, sourcePull) && clearsFloor(crossing, pull)) {
        targets.push({ candidate: crossing, pull, sourceCandidate: candidate });
      }
    }
    targets.sort((a, b) => compareScored(a, b, cursor));
    if (targets.length) {
      const { candidate, pull, sourceCandidate } = targets[0];
      return {
        position: { x: candidate.x, y: candidate.y },
        pull,
        held: [sourceCandidate],
        freedom: "point",
      };
    }
    return { position: onConstraint, pull: 0, held: [], freedom: "line", near };
  }

  const { held, pixelUnit } = options;
  const speed = options.speed || 0;
  // Below this speed the designer is placing; above it, travelling (Inkscape also defers snapping while moving).
  const settled = speed <= SNAP_PARAMETERS.acquireSpeedPixels;

  const heldDistance = held ? distanceToCandidate(held, cursor) : 0;
  const previous = options.overrule;
  const movingAway =
    held && previous && Number.isFinite(previous.heldDistance)
      ? heldDistance > previous.heldDistance + 1e-9
      : false;

  // Escaping needs settling on a guide (arms) then leaving it fast. The escaped candidate stays refused until the cursor leaves its reach.
  const escapeIn = options.escape || { armed: false, refused: null };
  let escapeOut = { armed: escapeIn.armed, refused: escapeIn.refused };
  if (
    escapeOut.refused &&
    distanceToCandidate(escapeOut.refused, cursor) >
      reachForKind(escapeOut.refused.kind, pixelUnit)
  ) {
    escapeOut.refused = null;
  }
  if (!held) {
    escapeOut.armed = false;
  } else if (settled) {
    escapeOut.armed = true;
  } else if (
    escapeOut.armed &&
    movingAway &&
    speed > SNAP_PARAMETERS.escapeSpeedPixels
  ) {
    return {
      position: { ...cursor },
      pull: 0,
      held: [],
      freedom: "free",
      suggestion: null,
      overrule: null,
      near: null,
      escape: { armed: false, refused: held },
      escaped: held,
    };
  }

  // Held candidates are never culled, even when their source leaves collection range.
  let pool = escapeOut.refused
    ? candidates.filter((candidate) => !sameCandidate(candidate, escapeOut.refused))
    : candidates;
  if (held) {
    pool = [...pool.filter((candidate) => !sameCandidate(candidate, held)), held];
  }
  if (!settled) {
    pool = held ? [held] : [];
  }

  const scored = [];
  const scoredKeys = new Set();
  let near = null;
  for (const candidate of pool) {
    const pull = candidatePull(candidate, cursor, options);
    // Strongest candidate, even below the floor, for the indicator.
    if (
      pull > 0 &&
      (!near ||
        pull > near.pull ||
        (pull === near.pull && compareScored({ candidate, pull }, near, cursor) < 0))
    ) {
      near = { candidate, pull };
    }
    if (!clearsFloor(candidate, pull)) {
      continue;
    }
    const key = candidateKey(candidate);
    if (scoredKeys.has(key)) {
      continue;
    }
    scoredKeys.add(key);
    scored.push({ candidate, pull });
  }
  scored.sort((a, b) => compareScored(a, b, cursor));

  if (!scored.length) {
    return {
      position: { ...cursor },
      pull: 0,
      held: [],
      freedom: "free",
      suggestion: null,
      overrule: null,
      escape: escapeOut,
      near: near
        ? {
            position: projectOntoCandidate(near.candidate, cursor),
            pull: near.pull,
            kind: near.candidate.kind,
            candidate: near.candidate,
          }
        : null,
    };
  }

  // A held guide is kept unless a rival beats it by a margin while the cursor moves away for several frames.
  let winning = scored[0];
  let suggestion = null;
  let nextOverrule = null;
  const heldEntry = held
    ? scored.find((entry) => sameCandidate(entry.candidate, held))
    : null;
  if (heldEntry) {
    let count = 0;
    if (!sameCandidate(winning.candidate, held)) {
      const rival = winning;
      const beatsMargin = rival.pull >= heldEntry.pull * SNAP_PARAMETERS.overruleMargin;
      if (beatsMargin && movingAway) {
        count = sameCandidate(previous?.candidate, rival.candidate)
          ? previous.count + 1
          : 1;
      }
      if (count < SNAP_PARAMETERS.overruleFrames) {
        suggestion = rival.candidate;
        winning = heldEntry;
      }
      nextOverrule = { candidate: rival.candidate, count, heldDistance };
    } else {
      nextOverrule = { candidate: null, count: 0, heldDistance };
    }
  }

  const winner = winning.candidate;
  if (winner.type === "point") {
    return {
      position: { x: winner.x, y: winner.y },
      pull: winning.pull,
      held: winner.sources ? [...winner.sources] : [winner],
      freedom: "point",
      suggestion,
      overrule: nextOverrule,
      escape: escapeOut,
    };
  }

  for (const { candidate } of scored) {
    if (candidate.type !== "line" || sameCandidate(candidate, winner)) {
      continue;
    }
    const crossing = crossLines(winner, candidate);
    if (!crossing) {
      continue;
    }
    // Only movement along the first guide decides whether a second captures.
    const crossingPull = candidatePull(
      crossing,
      projectOntoCandidate(winner, cursor),
      options
    );
    if (clearsFloor(crossing, crossingPull)) {
      return {
        position: { x: crossing.x, y: crossing.y },
        pull: crossingPull,
        held: [winner, candidate],
        freedom: "point",
        suggestion,
        overrule: nextOverrule,
        escape: escapeOut,
      };
    }
  }

  // A projected curve fixes one degree of freedom, like a line.
  return {
    position: projectOntoCandidate(winner, cursor),
    pull: winning.pull,
    held: [winner],
    freedom: "line",
    suggestion,
    overrule: nextOverrule,
    escape: escapeOut,
  };
}

export function resolveSnapForPoints(candidatesForPoint, points, cursor, options) {
  const reach = SNAP_PARAMETERS.reachPixels * options.pixelUnit;
  const pointerSpan = reach * SNAP_PARAMETERS.pointerFalloffReaches;
  const noWin = {
    delta: { x: 0, y: 0 },
    pointIndex: -1,
    position: null,
    pull: 0,
    held: [],
    freedom: "free",
    suggestion: null,
    overrule: null,
    escape: options.escape || null,
    near: null,
  };
  let best = { ...noWin };
  let bestScore = 0;

  // 0: the strongest alignment wins; between: pulls are discounted by distance from the hand; 1: only the point under the hand.
  let anchorIndex = -1;
  if (SNAP_PARAMETERS.pointerWeight >= 1) {
    let nearest = Infinity;
    points.forEach((point, pointIndex) => {
      const distance = Math.hypot(point.x - cursor.x, point.y - cursor.y);
      if (distance < nearest) {
        nearest = distance;
        anchorIndex = pointIndex;
      }
    });
  }

  points.forEach((point, pointIndex) => {
    if (point.fixed || (anchorIndex >= 0 && pointIndex !== anchorIndex)) {
      return;
    }
    // Holds belong to the pair; candidates held by another point get no bonus.
    const held =
      options.held && options.held.pointIndex === pointIndex
        ? options.held.candidate
        : null;
    const result = resolveSnap(candidatesForPoint(point, pointIndex), point, {
      ...options,
      // A point held on a line by the rules keeps it; otherwise the shared delta is constrained.
      constraint:
        point.constraint ||
        (options.constraint
          ? {
              ...options.constraint,
              x: options.constraint.x + point.x - points[0].x,
              y: options.constraint.y + point.y - points[0].y,
            }
          : undefined),
      held,
      overrule: held ? options.overrule : null,
      escape: held ? options.escape : null,
    });
    if (held) {
      // Only the holding point owns the escape state.
      best.escape = result.escape;
    }
    if (!result.held.length) {
      // Near misses still feed the indicator.
      if (result.near && (!best.near || result.near.pull > best.near.pull)) {
        best.near = { ...result.near, pointIndex };
      }
      return;
    }
    const pointerDistance = Math.hypot(point.x - cursor.x, point.y - cursor.y);
    const discount =
      1 - SNAP_PARAMETERS.pointerWeight * Math.min(1, pointerDistance / pointerSpan);
    const score = result.pull * discount;
    if (score > bestScore) {
      bestScore = score;
      best = {
        delta: { x: result.position.x - point.x, y: result.position.y - point.y },
        pointIndex,
        position: result.position,
        pull: result.pull,
        held: result.held,
        freedom: result.freedom,
        suggestion: result.suggestion,
        overrule: result.overrule,
        escape: result.escape,
        near: best.near,
      };
    }
  });

  return best;
}

function isOrthogonal(angle) {
  const a = ((angle % 180) + 180) % 180;
  return Math.abs(a) < 1e-9 || Math.abs(a - 90) < 1e-9;
}

// A held key restricts to one kind; otherwise each switchable kind follows its switch.
function candidateFilter(only) {
  if (only === "guides") {
    return (candidate) => candidate.guide === true;
  }
  if (only) {
    const kind = only === "curvature" ? KIND.CURVATURE : KIND.DIAGONAL;
    return (candidate) => candidate.kind === kind;
  }
  return (candidate) => {
    if (candidate.kind === KIND.DIAGONAL) {
      return !!SNAP_PARAMETERS.diagonalsEnabled;
    }
    if (candidate.kind === KIND.CURVATURE) {
      return !!SNAP_PARAMETERS.curvatureEnabled;
    }
    return true;
  };
}

export function collectCandidates(scene, cursor, { pixelUnit, only }) {
  const candidates = new Map();
  const allowed = candidateFilter(only);
  const add = (candidate) => {
    if (
      !allowed(candidate) ||
      distanceToCandidate(candidate, cursor) >= reachForKind(candidate.kind, pixelUnit)
    ) {
      return;
    }
    const key = candidateKey(candidate);
    const previous = candidates.get(key);
    if (!previous) {
      candidates.set(key, { ...candidate, references: [candidate.source] });
      return;
    }
    const references = previous.references;
    references.push(candidate.source);
    if (
      Number(candidate.permanent) > Number(previous.permanent) ||
      (candidate.permanent === previous.permanent &&
        compareSources(candidate.source, previous.source, cursor) < 0)
    ) {
      candidates.set(key, { ...candidate, references });
    }
  };

  for (const metric of scene.metrics || []) {
    add(
      makeLineCandidate({
        x: cursor.x,
        y: metric.value,
        angle: 0,
        kind: metric.kind === "band" ? KIND.OTHER : KIND.ORTHOGONAL,
        source: {
          x: cursor.x,
          y: metric.value,
          id: `metric/${metric.name ?? metric.value}`,
        },
        permanent: true,
      })
    );
  }

  for (const guide of scene.guides || []) {
    add({
      ...makeLineCandidate({
        x: guide.x,
        y: guide.y,
        angle: guide.angle,
        kind: isOrthogonal(guide.angle) ? KIND.ORTHOGONAL : KIND.DIAGONAL,
        source: guide,
        permanent: true,
      }),
      guide: true,
    });
  }

  for (const point of scene.points || []) {
    if (point.offCurve && !SNAP_PARAMETERS.offCurveSources) {
      continue;
    }
    const kind = point.kind || (point.offCurve ? KIND.OFF_CURVE : KIND.ORTHOGONAL);
    const reach = reachForKind(kind, pixelUnit);
    const withinX = Math.abs(point.x - cursor.x) < reach;
    const withinY = Math.abs(point.y - cursor.y) < reach;
    if (!withinX && !withinY) {
      continue;
    }
    if (
      !point.offCurve &&
      withinX &&
      withinY &&
      Math.hypot(point.x - cursor.x, point.y - cursor.y) < reach
    ) {
      add(makePointCandidate({ x: point.x, y: point.y, kind, source: point }));
    }
    if (withinY) {
      add(makeLineCandidate({ x: point.x, y: point.y, angle: 0, kind, source: point }));
    }
    if (withinX) {
      add(
        makeLineCandidate({ x: point.x, y: point.y, angle: 90, kind, source: point })
      );
    }
  }

  for (const segment of scene.segments || []) {
    add(
      makeLineCandidate({
        x: segment.x,
        y: segment.y,
        angle: segment.angle,
        kind: isOrthogonal(segment.angle) ? KIND.ORTHOGONAL : KIND.DIAGONAL,
        source: segment,
      })
    );
  }

  for (const curve of scene.curves || []) {
    if (!curve.points?.length) {
      continue;
    }
    add(
      makeCurveCandidate({
        points: curve.points,
        kind: KIND.CURVATURE,
        source: curve.points[3],
      })
    );
  }

  return [...candidates.values()];
}

export function roundSnapped(result, roundFunc) {
  const { position, held, freedom } = result;
  if (freedom === "point") {
    return { ...position };
  }
  if (freedom === "free" || !held.length) {
    return { x: roundFunc(position.x), y: roundFunc(position.y) };
  }
  const candidate = held[0];
  if (candidate.type === "curve") {
    // Round along the tangent at the foot, then project back; rounding across the curve would leave it.
    const foot = projectOntoCurve(candidate, position);
    const tangent = cubicTangentAt(candidate.points, foot.t);
    const stepped = {
      x: foot.x + (roundFunc(foot.x) - foot.x) * tangent.dx * tangent.dx,
      y: foot.y + (roundFunc(foot.y) - foot.y) * tangent.dy * tangent.dy,
    };
    const back = projectOntoCurve(candidate, stepped);
    return { x: back.x, y: back.y };
  }
  const line = candidate;
  const along = (position.x - line.x) * line.dx + (position.y - line.y) * line.dy;
  const rounded = roundFunc(along);
  return { x: line.x + rounded * line.dx, y: line.y + rounded * line.dy };
}

// Modified drags state their own geometry, so snapping is off: Alt equalizes, Z slides, X/C keep shape, A moves one edge point end, V slides a point, B a handle.
// D and S pin one edge and have a switch. Read every frame.
export function dragSuppressesSnapping(
  event,
  modes,
  snapDuringFixedEdgePoint = SNAP_PARAMETERS.snapDuringFixedEdgePoint
) {
  return dragSnapPolicy(event, modes, { snapDuringFixedEdgePoint }).suppressed;
}

// Alt is read from the event, the rest from the tool's modes.
const MODIFIER_SNAP_SWITCHES = [
  ["tangentEdgePointMode", "snapDuringTangentEdgePoint"],
  ["tensionAwareMode", "snapDuringTensionAware"],
  ["powerTensionAwareMode", "snapDuringPowerTensionAware"],
  ["independentEdgePointMode", "snapDuringIndependentEdgePoint"],
  ["pointSlideMode", "snapDuringPointSlide"],
  ["handleLengthMode", "snapDuringHandleLength"],
  ["fixedEdgePointMode", "snapDuringFixedEdgePoint"],
  ["fixedEdgePointCompressMode", "snapDuringFixedEdgePoint"],
];

// `suppressed`, or `only` a narrower set. `cornersOnly` lets an Alt drag snap.
export function dragSnapPolicy(
  event,
  modes,
  {
    cornersOnly = false,
    snapDuringFixedEdgePoint = SNAP_PARAMETERS.snapDuringFixedEdgePoint,
  } = {}
) {
  const switches = { ...SNAP_PARAMETERS, snapDuringFixedEdgePoint };
  for (const [mode, key] of MODIFIER_SNAP_SWITCHES) {
    if (modes?.[mode] && !switches[key]) {
      return { suppressed: true, only: undefined };
    }
  }
  if (event?.altKey && !switches.snapDuringAlt) {
    return cornersOnly && switches.altCornersSnap
      ? { suppressed: false, only: undefined }
      : { suppressed: true, only: undefined };
  }
  return { suppressed: false, only: undefined };
}
