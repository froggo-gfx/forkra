import { matchCubicEndCurvatures } from "./bulb-entry-slide.js";
import { cubicPointAt, splitCubicAt } from "./offset-contour.js";
import { bulbEndCurvature } from "./bulb-harmonization.js";
import { computeTunniHandleLengths } from "./tunni-calculations.js";
import * as vector from "./vector.js";

// The outer edge point anchors the ball before the entry is V-slid. The front half has radius R; Shape stretches only the rear half.
export function makeBulbBall({ outer, inner, outerDirection, radius, shape }) {
  const ex = vector.normalizeVector(outerDirection);
  const ey = vector.normalizeVector(vector.subVectors(inner, outer));
  const center = vector.addVectors(outer, vector.mulVectorScalar(ey, radius));
  const rearRadius = radius * (1 + 1.4 * shape);
  const determinant = ex.x * ey.y - ex.y * ey.x;
  if (Math.abs(determinant) < 1e-10) return null;
  const alongRadius = (u) => (u < -1e-10 ? rearRadius : radius);
  return {
    ex,
    ey,
    center,
    radius,
    rearRadius,
    toDevice(u, v, along = alongRadius(u)) {
      return {
        x: center.x + ex.x * along * u + ey.x * radius * v,
        y: center.y + ex.y * along * u + ey.y * radius * v,
      };
    },
    at(theta) {
      return this.toDevice(Math.cos(theta), Math.sin(theta));
    },
    tangentAt(theta) {
      const along = alongRadius(Math.cos(theta));
      return vector.normalizeVector({
        x: -ex.x * along * Math.sin(theta) + ey.x * radius * Math.cos(theta),
        y: -ex.y * along * Math.sin(theta) + ey.y * radius * Math.cos(theta),
      });
    },
    localOf(point) {
      const d = vector.subVectors(point, center);
      // Invert the frame, including sheared frames at angle-locked edgePoints.
      const x = (d.x * ey.y - d.y * ey.x) / determinant;
      const y = (ex.x * d.y - ex.y * d.x) / determinant;
      return { u: x / alongRadius(x), v: y / radius };
    },
    thetaOf(point) {
      const { u, v } = this.localOf(point);
      return Math.atan2(v, u);
    },
    contains(point) {
      const { u, v } = this.localOf(point);
      return u * u + v * v < 1;
    },
  };
}

const sub = vector.subVectors;
const unit = (v) => {
  const length = Math.hypot(v.x, v.y);
  return length > 1e-10 ? vector.mulVectorScalar(v, 1 / length) : { x: 0, y: 1 };
};
const offset = (p, t, d) => ({ x: p.x + t.x * d, y: p.y + t.y * d });
const handle = (p, t, length) => ({ ...offset(p, t, length), type: "cubic" });

// Curvature leaving the last wall point, where the wall continues smoothly. A corner there has nothing to match.
function curvatureBeyond(inner, beyond) {
  if (!beyond || beyond.length !== 4) return undefined;
  const q = inner[3];
  const arriving = unit(sub(q, inner[2]));
  const leaving = unit(sub(beyond[1], q));
  const cross = arriving.x * leaving.y - arriving.y * leaving.x;
  const dot = arriving.x * leaving.x + arriving.y * leaving.y;
  if (!(dot > 0 && Math.abs(cross) < Math.sin((2 * Math.PI) / 180))) return undefined;
  return bulbEndCurvature(beyond);
}

// Reaches the cubic's end with curvature k and keeps the start curvature by changing both handle lengths. Null if impossible.
function arriveWithCurvature(curve, k, radius) {
  return matchCubicEndCurvatures(curve, bulbEndCurvature(curve), k, radius);
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function bulbCubic(points) {
  if (points.length === 4) return points.map((p) => ({ ...p }));
  const [a, b] = points;
  return [
    { ...a },
    { ...vector.interpolateVectors(a, b, 1 / 3), type: "cubic" },
    { ...vector.interpolateVectors(a, b, 2 / 3), type: "cubic" },
    { ...b },
  ];
}

// E is an x-extreme of the existing wall; de Casteljau keeps the wall exact.
// A terminal with no vertical tangent cannot supply E: it keeps its wall and reports the incompatibility.
export function bulbEntry(wall) {
  const [p0, p1, p2, p3] = wall;
  const a = p1.x - p0.x,
    b = p2.x - p1.x,
    c = p3.x - p2.x;
  const A = a - 2 * b + c,
    B = 2 * (b - a),
    C = a;
  const tolerance = 1e-10 * Math.max(1, Math.abs(a), Math.abs(b), Math.abs(c));
  let roots = [];
  if (Math.abs(A) < tolerance) {
    if (Math.abs(B) > tolerance) roots = [-C / B];
  } else {
    const discriminant = B * B - 4 * A * C;
    if (discriminant >= 0) {
      const q = -0.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(discriminant));
      roots = Math.abs(q) > tolerance ? [q / A, C / q] : [-B / (2 * A)];
    }
  }
  if (Math.abs(c) <= tolerance) roots.push(1);
  const t = roots.filter((t) => t > 1e-4 && t <= 1 + 1e-10).sort((a, b) => b - a)[0];
  if (t === undefined)
    return { wall: wall.map((p) => ({ ...p })), t: 1, orthogonal: false };
  const first = splitCubicAt(wall, Math.min(t, 1)).first;
  return {
    wall: first.map((p, i) => ({ ...wall[i], ...p })),
    t: Math.min(t, 1),
    orthogonal: true,
  };
}

