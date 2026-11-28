import { fitRunHandleLengths } from "./serif-easing-fit.js";
import * as vector from "./vector.js";

// Axes nearly along the stroke are pushed toward the near side so the frame never flips.
export const MIN_AXIS_TANGENT_SEPARATION_DEG = 15;

function unitFromDegrees(degrees) {
  const radians = (degrees * Math.PI) / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
}

function rawAxisForMode(axisMode, axisAngle, tangent, normal) {
  switch (axisMode) {
    case "horizontal":
      return { x: 1, y: 0 };
    case "vertical":
      return { x: 0, y: 1 };
    case "absolute":
      return unitFromDegrees(axisAngle ?? 0);
    case "tilt":
    // Relative to the edge point, so it follows a leaning stroke and interpolates.
    default:
      // Uses the edge point normal, which carries the angle lock.
      return normal ?? vector.rotateVector90CW(tangent);
  }
}

// Toward the near side: crossing would flip the frame under a tilt.
function separateFromTangent(axis, tangent) {
  const cross = axis.x * tangent.y - axis.y * tangent.x;
  const dot = axis.x * tangent.x + axis.y * tangent.y;
  const minSine = Math.sin((MIN_AXIS_TANGENT_SEPARATION_DEG * Math.PI) / 180);
  if (Math.abs(cross) >= minSine) {
    return axis;
  }
  const tangentAngle = Math.atan2(tangent.y, tangent.x);
  // The direction along the tangent, so "above" is unambiguous.
  const above = dot >= 0 ? -cross : cross;
  const side = above === 0 ? 1 : Math.sign(above);
  const separated =
    tangentAngle + (side * MIN_AXIS_TANGENT_SEPARATION_DEG * Math.PI) / 180;
  return { x: Math.cos(separated), y: Math.sin(separated) };
}

// Positive u is the contour's left, as for edge points.
function orientToLeft(axis, normal) {
  return axis.x * normal.x + axis.y * normal.y < 0 ? { x: -axis.x, y: -axis.y } : axis;
}

// Depth points into the stroke; when the axis lies along the stroke the tangent is unreliable, so votes are weighted by squareness.
function depthForAxis(axis, outward, continuation) {
  const depth = { x: -axis.y, y: axis.x };
  const tangentVote = -(depth.x * outward.x + depth.y * outward.y);
  if (!continuation) {
    return tangentVote < 0 ? { x: -depth.x, y: -depth.y } : depth;
  }
  const chord = vector.normalizeVector(continuation);
  const chordVote = depth.x * chord.x + depth.y * chord.y;
  const weight = Math.abs(tangentVote);
  const into = weight * tangentVote + (1 - weight) * chordVote;
  return into < 0 ? { x: -depth.x, y: -depth.y } : depth;
}

export function computeSerifFrame({
  endpoint,
  tangent,
  normal,
  axisMode,
  axisAngle,
  axisTilt,
  // Direction from the terminal into the stroke; orients depth.
  continuation = null,
}) {
  const outward = vector.normalizeVector(tangent);
  let axis = vector.normalizeVector(
    rawAxisForMode(axisMode, axisAngle, outward, normal)
  );

  // Tilt after orienting left, or one value would turn the two ends opposite ways. Positive tilts toward the stroke on the left.
  axis = orientToLeft(axis, normal);
  if (axisMode === "tilt" && axisTilt) {
    const radians = (axisTilt * Math.PI) / 180;
    const depth = depthForAxis(axis, outward, continuation);
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    axis = {
      x: axis.x * cos + depth.x * sin,
      y: axis.y * cos + depth.y * sin,
    };
  }

  // Separation last, so tilts along the stroke are held off it. Only free axes; forced ones (Vertical) keep their direction.
  if (axisMode === "perpendicular" || axisMode === "tilt") {
    axis = orientToLeft(separateFromTangent(axis, outward), normal);
  }

  const depth = depthForAxis(axis, outward, continuation);

  // Derived from normal and tangent, so the frame cannot flip.
  const handedness = Math.sign(-normal.x * outward.y + normal.y * outward.x) || 1;
  axis = { x: depth.y * handedness, y: -depth.x * handedness };

  const origin = { x: endpoint.x, y: endpoint.y };

  return {
    origin,
    axis,
    depth,
    toFrame(point) {
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      return { u: dx * axis.x + dy * axis.y, v: dx * depth.x + dy * depth.y };
    },
    toGlyph({ u, v }) {
      return {
        x: origin.x + axis.x * u + depth.x * v,
        y: origin.y + axis.y * u + depth.y * v,
      };
    },
  };
}

