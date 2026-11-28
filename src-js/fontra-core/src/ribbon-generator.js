import { Bezier } from "bezier-js";
import { buildBulb, DEFAULT_CAP_BALL_EASE_CURVATURE } from "./bulb-geometry.js";
import { gridJoinPlacement, gridKinkAllowance } from "./harmonization.js";
import {
  getAdjacentSegments,
  makeSlideCandidate,
  roundSlideCandidate,
} from "./point-slide.js";
import { fitSerifEasing } from "./serif-easing-fit.js";
import { buildHandleDomain, solveNaturalHandles } from "./natural-handle-solver.js";
import {
  cornerMiter,
  cornerMiterIsHeld,
  cornerSideIsOuter,
  cubicPointAt,
  offsetContourAlongNormals,
  splitCubicAt,
} from "./offset-contour.js";
import { offsetCubicSide } from "./offset-cubic.js";
import {
  buildSerifTerminal,
  computeSerifFrame,
  makeSerifWall,
} from "./serif-geometry.js";
import {
  CAP_POINT_FIELDS,
  COLLAPSED_SIDE_HALF_WIDTH,
  DEFAULT_CORNER_CURVATURE,
  DEFAULT_RIBBON_WIDTH,
  SERIF_HALF_ZEROS,
  calculateNormalAtRibbonPoint,
  collectSerifTerminals,
  collectTiedEdgePointGroups,
  getEffectiveNormal,
  getEffectiveEdgePointHalfWidth,
  getRibbonCornerDistances,
  isStraightControlledSmoothPoint,
  meanHalfWidth,
  normalizeRibbonData,
  edgePointAngleLockReach,
  straightSegmentNormal,
} from "./ribbon-model.js";
import { easedWidth, jointWidthRate } from "./ribbon-width-rate.js";
import {
  calculateSegmentTension,
  computeTunniHandleLengths,
  shiftTensionsToMean,
} from "./tunni-calculations.js";
import { packContour } from "./var-path.js";
import * as vector from "./vector.js";

const DEFAULT_WIDTH = DEFAULT_RIBBON_WIDTH;
const DEFAULT_CAP_RADIUS_RATIO = 1 / 8;
const MAX_CAP_RADIUS_RATIO = 1 / 4;
const DEFAULT_CAP_TENSION = 0.55;
const DEFAULT_CAP_ANGLE = 0;
const MAX_CAP_ANGLE = 85;
const DEFAULT_CAP_BALL_RATIO = 1.2;
const MIN_CAP_BALL_RATIO = 1.05;
const MAX_CAP_BALL_RATIO = 3;
const DEFAULT_CAP_BALL_SIDE = "auto";
// Shape stretches the ball's rear half; Easing fillets the corner where the ball meets the inner wall.
const DEFAULT_CAP_BALL_SHAPE = 0;
const DEFAULT_CAP_BALL_EASING = 0;
const MAX_CAP_BALL_SHAPE = 1;
// A corner trim may reach the neighbouring on-curve; corners sharing a segment are limited pairwise below.
const MAX_HANDLE_TRIM_RATIO = 0.99;

export function generateFromRibbon(ribbonData, options = {}) {
  const normalized = normalizeRibbonData(ribbonData);
  const generatorInput = canonicalToGeneratorInput(normalized);
  const generated = generateContoursFromGeneratorInput(generatorInput, options);
  return {
    contours: generated.contours,
    provenance: generated.provenance,
  };
}

export function generateContoursFromRibbon(ribbonData) {
  return generateFromRibbon(ribbonData).contours;
}

// Constructions can set smooth where the outline cannot keep it, so the flag is checked on the finished outline. Interpolation ignores it.
function settleSmoothFlags(contour) {
  const points = contour?.points || [];
  const count = points.length;
  if (count < 3) {
    return;
  }
  for (let i = 0; i < count; i++) {
    const point = points[i];
    if (point.type || !point.smooth) {
      continue;
    }
    const before = points[(i - 1 + count) % count];
    const after = points[(i + 1) % count];
    const lengthIn = Math.hypot(point.x - before.x, point.y - before.y);
    const lengthOut = Math.hypot(after.x - point.x, after.y - point.y);
    let keep = lengthIn > 1e-6 && lengthOut > 1e-6;
    if (keep) {
      const cos =
        ((point.x - before.x) * (after.x - point.x) +
          (point.y - before.y) * (after.y - point.y)) /
        (lengthIn * lengthOut);
      const kink = Math.acos(Math.min(1, Math.max(-1, cos)));
      keep = kink <= gridKinkAllowance(before, point, after) + 1e-9;
    }
    if (!keep) {
      points[i] = { ...point, smooth: false };
    }
  }
}

function generateContoursFromGeneratorInput(generatorInput, options = {}) {
  if (!generatorInput?.contours?.length) {
    return { contours: [], provenance: [] };
  }
  const contours = [];
  const provenance = [];
  for (
    let contourIndex = 0;
    contourIndex < generatorInput.contours.length;
    contourIndex++
  ) {
    const ribbonContour = generatorInput.contours[contourIndex];
    if (ribbonContour.points.length < 2) {
      continue;
    }
    const contourOptions = {
      contourIndex,
      ribbonContourId: ribbonContour.id,
      serifUnitsMode: options.serifUnitsMode ?? "absolute",
      removeCollapsedPoints: options.removeCollapsedPoints === true,
      simplifyEasing: options.simplifyEasing === true,
      terminalAutoTurn: options.terminalAutoTurn !== false,
      bulbPreview: options.bulbPreview === true,
    };
    const key = JSON.stringify([contourOptions, ribbonContour]);
    let emitted = ribbonContourCache.get(key);
    if (!emitted) {
      emitted = generateEmittedContours(ribbonContour, contourOptions);
      ribbonContourCache.set(key, emitted);
    }
    for (const { contour, pointMap } of structuredClone(emitted)) {
      provenance.push({
        ribbonContourId: ribbonContour.id,
        generatedContourIndex: contours.length,
        pointMap,
      });
      contours.push(contour);
    }
  }
  return { contours, provenance };
}

// One contour's outline and point maps; depends only on that contour and the options, so edits reuse other contours' output.
function generateEmittedContours(ribbonContour, contourOptions) {
  const emitted = [];
  for (const generatedContour of generateOutlineFromRibbonContour(
    ribbonContour,
    contourOptions
  )) {
    annotateGeneratedContourProvenance(generatedContour, ribbonContour);
    applyGeneratedVSlides(generatedContour, ribbonContour);
    roundGeneratedPoints(generatedContour);
    settleSmoothFlags(generatedContour);
    publishConstructionAxes(generatedContour);
    const pointMap = generatedContour.points.map((point) =>
      point._serifCutWalls
        ? { ...(point._provenance || {}), serifCutWalls: point._serifCutWalls }
        : point._provenance || null
    );
    stripPointProvenance(generatedContour);
    emitted.push({ contour: generatedContour, pointMap });
  }
  return emitted;
}

// Keyed on one contour's generator input and options. Results are copied out.
export const ribbonContourCache = {
  limit: 256,
  entries: new Map(),
  misses: 0,
  get(key) {
    const value = this.entries.get(key);
    if (value) {
      this.entries.delete(key);
      this.entries.set(key, value);
    } else {
      this.misses++;
    }
    return value;
  },
  set(key, value) {
    this.entries.set(key, value);
    while (this.entries.size > this.limit) {
      this.entries.delete(this.entries.keys().next().value);
    }
  },
  clear() {
    this.entries.clear();
    this.misses = 0;
  },
};

const BULB_JOIN_ORDER = ["entry", "bottom", "side", "apex", "neck", "inner-wall"];
function roundGeneratedPoints(contour) {
  const points = contour.points;
  const count = points.length;
  // Bulb joins are solved G2; each keeps its exact three points for grid placement after rounding.
  const joins = [];
  // Joins beside a collapsed segment use plain rounding; placing one of the pair would kink.
  const at = (index, step) => points[(index + step + count) % count];
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const collapsedBeside = (index) =>
    [1, -1].some((side) =>
      [1, 2, 3].every((step) => same(at(index, side * step), points[index]))
    );
  points.forEach((point, index) => {
    const origin = point._provenance;
    if (
      !point.type &&
      point.smooth &&
      origin?.bulbRole &&
      origin.bulbSlot === "onCurve" &&
      !collapsedBeside(index)
    ) {
      joins.push({
        index,
        place: BULB_JOIN_ORDER.indexOf(origin.bulbRole),
        exact: [-1, 0, 1].map((step) => {
          const p = points[(index + step + count) % count];
          return { x: p.x, y: p.y };
        }),
      });
    }
  });
  // In bulb order from the entry: contour order would differ on a mirrored glyph.
  joins.sort((a, b) => a.place - b.place);
  for (const point of points) {
    // + 0 turns a rounded -0 into 0.
    point.x = Math.round(point.x) + 0;
    point.y = Math.round(point.y) + 0;
  }
  // A join's step reads its neighbour's handle, so neighbours can trade a handle forever: stop when nothing moves and keep the pass with the smallest worst step.
  const snapshot = () => points.map(({ x, y }) => ({ x, y }));
  const worst = () =>
    Math.max(0, ...joins.map(({ index }) => bulbJoinStep(points, index)));
  let best = { at: snapshot(), step: worst() };
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (const { index, exact } of joins)
      moved = chooseBulbJoinGrid(points, index, exact) || moved;
    const step = worst();
    if (step < best.step) best = { at: snapshot(), step };
    if (!moved) break;
  }
  best.at.forEach(({ x, y }, i) => {
    points[i].x = x;
    points[i].y = y;
  });
}

function bulbJoinStep(points, index) {
  const count = points.length;
  const at = (step) => points[(index + step + count) % count];
  const end = (a, b, c) => {
    const d1 = { x: b.x - a.x, y: b.y - a.y };
    const d2 = { x: c.x - 2 * b.x + a.x, y: c.y - 2 * b.y + a.y };
    const speed = Math.hypot(d1.x, d1.y);
    return speed ? Math.abs((2 / 3) * (d1.x * d2.y - d1.y * d2.x)) / speed ** 3 : 0;
  };
  const kIn = end(at(0), at(-1), at(-2)),
    kOut = end(at(0), at(1), at(2));
  const larger = Math.max(kIn, kOut);
  return larger ? Math.abs(kIn - kOut) / larger : 0;
}

// Per-point rounding breaks the curvature match; gridJoinPlacement keeps it.
function chooseBulbJoinGrid(points, index, exact) {
  const count = points.length;
  const at = (step) => points[(index + step + count) % count];
  if (!at(-1).type || !at(1).type || !at(-2).type || !at(2).type) return false;
  const placed = [at(-1), at(0), at(1)];
  const best = gridJoinPlacement(exact, at(-2), at(2), placed);
  if (!best) return false;
  let moved = false;
  placed.forEach((point, k) => {
    moved ||= point.x !== best.points[k].x || point.y !== best.points[k].y;
    point.x = best.points[k].x;
    point.y = best.points[k].y;
  });
  return moved;
}

function stripPointProvenance(contour) {
  for (const point of contour.points) {
    delete point._provenance;
    delete point._axis;
    delete point._constructionAnchor;
    delete point._handleNudge;
    delete point._authoredAdjustment;
    delete point._serifCutWalls;
    delete point._easeMerge;
    delete point._ribbonCopy;
  }
}

// Publishes each handle's construction axis; colinearity may rotate the handle, and rounded positions are imprecise.
function publishConstructionAxes(contour) {
  for (const point of contour.points) {
    if (!point._axis || !point._provenance) {
      continue;
    }
    point._provenance = {
      ...point._provenance,
      constructionAxis: { x: point._axis.x, y: point._axis.y },
    };
  }
}

// V-slides of generated on-curves: each slides into a neighbouring segment by its stored share and the far segment is refit,
// as the editor does on drawn contours. Bulb points slide inside the cap instead.
function applyGeneratedVSlides(contour, ribbonContour) {
  const sources = new Map(
    ribbonContour.points
      .filter((point) => !point.type)
      .map((point) => [point._sourcePointId, point])
  );
  contour.points.forEach((point, index) => {
    const origin = point._provenance;
    if (point.type || !origin || origin.bulbRole || origin.role !== "onCurve") return;
    if (origin.side !== "left" && origin.side !== "right") return;
    const source = sources.get(origin.ribbonPointId);
    const value = source?.[origin.side === "left" ? "leftVSlide" : "rightVSlide"];
    if (!value || source[`${origin.side}LockedSlide`]) return;
    // Left sides are emitted in ribbon order, right sides backwards; the share is along the ribbon.
    slideGeneratedPoint(
      contour.points,
      contour.isClosed,
      index,
      value,
      origin.side === "left" ? "next" : "previous"
    );
  });
}

// One V-slide, in place. `value` is a share of the neighbouring segment's parameter, positive toward `forward`. Both segments are kept for their gizmos.
function slideGeneratedPoint(points, isClosed, index, value, forward) {
  const contour = { points, isClosed };
  const side = value > 0 ? forward : forward === "next" ? "previous" : "next";
  const share = Math.min(Math.abs(value), 1);
  const before = getAdjacentSegments(contour, index);
  const candidate = makeSlideCandidate(
    contour,
    index,
    side,
    side === "next" ? share : 1 - share
  );
  if (!candidate) return;
  const origin = points[index]._provenance;
  if (
    origin &&
    !origin.constructionSegment &&
    !origin.constructionSegmentIn &&
    !origin.constructionSegmentOut
  ) {
    const snapshot = (segment) =>
      segment?.points.length === 4
        ? segment.points.map(({ x, y }) => ({ x, y }))
        : undefined;
    points[index]._provenance = {
      ...origin,
      constructionSegmentIn: snapshot(before.previous),
      constructionSegmentOut: snapshot(before.next),
    };
  }
  // Rounded, keeping touched smooth points smooth.
  roundSlideCandidate(contour, candidate).points.forEach((moved, i) => {
    points[i].x = moved.x;
    points[i].y = moved.y;
  });
}

function annotateGeneratedContourProvenance(contour, ribbonContour) {
  const sourcePoints = ribbonContour.points.filter((point) => !point.type);
  if (!sourcePoints.length) {
    return;
  }
  const lastSourceIndex = sourcePoints.length - 1;
  let cubicRole = "out";
  for (let i = 0; i < contour.points.length; i++) {
    const point = contour.points[i];
    if (point._provenance) {
      continue;
    }
    const sourceIndex =
      contour.points.length <= 1
        ? 0
        : Math.round((i / (contour.points.length - 1)) * lastSourceIndex);
    const sourcePoint = sourcePoints[Math.min(sourceIndex, lastSourceIndex)];
    if (point.type === "cubic" || point.type === "quad") {
      point._provenance = generatedHandle(
        point,
        sourcePoint,
        null,
        cubicRole
      )._provenance;
      cubicRole = cubicRole === "out" ? "in" : "out";
    } else {
      point._provenance = generatedOnCurve(point, sourcePoint, null)._provenance;
    }
  }
}

function withProvenance(point, sourcePoint, side, role, nudge = null) {
  if (!sourcePoint?._sourcePointId) {
    return point;
  }
  const provenance = {
    ribbonPointId: sourcePoint._sourcePointId,
    side,
    role,
  };
  if (
    role === "onCurve" &&
    nudge &&
    (Math.abs(nudge.x) > 1e-9 || Math.abs(nudge.y) > 1e-9)
  ) {
    provenance.nudge = { x: nudge.x, y: nudge.y };
  }
  return {
    ...point,
    _provenance: provenance,
  };
}

function generatedOnCurve(basePoint, sourcePoint, side, nudge = null) {
  return withProvenance(basePoint, sourcePoint, side, "onCurve", nudge);
}

function generatedHandle(basePoint, sourcePoint, side, role) {
  return withProvenance(basePoint, sourcePoint, side, role);
}

export function canonicalToGeneratorInput(ribbonData) {
  return {
    contours: ribbonData.contours.map((contour) => ({
      id: contour.id,
      isClosed: contour.closed,
      defaultWidth: contour.defaultWidth ?? DEFAULT_RIBBON_WIDTH,
      singleSided: contour.singleSided !== null,
      singleSidedDirection: contour.singleSided || "left",
      capStyle: contour.capStyle || "butt",
      capBallRatio: contour.capBallRatio,
      capBallShape: contour.capBallShape,
      capBallSide: contour.capBallSide,
      serif: contour.serif ?? null,
      reversed: contour.reversed === true,
      points: contour.points.map((point) =>
        canonicalPointToGeneratorPoint(point, contour)
      ),
    })),
  };
}

function canonicalPointToGeneratorPoint(point, contour) {
  const generatorPoint = {
    id: point.id,
    x: point.x,
    y: point.y,
    smooth: point.smooth === true,
    _sourcePointId: point.id,
  };
  if (point.type) {
    generatorPoint.type = point.type;
    return generatorPoint;
  }
  generatorPoint.leftWidth = point.width?.left ?? DEFAULT_RIBBON_WIDTH / 2;
  generatorPoint.rightWidth = point.width?.right ?? DEFAULT_RIBBON_WIDTH / 2;
  generatorPoint.widthTied = point.width?.tied !== false;
  generatorPoint.leftNudge = point.nudge?.left ?? 0;
  generatorPoint.rightNudge = point.nudge?.right ?? 0;
  generatorPoint.leftHandleNudge = point.handleNudge?.left ?? 0;
  generatorPoint.rightHandleNudge = point.handleNudge?.right ?? 0;
  generatorPoint.leftVSlide = point.vSlide?.left ?? 0;
  generatorPoint.rightVSlide = point.vSlide?.right ?? 0;
  generatorPoint.edgePointAngleLock = point.edgePointAngleLock ?? null;
  generatorPoint.edgePointAngleLockMode = point.edgePointAngleLockMode ?? "stroke";
  // Copied whole; a missing field fails silently.
  generatorPoint.serif = point.serif ?? null;
  // Copied whole. A linked corner's side distances are resolved here, with the contour in hand.
  generatorPoint.corner = point.corner ? resolveGeneratorCorner(contour, point) : null;
  // Three independent locks per side; see RIBBON_LOCK_KINDS.
  for (const side of ["left", "right"]) {
    for (const kind of ["handles", "slide", "width"]) {
      const name = `${side}Locked${kind[0].toUpperCase()}${kind.slice(1)}`;
      generatorPoint[name] = point.locked?.[side]?.[kind] === true;
    }
  }
  // Pinned tension of the segment starting here, per side. Null (unpinned) differs from zero.
  generatorPoint.leftSegmentCurvature = point.segmentCurvature?.left ?? null;
  generatorPoint.rightSegmentCurvature = point.segmentCurvature?.right ?? null;
  for (const field of [
    "capStyle",
    "capBallSide",
    "capBallEdits",
    ...CAP_POINT_FIELDS,
  ]) {
    if (point[field] !== null && point[field] !== undefined) {
      generatorPoint[field] = point[field];
    }
  }
  copyHandleOffsetsToGenerator(
    generatorPoint,
    "left",
    point.handleOffsets?.leftIn,
    "In"
  );
  copyHandleOffsetsToGenerator(
    generatorPoint,
    "left",
    point.handleOffsets?.leftOut,
    "Out"
  );
  copyHandleOffsetsToGenerator(
    generatorPoint,
    "right",
    point.handleOffsets?.rightIn,
    "In"
  );
  copyHandleOffsetsToGenerator(
    generatorPoint,
    "right",
    point.handleOffsets?.rightOut,
    "Out"
  );
  return generatorPoint;
}

function resolveGeneratorCorner(contour, point) {
  const distances = getRibbonCornerDistances(contour, point);
  return {
    ...point.corner,
    left: { ...point.corner.left, distance: distances.left },
    right: { ...point.corner.right, distance: distances.right },
  };
}

function copyHandleOffsetsToGenerator(generatorPoint, side, offset, inOut) {
  if (!offset) {
    return;
  }
  const prefix = `${side}Handle${inOut}`;
  generatorPoint[`${prefix}OffsetX`] = offset.x ?? 0;
  generatorPoint[`${prefix}OffsetY`] = offset.y ?? 0;
  generatorPoint[`${prefix}Detached`] = offset.detached === true;
  generatorPoint[`${prefix}Turn`] = Number.isFinite(offset.turn) ? offset.turn : 0;
  generatorPoint[`${prefix}TurnKeepsLength`] = offset.turnKeepsLength === true;
}

// Full width; stored leftWidth/rightWidth are half-widths.
export function getPointWidth(point, defaultWidth, side = null) {
  if (side === "left" && point.leftWidth !== undefined) {
    return point.leftWidth * 2;
  }
  if (side === "right" && point.rightWidth !== undefined) {
    return point.rightWidth * 2;
  }
  if (point.width !== undefined) {
    return point.width;
  }
  return defaultWidth;
}

export function getPointHalfWidth(point, defaultWidth, side) {
  if (side === "left" && point.leftWidth !== undefined) {
    return point.leftWidth;
  }
  if (side === "right" && point.rightWidth !== undefined) {
    return point.rightWidth;
  }
  if (point.width !== undefined) {
    return point.width / 2;
  }
  return defaultWidth / 2;
}

// Corner values for one side, resolved at emission so rounding reads one pair per point.
function getCornerSide(point, side) {
  const corner = point?.corner;
  const values = side === "right" ? corner?.right : corner?.left;
  const distance = Math.max(0, Number.isFinite(values?.distance) ? values.distance : 0);
  const curvature = Number.isFinite(values?.curvature)
    ? Math.min(Math.max(values.curvature, 0), 1)
    : DEFAULT_CORNER_CURVATURE;
  return { distance, curvature };
}

// Provenance of a generated point: ribbon point, side and role. Kept through in-place post-processing; replaced points lose it.
function pointProvenance(sourcePoint, side, role, nudge = null, arm = null) {
  if (!sourcePoint?._sourcePointId || (side !== "left" && side !== "right")) {
    return undefined;
  }
  const provenance = { ribbonPointId: sourcePoint._sourcePointId, side, role };
  if (arm) {
    // Distinguishes the two on-curves of one side at a corner, one per arm.
    provenance.arm = arm;
  }
  if (
    role === "onCurve" &&
    nudge &&
    (Math.abs(nudge.x) > 1e-9 || Math.abs(nudge.y) > 1e-9)
  ) {
    provenance.nudge = { x: nudge.x, y: nudge.y };
  }
  return provenance;
}

function buildGeneratedOnCurve(
  basePoint,
  smooth,
  ribbonPoint,
  halfWidth,
  cornerRoundBaseOverride = undefined,
  side = null,
  nudge = null,
  constructionAnchor = null,
  arm = null
) {
  const generatedPoint = {
    x: basePoint.x,
    y: basePoint.y,
    smooth,
  };
  const provenance = pointProvenance(ribbonPoint, side, "onCurve", nudge, arm);
  if (provenance) {
    generatedPoint._provenance = provenance;
  }
  if (provenance?.nudge && constructionAnchor) {
    generatedPoint._constructionAnchor = {
      x: constructionAnchor.x,
      y: constructionAnchor.y,
    };
  }
  const { distance, curvature } = getCornerSide(ribbonPoint, side);
  // A collapsed side lies exactly on the ribbon; rounding would move it off.
  const cornerRoundBase = Math.max(0, cornerRoundBaseOverride ?? halfWidth ?? 0);
  if (distance > 0 && cornerRoundBase >= 0.5) {
    generatedPoint.cornerDistance = distance;
    generatedPoint.cornerCurvature = curvature;
  }
  return generatedPoint;
}

function stripCornerRoundMetadata(points) {
  return points.map((point) => {
    if (!point || point.type) {
      return point;
    }
    if (point.cornerDistance === undefined && point.cornerCurvature === undefined) {
      return point;
    }
    const {
      cornerDistance: _cornerDistance,
      cornerCurvature: _cornerCurvature,
      ...rest
    } = point;
    return rest;
  });
}

// Drops points that draw nothing: an on-curve coinciding with the previous one, and a curve whose handles sit on their on-curves.
export function removeCollapsedOutlinePoints(points, tolerance = 0.5) {
  return removeStraightSegmentHandles(
    removeCoincidentOnCurves(points, tolerance),
    tolerance
  );
}

// Wraps around: the last and first on-curves bound a segment.
function removeStraightSegmentHandles(points, tolerance) {
  if (points.length < 4) {
    return points;
  }
  const isNear = (one, other) =>
    Math.abs(one.x - other.x) <= tolerance && Math.abs(one.y - other.y) <= tolerance;
  // On the chord's line, wherever along it (handles on their points, a zero underside cup, or past the ends).
  const isOnChord = (handle, start, end) => {
    const spanX = end.x - start.x;
    const spanY = end.y - start.y;
    const lengthSquared = spanX * spanX + spanY * spanY;
    if (lengthSquared === 0) {
      return isNear(handle, start);
    }
    const cross = (handle.x - start.x) * spanY - (handle.y - start.y) * spanX;
    return Math.abs(cross) / Math.sqrt(lengthSquared) <= tolerance;
  };
  const dropped = new Set();
  for (let index = 0; index < points.length; index++) {
    const [start, first, second, end] = [0, 1, 2, 3].map(
      (step) => points[(index + step) % points.length]
    );
    if (start.type || !first.type || !second.type || end.type) {
      continue;
    }
    // Both handles or neither: one off the line still bends the segment.
    if (!isOnChord(first, start, end) || !isOnChord(second, start, end)) {
      continue;
    }
    dropped.add((index + 1) % points.length);
    dropped.add((index + 2) % points.length);
  }
  return points.filter((point, index) => !dropped.has(index));
}