// A cubic of the ellipse grown from the edge point.
function ballArc(ball, a, b) {
  const derivative = (theta) => {
    const rear =
      Math.cos(theta) < -1e-10 ||
      (Math.abs(Math.cos(theta)) < 1e-10 && Math.cos((a + b) / 2) < 0);
    const along = rear ? ball.rearRadius : ball.radius;
    return {
      x:
        -ball.ex.x * along * Math.sin(theta) +
        ball.ey.x * ball.radius * Math.cos(theta),
      y:
        -ball.ex.y * along * Math.sin(theta) +
        ball.ey.y * ball.radius * Math.cos(theta),
    };
  };
  const start = ball.at(a),
    end = ball.at(b),
    k = (4 / 3) * Math.tan((b - a) / 4);
  const d0 = derivative(a),
    d1 = derivative(b);
  return [
    start,
    { ...offset(start, d0, k), type: "cubic" },
    { ...offset(end, d1, -k), type: "cubic" },
    end,
  ];
}

function cubicSlice(points, t0, t1) {
  if (t1 <= 1e-12) return [0, 1, 2, 3].map(() => cubicPointAt(points, 0));
  const head = splitCubicAt(points, t1).first;
  return splitCubicAt(head, t0 / t1).second;
}

function unwrap(theta, after) {
  while (theta < after - 1e-9) theta += 2 * Math.PI;
  return theta;
}

// Keeps one terminal wall span (a cut changes its parameter, not its shape). Front-side hits are rejected: the neck lies after C.
function innerBallCut(ball, inner, sideTheta) {
  const level = (t) => {
    const p = ball.localOf(cubicPointAt(inner, t));
    return p.u ** 2 + p.v ** 2 - 1;
  };
  let cut = 0,
    previous = level(0);
  for (let i = 1; i <= 96; i++) {
    const t = i / 96,
      value = level(t);
    if (previous * value <= 0) {
      let lo = (i - 1) / 96,
        hi = t,
        sign = Math.sign(previous);
      for (let j = 0; j < 36; j++) {
        const mid = (lo + hi) / 2;
        if (Math.sign(level(mid)) === sign) lo = mid;
        else hi = mid;
      }
      const root = (lo + hi) / 2;
      const theta = unwrap(ball.thetaOf(cubicPointAt(inner, root)), -Math.PI / 2);
      if (
        sideTheta === null
          ? previous < 0 && theta <= (3 * Math.PI) / 2 - 0.02
          : theta >= sideTheta && theta <= (3 * Math.PI) / 2 - 0.02
      )
        cut = root;
    }
    previous = value;
  }
  return cut;
}

// Arc-length table for a cubic, built once; the fillet limit search queries it many times. Linear between rows.
const WALL_TABLE_STEPS = 256;
function wallLengthTable(points, from) {
  const parameters = [from],
    lengths = [0];
  let p = cubicPointAt(points, from);
  for (let i = 1; i <= WALL_TABLE_STEPS; i++) {
    const t = from + ((1 - from) * i) / WALL_TABLE_STEPS,
      q = cubicPointAt(points, t);
    parameters.push(t);
    lengths.push(lengths[i - 1] + vector.distance(p, q));
    p = q;
  }
  const total = lengths[WALL_TABLE_STEPS];
  return {
    total,
    lengthAt(t) {
      if (t <= from) return 0;
      if (t >= 1) return total;
      const i = Math.min(
        WALL_TABLE_STEPS - 1,
        Math.floor(((t - from) / (1 - from)) * WALL_TABLE_STEPS)
      );
      const s = (t - parameters[i]) / (parameters[i + 1] - parameters[i] || 1);
      return lengths[i] + (lengths[i + 1] - lengths[i]) * s;
    },
    parameterAt(distance) {
      if (distance <= 0) return from;
      if (distance >= total) return 1;
      let lo = 0,
        hi = WALL_TABLE_STEPS;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (lengths[mid] < distance) lo = mid;
        else hi = mid;
      }
      const s = (distance - lengths[lo]) / (lengths[hi] - lengths[lo] || 1);
      return parameters[lo] + (parameters[hi] - parameters[lo]) * s;
    },
  };
}