// The stem wall in the terminal frame, from the edge point inward. Fixed sample and bisection counts keep the output continuous.

const SCAN_SAMPLES = 256;
// Below 1e-12 parameter units.
const BISECT_STEPS = 40;
const LENGTH_SAMPLES = 256;

function lerp(a, b, t) {
  return { u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t };
}

function evaluate(points, t) {
  if (points.length === 2) {
    return lerp(points[0], points[1], t);
  }
  const a = lerp(points[0], points[1], t);
  const b = lerp(points[1], points[2], t);
  const c = lerp(points[2], points[3], t);
  return lerp(lerp(a, b, t), lerp(b, c, t), t);
}

function derivative(points, t) {
  if (points.length === 2) {
    return { u: points[1].u - points[0].u, v: points[1].v - points[0].v };
  }
  const s = 1 - t;
  return {
    u:
      3 * s * s * (points[1].u - points[0].u) +
      6 * s * t * (points[2].u - points[1].u) +
      3 * t * t * (points[3].u - points[2].u),
    v:
      3 * s * s * (points[1].v - points[0].v) +
      6 * s * t * (points[2].v - points[1].v) +
      3 * t * t * (points[3].v - points[2].v),
  };
}

function normalize(direction) {
  const length = Math.hypot(direction.u, direction.v);
  if (!(length > 0)) {
    return { u: 0, v: 1 };
  }
  return { u: direction.u / length, v: direction.v / length };
}

function buildLengthTable(points) {
  let total = 0;
  const cumulative = [0];
  let previous = evaluate(points, 0);
  for (let i = 1; i <= LENGTH_SAMPLES; i++) {
    const current = evaluate(points, i / LENGTH_SAMPLES);
    total += Math.hypot(current.u - previous.u, current.v - previous.v);
    cumulative.push(total);
    previous = current;
  }
  return { cumulative, total };
}

function lengthAtParameter(table, t) {
  const scaled = Math.min(Math.max(t, 0), 1) * LENGTH_SAMPLES;
  const index = Math.min(Math.floor(scaled), LENGTH_SAMPLES - 1);
  const within = scaled - index;
  const { cumulative } = table;
  return cumulative[index] + (cumulative[index + 1] - cumulative[index]) * within;
}

function parameterAtLength(table, target) {
  const { cumulative, total } = table;
  if (!(total > 0)) {
    return 0;
  }
  if (target <= 0) {
    return 0;
  }
  if (target >= total) {
    return 1;
  }
  for (let i = 1; i <= LENGTH_SAMPLES; i++) {
    if (cumulative[i] >= target) {
      const span = cumulative[i] - cumulative[i - 1];
      const within = span > 0 ? (target - cumulative[i - 1]) / span : 0;
      return (i - 1 + within) / LENGTH_SAMPLES;
    }
  }
  return 1;
}

function bisect(signAt, low, high) {
  const lowSign = signAt(low) < 0;
  let a = low;
  let b = high;
  for (let step = 0; step < BISECT_STEPS; step++) {
    const mid = (a + b) / 2;
    if (signAt(mid) < 0 === lowSign) {
      a = mid;
    } else {
      b = mid;
    }
  }
  return (a + b) / 2;
}