function removeCoincidentOnCurves(points, tolerance) {
  const kept = [];
  for (const point of points) {
    if (point.type) {
      kept.push(point);
      continue;
    }
    const previous = [...kept].reverse().find((candidate) => !candidate.type);
    if (
      previous &&
      Math.abs(previous.x - point.x) <= tolerance &&
      Math.abs(previous.y - point.y) <= tolerance
    ) {
      while (kept.length && kept[kept.length - 1].type) kept.pop();
      continue;
    }
    kept.push(point);
  }
  // Also wraps; a stack split across the end drops the later point with its handles.
  const firstOnCurve = kept.findIndex((candidate) => !candidate.type);
  let lastOnCurve = kept.length - 1;
  while (lastOnCurve >= 0 && kept[lastOnCurve].type) lastOnCurve--;
  if (
    firstOnCurve >= 0 &&
    lastOnCurve > firstOnCurve &&
    Math.abs(kept[lastOnCurve].x - kept[firstOnCurve].x) <= tolerance &&
    Math.abs(kept[lastOnCurve].y - kept[firstOnCurve].y) <= tolerance
  ) {
    return kept.slice(firstOnCurve, lastOnCurve);
  }
  return kept;
}

// Edge point nudge along the tangent, or zero. Applied at emission only, never to construction. Z-mode carry is separate.
function edgePointNudgeDisplacement(ribbonPoint, normal, side, halfWidth) {
  const none = { x: 0, y: 0 };
  // No nudge on a collapsed side (single-sided).
  if (halfWidth !== undefined && halfWidth < 0.5) {
    return none;
  }

  // A slide-locked side keeps its stored nudge but does not apply it.
  const lockedKey = side === "left" ? "leftLockedSlide" : "rightLockedSlide";
  if (ribbonPoint?.[lockedKey]) {
    return none;
  }

  const nudgeKey = side === "left" ? "leftNudge" : "rightNudge";
  const nudge = ribbonPoint[nudgeKey];

  if (nudge === undefined || nudge === 0) {
    return none;
  }

  const tangent = { x: -normal.y, y: normal.x };
  return { x: tangent.x * nudge, y: tangent.y * nudge };
}

// Part of the on-curve nudge from Z-mode drags; default and Alt drags leave it, so on-curves move independently of carried handles.
function edgePointHandleNudgeDisplacement(ribbonPoint, normal, side, halfWidth) {
  const none = { x: 0, y: 0 };
  if (halfWidth !== undefined && halfWidth < 0.5) {
    return none;
  }
  // Locks block writing new nudges, not applying stored ones.
  const nudgeKey = side === "left" ? "leftHandleNudge" : "rightHandleNudge";
  const nudge = ribbonPoint[nudgeKey];
  if (!nudge) {
    return none;
  }
  const tangent = { x: -normal.y, y: normal.x };
  return { x: tangent.x * nudge, y: tangent.y * nudge };
}

function translateEdgePointPoint(point, displacement) {
  if (!displacement.x && !displacement.y) {
    return point;
  }
  return {
    ...point,
    x: Math.round(point.x + displacement.x),
    y: Math.round(point.y + displacement.y),
  };
}

// Unit direction of a segment's handle at one end, or null when that end has no handle.
function getRibbonHandleDirection(segment, position, handleType) {
  if (segment.controlPoints.length === 0) {
    return null;
  }

  let onCurvePoint, controlPoint;

  if (position === "start" && handleType === "out") {
    onCurvePoint = segment.startPoint;
    controlPoint = segment.controlPoints[0];
  } else if (position === "end" && handleType === "in") {
    onCurvePoint = segment.endPoint;
    controlPoint = segment.controlPoints[segment.controlPoints.length - 1];
  } else {
    return null;
  }

  if (!controlPoint) return null;

  const dir = {
    x: controlPoint.x - onCurvePoint.x,
    y: controlPoint.y - onCurvePoint.y,
  };
  const length = Math.hypot(dir.x, dir.y);

  if (length < 0.001) return null;

  const normalized = { x: dir.x / length, y: dir.y / length };
  return normalized;
}

// Stored adjustment as a glyph-space vector. Attached adjustments are consumed in offsetCubicSide before the pin; detached ones stay absolute from the construction edge point.
function getGeneratedHandleAdjustment(ribbonPoint, ribbonHandleDir, side, handleType) {
  // Locks are enforced where handles are written, not read.
  const keyPrefix = `${side}Handle${handleType === "in" ? "In" : "Out"}`;

  const isDetached = ribbonPoint[`${keyPrefix}Detached`] === true;

  const offsetKeyX = `${keyPrefix}OffsetX`;
  const offsetKeyY = `${keyPrefix}OffsetY`;

  // Legacy 1D offset key (backwards compatibility)
  const offset1DKey =
    side === "left"
      ? handleType === "in"
        ? "leftHandleInOffset"
        : "leftHandleOutOffset"
      : handleType === "in"
        ? "rightHandleInOffset"
        : "rightHandleOutOffset";

  const offset2DX = ribbonPoint[offsetKeyX];
  const offset2DY = ribbonPoint[offsetKeyY];
  const offset1D = ribbonPoint[offset1DKey];

  if (offset2DX !== undefined || offset2DY !== undefined) {
    return {
      x: offset2DX || 0,
      y: offset2DY || 0,
      detached: isDetached,
    };
  }

  if (offset1D !== undefined && offset1D !== 0) {
    return {
      x: ribbonHandleDir.x * offset1D,
      y: ribbonHandleDir.y * offset1D,
      detached: false,
    };
  }

  return null;
}

function collectSerifAuthoredHandles(segments, isClosed, startCapStyle, endCapStyle) {
  const keys = new Set();
  if (isClosed || !segments.length) return keys;
  const claim = (segment) => {
    for (const side of ["left", "right"]) {
      if (segment.startPoint?.id !== undefined)
        keys.add(`${segment.startPoint.id}/${side}/out`);
      if (segment.endPoint?.id !== undefined)
        keys.add(`${segment.endPoint.id}/${side}/in`);
    }
  };
  if (startCapStyle === "serif") claim(segments[0]);
  if (endCapStyle === "serif") claim(segments[segments.length - 1]);
  return keys;
}

function applySerifAuthoredHandles(sidePoints, side, authoredKeys) {
  if (!authoredKeys?.size) return sidePoints;
  const points = [...sidePoints];
  const isOffCurve = (point) => !!point?.type;
  const nearestOnCurve = (from, step) => {
    for (let index = from; index >= 0 && index < points.length; index += step) {
      if (!isOffCurve(points[index])) return index;
    }
    return -1;
  };
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const provenance = point?._provenance;
    if (
      !isOffCurve(point) ||
      provenance?.side !== side ||
      !authoredKeys.has(`${provenance.ribbonPointId}/${side}/${provenance.role}`) ||
      !point._axis
    )
      continue;
    const anchorIndex =
      index > 0 && !isOffCurve(points[index - 1])
        ? index - 1
        : index + 1 < points.length && !isOffCurve(points[index + 1])
          ? index + 1
          : -1;
    if (anchorIndex < 0) continue;
    const farIndex =
      anchorIndex < index
        ? nearestOnCurve(index + 1, 1)
        : nearestOnCurve(index - 1, -1);
    if (farIndex < 0) continue;
    const farHandleIndex = anchorIndex < index ? farIndex - 1 : farIndex + 1;
    const anchor = points[anchorIndex];
    const far = points[farIndex];
    const axis = point._axis;
    const farAxis = points[farHandleIndex]?._axis;
    if (!farAxis) continue;
    const domain = buildHandleDomain(anchor, far, axis, farAxis);
    const authoredProvenance = {
      ...provenance,
      authoredAxis: { x: axis.x, y: axis.y },
    };
    const adjustment = point._authoredAdjustment;
    if (!adjustment) {
      points[index] = { ...point, _provenance: authoredProvenance };
      continue;
    }
    const baseLength = adjustment.detached
      ? 0
      : (point.x - anchor.x) * axis.x + (point.y - anchor.y) * axis.y;
    const adjustmentLength = Math.hypot(adjustment.x || 0, adjustment.y || 0);
    const adjustmentSign =
      (adjustment.x || 0) * axis.x + (adjustment.y || 0) * axis.y < 0 ? -1 : 1;
    const requested = baseLength + adjustmentSign * adjustmentLength;
    // No floor: hand placement outranks the generator's minimum; zero is legal.
    const clamped =
      Math.min(Math.max(requested / domain.startReach, 0), domain.maxStartTension) *
      domain.startReach;
    points[index] = {
      ...point,
      x: Math.round(anchor.x + axis.x * clamped),
      y: Math.round(anchor.y + axis.y * clamped),
      _provenance: authoredProvenance,
    };
  }
  return points;
}

// On a serifed terminal the pin applies to the piece left after the trim, so it runs after the splice; earlier it would reshape the wall the serif releases on.
function applySerifPinnedCurvature(sidePoints, side, authoredKeys, pins) {
  if (!authoredKeys?.size || !pins?.size) return sidePoints;
  const points = [...sidePoints];
  const isOffCurve = (point) => !!point?.type;
  const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
  for (let index = 0; index + 3 < points.length; index++) {
    const anchor = points[index];
    const handle1 = points[index + 1];
    const handle2 = points[index + 2];
    const far = points[index + 3];
    if (isOffCurve(anchor) || isOffCurve(far)) continue;
    if (!isOffCurve(handle1) || !isOffCurve(handle2)) continue;
    // Keyed on the segment's start point, read from the leaving handle's provenance, which is direction-free unlike the side arrays.
    const owner = handle1._provenance?.ribbonPointId;
    const role = handle1._provenance?.role;
    if (owner === undefined || !role) continue;
    if (!authoredKeys.has(`${owner}/${side}/${role}`)) continue;
    const pin = pins.get(`${owner}/${side}`);
    if (!Number.isFinite(pin)) continue;
    const axis1 = handle1._axis;
    const axis2 = handle2._axis;
    if (!axis1 || !axis2) continue;
    const domain = buildHandleDomain(anchor, far, axis1, axis2);
    if (!(domain.startReach > 0) || !(domain.endReach > 0)) continue;
    // Rescale onto the ceiling, shift, rescale back, as before the splice.
    const shifted = shiftTensionsToMean(
      {
        start:
          vector.distance(anchor, handle1) / domain.startReach / domain.maxStartTension,
        end: vector.distance(far, handle2) / domain.endReach / domain.maxEndTension,
      },
      pin,
      1
    );
    const startLength =
      clamp(shifted.start * domain.maxStartTension, 0, domain.maxStartTension) *
      domain.startReach;
    const endLength =
      clamp(shifted.end * domain.maxEndTension, 0, domain.maxEndTension) *
      domain.endReach;
    points[index + 1] = {
      ...handle1,
      x: Math.round(anchor.x + axis1.x * startLength),
      y: Math.round(anchor.y + axis1.y * startLength),
    };
    points[index + 2] = {
      ...handle2,
      x: Math.round(far.x + axis2.x * endLength),
      y: Math.round(far.y + axis2.y * endLength),
    };
  }
  return points;
}

const RIBBON_DEBUG_PREFIX = "[RIBBON GEN DEBUG]";

// Shared axis of two generated handles from one ribbon point, or null. The stored axes are antiparallel, averaged equally.
function sharedLockedAxis(inHandle, outHandle) {
  const axisIn = inHandle?._axis;
  const axisOut = outHandle?._axis;
  if (!axisIn || !axisOut) return null;

  const ownerIn = inHandle._provenance?.ribbonPointId;
  const ownerOut = outHandle._provenance?.ribbonPointId;
  if (ownerIn === undefined || ownerIn !== ownerOut) return null;

  // Antiparallel by construction, so subtract to average.
  const axis = { x: axisIn.x - axisOut.x, y: axisIn.y - axisOut.y };
  if (Math.hypot(axis.x, axis.y) < 0.001) {
    // Same direction: the ribbon handles are not colinear at a smooth point; use the length-weighted fallback.
    return null;
  }
  return vector.normalizeVector(axis);
}

// Enforces colinearity at smooth points, keeping lengths. Beside a line, the line's direction is used.
function enforceSmoothColinearity(points, isClosed, options = {}) {
  const {
    includeLinearNeighborCases = true,
    maxHandleRotationDeg = 60,
    minReliableHandleLength = 0.75,
  } = options;
  if (!points || points.length < 2) return points;

  const numPoints = points.length;
  const hasRotationLimit =
    Number.isFinite(maxHandleRotationDeg) && maxHandleRotationDeg < 179.999;
  const maxRotationCos = hasRotationLimit
    ? Math.cos((Math.max(0, maxHandleRotationDeg) * Math.PI) / 180)
    : -1;

  for (let i = 0; i < numPoints; i++) {
    const point = points[i];

    if (point.type || !point.smooth) continue;
    if (point.skipColinear) continue;
    // Handles were built around the construction edge point; the drawn on-curve may carry a nudge they lack, so use the construction anchor.
    const smoothAnchor = point._constructionAnchor || point;

    const prevIdx = (i - 1 + numPoints) % numPoints;
    const nextIdx = (i + 1) % numPoints;

    if (!isClosed && (i === 0 || i === numPoints - 1)) {
      continue;
    }

    const prevPoint = points[prevIdx];
    const nextPoint = points[nextIdx];

    // A collapsed side keeps the ribbon's own handles.
    if (prevPoint?._ribbonCopy || nextPoint?._ribbonCopy) continue;

    const prevIsOnCurve = !prevPoint?.type;
    const nextIsOnCurve = !nextPoint?.type;

    if (!prevIsOnCurve && !nextIsOnCurve) {
      const vecIn = {
        x: prevPoint.x - smoothAnchor.x,
        y: prevPoint.y - smoothAnchor.y,
      };
      const vecOut = {
        x: nextPoint.x - smoothAnchor.x,
        y: nextPoint.y - smoothAnchor.y,
      };

      const lenIn = Math.hypot(vecIn.x, vecIn.y);
      const lenOut = Math.hypot(vecOut.x, vecOut.y);

      // Use the shared construction axis; deriving it from rounded positions would shift with width. Written unrounded so re-snapping does not undo colinearity.
      const lockedAxis = sharedLockedAxis(prevPoint, nextPoint);
      if (lockedAxis && lenIn >= 0.001 && lenOut >= 0.001) {
        points[prevIdx] = {
          ...prevPoint,
          x: smoothAnchor.x + lockedAxis.x * lenIn,
          y: smoothAnchor.y + lockedAxis.y * lenIn,
        };
        points[nextIdx] = {
          ...nextPoint,
          x: smoothAnchor.x - lockedAxis.x * lenOut,
          y: smoothAnchor.y - lockedAxis.y * lenOut,
        };
        continue;
      }

      if (lenIn >= 0.001 && lenOut >= 0.001) {
        const dirIn = { x: vecIn.x / lenIn, y: vecIn.y / lenIn };
        const dirOut = { x: vecOut.x / lenOut, y: vecOut.y / lenOut };

        // Near-zero handles are numerically unstable: don't let them rotate long handles.
        const inIsTiny = lenIn < minReliableHandleLength;
        const outIsTiny = lenOut < minReliableHandleLength;
        if (inIsTiny || outIsTiny) {
          continue;
        }

        // Use length-weighted direction so long handles dominate and short handles
        // don't cause direction flips when they approach zero length.
        const avgDir = vector.normalizeVector({
          x: dirIn.x * lenIn - dirOut.x * lenOut,
          y: dirIn.y * lenIn - dirOut.y * lenOut,
        });

        const dot = dirIn.x * dirOut.x + dirIn.y * dirOut.y;
        if (dot > -0.999) {
          if (Math.hypot(avgDir.x, avgDir.y) >= 0.001) {
            // Avoid large handle flips: only enforce when required rotation is bounded.
            const prevTargetAlignment = dirIn.x * avgDir.x + dirIn.y * avgDir.y;
            const nextTargetAlignment = -dirOut.x * avgDir.x - dirOut.y * avgDir.y;
            if (
              hasRotationLimit &&
              (prevTargetAlignment < maxRotationCos ||
                nextTargetAlignment < maxRotationCos)
            ) {
              continue;
            }

            points[prevIdx] = {
              ...prevPoint,
              x: smoothAnchor.x + avgDir.x * lenIn,
              y: smoothAnchor.y + avgDir.y * lenIn,
            };

            points[nextIdx] = {
              ...nextPoint,
              x: smoothAnchor.x - avgDir.x * lenOut,
              y: smoothAnchor.y - avgDir.y * lenOut,
            };
          }
        }
      }
    } else if (includeLinearNeighborCases && prevIsOnCurve && !nextIsOnCurve) {
      const linearVec = {
        x: smoothAnchor.x - prevPoint.x,
        y: smoothAnchor.y - prevPoint.y,
      };
      const linearLen = Math.hypot(linearVec.x, linearVec.y);
      if (!(linearLen > 0.001)) {
        continue;
      }
      const linearDir = vector.normalizeVector(linearVec);

      const curveVec = {
        x: nextPoint.x - smoothAnchor.x,
        y: nextPoint.y - smoothAnchor.y,
      };
      const curveLength = Math.hypot(curveVec.x, curveVec.y);

      if (curveLength >= 0.001) {
        const newDirectionX = linearDir.x;
        const newDirectionY = linearDir.y;

        const newX = smoothAnchor.x + newDirectionX * curveLength;
        const newY = smoothAnchor.y + newDirectionY * curveLength;

        points[nextIdx] = {
          ...nextPoint,
          x: newX,
          y: newY,
        };
      }
    } else if (includeLinearNeighborCases && !prevIsOnCurve && nextIsOnCurve) {
      const linearVec = {
        x: nextPoint.x - smoothAnchor.x,
        y: nextPoint.y - smoothAnchor.y,
      };
      const linearLen = Math.hypot(linearVec.x, linearVec.y);
      if (!(linearLen > 0.001)) {
        continue;
      }
      const linearDir = vector.normalizeVector(linearVec);

      const curveVec = {
        x: prevPoint.x - smoothAnchor.x,
        y: prevPoint.y - smoothAnchor.y,
      };
      const curveLength = Math.hypot(curveVec.x, curveVec.y);

      if (curveLength >= 0.001) {
        const newDirectionX = -linearDir.x;
        const newDirectionY = -linearDir.y;

        const newX = smoothAnchor.x + newDirectionX * curveLength;
        const newY = smoothAnchor.y + newDirectionY * curveLength;

        points[prevIdx] = {
          ...prevPoint,
          x: newX,
          y: newY,
        };
      }
    } else if (includeLinearNeighborCases && prevIsOnCurve && nextIsOnCurve) {
      // Rare: a smooth point between two linear segments. It keeps the angle bisector.
      const vecIn = { x: point.x - prevPoint.x, y: point.y - prevPoint.y };
      const vecOut = { x: nextPoint.x - point.x, y: nextPoint.y - point.y };

      const dirIn = vector.normalizeVector(vecIn);
      const dirOut = vector.normalizeVector(vecOut);

      const bisector = vector.normalizeVector({
        x: dirIn.x + dirOut.x,
        y: dirIn.y + dirOut.y,
      });

      points[i] = { ...point, smooth: true };
    }
  }

  // Z-mode carry is applied after all smoothing, so handles get the same rounded displacement as their edge point.
  for (const point of points) {
    if (!point?._handleNudge) continue;
    point.x += point._handleNudge.x;
    point.y += point._handleNudge.y;
  }

  return points;
}

function getPrevIndex(points, index, isClosed) {
  if (!points.length) {
    return null;
  }
  if (index > 0) {
    return index - 1;
  }
  return isClosed ? points.length - 1 : null;
}

function getNextIndex(points, index, isClosed) {
  if (!points.length) {
    return null;
  }
  if (index < points.length - 1) {
    return index + 1;
  }
  return isClosed ? 0 : null;
}

function findPrevOnCurveIndex(points, index, isClosed) {
  let cursor = getPrevIndex(points, index, isClosed);
  if (cursor === null) {
    return null;
  }
  const visited = new Set();
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    if (!points[cursor]?.type) {
      return cursor;
    }
    cursor = getPrevIndex(points, cursor, isClosed);
  }
  return null;
}

function findNextOnCurveIndex(points, index, isClosed) {
  let cursor = getNextIndex(points, index, isClosed);
  if (cursor === null) {
    return null;
  }
  const visited = new Set();
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    if (!points[cursor]?.type) {
      return cursor;
    }
    cursor = getNextIndex(points, cursor, isClosed);
  }
  return null;
}

// The only place two adjacent on-curves name one ribbon point and side.
function isInnerCornerPair(first, second) {
  return (
    !!first &&
    !!second &&
    !first.type &&
    !second.type &&
    first._provenance?.arm === "in" &&
    second._provenance?.arm === "out" &&
    first._provenance?.ribbonPointId === second._provenance?.ribbonPointId &&
    first._provenance?.side === second._provenance?.side
  );
}

// Subdivision returns a cluster of parameter pairs per crossing; count each cluster once.
const CORNER_CROSSING_CLUSTER = 0.5;

// Span size (font units) at which spans count as one point, and the cap on spans held; the cap only bites on overlapping curves.
const CROSSING_PRECISION = 0.01;
const CROSSING_MAX_SPANS = 4000;

// Controls at the thirds keep t linear along the straight.
function asCubic(curve) {
  if (curve.length === 4) {
    return curve;
  }
  const [start, end] = curve;
  return [
    start,
    {
      x: start.x + (end.x - start.x) / 3,
      y: start.y + (end.y - start.y) / 3,
    },
    {
      x: start.x + (2 * (end.x - start.x)) / 3,
      y: start.y + (2 * (end.y - start.y)) / 3,
    },
    end,
  ];
}

function splitCubicInHalf(points) {
  const { first, second } = splitCubicAt(points, 0.5);
  return [first, second];
}

function controlBox(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY, size: Math.max(maxX - minX, maxY - minY) };
}

// All crossings of two cubics as parameter pairs. Subdivides both, since bezier-js drops spans it cannot simplify.
function cubicCrossings(cubic1, cubic2) {
  const found = [];
  let stack = [[cubic1, 0, 1, cubic2, 0, 1]];
  while (stack.length) {
    if (stack.length > CROSSING_MAX_SPANS) {
      break;
    }
    const [first, firstLow, firstHigh, second, secondLow, secondHigh] = stack.pop();
    const boxA = controlBox(first);
    const boxB = controlBox(second);
    if (
      boxA.maxX < boxB.minX ||
      boxB.maxX < boxA.minX ||
      boxA.maxY < boxB.minY ||
      boxB.maxY < boxA.minY
    ) {
      continue;
    }
    if (boxA.size <= CROSSING_PRECISION && boxB.size <= CROSSING_PRECISION) {
      found.push({ t1: (firstLow + firstHigh) / 2, t2: (secondLow + secondHigh) / 2 });
      continue;
    }
    if (boxA.size >= boxB.size) {
      const [left, right] = splitCubicInHalf(first);
      const middle = (firstLow + firstHigh) / 2;
      stack.push([left, firstLow, middle, second, secondLow, secondHigh]);
      stack.push([right, middle, firstHigh, second, secondLow, secondHigh]);
    } else {
      const [left, right] = splitCubicInHalf(second);
      const middle = (secondLow + secondHigh) / 2;
      stack.push([first, firstLow, firstHigh, left, secondLow, middle]);
      stack.push([first, firstLow, firstHigh, right, middle, secondHigh]);
    }
  }
  return found;
}

// Crossings with clusters counted once. Two straights are solved exactly.
function cornerCurveCrossings(curve1, curve2) {
  let candidates = [];
  if (curve1.length === 2 && curve2.length === 2) {
    const hit = vector.intersect(curve1[0], curve1[1], curve2[0], curve2[1]);
    if (hit) {
      candidates.push({ t1: hit.t1, t2: hit.t2 });
    }
  } else {
    candidates = cubicCrossings(asCubic(curve1), asCubic(curve2));
  }
  const shapeOne = asCubic(curve1);

  const crossings = [];
  for (const candidate of candidates) {
    if (!Number.isFinite(candidate.t1) || !Number.isFinite(candidate.t2)) {
      continue;
    }
    // Only crossings inside both drawn pieces count.
    if (candidate.t1 < 0 || candidate.t1 > 1 || candidate.t2 < 0 || candidate.t2 > 1) {
      continue;
    }
    const point = cubicPointAt(shapeOne, candidate.t1);
    if (
      crossings.some(
        (other) => vector.distance(other.point, point) <= CORNER_CROSSING_CLUSTER
      )
    ) {
      continue;
    }
    crossings.push({ ...candidate, point });
  }
  return crossings;
}

// Replaces each inner corner's two on-curves with their curves' single crossing, cutting both back. Runs before roundSharpCornersOnSide.
// Without exactly one crossing both edge ends stay, joined by a straight.
function joinInnerCornersOnSide(sidePoints, { isClosed }) {
  let points = sidePoints.map((point) => ({ ...point }));
  // The original first element, to restore a closed side's orientation; a merge may replace it.
  const originalStart = points[0];
  let guard = points.length;

  while (guard-- > 0) {
    const pairIndex = findInnerCornerPair(points, isClosed);
    if (pairIndex === null) {
      break;
    }
    const merged = mergeInnerCornerPair(points, pairIndex, isClosed);
    if (!merged) {
      // No usable crossing: keep both ends and clear the arm labels so the pair is not revisited.
      const first = points[pairIndex];
      const second = points[(pairIndex + 1) % points.length];
      for (const point of [first, second]) {
        if (point._provenance) {
          point._provenance = { ...point._provenance, heldArm: point._provenance.arm };
          delete point._provenance.arm;
        }
      }
      continue;
    }
    points = merged;
  }

  for (const point of points) {
    if (point._provenance?.heldArm) {
      point._provenance.arm = point._provenance.heldArm;
      delete point._provenance.heldArm;
    }
  }

  if (isClosed && originalStart) {
    const startIndex = points.indexOf(originalStart);
    if (startIndex > 0) {
      points = [...points.slice(startIndex), ...points.slice(0, startIndex)];
    }
  }
  return points;
}

function findInnerCornerPair(points, isClosed) {
  const last = isClosed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    if (isInnerCornerPair(points[i], points[(i + 1) % points.length])) {
      return i;
    }
  }
  return null;
}

function pointsBetween(points, from, to) {
  const between = [];
  let cursor = (from + 1) % points.length;
  while (cursor !== to && between.length < points.length) {
    between.push(points[cursor]);
    cursor = (cursor + 1) % points.length;
  }
  return between;
}