// Where the refit starts E, back along the outer wall from the edge point, in ball radii.
const FIT_ENTRY_LEAD = 1.75;
// Default easing curvature, matching the ribbon corner rounding default.
export const DEFAULT_CAP_BALL_EASE_CURVATURE = 0.55;
// How far up the inner wall full easing moves W, in ball radii.
const EASE_WALL_REACH = 4;
// Samples on the rounding and steps on the wall for the wall-clearance check.
const ROUNDING_CHECKS = 16;
const ROUNDING_WALL_STEPS = 32;
// Shortest arc left between A and N, in units. Shorter arcs get handles the grid kinks.
const FIT_LEAST_ARC = 16;

function cubicTangentAt(points, t) {
  const [p0, p1, p2, p3] = points;
  const mt = 1 - t;
  return unit({
    x: mt * mt * (p1.x - p0.x) + 2 * mt * t * (p2.x - p1.x) + t * t * (p3.x - p2.x),
    y: mt * mt * (p1.y - p0.y) + 2 * mt * t * (p2.y - p1.y) + t * t * (p3.y - p2.y),
  });
}

const cross = (a, b) => a.x * b.y - a.y * b.x;

// The bulb's 19 points: E on the outer wall; X, B, A the ball's apexes; N where easing leaves the ball; W on the inner wall; then Q.
// Easing fillets the inner corner: W moves up the wall, N back along the ball, so one easing gives one fillet at any angle, until N meets A or W meets Q.
// Easing curvature sets the handles: 0 is a chamfer, 1 reaches the tangent crossing (or the wall, if nearer).
// Preview uses the quick fit; release refines it. Results are cached by coordinate and returned as fresh copies.
const BULB_CACHE_SIZE = 16;
const bulbCache = new Map();
export function buildBulb(options) {
  const xy = (points) => points?.map((p) => [p.x, p.y, p.type ?? 0]);
  const key = JSON.stringify([
    xy(options.wall),
    xy(options.inner),
    xy(options.beyond),
    options.radius,
    options.shape,
    options.easing,
    options.easeCurvature ?? null,
    options.edits ?? null,
    options.preview ?? false,
  ]);
  let result = bulbCache.get(key);
  if (result === undefined) {
    result = solveBulb(options);
    if (bulbCache.size >= BULB_CACHE_SIZE)
      bulbCache.delete(bulbCache.keys().next().value);
  } else bulbCache.delete(key);
  bulbCache.set(key, result);
  if (!result) return null;
  const copy = (points) => points.map((p) => ({ ...p }));
  return {
    ...result,
    points: copy(result.points),
    wall: copy(result.wall),
    keptInner: copy(result.keptInner),
    tangents: result.tangents.map((t) => ({ ...t })),
  };
}