// A line (2 points) or cubic (4), from the edge point inward.
export function makeSerifWall(points) {
  const table = buildLengthTable(points);
  // Limited to the terminal's own segment; a cut at the far end leaves a zero-length piece.
  const maxParameter = 1;
  // Deepest point, not the far end: a curved wall's depth can rise then fall.
  const depthAt = (t) => evaluate(points, t).v;
  let peakParameter = 0;
  let peakDepth = depthAt(0);
  for (let i = 1; i <= SCAN_SAMPLES; i++) {
    const t = (i / SCAN_SAMPLES) * maxParameter;
    const depth = depthAt(t);
    if (depth > peakDepth) {
      peakDepth = depth;
      peakParameter = t;
    }
  }
  // One bisection on the depth rate refines the peak.
  const sampleStep = maxParameter / SCAN_SAMPLES;
  if (peakParameter > 0 && peakParameter < maxParameter) {
    const rate = (t) => derivative(points, t).v;
    const low = peakParameter - sampleStep;
    const high = Math.min(peakParameter + sampleStep, maxParameter);
    if (rate(low) < 0 !== rate(high) < 0) {
      peakParameter = bisect(rate, low, high);
      peakDepth = depthAt(peakParameter);
    }
  }
  const maxDepth = peakDepth;
  const maxLength = lengthAtParameter(table, maxParameter);

  const lengthAt = (t) => lengthAtParameter(table, t);
  // By arc length: reach and ease distances are lengths.
  const parameterAtDistance = (fromParameter, distance) =>
    Math.min(
      parameterAtLength(table, lengthAtParameter(table, fromParameter) + distance),
      maxParameter
    );

  const pointAt = (t) => evaluate(points, t);
  const tangentAt = (t) => normalize(derivative(points, t));

  // First parameter at this depth; a shallower wall is consumed to its deepest point.
  const parameterAtDepth = (depth) => {
    if (!(depth > pointAt(0).v)) {
      return 0;
    }
    if (depth >= maxDepth) {
      return peakParameter;
    }
    const below = (t) => pointAt(t).v - depth;
    let previous = 0;
    for (let i = 1; i <= SCAN_SAMPLES; i++) {
      const t = (i / SCAN_SAMPLES) * maxParameter;
      if (below(t) >= 0) {
        return bisect(below, previous, t);
      }
      previous = t;
    }
    return peakParameter;
  };

  // Ignores crossings behind the origin.
  const meetRay = (origin, direction) => {
    const cross = (t) => {
      const p = pointAt(t);
      return direction.u * (p.v - origin.v) - direction.v * (p.u - origin.u);
    };
    const ahead = (t) => {
      const p = pointAt(t);
      return direction.u * (p.u - origin.u) + direction.v * (p.v - origin.v) >= 0;
    };
    let previous = 0;
    let previousCross = cross(0);
    if (previousCross === 0 && ahead(0)) {
      return 0;
    }
    for (let i = 1; i <= SCAN_SAMPLES; i++) {
      const t = (i / SCAN_SAMPLES) * maxParameter;
      const current = cross(t);
      if (current === 0) {
        if (ahead(t)) return t;
      } else if (previousCross !== 0 && previousCross < 0 !== current < 0) {
        const hit = bisect(cross, previous, t);
        if (ahead(hit)) return hit;
      }
      previous = t;
      previousCross = current;
    }
    return null;
  };

  // Past the edge point end, a straight line across to the foot stands in for the wall.
  const start = pointAt(0);

  // Signed length from the edge point end: positive up the wall, negative down the line across.
  const pointAtLength = (length) =>
    length < 0
      ? { u: start.u, v: start.v + length }
      : pointAt(parameterAtDistance(0, length));
  const parameterAtSignedLength = (length) =>
    length <= 0 ? 0 : parameterAtDistance(0, length);

  // Past the edge point end the stem stands straight across at the edge point.
  const stemAtDepth = (depth) =>
    depth < start.v ? { u: start.u, v: depth } : pointAt(parameterAtDepth(depth));

  const piece = (from, to) => {
    const [p0, p1, p2, p3] =
      points.length === 2
        ? [
            points[0],
            lerpUV(points[0], points[1], 1 / 3),
            lerpUV(points[0], points[1], 2 / 3),
            points[1],
          ]
        : points;
    const upTo = to >= 1 ? [p0, p1, p2, p3] : splitCubic(p0, p1, p2, p3, to).first;
    return from <= 0
      ? upTo
      : splitCubic(...upTo, Math.min(from / Math.max(to, 1e-12), 1)).second;
  };

  return {
    pointAt,
    tangentAt,
    piece,
    stemAtDepth,
    pointAtLength,
    parameterAtSignedLength,
    parameterAtDepth,
    parameterAtDistance,
    lengthAt,
    meetRay,
    maxParameter,
    maxDepth,
    maxLength,
  };
}

// Past this the tip's outer edge crosses the wing. Shared by panel and scrub.
export const MAX_TIP_CUT_ANGLE = 80;

function lerpUV(a, b, t) {
  return { u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t };
}

function subUV(a, b) {
  return { u: a.u - b.u, v: a.v - b.v };
}

function lengthUV(a) {
  return Math.hypot(a.u, a.v);
}

function alongUV(origin, direction, distance) {
  const length = lengthUV(direction);
  if (!length) {
    return { u: origin.u, v: origin.v };
  }
  return {
    u: origin.u + (direction.u / length) * distance,
    v: origin.v + (direction.v / length) * distance,
  };
}