function indexSpan(points, from, to) {
  const span = [from];
  let cursor = (from + 1) % points.length;
  while (span.length <= points.length) {
    span.push(cursor);
    if (cursor === to) {
      return span;
    }
    cursor = (cursor + 1) % points.length;
  }
  return span;
}

function mergeInnerCornerPair(points, pairIndex, isClosed) {
  const arrivingEnd = pairIndex;
  const leavingStart = (pairIndex + 1) % points.length;
  const prevOn = findPrevOnCurveIndex(points, arrivingEnd, isClosed);
  const nextOn = findNextOnCurveIndex(points, leavingStart, isClosed);
  if (prevOn === null || nextOn === null || prevOn === leavingStart) {
    return null;
  }

  const arrivingHandles = pointsBetween(points, prevOn, arrivingEnd);
  const leavingHandles = pointsBetween(points, leavingStart, nextOn);
  if (
    (arrivingHandles.length !== 0 && arrivingHandles.length !== 2) ||
    (leavingHandles.length !== 0 && leavingHandles.length !== 2)
  ) {
    return null;
  }

  const arriving = [points[prevOn], ...arrivingHandles, points[arrivingEnd]];
  const leaving = [points[leavingStart], ...leavingHandles, points[nextOn]];
  const crossings = cornerCurveCrossings(
    arriving.map((point) => ({ x: point.x, y: point.y })),
    leaving.map((point) => ({ x: point.x, y: point.y }))
  );
  if (crossings.length !== 1) {
    return null;
  }
  const { t1, t2, point: crossing } = crossings[0];

  // Corner properties (emission rounding, smoothness) carried to the merged point for corner rounding.
  const arrivingPoint = points[arrivingEnd];
  const crossingPoint = {
    x: Math.round(crossing.x),
    y: Math.round(crossing.y),
    smooth: arrivingPoint.smooth === true,
  };
  if (arrivingPoint.cornerDistance !== undefined) {
    crossingPoint.cornerDistance = arrivingPoint.cornerDistance;
  }
  if (arrivingPoint.cornerCurvature !== undefined) {
    crossingPoint.cornerCurvature = arrivingPoint.cornerCurvature;
  }
  const source = arrivingPoint._provenance;
  if (source) {
    const { arm: _arm, ...rest } = source;
    crossingPoint._provenance = { ...rest };
    // The cut shortens both curves; the pin is reproduced on the solved curve, so measuring the cut one would make the gizmo jump. See ribbon-model.js.
    if (arriving.length === 4) {
      crossingPoint._provenance.constructionSegmentIn = arriving.map((point) => ({
        x: point.x,
        y: point.y,
      }));
    }
    if (leaving.length === 4) {
      crossingPoint._provenance.constructionSegmentOut = leaving.map((point) => ({
        x: point.x,
        y: point.y,
      }));
    }
  }

  const cutArriving = cutCurveAt(arriving, t1, "left");
  const cutLeaving = cutCurveAt(leaving, t2, "right");

  const rewritten = [
    points[prevOn],
    ...cutArriving,
    crossingPoint,
    ...cutLeaving,
    points[nextOn],
  ];

  const span = indexSpan(points, prevOn, nextOn);
  const replaced = new Set(span);
  const kept = [];
  for (let i = 0; i < points.length; i++) {
    if (!replaced.has(i)) {
      kept.push(points[i]);
    }
  }
  if (span[0] <= span[span.length - 1]) {
    return [...points.slice(0, prevOn), ...rewritten, ...points.slice(nextOn + 1)];
  }
  // Wrapped across a closed side's end: starts after the span; the caller restores orientation.
  return [...rewritten, ...kept];
}

function cutCurveAt(curve, t, half) {
  if (curve.length !== 4) {
    return [];
  }
  const split = new Bezier(curve.map((point) => ({ x: point.x, y: point.y }))).split(t);
  const kept = (half === "left" ? split.left : split.right).points;
  // A straight stored as a cubic stays straight: handles stay on the new ends.
  if (
    vector.distance(curve[1], curve[0]) < 1e-9 &&
    vector.distance(curve[2], curve[3]) < 1e-9
  ) {
    return [
      {
        ...curve[1],
        x: Math.round(kept[0].x),
        y: Math.round(kept[0].y),
        type: "cubic",
      },
      {
        ...curve[2],
        x: Math.round(kept[3].x),
        y: Math.round(kept[3].y),
        type: "cubic",
      },
    ];
  }
  // Handle 1 keeps its address whichever end the cut came from, as in the round-cap split.
  return [1, 2].map((index) => {
    const anchor = index === 1 ? kept[0] : kept[3];
    const handle = {
      ...curve[index],
      x: Math.round(kept[index].x),
      y: Math.round(kept[index].y),
      type: "cubic",
    };
    // Restamp the axis: the cut changes the handle direction.
    const axis = vector.normalizeVector({
      x: kept[index].x - anchor.x,
      y: kept[index].y - anchor.y,
    });
    if (Number.isFinite(axis.x) && Number.isFinite(axis.y)) {
      handle._axis = { x: axis.x, y: axis.y };
    } else {
      delete handle._axis;
    }
    return handle;
  });
}

function armPoints(points, fromOnIndex, toOnIndex, isClosed) {
  const between = pointsBetween(points, fromOnIndex, toOnIndex);
  if (between.length !== 2 || !between[0].type || !between[1].type) {
    return null;
  }
  if (!isClosed && fromOnIndex > toOnIndex) {
    return null;
  }
  return [points[fromOnIndex], between[0], between[1], points[toOnIndex]];
}