function solveBulb({
  wall,
  inner,
  radius,
  shape,
  easing,
  easeCurvature = DEFAULT_CAP_BALL_EASE_CURVATURE,
  edits = null,
  beyond = null,
  preview = false,
}) {
  wall = bulbCubic(wall);
  inner = bulbCubic(inner);
  const edgePoint = wall[3];
  const ball = makeBulbBall({
    outer: edgePoint,
    inner: inner[0],
    outerDirection: unit(sub(edgePoint, wall[2])),
    radius,
    shape,
  });
  if (!ball) return null;
  const cut = innerBallCut(ball, inner, null);
  const thetaE = -Math.PI / 2;
  const thetaCut = clamp(
    unwrap(ball.thetaOf(cubicPointAt(inner, cut)), thetaE),
    thetaE + 0.2,
    (3 * Math.PI) / 2 - 0.02
  );
  const innerRest = splitCubicAt(inner, cut).second;

  // Reference: outer wall, ball from edge point to corner, inner wall from corner to Q. All pieces exact.
  const ballPieces = (from, to) => {
    const count = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 3)));
    return Array.from({ length: count }, (_, i) =>
      ballArc(
        ball,
        from + ((to - from) * i) / count,
        from + ((to - from) * (i + 1)) / count
      )
    );
  };
  const ballPart = ballPieces(thetaE, thetaCut);
  const reference = referencePath([wall, ...ballPart, innerRest]);
  const sEdgePoint = reference.ends[0];
  const sCorner = reference.ends[ballPart.length];
  // X, B, A sit on the extremes with square handles and keep one role in every master, so blends do not rotate them. Easing does not move them.
  const [sX, sB, sA] = apexPlaces(reference, sEdgePoint, sCorner, APEXES);

  // W moves up the inner wall by the easing share, stopping at Q. N moves back along the ball until the line N-W leaves the ball
  // at the angle it meets the wall, as a tangent circle would; the handle directions then cross midway. N stops at A.
  const share = clamp(easing, 0, 1);
  const built = share > 0;
  const wallTable = wallLengthTable(innerRest, 0);
  const tW = wallTable.parameterAt(
    built
      ? Math.min(share * EASE_WALL_REACH * radius, wallTable.total)
      : 0.5 * wallTable.total
  );
  const pointW = cubicPointAt(innerRest, tW);
  const onWall = cubicTangentAt(innerRest, tW);
  // The corner turns against the ball.
  const sense = -Math.sign(cross(ball.ex, ball.ey));
  const turn = (a, b) => sense * Math.atan2(cross(a, b), a.x * b.x + a.y * b.y);
  const turnCorner = reference.turnAt(sCorner);
  // How much more the line to W turns leaving the ball than meeting the wall, with N `retreat` back from the corner. Decreases as N retreats.
  const excess = (retreat) => {
    const s = reference.atTurn(turnCorner - retreat);
    const line = sub(pointW, reference.point(s));
    return turn(reference.tangent(s), line) - turn(line, onWall);
  };
  let retreat = 0,
    limit = Math.max(0, turnCorner - reference.turnAt(sA));
  for (let i = 0; built && i < 40; i++) {
    const mid = (retreat + limit) / 2;
    if (excess(mid) > 0) retreat = mid;
    else limit = mid;
  }
  // With no retreat N is the corner itself, as it is with no easing.
  const sN = retreat > 0 ? reference.atTurn(turnCorner - retreat) : sCorner;
  const pointN = reference.point(sN);
  // An arc from A to N too short for the grid collapses: N joins A. The point count stays.
  const joined = built && sN - sA < FIT_LEAST_ARC;
  let rounding;
  if (built) {
    const along = reference.tangent(sN);
    const back = vector.mulVectorScalar(onWall, -1);
    const span = sub(pointW, pointN);
    const chord = Math.hypot(span.x, span.y);
    const crossing =
      chord > 1e-3
        ? computeTunniHandleLengths(pointN, along, pointW, back, 1)
        : { startLen: 0, endLen: 0 };
    // Near-parallel tangents cross far away or behind, and handles there loop the outline, so no handle reaches past the arc's other end.
    const reach = (length, direction, toward) =>
      Math.min(
        length,
        chord /
          Math.max(
            (toward * (direction.x * span.x + direction.y * span.y)) / chord,
            0.5
          )
      );
    const reachN = reach(crossing.startLen, along, 1),
      reachW = reach(crossing.endLen, back, -1);
    // Where the wall bends toward the ball the crossing lies inside the stem, so tension is capped where the rounding first touches the wall.
    let tension = clamp(easeCurvature, 0, 1);
    const under = Array.from({ length: ROUNDING_WALL_STEPS + 1 }, (_, j) =>
      cubicPointAt(innerRest, (tW * j) / ROUNDING_WALL_STEPS)
    );
    for (let i = 1; i < ROUNDING_CHECKS; i++) {
      const t = i / ROUNDING_CHECKS,
        mt = 1 - t;
      const from = vector.interpolateVectors(pointN, pointW, t * t * (3 - 2 * t));
      const to = offset(
        offset(from, along, 3 * mt * mt * t * reachN),
        back,
        3 * mt * t * t * reachW
      );
      for (let j = 0; j < ROUNDING_WALL_STEPS; j++) {
        const hit = vector.intersect(from, to, under[j], under[j + 1]);
        if (hit && hit.t1 > 0 && hit.t2 >= 0 && hit.t2 <= 1)
          tension = Math.min(tension, hit.t1);
      }
    }
    rounding = [
      pointN,
      offset(pointN, along, tension * reachN),
      offset(pointW, back, tension * reachW),
      pointW,
    ];
    if (joined) {
      // With N on A, one cubic from A replaces the short arc and the rounding, fitted to both so the outline stays put.
      const pointA = reference.point(sA),
        fromA = reference.tangent(sA);
      const lead = sN - sA;
      const arcShare = lead / (lead + chord || 1);
      const lengths = nearestHandleLengths(
        pointA,
        fromA,
        pointW,
        onWall,
        FIT_SAMPLES.map((u) =>
          u < arcShare
            ? reference.point(sA + (u / arcShare) * lead)
            : cubicPointAt(rounding, (u - arcShare) / (1 - arcShare))
        )
      ) ?? [lead / 3 + tension * reachN, tension * reachW];
      const most = vector.distance(pointA, pointW);
      rounding = [
        pointA,
        offset(pointA, fromA, clamp(lengths[0], 0, most)),
        offset(pointW, back, clamp(lengths[1], 0, most)),
        pointW,
      ];
    }
  } else rounding = cubicSlice(innerRest, 0, tW);
  let rest = cubicSlice(innerRest, tW, 1);
  const wallCurvature = curvatureBeyond(inner, beyond);
  // Matching the wall beyond Q can leave W or Q a tiny handle that kinks on the grid; the wall's own slice is used then.
  const matched =
    wallCurvature !== undefined && arriveWithCurvature(rest, wallCurvature, radius);
  if (
    matched &&
    Math.min(
      vector.distance(matched[0], matched[1]),
      vector.distance(matched[2], matched[3])
    ) >=
      FIT_LEAST_ARC / 3
  )
    rest = matched;

  // Refits P to N: E slides on the outer wall; the fit solves E and ten handle lengths with X, B, A, N held.
  // Handles keep the reference directions. Curvature matches at P, E, X, B, A; at N the fit ends on the rounding tangent.
  const fit = fitToReference(reference, {
    start: sEdgePoint - Math.min(FIT_ENTRY_LEAD * radius, 0.8 * sEdgePoint),
    kP: bulbEndCurvature(wall),
    radius,
    held: [sX, sB, sA, joined ? sA : sN],
    quick: preview,
  });
  const curves = [...fit.curves, rounding, rest];
  const points = [
    ...curves[1],
    ...curves.slice(2).flatMap((curve) => curve.slice(1)),
  ].map((p, i) => (i % 3 ? { x: p.x, y: p.y, type: "cubic" } : { x: p.x, y: p.y }));
  const tangents = [];
  applyBulbEdits(points, edits, tangents, radius);
  for (const i of [0, 3, 6, 9, 15]) points[i].smooth = true;
  points[12].smooth = built;
  for (const i of [9, 12, 15]) points[i].skipColinear = true;
  const outerWall = curves[0].map((p, i) =>
    // Coordinates only: the result is cached by coordinate, so no other field of the input belongs in it.
    i % 3 ? { x: p.x, y: p.y, type: "cubic" } : { x: p.x, y: p.y }
  );
  outerWall[3] = points[0];
  return {
    points,
    error: fit.curvatureError * radius,
    status: fit.curvatureError * radius < 1e-5 ? "matched" : "bounded",
    wall: outerWall,
    keptInner: [points[18]],
    ball,
    tangents,
    entryParameter: 1,
    orthogonalEntry: false,
    sideOnApex: false,
    preview,
  };
}