function splitCubic(p0, p1, p2, p3, t) {
  const a = lerpUV(p0, p1, t);
  const b = lerpUV(p1, p2, t);
  const c = lerpUV(p2, p3, t);
  const d = lerpUV(a, b, t);
  const e = lerpUV(b, c, t);
  const f = lerpUV(d, e, t);
  return { first: [p0, a, d, f], second: [f, e, c, p3] };
}

function easingHandleLengths({
  wall,
  junctionLength,
  releaseLength,
  releaseParameter,
  bracketPiece,
  flankDirection,
  bracketDirection,
  scale,
}) {
  const xy = ({ u, v }) => ({ x: u, y: v });
  const line = (a, b) => [a, lerpUV(a, b, 1 / 3), lerpUV(a, b, 2 / 3), b];
  const reversed = (cubic) => [...cubic].reverse();
  // Release down to junction: the wall, then the straight run below the edge point end if needed.
  const run = [];
  const junctionOnWall = Math.max(junctionLength, 0);
  if (releaseLength > junctionOnWall) {
    run.push(
      reversed(
        wall.piece(wall.parameterAtSignedLength(junctionOnWall), releaseParameter)
      )
    );
  }
  if (junctionLength < 0) {
    run.push(
      line(
        wall.pointAtLength(Math.min(releaseLength, 0)),
        wall.pointAtLength(junctionLength)
      )
    );
  }
  run.push(reversed(bracketPiece));
  const fit = fitRunHandleLengths(
    run.map((cubic) => cubic.map(xy)),
    xy(flankDirection),
    xy(bracketDirection)
  );
  if (!fit) {
    return { startLen: 0, endLen: 0 };
  }
  // Handles stop where their lines cross.
  const start = run[0][0];
  const end = run.at(-1)[3];
  const a = normalize(flankDirection);
  const b = normalize(bracketDirection);
  const cross = (p, q) => p.u * q.v - p.v * q.u;
  const denominator = cross(a, b);
  const delta = subUV(end, start);
  let startCap = Infinity;
  let endCap = Infinity;
  if (Math.abs(denominator) > 1e-12) {
    const reachStart = cross(delta, b) / denominator;
    const reachEnd = cross(delta, a) / denominator;
    if (reachStart > 0 && reachEnd > 0) {
      startCap = reachStart;
      endCap = reachEnd;
    }
  }
  // Also capped at the replaced piece's length.
  const lengthOf = (cubics) =>
    cubics.reduce((sum, cubic) => sum + buildLengthTable(cubic).total, 0);
  const wallArm = lengthOf(run.slice(0, -1));
  const bracketArm = lengthOf(run.slice(-1));
  return {
    startLen: Math.min(fit.h0, startCap, wallArm) * scale,
    endLen: Math.min(fit.h1, endCap, bracketArm) * scale,
  };
}