// Bisection on arc length (monotonic in t). Null if the curve is shorter.
function parameterAtArcLength(curve, length) {
  const bezier = new Bezier(curve.map((point) => ({ x: point.x, y: point.y })));
  const total = bezier.length();
  if (!(total > 1e-6) || !(length > 0) || length >= total) {
    return null;
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2;
    if (bezier.split(0, middle).length() < length) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

// Trims `trim` off one end of a curved arm by cutting, not sliding (which would reshape it). Returns the travel direction at the cut.
function trimCurvedArm(arm, trim, atEnd) {
  const given = parameterAtArcLength(atEnd ? [...arm].reverse() : arm, trim);
  if (given === null) {
    return null;
  }
  const bezier = new Bezier(arm.map((point) => ({ x: point.x, y: point.y })));
  const kept = (atEnd ? bezier.split(0, 1 - given) : bezier.split(given, 1)).points;
  const cutIndex = atEnd ? 3 : 0;
  const handleAtCut = atEnd ? 2 : 1;
  // Only the handles change; the far on-curve and the shared corner stay.
  for (const index of [1, 2]) {
    arm[index].x = kept[index].x;
    arm[index].y = kept[index].y;
    const anchor = kept[index === 1 ? 0 : 3];
    const axis = vector.normalizeVector({
      x: kept[index].x - anchor.x,
      y: kept[index].y - anchor.y,
    });
    if (Number.isFinite(axis.x) && Number.isFinite(axis.y)) {
      arm[index]._axis = { x: axis.x, y: axis.y };
    } else {
      delete arm[index]._axis;
    }
  }
  const travel = vector.normalizeVector({
    x: kept[cutIndex].x - kept[handleAtCut].x,
    y: kept[cutIndex].y - kept[handleAtCut].y,
  });
  if (!Number.isFinite(travel.x) || !Number.isFinite(travel.y)) {
    return null;
  }
  return { point: { x: kept[cutIndex].x, y: kept[cutIndex].y }, travel };
}

function roundSharpCornersOnSide(sidePoints, { isClosed }) {
  const points = sidePoints.map((point) => ({ ...point }));
  if (points.length < 3) {
    return points;
  }

  const cornerInfos = new Map();
  const onCurvePoints = [];

  for (let i = 0; i < points.length; i++) {
    const corner = points[i];
    if (!corner || corner.type) {
      continue;
    }
    onCurvePoints.push(corner);
    if (corner.smooth) {
      continue;
    }

    const cornerDistance = corner.cornerDistance;
    if (!Number.isFinite(cornerDistance) || cornerDistance <= 0) {
      continue;
    }
    const cornerCurvature = Number.isFinite(corner.cornerCurvature)
      ? corner.cornerCurvature
      : DEFAULT_CORNER_CURVATURE;

    const prevOnIndex = findPrevOnCurveIndex(points, i, isClosed);
    const nextOnIndex = findNextOnCurveIndex(points, i, isClosed);
    if (prevOnIndex === null || nextOnIndex === null) {
      continue;
    }

    const prevNeighborIndex = getPrevIndex(points, i, isClosed);
    const nextNeighborIndex = getNextIndex(points, i, isClosed);
    const prevHandleIndex =
      prevNeighborIndex !== null && points[prevNeighborIndex]?.type
        ? prevNeighborIndex
        : null;
    const nextHandleIndex =
      nextNeighborIndex !== null && points[nextNeighborIndex]?.type
        ? nextNeighborIndex
        : null;

    const prevReference =
      prevHandleIndex !== null ? points[prevHandleIndex] : points[prevOnIndex];
    const nextReference =
      nextHandleIndex !== null ? points[nextHandleIndex] : points[nextOnIndex];
    if (!prevReference || !nextReference) {
      continue;
    }

    const dirInAway = vector.normalizeVector(vector.subVectors(prevReference, corner));
    const dirOutAway = vector.normalizeVector(vector.subVectors(nextReference, corner));
    if (
      !Number.isFinite(dirInAway.x) ||
      !Number.isFinite(dirInAway.y) ||
      !Number.isFinite(dirOutAway.x) ||
      !Number.isFinite(dirOutAway.y)
    ) {
      continue;
    }

    const betaCos = Math.min(Math.max(vector.dotVector(dirInAway, dirOutAway), -1), 1);
    const beta = Math.acos(betaCos);
    if (!(beta > 1e-4 && beta < Math.PI - 1e-4)) {
      continue;
    }
    // Max trim per arm: to the neighbouring on-curve, and short of a curved arm's handle (past it the curve inverts).
    let maxTrimIn = vector.distance(corner, points[prevOnIndex]);
    let maxTrimOut = vector.distance(corner, points[nextOnIndex]);

    if (prevHandleIndex !== null) {
      maxTrimIn = Math.min(
        maxTrimIn,
        vector.distance(corner, points[prevHandleIndex]) * MAX_HANDLE_TRIM_RATIO
      );
    }
    if (nextHandleIndex !== null) {
      maxTrimOut = Math.min(
        maxTrimOut,
        vector.distance(corner, points[nextHandleIndex]) * MAX_HANDLE_TRIM_RATIO
      );
    }

    const trimIn = Math.min(cornerDistance, maxTrimIn);
    const trimOut = Math.min(cornerDistance, maxTrimOut);
    if (!Number.isFinite(trimIn) || !Number.isFinite(trimOut)) {
      continue;
    }
    if (!(trimIn > 0) || !(trimOut > 0)) {
      continue;
    }

    cornerInfos.set(corner, {
      trimIn,
      trimOut,
      dirInAway,
      dirOutAway,
      curvature: cornerCurvature,
      prevHandlePoint: prevHandleIndex !== null ? points[prevHandleIndex] : null,
      nextHandlePoint: nextHandleIndex !== null ? points[nextHandleIndex] : null,
      // Curved arms are cut, so keep references to the whole cubic: two corners can share a segment and the second must cut what the first left.
      arrivingArm:
        prevHandleIndex !== null ? armPoints(points, prevOnIndex, i, isClosed) : null,
      leavingArm:
        nextHandleIndex !== null ? armPoints(points, i, nextOnIndex, isClosed) : null,
    });
  }

  if (cornerInfos.size > 1 && onCurvePoints.length > 1) {
    const limitSegmentTrims = (pointA, pointB) => {
      const infoA = cornerInfos.get(pointA);
      const infoB = cornerInfos.get(pointB);
      if (!infoA || !infoB) {
        return;
      }
      const minGap = 0;
      const dx = pointB.x - pointA.x;
      const dy = pointB.y - pointA.y;
      const segLen = Math.hypot(dx, dy);
      if (segLen < 1e-6) {
        infoA.trim = 0;
        infoB.trim = 0;
        return;
      }

      const ux = dx / segLen;
      const uy = dy / segLen;
      const inter = vector.intersect(
        pointA,
        { x: pointA.x + infoA.dirOutAway.x, y: pointA.y + infoA.dirOutAway.y },
        pointB,
        { x: pointB.x + infoB.dirInAway.x, y: pointB.y + infoB.dirInAway.y }
      );
      if (
        inter &&
        Number.isFinite(inter.t1) &&
        Number.isFinite(inter.t2) &&
        inter.t1 >= 0 &&
        inter.t2 >= 0 &&
        inter.t1 <= infoA.trimOut + 1e-6 &&
        inter.t2 <= infoB.trimIn + 1e-6
      ) {
        infoA.trimOut = inter.t1;
        infoB.trimIn = inter.t2;
        return;
      }

      const kA = Math.max(0, infoA.dirOutAway.x * ux + infoA.dirOutAway.y * uy);
      const kB = Math.max(0, -infoB.dirInAway.x * ux - infoB.dirInAway.y * uy);
      if (!(kA > 0 || kB > 0)) {
        return;
      }

      const budget = Math.max(segLen - minGap, 0);
      const consA = kA * infoA.trimOut;
      const consB = kB * infoB.trimIn;
      const sum = consA + consB;
      if (sum <= budget) {
        return;
      }

      const scale = sum > 0 ? budget / sum : 0;
      infoA.trimOut *= scale;
      infoB.trimIn *= scale;
    };

    for (let i = 0; i < onCurvePoints.length - 1; i++) {
      limitSegmentTrims(onCurvePoints[i], onCurvePoints[i + 1]);
    }
    if (isClosed && onCurvePoints.length > 2) {
      limitSegmentTrims(onCurvePoints[onCurvePoints.length - 1], onCurvePoints[0]);
    }
  }

  let i = 0;
  while (i < points.length) {
    const corner = points[i];
    const cornerInfo = cornerInfos.get(corner);
    if (!cornerInfo) {
      i++;
      continue;
    }

    const trimIn = cornerInfo.trimIn;
    const trimOut = cornerInfo.trimOut;
    if (
      !Number.isFinite(trimIn) ||
      !Number.isFinite(trimOut) ||
      trimIn < 0 ||
      trimOut < 0
    ) {
      i++;
      continue;
    }

    // Straight arms step exactly; curved arms are cut and the arc leaves along the cut's tangent, not the chord.
    const arrivingCut = cornerInfo.arrivingArm
      ? trimCurvedArm(cornerInfo.arrivingArm, trimIn, true)
      : null;
    const leavingCut = cornerInfo.leavingArm
      ? trimCurvedArm(cornerInfo.leavingArm, trimOut, false)
      : null;
    if (
      (cornerInfo.arrivingArm && !arrivingCut) ||
      (cornerInfo.leavingArm && !leavingCut)
    ) {
      i++;
      continue;
    }

    const startPoint = {
      x: arrivingCut ? arrivingCut.point.x : corner.x + cornerInfo.dirInAway.x * trimIn,
      y: arrivingCut ? arrivingCut.point.y : corner.y + cornerInfo.dirInAway.y * trimIn,
      smooth: true,
    };
    const endPoint = {
      x: leavingCut ? leavingCut.point.x : corner.x + cornerInfo.dirOutAway.x * trimOut,
      y: leavingCut ? leavingCut.point.y : corner.y + cornerInfo.dirOutAway.y * trimOut,
      smooth: true,
    };

    const startTangent = arrivingCut
      ? arrivingCut.travel
      : {
          x: -cornerInfo.dirInAway.x,
          y: -cornerInfo.dirInAway.y,
        };
    const endTangent = leavingCut
      ? { x: -leavingCut.travel.x, y: -leavingCut.travel.y }
      : {
          x: cornerInfo.dirOutAway.x,
          y: cornerInfo.dirOutAway.y,
        };
    // Tension: 0 keeps handles on their on-curves (chamfer), 1 carries both to the corner. Zero-length handles are intentional.
    const chord = vector.distance(startPoint, endPoint);
    const handleLengths =
      chord > 1e-3
        ? computeTunniHandleLengths(
            startPoint,
            startTangent,
            endPoint,
            { x: -endTangent.x, y: -endTangent.y },
            cornerInfo.curvature
          )
        : { startLen: 0, endLen: 0 };

    const handleIn = {
      x: startPoint.x + startTangent.x * handleLengths.startLen,
      y: startPoint.y + startTangent.y * handleLengths.startLen,
      type: "cubic",
    };
    const handleOut = {
      x: endPoint.x - endTangent.x * handleLengths.endLen,
      y: endPoint.y - endTangent.y * handleLengths.endLen,
      type: "cubic",
    };

    const deltaIn = {
      x: startPoint.x - corner.x,
      y: startPoint.y - corner.y,
    };
    const deltaOut = {
      x: endPoint.x - corner.x,
      y: endPoint.y - corner.y,
    };

    // Only the straight step carries the neighbouring handle; a cut arm's handles are already rewritten.
    if (cornerInfo.prevHandlePoint && !arrivingCut) {
      cornerInfo.prevHandlePoint.x += deltaIn.x;
      cornerInfo.prevHandlePoint.y += deltaIn.y;
    }
    if (cornerInfo.nextHandlePoint && !leavingCut) {
      cornerInfo.nextHandlePoint.x += deltaOut.x;
      cornerInfo.nextHandlePoint.y += deltaOut.y;
    }

    points.splice(i, 1, startPoint, handleIn, handleOut, endPoint);
    i += 4;
  }

  return points;
}

// The side lying on the centerline, or null for two-sided. Inverted naming: 'left' puts the width on the left, so the right edge is on the centerline.
export function collapsedSideForSingleSided(mode) {
  return mode === "left" ? "right" : mode === "right" ? "left" : null;
}

// Signed offset from the two-sided centerline along the left normal, using the coupled half-width.
function centerlineOffsetForSingleSided(contour, point, mode) {
  const collapsed = collapsedSideForSingleSided(mode);
  if (!collapsed) {
    return 0;
  }
  const distance = getEffectiveEdgePointHalfWidth(contour, point, collapsed);
  return collapsed === "right" ? -distance : distance;
}

// Adjustments shaping one side. When that edge becomes the centerline its geometry already includes them, so they are cleared.
function clearGeneratedAdjustmentsOnSide(point, side) {
  point.nudge = { ...point.nudge, [side]: 0 };
  point.handleNudge = { ...point.handleNudge, [side]: 0 };
  point.segmentCurvature = { ...point.segmentCurvature, [side]: null };
  const handleOffsets = { ...point.handleOffsets };
  delete handleOffsets[`${side}In`];
  delete handleOffsets[`${side}Out`];
  point.handleOffsets = handleOffsets;
}

// The collapsing side's emitted on-curves and handles per ribbon point. Corners with an on-curve per arm are skipped and use the plain offset.
function collectSolvedSidePoints(contour, side, generationOptions) {
  // Needs the generator's input form (flattened widths, provenance ids).
  const [generatorContour] = canonicalToGeneratorInput({
    contours: [contour],
  }).contours;
  const solved = solveRibbonContourSides(generatorContour, generationOptions);
  if (!solved) {
    return null;
  }
  const emitted = side === "left" ? solved.leftSide : solved.rightSide;
  const byRibbonPoint = new Map();
  const armed = new Set();
  for (const point of emitted) {
    const provenance = point?._provenance;
    if (!provenance || provenance.side !== side) {
      continue;
    }
    const id = provenance.ribbonPointId;
    const entry = byRibbonPoint.get(id) || {};
    if (provenance.role === "onCurve") {
      if (provenance.arm || entry.onCurve) {
        armed.add(id);
      }
      entry.onCurve = point;
    } else if (provenance.role === "in" || provenance.role === "out") {
      entry[provenance.role] = point;
    }
    byRibbonPoint.set(id, entry);
  }
  for (const id of armed) {
    byRibbonPoint.delete(id);
  }
  return byRibbonPoint;
}

// Moves the centerline so the letter stays put when the side mode changes; widths are unchanged.
// With keepForm the centerline lands on the drawn edge and its adjustments are cleared. Returns whether anything moved.
export function moveCenterlineForSingleSidedChange(
  originalContour,
  workingContour,
  targetMode,
  { respectChanges = false, round = Math.round, generationOptions = {} } = {}
) {
  const currentMode = originalContour?.singleSided ?? null;
  const nextMode = targetMode ?? null;
  if (currentMode === nextMode) {
    return false;
  }

  const offsets = new Map();
  originalContour.points.forEach((point, pointIndex) => {
    if (point.type) {
      return;
    }
    const distance =
      centerlineOffsetForSingleSided(originalContour, point, nextMode) -
      centerlineOffsetForSingleSided(originalContour, point, currentMode);
    if (distance) {
      offsets.set(pointIndex, distance);
    }
  });
  if (!offsets.size) {
    return false;
  }

  const moved = offsetContourAlongNormals(
    originalContour.points,
    originalContour.closed === true,
    offsets,
    workingContour.points,
    {
      round,
      rebuildHandles: true,
      // Corner edges meet beyond a half-width, so the centerline reaches the corner.
      offsetCorners: true,
      normalAt: (pointIndex) =>
        calculateNormalAtRibbonPoint(originalContour, pointIndex),
    }
  );

  const collapsingSide = collapsedSideForSingleSided(nextMode);
  if (!respectChanges || !collapsingSide) {
    return moved;
  }

  // Where the drawn edge differs from the solved one, the drawn one wins.
  const solved = collectSolvedSidePoints(
    originalContour,
    collapsingSide,
    generationOptions
  );
  if (!solved?.size) {
    return moved;
  }
  const points = originalContour.points;
  const isClosed = originalContour.closed === true;
  const step = (index, delta) => {
    const next = index + delta;
    if (next >= 0 && next < points.length) {
      return next;
    }
    return isClosed ? (next + points.length) % points.length : -1;
  };
  let changed = moved;
  points.forEach((point, pointIndex) => {
    if (point.type) {
      return;
    }
    const entry = solved.get(point.id);
    const workingPoint = workingContour.points[pointIndex];
    if (!entry?.onCurve || !workingPoint) {
      return;
    }
    workingPoint.x = round(entry.onCurve.x);
    workingPoint.y = round(entry.onCurve.y);
    for (const [role, delta] of [
      ["in", -1],
      ["out", 1],
    ]) {
      const handle = entry[role];
      const handleIndex = step(pointIndex, delta);
      const workingHandle =
        handleIndex >= 0 ? workingContour.points[handleIndex] : null;
      if (handle && workingHandle?.type) {
        workingHandle.x = round(handle.x);
        workingHandle.y = round(handle.y);
      }
    }
    clearGeneratedAdjustmentsOnSide(workingPoint, collapsingSide);
    changed = true;
  });
  return changed;
}

// Solves the stroke's two edges only (no inner-corner join, rounding, caps or assembly): one on-curve per ribbon point.
// Null if too short. generateOutlineFromRibbonContour builds on this.
export function solveRibbonContourSides(ribbonContour, options = {}) {
  const {
    points,
    isClosed,
    defaultWidth = DEFAULT_WIDTH,
    capStyle = "butt",
    singleSided = false,
    singleSidedDirection = "left",
  } = ribbonContour;

  if (points.length < 2) {
    return null;
  }

  const segments = buildSegmentsFromPoints(points, isClosed);

  if (segments.length === 0) {
    return null;
  }

  const leftSide = [];
  const rightSide = [];

  const coupled = coupledHalfWidths(segments, isClosed, defaultWidth, capStyle);
  const firstOnCurvePoint = segments[0].startPoint;
  const lastOnCurvePoint = segments[segments.length - 1].endPoint;
  const startCapStyle = normalizeCapStyle(firstOnCurvePoint.capStyle ?? capStyle);
  const endCapStyle = normalizeCapStyle(lastOnCurvePoint.capStyle ?? capStyle);
  const authoredKeys = collectSerifAuthoredHandles(
    segments,
    isClosed,
    startCapStyle,
    endCapStyle
  );
  // Pins on serif terminal segments, applied to the emitted piece instead of the solve.
  const serifPins = new Map();
  if (authoredKeys.size) {
    for (const segment of segments) {
      const owner = segment.startPoint;
      if (owner?.id === undefined) continue;
      if (Number.isFinite(owner.leftSegmentCurvature))
        serifPins.set(`${owner.id}/left`, owner.leftSegmentCurvature);
      if (Number.isFinite(owner.rightSegmentCurvature))
        serifPins.set(`${owner.id}/right`, owner.rightSegmentCurvature);
    }
  }
  const resolveHalfWidth = (point, side) =>
    coupled.get(point)?.[side] ?? getPointHalfWidth(point, defaultWidth, side);

  // All widths first: an on-curve's rate reads both neighbouring segments.
  const sideWidths = segments.map((segment) => {
    // Tied edge points take the shared value, so every segment places them alike.
    let startLeftHalfWidth = resolveHalfWidth(segment.startPoint, "left");
    let startRightHalfWidth = resolveHalfWidth(segment.startPoint, "right");
    let endLeftHalfWidth = resolveHalfWidth(segment.endPoint, "left");
    let endRightHalfWidth = resolveHalfWidth(segment.endPoint, "right");

    if (singleSided) {
      const startTotal = startLeftHalfWidth + startRightHalfWidth;
      const endTotal = endLeftHalfWidth + endRightHalfWidth;

      if (singleSidedDirection === "left") {
        startLeftHalfWidth = startTotal;
        startRightHalfWidth = 0;
        endLeftHalfWidth = endTotal;
        endRightHalfWidth = 0;
      } else {
        startLeftHalfWidth = 0;
        startRightHalfWidth = startTotal;
        endLeftHalfWidth = 0;
        endRightHalfWidth = endTotal;
      }
    }
    return {
      start: { left: startLeftHalfWidth, right: startRightHalfWidth },
      end: { left: endLeftHalfWidth, right: endRightHalfWidth },
    };
  });
  const edgeRates = segmentEdgeRates(segments, sideWidths, isClosed);
  smoothPointSlides(segments, sideWidths, edgeRates, isClosed, {
    start: normalizeCapStyle(segments[0].startPoint.capStyle ?? capStyle),
    end: normalizeCapStyle(segments[segments.length - 1].endPoint.capStyle ?? capStyle),
  });
  // Off: terminal handles keep the ribbon's angle; slides and hand turns stay.
  if (options.terminalAutoTurn === false && !isClosed) {
    for (const side of ["left", "right"]) {
      edgeRates[0][side].start.turns = false;
      edgeRates[segments.length - 1][side].end.turns = false;
    }
  }

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const prevSegment =
      isClosed || i > 0 ? segments[(i - 1 + segments.length) % segments.length] : null;
    const nextSegment =
      isClosed || i < segments.length - 1 ? segments[(i + 1) % segments.length] : null;

    const isFirstSegment = i === 0;
    const isLastSegment = i === segments.length - 1;
    const { left: startLeftHalfWidth, right: startRightHalfWidth } =
      sideWidths[i].start;
    const { left: endLeftHalfWidth, right: endRightHalfWidth } = sideWidths[i].end;

    const offsetPoints = generateOffsetPointsForSegment(
      segment,
      prevSegment,
      nextSegment,
      defaultWidth,
      isFirstSegment,
      isLastSegment,
      isClosed,
      capStyle,
      startLeftHalfWidth,
      startRightHalfWidth,
      endLeftHalfWidth,
      endRightHalfWidth,
      {
        contourIndex: options.contourIndex ?? null,
        segmentIndex: i,
      },
      singleSided,
      singleSidedDirection,
      authoredKeys,
      edgeRates[i]
    );

    leftSide.push(...offsetPoints.left);
    rightSide.push(...offsetPoints.right);
  }

  return {
    segments,
    leftSide,
    rightSide,
    authoredKeys,
    serifPins,
    resolveHalfWidth,
    firstOnCurvePoint,
    lastOnCurvePoint,
    startCapStyle,
    endCapStyle,
  };
}

export function generateOutlineFromRibbonContour(ribbonContour, options = {}) {
  const {
    isClosed,
    defaultWidth = DEFAULT_WIDTH,
    capStyle = "butt",
    reversed = false,
    singleSided = false,
    singleSidedDirection = "left",
  } = ribbonContour;

  const solved = solveRibbonContourSides(ribbonContour, options);
  if (!solved) {
    return [];
  }
  const {
    segments,
    leftSide,
    rightSide,
    authoredKeys,
    serifPins,
    resolveHalfWidth,
    firstOnCurvePoint,
    lastOnCurvePoint,
    startCapStyle,
    endCapStyle,
  } = solved;

  const joinedLeftSide = joinInnerCornersOnSide(leftSide, { isClosed });
  const joinedRightSide = joinInnerCornersOnSide(rightSide, { isClosed });

  let roundedLeftSide = roundSharpCornersOnSide(joinedLeftSide, { isClosed });
  let roundedRightSide = roundSharpCornersOnSide(joinedRightSide, { isClosed });

  if (isClosed) {
    // Closed ribbon: outer contour counter-clockwise, inner reversed.
    const reversedRight = [...roundedRightSide].reverse();

    const leftContourPoints = enforceSmoothColinearity(
      stripCornerRoundMetadata(roundedLeftSide),
      true,
      {
        includeLinearNeighborCases: true,
        maxHandleRotationDeg: 60,
      }
    );
    const rightContourPoints = enforceSmoothColinearity(
      stripCornerRoundMetadata(reversedRight),
      true,
      {
        includeLinearNeighborCases: true,
        maxHandleRotationDeg: 60,
      }
    );

    let contours = [
      { points: leftContourPoints, isClosed: true },
      { points: rightContourPoints, isClosed: true },
    ];

    if (reversed) {
      contours = contours.map((c) => reverseContour(c));
    }

    return contours;
  } else {
    // Same resolver as edge points, so a tied endpoint's cap matches its stroke.
    let startCapLeftHW = resolveHalfWidth(firstOnCurvePoint, "left");
    let startCapRightHW = resolveHalfWidth(firstOnCurvePoint, "right");
    let endCapLeftHW = resolveHalfWidth(lastOnCurvePoint, "left");
    let endCapRightHW = resolveHalfWidth(lastOnCurvePoint, "right");

    if (singleSided) {
      const startTotal = startCapLeftHW + startCapRightHW;
      const endTotal = endCapLeftHW + endCapRightHW;

      if (singleSidedDirection === "left") {
        startCapLeftHW = startTotal;
        startCapRightHW = 0;
        endCapLeftHW = endTotal;
        endCapRightHW = 0;
      } else {
        startCapLeftHW = 0;
        startCapRightHW = startTotal;
        endCapLeftHW = 0;
        endCapRightHW = endTotal;
      }
    }

    const startIsRound = startCapStyle === "round";
    const endIsRound = endCapStyle === "round";
    const startIsSharp = startCapStyle === "sharp";
    const endIsSharp = endCapStyle === "sharp";
    const startIsDrop = startCapStyle === "drop";
    const endIsDrop = endCapStyle === "drop";
    const startIsSerif = startCapStyle === "serif";
    const endIsSerif = endCapStyle === "serif";

    let startCap = [];
    let endCap = [];

    if (startIsRound) {
      const startTangent = getSegmentTangent(segments[0], "start");
      const leftStart = getFirstOnCurvePoint(roundedLeftSide);
      const rightStart = getFirstOnCurvePoint(roundedRightSide);
      if (leftStart && rightStart) {
        const capWidth = startCapLeftHW + startCapRightHW;
        const capRadiusRatio =
          firstOnCurvePoint.capRadiusRatio ??
          ribbonContour.capRadiusRatio ??
          DEFAULT_CAP_RADIUS_RATIO;
        const capTension =
          firstOnCurvePoint.capTension ??
          ribbonContour.capTension ??
          DEFAULT_CAP_TENSION;
        const frame = getRoundCapFrame({
          endpointTangent: startTangent,
          capRadiusRatio,
          capWidth,
          position: "start",
        });
        const rightNext = getNextOnCurvePoint(roundedRightSide, 0);
        const leftNext = getNextOnCurvePoint(roundedLeftSide, 0);
        const rightChordDirection = rightNext
          ? vector.normalizeVector(vector.subVectors(rightStart, rightNext))
          : frame.capTangent;
        const leftChordDirection = leftNext
          ? vector.normalizeVector(vector.subVectors(leftStart, leftNext))
          : frame.capTangent;
        const rightSplit = splitTerminalSideForRoundCap(
          roundedRightSide,
          "start",
          frame.trimDistance,
          {
            endpointTangent: frame.capTangent,
            chordDirection: rightChordDirection,
            capTangent: frame.capTangent,
          }
        );
        const leftSplit = splitTerminalSideForRoundCap(
          roundedLeftSide,
          "start",
          frame.trimDistance,
          {
            endpointTangent: frame.capTangent,
            chordDirection: leftChordDirection,
            capTangent: frame.capTangent,
          }
        );
        if (rightSplit && leftSplit) {
          roundedRightSide = trimSideForRoundCapEmission(
            rightSplit.sidePoints,
            "start",
            rightSplit.referenceEndpointIndex
          );
          roundedLeftSide = trimSideForRoundCapEmission(
            leftSplit.sidePoints,
            "start",
            leftSplit.referenceEndpointIndex
          );
          const builtStartCap = buildRoundCapGeometry({
            position: "start",
            insertedLeft: leftSplit.insertedPoint,
            insertedRight: rightSplit.insertedPoint,
            leftTangentToEndpoint: leftSplit.tangentToEndpoint,
            rightTangentToEndpoint: rightSplit.tangentToEndpoint,
            referenceLeft: leftSplit.referenceEndpoint,
            referenceRight: rightSplit.referenceEndpoint,
            capTangent: frame.capTangent,
            capTension,
            radiusFactor: frame.radiusFactor,
            capWidth,
            preserveCoincidentMaxRadiusEndpoints: true,
            debugContext: {
              contourIndex: options.contourIndex ?? null,
              segmentIndex: 0,
              side: "cap",
              capPosition: "start",
            },
          });
          startCap = builtStartCap.capPoints;
        }
      }
    } else if (startIsSharp) {
      const startAngle =
        firstOnCurvePoint.capAngle ?? ribbonContour.capAngle ?? DEFAULT_CAP_ANGLE;
      const startDistance =
        firstOnCurvePoint.capDistance ?? ribbonContour.capDistance ?? 0;
      const clampedAngle = Math.min(
        Math.max(startAngle, -MAX_CAP_ANGLE),
        MAX_CAP_ANGLE
      );
      const startTangent = getSegmentTangent(segments[0], "start");
      const capTangent = { x: -startTangent.x, y: -startTangent.y };
      const capWidth = startCapLeftHW + startCapRightHW;
      const delta = Math.tan((Math.abs(clampedAngle) * Math.PI) / 180) * capWidth;
      const hasAngle = Math.abs(clampedAngle) > 0.001;
      const hasDistance = startDistance > 0.001;
      const tilt = sharpCapTilt(clampedAngle, startCapLeftHW, startCapRightHW, delta);
      const moveLeft = tilt.moveLeft;

      const leftStart = getFirstOnCurvePoint(roundedLeftSide);
      const rightStart = getFirstOnCurvePoint(roundedRightSide);
      const leftHandleDir = getSideHandleDirection(roundedLeftSide, "start");
      const rightHandleDir = getSideHandleDirection(roundedRightSide, "start");
      const addLeft = hasDistance || (hasAngle && moveLeft);
      const addRight = hasDistance || (hasAngle && !moveLeft);
      const leftDelta = hasAngle && moveLeft ? tilt.delta : 0;
      const rightDelta = hasAngle && !moveLeft ? tilt.delta : 0;
      if (addLeft) {
        const leftExtra = createSharpCapPoint(
          leftStart,
          leftHandleDir,
          capTangent,
          hasDistance ? startDistance : 0,
          leftDelta
        );
        attachSharpCapPoint(roundedLeftSide, "start", leftExtra);
      }
      if (addRight) {
        const rightExtra = createSharpCapPoint(
          rightStart,
          rightHandleDir,
          capTangent,
          hasDistance ? startDistance : 0,
          rightDelta
        );
        attachSharpCapPoint(roundedRightSide, "start", rightExtra);
      }
    } else if (startIsDrop) {
      const startTangent = getSegmentTangent(segments[0], "start");
      const drop = buildDropCap({
        position: "start",
        outerSide: resolveDropCapOuterSide(
          segments[0],
          firstOnCurvePoint,
          ribbonContour,
          startCapLeftHW,
          startCapRightHW
        ),
        endpoint: firstOnCurvePoint,
        outwardTangent: { x: -startTangent.x, y: -startTangent.y },
        leftSide: roundedLeftSide,
        rightSide: roundedRightSide,
        capWidth: startCapLeftHW + startCapRightHW,
        capBallRatio:
          firstOnCurvePoint.capBallRatio ??
          ribbonContour.capBallRatio ??
          DEFAULT_CAP_BALL_RATIO,
        capBallShape:
          firstOnCurvePoint.capBallShape ??
          ribbonContour.capBallShape ??
          DEFAULT_CAP_BALL_SHAPE,
        capBallEasing: firstOnCurvePoint.capBallEasing ?? DEFAULT_CAP_BALL_EASING,
        capBallEaseCurvature: firstOnCurvePoint.capBallEaseCurvature,
        capBallEdits: firstOnCurvePoint.capBallEdits,
        preview: options.bulbPreview,
      });
      if (drop) {
        roundedLeftSide = drop.leftSide;
        roundedRightSide = drop.rightSide;
        startCap = drop.capPoints;
      }
    } else if (startIsSerif) {
      const startTangent = getSegmentTangent(segments[0], "start");
      const serifCap = buildSerifCap({
        position: "start",
        endpoint: firstOnCurvePoint,
        tangent: { x: -startTangent.x, y: -startTangent.y },
        continuation: vector.subVectors(segments[0].endPoint, firstOnCurvePoint),
        normal: getEffectiveNormal(
          firstOnCurvePoint,
          vector.rotateVector90CW(startTangent)
        ),
        leftSide: roundedLeftSide,
        rightSide: roundedRightSide,
        leftHalfWidth: startCapLeftHW,
        rightHalfWidth: startCapRightHW,
        pointSerif: firstOnCurvePoint.serif,
        ownerPoint: firstOnCurvePoint,
        serifUnitsMode: options.serifUnitsMode,
        simplifyEasing: options.simplifyEasing,
      });
      if (serifCap) {
        roundedLeftSide = serifCap.leftSide;
        roundedRightSide = serifCap.rightSide;
        startCap = serifCap.capPoints;
      }
    } else {
      startCap = generateCap(
        firstOnCurvePoint,
        segments[0],
        defaultWidth,
        startCapStyle,
        "start",
        startCapLeftHW,
        startCapRightHW
      );
    }

    if (endIsRound) {
      const endTangent = getSegmentTangent(segments[segments.length - 1], "end");
      const leftEnd = getLastOnCurvePoint(roundedLeftSide);
      const rightEnd = getLastOnCurvePoint(roundedRightSide);
      if (leftEnd && rightEnd) {
        const capWidth = endCapLeftHW + endCapRightHW;
        const capRadiusRatio =
          lastOnCurvePoint.capRadiusRatio ??
          ribbonContour.capRadiusRatio ??
          DEFAULT_CAP_RADIUS_RATIO;
        const capTension =
          lastOnCurvePoint.capTension ??
          ribbonContour.capTension ??
          DEFAULT_CAP_TENSION;
        const frame = getRoundCapFrame({
          endpointTangent: endTangent,
          capRadiusRatio,
          capWidth,
          position: "end",
        });
        const leftPrev = getPreviousOnCurvePoint(
          roundedLeftSide,
          roundedLeftSide.length - 1
        );
        const rightPrev = getPreviousOnCurvePoint(
          roundedRightSide,
          roundedRightSide.length - 1
        );
        const leftChordDirection = leftPrev
          ? vector.normalizeVector(vector.subVectors(leftEnd, leftPrev))
          : frame.capTangent;
        const rightChordDirection = rightPrev
          ? vector.normalizeVector(vector.subVectors(rightEnd, rightPrev))
          : frame.capTangent;
        const leftSplit = splitTerminalSideForRoundCap(
          roundedLeftSide,
          "end",
          frame.trimDistance,
          {
            endpointTangent: frame.capTangent,
            chordDirection: leftChordDirection,
            capTangent: frame.capTangent,
          }
        );
        const rightSplit = splitTerminalSideForRoundCap(
          roundedRightSide,
          "end",
          frame.trimDistance,
          {
            endpointTangent: frame.capTangent,
            chordDirection: rightChordDirection,
            capTangent: frame.capTangent,
          }
        );
        if (leftSplit && rightSplit) {
          roundedLeftSide = trimSideForRoundCapEmission(
            leftSplit.sidePoints,
            "end",
            leftSplit.referenceEndpointIndex
          );
          roundedRightSide = trimSideForRoundCapEmission(
            rightSplit.sidePoints,
            "end",
            rightSplit.referenceEndpointIndex
          );
          const builtEndCap = buildRoundCapGeometry({
            position: "end",
            insertedLeft: leftSplit.insertedPoint,
            insertedRight: rightSplit.insertedPoint,
            leftTangentToEndpoint: leftSplit.tangentToEndpoint,
            rightTangentToEndpoint: rightSplit.tangentToEndpoint,
            referenceLeft: leftSplit.referenceEndpoint,
            referenceRight: rightSplit.referenceEndpoint,
            capTangent: frame.capTangent,
            capTension,
            radiusFactor: frame.radiusFactor,
            capWidth,
            preserveCoincidentMaxRadiusEndpoints: true,
            debugContext: {
              contourIndex: options.contourIndex ?? null,
              segmentIndex: segments.length - 1,
              side: "cap",
              capPosition: "end",
            },
          });
          endCap = builtEndCap.capPoints;
        }
      }
    } else if (endIsSharp) {
      const endAngle =
        lastOnCurvePoint.capAngle ?? ribbonContour.capAngle ?? DEFAULT_CAP_ANGLE;
      const endDistance =
        lastOnCurvePoint.capDistance ?? ribbonContour.capDistance ?? 0;
      const clampedAngle = Math.min(Math.max(endAngle, -MAX_CAP_ANGLE), MAX_CAP_ANGLE);
      const endTangent = getSegmentTangent(segments[segments.length - 1], "end");
      const capTangent = endTangent;
      const capWidth = endCapLeftHW + endCapRightHW;
      const delta = Math.tan((Math.abs(clampedAngle) * Math.PI) / 180) * capWidth;
      const hasAngle = Math.abs(clampedAngle) > 0.001;
      const hasDistance = endDistance > 0.001;
      const tilt = sharpCapTilt(clampedAngle, endCapLeftHW, endCapRightHW, delta);
      const moveLeft = tilt.moveLeft;

      const leftEnd = getLastOnCurvePoint(roundedLeftSide);
      const rightEnd = getLastOnCurvePoint(roundedRightSide);
      const leftHandleDir = getSideHandleDirection(roundedLeftSide, "end");
      const rightHandleDir = getSideHandleDirection(roundedRightSide, "end");
      const addLeft = hasDistance || (hasAngle && moveLeft);
      const addRight = hasDistance || (hasAngle && !moveLeft);
      const leftDelta = hasAngle && moveLeft ? tilt.delta : 0;
      const rightDelta = hasAngle && !moveLeft ? tilt.delta : 0;
      if (addLeft) {
        const leftExtra = createSharpCapPoint(
          leftEnd,
          leftHandleDir,
          capTangent,
          hasDistance ? endDistance : 0,
          leftDelta
        );
        attachSharpCapPoint(roundedLeftSide, "end", leftExtra);
      }
      if (addRight) {
        const rightExtra = createSharpCapPoint(
          rightEnd,
          rightHandleDir,
          capTangent,
          hasDistance ? endDistance : 0,
          rightDelta
        );
        attachSharpCapPoint(roundedRightSide, "end", rightExtra);
      }
    } else if (endIsDrop) {
      const endTangent = getSegmentTangent(segments[segments.length - 1], "end");
      const drop = buildDropCap({
        position: "end",
        outerSide: resolveDropCapOuterSide(
          segments[segments.length - 1],
          lastOnCurvePoint,
          ribbonContour,
          endCapLeftHW,
          endCapRightHW
        ),
        endpoint: lastOnCurvePoint,
        outwardTangent: endTangent,
        leftSide: roundedLeftSide,
        rightSide: roundedRightSide,
        capWidth: endCapLeftHW + endCapRightHW,
        capBallRatio:
          lastOnCurvePoint.capBallRatio ??
          ribbonContour.capBallRatio ??
          DEFAULT_CAP_BALL_RATIO,
        capBallShape:
          lastOnCurvePoint.capBallShape ??
          ribbonContour.capBallShape ??
          DEFAULT_CAP_BALL_SHAPE,
        capBallEasing: lastOnCurvePoint.capBallEasing ?? DEFAULT_CAP_BALL_EASING,
        capBallEaseCurvature: lastOnCurvePoint.capBallEaseCurvature,
        capBallEdits: lastOnCurvePoint.capBallEdits,
        preview: options.bulbPreview,
      });
      if (drop) {
        roundedLeftSide = drop.leftSide;
        roundedRightSide = drop.rightSide;
        endCap = drop.capPoints;
      }
    } else if (endIsSerif) {
      const endTangent = getSegmentTangent(segments[segments.length - 1], "end");
      const serifCap = buildSerifCap({
        position: "end",
        endpoint: lastOnCurvePoint,
        tangent: endTangent,
        continuation: vector.subVectors(
          segments[segments.length - 1].startPoint,
          lastOnCurvePoint
        ),
        normal: getEffectiveNormal(
          lastOnCurvePoint,
          vector.rotateVector90CW(endTangent)
        ),
        leftSide: roundedLeftSide,
        rightSide: roundedRightSide,
        leftHalfWidth: endCapLeftHW,
        rightHalfWidth: endCapRightHW,
        pointSerif: lastOnCurvePoint.serif,
        ownerPoint: lastOnCurvePoint,
        serifUnitsMode: options.serifUnitsMode,
        simplifyEasing: options.simplifyEasing,
      });
      if (serifCap) {
        roundedLeftSide = serifCap.leftSide;
        roundedRightSide = serifCap.rightSide;
        endCap = serifCap.capPoints;
      }
    } else {
      endCap = generateCap(
        lastOnCurvePoint,
        segments[segments.length - 1],
        defaultWidth,
        endCapStyle,
        "end",
        endCapLeftHW,
        endCapRightHW
      );
    }

    roundedLeftSide = applySerifAuthoredHandles(roundedLeftSide, "left", authoredKeys);
    roundedRightSide = applySerifAuthoredHandles(
      roundedRightSide,
      "right",
      authoredKeys
    );
    // Pin last, as in the solve, or an adjusted handle would overwrite it.
    roundedLeftSide = applySerifPinnedCurvature(
      roundedLeftSide,
      "left",
      authoredKeys,
      serifPins
    );
    roundedRightSide = applySerifPinnedCurvature(
      roundedRightSide,
      "right",
      authoredKeys,
      serifPins
    );

    const outlinePoints = [];
    outlinePoints.push(...roundedLeftSide);
    outlinePoints.push(...endCap);
    outlinePoints.push(...roundedRightSide.reverse());
    outlinePoints.push(...startCap);

    const colinearPoints = enforceSmoothColinearity(
      stripCornerRoundMetadata(
        options.simplifyEasing ? mergeSerifEasings(outlinePoints) : outlinePoints
      ),
      true,
      {
        includeLinearNeighborCases: true,
        maxHandleRotationDeg: 60,
      }
    );
    const finalPoints = options.removeCollapsedPoints
      ? removeCollapsedOutlinePoints(colinearPoints)
      : colinearPoints;
    let contour = { points: finalPoints, isClosed: true };

    if (reversed) {
      contour = reverseContour(contour);
    }

    return [contour];
  }
}

// "Simplify and harmonize" (per master, serif easings only): at the easing limit two curves form one bend; merge them,
// keeping end tangents, unless the error exceeds two units. Like removing collapsed points, this breaks interpolation with masters without it.
function mergeSerifEasings(points) {
  let result = points;
  const keys = new Set(
    points
      .filter((point) => point._easeMerge?.role === "release")
      .map((point) => point._easeMerge.key)
  );
  for (const key of keys) {
    result = mergeOneSerifEasing(result, key) ?? result;
  }
  return result;
}

function mergeOneSerifEasing(points, key) {
  const count = points.length;
  const index = (i) => ((i % count) + count) % count;
  const at = (i) => points[index(i)];
  const marked = (point, role) =>
    point._easeMerge?.key === key && point._easeMerge.role === role;
  const releaseIndex = points.findIndex((point) => marked(point, "release"));
  if (releaseIndex < 0) return null;
  const nextOnCurve = (from, step) => {
    for (let k = 1; k < count; k++) {
      if (!at(from + step * k).type) return from + step * k;
    }
    return null;
  };
  const forward = nextOnCurve(releaseIndex, 1);
  const step = forward !== null && marked(at(forward), "ease") ? 1 : -1;
  let tipIndex = null;
  for (let k = 1; k < count; k++) {
    if (marked(at(releaseIndex + step * k), "tip")) {
      tipIndex = releaseIndex + step * k;
      break;
    }
  }
  const wallIndex = nextOnCurve(releaseIndex, -step);
  if (tipIndex === null || wallIndex === null) return null;

  const span = [];
  for (let i = wallIndex; ; i += step) {
    span.push(at(i));
    if (index(i) === index(tipIndex)) break;
  }
  const pieces = [];
  let current = [span[0]];
  for (const point of span.slice(1)) {
    current.push(point);
    if (!point.type) {
      pieces.push(current);
      current = [point];
    }
  }
  const asCubic = (piece) =>
    piece.length === 4
      ? piece.map(({ x, y }) => ({ x, y }))
      : piece.length === 2
        ? [0, 1 / 3, 2 / 3, 1].map((t) => ({
            x: piece[0].x + (piece[1].x - piece[0].x) * t,
            y: piece[0].y + (piece[1].y - piece[0].y) * t,
          }))
        : null;
  const cubics = pieces.map(asCubic);
  if (cubics.some((cubic) => !cubic)) return null;
  const length = (cubic) =>
    Math.hypot(cubic[3].x - cubic[0].x, cubic[3].y - cubic[0].y);
  // A piece within half a unit of its start draws nothing (collapsed-point tolerance; the easing lands within float noise).
  const alive = cubics.filter((cubic) =>
    cubic.some(
      (point) =>
        Math.hypot(point.x - cubic[0].x, point.y - cubic[0].y) >
        COLLAPSED_SIDE_HALF_WIDTH
    )
  );
  const wall = cubics[0];
  // A straight stem edge stays straight.
  const offChord = (point) => {
    const chord = length(wall);
    if (chord < 1e-6) return 0;
    return Math.abs(
      ((point.x - wall[0].x) * (wall[3].y - wall[0].y) -
        (point.y - wall[0].y) * (wall[3].x - wall[0].x)) /
        chord
    );
  };
  if (Math.max(offChord(wall[1]), offChord(wall[2])) <= 0.5) return null;

  const direction = (from, candidates) => {
    for (const to of candidates) {
      const d = { x: to.x - from.x, y: to.y - from.y };
      if (Math.hypot(d.x, d.y) > 1e-9) return d;
    }
    return null;
  };
  const first = alive[0];
  const last = alive.at(-1);
  const startTangent = direction(first[0], [first[1], first[2], first[3]]);
  const endBack = direction(last[3], [last[2], last[1], last[0]]);
  if (!startTangent || !endBack) return null;
  const preceding = [
    at(wallIndex - 3 * step),
    at(wallIndex - 2 * step),
    at(wallIndex - step),
    first[0],
  ];
  const merged = fitSerifEasing(
    alive,
    startTangent,
    endBack,
    !preceding[0].type && preceding[1].type && preceding[2].type ? preceding : null
  );
  if (!merged) return null;
  // Unrounded: rounding independent handles can break tangent agreement.
  const handles = [merged[1], merged[2]].map(({ x, y }) => ({ x, y, type: "cubic" }));
  const interior = new Set();
  for (let i = wallIndex + step; index(i) !== index(tipIndex); i += step) {
    interior.add(index(i));
  }
  const output = [];
  points.forEach((point, i) => {
    if (interior.has(i)) return;
    output.push(point);
    if (step === 1 && i === index(wallIndex)) output.push(...handles);
    if (step === -1 && i === index(tipIndex)) output.push(handles[1], handles[0]);
  });
  return output;
}

function reverseContour(contour) {
  const points = [...contour.points];
  points.reverse();
  if (contour.isClosed && points.length > 0) {
    const [lastPoint] = points.splice(-1, 1);
    points.splice(0, 0, lastPoint);
  }
  return { ...contour, points };
}

function buildSegmentsFromPoints(points, isClosed) {
  const segments = [];
  const numPoints = points.length;

  const onCurveIndices = [];
  for (let i = 0; i < numPoints; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }

  if (onCurveIndices.length < 2) {
    return segments;
  }

  for (let i = 0; i < onCurveIndices.length - 1; i++) {
    const startIdx = onCurveIndices[i];
    const endIdx = onCurveIndices[i + 1];

    const segment = {
      startPoint: points[startIdx],
      endPoint: points[endIdx],
      controlPoints: [],
    };

    for (let j = startIdx + 1; j < endIdx; j++) {
      segment.controlPoints.push(points[j]);
    }

    segments.push(segment);
  }

  if (isClosed && onCurveIndices.length >= 2) {
    const lastIdx = onCurveIndices[onCurveIndices.length - 1];
    const firstIdx = onCurveIndices[0];

    const segment = {
      startPoint: points[lastIdx],
      endPoint: points[firstIdx],
      controlPoints: [],
    };

    for (let j = lastIdx + 1; j < numPoints; j++) {
      if (points[j].type) {
        segment.controlPoints.push(points[j]);
      }
    }
    for (let j = 0; j < firstIdx; j++) {
      if (points[j].type) {
        segment.controlPoints.push(points[j]);
      }
    }

    segments.push(segment);
  }

  return segments;
}

function getRibbonDebugState() {
  if (typeof globalThis === "undefined") {
    return { enabled: false, filter: null };
  }
  const enabledFlag = globalThis.__fontraRibbonDebug;
  return {
    enabled: enabledFlag === undefined ? false : !!enabledFlag,
    filter: globalThis.__fontraRibbonDebugFilter || null,
  };
}

function shouldLogRibbonDebug(debugContext) {
  const debugState = getRibbonDebugState();
  if (!debugState.enabled) return false;
  const filter = debugState.filter;
  if (!filter) return true;
  if (
    filter.contourIndex !== undefined &&
    debugContext?.contourIndex !== filter.contourIndex
  ) {
    return false;
  }
  if (
    filter.segmentIndex !== undefined &&
    debugContext?.segmentIndex !== filter.segmentIndex
  ) {
    return false;
  }
  if (filter.side !== undefined && debugContext?.side !== filter.side) {
    return false;
  }
  return true;
}

function logRibbonDebug(debugContext, payload) {
  if (!shouldLogRibbonDebug(debugContext)) return;
  const message = {
    contourIndex: debugContext?.contourIndex ?? null,
    segmentIndex: debugContext?.segmentIndex ?? null,
    side: debugContext?.side ?? null,
    ...payload,
  };
  // Log as a single string to avoid collapsed object entries in DevTools.
  console.log(`${RIBBON_DEBUG_PREFIX} ${JSON.stringify(message)}`);
}

// Offset points of one segment. Open ribbons add the start only on the first segment, ends always; closed ribbons add starts only.
function generateOffsetPointsForSegment(
  segment,
  prevSegment,
  nextSegment,
  width,
  isFirst,
  isLast,
  isClosed,
  capStyle = "butt",
  startLeftHalfWidth = null,
  startRightHalfWidth = null,
  endLeftHalfWidth = null,
  endRightHalfWidth = null,
  debugContext = null,
  singleSided = false,
  singleSidedDirection = "left",
  authoredKeys = null,
  edgeRates = null
) {
  const halfWidth = width / 2;
  const startLeftHW = startLeftHalfWidth ?? halfWidth;
  const startRightHW = startRightHalfWidth ?? halfWidth;
  const endLeftHW = endLeftHalfWidth ?? halfWidth;
  const endRightHW = endRightHalfWidth ?? halfWidth;

  const isCollapsedSide = (value) => value < COLLAPSED_SIDE_HALF_WIDTH;
  const collapsedSideInSingleSided = singleSided
    ? singleSidedDirection === "left"
      ? "right"
      : "left"
    : null;
  const getCornerRoundBaseForSide = (side, halfWidthValue, oppositeHalfWidthValue) => {
    if (!singleSided || side !== collapsedSideInSingleSided) {
      return halfWidthValue;
    }
    if (!isCollapsedSide(halfWidthValue)) {
      return halfWidthValue;
    }
    return Math.max(halfWidthValue, oppositeHalfWidthValue ?? 0);
  };

  const startLeftRoundBase = getCornerRoundBaseForSide(
    "left",
    startLeftHW,
    startRightHW
  );
  const startRightRoundBase = getCornerRoundBaseForSide(
    "right",
    startRightHW,
    startLeftHW
  );
  const endLeftRoundBase = getCornerRoundBaseForSide("left", endLeftHW, endRightHW);
  const endRightRoundBase = getCornerRoundBaseForSide("right", endRightHW, endLeftHW);

  const left = [];
  const right = [];
  const projectPoint = (basePoint, normal, halfWidth, sign, miterScale = 1) => {
    if (isCollapsedSide(halfWidth)) {
      return { x: basePoint.x, y: basePoint.y };
    }
    const reach = halfWidth * miterScale;
    return {
      x: Math.round(basePoint.x + sign * normal.x * reach),
      y: Math.round(basePoint.y + sign * normal.y * reach),
    };
  };

  if (segment.controlPoints.length === 0) {
    const direction = vector.normalizeVector(
      vector.subVectors(segment.endPoint, segment.startPoint)
    );
    const normal = vector.rotateVector90CW(direction);

    const shouldAddStart = isClosed || isFirst;
    let startJoin =
      !prevSegment ||
      (isFirst && !isClosed) ||
      // Direction from this straight, not a miter average.
      isStraightControlledSmoothPoint(segment.startPoint, segment, prevSegment)
        ? null
        : calculateCornerJoin(prevSegment, segment);
    let startNormal = startJoin ? startJoin.normal : normal;
    // Edge point slides run along the centerline, not across a forced edge point.
    const startSlideNormal = startNormal;
    startNormal = getEffectiveNormal(segment.startPoint, startNormal);
    // Smooth points are not corners: averaged normal at a plain half-width.
    if (startJoin && segment.startPoint.smooth) {
      startJoin = null;
    }
    const startLocked = !!segment.startPoint?.edgePointAngleLock;
    const startJoinPlace = lockedPlacement(
      segment.startPoint,
      startNormal,
      startJoin ? startJoin.normal : normal
    );
    const startOwnPlace = lockedPlacement(
      segment.startPoint,
      getEffectiveNormal(segment.startPoint, normal),
      normal
    );
    const startLeftPlace = cornerSidePlacement(
      startJoin,
      1,
      startJoinPlace,
      startOwnPlace,
      startLocked
    );
    const startRightPlace = cornerSidePlacement(
      startJoin,
      -1,
      startJoinPlace,
      startOwnPlace,
      startLocked
    );
    // An inner side needs both arms' edge ends.
    const addStartLeft = shouldAddStart || startLeftPlace.perArm;
    const addStartRight = shouldAddStart || startRightPlace.perArm;
    if (addStartLeft || addStartRight) {
      const startLeftScale = startLeftPlace.scale;
      const startRightScale = startRightPlace.scale;

      const startLeftNudge = edgePointNudgeDisplacement(
        segment.startPoint,
        startSlideNormal,
        "left",
        startLeftHW
      );
      const startLeftBase = projectPoint(
        segment.startPoint,
        startLeftPlace.normal,
        startLeftHW,
        1,
        startLeftScale
      );
      const startLeftPt = translateEdgePointPoint(startLeftBase, startLeftNudge);
      if (addStartLeft) {
        left.push(
          buildGeneratedOnCurve(
            startLeftPt,
            segment.startPoint.smooth,
            segment.startPoint,
            startLeftHW,
            startLeftRoundBase,
            "left",
            startLeftNudge,
            startLeftBase,
            startLeftPlace.perArm ? "out" : null
          )
        );
      }

      const startRightNudge = edgePointNudgeDisplacement(
        segment.startPoint,
        startSlideNormal,
        "right",
        startRightHW
      );
      const startRightBase = projectPoint(
        segment.startPoint,
        startRightPlace.normal,
        startRightHW,
        -1,
        startRightScale
      );
      const startRightPt = translateEdgePointPoint(startRightBase, startRightNudge);
      if (addStartRight) {
        right.push(
          buildGeneratedOnCurve(
            startRightPt,
            segment.startPoint.smooth,
            segment.startPoint,
            startRightHW,
            startRightRoundBase,
            "right",
            startRightNudge,
            startRightBase,
            startRightPlace.perArm ? "out" : null
          )
        );
      }
    }

    const shouldAddEnd = !isClosed;
    let endJoin =
      !nextSegment ||
      // A closed contour wraps; only an open contour's last segment ends at a terminal.
      (isLast && !isClosed) ||
      isStraightControlledSmoothPoint(segment.endPoint, segment, nextSegment)
        ? null
        : calculateCornerJoin(segment, nextSegment);
    let endNormal = endJoin ? endJoin.normal : normal;
    const endSlideNormal = endNormal;
    endNormal = getEffectiveNormal(segment.endPoint, endNormal);
    if (endJoin && segment.endPoint.smooth) {
      endJoin = null;
    }
    const endLocked = !!segment.endPoint?.edgePointAngleLock;
    const endJoinPlace = lockedPlacement(
      segment.endPoint,
      endNormal,
      endJoin ? endJoin.normal : normal
    );
    const endOwnPlace = lockedPlacement(
      segment.endPoint,
      getEffectiveNormal(segment.endPoint, normal),
      normal
    );
    const endLeftPlace = cornerSidePlacement(
      endJoin,
      1,
      endJoinPlace,
      endOwnPlace,
      endLocked
    );
    const endRightPlace = cornerSidePlacement(
      endJoin,
      -1,
      endJoinPlace,
      endOwnPlace,
      endLocked
    );
    const addEndLeft = shouldAddEnd || endLeftPlace.perArm;
    const addEndRight = shouldAddEnd || endRightPlace.perArm;
    if (addEndLeft || addEndRight) {
      const endLeftScale = endLeftPlace.scale;
      const endRightScale = endRightPlace.scale;

      const endLeftNudge = edgePointNudgeDisplacement(
        segment.endPoint,
        endSlideNormal,
        "left",
        endLeftHW
      );
      const endLeftBase = projectPoint(
        segment.endPoint,
        endLeftPlace.normal,
        endLeftHW,
        1,
        endLeftScale
      );
      const endLeftPt = translateEdgePointPoint(endLeftBase, endLeftNudge);
      if (addEndLeft) {
        left.push(
          buildGeneratedOnCurve(
            endLeftPt,
            segment.endPoint.smooth,
            segment.endPoint,
            endLeftHW,
            endLeftRoundBase,
            "left",
            endLeftNudge,
            endLeftBase,
            endLeftPlace.perArm ? "in" : null
          )
        );
      }

      const endRightNudge = edgePointNudgeDisplacement(
        segment.endPoint,
        endSlideNormal,
        "right",
        endRightHW
      );
      const endRightBase = projectPoint(
        segment.endPoint,
        endRightPlace.normal,
        endRightHW,
        -1,
        endRightScale
      );
      const endRightPt = translateEdgePointPoint(endRightBase, endRightNudge);
      if (addEndRight) {
        right.push(
          buildGeneratedOnCurve(
            endRightPt,
            segment.endPoint.smooth,
            segment.endPoint,
            endRightHW,
            endRightRoundBase,
            "right",
            endRightNudge,
            endRightBase,
            endRightPlace.perArm ? "in" : null
          )
        );
      }
    }
  } else {
    const bezierPoints = [
      segment.startPoint,
      ...segment.controlPoints,
      segment.endPoint,
    ];

    const bezier = createBezierFromPoints(bezierPoints);

    const startDeriv = bezier.derivative(0);
    const startTangent = vector.normalizeVector({ x: startDeriv.x, y: startDeriv.y });
    const bezierStartNormal = vector.rotateVector90CW(startTangent);

    const endDeriv = bezier.derivative(1);
    const endTangent = vector.normalizeVector({ x: endDeriv.x, y: endDeriv.y });
    const bezierEndNormal = vector.rotateVector90CW(endTangent);

    // Corners use the averaged normal; a one-handle smooth point uses the normal of the straight on its other side.
    let startNormal;
    let startJoin = null;
    if (!prevSegment || (isFirst && !isClosed)) {
      startNormal = bezierStartNormal;
    } else if (
      isStraightControlledSmoothPoint(segment.startPoint, prevSegment, segment)
    ) {
      startNormal = straightSegmentNormal(prevSegment);
    } else {
      startJoin = calculateCornerJoin(prevSegment, segment);
      startNormal = startJoin.normal;
    }
    const startUnlockedNormal = startNormal;
    startNormal = getEffectiveNormal(segment.startPoint, startNormal);
    if (startJoin && segment.startPoint.smooth) {
      startJoin = null;
    }

    let endNormal;
    let endJoin = null;
    if (!nextSegment || (isLast && !isClosed)) {
      endNormal = bezierEndNormal;
    } else if (
      isStraightControlledSmoothPoint(segment.endPoint, nextSegment, segment)
    ) {
      endNormal = straightSegmentNormal(nextSegment);
    } else {
      endJoin = calculateCornerJoin(segment, nextSegment);
      endNormal = endJoin.normal;
    }
    const endUnlockedNormal = endNormal;
    endNormal = getEffectiveNormal(segment.endPoint, endNormal);
    if (endJoin && segment.endPoint.smooth) {
      endJoin = null;
    }
    const startLocked = !!segment.startPoint?.edgePointAngleLock;
    const endLocked = !!segment.endPoint?.edgePointAngleLock;
    // The unlocked normal the forced edge point is measured against, taken from the branch above.
    const startJoinPlace = lockedPlacement(
      segment.startPoint,
      startNormal,
      startUnlockedNormal
    );
    const endJoinPlace = lockedPlacement(
      segment.endPoint,
      endNormal,
      endUnlockedNormal
    );
    const startOwnPlace = lockedPlacement(
      segment.startPoint,
      getEffectiveNormal(segment.startPoint, bezierStartNormal),
      bezierStartNormal
    );
    const endOwnPlace = lockedPlacement(
      segment.endPoint,
      getEffectiveNormal(segment.endPoint, bezierEndNormal),
      bezierEndNormal
    );
    const startLeftPlace = cornerSidePlacement(
      startJoin,
      1,
      startJoinPlace,
      startOwnPlace,
      startLocked
    );
    const startRightPlace = cornerSidePlacement(
      startJoin,
      -1,
      startJoinPlace,
      startOwnPlace,
      startLocked
    );
    const endLeftPlace = cornerSidePlacement(
      endJoin,
      1,
      endJoinPlace,
      endOwnPlace,
      endLocked
    );
    const endRightPlace = cornerSidePlacement(
      endJoin,
      -1,
      endJoinPlace,
      endOwnPlace,
      endLocked
    );

    const avgLeftHW = (startLeftHW + endLeftHW) / 2;
    const avgRightHW = (startRightHW + endRightHW) / 2;

    // Fixed endpoints: corner-aware normals, per-point widths, rounded, un-nudged (a nudged endpoint would shorten handles to compensate).
    // Nudges and Z-mode handle carry are applied after construction.
    const fixedStartLeft = projectPoint(
      segment.startPoint,
      startLeftPlace.normal,
      startLeftHW,
      1,
      startLeftPlace.scale
    );
    const fixedStartRight = projectPoint(
      segment.startPoint,
      startRightPlace.normal,
      startRightHW,
      -1,
      startRightPlace.scale
    );
    const fixedEndLeft = projectPoint(
      segment.endPoint,
      endLeftPlace.normal,
      endLeftHW,
      1,
      endLeftPlace.scale
    );
    const fixedEndRight = projectPoint(
      segment.endPoint,
      endRightPlace.normal,
      endRightHW,
      -1,
      endRightPlace.scale
    );

    const nudgeStartLeft = edgePointNudgeDisplacement(
      segment.startPoint,
      startUnlockedNormal,
      "left",
      startLeftHW
    );
    const nudgeStartRight = edgePointNudgeDisplacement(
      segment.startPoint,
      startUnlockedNormal,
      "right",
      startRightHW
    );
    const nudgeEndLeft = edgePointNudgeDisplacement(
      segment.endPoint,
      endUnlockedNormal,
      "left",
      endLeftHW
    );
    const nudgeEndRight = edgePointNudgeDisplacement(
      segment.endPoint,
      endUnlockedNormal,
      "right",
      endRightHW
    );

    const addOffsetCurves = (
      output,
      fixedStart,
      fixedEnd,
      shouldAddStart,
      shouldAddEnd,
      smoothStart,
      smoothEnd,
      sideHalfWidth,
      isLeftSide,
      startHalfWidth,
      endHalfWidth,
      startRoundBase,
      endRoundBase,
      startNudge,
      endNudge,
      startArm,
      endArm
    ) => {
      const side = isLeftSide ? "left" : "right";
      // Collapsed side: copy the ribbon's control points exactly.
      if (isCollapsedSide(sideHalfWidth) && segment.controlPoints.length > 0) {
        if (shouldAddStart) {
          output.push(
            buildGeneratedOnCurve(
              segment.startPoint,
              smoothStart,
              segment.startPoint,
              startHalfWidth,
              startRoundBase,
              side,
              startNudge,
              segment.startPoint,
              startArm
            )
          );
        }
        for (const cp of segment.controlPoints) {
          output.push({ x: cp.x, y: cp.y, type: "cubic", _ribbonCopy: true });
        }
        if (shouldAddEnd) {
          output.push(
            buildGeneratedOnCurve(
              segment.endPoint,
              smoothEnd,
              segment.endPoint,
              endHalfWidth,
              endRoundBase,
              side,
              endNudge,
              segment.endPoint,
              endArm
            )
          );
        }
        return;
      }

      const controls = segment.controlPoints;
      const sideSign = isLeftSide ? 1 : -1;
      const startTangentFallback = getSegmentTangent(segment, "start");
      const endTangentFallback = getSegmentTangent(segment, "end");
      const startHandleDir = getRibbonHandleDirection(segment, "start", "out");
      const endHandleDir = getRibbonHandleDirection(segment, "end", "in");
      const ribbonStartDir = startHandleDir ?? startTangentFallback;
      const ribbonEndDir = endHandleDir ?? {
        x: -endTangentFallback.x,
        y: -endTangentFallback.y,
      };
      // A smooth on-curve between curves slides along its handles' line (smoothPointSlides), equally in both segments.
      // Detached handles are placed from the pre-slide edge point, so width edits cannot move them.
      const edgePointStart = fixedStart;
      const edgePointEnd = fixedEnd;
      const startSmoothSlide = edgeRates?.[side]?.start.slide ?? 0;
      const endSmoothSlide = edgeRates?.[side]?.end.slide ?? 0;
      if (startSmoothSlide) {
        fixedStart = {
          ...fixedStart,
          x: Math.round(fixedStart.x + ribbonStartDir.x * startSmoothSlide),
          y: Math.round(fixedStart.y + ribbonStartDir.y * startSmoothSlide),
        };
      }
      if (endSmoothSlide) {
        fixedEnd = {
          ...fixedEnd,
          x: Math.round(fixedEnd.x - ribbonEndDir.x * endSmoothSlide),
          y: Math.round(fixedEnd.y - ribbonEndDir.y * endSmoothSlide),
        };
      }
      // Where the width changes, handles turn to the edge's direction at each end (ribbon-width-rate.js). Smooth on-curves share one rate and curvature, staying smooth.
      // Detached handles are absolute along the ribbon axis; detaching holds both handles of a side on one line.
      const isDetached = (point, dir, role) =>
        !!dir &&
        getGeneratedHandleAdjustment(point, dir, side, role)?.detached === true;
      const rates = edgeRates?.[side];
      const startSignedRate = rates ? sideSign * rates.start.rate : undefined;
      const endSignedRate = rates ? sideSign * rates.end.rate : undefined;
      const autoStartDir =
        rates?.start.turns && !isDetached(segment.startPoint, startHandleDir, "out")
          ? partlyTurned(
              ribbonStartDir,
              turnedEdgeDirection(
                ribbonStartDir,
                sideSign * startHalfWidth,
                startSignedRate,
                rates.start.curvature
              ),
              rates.start.turnFraction
            )
          : ribbonStartDir;
      const endTravel = turnedEdgeDirection(
        { x: -ribbonEndDir.x, y: -ribbonEndDir.y },
        sideSign * endHalfWidth,
        endSignedRate ?? 0,
        rates?.end.curvature ?? 0
      );
      const autoEndDir =
        rates?.end.turns && !isDetached(segment.endPoint, endHandleDir, "in")
          ? (() => {
              const travel = partlyTurned(
                { x: -ribbonEndDir.x, y: -ribbonEndDir.y },
                endTravel,
                rates.end.turnFraction
              );
              return { x: -travel.x, y: -travel.y };
            })()
          : ribbonEndDir;
      // Hand turns (Shift+Z) add to the generator's; detached handles take none.
      const handTurn = (point, dir, role) =>
        isDetached(point, dir, role)
          ? 0
          : ((point?.[`${side}Handle${role === "in" ? "In" : "Out"}Turn`] ?? 0) *
              Math.PI) /
            180;
      const startDir = rotateVector(
        autoStartDir,
        handTurn(segment.startPoint, startHandleDir, "out")
      );
      const endDir = rotateVector(
        autoEndDir,
        handTurn(segment.endPoint, endHandleDir, "in")
      );
      const startAdjustment =
        startHandleDir && !authoredKeys?.has(`${segment.startPoint?.id}/${side}/out`)
          ? getGeneratedHandleAdjustment(
              segment.startPoint,
              startHandleDir,
              side,
              "out"
            )
          : null;
      const endAdjustment =
        endHandleDir && !authoredKeys?.has(`${segment.endPoint?.id}/${side}/in`)
          ? getGeneratedHandleAdjustment(segment.endPoint, endHandleDir, side, "in")
          : null;
      const startHandleNudge = edgePointHandleNudgeDisplacement(
        segment.startPoint,
        startUnlockedNormal,
        side,
        startHalfWidth
      );
      const endHandleNudge = edgePointHandleNudgeDisplacement(
        segment.endPoint,
        endUnlockedNormal,
        side,
        endHalfWidth
      );
      // Lengths below the construction's zero are granted through emission, like Z-mode carry, and published so readers can recover the solved curve.
      const addSlide = (nudge, slide) =>
        slide ? { x: nudge.x + slide.x, y: nudge.y + slide.y } : nudge;
      const emittedNudge = (anchor, displacement) => {
        const translated = translateEdgePointPoint(anchor, displacement);
        return { x: translated.x - anchor.x, y: translated.y - anchor.y };
      };
      // Emission slides along the handle direction. The ceiling reads the handle's slide alone (an on-curve slide cancels); the floor reads the difference.
      const alongDirection = (anchor, displacement, direction) => {
        const emitted = emittedNudge(anchor, displacement);
        return emitted.x * direction.x + emitted.y * direction.y;
      };
      const solveSide = (startDir, endDir) =>
        offsetCubicSide({
          startHandleNudge: alongDirection(fixedStart, startHandleNudge, startDir),
          endHandleNudge: alongDirection(fixedEnd, endHandleNudge, endDir),
          startOnCurveSlide: alongDirection(fixedStart, startNudge, startDir),
          endOnCurveSlide: alongDirection(fixedEnd, endNudge, endDir),
          p0: segment.startPoint,
          p1: controls[0],
          p2: controls[controls.length - 1],
          p3: segment.endPoint,
          d0: sideSign * startHalfWidth,
          d3: sideSign * endHalfWidth,
          // Per unit of t, as the solver reads them.
          startWidthRate: rates ? startSignedRate * rates.length : undefined,
          endWidthRate: rates ? endSignedRate * rates.length : undefined,
          q0: fixedStart,
          q3: fixedEnd,
          startDetachedAnchor: edgePointStart,
          endDetachedAnchor: edgePointEnd,
          u0: startDir,
          u1: endDir,
          // The pin lives on the segment's start point, the same for both sides. Withheld on a serif terminal's segment and applied after the splice
          // (the serif releases on this wall); the start's `out` handle is claimed for those segments.
          pinnedTension: authoredKeys?.has(`${segment.startPoint?.id}/${side}/out`)
            ? undefined
            : isLeftSide
              ? segment.startPoint.leftSegmentCurvature
              : segment.startPoint.rightSegmentCurvature,
          startAdjustment,
          endAdjustment,
        });
      const solved = solveSide(startDir, endDir);
      // A length-keeping hand turn changes only angles; lengths come from the fit without the turn.
      const keepsLength = (point, dir, role) =>
        handTurn(point, dir, role) !== 0 &&
        point?.[`${side}Handle${role === "in" ? "In" : "Out"}TurnKeepsLength`] === true;
      const startKeeps = keepsLength(segment.startPoint, startHandleDir, "out");
      const endKeeps = keepsLength(segment.endPoint, endHandleDir, "in");
      if (startKeeps || endKeeps) {
        const unturned = solveSide(
          startKeeps ? autoStartDir : startDir,
          endKeeps ? autoEndDir : endDir
        );
        solved.startLength = unturned.startLength;
        solved.endLength = unturned.endLength;
      }
      const {
        startLength,
        endLength,
        startSlide,
        endSlide,
        honoredStartAdjustment,
        honoredEndAdjustment,
      } = solved;
      if (shouldAddStart)
        output.push(
          buildGeneratedOnCurve(
            translateEdgePointPoint(fixedStart, startNudge),
            smoothStart,
            segment.startPoint,
            startHalfWidth,
            startRoundBase,
            side,
            startNudge,
            fixedStart,
            startArm
          )
        );
      const adjustedHandle1 = {
        x: fixedStart.x + startDir.x * startLength,
        y: fixedStart.y + startDir.y * startLength,
      };
      const adjustedHandle2 = {
        x: fixedEnd.x + endDir.x * endLength,
        y: fixedEnd.y + endDir.y * endLength,
      };
      for (const [point, owner, role, axis, handleNudge, adjustment, honored] of [
        [
          adjustedHandle1,
          segment.startPoint,
          "out",
          startDir,
          addSlide(emittedNudge(fixedStart, startHandleNudge), startSlide),
          startAdjustment,
          honoredStartAdjustment,
        ],
        [
          adjustedHandle2,
          segment.endPoint,
          "in",
          endDir,
          addSlide(emittedNudge(fixedEnd, endHandleNudge), endSlide),
          endAdjustment,
          honoredEndAdjustment,
        ],
      ]) {
        const generated = {
          x: Math.round(point.x),
          y: Math.round(point.y),
          type: "cubic",
        };
        const provenance = pointProvenance(owner, side, role);
        // Granted part of the stored offset after the ceiling. Detached handles never meet the ceiling; serif-terminal handles are placed after the splice.
        if (
          provenance &&
          adjustment &&
          !adjustment.detached &&
          (adjustment.x || adjustment.y) &&
          axis
        ) {
          provenance.honoredAdjustment = {
            x: axis.x * honored,
            y: axis.y * honored,
          };
        }
        if (provenance) generated._provenance = provenance;
        // Exact construction direction before rounding, for enforceSmoothColinearity.
        if (axis) generated._axis = { x: axis.x, y: axis.y };
        if (authoredKeys?.has(`${owner?.id}/${side}/${role}`)) {
          const adjustment = getGeneratedHandleAdjustment(owner, axis, side, role);
          if (adjustment) generated._authoredAdjustment = adjustment;
        }
        if (handleNudge.x || handleNudge.y) {
          generated._handleNudge = handleNudge;
          // Published so readers can subtract it; it cannot be recovered from geometry.
          if (provenance) provenance.handleNudge = { ...handleNudge };
        }
        output.push(generated);
      }
      if (shouldAddEnd)
        output.push(
          buildGeneratedOnCurve(
            translateEdgePointPoint(fixedEnd, endNudge),
            smoothEnd,
            segment.endPoint,
            endHalfWidth,
            endRoundBase,
            side,
            endNudge,
            fixedEnd,
            endArm
          )
        );
      return;
    };

    // Inner sides need both arms' edge ends.
    const shouldAddStart = isClosed || isFirst;
    const shouldAddEnd = !isClosed;

    addOffsetCurves(
      left,
      fixedStartLeft,
      fixedEndLeft,
      shouldAddStart || startLeftPlace.perArm,
      shouldAddEnd || endLeftPlace.perArm,
      segment.startPoint.smooth,
      segment.endPoint.smooth,
      avgLeftHW,
      true,
      startLeftHW,
      endLeftHW,
      startLeftRoundBase,
      endLeftRoundBase,
      nudgeStartLeft,
      nudgeEndLeft,
      startLeftPlace.perArm ? "out" : null,
      endLeftPlace.perArm ? "in" : null
    );

    addOffsetCurves(
      right,
      fixedStartRight,
      fixedEndRight,
      shouldAddStart || startRightPlace.perArm,
      shouldAddEnd || endRightPlace.perArm,
      segment.startPoint.smooth,
      segment.endPoint.smooth,
      avgRightHW,
      false,
      startRightHW,
      endRightHW,
      startRightRoundBase,
      endRightRoundBase,
      nudgeStartRight,
      nudgeEndRight,
      startRightPlace.perArm ? "out" : null,
      endRightPlace.perArm ? "in" : null
    );
  }

  return { left, right };
}

// Width rate per segment end and side, with the curvature the edge is read against. Smooth on-curves between curves use the mean of both;
// beside a straight, the straight's. Corners use each segment's own and do not turn; open ends use their own and do turn.
function segmentEdgeRates(segments, sideWidths, isClosed) {
  const count = segments.length;
  const measured = segments.map((segment) => {
    const isCurve = segment.controlPoints.length > 0;
    const points = [segment.startPoint, ...segment.controlPoints, segment.endPoint];
    const length = isCurve
      ? createBezierFromPoints(points).length()
      : Math.hypot(
          segment.endPoint.x - segment.startPoint.x,
          segment.endPoint.y - segment.startPoint.y
        );
    return {
      isCurve,
      length,
      startCurvature: isCurve ? cubicEndCurvature(points, 0) : 0,
      endCurvature: isCurve ? cubicEndCurvature(points, 1) : 0,
    };
  });
  const slope = (i, side) => {
    const widths = sideWidths[i];
    const length = measured[i].length;
    return length > 0 ? (widths.end[side] - widths.start[side]) / length : 0;
  };
  const joint = (arriving, leaving, side) => {
    const own = { arriving: slope(arriving, side), leaving: slope(leaving, side) };
    const a = measured[arriving];
    const b = measured[leaving];
    // Smooth on-curves never turn handles; between curves they slide (smoothPointSlides).
    if (!a.isCurve || !b.isCurve) {
      const straight = a.isCurve ? own.leaving : own.arriving;
      return { rate: straight, curvature: 0, turns: false, slides: false };
    }
    return {
      rate: jointWidthRate(own.arriving, own.leaving),
      curvature: (a.endCurvature + b.startCurvature) / 2,
      turns: false,
      slides: true,
    };
  };
  return segments.map((segment, i) => {
    const prev = isClosed || i > 0 ? (i - 1 + count) % count : null;
    const next = isClosed || i < count - 1 ? (i + 1) % count : null;
    const result = {};
    for (const side of ["left", "right"]) {
      const ownSlope = slope(i, side);
      const start =
        prev === null
          ? { rate: ownSlope, curvature: measured[i].startCurvature, turns: true }
          : segment.startPoint.smooth && count > 1
            ? joint(prev, i, side)
            : { rate: ownSlope, curvature: 0, turns: false };
      const end =
        next === null
          ? { rate: ownSlope, curvature: measured[i].endCurvature, turns: true }
          : segment.endPoint.smooth && count > 1
            ? joint(i, next, side)
            : { rate: ownSlope, curvature: 0, turns: false };
      result[side] = { length: measured[i].length, start, end };
    }
    return result;
  });
}

// Slide of each smooth on-curve between curves, per side, so a width change does not turn its handles.
// Neither neighbouring fit may worsen by more than SLIDE_ANCHOR; within that both fits are minimized. Errors are quadratic in the slide, so three solves each suffice.
const SMOOTH_SLIDE_PROBE = 1;
// Minimum curvature of the probed error, bounding the vertex where the error is nearly flat.
const SLIDE_MIN_BEND = 0.05;
const TERMINAL_SLIDE_LIMIT = 2;
const TERMINAL_MAX_TURN = (10 * Math.PI) / 180;
const TURN_COST = 32; // squared fit units for the whole turn
const SLIDE_ANCHOR = 4; // units of fit a neighbouring curve may lose
const SMOOTH_SLIDE_COST = 0.02; // squared fit units per squared unit of slide

// Mean squared distance from the true eased-width edge of a ribbon cubic to a drawn cubic, with fixed sample and Newton step counts so it is continuous.
const EDGE_SAMPLES = 16;
const DRAWN_SEEDS = 24;
function meanSquaredEdgeDistance(ribbon, w0, w1, m0, m1, drawn) {
  const at = (points, t) => {
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    return {
      x: b0 * points[0].x + b1 * points[1].x + b2 * points[2].x + b3 * points[3].x,
      y: b0 * points[0].y + b1 * points[1].y + b2 * points[2].y + b3 * points[3].y,
    };
  };
  const first = (points, t) => {
    const u = 1 - t;
    return {
      x:
        3 * u * u * (points[1].x - points[0].x) +
        6 * u * t * (points[2].x - points[1].x) +
        3 * t * t * (points[3].x - points[2].x),
      y:
        3 * u * u * (points[1].y - points[0].y) +
        6 * u * t * (points[2].y - points[1].y) +
        3 * t * t * (points[3].y - points[2].y),
    };
  };
  const second = (points, t) => ({
    x:
      6 * (1 - t) * (points[2].x - 2 * points[1].x + points[0].x) +
      6 * t * (points[3].x - 2 * points[2].x + points[1].x),
    y:
      6 * (1 - t) * (points[2].y - 2 * points[1].y + points[0].y) +
      6 * t * (points[3].y - 2 * points[2].y + points[1].y),
  });
  const distanceSquared = (edge) => {
    let bestT = 0;
    let best = Infinity;
    for (let k = 0; k <= DRAWN_SEEDS; k++) {
      const t = k / DRAWN_SEEDS;
      const q = at(drawn, t);
      const d = (q.x - edge.x) ** 2 + (q.y - edge.y) ** 2;
      if (d < best) {
        best = d;
        bestT = t;
      }
    }
    let t = bestT;
    for (let step = 0; step < 4; step++) {
      const q = at(drawn, t);
      const d1 = first(drawn, t);
      const d2 = second(drawn, t);
      const r = { x: q.x - edge.x, y: q.y - edge.y };
      const g = r.x * d1.x + r.y * d1.y;
      const h = d1.x * d1.x + d1.y * d1.y + r.x * d2.x + r.y * d2.y;
      if (!(h > 1e-12)) break;
      t = Math.max(0, Math.min(1, t - g / h));
    }
    const q = at(drawn, t);
    return Math.min(best, (q.x - edge.x) ** 2 + (q.y - edge.y) ** 2);
  };
  let sum = 0;
  for (let k = 0; k <= EDGE_SAMPLES; k++) {
    const t = k / EDGE_SAMPLES;
    const p = at(ribbon, t);
    const d = first(ribbon, t);
    const speed = Math.hypot(d.x, d.y) || 1;
    const w = easedWidth(w0, w1, m0, m1, t);
    sum += distanceSquared({
      x: p.x + (d.y / speed) * w,
      y: p.y - (d.x / speed) * w,
    });
  }
  return sum / (EDGE_SAMPLES + 1);
}

function rotateVector(v, angle) {
  if (!angle) return v;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function partlyTurned(base, full, fraction = 1) {
  const angle = Math.atan2(
    base.x * full.y - base.y * full.x,
    base.x * full.x + base.y * full.y
  );
  return rotateVector(base, angle * fraction);
}

function quadraticThroughProbes(before, here, after, h) {
  return {
    a: (after - 2 * here + before) / (2 * h * h),
    b: (after - before) / (2 * h),
    c: here,
  };
}

function quadraticSublevel({ a, b, c }, ceiling) {
  if (a > 1e-12) {
    const disc = b * b - 4 * a * (c - ceiling);
    if (disc < 0) return [0, 0];
    const root = Math.sqrt(disc);
    return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
  }
  if (Math.abs(b) > 1e-12) {
    const edge = (ceiling - c) / b;
    return b > 0 ? [-Infinity, edge] : [edge, Infinity];
  }
  return [-Infinity, Infinity];
}

function smoothPointSlides(segments, sideWidths, edgeRates, isClosed, terminalCaps) {
  const count = segments.length;
  const unit = (from, to) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    return length > 1e-9 ? { x: dx / length, y: dy / length } : null;
  };
  const fitError = (
    i,
    side,
    sign,
    startShift,
    endShift,
    flatAt = null,
    startTurn = 0,
    endTurn = 0
  ) => {
    const segment = segments[i];
    const controls = segment.controlPoints;
    const p0 = segment.startPoint;
    const p3 = segment.endPoint;
    const t0 = unit(p0, controls[0]);
    const t1 = unit(controls[controls.length - 1], p3);
    if (!t0 || !t1) return null;
    const axis0 = rotateVector(t0, startTurn);
    const travel1 = rotateVector(t1, endTurn);
    const w0 = sign * sideWidths[i].start[side];
    const w1 = sign * sideWidths[i].end[side];
    const q0 = {
      x: p0.x + t0.y * w0 + t0.x * startShift,
      y: p0.y - t0.x * w0 + t0.y * startShift,
    };
    const q3 = {
      x: p3.x + t1.y * w1 + t1.x * endShift,
      y: p3.y - t1.x * w1 + t1.y * endShift,
    };
    const u1 = { x: -travel1.x, y: -travel1.y };
    const rates = edgeRates[i][side];
    const m0 = flatAt === "start" ? 0 : sign * rates.start.rate * rates.length;
    const m1 = flatAt === "end" ? 0 : sign * rates.end.rate * rates.length;
    const result = solveNaturalHandles({
      ribbonControlPoints: [p0, controls[0], controls[controls.length - 1], p3],
      startSignedWidth: w0,
      endSignedWidth: w1,
      startWidthRate: m0,
      endWidthRate: m1,
      startOutlinePoint: q0,
      endOutlinePoint: q3,
      startHandleDirection: axis0,
      endHandleDirection: u1,
      handleDomain: buildHandleDomain(q0, q3, axis0, u1),
    });
    // Measured to the drawn curve: the solve's own error is square to the ribbon and cannot see a slide along the curve.
    const drawn = [
      q0,
      {
        x: q0.x + axis0.x * result.startLength,
        y: q0.y + axis0.y * result.startLength,
      },
      { x: q3.x + u1.x * result.endLength, y: q3.y + u1.y * result.endLength },
      q3,
    ];
    return meanSquaredEdgeDistance(
      [p0, controls[0], controls[controls.length - 1], p3],
      w0,
      w1,
      m0,
      m1,
      drawn
    );
  };
  for (let i = 0; i < count; i++) {
    if (!isClosed && i === 0) continue;
    const prev = (i - 1 + count) % count;
    if (prev === i) continue;
    const point = segments[i].startPoint;
    if (!point.smooth || point.edgePointAngleLock) continue;
    for (const [side, sign] of [
      ["left", 1],
      ["right", -1],
    ]) {
      const start = edgeRates[i][side].start;
      if (!start.slides || sideWidths[i].start[side] < 0.5) continue;
      const h = SMOOTH_SLIDE_PROBE;
      // Best on-curve place with the width changing as it does, or flat.
      const best = (flat) => {
        const probes = (fit) => [fit(-h), fit(0), fit(h)];
        const arriving = probes((shift) =>
          fitError(prev, side, sign, 0, shift, flat ? "end" : null)
        );
        const leaving = probes((shift) =>
          fitError(i, side, sign, shift, 0, flat ? "start" : null)
        );
        if ([...arriving, ...leaving].some((value) => value === null)) return null;
        const qa = quadraticThroughProbes(...arriving, h);
        const qb = quadraticThroughProbes(...leaving, h);
        const ceiling = (q) => (Math.sqrt(Math.max(q.c, 0)) + SLIDE_ANCHOR) ** 2;
        const [loA, hiA] = quadraticSublevel(qa, ceiling(qa));
        const [loB, hiB] = quadraticSublevel(qb, ceiling(qb));
        const lo = Math.min(0, Math.max(loA, loB));
        const hi = Math.max(0, Math.min(hiA, hiB));
        const curvature =
          Math.max(qa.a, 0) + Math.max(qb.a, 0) + SMOOTH_SLIDE_COST + SLIDE_MIN_BEND;
        const vertex = -(qa.b + qb.b) / (2 * curvature);
        return { place: Math.max(lo, Math.min(hi, vertex)), lo, hi };
      };
      // The slide is the best place with the width change minus without it, so untapered strokes never slide.
      const changing = best(false);
      const flat = best(true);
      if (!changing || !flat) continue;
      const slide = Math.max(
        changing.lo,
        Math.min(changing.hi, changing.place - flat.place)
      );
      start.slide = slide;
      edgeRates[prev][side].end.slide = slide;
    }
  }

  // Terminals: the on-curve slides first, up to TERMINAL_SLIDE_LIMIT, on straight-across caps only; then the handle turns by the part that pays off (full turn costs TURN_COST).
  if (isClosed || !count) return;
  for (const [i, end, capStyle] of [
    [0, "start", terminalCaps.start],
    [count - 1, "end", terminalCaps.end],
  ]) {
    const segment = segments[i];
    const controls = segment.controlPoints;
    if (!controls.length) continue;
    const point = end === "start" ? segment.startPoint : segment.endPoint;
    if (point.edgePointAngleLock) continue;
    const canSlide = capStyle === "butt" || capStyle === "sharp";
    const travel =
      end === "start"
        ? unit(segment.startPoint, controls[0])
        : unit(controls[controls.length - 1], segment.endPoint);
    if (!travel) continue;
    for (const [side, sign] of [
      ["left", 1],
      ["right", -1],
    ]) {
      const rates = edgeRates[i][side][end];
      if (!rates.turns || sideWidths[i][end][side] < 0.5) continue;
      const full = turnedEdgeDirection(
        travel,
        sign * sideWidths[i][end][side],
        sign * rates.rate,
        rates.curvature
      );
      const fullTurn = Math.atan2(
        travel.x * full.y - travel.y * full.x,
        travel.x * full.x + travel.y * full.y
      );
      const error = (shift, turn, flat = false) =>
        end === "start"
          ? fitError(i, side, sign, shift, 0, flat ? "start" : null, turn, 0)
          : fitError(i, side, sign, 0, shift, flat ? "end" : null, 0, turn);
      const h = SMOOTH_SLIDE_PROBE;
      let slide = 0;
      if (canSlide) {
        const place = (flat) => {
          const values = [-h, 0, h].map((shift) => error(shift, 0, flat));
          if (values.some((value) => value === null)) return null;
          const q = quadraticThroughProbes(...values, h);
          return -q.b / (2 * (Math.max(q.a, 0) + SMOOTH_SLIDE_COST + SLIDE_MIN_BEND));
        };
        const changing = place(false);
        const flat = place(true);
        if (changing !== null && flat !== null) {
          slide = Math.max(
            -TERMINAL_SLIDE_LIMIT,
            Math.min(TERMINAL_SLIDE_LIMIT, changing - flat)
          );
        }
      }
      const most = Math.min(1, TERMINAL_MAX_TURN / Math.max(Math.abs(fullTurn), 1e-9));
      let fraction = most;
      if (Math.abs(fullTurn) > 1e-9) {
        const values = [0, 0.5, 1].map((f) => error(slide, f * fullTurn));
        if (values.every((value) => value !== null)) {
          // Quadratic in the fraction through 0, 1/2, 1, centred on 1/2.
          const q = quadraticThroughProbes(...values, 0.5);
          const bend = Math.max(q.a, 0) + TURN_COST;
          // TURN_COST * f^2 has slope TURN_COST at 1/2.
          const vertex = 0.5 - (q.b + TURN_COST) / (2 * bend);
          fraction = Math.max(0, Math.min(most, vertex));
        }
      }
      rates.slide = slide;
      rates.turnFraction = fraction;
    }
  }
}

// Signed end curvature, positive toward the side a positive width offsets away from, so 1 + w k is the edge's relative speed.
function cubicEndCurvature(points, t) {
  const [p0, p1, p2, p3] = points;
  const first = t === 0 ? vector.subVectors(p1, p0) : vector.subVectors(p3, p2);
  const second =
    t === 0
      ? { x: p2.x - 2 * p1.x + p0.x, y: p2.y - 2 * p1.y + p0.y }
      : { x: p3.x - 2 * p2.x + p1.x, y: p3.y - 2 * p2.y + p1.y };
  const d = { x: 3 * first.x, y: 3 * first.y };
  const dd = { x: 6 * second.x, y: 6 * second.y };
  const speed = Math.hypot(d.x, d.y);
  return speed > 0 ? (d.x * dd.y - d.y * dd.x) / speed ** 3 : 0;
}

// Edge direction at an on-curve: the ribbon's travel direction turned by the width rate.
function turnedEdgeDirection(travel, signedWidth, signedRate, curvature) {
  const along = Math.max(1 + signedWidth * curvature, 0);
  const normal = { x: travel.y, y: -travel.x };
  return vector.normalizeVector({
    x: travel.x * along + normal.x * signedRate,
    y: travel.y * along + normal.y * signedRate,
  });
}

function coupledHalfWidths(segments, isClosed, defaultWidth, contourCapStyle) {
  const groups = collectTiedEdgePointGroups(
    segments,
    isClosed,
    (point) => point.widthTied !== false,
    collectSerifTerminals(segments, isClosed, contourCapStyle)
  );
  const sharedByGroup = new Map();
  const coupled = new Map();
  for (const [point, group] of groups) {
    let shared = sharedByGroup.get(group);
    if (!shared) {
      shared = {};
      for (const side of ["left", "right"]) {
        shared[side] = meanHalfWidth(group, (member) =>
          getPointHalfWidth(member, defaultWidth, side)
        );
      }
      sharedByGroup.set(group, shared);
    }
    coupled.set(point, shared);
  }
  return coupled;
}

// Corner join: `normal` on the bisector, `miterScale` half-widths to where the carried-on edges meet (Infinity for parallel arms), and the arms' directions.
function calculateCornerJoin(segment1, segment2) {
  let dir1;
  if (segment1.controlPoints.length === 0) {
    dir1 = vector.normalizeVector(
      vector.subVectors(segment1.endPoint, segment1.startPoint)
    );
  } else {
    const bezier1 = createBezierFromPoints([
      segment1.startPoint,
      ...segment1.controlPoints,
      segment1.endPoint,
    ]);
    const deriv1 = bezier1.derivative(1);
    dir1 = vector.normalizeVector({ x: deriv1.x, y: deriv1.y });
  }

  let dir2;
  if (segment2.controlPoints.length === 0) {
    dir2 = vector.normalizeVector(
      vector.subVectors(segment2.endPoint, segment2.startPoint)
    );
  } else {
    const bezier2 = createBezierFromPoints([
      segment2.startPoint,
      ...segment2.controlPoints,
      segment2.endPoint,
    ]);
    const deriv2 = bezier2.derivative(0);
    dir2 = vector.normalizeVector({ x: deriv2.x, y: deriv2.y });
  }

  // Edges carried along their arms meet on the bisector at half-width / cos(half turn); a plain half-width would leave the corner open. Shared with the offset drag.
  const miter = cornerMiter(dir1, dir2);
  return { normal: miter.normal, miterScale: miter.scale, dir1, dir2 };
}

// Past the miter limit (per side) each arm ends at its own edge end. Limit and test come from offset-contour.js.
const cornerIsHeld = cornerMiterIsHeld;

// Normal and reach for a forced edge point: half-width / cos(turn), or the outline would fall inside its own edge.
function lockedPlacement(point, forcedNormal, unlockedNormal) {
  return {
    normal: forcedNormal,
    scale: edgePointAngleLockReach(point, forcedNormal, unlockedNormal),
  };
}

// A corner side's endpoint: the apex on the bisector, unless the inner edges overlap (joinInnerCornersOnSide) or the outer side passes the miter limit;
// then each arm ends at its own edge end (`perArm`).
function cornerSidePlacement(join, sideSign, joinPlace, ownPlace, locked) {
  if (!join) {
    return { ...joinPlace, perArm: false };
  }
  if (locked) {
    // A forced edge point replaces the bisector: each arm ends on it. Opposite sides give a flat face; the same side lands together.
    return { ...ownPlace, perArm: true };
  }
  if (!cornerSideIsOuter(join.dir1, join.dir2, sideSign)) {
    return { ...ownPlace, perArm: true };
  }
  if (cornerIsHeld(join.miterScale)) {
    // A gap between edge ends: no crossing, both stay, joined by a straight.
    return { ...ownPlace, perArm: true };
  }
  return {
    normal: joinPlace.normal,
    scale: joinPlace.scale * join.miterScale,
    perArm: false,
  };
}

function createBezierFromPoints(points) {
  if (points.length === 2) {
    // bezier-js needs the point-array form for lines.
    return new Bezier([
      { x: points[0].x, y: points[0].y },
      { x: points[1].x, y: points[1].y },
    ]);
  } else if (points.length === 3) {
    return new Bezier(
      points[0].x,
      points[0].y,
      points[1].x,
      points[1].y,
      points[2].x,
      points[2].y
    );
  } else if (points.length === 4) {
    return new Bezier(
      points[0].x,
      points[0].y,
      points[1].x,
      points[1].y,
      points[2].x,
      points[2].y,
      points[3].x,
      points[3].y
    );
  } else {
    const p0 = points[0];
    const p3 = points[points.length - 1];
    const p1 = points[1];
    const p2 = points[points.length - 2];
    return new Bezier(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
  }
}

function normalizeCapStyle(style) {
  if (!style) return "butt";
  return style;
}

function getSegmentTangent(segment, position) {
  if (segment.controlPoints.length === 0) {
    const direction = vector.normalizeVector(
      vector.subVectors(segment.endPoint, segment.startPoint)
    );
    return direction;
  }
  const bezier = createBezierFromPoints([
    segment.startPoint,
    ...segment.controlPoints,
    segment.endPoint,
  ]);
  const t = position === "start" ? 0 : 1;
  const deriv = bezier.derivative(t);
  return vector.normalizeVector({ x: deriv.x, y: deriv.y });
}

function getFirstOnCurvePoint(points) {
  if (!points) return null;
  for (const point of points) {
    if (!point.type) return point;
  }
  return null;
}

function getLastOnCurvePoint(points) {
  if (!points) return null;
  for (let i = points.length - 1; i >= 0; i--) {
    if (!points[i].type) return points[i];
  }
  return null;
}

function getSideHandleDirection(points, position) {
  if (!points || points.length < 2) return null;
  if (position === "start") {
    const startIdx = points.findIndex((p) => p && !p.type);
    if (startIdx < 0) return null;
    const startPoint = points[startIdx];
    for (let i = startIdx + 1; i < points.length; i++) {
      const point = points[i];
      if (!point) continue;
      // A straight edge's direction is the line to the next point.
      const dir = { x: point.x - startPoint.x, y: point.y - startPoint.y };
      const len = Math.hypot(dir.x, dir.y);
      if (len > 0.001) {
        return { x: dir.x / len, y: dir.y / len };
      }
      if (!point.type) break;
    }
    return null;
  }

  const endIdx = (() => {
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i] && !points[i].type) return i;
    }
    return -1;
  })();
  if (endIdx < 0) return null;
  const endPoint = points[endIdx];
  for (let i = endIdx - 1; i >= 0; i--) {
    const point = points[i];
    if (!point) continue;
    const dir = { x: point.x - endPoint.x, y: point.y - endPoint.y };
    const len = Math.hypot(dir.x, dir.y);
    if (len > 0.001) {
      return { x: dir.x / len, y: dir.y / len };
    }
    if (!point.type) break;
  }
  return null;
}