// Apexes from the edge point: each aims at a reference extreme, the first nearest the stroke direction, each next a quarter turn on.
// An apex leaves its extreme only when too close to the ball's end or a neighbour.
function apexPlaces(reference, sEdgePoint, sEnd, count) {
  const edgePointTurn = reference.turnAt(sEdgePoint),
    endTurn = reference.turnAt(sEnd);
  const along = reference.tangent(sEdgePoint, true);
  const later = reference.tangent(sEdgePoint + 0.25 * (sEnd - sEdgePoint));
  const sense = Math.sign(cross(along, later)) || 1;
  const quarter = Math.PI / 2;
  const angle = Math.atan2(along.y, along.x);
  const axis = Math.round(angle / quarter) * quarter;
  const first = edgePointTurn + sense * (axis - angle);
  const turns = Array.from({ length: count }, (_, k) => first + k * quarter);
  // Keep each apex inside the bulb and spaced, from the ball's end back, then forward.
  for (let k = count - 1; k >= 0; k--)
    turns[k] = Math.min(
      turns[k],
      (k === count - 1 ? endTurn : turns[k + 1]) - FIT_APEX_ROOM
    );
  for (let k = 0; k < count; k++)
    turns[k] = Math.max(
      turns[k],
      (k === 0 ? edgePointTurn : turns[k - 1]) + FIT_APEX_ROOM
    );
  return turns.map((t) => reference.atTurn(t));
}