// One half serif in frame coordinates; side +1 left, -1 right. Shared points lie on the wall so the caller can cut it.
// The wing's inner corner is not returned: emitting it would split the sweep.
export function buildHalfSerif({ side, wall, params }) {
  const wingLength = params.wingLength ?? 0;
  const wantedTipThickness = params.tipThickness ?? 0;
  const wingSlope = params.wingSlope ?? 0;
  const tension = Math.min(Math.max(params.tension ?? 0, 0), 1);
  const concavity = Math.min(Math.max(params.concavity ?? 0, -1), 1);
  const cutAngle = Math.min(
    Math.max(params.tipCutAngle ?? 0, -MAX_TIP_CUT_ANGLE),
    MAX_TIP_CUT_ANGLE
  );

  // Measured from the stem at the foot line, so tips stay put as height changes. Negative thickness grows the platform outward.
  const tipThickness = Math.max(wantedTipThickness, 0);
  const footDepth = Math.min(wantedTipThickness, 0);
  const tipU = wall.stemAtDepth(0).u + side * wingLength;

  const cutOffset =
    side * Math.abs(wantedTipThickness) * Math.tan((cutAngle * Math.PI) / 180);

  const tipBottom = { u: tipU + cutOffset, v: footDepth };
  // Height stops at the stem; the wall is cut there and corner and bracket collapse onto it.
  const edge = { u: -cutOffset, v: tipThickness - footDepth };
  const edgeHit = tipThickness > 0 ? wall.meetRay(tipBottom, edge) : null;
  // Only edges entering the stroke stop.
  const entersStroke = (t) => {
    const along = wall.tangentAt(t);
    return side * (edge.u * along.v - along.u * edge.v) < -1e-9;
  };
  const stoppedParameter =
    edgeHit !== null &&
    lengthUV(subUV(wall.pointAt(edgeHit), tipBottom)) <= lengthUV(edge) + 1e-9 &&
    entersStroke(edgeHit)
      ? edgeHit
      : null;
  const tipTop =
    stoppedParameter !== null
      ? wall.pointAt(stoppedParameter)
      : { u: tipU, v: tipThickness };

  // Inner corner: the top surface extended to the wall (a fixed depth fails on curved stems).
  const cornerRay = { u: -side * wingLength, v: wingSlope };
  // Crossings past the surface end are ignored; beyond it the slope's depth applies.
  const surfaceLength = lengthUV(cornerRay);
  const meetWingSurface = () => {
    const hit = wall.meetRay(tipTop, cornerRay);
    if (hit === null) {
      return null;
    }
    return lengthUV(subUV(wall.pointAt(hit), tipTop)) <= surfaceLength + 1e-9
      ? hit
      : null;
  };
  const onWall = stoppedParameter ?? (wingLength > 0 ? meetWingSurface() : null);
  const cornerParameter = onWall ?? wall.parameterAtDepth(tipThickness + wingSlope);
  // Nothing on the wall past the edge point end: the corner is straight across from the surface end.
  const pastEdgePointEnd = onWall === null && cornerParameter === 0;
  const edgePointEnd = wall.pointAt(0);
  const cornerDepth = Math.min(tipThickness + wingSlope, edgePointEnd.v);
  const corner = pastEdgePointEnd
    ? wall.pointAtLength(cornerDepth - edgePointEnd.v)
    : wall.pointAt(cornerParameter);
  // Signed length along the wall; below the edge point end the bracket's stem end moves with it.
  const cornerLength = pastEdgePointEnd
    ? cornerDepth - edgePointEnd.v
    : wall.lengthAt(cornerParameter);

  // Reach and ease are lengths along the wall above the corner; tip thickness is a depth square to the foot.
  const room = Math.max(wall.maxLength - cornerLength, 0);
  const wantedReach = Math.max(params.reach ?? 0, 0);
  const reach = Math.min(wantedReach, room);
  // The release and the straight run below it, both above the corner.
  const junctionLength = cornerLength + reach;
  const junction = wall.pointAtLength(junctionLength);
  // Measured along the curves, so 0 and full cuts are exact.
  const midChord = lerpUV(tipTop, junction, 0.5);
  const attractor = lerpUV(midChord, corner, concavity);
  const control1 = lerpUV(tipTop, attractor, tension);
  const control2 = lerpUV(junction, attractor, tension);
  const bracketLengths = buildLengthTable([junction, control2, control1, tipTop]);
  // A fraction of the wall above the junction, so it scales with the stroke.
  const easeFraction = Math.min(Math.max(params.easeDistance ?? 0, 0), 1);
  const easeDistance = easeFraction * Math.max(room - reach, 0);
  const bracketEase = Math.min(easeDistance, bracketLengths.total);
  const depthClamped = wantedReach > reach;
  const easeCurvature = Math.min(Math.max(params.easeCurvature ?? 0, 0), 1);
  // Cut at the edge point end at the latest.
  const releaseLength = Math.max(junctionLength + easeDistance, 0);
  const releaseParameter = wall.parameterAtSignedLength(releaseLength);
  const release = wall.pointAtLength(releaseLength);
  // Share of the straight run eaten by the easing.
  const straightRun = Math.max(-junctionLength, 0);
  const easeShare = straightRun > 0 ? Math.min(easeDistance / straightRun, 1) : 1;
  const bracket = splitCubic(
    tipTop,
    control1,
    control2,
    junction,
    1 - parameterAtLength(bracketLengths, bracketEase)
  );
  const easeOnBracket = bracket.first[3];
  const wallOut = wall.tangentAt(releaseParameter);
  const flankDirection = { u: -wallOut.u, v: -wallOut.v };
  // At a collapsed endpoint handle, use the first nonzero control-polygon leg.
  const bracketDirection =
    bracket.second
      .slice(1)
      .map((point) => subUV(point, easeOnBracket))
      .find((direction) => lengthUV(direction) > 1e-12) ?? subUV(junction, tipTop);
  // Handles fitted to the replaced piece with both end directions; aiming at the tangent crossing could add a corner inside the stem.
  const { startLen, endLen } = easingHandleLengths({
    wall,
    junctionLength,
    releaseLength,
    releaseParameter,
    bracketPiece: bracket.second,
    flankDirection,
    bracketDirection,
    scale: easeCurvature * easeShare,
  });
  const easeFlankHandle = alongUV(release, flankDirection, startLen);
  const easeBracketHandle = alongUV(easeOnBracket, bracketDirection, endLen);

  return {
    junction,
    corner,
    release,
    easeFlankHandle,
    easeOnBracket,
    easeBracketHandle,
    control1: bracket.first[1],
    control2: bracket.first[2],
    tipTop,
    tipBottom,
    depthClamped,
    releaseParameter,
    // The easing has consumed the bracket.
    easeAtLimit:
      easeDistance > 0 &&
      easeCurvature > 0 &&
      bracketEase >= bracketLengths.total - 1e-9,
  };
}