// Attaches a sharp cap's corner. On a curve it is a new point; on a straight the old end point is replaced, or the outline could double back.
function attachSharpCapPoint(side, position, corner) {
  if (!corner) {
    return;
  }
  const endIndex =
    position === "start"
      ? side.findIndex((point) => point && !point.type)
      : (() => {
          for (let i = side.length - 1; i >= 0; i--) {
            if (side[i] && !side[i].type) {
              return i;
            }
          }
          return -1;
        })();
  const endPoint = endIndex >= 0 ? side[endIndex] : null;
  const neighbour = position === "start" ? side[endIndex + 1] : side[endIndex - 1];
  if (
    endPoint &&
    neighbour &&
    !neighbour.type &&
    isCollinear(corner, endPoint, neighbour)
  ) {
    side[endIndex] = { ...endPoint, x: corner.x, y: corner.y };
    return;
  }
  if (position === "start") {
    side.unshift(corner);
  } else {
    side.push(corner);
  }
}

// Within a unit: rounded generated points miss the line slightly.
function isCollinear(a, b, c) {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const span = Math.hypot(c.x - a.x, c.y - a.y);
  return span > 0.001 && Math.abs(cross) / span < 1;
}

// Which side carries the tilt: a positive angle pushes the left edge out. A collapsed side cannot, so the live side carries it reversed.
function sharpCapTilt(angle, leftHalfWidth, rightHalfWidth, delta) {
  let moveLeft = angle > 0;
  const leftCollapsed = leftHalfWidth < 0.5 && rightHalfWidth > 0.5;
  const rightCollapsed = rightHalfWidth < 0.5 && leftHalfWidth > 0.5;
  if (leftCollapsed && moveLeft) {
    return { moveLeft: false, delta: -delta };
  }
  if (rightCollapsed && !moveLeft) {
    return { moveLeft: true, delta: -delta };
  }
  return { moveLeft, delta };
}