// Cubics end to end, read by length: position and direction at any distance. Linear between table rows.
function referencePath(cubics) {
  const pieces = [];
  const ends = [];
  let total = 0;
  for (const curve of cubics) {
    const table = wallLengthTable(curve, 0);
    if (table.total > 1e-9) {
      pieces.push({ curve, table, from: total });
      total += table.total;
    }
    ends.push(total);
  }
  const locate = (s, after) => {
    s = clamp(s, 0, total);
    let k = pieces.length - 1;
    for (let i = 0; i < pieces.length; i++) {
      const end = pieces[i].from + pieces[i].table.total;
      if (after ? s < end : s <= end) {
        k = i;
        break;
      }
    }
    const piece = pieces[k];
    return { curve: piece.curve, t: piece.table.parameterAt(s - piece.from) };
  };
  // Accumulated turn from the start (monotonic). Tabled on first use.
  const TURN_STEPS = 1024;
  let turns = null;
  const turnTable = () => {
    if (turns) return turns;
    turns = [0];
    let previous = cubicTangentAtPath(0);
    for (let i = 1; i <= TURN_STEPS; i++) {
      const tangent = cubicTangentAtPath((total * i) / TURN_STEPS);
      const dot = previous.x * tangent.x + previous.y * tangent.y;
      turns.push(turns[i - 1] + Math.abs(Math.atan2(cross(previous, tangent), dot)));
      previous = tangent;
    }
    return turns;
  };
  function cubicTangentAtPath(s) {
    const { curve, t } = locate(s);
    return cubicTangentAt(curve, t);
  }
  return {
    total,
    ends,
    turnAt: (s) => {
      const table = turnTable();
      const x = (clamp(s, 0, total) / (total || 1)) * TURN_STEPS;
      const i = Math.min(TURN_STEPS - 1, Math.floor(x));
      return table[i] + (table[i + 1] - table[i]) * (x - i);
    },
    // Position at a given turn; the first, where the turn is flat.
    atTurn: (turn) => {
      const table = turnTable();
      if (turn <= 0) return 0;
      if (turn >= table[TURN_STEPS]) return total;
      let lo = 0,
        hi = TURN_STEPS;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (table[mid] < turn) lo = mid;
        else hi = mid;
      }
      const share = (turn - table[lo]) / (table[hi] - table[lo] || 1);
      return ((lo + share) / TURN_STEPS) * total;
    },
    point: (s) => {
      const { curve, t } = locate(s);
      return cubicPointAt(curve, t);
    },
    // At a corner, the arriving and leaving directions differ.
    tangent: (s, after = false) => {
      const { curve, t } = locate(s, after);
      return cubicTangentAt(curve, t);
    },
    curvature: (s, after = false) => {
      const { curve, t } = locate(s, after);
      const { first, second } = splitCubicAt(curve, t);
      return t < 0.5 ? bulbEndCurvature(second) : bulbEndCurvature(first, true);
    },
    // Reference handle lengths between two places on one piece; null otherwise.
    handles: (s0, s1) => {
      const a = locate(s0, true),
        b = locate(s1);
      if (a.curve !== b.curve || !(b.t > a.t)) return null;
      const piece = cubicSlice(a.curve, a.t, b.t);
      return [vector.distance(piece[0], piece[1]), vector.distance(piece[2], piece[3])];
    },
  };
}