export const DEFAULT_UNDERSIDE_CUP_TENSION = 2 / 3;

// Past tension 1 a segment's handles swap and the sweep loops.
const FOOT_CONTROL_CEILING = 0.5;

// Controls keep their end's depth, so the foot leaves the tip along the baseline (a scoop, not a V).
function footControls(from, to, tension) {
  const span = to.u - from.u;
  const travel = span * Math.min(Math.max(tension, 0), 1) * FOOT_CONTROL_CEILING;
  return [
    { u: from.u + travel, v: from.v },
    { u: to.u - travel, v: to.v },
  ];
}

// One serif terminal: two halves and the underside, emitted left junction to right.
// The foot centre is midway between tip bottoms, not the ribbon.
export function buildSerifTerminal({
  frame,
  leftWall,
  rightWall,
  left,
  right,
  undersideCup,
  undersideCupTension,
  undersideCupBalance,
}) {
  const halves = {
    left: buildHalfSerif({
      side: 1,
      wall: leftWall,
      params: left,
    }),
    right: buildHalfSerif({
      side: -1,
      wall: rightWall,
      params: right,
    }),
  };
  // Fraction of the half-span between tips; at the extremes one half of the sweep collapses (legal).
  const midpoint = (halves.left.tipBottom.u + halves.right.tipBottom.u) / 2;
  const halfSpan = (halves.left.tipBottom.u - halves.right.tipBottom.u) / 2;
  const balance = Math.min(Math.max(undersideCupBalance ?? 0, -1), 1);
  // Measured from the foot, which negative height moves outward.
  const footDepth = (halves.left.tipBottom.v + halves.right.tipBottom.v) / 2;
  const centre = {
    u: midpoint + halfSpan * balance,
    v: footDepth + Math.max(undersideCup ?? 0, 0),
  };

  const onCurve = (uv) => frame.toGlyph(uv);
  // Collinear by construction; marked smooth.
  const smoothOnCurve = (uv) => ({ ...frame.toGlyph(uv), smooth: true });
  const control = (uv) => ({ ...frame.toGlyph(uv), type: "cubic" });

  const cupTension = Number.isFinite(undersideCupTension)
    ? undersideCupTension
    : DEFAULT_UNDERSIDE_CUP_TENSION;
  const [leftCup1, leftCup2] = footControls(halves.left.tipBottom, centre, cupTension);
  const [rightCup1, rightCup2] = footControls(
    centre,
    halves.right.tipBottom,
    cupTension
  );

  return {
    halves,
    // The release comes from the trimmed stroke edge; only its outgoing handle is listed here.
    points: [
      control(halves.left.easeFlankHandle),
      control(halves.left.easeBracketHandle),
      smoothOnCurve(halves.left.easeOnBracket),
      control(halves.left.control2),
      control(halves.left.control1),
      onCurve(halves.left.tipTop),
      onCurve(halves.left.tipBottom),
      control(leftCup1),
      control(leftCup2),
      smoothOnCurve(centre),
      control(rightCup1),
      control(rightCup2),
      onCurve(halves.right.tipBottom),
      onCurve(halves.right.tipTop),
      control(halves.right.control1),
      control(halves.right.control2),
      smoothOnCurve(halves.right.easeOnBracket),
      control(halves.right.easeBracketHandle),
      control(halves.right.easeFlankHandle),
    ],
  };
}