function createSharpCapPoint(basePoint, handleDir, capTangent, baseDistance, delta) {
  if (!basePoint) return null;
  const hasDistance = baseDistance > 0.001;
  const hasDelta = Math.abs(delta) > 0.001;
  if (!hasDistance && !hasDelta) {
    return { x: basePoint.x, y: basePoint.y, smooth: false };
  }
  let dir = handleDir;
  if (!dir || Math.hypot(dir.x, dir.y) < 0.001) {
    dir = capTangent;
  }
  let denom = dir.x * capTangent.x + dir.y * capTangent.y;
  if (denom < 0) {
    dir = { x: -dir.x, y: -dir.y };
    denom = -denom;
  }
  let t = baseDistance;
  if (hasDelta) {
    if (denom < 0.001) {
      const total = baseDistance + delta;
      return {
        x: Math.round(basePoint.x + capTangent.x * total),
        y: Math.round(basePoint.y + capTangent.y * total),
        smooth: false,
      };
    }
    t += delta / denom;
  }
  if (!(Math.abs(t) > 0.001)) {
    return { x: basePoint.x, y: basePoint.y, smooth: false };
  }
  return {
    x: Math.round(basePoint.x + dir.x * t),
    y: Math.round(basePoint.y + dir.y * t),
    smooth: false,
  };
}