// Refits five cubics (P, E, X, B, A, N). Unknowns: E's place and ten log handle lengths.
// Residuals: distance from the reference at seven parameters, plus weighted curvature continuity at P, E, X, B, A (and the ball's own at X).
// Levenberg-Marquardt with a fixed step budget. When N reaches A, A-N collapses.
const FIT_SAMPLES = [1, 2, 3, 4, 5, 6, 7].map((i) => i / 8);
// Curvature weights ramp up so the fit stays near the reference while the joins smooth out.
const FIT_CURVATURE_WEIGHTS = [0, 1, 10, 100, 2000];
const FIT_STEPS = 40;
const FIT_MIN_HANDLE = 0.01;
const APEXES = 3;
// Least turn between apexes, or the last apex and the ball's end, before an apex leaves its extreme.
const FIT_APEX_ROOM = (10 * Math.PI) / 180;
const FIT_LENGTH_PULL = 2;
const FIT_SETTLED = 1e-6;
function fitToReference(reference, { start, kP, radius, held, quick = false }) {
  const gap = 0.1 * radius;
  const total = reference.total;
  const placeCount = 1;
  const places = (z) => [0, z[0], ...held];
  const CURVES = 5;
  const collapsed = held[3] - held[2] < 1e-6;
  const fitted = (k) => !(collapsed && k === 4);
  const ends = (s, k) => ({
    a: reference.point(s[k]),
    b: reference.point(s[k + 1]),
    ta: reference.tangent(s[k], true),
    tb: reference.tangent(s[k + 1]),
  });
  const curveAt = (s, k, h0, h1) => {
    const { a, b, ta, tb } = ends(s, k);
    if (!fitted(k)) return [a, { ...a }, { ...b }, b];
    const chord = Math.max(vector.distance(a, b), 1e-6);
    return [
      a,
      offset(a, ta, Math.min(h0, 3 * chord)),
      offset(b, tb, -Math.min(h1, 3 * chord)),
      b,
    ];
  };
  const targets = (s, k) =>
    FIT_SAMPLES.map((u) => reference.point(s[k] + (s[k + 1] - s[k]) * u));
  const floorOf = (s, k) => FIT_MIN_HANDLE * Math.max(s[k + 1] - s[k], 1e-3);

  // Quick fit: places as given, handle lengths by least squares (one 2x2 solve per curve), no curvature terms.
  const quickLengths = (s) =>
    Array.from({ length: CURVES }, (_, k) => {
      if (!fitted(k)) return [1, 1];
      const { a, b, ta, tb } = ends(s, k);
      const fallback = (s[k + 1] - s[k]) / 3;
      const [h0, h1] = nearestHandleLengths(a, ta, b, tb, targets(s, k)) ?? [
        fallback,
        fallback,
      ];
      const floor = floorOf(s, k);
      return [Math.max(h0, floor), Math.max(h1, floor)];
    });

  const free = [start];
  if (quick) {
    const s = places(free);
    const lengths = quickLengths(s);
    const curves = lengths.map(([h0, h1], k) => curveAt(s, k, h0, h1));
    return { curves, places: s, curvatureError: 0 };
  }

  // E-X goes from wall curvature to ball curvature; with only G2 joins X comes out tighter than the ball, so X is held to the ball's curvature.
  const kX = reference.curvature(held[0]);
  const curvatureRows = (curves) => {
    const rows = [
      bulbEndCurvature(curves[0]) - kP,
      bulbEndCurvature(curves[0], true) - bulbEndCurvature(curves[1]),
      bulbEndCurvature(curves[1], true) - kX,
      bulbEndCurvature(curves[2]) - kX,
    ];
    for (let k = 2; k < (collapsed ? 3 : 4); k++)
      rows.push(bulbEndCurvature(curves[k], true) - bulbEndCurvature(curves[k + 1]));
    return rows;
  };
  // Compares both curves at the same fractions of their length; comparing only across the reference lets points slide along it.
  const shapeRows = (curve, s, k) => {
    if (!fitted(k)) return [];
    const at = atLengthFractions(curve, FIT_SAMPLES);
    const r = targets(s, k);
    return at.flatMap((p, j) => [p.x - r[j].x, p.y - r[j].y]);
  };
  let weight = 0,
    anchor = null;
  // Per-curve state, so changing one unknown recomputes only the curves it touches.
  const evaluate = (z, previous = null, touched = null) => {
    const s = places(z);
    const curves = [],
      blocks = [];
    for (let k = 0; k < CURVES; k++) {
      if (previous && !touched.includes(k)) {
        curves.push(previous.curves[k]);
        blocks.push(previous.blocks[k]);
        continue;
      }
      const curve = curveAt(
        s,
        k,
        Math.exp(z[placeCount + 2 * k]),
        Math.exp(z[placeCount + 2 * k + 1])
      );
      curves.push(curve);
      blocks.push(shapeRows(curve, s, k));
    }
    const rows = blocks.flat();
    for (const row of curvatureRows(curves)) rows.push(row * radius * weight);
    // Weak pull of each log handle length toward its start, so loose lengths have a unique answer.
    for (let i = placeCount; i < z.length; i++)
      rows.push(FIT_LENGTH_PULL * (z[i] - anchor[i]));
    return { curves, blocks, rows };
  };
  // Curves an unknown moves: a handle length its own curve, E the two around it.
  const touchedBy = (j) =>
    j >= placeCount ? [Math.floor((j - placeCount) / 2)] : [0, 1];
  // E stays 0.1 radius from its neighbours; handles stay above 1% of their span.
  const project = (z) => {
    const out = [...z];
    out[0] = clamp(out[0], gap, held[0] - gap);
    const s = places(out);
    for (let i = placeCount; i < out.length; i++) {
      const k = Math.floor((i - placeCount) / 2);
      out[i] = clamp(out[i], Math.log(floorOf(s, k)), Math.log(4 * total));
    }
    return out;
  };
  let z = project([...free, ...quickLengths(places(free)).flat().map(Math.log)]);
  anchor = [...z];
  const cost = (rows) => rows.reduce((a, v) => a + v * v, 0);
  for (const w of FIT_CURVATURE_WEIGHTS) {
    weight = w;
    let state = evaluate(z),
      current = cost(state.rows),
      lambda = 1e-2;
    for (let step = 0; step < FIT_STEPS; step++) {
      const r = state.rows;
      const J = z.map((_, j) => {
        const h = j < placeCount ? 1e-3 : 1e-5;
        const zj = [...z];
        zj[j] += h;
        const rj = evaluate(zj, state, touchedBy(j)).rows;
        return rj.map((v, i) => (v - r[i]) / h);
      });
      const n = z.length;
      const A = Array.from({ length: n }, (_, a) =>
        Array.from({ length: n }, (_, b) =>
          b < a ? 0 : J[a].reduce((sum, v, i) => sum + v * J[b][i], 0)
        )
      );
      for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) A[a][b] = A[b][a];
      const g = Array.from({ length: n }, (_, a) =>
        J[a].reduce((sum, v, i) => sum + v * r[i], 0)
      );
      let improved = false;
      for (let attempt = 0; attempt < 12; attempt++) {
        const M = A.map((row, a) =>
          row.map((v, b) => (a === b ? v * (1 + lambda) + 1e-9 : v))
        );
        const delta = solveLinearSystem(
          M,
          g.map((v) => -v)
        );
        if (delta) {
          const candidate = project(z.map((v, i) => v + delta[i]));
          const next = evaluate(candidate);
          const c = cost(next.rows);
          if (c < current) {
            improved = current - c > FIT_SETTLED * current;
            z = candidate;
            state = next;
            current = c;
            lambda = Math.max(lambda / 3, 1e-7);
            break;
          }
        }
        lambda *= 4;
      }
      if (!improved) break;
    }
  }
  const curves = evaluate(z).curves;
  return {
    curves,
    places: places(z),
    curvatureError: Math.max(...curvatureRows(curves).map(Math.abs)),
  };
}