function getNextOnCurvePoint(points, startIndex) {
  if (!points) return null;
  for (let i = startIndex + 1; i < points.length; i++) {
    if (points[i] && !points[i].type) return points[i];
  }
  return null;
}

function getPreviousOnCurvePoint(points, startIndex) {
  if (!points) return null;
  for (let i = startIndex - 1; i >= 0; i--) {
    if (points[i] && !points[i].type) return points[i];
  }
  return null;
}

function getRoundCapFrame({ endpointTangent, capRadiusRatio, capWidth, position }) {
  const clampedCapRadiusRatio = Math.min(
    Math.max(capRadiusRatio, 0),
    MAX_CAP_RADIUS_RATIO
  );
  const radiusFactor =
    MAX_CAP_RADIUS_RATIO > 0 ? clampedCapRadiusRatio / MAX_CAP_RADIUS_RATIO : 0;
  const maxProjectionShift = Math.max(capWidth / 2 - capWidth / 128, 0);
  const trimDistance = maxProjectionShift * radiusFactor;
  const capTangent =
    position === "start"
      ? { x: -endpointTangent.x, y: -endpointTangent.y }
      : endpointTangent;
  return { radiusFactor, maxProjectionShift, trimDistance, capTangent };
}

function solveTerminalSplitForDistance(bezier, fromEnd, trimDistance) {
  const totalLength = bezier.length();
  if (!(totalLength > 0.001)) {
    return fromEnd ? 1 : 0;
  }

  const clampedTrimDistance = Math.min(Math.max(trimDistance, 0), totalLength);
  const targetLength = fromEnd
    ? totalLength - clampedTrimDistance
    : clampedTrimDistance;
  // Exact ends; the search below stops within half a unit.
  if (targetLength <= 0) {
    return 0;
  }
  if (targetLength >= totalLength) {
    return 1;
  }

  let low = 0;
  let high = 1;
  let bestT = fromEnd ? 1 : 0;
  let bestError = Infinity;

  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2;
    const split = bezier.split(mid);
    const leftLength = split.left.length();
    const error = Math.abs(leftLength - targetLength);

    if (error < bestError) {
      bestError = error;
      bestT = mid;
    }
    if (error <= 0.5 || high - low <= 1e-4) {
      break;
    }
    if (leftLength < targetLength) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return bestT;
}

function cloneRoundCapPoint(point) {
  return point ? { ...point } : null;
}

// Re-attaches provenance after the round-cap split rebuilds the points.
function withRoundCapProvenance(point, sourcePoint) {
  if (point && sourcePoint?._provenance) {
    point._provenance = { ...sourcePoint._provenance };
  }
  if (point && sourcePoint?._authoredAdjustment) {
    point._authoredAdjustment = { ...sourcePoint._authoredAdjustment };
  }
  return point;
}

function buildSplitOffCurve(point, sourceHandle = null) {
  const offCurve = {
    x: point.x,
    y: point.y,
    type: "cubic",
  };
  if (sourceHandle?._axis) {
    offCurve._axis = { x: sourceHandle._axis.x, y: sourceHandle._axis.y };
  }
  return offCurve;
}

function buildInsertedRoundCapPoint(point) {
  return {
    x: point.x,
    y: point.y,
    smooth: true,
  };
}

function isUsableDirection(direction) {
  return !!direction && Math.hypot(direction.x, direction.y) > 0.001;
}

function resolveRoundCapFallbackDirection(fallbackDirections) {
  const candidateDirections = [
    fallbackDirections?.endpointTangent,
    fallbackDirections?.chordDirection,
    fallbackDirections?.capTangent,
  ];
  for (const direction of candidateDirections) {
    if (isUsableDirection(direction)) {
      return vector.normalizeVector(direction);
    }
  }
  return { x: 1, y: 0 };
}

function getRoundCapTerminalSegment(points, sidePosition) {
  if (!points?.length) {
    return null;
  }

  if (sidePosition === "start") {
    const startIndex = points.findIndex((point) => point && !point.type);
    if (startIndex < 0) {
      return null;
    }
    for (let endIndex = startIndex + 1; endIndex < points.length; endIndex++) {
      if (points[endIndex] && !points[endIndex].type) {
        return {
          segmentStartIndex: startIndex,
          segmentEndIndex: endIndex,
          segmentPoints: points.slice(startIndex, endIndex + 1),
        };
      }
    }
    return null;
  }

  let segmentEndIndex = -1;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i] && !points[i].type) {
      segmentEndIndex = i;
      break;
    }
  }
  if (segmentEndIndex < 0) {
    return null;
  }
  for (let startIndex = segmentEndIndex - 1; startIndex >= 0; startIndex--) {
    if (points[startIndex] && !points[startIndex].type) {
      return {
        segmentStartIndex: startIndex,
        segmentEndIndex,
        segmentPoints: points.slice(startIndex, segmentEndIndex + 1),
      };
    }
  }
  return null;
}

function splitTerminalSideForRoundCap(
  sidePoints,
  sidePosition,
  trimDistance,
  fallbackDirections,
  // Minimum leftover after a cut: a round cap keeps a unit (its tip uses the piece's direction); a serif may release at the edge point end.
  { minimumTrim = 1 } = {}
) {
  const terminalSegment = getRoundCapTerminalSegment(sidePoints, sidePosition);
  if (!terminalSegment) {
    return null;
  }

  const { segmentStartIndex, segmentEndIndex, segmentPoints } = terminalSegment;
  const fromEnd = sidePosition === "end";
  const referenceEndpointIndex = fromEnd ? segmentEndIndex : segmentStartIndex;
  const referenceEndpoint = cloneRoundCapPoint(sidePoints[referenceEndpointIndex]);
  const fallbackDirection = resolveRoundCapFallbackDirection(fallbackDirections);
  const startPoint = segmentPoints[0];
  const endPoint = segmentPoints[segmentPoints.length - 1];
  const chordVector = vector.subVectors(endPoint, startPoint);
  const segmentBezier =
    segmentPoints.length === 2 || segmentPoints.length === 4
      ? createBezierFromPoints(segmentPoints)
      : null;
  const terminalSegmentLength = segmentBezier
    ? segmentBezier.length()
    : Math.hypot(chordVector.x, chordVector.y);

  let effectiveTrimDistance = Math.min(
    Math.max(trimDistance, 0),
    terminalSegmentLength
  );
  if (terminalSegmentLength >= 2 && effectiveTrimDistance < minimumTrim) {
    effectiveTrimDistance = minimumTrim;
  }

  const synthesizeInsertedPoint = () => {
    const insertedPoint = withRoundCapProvenance(
      buildInsertedRoundCapPoint({
        x: referenceEndpoint.x - fallbackDirection.x,
        y: referenceEndpoint.y - fallbackDirection.y,
      }),
      referenceEndpoint
    );
    const rewrittenSegment = fromEnd
      ? [cloneRoundCapPoint(startPoint), insertedPoint, referenceEndpoint]
      : [referenceEndpoint, insertedPoint, cloneRoundCapPoint(endPoint)];
    const rewrittenSidePoints = [
      ...sidePoints.slice(0, segmentStartIndex),
      ...rewrittenSegment,
      ...sidePoints.slice(segmentEndIndex + 1),
    ];
    return {
      sidePoints: rewrittenSidePoints,
      insertedPointIndex: fromEnd ? segmentStartIndex + 1 : segmentStartIndex + 1,
      insertedPoint,
      referenceEndpointIndex: fromEnd ? segmentStartIndex + 2 : segmentStartIndex,
      referenceEndpoint,
      tangentToEndpoint: fallbackDirection,
    };
  };

  if (terminalSegmentLength < 2) {
    return synthesizeInsertedPoint();
  }

  if (segmentPoints.length === 2) {
    const lineDirection = vector.normalizeVector(chordVector);
    if (!isUsableDirection(lineDirection)) {
      return synthesizeInsertedPoint();
    }
    const t = effectiveTrimDistance / terminalSegmentLength;
    const interpolationT = fromEnd ? 1 - t : t;
    const insertedCoords = vector.interpolateVectors(
      startPoint,
      endPoint,
      interpolationT
    );
    let insertedPoint = buildInsertedRoundCapPoint(insertedCoords);
    if (
      minimumTrim > 0 &&
      vector.distance(insertedPoint, referenceEndpoint) < minimumTrim
    ) {
      insertedPoint = buildInsertedRoundCapPoint({
        x: referenceEndpoint.x - fallbackDirection.x,
        y: referenceEndpoint.y - fallbackDirection.y,
      });
    }
    withRoundCapProvenance(insertedPoint, referenceEndpoint);
    const tangentToEndpoint = fromEnd
      ? lineDirection
      : { x: -lineDirection.x, y: -lineDirection.y };
    const rewrittenSegment = fromEnd
      ? [cloneRoundCapPoint(startPoint), insertedPoint, referenceEndpoint]
      : [referenceEndpoint, insertedPoint, cloneRoundCapPoint(endPoint)];
    const rewrittenSidePoints = [
      ...sidePoints.slice(0, segmentStartIndex),
      ...rewrittenSegment,
      ...sidePoints.slice(segmentEndIndex + 1),
    ];
    return {
      sidePoints: rewrittenSidePoints,
      insertedPointIndex: segmentStartIndex + 1,
      insertedPoint,
      referenceEndpointIndex: fromEnd ? segmentStartIndex + 2 : segmentStartIndex,
      referenceEndpoint,
      tangentToEndpoint,
    };
  }

  if (segmentPoints.length !== 4) {
    return synthesizeInsertedPoint();
  }

  const bezier = segmentBezier ?? createBezierFromPoints(segmentPoints);
  const splitT = solveTerminalSplitForDistance(bezier, fromEnd, effectiveTrimDistance);
  return (
    splitTerminalSideAtT(sidePoints, sidePosition, terminalSegment, bezier, splitT, {
      fallbackDirection,
    }) ?? synthesizeInsertedPoint()
  );
}

// Cuts a terminal segment at t and rewrites the side. Null without a usable tangent; the caller then synthesizes a point.
function splitTerminalSideAtT(
  sidePoints,
  sidePosition,
  terminalSegment,
  bezier,
  splitT,
  { publishConstructionSegment = true, fallbackDirection } = {}
) {
  const { segmentStartIndex, segmentEndIndex, segmentPoints } = terminalSegment;
  const fromEnd = sidePosition === "end";
  const referenceEndpointIndex = fromEnd ? segmentEndIndex : segmentStartIndex;
  const referenceEndpoint = cloneRoundCapPoint(sidePoints[referenceEndpointIndex]);
  const startPoint = segmentPoints[0];
  const endPoint = segmentPoints[segmentPoints.length - 1];
  const derivative = bezier.derivative(splitT);
  const derivativeDirection = vector.normalizeVector({
    x: derivative.x,
    y: derivative.y,
  });
  if (!isUsableDirection(derivativeDirection)) {
    return null;
  }

  const split = bezier.split(splitT);
  const leftPoints = split.left.points.map((point) => ({ x: point.x, y: point.y }));
  const rightPoints = split.right.points.map((point) => ({ x: point.x, y: point.y }));
  let insertedPoint = buildInsertedRoundCapPoint(leftPoints[leftPoints.length - 1]);
  if (fallbackDirection && vector.distance(insertedPoint, referenceEndpoint) < 1) {
    insertedPoint = buildInsertedRoundCapPoint({
      x: referenceEndpoint.x - fallbackDirection.x,
      y: referenceEndpoint.y - fallbackDirection.y,
    });
  }

  const tangentToEndpoint = fromEnd
    ? derivativeDirection
    : { x: -derivativeDirection.x, y: -derivativeDirection.y };
  // New handles inherit the adjacent handles' provenance; the inserted on-curve stands in for the endpoint.
  const originalHandle1 = segmentPoints[1];
  const originalHandle2 = segmentPoints[2];
  withRoundCapProvenance(insertedPoint, referenceEndpoint);
  // Keeps the untrimmed segment so the curvature gizmo measures the curve the pin governs.
  if (publishConstructionSegment && insertedPoint._provenance) {
    insertedPoint._provenance.constructionSegment = segmentPoints.map((point) => ({
      x: point.x,
      y: point.y,
    }));
  }
  // Handles beside the cut are tangent; stamp their axes.
  const axisFromInserted = (point) => {
    const direction = vector.normalizeVector({
      x: point.x - insertedPoint.x,
      y: point.y - insertedPoint.y,
    });
    return isUsableDirection(direction) ? direction : null;
  };
  const stampAxis = (offCurve, axis) => {
    if (axis) offCurve._axis = { x: axis.x, y: axis.y };
    return offCurve;
  };
  const rewrittenSegment = [
    cloneRoundCapPoint(startPoint),
    withRoundCapProvenance(
      buildSplitOffCurve(leftPoints[1], originalHandle1),
      originalHandle1
    ),
    withRoundCapProvenance(
      stampAxis(buildSplitOffCurve(leftPoints[2]), axisFromInserted(leftPoints[2])),
      originalHandle2
    ),
    insertedPoint,
    withRoundCapProvenance(
      stampAxis(buildSplitOffCurve(rightPoints[1]), axisFromInserted(rightPoints[1])),
      originalHandle1
    ),
    withRoundCapProvenance(
      buildSplitOffCurve(rightPoints[2], originalHandle2),
      originalHandle2
    ),
    cloneRoundCapPoint(endPoint),
  ];
  const rewrittenSidePoints = [
    ...sidePoints.slice(0, segmentStartIndex),
    ...rewrittenSegment,
    ...sidePoints.slice(segmentEndIndex + 1),
  ];

  return {
    sidePoints: rewrittenSidePoints,
    insertedPointIndex: segmentStartIndex + 3,
    insertedPoint,
    referenceEndpointIndex: fromEnd ? segmentStartIndex + 6 : segmentStartIndex,
    referenceEndpoint,
    tangentToEndpoint,
  };
}

// Splits at a known parameter: a serif releases on the wall, and solving for a distance would add the half-unit tolerance.
function splitTerminalSideAtParameter(
  sidePoints,
  sidePosition,
  parameter,
  fallbackDirections
) {
  const terminalSegment = getRoundCapTerminalSegment(sidePoints, sidePosition);
  if (!terminalSegment) {
    return null;
  }
  const { segmentPoints } = terminalSegment;
  // For a line, distance is proportional to t, so the distance split is exact.
  if (segmentPoints.length === 2) {
    const length = vector.distance(segmentPoints[0], segmentPoints[1]);
    return splitTerminalSideForRoundCap(
      sidePoints,
      sidePosition,
      parameter * length,
      fallbackDirections,
      { minimumTrim: 0 }
    );
  }
  if (segmentPoints.length !== 4) {
    return null;
  }
  const bezier = createBezierFromPoints(segmentPoints);
  // Start terminals already run from the edge point into the stroke; end terminals the other way.
  const splitT = sidePosition === "end" ? 1 - parameter : parameter;
  // No floor or nudge: a collapsed serif may release at the edge point end. The degenerate piece is dropped at emission.
  return (
    splitTerminalSideAtT(sidePoints, sidePosition, terminalSegment, bezier, splitT, {
      // The pin governs the surviving piece, so no construction segment is published.
      publishConstructionSegment: false,
    }) ??
    // Only without a usable tangent (a collapsed handle); then the distance split's point is used.
    splitTerminalSideForRoundCap(sidePoints, sidePosition, 0, fallbackDirections, {
      minimumTrim: 0,
    })
  );
}

function trimSideForRoundCapEmission(sidePoints, sidePosition, referenceEndpointIndex) {
  const emitted = [...sidePoints];
  emitted.splice(referenceEndpointIndex, 1);
  if (sidePosition === "start") {
    while (emitted.length && emitted[0]?.type) {
      emitted.shift();
    }
  } else if (sidePosition === "end") {
    while (emitted.length && emitted[emitted.length - 1]?.type) {
      emitted.pop();
    }
  }
  return emitted;
}

function buildRoundCapEndpoint(point) {
  return {
    x: Math.round(point.x),
    y: Math.round(point.y),
    smooth: true,
    skipColinear: true,
  };
}

function buildRoundCapTipPoint(point) {
  return {
    x: Math.round(point.x),
    y: Math.round(point.y),
    smooth: true,
  };
}

function serializeRoundCapDebugPoint(point) {
  if (!point) return null;
  const serialized = {
    x: point.x,
    y: point.y,
  };
  if (point.type !== undefined) serialized.type = point.type;
  if (point.smooth !== undefined) serialized.smooth = point.smooth;
  if (point.skipColinear !== undefined) serialized.skipColinear = point.skipColinear;
  return serialized;
}

function orientDirectionToward(direction, targetVector) {
  if (!isUsableDirection(direction)) {
    return resolveRoundCapFallbackDirection({ endpointTangent: targetVector });
  }
  if (!isUsableDirection(targetVector)) {
    return vector.normalizeVector(direction);
  }
  const normalizedDirection = vector.normalizeVector(direction);
  const normalizedTarget = vector.normalizeVector(targetVector);
  const dot =
    normalizedDirection.x * normalizedTarget.x +
    normalizedDirection.y * normalizedTarget.y;
  return dot >= 0
    ? normalizedDirection
    : { x: -normalizedDirection.x, y: -normalizedDirection.y };
}

function buildRoundCapSegment(
  startPoint,
  startDir,
  endPoint,
  endDir,
  tension,
  debugContext = null,
  debugLabel = null
) {
  const segmentDebugBase = {
    phase: "round-cap-segment",
    label: debugLabel,
    startPoint: serializeRoundCapDebugPoint(startPoint),
    endPoint: serializeRoundCapDebugPoint(endPoint),
    startDir,
    endDir,
    tension,
  };
  if (
    !isUsableDirection(startDir) ||
    !isUsableDirection(endDir) ||
    vector.distance(startPoint, endPoint) < 0.001
  ) {
    logRibbonDebug(debugContext, {
      ...segmentDebugBase,
      degenerate: true,
      reason: !isUsableDirection(startDir)
        ? "invalid-start-dir"
        : !isUsableDirection(endDir)
          ? "invalid-end-dir"
          : "coincident-points",
    });
    return [cloneRoundCapPoint(endPoint)];
  }

  const handleLengths = computeTunniHandleLengths(
    startPoint,
    startDir,
    endPoint,
    endDir,
    tension
  );
  if (
    !Number.isFinite(handleLengths.startLen) ||
    !Number.isFinite(handleLengths.endLen)
  ) {
    logRibbonDebug(debugContext, {
      ...segmentDebugBase,
      degenerate: true,
      reason: "invalid-handle-lengths",
      handleLengths,
    });
    return [cloneRoundCapPoint(endPoint)];
  }

  const handleOut = {
    x: Math.round(startPoint.x + startDir.x * handleLengths.startLen),
    y: Math.round(startPoint.y + startDir.y * handleLengths.startLen),
    type: "cubic",
  };
  const handleIn = {
    x: Math.round(endPoint.x + endDir.x * handleLengths.endLen),
    y: Math.round(endPoint.y + endDir.y * handleLengths.endLen),
    type: "cubic",
  };
  const segmentPoints = [handleOut, handleIn, cloneRoundCapPoint(endPoint)];
  logRibbonDebug(debugContext, {
    ...segmentDebugBase,
    degenerate: false,
    chordLength: vector.distance(startPoint, endPoint),
    handleLengths,
    segmentPoints: segmentPoints.map(serializeRoundCapDebugPoint),
  });
  return segmentPoints;
}

function buildRoundCapGeometry({
  position,
  insertedLeft,
  insertedRight,
  leftTangentToEndpoint,
  rightTangentToEndpoint,
  referenceLeft,
  referenceRight,
  capTangent,
  capTension,
  radiusFactor,
  capWidth,
  preserveCoincidentMaxRadiusEndpoints = false,
  debugContext = null,
}) {
  const referenceSpan = vector.subVectors(referenceLeft, referenceRight);
  const rawCapNormal = vector.normalizeVector(referenceSpan);
  const fallbackCapNormal = vector.normalizeVector(vector.rotateVector90CW(capTangent));
  const canUseRawCapNormal = isUsableDirection(rawCapNormal);
  const canUseFallbackCapNormal = isUsableDirection(fallbackCapNormal);
  const capNormal = canUseRawCapNormal
    ? rawCapNormal
    : canUseFallbackCapNormal
      ? fallbackCapNormal
      : null;

  const normalShift = (capWidth / 2) * radiusFactor;
  const zeroWidthCap = !(capWidth > 0.001);
  let finalEndpoints = null;
  let tipPoint = null;
  let isMergedTip = false;
  let preCollapseRight = null;
  let preCollapseLeft = null;
  let coincidentEndpointAxis = null;

  if (!zeroWidthCap && capNormal) {
    preCollapseRight = buildRoundCapEndpoint({
      x: referenceRight.x + capNormal.x * normalShift,
      y: referenceRight.y + capNormal.y * normalShift,
    });
    preCollapseLeft = buildRoundCapEndpoint({
      x: referenceLeft.x - capNormal.x * normalShift,
      y: referenceLeft.y - capNormal.y * normalShift,
    });

    const coincidentPreCollapseEndpoints =
      vector.distance(preCollapseRight, preCollapseLeft) <= 0.5;
    const shouldKeepCoincidentEndpoints =
      preserveCoincidentMaxRadiusEndpoints && radiusFactor >= 1 - 1e-6;

    if (shouldKeepCoincidentEndpoints) {
      const coincidentEndpoint = buildRoundCapEndpoint({
        x: (preCollapseRight.x + preCollapseLeft.x) / 2,
        y: (preCollapseRight.y + preCollapseLeft.y) / 2,
      });
      coincidentEndpointAxis = vector.normalizeVector(
        vector.subVectors(insertedLeft, insertedRight)
      );
      if (!isUsableDirection(coincidentEndpointAxis) && capNormal) {
        coincidentEndpointAxis = capNormal;
      }
      if (!isUsableDirection(coincidentEndpointAxis) && canUseFallbackCapNormal) {
        coincidentEndpointAxis = fallbackCapNormal;
      }
      finalEndpoints = {
        left: cloneRoundCapPoint(coincidentEndpoint),
        right: cloneRoundCapPoint(coincidentEndpoint),
      };
    } else if (radiusFactor >= 1 - 1e-6 || coincidentPreCollapseEndpoints) {
      isMergedTip = true;
      tipPoint = buildRoundCapTipPoint({
        x: (preCollapseRight.x + preCollapseLeft.x) / 2,
        y: (preCollapseRight.y + preCollapseLeft.y) / 2,
      });
    } else {
      finalEndpoints = {
        left: preCollapseLeft,
        right: preCollapseRight,
      };
    }
  } else {
    isMergedTip = true;
    tipPoint = buildRoundCapTipPoint({
      x: (referenceLeft.x + referenceRight.x) / 2,
      y: (referenceLeft.y + referenceRight.y) / 2,
    });
  }

  const capPoints = [];

  if (isMergedTip) {
    let tipAxis = null;
    if (
      preCollapseLeft &&
      preCollapseRight &&
      vector.distance(preCollapseLeft, preCollapseRight) > 0.001
    ) {
      tipAxis = vector.normalizeVector(
        vector.subVectors(preCollapseRight, preCollapseLeft)
      );
    }
    if (!isUsableDirection(tipAxis) && canUseFallbackCapNormal) {
      tipAxis = fallbackCapNormal;
    }
    if (!isUsableDirection(tipAxis)) {
      tipAxis = vector.normalizeVector(vector.subVectors(insertedLeft, insertedRight));
    }

    const rightTipDir = orientDirectionToward(
      tipAxis,
      vector.subVectors(insertedRight, tipPoint)
    );
    const leftTipDir = orientDirectionToward(
      tipAxis,
      vector.subVectors(insertedLeft, tipPoint)
    );

    if (position === "start") {
      capPoints.push(
        ...buildRoundCapSegment(
          insertedRight,
          rightTangentToEndpoint,
          tipPoint,
          rightTipDir,
          capTension,
          debugContext,
          "start-right-to-tip"
        )
      );
      capPoints.push(
        ...buildRoundCapSegment(
          tipPoint,
          leftTipDir,
          insertedLeft,
          leftTangentToEndpoint,
          capTension,
          debugContext,
          "start-tip-to-left"
        )
      );
    } else {
      capPoints.push(
        ...buildRoundCapSegment(
          insertedLeft,
          leftTangentToEndpoint,
          tipPoint,
          leftTipDir,
          capTension,
          debugContext,
          "end-left-to-tip"
        )
      );
      capPoints.push(
        ...buildRoundCapSegment(
          tipPoint,
          rightTipDir,
          insertedRight,
          rightTangentToEndpoint,
          capTension,
          debugContext,
          "end-tip-to-right"
        )
      );
    }

    logRibbonDebug(debugContext, {
      phase: "round-cap-geometry",
      position,
      mode: "merged-tip",
      radiusFactor,
      capWidth,
      preserveCoincidentMaxRadiusEndpoints,
      insertedLeft: serializeRoundCapDebugPoint(insertedLeft),
      insertedRight: serializeRoundCapDebugPoint(insertedRight),
      referenceLeft: serializeRoundCapDebugPoint(referenceLeft),
      referenceRight: serializeRoundCapDebugPoint(referenceRight),
      preCollapseLeft: serializeRoundCapDebugPoint(preCollapseLeft),
      preCollapseRight: serializeRoundCapDebugPoint(preCollapseRight),
      capNormal,
      fallbackCapNormal,
      tipAxis,
      tipPoint: serializeRoundCapDebugPoint(tipPoint),
      capPoints: capPoints.map(serializeRoundCapDebugPoint),
    });
    return { capPoints, finalEndpoints, tipPoint, isMergedTip };
  }

  let tipLineDirection = vector.normalizeVector(
    vector.subVectors(finalEndpoints.left, finalEndpoints.right)
  );
  if (
    !isUsableDirection(tipLineDirection) &&
    isUsableDirection(coincidentEndpointAxis)
  ) {
    tipLineDirection = coincidentEndpointAxis;
  }
  if (
    !isUsableDirection(tipLineDirection) &&
    preCollapseLeft &&
    preCollapseRight &&
    vector.distance(preCollapseLeft, preCollapseRight) > 0.001
  ) {
    tipLineDirection = vector.normalizeVector(
      vector.subVectors(preCollapseLeft, preCollapseRight)
    );
  }
  if (!isUsableDirection(tipLineDirection) && canUseFallbackCapNormal) {
    tipLineDirection = fallbackCapNormal;
  }
  if (!isUsableDirection(tipLineDirection)) {
    tipLineDirection = vector.normalizeVector(
      vector.subVectors(insertedLeft, insertedRight)
    );
  }
  const leftTipDir = orientDirectionToward(
    tipLineDirection,
    vector.subVectors(insertedLeft, finalEndpoints.left)
  );
  const rightTipDir = orientDirectionToward(
    { x: -tipLineDirection.x, y: -tipLineDirection.y },
    vector.subVectors(insertedRight, finalEndpoints.right)
  );

  if (position === "start") {
    capPoints.push(
      ...buildRoundCapSegment(
        insertedRight,
        rightTangentToEndpoint,
        finalEndpoints.right,
        rightTipDir,
        capTension,
        debugContext,
        "start-right-to-final-right"
      )
    );
    capPoints.push(cloneRoundCapPoint(finalEndpoints.left));
    capPoints.push(
      ...buildRoundCapSegment(
        finalEndpoints.left,
        leftTipDir,
        insertedLeft,
        leftTangentToEndpoint,
        capTension,
        debugContext,
        "start-final-left-to-left"
      )
    );
  } else {
    capPoints.push(
      ...buildRoundCapSegment(
        insertedLeft,
        leftTangentToEndpoint,
        finalEndpoints.left,
        leftTipDir,
        capTension,
        debugContext,
        "end-left-to-final-left"
      )
    );
    capPoints.push(cloneRoundCapPoint(finalEndpoints.right));
    capPoints.push(
      ...buildRoundCapSegment(
        finalEndpoints.right,
        rightTipDir,
        insertedRight,
        rightTangentToEndpoint,
        capTension,
        debugContext,
        "end-final-right-to-right"
      )
    );
  }

  logRibbonDebug(debugContext, {
    phase: "round-cap-geometry",
    position,
    mode: "two-endpoint",
    radiusFactor,
    capWidth,
    preserveCoincidentMaxRadiusEndpoints,
    insertedLeft: serializeRoundCapDebugPoint(insertedLeft),
    insertedRight: serializeRoundCapDebugPoint(insertedRight),
    referenceLeft: serializeRoundCapDebugPoint(referenceLeft),
    referenceRight: serializeRoundCapDebugPoint(referenceRight),
    preCollapseLeft: serializeRoundCapDebugPoint(preCollapseLeft),
    preCollapseRight: serializeRoundCapDebugPoint(preCollapseRight),
    finalLeft: serializeRoundCapDebugPoint(finalEndpoints.left),
    finalRight: serializeRoundCapDebugPoint(finalEndpoints.right),
    capNormal,
    fallbackCapNormal,
    tipLineDirection,
    leftTipDir,
    rightTipDir,
    capPoints: capPoints.map(serializeRoundCapDebugPoint),
  });
  return { capPoints, finalEndpoints, tipPoint, isMergedTip };
}

function assembleOpenOutlineWithRoundCaps({ leftSide, endCap, rightSide, startCap }) {
  const outlinePoints = [];
  outlinePoints.push(...leftSide);
  outlinePoints.push(...endCap);
  outlinePoints.push(...[...rightSide].reverse());
  outlinePoints.push(...startCap);
  return outlinePoints;
}

function clampCapBallRatio(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_CAP_BALL_RATIO;
  }
  return Math.min(Math.max(value, MIN_CAP_BALL_RATIO), MAX_CAP_BALL_RATIO);
}

function clampCapBallShape(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_CAP_BALL_SHAPE;
  }
  return Math.min(Math.max(value, 0), MAX_CAP_BALL_SHAPE);
}

function clampCapBallEasing(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_CAP_BALL_EASING;
  }
  return Math.min(Math.max(value, 0), 1);
}

// Explicit capBallSide wins; otherwise the convex side of the terminal's bend (left for counter-clockwise).
function resolveDropCapOuterSide(segment, point, ribbonContour, leftHW, rightHW) {
  const forced = point?.capBallSide ?? ribbonContour?.capBallSide ?? null;
  if (forced === "left" || forced === "right") {
    return forced;
  }
  const tangentStart = getSegmentTangent(segment, "start");
  const tangentEnd = getSegmentTangent(segment, "end");
  const cross = tangentStart.x * tangentEnd.y - tangentStart.y * tangentEnd.x;
  if (Math.abs(cross) > 1e-3) {
    return cross > 0 ? "left" : "right";
  }
  return rightHW > leftHW ? "right" : "left";
}

function getSideSegmentsFromTerminal(sidePoints, position) {
  const onCurveIndices = [];
  sidePoints.forEach((point, index) => {
    if (point && !point.type) {
      onCurveIndices.push(index);
    }
  });
  const segments = [];
  for (let i = 0; i + 1 < onCurveIndices.length; i++) {
    const segmentStartIndex = onCurveIndices[i];
    const segmentEndIndex = onCurveIndices[i + 1];
    const segmentPoints = sidePoints.slice(segmentStartIndex, segmentEndIndex + 1);
    if (segmentPoints.length === 2 || segmentPoints.length === 4) {
      segments.push({ segmentStartIndex, segmentEndIndex, segmentPoints });
    }
  }
  return position === "end" ? segments.reverse() : segments;
}

// The generator supplies the wall segments and owns provenance; the geometry knows no ribbon ids.
function buildDropCap({
  position,
  outerSide,
  endpoint,
  leftSide,
  rightSide,
  capWidth,
  capBallRatio,
  capBallShape,
  capBallEasing,
  capBallEaseCurvature,
  capBallEdits = null,
  preview = false,
}) {
  if (!endpoint || !(capWidth > 0.001)) return null;
  const outer = outerSide === "left" ? leftSide : rightSide;
  const inner = outerSide === "left" ? rightSide : leftSide;
  const outerPiece = getSideSegmentsFromTerminal(outer, position)[0];
  const innerPieces = getSideSegmentsFromTerminal(inner, position);
  const innerPiece = innerPieces[0];
  if (!outerPiece || !innerPiece) return null;
  const towardsEdgePoint = (p) => (position === "end" ? p : [...p].reverse());
  const awayFromEdgePoint = (p) => (position === "end" ? [...p].reverse() : p);
  const wall = towardsEdgePoint(outerPiece.segmentPoints);
  const easing = clampCapBallEasing(capBallEasing);
  // Q may be slid along the outline; an Alt slide keeps its handles, so the bulb is built against Q's carried handles and only Q's on-curve moves.
  const innerRun = awayFromEdgePoint(innerPiece.segmentPoints);
  const beyondRun = innerPieces[1] && awayFromEdgePoint(innerPieces[1].segmentPoints);
  const q = innerRun.at(-1);
  const handleCarry = beyondRun?.[1]?._provenance?.handleNudge ?? { x: 0, y: 0 };
  const qHandleAnchor = q._constructionAnchor
    ? {
        ...q,
        x: q._constructionAnchor.x + handleCarry.x,
        y: q._constructionAnchor.y + handleCarry.y,
      }
    : q;
  const innerForBulb = [...innerRun.slice(0, -1), qHandleAnchor];
  const result = buildBulb({
    wall,
    inner: innerForBulb,
    radius: (clampCapBallRatio(capBallRatio) * capWidth) / 2,
    shape: clampCapBallShape(capBallShape),
    easing,
    easeCurvature: Number.isFinite(capBallEaseCurvature)
      ? Math.min(Math.max(capBallEaseCurvature, 0), 1)
      : DEFAULT_CAP_BALL_EASE_CURVATURE,
    edits: capBallEdits,
    beyond: beyondRun && [qHandleAnchor, ...beyondRun.slice(1)],
    preview: preview === true,
  });
  if (!result) return null;
  const points = result.points;
  points[18] = { ...q };
  // Coordinates from the cached fit, identities from this wall.
  result.wall[0] = {
    ...wall[0],
    x: result.wall[0].x,
    y: result.wall[0].y,
    _provenance: { ...wall[0]._provenance },
  };
  if (wall.length === 4)
    for (let i = 1; i < 3; i++) result.wall[i]._provenance = { ...wall[i]._provenance };
  // Keeps the wall snapshot for its gizmo, even when E lies before the edge point.
  const entry = points[0];
  entry._provenance = {
    ...wall.at(-1)._provenance,
    constructionSegment: (position === "end" ? wall : [...wall].reverse()).map(
      ({ x, y }) => ({ x, y })
    ),
    bulbEntryParameter: result.entryParameter,
    bulbEntryOrthogonal: result.orthogonalEntry,
    bulbSideOnApex: result.sideOnApex,
    bulbHarmonizationError: result.error,
    // The editor refits the entry on release where it finds this mark.
    ...(result.preview ? { bulbPreview: true } : {}),
  };
  result.wall[3] = entry;
  // The ball's three points are cap points with editable positions.
  ["entry", "bottom", "side"].forEach((role, k) => {
    const i = k * 3;
    const stamp = (p, slot) => {
      p._provenance = {
        ...p._provenance,
        ribbonPointId: endpoint._sourcePointId,
        side: p._provenance?.side ?? null,
        role: p._provenance?.role ?? slot,
        bulbRole: role,
        bulbSlot: slot,
      };
    };
    stamp(points[i], "onCurve");
    points[i]._provenance.bulbTangent = result.tangents[k];
    stamp(i ? points[i - 1] : result.wall[2], "in");
    stamp(points[i + 1], "out");
    points[i].smooth = true;
    points[i].skipColinear = true;
  });
  // Also cap points, not editable, with no side.
  for (const [i, role] of [
    [9, "apex"],
    [12, "neck"],
    [15, "inner-wall"],
  ])
    for (const [h, slot] of [
      [i - 1, "in"],
      [i, "onCurve"],
      [i + 1, "out"],
    ])
      points[h]._provenance = {
        ribbonPointId: endpoint._sourcePointId,
        side: null,
        role: slot,
        bulbRole: role,
        bulbSlot: slot,
      };
  // Q's bulb-side handle belongs to the bulb's fit: terminal, no side.
  points[17]._provenance = {
    ribbonPointId: endpoint._sourcePointId,
    side: null,
    role: "in",
    bulbRole: "inner-wall",
    bulbSlot: "wall",
  };
  // Bulb points and handles are hidden during edits; the final build places them on the extremes.
  if (result.preview)
    for (const p of [result.wall[2], ...points.slice(0, 18)])
      p._provenance = { ...p._provenance, bulbPreview: true };
  for (const i of [9, 12, 15]) points[i].skipColinear = true;
  const originalInner = awayFromEdgePoint(innerPiece.segmentPoints);
  points[18]._provenance = { ...originalInner.at(-1)._provenance };
  points[18].skipColinear = true;
  points[18].smooth = originalInner.at(-1).smooth;
  const keptOuter =
    position === "end"
      ? [...outer.slice(0, outerPiece.segmentStartIndex), ...result.wall]
      : [...result.wall].reverse().concat(outer.slice(outerPiece.segmentEndIndex + 1));
  const keptInner =
    position === "end"
      ? [...inner.slice(0, innerPiece.segmentStartIndex), points[18]]
      : [points[18], ...inner.slice(innerPiece.segmentEndIndex + 1)];
  const fromSide = position === "end" ? "left" : "right";
  const capPoints =
    outerSide === fromSide ? points.slice(1, -1) : points.slice(1, -1).reverse();
  return {
    leftSide: outerSide === "left" ? keptOuter : keptInner,
    rightSide: outerSide === "left" ? keptInner : keptOuter,
    capPoints,
  };
}

export { SERIF_HALF_ZEROS as SERIF_HALF_DEFAULTS };

const SERIF_LENGTH_FIELDS = new Set([
  "wingLength",
  "tipThickness",
  "wingSlope",
  "reach",
]);

function resolveSerifHalf(pointSerif, side, context = {}) {
  const scale = context.unitsMode === "normalized" ? context.strokeWidth : 1;
  const resolved = {};
  for (const field of Object.keys(SERIF_HALF_ZEROS)) {
    const value = pointSerif?.[side]?.[field] ?? 0;
    resolved[field] = SERIF_LENGTH_FIELDS.has(field) ? value * scale : value;
  }
  return resolved;
}

function buildSerifCap({
  position,
  endpoint,
  tangent,
  continuation = null,
  normal,
  leftSide,
  rightSide,
  leftHalfWidth,
  rightHalfWidth,
  pointSerif,
  ownerPoint,
  serifUnitsMode,
  simplifyEasing = false,
}) {
  const outward = vector.normalizeVector(tangent);
  if (!isUsableDirection(outward)) return null;
  const frame = computeSerifFrame({
    endpoint,
    tangent: outward,
    normal,
    axisMode: pointSerif?.axisMode ?? "perpendicular",
    axisAngle: pointSerif?.axisAngle ?? 0,
    axisTilt: pointSerif?.axisTilt ?? 0,
    continuation,
  });
  const unitsContext = {
    unitsMode: serifUnitsMode,
    strokeWidth: leftHalfWidth + rightHalfWidth,
  };
  const lengthScale =
    unitsContext.unitsMode === "normalized" ? unitsContext.strokeWidth : 1;
  // An unbuilt side still emits all its points at zero, keeping one-winged and two-winged serifs interpolable.
  const sides = pointSerif?.sides;
  const builtOnSide = (side) =>
    sides !== "left" && sides !== "right" ? true : sides === side;
  // With negative height the platform grows below the foot line; the unbuilt half keeps only the platform depth.
  const builtName = sides === "left" || sides === "right" ? sides : null;
  const platformDepth = builtName
    ? Math.min(resolveSerifHalf(pointSerif, builtName, unitsContext).tipThickness, 0)
    : 0;
  const resolveHalfForSide = (side) =>
    builtOnSide(side)
      ? resolveSerifHalf(pointSerif, side, unitsContext)
      : { ...SERIF_HALF_ZEROS, tipThickness: platformDepth };
  const left = resolveHalfForSide("left");
  const right = resolveHalfForSide("right");
  // The wall in frame coordinates from the edge point inward, limited to the terminal's own segment. End terminals are reversed.
  const wallPoints = {};
  const wallForSide = (sidePoints, side) => {
    const terminalSegment = getRoundCapTerminalSegment(sidePoints, position);
    if (!terminalSegment) return null;
    const ordered =
      position === "end"
        ? [...terminalSegment.segmentPoints].reverse()
        : terminalSegment.segmentPoints;
    wallPoints[side] = ordered;
    return makeSerifWall(ordered.map((point) => frame.toFrame(point)));
  };
  const leftWall = wallForSide(leftSide, "left");
  const rightWall = wallForSide(rightSide, "right");
  if (!leftWall || !rightWall) return null;

  const terminal = buildSerifTerminal({
    frame,
    leftWall,
    rightWall,
    left,
    right,
    undersideCup: (pointSerif?.undersideCup ?? 0) * lengthScale,
    // A fraction of the foot's span, unaffected by the units mode.
    undersideCupTension: pointSerif?.undersideCupTension,
    undersideCupBalance: pointSerif?.undersideCupBalance,
  });

  // The release lies on the wall, so the surviving piece is a slice of the solved curve; nothing bends the wall.
  const fallbackDirections = { endpointTangent: outward, capTangent: outward };
  const leftSplit = splitTerminalSideAtParameter(
    leftSide,
    position,
    terminal.halves.left.releaseParameter,
    fallbackDirections
  );
  const rightSplit = splitTerminalSideAtParameter(
    rightSide,
    position,
    terminal.halves.right.releaseParameter,
    fallbackDirections
  );
  if (!leftSplit || !rightSplit) return null;
  const capPoints =
    position === "end" ? terminal.points : [...terminal.points].reverse();
  for (const point of capPoints) withRoundCapProvenance(point, ownerPoint);
  const emittedLeft = trimSideForRoundCapEmission(
    leftSplit.sidePoints,
    position,
    leftSplit.referenceEndpointIndex
  );
  const emittedRight = trimSideForRoundCapEmission(
    rightSplit.sidePoints,
    position,
    rightSplit.referenceEndpointIndex
  );
  // Easings at their limit are marked for mergeSerifEasings when the master asks.
  if (simplifyEasing) {
    const releaseOf = (emitted) => {
      const onCurves = emitted.filter((point) => !point.type);
      return position === "end" ? onCurves.at(-1) : onCurves[0];
    };
    for (const [side, emitted, easeEndIndex, tipIndex] of [
      ["left", emittedLeft, 2, 5],
      ["right", emittedRight, 16, 13],
    ]) {
      if (!terminal.halves[side].easeAtLimit) continue;
      const key = `${ownerPoint?._sourcePointId ?? "serif"}/${position}/${side}`;
      const release = releaseOf(emitted);
      if (!release) continue;
      release._easeMerge = { key, role: "release" };
      terminal.points[easeEndIndex]._easeMerge = { key, role: "ease" };
      terminal.points[tipIndex]._easeMerge = { key, role: "tip" };
    }
  }
  // The part of each wall the serif removes, as a glyph-space cubic per side.
  const lerpPoint = (a, b, t) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const cutOff = (side, parameter) => {
    const points = wallPoints[side];
    const cubic =
      points.length === 4
        ? points
        : [
            points[0],
            lerpPoint(points[0], points[1], 1 / 3),
            lerpPoint(points[0], points[1], 2 / 3),
            points[1],
          ];
    return splitCubicAt(cubic, parameter).first.map(({ x, y }) => ({ x, y }));
  };
  if (capPoints[0]) {
    capPoints[0]._serifCutWalls = {
      left: cutOff("left", terminal.halves.left.releaseParameter),
      right: cutOff("right", terminal.halves.right.releaseParameter),
    };
  }
  return {
    leftSide: emittedLeft,
    rightSide: emittedRight,
    capPoints,
    depthClamped:
      terminal.halves.left.depthClamped || terminal.halves.right.depthClamped,
  };
}

function generateCap(
  point,
  segment,
  width,
  capStyle,
  position,
  leftHalfWidth = null,
  rightHalfWidth = null,
  capAngle = DEFAULT_CAP_ANGLE
) {
  const halfWidth = width / 2;
  const leftHW = leftHalfWidth ?? halfWidth;
  const rightHW = rightHalfWidth ?? halfWidth;
  const avgHW = (leftHW + rightHW) / 2;
  const capPoints = [];

  let direction;
  if (position === "start") {
    direction = vector.normalizeVector(
      vector.subVectors(segment.endPoint, segment.startPoint)
    );
  } else {
    direction = vector.normalizeVector(
      vector.subVectors(segment.endPoint, segment.startPoint)
    );
  }

  const normal = vector.rotateVector90CW(direction);
  const capTangent =
    position === "start" ? { x: -direction.x, y: -direction.y } : direction;

  if (capStyle === "round") {
    const kappa = 0.5522847498; // Bezier circle approximation constant

    if (position === "end") {
      const rightPoint = {
        x: point.x - normal.x * rightHW,
        y: point.y - normal.y * rightHW,
      };
      const leftPoint = {
        x: point.x + normal.x * leftHW,
        y: point.y + normal.y * leftHW,
      };
      const tipPoint = {
        x: point.x + direction.x * avgHW,
        y: point.y + direction.y * avgHW,
      };

      capPoints.push({
        x: rightPoint.x + direction.x * rightHW * kappa,
        y: rightPoint.y + direction.y * rightHW * kappa,
        type: "cubic",
      });
      capPoints.push({
        x: tipPoint.x - normal.x * rightHW * kappa,
        y: tipPoint.y - normal.y * rightHW * kappa,
        type: "cubic",
      });
      capPoints.push(tipPoint);
      capPoints.push({
        x: tipPoint.x + normal.x * leftHW * kappa,
        y: tipPoint.y + normal.y * leftHW * kappa,
        type: "cubic",
      });
      capPoints.push({
        x: leftPoint.x + direction.x * leftHW * kappa,
        y: leftPoint.y + direction.y * leftHW * kappa,
        type: "cubic",
      });
    } else {
      const rightPoint = {
        x: point.x - normal.x * rightHW,
        y: point.y - normal.y * rightHW,
      };
      const leftPoint = {
        x: point.x + normal.x * leftHW,
        y: point.y + normal.y * leftHW,
      };
      const tipPoint = {
        x: point.x - direction.x * avgHW,
        y: point.y - direction.y * avgHW,
      };

      capPoints.push({
        x: leftPoint.x - direction.x * leftHW * kappa,
        y: leftPoint.y - direction.y * leftHW * kappa,
        type: "cubic",
      });
      capPoints.push({
        x: tipPoint.x + normal.x * leftHW * kappa,
        y: tipPoint.y + normal.y * leftHW * kappa,
        type: "cubic",
      });
      capPoints.push(tipPoint);
      capPoints.push({
        x: tipPoint.x - normal.x * rightHW * kappa,
        y: tipPoint.y - normal.y * rightHW * kappa,
        type: "cubic",
      });
      capPoints.push({
        x: rightPoint.x - direction.x * rightHW * kappa,
        y: rightPoint.y - direction.y * rightHW * kappa,
        type: "cubic",
      });
    }
  } else if (capStyle === "sharp") {
    const capWidth = leftHW + rightHW;
    const clampedAngle = Math.max(-89.9, Math.min(89.9, capAngle ?? 0));
    const angleRad = (clampedAngle * Math.PI) / 180;
    const angleShift = (capWidth * Math.tan(angleRad)) / 2;
    const leftShift = avgHW + angleShift;
    const rightShift = avgHW - angleShift;

    capPoints.push({
      x: point.x - normal.x * rightHW + capTangent.x * rightShift,
      y: point.y - normal.y * rightHW + capTangent.y * rightShift,
    });
    capPoints.push({
      x: point.x + normal.x * leftHW + capTangent.x * leftShift,
      y: point.y + normal.y * leftHW + capTangent.y * leftShift,
    });
  }

  return capPoints;
}

export function outlineContourToPackedPath(outlineContour) {
  return packContour(outlineContour);
}