// Least-squares handle lengths for a cubic from a to b along ta and tb (one 2x2 solve). Null when underdetermined.
function nearestHandleLengths(a, ta, b, tb, r) {
  let m00 = 0,
    m01 = 0,
    m11 = 0,
    v0 = 0,
    v1 = 0;
  FIT_SAMPLES.forEach((t, j) => {
    const mt = 1 - t;
    const b0 = mt * mt * mt,
      b1 = 3 * mt * mt * t,
      b2 = 3 * mt * t * t,
      b3 = t * t * t;
    const base = {
      x: (b0 + b1) * a.x + (b2 + b3) * b.x - r[j].x,
      y: (b0 + b1) * a.y + (b2 + b3) * b.y - r[j].y,
    };
    const p = { x: b1 * ta.x, y: b1 * ta.y },
      q = { x: -b2 * tb.x, y: -b2 * tb.y };
    m00 += p.x * p.x + p.y * p.y;
    m01 += p.x * q.x + p.y * q.y;
    m11 += q.x * q.x + q.y * q.y;
    v0 -= p.x * base.x + p.y * base.y;
    v1 -= q.x * base.x + q.y * base.y;
  });
  const det = m00 * m11 - m01 * m01;
  return det > 1e-12
    ? [(v0 * m11 - v1 * m01) / det, (m00 * v1 - m01 * v0) / det]
    : null;
}

function atLengthFractions(curve, fractions) {
  const STEPS = 24;
  const lengths = [0];
  let previous = curve[0];
  for (let i = 1; i <= STEPS; i++) {
    const p = cubicPointAt(curve, i / STEPS);
    lengths.push(lengths[i - 1] + vector.distance(previous, p));
    previous = p;
  }
  const total = lengths[STEPS];
  return fractions.map((u) => {
    const target = u * total;
    let i = 1;
    while (i < STEPS && lengths[i] < target) i++;
    const share = (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
    return cubicPointAt(curve, (i - 1 + share) / STEPS);
  });
}

function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++)
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < 1e-18) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Edits to E, B, C: on-curves slide along their tangent, handles lengthen along their line. E and its incoming handle stay on the wall.
function applyBulbEdits(points, edits, tangents, radius) {
  const directions = [
    unit(sub(points[1], points[0])),
    unit(sub(points[4], points[3])),
    unit(sub(points[7], points[6])),
  ];
  tangents.push(...directions);
  ["entry", "bottom", "side"].forEach((role, k) => {
    const edit = edits?.[role];
    if (!edit || !["slide", "in", "out", "carry"].some((field) => edit[field])) return;
    const i = 3 * k,
      before = { ...points[i] },
      tangent = directions[k];
    const slide = k ? clamp(edit.slide ?? 0, -0.15 * radius, 0.15 * radius) : 0;
    Object.assign(points[i], offset(before, tangent, slide));
    for (const [h, sign, slot] of [
      [i - 1, -1, "in"],
      [i + 1, 1, "out"],
    ]) {
      if (h < 0) continue;
      const length = Math.max(
        0,
        vector.distance(points[h], before) +
          (edit[slot] ?? 0) +
          sign * ((k ? (edit.carry ?? 0) : 0) - slide)
      );
      points[h] = handle(points[i], tangent, sign * length);
    }
  });
}
