import { Bezier } from "bezier-js";
import { fitCubic } from "./fit-cubic.js";
import {
  deleteFontraInternalSection,
  getFontraInternalSection,
  setFontraInternalSection,
} from "./fontra-internal-data.js";
import {
  FONTRA_INTERNAL_KEY,
  FONTRA_INTERNAL_SECTIONS,
} from "./fontra-internal-schema.js";
import { getGlyphInfoFromGlyphName } from "./glyph-data.js";
import {
  balancePathInPlace,
  expandToJoints,
  harmonizePathInPlace,
} from "./harmonization.js";
import { buildHandleDomain } from "./natural-handle-solver.js";
import {
  buildContourSegments,
  calculateContourNormalAtPoint,
  collectCoupledPointGroups,
  cornerEdgePointPlacement,
  isStraightControlledSmoothPoint,
  offsetContourAlongNormals,
  straightSegmentNormal,
  cornerArmDirections,
  cornerHalfTurnTangent,
  cornerSideIsOuter,
} from "./offset-contour.js";
import { offsetCubicSide } from "./offset-cubic.js";
import { alignHandle, alignHandles } from "./path-functions.js";
import { PathHitTester } from "./path-hit-tester.js";
import { DEFAULT_UNDERSIDE_CUP_TENSION } from "./serif-geometry.js";
import {
  areTensionsEqualized,
  calculateControlPointsFromCurvatureDelta,
  calculateCurvatureGizmoPoint,
  calculateEqualizedControlPoints,
  calculateOnCurvePointsFromTunni,
  calculateSegmentTension,
  calculateTunniPoint,
  harmonicMeanTension,
  hasForwardTangentIntersection,
} from "./tunni-calculations.js";
import { deepCopyObject, splitGlyphNameExtension } from "./utils.ts";
import { VarPackedPath } from "./var-path.js";
import {
  addVectors,
  distance,
  dotVector,
  mulVectorScalar,
  normalizeVector,
  rotateVector90CW,
  subVectors,
  vectorLength,
} from "./vector.js";

export { isStraightControlledSmoothPoint, straightSegmentNormal };

export const RIBBON_SCHEMA_VERSION = 1;
export const DEFAULT_RIBBON_WIDTH = 80;

export const COLLAPSED_SIDE_HALF_WIDTH = 0.5;

// Mirrors MIN_HANDLE_LENGTH in offset-cubic.js: the generator floors handles there, so the gizmo stops too.
const MIN_GENERATED_HANDLE_LENGTH = 1;

// The ceiling of 1 is enforced in the drag, not storage; clamping storage would snap the curve when grabbed.
const MAX_STORED_SEGMENT_TENSION = 4;

const VALID_POINT_TYPES = new Set([null, "cubic"]);
const VALID_SINGLE_SIDED = new Set([null, "left", "right"]);
const VALID_CAP_STYLES = new Set(["butt", "round", "sharp", "drop", "serif"]);
const VALID_CAP_BALL_SIDES = new Set(["auto", "left", "right"]);
// Named for the edge point direction: 'vertical' means the normal is the y axis.
export const VALID_EDGE_POINT_ANGLE_LOCKS = new Set([null, "horizontal", "vertical"]);
// `stroke`: keeps the stroke width, the edge point runs further. `edgePoint`: keeps the edge point length, the stroke thins by cos(turn); this one interpolates.
export const VALID_EDGE_POINT_ANGLE_LOCK_MODES = new Set(["stroke", "edgePoint"]);
export const DEFAULT_EDGE_POINT_ANGLE_LOCK_MODE = "stroke";
export const CAP_POINT_FIELDS = [
  "capRadiusRatio",
  "capTension",
  "capAngle",
  "capDistance",
  "capBallRatio",
  "capBallShape",
  // Bulb easing: a share of each arm and a curvature (fullness) for the ball-to-wall corner.
  "capBallEasing",
  "capBallEaseCurvature",
];

// One edit block per bulb point, outer wall to inner. `slide` moves the on-curve along its tangent, `carry` is Z's handle share, `in`/`out` lengthen handles.
export const CAP_BALL_EDIT_ROLES = Object.freeze(["entry", "bottom", "side"]);
const CAP_BALL_EDIT_FIELDS = Object.freeze(["slide", "carry", "in", "out"]);
const BULB_SIDE_PREFIX = "bulb-";

// Bulb points use the side slot of generated-point keys, so generated-selection readers see them.
export function bulbSideOfRole(role) {
  return `${BULB_SIDE_PREFIX}${role}`;
}

export function bulbRoleOfSide(side) {
  if (typeof side !== "string" || !side.startsWith(BULB_SIDE_PREFIX)) {
    return null;
  }
  const role = side.slice(BULB_SIDE_PREFIX.length);
  return CAP_BALL_EDIT_ROLES.includes(role) ? role : null;
}

export function normalizeCapBallEdits(edits) {
  return Object.fromEntries(
    CAP_BALL_EDIT_ROLES.map((role) => [
      role,
      Object.fromEntries(
        CAP_BALL_EDIT_FIELDS.map((field) => [
          field,
          asFiniteNumber(edits?.[role]?.[field], 0),
        ])
      ),
    ])
  );
}

export function getRibbonCapBallEdit(point, role) {
  return normalizeCapBallEdits(point?.capBallEdits)[role];
}

export function setRibbonCapBallEdit(point, role, values) {
  if (!CAP_BALL_EDIT_ROLES.includes(role)) {
    return;
  }
  const edits = normalizeCapBallEdits(point?.capBallEdits);
  for (const field of CAP_BALL_EDIT_FIELDS) {
    if (Number.isFinite(values?.[field])) {
      edits[role][field] = values[field];
    }
  }
  point.capBallEdits = edits;
}
// `tilt` turns `perpendicular` by an angle; the named modes set a direction outright.
export const VALID_SERIF_AXIS_MODES = new Set([
  "perpendicular",
  "horizontal",
  "vertical",
  "absolute",
  "tilt",
]);
export const VALID_SERIF_UNITS_MODES = new Set(["absolute", "normalized"]);
// Sides the serif is built on. Unbuilt sides are emitted collapsed to keep point counts compatible.
export const VALID_SERIF_SIDES = new Set(["both", "left", "right"]);

// Font units unless the source's serif units mode differs. `tipCutAngle` in degrees; `easeDistance` a fraction of the wall above the junction.
export const SERIF_HALF_FIELDS = Object.freeze([
  "wingLength",
  "tipThickness",
  "wingSlope",
  "tipCutAngle",
  "reach",
  "tension",
  "concavity",
  "easeDistance",
  "easeCurvature",
]);

// Shared by both halves: the foot is one curve. `undersideCup` depth, `undersideCupTension` handle length, `undersideCupBalance` slides the centre.
export const SERIF_TERMINAL_FIELDS = Object.freeze([
  "axisAngle",
  "axisTilt",
  "undersideCup",
  "undersideCupTension",
  "undersideCupBalance",
]);
// Zero is a sharp V, a real shape; terminals saved without the field keep their foot.
export const SERIF_FIELD_DEFAULTS = Object.freeze({
  undersideCupTension: DEFAULT_UNDERSIDE_CUP_TENSION,
});
// Unset fields are zero, so an unshaped serif draws nothing; the seed provides the starting shape.
export const SERIF_HALF_ZEROS = Object.freeze(
  Object.fromEntries(SERIF_HALF_FIELDS.map((field) => [field, 0]))
);
// Per side: `distance` back along each arm; `curvature` 0 chamfer, 1 handles on the corner.
export const DEFAULT_CORNER_CURVATURE = 0.55;

export function makeEmptyRibbonData() {
  return {
    version: RIBBON_SCHEMA_VERSION,
    nextId: 1,
    contours: [],
    generated: [],
  };
}

export function parseRibbonPointKey(key) {
  if (!key) {
    return null;
  }
  const parts = `${key}`.split("/");
  if (parts[0] === "ribbonPoint") {
    parts.shift();
  }
  if (parts.length !== 2) {
    return null;
  }
  const contourId = Number(parts[0]);
  const pointId = Number(parts[1]);
  if (!Number.isInteger(contourId) || !Number.isInteger(pointId)) {
    return null;
  }
  return { contourId, pointId };
}

export function getRibbonContourAddress(ribbonData, contourId) {
  const contourIndex = (ribbonData?.contours || []).findIndex(
    (contour) => contour.id === contourId
  );
  if (contourIndex < 0) {
    return null;
  }
  return { contour: ribbonData.contours[contourIndex], contourIndex };
}

export function getRibbonPointAddress(ribbonData, contourId, pointId) {
  const contourAddress = getRibbonContourAddress(ribbonData, contourId);
  if (!contourAddress) {
    return null;
  }
  const pointIndex = (contourAddress.contour.points || []).findIndex(
    (point) => point.id === pointId
  );
  if (pointIndex < 0) {
    return null;
  }
  return {
    ...contourAddress,
    point: contourAddress.contour.points[pointIndex],
    pointIndex,
  };
}

export const RIBBON_SOURCE_DEFAULT_KEYS = Object.freeze({
  WIDTH_PRESETS: "widthPresets",
  CUSTOM_CAP_SHARP: "customCapSharp",
  CUSTOM_CAP_ROUNDED: "customCapRounded",
  CUSTOM_CAP_DROP: "customCapDrop",
  SERIF_UNITS_MODE: "serifUnitsMode",
  CUSTOM_SERIFS: "customSerifs",
});

export const RIBBON_SOURCE_DEFAULT_FALLBACKS = Object.freeze({
  [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]: [],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_SHARP]: [],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_ROUNDED]: [],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP]: [],
  [RIBBON_SOURCE_DEFAULT_KEYS.SERIF_UNITS_MODE]: "absolute",
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS]: [],
});

export const VALID_WIDTH_PRESET_SIDES = new Set(["left", "right", "both"]);
export const VALID_WIDTH_PRESET_CASES = new Set(["uppercase", "lowercase"]);

// Names the panel's fixed fields match, so a field and its preset are one entry.
export const WIDTH_PRESET_SEED_NAMES = Object.freeze([
  "Base",
  "Horizontal",
  "Contrast",
]);

export function normalizeWidthPreset(preset) {
  const width = Number(preset?.width ?? preset?.value);
  return {
    name: typeof preset?.name === "string" ? preset.name : "",
    width: Number.isFinite(width) ? width : 0,
    side: VALID_WIDTH_PRESET_SIDES.has(preset?.side) ? preset.side : "both",
    case: VALID_WIDTH_PRESET_CASES.has(preset?.case) ? preset.case : "uppercase",
  };
}

// Reads the old fixed-field defaults as 'both' presets; the width distribution default is dropped.
function legacyWidthPresetsFromRawDefaults(raw) {
  const presets = [];
  const widthDefaults = raw?.widthDefaults;
  const widthProfiles = raw?.widthProfiles;
  for (const glyphCase of VALID_WIDTH_PRESET_CASES) {
    const fixed = widthDefaults?.[glyphCase];
    if (fixed && typeof fixed === "object") {
      const fields = ["Base", "Horizontal", "Contrast"];
      const fieldKeys = ["base", "horizontal", "contrast"];
      for (let i = 0; i < fields.length; i++) {
        const width = Number(fixed[fieldKeys[i]]);
        if (Number.isFinite(width)) {
          presets.push({ name: fields[i], width, side: "both", case: glyphCase });
        }
      }
    }
    const custom = widthProfiles?.[glyphCase];
    if (Array.isArray(custom)) {
      for (const item of custom) {
        const width = Number(item?.value);
        if (Number.isFinite(width)) {
          presets.push({
            name: typeof item?.name === "string" ? item.name : "",
            width,
            side: "both",
            case: glyphCase,
          });
        }
      }
    }
  }
  return presets;
}

const RIBBON_SOURCE_DEFAULT_KEY_PATHS = new Map([
  [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS, ["widthPresets"]],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_SHARP, ["capProfiles", "sharp"]],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_ROUNDED, ["capProfiles", "round"]],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP, ["capProfiles", "drop"]],
  [RIBBON_SOURCE_DEFAULT_KEYS.SERIF_UNITS_MODE, ["serifDefaults", "unitsMode"]],
  [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS, ["serifProfiles"]],
]);

function cloneRibbonDefaultValue(value) {
  if (value === undefined || value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value));
}

function ensureRibbonDefaultsObject(parent, key) {
  if (!parent[key] || typeof parent[key] !== "object" || Array.isArray(parent[key]))
    parent[key] = {};
  return parent[key];
}

function ensureRibbonDefaultsArray(parent, key) {
  if (!Array.isArray(parent[key])) parent[key] = [];
  return parent[key];
}

export function normalizeRibbonSourceDefaults(rawDefaults) {
  const defaults = cloneRibbonDefaultValue(rawDefaults) || {};
  // Once present, widthPresets is authoritative (an empty array stays empty).
  defaults.widthPresets = Array.isArray(defaults.widthPresets)
    ? defaults.widthPresets.map(normalizeWidthPreset)
    : legacyWidthPresetsFromRawDefaults(defaults);
  delete defaults.widthDefaults;
  delete defaults.widthProfiles;
  defaults.serifProfiles = withDefaultSerifPresets(defaults.serifProfiles);
  // Terminals start from zero; legacy master-wide cap defaults are dropped on read.
  delete defaults.capDefaults;
  const capProfiles = ensureRibbonDefaultsObject(defaults, "capProfiles");
  ensureRibbonDefaultsArray(capProfiles, "sharp");
  ensureRibbonDefaultsArray(capProfiles, "round");
  ensureRibbonDefaultsArray(capProfiles, "drop");
  // Units mode is per master; collapsed-point removal and easing simplification are app settings.
  const serifDefaults = ensureRibbonDefaultsObject(defaults, "serifDefaults");
  serifDefaults.unitsMode = VALID_SERIF_UNITS_MODES.has(serifDefaults.unitsMode)
    ? serifDefaults.unitsMode
    : "absolute";
  return defaults;
}

function ribbonDefaultAtPath(root, path) {
  let current = root;
  for (const segment of path) {
    if (!current || typeof current !== "object") return undefined;
    current = current[segment];
  }
  return current;
}

function setRibbonDefaultAtPath(root, path, value) {
  let current = root;
  for (let i = 0; i < path.length - 1; i++)
    current = ensureRibbonDefaultsObject(current, path[i]);
  current[path[path.length - 1]] = cloneRibbonDefaultValue(value);
}

export function getSourceRibbonDefaultsValue(source, key, fallback) {
  const path = RIBBON_SOURCE_DEFAULT_KEY_PATHS.get(key);
  if (!path) return fallback;
  const defaults = normalizeRibbonSourceDefaults(
    getFontraInternalSection(source, FONTRA_INTERNAL_SECTIONS.RIBBON_DEFAULTS)
  );
  const value = ribbonDefaultAtPath(defaults, path);
  return value === undefined ? fallback : value;
}

export function setSourceRibbonDefaultsValues(source, values) {
  if (!source || !values || typeof values !== "object") return false;
  const defaults = normalizeRibbonSourceDefaults(
    getFontraInternalSection(source, FONTRA_INTERNAL_SECTIONS.RIBBON_DEFAULTS)
  );
  let hasKnownKeys = false;
  for (const [key, value] of Object.entries(values)) {
    const path = RIBBON_SOURCE_DEFAULT_KEY_PATHS.get(key);
    if (!path) continue;
    setRibbonDefaultAtPath(defaults, path, value);
    hasKnownKeys = true;
  }
  if (!hasKnownKeys) return false;
  setFontraInternalSection(source, FONTRA_INTERNAL_SECTIONS.RIBBON_DEFAULTS, defaults);
  return true;
}

export function resolveEffectiveSourceRibbonDefault(fontController, location, key) {
  const sourceId =
    fontController?.fontSourcesInstancer?.getSourceIdentifierForLocation(
      location || {}
    ) || fontController?.defaultSourceIdentifier;
  const source = sourceId ? fontController?.sources?.[sourceId] : null;
  const fallback = RIBBON_SOURCE_DEFAULT_FALLBACKS[key];
  return source ? getSourceRibbonDefaultsValue(source, key, fallback) : fallback;
}

export function getRibbonGlyphCase(glyphName) {
  if (!glyphName) return "uppercase";
  let info = getGlyphInfoFromGlyphName(glyphName);
  if (!info) {
    const [baseGlyphName] = splitGlyphNameExtension(glyphName);
    if (baseGlyphName && baseGlyphName !== glyphName)
      info = getGlyphInfoFromGlyphName(baseGlyphName);
  }
  return info?.case === "lower" ? "lowercase" : "uppercase";
}

// Width for a new point: the master's Base preset for the case, else the default.
export function getRibbonBaseWidthForCase(source, glyphCase) {
  const presets = source
    ? getSourceRibbonDefaultsValue(
        source,
        RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS,
        RIBBON_SOURCE_DEFAULT_FALLBACKS[RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]
      )
    : [];
  const base = (Array.isArray(presets) ? presets : []).find(
    (preset) =>
      preset?.case === glyphCase && preset?.side === "both" && preset?.name === "Base"
  );
  return base && Number.isFinite(Number(base.width))
    ? Number(base.width)
    : DEFAULT_RIBBON_WIDTH;
}

export function resolveEffectiveRibbonBaseWidth(fontController, location, glyphCase) {
  const sourceId =
    fontController?.fontSourcesInstancer?.getSourceIdentifierForLocation(
      location || {}
    ) || fontController?.defaultSourceIdentifier;
  const source = sourceId ? fontController?.sources?.[sourceId] : null;
  return getRibbonBaseWidthForCase(source, glyphCase);
}

export function applyFixedEdgePointDelta(
  originalRibbonData,
  workingRibbonData,
  selectedPointKeys,
  clickedPointKey,
  delta,
  {
    compress = false,
    scaleControlPoints = true,
    round = Math.round,
    independent = false,
  } = {}
) {
  const clicked = parseRibbonPointKey(clickedPointKey);
  if (!clicked || !selectedPointKeys?.size) return false;
  const clickedAddress = getRibbonPointAddress(
    originalRibbonData,
    clicked.contourId,
    clicked.pointId
  );
  if (!clickedAddress || clickedAddress.point.type) return false;
  const clickedNormal = calculateNormalAtRibbonPoint(
    clickedAddress.contour,
    clickedAddress.pointIndex
  );
  if (!(Math.hypot(clickedNormal.x, clickedNormal.y) > 1e-6)) return false;
  const projectedDelta = delta.x * clickedNormal.x + delta.y * clickedNormal.y;
  const selected = collectSelectedPointKeys(selectedPointKeys);
  let changed = false;
  for (const [contourId, pointIds] of selected) {
    const originalContourAddress = getRibbonContourAddress(
      originalRibbonData,
      contourId
    );
    const workingContourAddress = getRibbonContourAddress(workingRibbonData, contourId);
    if (!originalContourAddress || !workingContourAddress) continue;
    const originalContour = originalContourAddress.contour;
    const workingContour = workingContourAddress.contour;
    const anchorSide = getFixedEdgePointAnchorSide(
      originalContour,
      projectedDelta,
      compress
    );
    // Single-sided: the ribbon is one edge and stays; only the other edge (the total width) moves.
    const singleSided =
      originalContour.singleSided === "left" || originalContour.singleSided === "right";
    // Each end travels by its clamped allowance, so the shape stops when the on-curves do.
    const offsetsByIndex = new Map();
    const affected = expandToTiedEdgePointGroups(originalContour, pointIds);
    const allowed = collectFixedEdgePointAllowances(
      originalContour,
      affected,
      anchorSide,
      projectedDelta,
      singleSided,
      independent
    );
    for (const pointId of affected) {
      const originalPointIndex = originalContour.points.findIndex(
        (point) => point.id === pointId
      );
      const originalPoint = originalContour.points[originalPointIndex];
      const workingPoint = workingContour.points?.[originalPointIndex];
      if (!originalPoint || !workingPoint || originalPoint.type) continue;
      // A point at the floor stops, or the drag would move the edge its width pins; neighbours continue until they reach it.
      const allowedDelta = allowed.has(pointId) ? allowed.get(pointId) : projectedDelta;
      // A width-locked side holds its edge; single-sided renders the sum, so either lock holds it.
      const widthHeld = singleSided
        ? isRibbonSideLocked(originalPoint, "left", "width") ||
          isRibbonSideLocked(originalPoint, "right", "width")
        : isRibbonSideLocked(originalPoint, anchorSide, "width");
      if (widthHeld) {
        continue;
      }
      if (!singleSided) {
        offsetsByIndex.set(originalPointIndex, allowedDelta);
      }
      applyFixedEdgePointWidthDelta(
        workingPoint,
        originalPoint,
        originalContour.defaultWidth,
        anchorSide,
        allowedDelta,
        round,
        singleSided,
        independent
      );
      changed = true;
    }
    if (offsetsByIndex.size) {
      offsetContourAlongNormals(
        originalContour.points,
        originalContour.closed,
        offsetsByIndex,
        workingContour.points,
        {
          round,
          rebuildHandles: scaleControlPoints,
          normalAt: (pointIndex) =>
            calculateNormalAtRibbonPoint(originalContour, pointIndex),
        }
      );
    }
  }
  return changed;
}

// A tension point's straight ties both ends' edge points to one offset, so dragging either carries the group.
function expandToTiedEdgePointGroups(contour, pointIds) {
  const points = contour?.points || [];
  const isClosed = contour?.closed === true;
  const segments = buildSegmentsFromRibbonPoints(points, isClosed);
  const groupByPoint = collectTiedEdgePointGroups(
    segments,
    isClosed,
    edgePointTiedByDefault,
    collectSerifTerminals(segments, isClosed, contour?.capStyle)
  );
  if (!groupByPoint.size) return pointIds;
  const expanded = new Set(pointIds);
  for (const pointId of pointIds) {
    const point = points.find((candidate) => candidate.id === pointId);
    for (const member of groupByPoint.get(point) || []) {
      expanded.add(member.id);
    }
  }
  return expanded;
}

export function getRibbonHandleEqualizeInfo(contour, pointIdOrIndex) {
  const points = contour?.points || [];
  const handleIndex = resolvePointIndex(contour, pointIdOrIndex);
  const handle = points[handleIndex];
  if (!handle?.type) return null;
  const previousIndex = getPreviousPointIndex(contour, handleIndex);
  const nextIndex = getNextPointIndex(contour, handleIndex);
  const previous = points[previousIndex];
  const next = points[nextIndex];
  let smoothIndex;
  let oppositeIndex;
  if (previous && !previous.type && previous.smooth) {
    smoothIndex = previousIndex;
    oppositeIndex = getNextPointIndex(contour, handleIndex);
  } else if (next && !next.type && next.smooth) {
    smoothIndex = nextIndex;
    oppositeIndex = getPreviousPointIndex(contour, handleIndex);
  } else return null;
  const smoothPoint = points[smoothIndex];
  const oppositePoint = points[oppositeIndex];
  if (!smoothPoint || !oppositePoint?.type) return null;
  return {
    smoothPointId: smoothPoint.id,
    oppositePointId: oppositePoint.id,
    smoothIndex,
    oppositeIndex,
  };
}

export function equalizeRibbonHandleToPoint(
  contour,
  pointId,
  currentPoint,
  { constrain = false, round = Math.round } = {}
) {
  const handleIndex = resolvePointIndex(contour, pointId);
  const handle = contour?.points?.[handleIndex];
  const info = getRibbonHandleEqualizeInfo(contour, handleIndex);
  if (!handle || !info) return false;
  const smooth = contour.points[info.smoothIndex];
  const vector = constrainVector(
    { x: currentPoint.x - smooth.x, y: currentPoint.y - smooth.y },
    constrain
  );
  handle.x = round(smooth.x + vector.x);
  handle.y = round(smooth.y + vector.y);
  const opposite = contour.points[info.oppositeIndex];
  opposite.x = round(smooth.x - vector.x);
  opposite.y = round(smooth.y - vector.y);
  return true;
}

export function equalizeRibbonHandleFromDelta(
  contour,
  pointId,
  delta,
  { constrain = false, round = Math.round } = {}
) {
  const handleIndex = resolvePointIndex(contour, pointId);
  const handle = contour?.points?.[handleIndex];
  const info = getRibbonHandleEqualizeInfo(contour, handleIndex);
  if (!handle || !info) return false;
  const movedPoint = { x: handle.x + delta.x, y: handle.y + delta.y };
  if (constrain)
    return equalizeRibbonHandleToPoint(contour, handleIndex, movedPoint, {
      constrain,
      round,
    });
  const smooth = contour.points[info.smoothIndex];
  handle.x = round(movedPoint.x);
  handle.y = round(movedPoint.y);
  const draggedVector = { x: handle.x - smooth.x, y: handle.y - smooth.y };
  const draggedLength = vectorLength(draggedVector);
  const opposite = contour.points[info.oppositeIndex];
  const oppositeDirection = normalizeVector({
    x: opposite.x - smooth.x,
    y: opposite.y - smooth.y,
  });
  if (!vectorLength(oppositeDirection)) {
    opposite.x = round(smooth.x - draggedVector.x);
    opposite.y = round(smooth.y - draggedVector.y);
  } else {
    opposite.x = round(smooth.x + oppositeDirection.x * draggedLength);
    opposite.y = round(smooth.y + oppositeDirection.y * draggedLength);
  }
  return true;
}

export function equalizeEditableGeneratedHandleOffsets(
  point,
  side,
  role,
  delta,
  geometry,
  { round = Math.round } = {}
) {
  const oppositeRole = role === "in" ? "out" : "in";
  const { edgePointPos, draggedPos, oppositePos, draggedBase, oppositeBase } = geometry;
  if (!edgePointPos || !draggedPos || !oppositePos || !draggedBase || !oppositeBase)
    return false;
  let moved;
  if (geometry.draggedDetached === true)
    moved = { x: draggedPos.x + delta.x, y: draggedPos.y + delta.y };
  else {
    const draggedDirection = normalizeVector(
      geometry.draggedDirection || { x: 0, y: 0 }
    );
    if (!vectorLength(draggedDirection)) return false;
    const projected = dotVector(delta, draggedDirection);
    moved = {
      x: draggedPos.x + draggedDirection.x * projected,
      y: draggedPos.y + draggedDirection.y * projected,
    };
  }
  const length = vectorLength(subVectors(moved, edgePointPos));
  const oppositeDirection = normalizeVector(subVectors(oppositePos, edgePointPos));
  if (!vectorLength(oppositeDirection)) return false;
  const newOpposite = {
    x: edgePointPos.x + oppositeDirection.x * length,
    y: edgePointPos.y + oppositeDirection.y * length,
  };
  setRibbonHandleOffset(point, side, role, {
    x: round(moved.x - draggedBase.x),
    y: round(moved.y - draggedBase.y),
    detached: geometry.draggedDetached === true,
  });
  setRibbonHandleOffset(point, side, oppositeRole, {
    x: round(newOpposite.x - oppositeBase.x),
    y: round(newOpposite.y - oppositeBase.y),
    detached: geometry.oppositeDetached === true,
  });
  return true;
}

function resolvePointIndex(contour, pointIdOrIndex) {
  const points = contour?.points || [];
  if (
    Number.isInteger(pointIdOrIndex) &&
    pointIdOrIndex >= 0 &&
    pointIdOrIndex < points.length
  )
    return pointIdOrIndex;
  return points.findIndex((point) => point.id === pointIdOrIndex);
}
function getPreviousPointIndex(contour, pointIndex) {
  return pointIndex > 0
    ? pointIndex - 1
    : contour?.closed
      ? (contour.points || []).length - 1
      : -1;
}
function getNextPointIndex(contour, pointIndex) {
  return pointIndex < (contour?.points || []).length - 1
    ? pointIndex + 1
    : contour?.closed
      ? 0
      : -1;
}
function constrainVector(vector, constrain) {
  if (!constrain) return vector;
  const length = vectorLength(vector);
  if (!length) return vector;
  const angle = Math.atan2(vector.y, vector.x);
  const constrainedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: Math.cos(constrainedAngle) * length,
    y: Math.sin(constrainedAngle) * length,
  };
}
// Minimum half-width per side when driving an edge point; used by the clamp and the stop check.
const MIN_FIXED_EDGE_POINT_HALF_WIDTH = 1;
const MIN_FIXED_EDGE_POINT_TOTAL_WIDTH = 2 * MIN_FIXED_EDGE_POINT_HALF_WIDTH;

// Moves a ribbon point across the stroke while both edges stay: the widths absorb the travel, read along the clicked point's normal.
export function applyRibbonDistributionDelta(
  originalRibbonData,
  workingRibbonData,
  selectedPointKeys,
  clickedPointKey,
  delta,
  { scaleControlPoints = true, round = Math.round } = {}
) {
  const clicked = parseRibbonPointKey(clickedPointKey);
  if (!clicked || !selectedPointKeys?.size) return false;
  const clickedAddress = getRibbonPointAddress(
    originalRibbonData,
    clicked.contourId,
    clicked.pointId
  );
  if (!clickedAddress || clickedAddress.point.type) return false;
  const clickedNormal = calculateNormalAtRibbonPoint(
    clickedAddress.contour,
    clickedAddress.pointIndex
  );
  if (!(Math.hypot(clickedNormal.x, clickedNormal.y) > 1e-6)) return false;
  const projectedDelta = delta.x * clickedNormal.x + delta.y * clickedNormal.y;
  const selected = collectSelectedPointKeys(selectedPointKeys);
  let changed = false;
  for (const [contourId, pointIds] of selected) {
    const originalContourAddress = getRibbonContourAddress(
      originalRibbonData,
      contourId
    );
    const workingContourAddress = getRibbonContourAddress(workingRibbonData, contourId);
    if (!originalContourAddress || !workingContourAddress) continue;
    const originalContour = originalContourAddress.contour;
    const workingContour = workingContourAddress.contour;
    const visibleSide =
      originalContour.singleSided === "left" || originalContour.singleSided === "right"
        ? originalContour.singleSided
        : null;
    const offsetsByIndex = new Map();
    const affected = expandToTiedEdgePointGroups(originalContour, pointIds);
    const allowed = collectDistributionAllowances(
      originalContour,
      affected,
      projectedDelta,
      visibleSide
    );
    for (const pointId of affected) {
      const originalPointIndex = originalContour.points.findIndex(
        (point) => point.id === pointId
      );
      const originalPoint = originalContour.points[originalPointIndex];
      const workingPoint = workingContour.points?.[originalPointIndex];
      if (!originalPoint || !workingPoint || originalPoint.type) continue;
      // Both edges are pinned, so a lock on either side holds the point.
      if (
        isRibbonSideLocked(originalPoint, "left", "width") ||
        isRibbonSideLocked(originalPoint, "right", "width")
      ) {
        continue;
      }
      const allowedDelta = allowed.has(pointId) ? allowed.get(pointId) : projectedDelta;
      offsetsByIndex.set(originalPointIndex, allowedDelta);
      applyDistributionWidthDelta(
        workingPoint,
        originalPoint,
        originalContour.defaultWidth,
        allowedDelta,
        round,
        visibleSide
      );
      changed = true;
    }
    if (offsetsByIndex.size) {
      offsetContourAlongNormals(
        originalContour.points,
        originalContour.closed,
        offsetsByIndex,
        workingContour.points,
        {
          round,
          rebuildHandles: scaleControlPoints,
          normalAt: (pointIndex) =>
            calculateNormalAtRibbonPoint(originalContour, pointIndex),
        }
      );
    }
  }
  return changed;
}

// Moving along the normal shifts width from the left side to the right; single-sided renders the sum, so the sum changes.
function distributionWidthDeltas(projectedDelta, visibleSide) {
  if (visibleSide) {
    return { total: visibleSide === "left" ? -projectedDelta : projectedDelta };
  }
  return { left: -projectedDelta, right: projectedDelta };
}

function applyDistributionWidthDelta(
  workingPoint,
  originalPoint,
  defaultWidth,
  projectedDelta,
  round,
  visibleSide
) {
  // A reads the link flag, never writes it.
  const linked = originalPoint.width?.linked !== false;
  const deltas = distributionWidthDeltas(projectedDelta, visibleSide);
  if (visibleSide) {
    setRibbonPointTotalWidth(
      workingPoint,
      defaultWidth,
      Math.max(
        MIN_FIXED_EDGE_POINT_TOTAL_WIDTH,
        getRibbonPointWidth(originalPoint, defaultWidth) + deltas.total
      ),
      { round }
    );
    workingPoint.width.linked = linked;
    return;
  }
  for (const side of ["left", "right"]) {
    setRibbonPointSideWidth(
      workingPoint,
      defaultWidth,
      side,
      Math.max(
        MIN_FIXED_EDGE_POINT_HALF_WIDTH,
        getRibbonPointHalfWidth(originalPoint, defaultWidth, side) + deltas[side]
      ),
      // Each side states its own edge, so neither write may carry to the other.
      { linked: false, round }
    );
  }
  workingPoint.width.linked = linked;
}

// Only the side giving width away can run out.
function collectDistributionAllowances(contour, pointIds, projectedDelta, visibleSide) {
  const allowances = new Map();
  const points = contour?.points || [];
  const deltas = distributionWidthDeltas(projectedDelta, visibleSide);
  const roomFor = (point) => {
    if (visibleSide) {
      if (deltas.total >= 0) return Infinity;
      return Math.max(
        0,
        getRibbonPointWidth(point, contour?.defaultWidth) -
          MIN_FIXED_EDGE_POINT_TOTAL_WIDTH
      );
    }
    const shrinking = deltas.left < 0 ? "left" : deltas.right < 0 ? "right" : null;
    if (!shrinking) return Infinity;
    return Math.max(
      0,
      getRibbonPointHalfWidth(point, contour?.defaultWidth, shrinking) -
        MIN_FIXED_EDGE_POINT_HALF_WIDTH
    );
  };
  for (const pointId of pointIds) {
    const point = points.find((candidate) => candidate.id === pointId);
    if (!point || point.type) continue;
    const group = getTiedEdgePointGroup(contour, point) || [point];
    const room = Math.min(...group.map(roomFor));
    if (!Number.isFinite(room)) continue;
    const magnitude = Math.min(Math.abs(projectedDelta), room);
    allowances.set(pointId, Math.sign(projectedDelta) * magnitude);
  }
  return allowances;
}

function collectFixedEdgePointAllowances(
  contour,
  pointIds,
  anchorSide,
  projectedDelta,
  singleSided,
  independent = false
) {
  const allowances = new Map();
  const points = contour?.points || [];
  const towardTheDrag = anchorSide === "left" ? projectedDelta : -projectedDelta;
  const widthDelta = singleSided ? towardTheDrag : -towardTheDrag;
  if (widthDelta >= 0) {
    return allowances;
  }
  const farSide = anchorSide === "left" ? "right" : "left";
  const roomFor = (point) => {
    if (singleSided) {
      return Math.max(
        0,
        getRibbonPointWidth(point, contour?.defaultWidth) -
          MIN_FIXED_EDGE_POINT_TOTAL_WIDTH
      );
    }
    // Both sides move equally, so the far side may hit the floor first and end the drag. Under A the far side keeps its width and does not limit it.
    const sides = independent ? [anchorSide] : [anchorSide, farSide];
    return Math.max(
      0,
      Math.min(
        ...sides.map(
          (side) =>
            getRibbonPointHalfWidth(point, contour?.defaultWidth, side) -
            MIN_FIXED_EDGE_POINT_HALF_WIDTH
        )
      )
    );
  };
  for (const pointId of pointIds) {
    const point = points.find((candidate) => candidate.id === pointId);
    if (!point || point.type) continue;
    const group = getTiedEdgePointGroup(contour, point) || [point];
    const room = Math.min(...group.map(roomFor));
    const magnitude = Math.min(Math.abs(projectedDelta), room);
    allowances.set(pointId, Math.sign(projectedDelta) * magnitude);
  }
  return allowances;
}

function applyFixedEdgePointWidthDelta(
  workingPoint,
  originalPoint,
  defaultWidth,
  anchorSide,
  projectedDelta,
  round,
  singleSided = false,
  independent = false
) {
  const linked = originalPoint.width?.linked !== false;
  // Double-sided: the centerline moved, so one half-width gives back the same amount. Single-sided: the centerline stays, the sign flips, and the width carries the edge.
  const towardTheDrag = anchorSide === "left" ? projectedDelta : -projectedDelta;
  const widthDelta = singleSided ? towardTheDrag : -towardTheDrag;
  if (singleSided) {
    // Single-sided writes the total and keeps the split for when it goes double-sided.
    setRibbonPointTotalWidth(
      workingPoint,
      defaultWidth,
      Math.max(
        MIN_FIXED_EDGE_POINT_TOTAL_WIDTH,
        getRibbonPointWidth(originalPoint, defaultWidth) + widthDelta
      ),
      { round }
    );
    workingPoint.width.linked = linked;
    return;
  }
  const originalHalfWidth = getRibbonPointHalfWidth(
    originalPoint,
    defaultWidth,
    anchorSide
  );
  setRibbonPointSideWidth(
    workingPoint,
    defaultWidth,
    anchorSide,
    Math.max(MIN_FIXED_EDGE_POINT_HALF_WIDTH, originalHalfWidth + widthDelta),
    // Both sides move equally regardless of the link; under A the anchor side stays and the far edge moves with the centerline.
    { linked: !independent, round }
  );
  workingPoint.width.linked = linked;
}
function getFixedEdgePointAnchorSide(contour, projectedDelta, compress) {
  if (contour.singleSided === "left" || contour.singleSided === "right")
    return contour.singleSided;
  if (compress) return projectedDelta >= 0 ? "left" : "right";
  return projectedDelta >= 0 ? "right" : "left";
}
function collectSelectedPointKeys(selectedPointKeys) {
  const selected = new Map();
  for (const key of selectedPointKeys) {
    const parsed = parseRibbonPointKey(key);
    if (!parsed) continue;
    if (!selected.has(parsed.contourId)) selected.set(parsed.contourId, new Set());
    selected.get(parsed.contourId).add(parsed.pointId);
  }
  return selected;
}

export function* iterRibbonCurveSegments(contour) {
  const points = contour.points || [];
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  if (onCurveIndices.length < 2) {
    return;
  }
  const segmentCount = contour.closed
    ? onCurveIndices.length
    : onCurveIndices.length - 1;
  for (let si = 0; si < segmentCount; si++) {
    const startIndex = onCurveIndices[si];
    const endIndex = onCurveIndices[(si + 1) % onCurveIndices.length];
    const offCurvePoints = [];
    let j = (startIndex + 1) % points.length;
    while (j !== endIndex) {
      if (points[j].type) {
        offCurvePoints.push(points[j]);
      }
      j = (j + 1) % points.length;
    }
    yield {
      startPoint: points[startIndex],
      endPoint: points[endIndex],
      offCurvePoints,
    };
  }
}

export function buildRibbonTunniSegments(contour) {
  const points = contour?.points || [];
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i]?.type) {
      onCurveIndices.push(i);
    }
  }
  if (onCurveIndices.length < 2) {
    return [];
  }

  const segments = [];
  for (let i = 0; i < onCurveIndices.length - 1; i++) {
    segments.push(
      makeRibbonTunniSegment(contour, onCurveIndices[i], onCurveIndices[i + 1])
    );
  }
  if (contour?.closed) {
    segments.push(
      makeRibbonTunniSegment(
        contour,
        onCurveIndices[onCurveIndices.length - 1],
        onCurveIndices[0]
      )
    );
  }
  return segments.map((segment, segmentIndex) => ({ ...segment, segmentIndex }));
}

export function segmentToTunniPoints(segment) {
  if (!segment?.controlPoints || segment.controlPoints.length !== 2) {
    return null;
  }
  return [
    segment.startPoint,
    segment.controlPoints[0],
    segment.controlPoints[1],
    segment.endPoint,
  ];
}

export function calculateRibbonTunniPoint(segment) {
  const points = segmentToTunniPoints(segment);
  return points ? calculateCurvatureGizmoPoint(points) : null;
}

export function calculateRibbonTrueTunniPoint(segment) {
  const points = segmentToTunniPoints(segment);
  return points ? (calculateTunniPoint(points) ?? null) : null;
}

export function calculateRibbonControlPointsFromTunniDelta(
  delta,
  segment,
  preserveTensions = true
) {
  const points = segmentToTunniPoints(segment);
  if (!points) {
    return null;
  }
  const [startPoint, controlPoint1, controlPoint2, endPoint] = points;
  const direction1 = normalizeVector(subVectors(controlPoint1, startPoint));
  const direction2 = normalizeVector(subVectors(controlPoint2, endPoint));

  const averageDirection = normalizeVector(addVectors(direction1, direction2));
  const projection = dotVector(delta, averageDirection);

  if (preserveTensions) {
    const trueTunniPoint = calculateRibbonTrueTunniPoint(segment);
    if (trueTunniPoint) {
      const startDistance = distance(startPoint, trueTunniPoint);
      const endDistance = distance(endPoint, trueTunniPoint);
      if (startDistance > 0 && endDistance > 0) {
        const scale = (2 * projection) / (startDistance + endDistance);
        return [
          addProjected(controlPoint1, direction1, scale * startDistance),
          addProjected(controlPoint2, direction2, scale * endDistance),
        ];
      }
    }
    return [
      addProjected(controlPoint1, direction1, projection),
      addProjected(controlPoint2, direction2, projection),
    ];
  }

  return [
    addProjected(controlPoint1, direction1, dotVector(delta, direction1)),
    addProjected(controlPoint2, direction2, dotVector(delta, direction2)),
  ];
}

export function calculateRibbonOnCurveFromTunni(
  nextTrueTunniPoint,
  segment,
  equalizeDistances = true
) {
  const points = segmentToTunniPoints(segment);
  if (!points) {
    return null;
  }
  const [startPoint, controlPoint1, controlPoint2, endPoint] = points;
  const originalTrueTunniPoint = calculateRibbonTrueTunniPoint(segment);
  if (!originalTrueTunniPoint) {
    return null;
  }

  const direction1 = normalizeVector(subVectors(controlPoint1, startPoint));
  const direction2 = normalizeVector(subVectors(controlPoint2, endPoint));
  const delta = subVectors(nextTrueTunniPoint, originalTrueTunniPoint);
  const projection1 = dotVector(delta, direction1);
  const projection2 = dotVector(delta, direction2);
  const finalProjection = equalizeDistances ? (projection1 + projection2) / 2 : null;

  return [
    addProjected(startPoint, direction1, finalProjection ?? projection1),
    addProjected(endPoint, direction2, finalProjection ?? projection2),
  ];
}

export function calculateRibbonEqualizedControlPoints(segment) {
  const points = segmentToTunniPoints(segment);
  return points ? calculateEqualizedControlPoints(points) : null;
}

export function areRibbonTensionsEqualized(segment, tolerance = 0.01) {
  const points = segmentToTunniPoints(segment);
  return points ? areTensionsEqualized(points, tolerance) : true;
}

export function ribbonTunniHitTest(point, size, ribbonData, options = {}) {
  if (!ribbonData?.contours?.length) {
    return null;
  }
  const { midpointOnly = false, includeTrueTunni = true } = options;

  for (
    let contourIndex = ribbonData.contours.length - 1;
    contourIndex >= 0;
    contourIndex--
  ) {
    const contour = ribbonData.contours[contourIndex];
    const segments = buildRibbonTunniSegments(contour);
    for (let i = segments.length - 1; i >= 0; i--) {
      const segment = segments[i];
      if (segment.controlPoints.length !== 2) {
        continue;
      }
      if (!midpointOnly && includeTrueTunni) {
        const trueTunniPoint = calculateRibbonTrueTunniPoint(segment);
        if (trueTunniPoint && distance(point, trueTunniPoint) <= size) {
          return {
            type: "true-tunni",
            contourId: contour.id,
            contourIndex,
            segmentIndex: segment.segmentIndex,
            segment,
            tunniPoint: trueTunniPoint,
          };
        }
      }

      const tunniPoint = calculateRibbonTunniPoint(segment);
      if (tunniPoint && distance(point, tunniPoint) <= size) {
        return {
          type: "tunni",
          contourId: contour.id,
          contourIndex,
          segmentIndex: segment.segmentIndex,
          segment,
          tunniPoint,
        };
      }
    }
  }
  return null;
}

function makeRibbonTunniSegment(contour, startIndex, endIndex) {
  const points = contour.points || [];
  const controlEntries =
    startIndex < endIndex
      ? collectControlEntries(points, startIndex + 1, endIndex)
      : [
          ...collectControlEntries(points, startIndex + 1, points.length),
          ...collectControlEntries(points, 0, endIndex),
        ];
  return {
    contourId: contour.id,
    startPoint: points[startIndex],
    endPoint: points[endIndex],
    controlPoints: controlEntries.map((entry) => entry.point),
    startPointId: points[startIndex]?.id,
    endPointId: points[endIndex]?.id,
    controlPointIds: controlEntries.map((entry) => entry.point.id),
    startIndex,
    endIndex,
    controlIndices: controlEntries.map((entry) => entry.index),
  };
}

function collectControlEntries(points, startIndex, endIndex) {
  const entries = [];
  for (let i = startIndex; i < endIndex; i++) {
    if (points[i]?.type === "cubic") {
      entries.push({ point: points[i], index: i });
    }
  }
  return entries;
}

function addProjected(point, direction, projection) {
  const offset = mulVectorScalar(direction, projection);
  return {
    x: point.x + offset.x,
    y: point.y + offset.y,
  };
}

export function makeRibbonContour(data = {}, ribbonData = null) {
  return normalizeRibbonContour(
    {
      id: allocateRibbonId(ribbonData, data.id),
      closed: false,
      defaultWidth: DEFAULT_RIBBON_WIDTH,
      singleSided: null,
      points: [],
      ...data,
    },
    ribbonData
  );
}

export function makeRibbonPoint(data = {}, ribbonData = null) {
  return normalizeRibbonPoint(
    {
      id: allocateRibbonId(ribbonData, data.id),
      x: 0,
      y: 0,
      type: null,
      smooth: false,
      ...data,
    },
    ribbonData
  );
}

export function normalizeRibbonData(data) {
  const normalized = makeEmptyRibbonData();
  const usedIds = new Set();

  for (const contour of Array.isArray(data?.contours) ? data.contours : []) {
    normalized.contours.push(normalizeRibbonContour(contour, normalized, usedIds));
  }

  normalized.generated = Array.isArray(data?.generated)
    ? data.generated.map((entry) => ({
        ribbonContourId: asInteger(entry?.ribbonContourId, null),
        pathContourIndex: asInteger(entry?.pathContourIndex, null),
        pointMap: Array.isArray(entry?.pointMap) ? deepCopyObject(entry.pointMap) : [],
      }))
    : [];

  normalized.nextId = Math.max(
    asInteger(data?.nextId, 1),
    maxUsedId(usedIds) + 1,
    normalized.nextId
  );
  normalized.version = RIBBON_SCHEMA_VERSION;
  return normalized;
}

export function normalizeRibbonContour(contour, ribbonData = null, usedIds = null) {
  const id = normalizeId(contour?.id, ribbonData, usedIds);
  const normalized = {
    id,
    closed: contour?.closed === true,
    defaultWidth: asNonNegativeNumber(contour?.defaultWidth, DEFAULT_RIBBON_WIDTH),
    singleSided: VALID_SINGLE_SIDED.has(contour?.singleSided)
      ? contour.singleSided
      : null,
    capStyle: VALID_CAP_STYLES.has(contour?.capStyle) ? contour.capStyle : "butt",
    reversed: contour?.reversed === true,
    points: [],
  };
  if (VALID_CAP_BALL_SIDES.has(contour?.capBallSide)) {
    normalized.capBallSide = contour.capBallSide;
  }
  for (const point of Array.isArray(contour?.points) ? contour.points : []) {
    normalized.points.push(normalizeRibbonPoint(point, ribbonData, usedIds));
  }
  // Serifs turn on their own axis, so angle locks do not apply at serif ends; cleared here at the source.
  if (!normalized.closed) {
    const onCurves = normalized.points.filter((point) => !point.type);
    for (const end of [onCurves[0], onCurves[onCurves.length - 1]]) {
      if (end && (end.capStyle ?? normalized.capStyle) === "serif") {
        end.edgePointAngleLock = null;
      }
    }
  }
  return normalized;
}

export function normalizeRibbonPoint(point, ribbonData = null, usedIds = null) {
  const type = VALID_POINT_TYPES.has(point?.type) ? point.type : null;
  const normalized = {
    id: normalizeId(point?.id, ribbonData, usedIds),
    x: asFiniteNumber(point?.x, 0),
    y: asFiniteNumber(point?.y, 0),
    type,
    smooth: point?.smooth === true,
  };

  if (!type) {
    normalized.width = normalizeWidth(point?.width);
    normalized.nudge = normalizeNudge(point?.nudge);
    normalized.handleNudge = normalizeNudge(point?.handleNudge);
    normalized.vSlide = normalizeVSlide(point?.vSlide);
    normalized.segmentCurvature = normalizeSegmentCurvature(point?.segmentCurvature);
    normalized.locked = normalizeLocked(point?.locked);
    normalized.handleOffsets = normalizeHandleOffsets(point?.handleOffsets);
    // Drop terminals carry the whole block, zeros included, so masters compare field by field.
    if (point?.capStyle === "drop" || point?.capBallEdits) {
      normalized.capBallEdits = normalizeCapBallEdits(point?.capBallEdits);
    }
    normalized.serif = normalizeSerif(point?.serif);
    normalized.corner = normalizeCorner(point?.corner);
    normalized.capStyle = VALID_CAP_STYLES.has(point?.capStyle) ? point.capStyle : null;
    normalized.capBallSide = VALID_CAP_BALL_SIDES.has(point?.capBallSide)
      ? point.capBallSide
      : null;
    normalized.edgePointAngleLock = VALID_EDGE_POINT_ANGLE_LOCKS.has(
      point?.edgePointAngleLock
    )
      ? (point.edgePointAngleLock ?? null)
      : null;
    normalized.edgePointAngleLockMode = VALID_EDGE_POINT_ANGLE_LOCK_MODES.has(
      point?.edgePointAngleLockMode
    )
      ? point.edgePointAngleLockMode
      : DEFAULT_EDGE_POINT_ANGLE_LOCK_MODE;
    for (const field of CAP_POINT_FIELDS) {
      if (Number.isFinite(point?.[field])) {
        normalized[field] = point[field];
      }
    }
    const preset = normalizePointPreset(point?.preset);
    if (preset) {
      normalized.preset = preset;
    }
    const presetPick = normalizePointPreset(point?.presetPick);
    if (presetPick) {
      normalized.presetPick = presetPick;
    }
  }

  return normalized;
}

export function getRibbonContour(ribbonData, contourId) {
  return ribbonData?.contours?.find((contour) => contour.id === contourId) ?? null;
}

export function getRibbonPoint(ribbonData, contourId, pointId) {
  const contour = getRibbonContour(ribbonData, contourId);
  return contour?.points?.find((point) => point.id === pointId) ?? null;
}

export function appendRibbonContour(ribbonData, contourData = {}) {
  if (!ribbonData) {
    return null;
  }
  const contour = makeRibbonContour(contourData, ribbonData);
  ribbonData.contours.push(contour);
  return contour;
}

// Simplifies a centerline in every layer. Points with data beyond position and width are kept.
// New points take the stroke width by arc length between surviving neighbours; new ids from firstFreeId. Returns { pointsPerLayer, nextId } or null.
export function planRibbonContourSimplify(contoursPerLayer, simplify, firstFreeId) {
  const unpacked = contoursPerLayer.map((contour) => ({
    isClosed: contour.closed === true,
    points: contour.points.map((point) => ({
      x: point.x,
      y: point.y,
      ...(point.type ? { type: point.type } : {}),
      ...(point.smooth ? { smooth: true } : {}),
      ...(!point.type && carriesAuthoredData(point)
        ? { attrs: { ribbonAuthored: true } }
        : {}),
    })),
  }));
  const results = simplify(unpacked);
  if (!results) {
    return null;
  }
  let nextId = firstFreeId;
  const newIds = results[0].points.map((point) =>
    point.sourceIndex === undefined ? nextId++ : null
  );
  const pointsPerLayer = results.map((result, layerIndex) =>
    ribbonPointsFromSimplified(contoursPerLayer[layerIndex], result, newIds)
  );
  if (pointsPerLayer.some((points) => !points)) {
    return null;
  }
  return { pointsPerLayer, nextId };
}

function carriesAuthoredData(point) {
  const bare = normalizeRibbonPoint({
    id: point.id,
    x: point.x,
    y: point.y,
    smooth: point.smooth,
    width: point.width,
  });
  const stored = normalizeRibbonPoint(point);
  return JSON.stringify(stored) !== JSON.stringify(bare);
}

function ribbonPointsFromSimplified(contour, result, newIds) {
  const points = result.points.map((point, index) => {
    if (point.type) {
      return {
        id: newIds[index],
        x: point.x,
        y: point.y,
        type: point.type,
        smooth: false,
      };
    }
    if (point.sourceIndex !== undefined) {
      const kept = deepCopyObject(contour.points[point.sourceIndex]);
      kept.x = point.x;
      kept.y = point.y;
      kept.smooth = point.smooth === true;
      return kept;
    }
    return normalizeRibbonPoint({
      id: newIds[index],
      x: point.x,
      y: point.y,
      smooth: point.smooth === true,
    });
  });
  if (!interpolateNewPointWidths(points, contour, result.isClosed)) {
    return null;
  }
  return points;
}

function interpolateNewPointWidths(points, contour, isClosed) {
  const onCurve = points
    .map((point, index) => (point.type ? -1 : index))
    .filter((index) => index >= 0);
  const survivors = new Set(
    onCurve.filter((index) => contour.points.some((p) => p.id === points[index].id))
  );
  if (!survivors.size) {
    return false;
  }
  const segmentLength = (ordinal) => {
    const start = onCurve[ordinal];
    const end = onCurve[(ordinal + 1) % onCurve.length];
    const controls = [];
    for (let i = start; i !== end; i = (i + 1) % points.length) {
      controls.push(points[i]);
    }
    controls.push(points[end]);
    if (controls.length === 2) {
      return Math.hypot(controls[1].x - controls[0].x, controls[1].y - controls[0].y);
    }
    return new Bezier(controls.map((p) => ({ x: p.x, y: p.y }))).length();
  };
  const count = onCurve.length;
  const lengths = onCurve.map((_, ordinal) =>
    isClosed || ordinal < count - 1 ? segmentLength(ordinal) : 0
  );
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const index = onCurve[ordinal];
    if (survivors.has(index)) {
      continue;
    }
    let back = 0;
    let before = ordinal;
    do {
      before = (before - 1 + count) % count;
      back += lengths[before];
    } while (!survivors.has(onCurve[before]) && (isClosed || before > 0));
    let ahead = 0;
    let after = ordinal;
    do {
      ahead += lengths[after];
      after = (after + 1) % count;
    } while (!survivors.has(onCurve[after]) && (isClosed || after < count - 1));
    const from = points[onCurve[before]].width;
    const to = points[onCurve[after]].width;
    const share = back + ahead > 0 ? back / (back + ahead) : 0.5;
    points[index].width = {
      ...points[index].width,
      left: Math.round(from.left + (to.left - from.left) * share),
      right: Math.round(from.right + (to.right - from.right) * share),
      linked: from.linked && to.linked,
    };
  }
  return true;
}

// G2-harmonizes the centerline via the path pass. `pointKeys` limits the points (null: all; empty: none).
export function harmonizeRibbonPoints(ribbonData, pointKeys = null, options = {}) {
  return runRibbonCenterlinePass(ribbonData, pointKeys, (path, selected) =>
    harmonizePathInPlace(path, expandToJoints(path, selected), {
      roundCoordinates: true,
      ...options,
    })
  );
}

export function balanceRibbonPoints(ribbonData, pointKeys = null) {
  return runRibbonCenterlinePass(ribbonData, pointKeys, (path, selected) =>
    balancePathInPlace(path, selected)
  );
}

function runRibbonCenterlinePass(ribbonData, pointKeys, pass) {
  const path = new VarPackedPath();
  const addresses = [];
  const selected = [];
  for (const contour of ribbonData?.contours || []) {
    path.appendUnpackedContour({
      points: contour.points.map((point) => ({
        x: point.x,
        y: point.y,
        ...(point.type ? { type: point.type } : {}),
        ...(point.smooth ? { smooth: true } : {}),
      })),
      isClosed: contour.closed === true,
    });
    for (const point of contour.points) {
      if (!pointKeys || pointKeys.has(`${contour.id}/${point.id}`)) {
        selected.push(addresses.length);
      }
      addresses.push({ contourId: contour.id, point });
    }
  }
  if (!selected.length) {
    return [];
  }
  const report = pass(path, selected);
  // Only moved points: rewriting an unchanged value still records an undo step.
  for (let index = 0; index < addresses.length; index++) {
    const moved = path.getPoint(index);
    const point = addresses[index].point;
    if (point.x !== moved.x) {
      point.x = moved.x;
    }
    if (point.y !== moved.y) {
      point.y = moved.y;
    }
  }
  return report.map((entry) => {
    const index = entry.pointIndex ?? entry.segmentIndex;
    return {
      ...entry,
      contourId: addresses[index]?.contourId,
      pointId: addresses[index]?.point.id,
    };
  });
}

// Cuts at an on-curve, which ends up in both pieces (one with a new id). Closed contours rotate to start at the cut.
export function splitRibbonContourAtPoint(ribbonData, contourId, pointId) {
  const contour = getRibbonContour(ribbonData, contourId);
  if (!contour) {
    return null;
  }
  const index = contour.points.findIndex((point) => point.id === pointId);
  if (index < 0 || contour.points[index].type) {
    return null;
  }

  // A cut end has stroke on one side, so it cannot be smooth.
  const openEnd = (point) => ({ ...deepCopyObject(point), smooth: false });
  const renamed = (point) => ({
    ...openEnd(point),
    id: allocateRibbonId(ribbonData),
  });

  if (contour.closed) {
    contour.points = [
      openEnd(contour.points[index]),
      ...contour.points.slice(index + 1),
      ...contour.points.slice(0, index),
      renamed(contour.points[index]),
    ];
    contour.closed = false;
    return [contour.id];
  }

  const onCurveIndices = contour.points
    .map((point, i) => (point.type ? -1 : i))
    .filter((i) => i >= 0);
  if (index === onCurveIndices[0] || index === onCurveIndices.at(-1)) {
    return null;
  }

  const tail = [renamed(contour.points[index]), ...contour.points.slice(index + 1)];
  contour.points = [...contour.points.slice(0, index), openEnd(contour.points[index])];
  const second = appendRibbonContour(ribbonData, {
    ...deepCopyObject(contour),
    id: undefined,
    points: tail,
  });
  return [contour.id, second.id];
}

// Reverses travel order. Nothing moves, but per-side fields, handle roles (leftOut <-> rightIn) and pins swap.
// Pins move with their segment's start point. Absolute directions stay (unlike a mirror).
export function reverseRibbonContourPoints(contour) {
  const reversed = deepCopyObject(contour);
  reversed.points = reversed.points.slice().reverse();

  for (const point of reversed.points) {
    if (point.type) {
      continue;
    }
    for (const field of ["width", "nudge", "handleNudge", "locked", "corner"]) {
      swapProperties(point[field], "left", "right");
    }
    if (point.vSlide) {
      point.vSlide = {
        left: -(point.vSlide.right ?? 0),
        right: -(point.vSlide.left ?? 0),
      };
    }
    negateCornerDistribution(point);
    swapProperties(point.handleOffsets, "leftOut", "rightIn");
    swapProperties(point.handleOffsets, "leftIn", "rightOut");
    point.capBallSide = swapSideName(point.capBallSide);
    if (point.serif && typeof point.serif === "object") {
      point.serif.sides = swapSideName(point.serif.sides);
    }
  }

  // Moved in one pass, or one would overwrite a pin not yet read.
  const onCurves = reversed.points.filter((point) => !point.type);
  const pins = onCurves.map((point) => point.segmentCurvature);
  for (const [index, point] of onCurves.entries()) {
    // After reversal a point leaves the segment that used to arrive; on a closed contour the last leaves the closing segment.
    const source = reversed.closed ? pins[(index + 1) % pins.length] : pins[index + 1];
    point.segmentCurvature = normalizeSegmentCurvature(
      source ? { left: source.right, right: source.left } : null
    );
  }
  return reversed;
}

function ribbonOpenEndRole(contour, pointId) {
  if (!contour || contour.closed) {
    return null;
  }
  const onCurves = contour.points.filter((point) => !point.type);
  if (onCurves.length < 1) {
    return null;
  }
  if (onCurves[0].id === pointId) {
    return "head";
  }
  return onCurves.at(-1).id === pointId ? "tail" : null;
}

// Exact equality, no tolerance.
function ribbonPointsCoincide(first, second) {
  return first.x === second.x && first.y === second.y;
}

// Closes on its two ends without moving points; coinciding ends merge.
export function closeRibbonContour(ribbonData, contourId) {
  const contour = getRibbonContour(ribbonData, contourId);
  if (!contour || contour.closed) {
    return false;
  }
  const onCurveIndices = contour.points
    .map((point, index) => (point.type ? -1 : index))
    .filter((index) => index >= 0);
  if (onCurveIndices.length < 2) {
    return false;
  }
  const first = contour.points[onCurveIndices[0]];
  const last = contour.points[onCurveIndices.at(-1)];
  if (ribbonPointsCoincide(first, last)) {
    if (onCurveIndices.length === 2 && contour.points.length === 2) {
      return false;
    }
    contour.points.splice(onCurveIndices.at(-1), 1);
  }
  contour.closed = true;
  return true;
}

// Joins two open ends: closes a contour, or absorbs the second into the first, reversing as needed. The absorbed id is retired.
export function joinRibbonContours(ribbonData, firstEnd, secondEnd) {
  const first = getRibbonContour(ribbonData, firstEnd?.contourId);
  const second = getRibbonContour(ribbonData, secondEnd?.contourId);
  const firstRole = ribbonOpenEndRole(first, firstEnd?.pointId);
  const secondRole = ribbonOpenEndRole(second, secondEnd?.pointId);
  if (!firstRole || !secondRole) {
    return null;
  }

  if (first === second) {
    if (firstRole === secondRole) {
      return null;
    }
    return closeRibbonContour(ribbonData, first.id)
      ? { contourId: first.id, closed: true }
      : null;
  }

  // The survivor keeps its direction when possible; otherwise exactly one contour turns.
  let head = first;
  let tail = second;
  if (firstRole === "head" && secondRole === "tail") {
    head = second;
    tail = first;
  } else if (firstRole === "head" && secondRole === "head") {
    head = reverseRibbonContourPoints(first);
  } else if (firstRole === "tail" && secondRole === "tail") {
    tail = reverseRibbonContourPoints(second);
  }

  const survivor = head === second ? second : first;
  const absorbed = survivor === first ? second : first;
  // Coinciding ends keep the survivor's point; the dropped end's outgoing handles shape the joint.
  let tailPoints = tail.points;
  const joint = head.points.at(-1);
  const tailFirst = tailPoints.findIndex((point) => !point.type);
  if (tailFirst >= 0 && joint && ribbonPointsCoincide(joint, tailPoints[tailFirst])) {
    tailPoints = tailPoints.slice(tailFirst + 1);
  }
  survivor.points = [...head.points, ...tailPoints];
  survivor.closed = false;
  ribbonData.contours = ribbonData.contours.filter((contour) => contour !== absorbed);
  return { contourId: survivor.id, closed: false };
}

export function appendRibbonPoint(ribbonData, contourId, pointData = {}) {
  const contour = getRibbonContour(ribbonData, contourId);
  if (!contour) {
    return null;
  }
  const point = makeRibbonPoint(pointData, ribbonData);
  contour.points.push(point);
  return point;
}

export function updateRibbonPoint(ribbonData, contourId, pointId, patch) {
  const contour = getRibbonContour(ribbonData, contourId);
  if (!contour) {
    return null;
  }
  const pointIndex = contour.points.findIndex((point) => point.id === pointId);
  if (pointIndex < 0) {
    return null;
  }
  const updatedPoint = normalizeRibbonPoint({
    ...contour.points[pointIndex],
    ...patch,
    id: pointId,
  });
  contour.points[pointIndex] = updatedPoint;
  return updatedPoint;
}

// Deletes points with their handles. A deleted on-curve refits the bridge to the original geometry; a deleted off-curve removes its pair.
// Contours with no on-curves left are removed.

export function deleteRibbonPoints(ribbonData, pointRefs) {
  if (!ribbonData?.contours) {
    return false;
  }

  const indicesByContour = new Map();
  for (const [contourId, pointId] of pointRefs || []) {
    const contour = getRibbonContour(ribbonData, contourId);
    if (!contour) {
      continue;
    }
    const pointIndex = contour.points.findIndex((point) => point.id === pointId);
    if (pointIndex < 0) {
      continue;
    }
    if (!indicesByContour.has(contourId)) {
      indicesByContour.set(contourId, new Set());
    }
    indicesByContour.get(contourId).add(pointIndex);
  }
  if (!indicesByContour.size) {
    return false;
  }

  const contourIdsToRemove = [];
  for (const [contourId, selectedIndices] of indicesByContour) {
    const contour = getRibbonContour(ribbonData, contourId);
    const deleteSet = expandRibbonDeleteSet(contour, selectedIndices);

    let inheritFirstCap = null;
    let inheritLastCap = null;
    if (!contour.closed) {
      const firstOnCurve = findEndpointOnCurveIndex(contour.points, false);
      const lastOnCurve = findEndpointOnCurveIndex(contour.points, true);
      if (firstOnCurve !== null && deleteSet.has(firstOnCurve)) {
        inheritFirstCap = contour.points[firstOnCurve];
      }
      if (lastOnCurve !== null && deleteSet.has(lastOnCurve)) {
        inheritLastCap = contour.points[lastOnCurve];
      }
    }

    const newPoints = rebuildRibbonContourPoints(
      contour.points,
      deleteSet,
      contour.closed,
      ribbonData
    );

    if (!contour.closed && newPoints.length) {
      const newFirst = findEndpointOnCurveIndex(newPoints, false);
      const newLast = findEndpointOnCurveIndex(newPoints, true);
      if (newFirst !== null && newLast !== null) {
        if (newFirst === newLast) {
          const source = inheritLastCap || inheritFirstCap;
          if (source) {
            copyRibbonCapData(source, newPoints[newFirst]);
          }
        } else {
          if (inheritFirstCap) {
            copyRibbonCapData(inheritFirstCap, newPoints[newFirst]);
          }
          if (inheritLastCap) {
            copyRibbonCapData(inheritLastCap, newPoints[newLast]);
          }
        }
      }
    }

    if (!newPoints.some((point) => !point.type)) {
      contourIdsToRemove.push(contourId);
    } else {
      contour.points = newPoints;
    }
  }

  for (const contourId of contourIdsToRemove) {
    const contourIndex = ribbonData.contours.findIndex(
      (contour) => contour.id === contourId
    );
    if (contourIndex >= 0) {
      ribbonData.contours.splice(contourIndex, 1);
    }
  }

  return true;
}

function findEndpointOnCurveIndex(points, useEnd) {
  if (!points?.length) {
    return null;
  }
  if (useEnd) {
    for (let i = points.length - 1; i >= 0; i--) {
      if (!points[i].type) {
        return i;
      }
    }
    return null;
  }
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      return i;
    }
  }
  return null;
}

function copyRibbonCapData(sourcePoint, targetPoint) {
  if (!sourcePoint || !targetPoint || targetPoint.type) {
    return;
  }
  targetPoint.capStyle = sourcePoint.capStyle ?? null;
  targetPoint.capBallSide = sourcePoint.capBallSide ?? null;
  // The lock belongs to the terminal and moves with it.
  targetPoint.edgePointAngleLock = sourcePoint.edgePointAngleLock ?? null;
  targetPoint.edgePointAngleLockMode =
    sourcePoint.edgePointAngleLockMode ?? DEFAULT_EDGE_POINT_ANGLE_LOCK_MODE;
  for (const field of CAP_POINT_FIELDS) {
    if (Number.isFinite(sourcePoint[field])) {
      targetPoint[field] = sourcePoint[field];
    } else {
      delete targetPoint[field];
    }
  }
  if (sourcePoint.capBallEdits) {
    targetPoint.capBallEdits = normalizeCapBallEdits(sourcePoint.capBallEdits);
  } else {
    delete targetPoint.capBallEdits;
  }
}

function expandRibbonDeleteSet(contour, selectedIndices) {
  const points = contour.points;
  const numPoints = points.length;
  const isClosed = contour.closed;
  const expanded = new Set(selectedIndices);

  for (const pointIndex of selectedIndices) {
    const point = points[pointIndex];
    if (!point) {
      continue;
    }

    if (!point.type) {
      for (let i = 1; i < numPoints; i++) {
        const idx = (pointIndex - i + numPoints) % numPoints;
        if (!isClosed && idx > pointIndex) {
          break;
        }
        if (points[idx].type) {
          expanded.add(idx);
        } else {
          break;
        }
      }
      for (let i = 1; i < numPoints; i++) {
        const idx = (pointIndex + i) % numPoints;
        if (!isClosed && idx < pointIndex) {
          break;
        }
        if (points[idx].type) {
          expanded.add(idx);
        } else {
          break;
        }
      }
      continue;
    }

    const prevIdx = (pointIndex - 1 + numPoints) % numPoints;
    const nextIdx = (pointIndex + 1) % numPoints;
    const prevPoint = points[prevIdx];
    const nextPoint = points[nextIdx];
    if (!prevPoint?.type && nextPoint?.type) {
      expanded.add(nextIdx);
    } else if (prevPoint?.type && !nextPoint?.type) {
      expanded.add(prevIdx);
    }
  }

  return expanded;
}

function rebuildRibbonContourPoints(points, deleteSet, isClosed, ribbonData) {
  const numPoints = points.length;

  const deletedOnCurves = new Set();
  for (const idx of deleteSet) {
    if (!points[idx]?.type) {
      deletedOnCurves.add(idx);
    }
  }

  // Smooth flags next to a removed segment no longer apply.
  const disturbedOnCurveIds = new Set();
  for (const idx of deleteSet) {
    for (const direction of [-1, 1]) {
      const neighbor = findSurvivingOnCurve(
        points,
        idx,
        deletedOnCurves,
        isClosed,
        direction
      );
      if (neighbor !== null) {
        disturbedOnCurveIds.add(points[neighbor].id);
      }
    }
  }

  const newPoints = [];
  const processedSegments = new Set();

  for (let i = 0; i < numPoints; i++) {
    const point = points[i];

    if (!deleteSet.has(i)) {
      newPoints.push(point);
      continue;
    }
    if (point.type) {
      continue;
    }

    // Refits the bridge between survivors, sampling the original geometry through the deleted point.
    const prevOnCurve = findSurvivingOnCurve(points, i, deletedOnCurves, isClosed, -1);
    const nextOnCurve = findSurvivingOnCurve(points, i, deletedOnCurves, isClosed, +1);
    const segmentKey = `${prevOnCurve}-${nextOnCurve}`;
    if (processedSegments.has(segmentKey)) {
      continue;
    }
    processedSegments.add(segmentKey);

    if (prevOnCurve !== null && nextOnCurve !== null) {
      const handles = computeHandlesForRibbonSegment(
        points,
        prevOnCurve,
        nextOnCurve,
        ribbonData
      );
      if (handles?.length) {
        const prevIdx = newPoints.findIndex(
          (candidate) => candidate.id === points[prevOnCurve].id
        );
        if (prevIdx >= 0) {
          newPoints.splice(prevIdx + 1, 0, ...handles);
        }
      }
    }
  }

  fixRibbonSmoothFlags(newPoints, isClosed, disturbedOnCurveIds);
  return newPoints;
}

function findSurvivingOnCurve(points, startIdx, deletedOnCurves, isClosed, direction) {
  const numPoints = points.length;
  for (let j = 1; j < numPoints; j++) {
    const idx = (startIdx + direction * j + numPoints * j) % numPoints;
    if (!isClosed && (direction < 0 ? idx > startIdx : idx < startIdx)) {
      return null;
    }
    if (!points[idx].type && !deletedOnCurves.has(idx)) {
      return idx;
    }
  }
  return null;
}

function fixRibbonSmoothFlags(points, isClosed, disturbedIds = null) {
  const numPoints = points.length;
  if (numPoints < 2) {
    return;
  }
  for (let i = 0; i < numPoints; i++) {
    const point = points[i];
    if (point.type || !point.smooth) {
      continue;
    }
    if (!isClosed && (i === 0 || i === numPoints - 1)) {
      point.smooth = false;
      continue;
    }
    const prevPoint = points[(i - 1 + numPoints) % numPoints];
    const nextPoint = points[(i + 1) % numPoints];
    if (!prevPoint?.type && !nextPoint?.type) {
      point.smooth = false;
      continue;
    }
    // A smooth point now beside a straight: its handle must continue the straight or the outline folds.
    if (
      (!prevPoint?.type || !nextPoint?.type) &&
      (!disturbedIds || disturbedIds.has(point.id))
    ) {
      alignRibbonSmoothHandles(point, prevPoint, nextPoint);
    }
  }
}

export function alignRibbonSmoothHandles(anchorPoint, prevPoint, nextPoint) {
  if (prevPoint?.type && nextPoint?.type) {
    const [newPrevPoint, newNextPoint] = alignHandles(
      prevPoint,
      anchorPoint,
      nextPoint
    );
    prevPoint.x = newPrevPoint.x;
    prevPoint.y = newPrevPoint.y;
    nextPoint.x = newNextPoint.x;
    nextPoint.y = newNextPoint.y;
  } else if (prevPoint?.type) {
    const newPrevPoint = alignHandle(nextPoint, anchorPoint, prevPoint);
    prevPoint.x = newPrevPoint.x;
    prevPoint.y = newPrevPoint.y;
  } else if (nextPoint?.type) {
    const newNextPoint = alignHandle(prevPoint, anchorPoint, nextPoint);
    nextPoint.x = newNextPoint.x;
    nextPoint.y = newNextPoint.y;
  }
}

function computeHandlesForRibbonSegment(points, prevIdx, nextIdx, ribbonData) {
  const segment = collectRibbonSegmentPoints(points, prevIdx, nextIdx);
  if (segment.length < 2) {
    return null;
  }
  if (segment.length === 2 || !segment.slice(1, -1).some((point) => point.type)) {
    return [];
  }

  const samples = sampleRibbonCurve(segment);
  if (samples.length < 2) {
    return null;
  }
  const leftTangent = getRibbonEndTangent(segment, true);
  const rightTangent = getRibbonEndTangent(segment, false);
  const bezier = fitCubic(samples, leftTangent, rightTangent, 0.1);
  if (!bezier || bezier.points.length !== 4) {
    return null;
  }
  return [
    makeRibbonPoint(
      { x: bezier.points[1].x, y: bezier.points[1].y, type: "cubic" },
      ribbonData
    ),
    makeRibbonPoint(
      { x: bezier.points[2].x, y: bezier.points[2].y, type: "cubic" },
      ribbonData
    ),
  ];
}

function collectRibbonSegmentPoints(points, prevIdx, nextIdx) {
  const numPoints = points.length;
  const segment = [];
  let idx = prevIdx;
  while (true) {
    segment.push(points[idx]);
    if (idx === nextIdx) {
      break;
    }
    idx = (idx + 1) % numPoints;
    if (segment.length > numPoints) {
      break;
    }
  }
  return segment;
}

function sampleRibbonCurve(segment) {
  const samples = [{ x: segment[0].x, y: segment[0].y }];

  let i = 0;
  while (i < segment.length - 1) {
    const startPt = segment[i];
    let j = i + 1;
    while (j < segment.length && segment[j].type) {
      j++;
    }
    if (j >= segment.length) {
      break;
    }
    const endPt = segment[j];
    const handles = segment.slice(i + 1, j);

    if (handles.length === 0) {
      for (const t of [0.25, 0.5, 0.75]) {
        samples.push({
          x: startPt.x + (endPt.x - startPt.x) * t,
          y: startPt.y + (endPt.y - startPt.y) * t,
        });
      }
      samples.push({ x: endPt.x, y: endPt.y });
    } else {
      const bez =
        handles.length === 1
          ? new Bezier(
              startPt.x,
              startPt.y,
              handles[0].x,
              handles[0].y,
              endPt.x,
              endPt.y
            )
          : new Bezier(
              startPt.x,
              startPt.y,
              handles[0].x,
              handles[0].y,
              handles[handles.length - 1].x,
              handles[handles.length - 1].y,
              endPt.x,
              endPt.y
            );
      for (const t of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
        const pt = bez.compute(t);
        samples.push({ x: pt.x, y: pt.y });
      }
      samples.push({ x: endPt.x, y: endPt.y });
    }

    i = j;
  }

  return samples;
}

function getRibbonEndTangent(segment, isStart) {
  if (segment.length < 2) {
    return { x: 1, y: 0 };
  }
  let from, to;
  if (isStart) {
    from = segment[0];
    to = segment[1];
  } else {
    from = segment[segment.length - 1];
    to = segment[segment.length - 2];
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-10) {
    return { x: 1, y: 0 };
  }
  return { x: dx / len, y: dy / len };
}

// Path contour indices of generated contours; derived data, not editable path geometry.
export function getGeneratedPathContourIndices(ribbonData) {
  const indices = new Set();
  for (const entry of ribbonData?.generated || []) {
    if (Number.isInteger(entry.pathContourIndex) && entry.pathContourIndex >= 0) {
      indices.add(entry.pathContourIndex);
    }
  }
  return indices;
}

// Stroke width at a centerline place, measured on the drawn outline: rays square to the centerline stop at the first generated edge each way.
// Left is the travel direction turned clockwise. Returns {left, right}, or null if a side has no edge.
export function measureGeneratedHalfWidths(
  ribbonData,
  contourId,
  path,
  position,
  direction
) {
  const outline = generatedOutlineSubPath(ribbonData, contourId, path);
  if (!outline || !outline.numContours) {
    return null;
  }
  const travel = normalizeVector(direction);
  if (!Number.isFinite(travel.x) || !Number.isFinite(travel.y)) {
    return null;
  }
  const normal = rotateVector90CW(travel);
  const hitTester = new PathHitTester(outline, outline.getControlBounds());

  // Single-sided: only the drawn side is measured, split evenly (the split is unknown).
  const drawnSide = getRibbonContour(ribbonData, contourId)?.singleSided;
  if (drawnSide === "left" || drawnSide === "right") {
    // Rounding can put the centerline edge up to half a unit ahead; anything within one unit counts.
    const measured = firstEdgeDistance(
      hitTester,
      position,
      drawnSide === "left" ? normal : mulVectorScalar(normal, -1),
      SINGLE_SIDED_CENTERLINE_EDGE
    );
    return measured === null ? null : { left: measured / 2, right: measured / 2 };
  }

  const left = firstEdgeDistance(hitTester, position, normal);
  const right = firstEdgeDistance(hitTester, position, mulVectorScalar(normal, -1));
  return left === null || right === null ? null : { left, right };
}

// From the generator's record, not geometry.
export function generatedPathContourIndices(ribbonData, contourId) {
  return (ribbonData?.generated || [])
    .filter((entry) => entry.ribbonContourId === contourId)
    .map((entry) => entry.pathContourIndex)
    .filter((contourIndex) => Number.isInteger(contourIndex));
}

// Only this contour's outline, so crossing strokes cannot stop the ray.
function generatedOutlineSubPath(ribbonData, contourId, path) {
  if (!path) {
    return null;
  }
  const outline = new VarPackedPath();
  for (const contourIndex of generatedPathContourIndices(ribbonData, contourId)) {
    if (contourIndex >= path.numContours) {
      continue;
    }
    outline.appendUnpackedContour(path.getUnpackedContour(contourIndex));
  }
  return outline;
}

// The nearest crossing ahead; anything at or behind is the other side or the centerline.
const EDGE_DISTANCE_EPSILON = 1e-6;
const SINGLE_SIDED_CENTERLINE_EDGE = 1;

function firstEdgeDistance(
  hitTester,
  origin,
  direction,
  minimum = EDGE_DISTANCE_EPSILON
) {
  let nearest = null;
  for (const crossing of hitTester.rayIntersections(origin, direction)) {
    const along = dotVector(subVectors(crossing, origin), direction);
    if (along > minimum && (nearest === null || along < nearest)) {
      nearest = along;
    }
  }
  return nearest;
}

export function getRibbonPointHalfWidth(point, defaultWidth, side) {
  const width = normalizeWidth(point?.width);
  if (side === "left") {
    return width.left;
  }
  if (side === "right") {
    return width.right;
  }
  return asNonNegativeNumber(defaultWidth, DEFAULT_RIBBON_WIDTH) / 2;
}

export function getRibbonPointWidth(point, defaultWidth, side = null) {
  if (side === "left") {
    return getRibbonPointHalfWidth(point, defaultWidth, "left") * 2;
  }
  if (side === "right") {
    return getRibbonPointHalfWidth(point, defaultWidth, "right") * 2;
  }
  return (
    getRibbonPointHalfWidth(point, defaultWidth, "left") +
    getRibbonPointHalfWidth(point, defaultWidth, "right")
  );
}

export function getRibbonPointNudge(point, side, defaultWidth = DEFAULT_RIBBON_WIDTH) {
  if (isRibbonSideLocked(point, side, "slide")) {
    return 0;
  }
  if (getRibbonPointHalfWidth(point, defaultWidth, side) < 0.5) {
    return 0;
  }
  return normalizeNudge(point?.nudge)[side];
}

export function setRibbonPointSideWidth(
  point,
  defaultWidth,
  side,
  halfWidth,
  { linked = point?.width?.linked !== false, round = Math.round, force = false } = {}
) {
  assertRibbonEdgePointSide(side);
  const otherSide = side === "left" ? "right" : "left";
  // Lowest-level width writer, so the width lock applies on every route. `force` is for locking itself.
  if (!force && isRibbonSideLocked(point, side, "width")) {
    return;
  }
  // Linked writes move both sides; a locked other side is skipped.
  const carryToOtherSide =
    linked && (force || !isRibbonSideLocked(point, otherSide, "width"));
  const width = normalizeWidth(point?.width);
  const value = Math.max(0, round(halfWidth));
  if (carryToOtherSide) {
    // Moves both sides by the same delta (keeping left minus right), as the fixed-edge-point drag needs.
    // Per-side writes keeping the share go through setRibbonPointWidthFromSide.
    width[otherSide] = Math.max(0, round(width[otherSide] + value - width[side]));
  }
  width[side] = value;
  width.linked = linked;
  point.width = width;
}

export function setRibbonPointSideNudge(
  point,
  side,
  nudge,
  { round = Math.round } = {}
) {
  assertRibbonEdgePointSide(side);
  const normalizedNudge = normalizeNudge(point?.nudge);
  normalizedNudge[side] = round(asFiniteNumber(nudge, 0));
  point.nudge = normalizedNudge;
}

export function getRibbonPointHandleNudge(point, side) {
  assertRibbonEdgePointSide(side);
  return normalizeNudge(point?.handleNudge)[side];
}

export function setRibbonPointSideHandleNudge(
  point,
  side,
  nudge,
  { round = Math.round } = {}
) {
  assertRibbonEdgePointSide(side);
  const normalizedNudge = normalizeNudge(point?.handleNudge);
  normalizedNudge[side] = round(asFiniteNumber(nudge, 0));
  point.handleNudge = normalizedNudge;
}

export function setRibbonContourDefaultWidth(
  contour,
  defaultWidth,
  { round = Math.round } = {}
) {
  contour.defaultWidth = Math.max(0, round(asFiniteNumber(defaultWidth, 0)));
}

// Pinned tension of the segment starting at `point` on `side`, or null.
export function getRibbonSegmentCurvature(point, side) {
  assertRibbonEdgePointSide(side);
  const value = point?.segmentCurvature?.[side];
  return Number.isFinite(value) ? value : null;
}

// Sets or clears a pin. Only a sanity guard here; the design ceiling is the drag's. Unreachable pins clamp the output and stay stored.
export function setRibbonSegmentCurvature(point, side, tension) {
  assertRibbonEdgePointSide(side);
  const curvature = normalizeSegmentCurvature(point?.segmentCurvature);
  curvature[side] = Number.isFinite(tension)
    ? Math.min(Math.max(tension, 0), MAX_STORED_SEGMENT_TENSION)
    : null;
  point.segmentCurvature = curvature;
}

// Pins live on the segment's start: `out` owns its own point's pin, `in` the previous point's.
export function clearRibbonEdgePointCurvaturePins(contour, point, side, role = null) {
  assertRibbonEdgePointSide(side);
  if (role !== "in") {
    setRibbonSegmentCurvature(point, side, null);
  }
  if (role === "out") {
    return;
  }
  const onCurves = (contour?.points || []).filter((candidate) => !candidate.type);
  const index = onCurves.indexOf(point);
  const previous =
    index > 0 ? onCurves[index - 1] : contour?.closed ? onCurves.at(-1) : null;
  if (previous && previous !== point) {
    setRibbonSegmentCurvature(previous, side, null);
  }
}

export function getRibbonHandleOffsetKey(side, role) {
  assertRibbonEdgePointSide(side);
  assertRibbonHandleRole(role);
  return `${side}${role === "in" ? "In" : "Out"}`;
}

export function getRibbonHandleOffset(point, side, role) {
  const key = getRibbonHandleOffsetKey(side, role);
  const offset = point?.handleOffsets?.[key];
  return {
    x: asFiniteNumber(offset?.x, 0),
    y: asFiniteNumber(offset?.y, 0),
    detached: offset?.detached === true,
    collapsedByCurvature: offset?.collapsedByCurvature === true,
    turn: asFiniteNumber(offset?.turn, 0),
    turnKeepsLength: offset?.turnKeepsLength === true,
  };
}

export function setRibbonHandleOffset(
  point,
  side,
  role,
  offset,
  { round = Math.round } = {}
) {
  const key = getRibbonHandleOffsetKey(side, role);
  const existing = getRibbonHandleOffset(point, side, role);
  point.handleOffsets = {
    ...normalizeHandleOffsets(point?.handleOffsets),
    [key]: {
      x: round(asFiniteNumber(offset?.x, 0)),
      y: round(asFiniteNumber(offset?.y, 0)),
      detached: offset?.detached === true || existing.detached === true,
      ...markCollapsedByCurvature(offset?.collapsedByCurvature),
      // Offset writes keep the turn unless they set it.
      ...keepTurn(
        offset?.turn ?? existing.turn,
        offset?.turnKeepsLength ?? existing.turnKeepsLength
      ),
    },
  };
}

// A length-keeping turn changes only the angle.
function keepTurn(turn, keepsLength = false) {
  if (!Number.isFinite(turn) || turn === 0) return {};
  return keepsLength === true ? { turn, turnKeepsLength: true } : { turn };
}

const HANDLE_ANGLE_MARKS = [0, 30, 45, 60, 90];
const HANDLE_ANGLE_SNAP = 2;
export function snapHandleAngle(angle) {
  const degrees = (angle * 180) / Math.PI;
  const quadrant = Math.floor(degrees / 90) * 90;
  let best = null;
  for (const base of [quadrant - 90, quadrant, quadrant + 90]) {
    for (const mark of HANDLE_ANGLE_MARKS) {
      const candidate = base + mark;
      const distance = Math.abs(candidate - degrees);
      if (distance <= HANDLE_ANGLE_SNAP && (!best || distance < best.distance)) {
        best = { candidate, distance };
      }
    }
  }
  return best ? (best.candidate * Math.PI) / 180 : angle;
}

// Hand turn in degrees CCW on top of the generator's (Alt+Z).
export function setRibbonHandleTurn(
  point,
  side,
  role,
  degrees,
  { keepsLength = false } = {}
) {
  const key = getRibbonHandleOffsetKey(side, role);
  const handleOffsets = normalizeHandleOffsets(point?.handleOffsets);
  const { turn: _old, turnKeepsLength: _oldKeeps, ...rest } = handleOffsets[key] || {};
  handleOffsets[key] = {
    ...rest,
    ...keepTurn(asFiniteNumber(degrees, 0), keepsLength),
  };
  point.handleOffsets = handleOffsets;
}

// Which control collapsed this handle: the curvature gizmo stores a sub-floor displacement and releases it on the way up.
// Hand-placed handles carry no mark; not OR'd, so a later write without the mark removes the gizmo's ownership.
function markCollapsedByCurvature(collapsedByCurvature) {
  return collapsedByCurvature === true ? { collapsedByCurvature: true } : {};
}

export function setRibbonHandleDetached(point, side, detached) {
  assertRibbonEdgePointSide(side);
  // Written directly: setRibbonHandleOffset ORs `detached`, which would prevent un-detaching.
  const handleOffsets = normalizeHandleOffsets(point?.handleOffsets);
  for (const role of ["in", "out"]) {
    const key = getRibbonHandleOffsetKey(side, role);
    const offset = getRibbonHandleOffset(point, side, role);
    handleOffsets[key] = {
      x: offset.x,
      y: offset.y,
      detached: detached === true,
      // Detaching keeps the collapse mark.
      ...markCollapsedByCurvature(offset.collapsedByCurvature),
    };
  }
  point.handleOffsets = handleOffsets;
}

// Single rule for side-named width writes (canvas gizmo, panel fields, label scrubs).
// Linked: keeps the share and sets the total through this side's share (a zero side returns false). Unlinked: sides are independent.
// A writes this side alone for one drag; the stored link flag is read, never written.
export function setRibbonPointWidthFromSide(
  point,
  defaultWidth,
  side,
  halfWidth,
  { round = Math.round, independent = false } = {}
) {
  assertRibbonEdgePointSide(side);
  // Width-locked sides refuse every write, even under A.
  if (isRibbonSideLocked(point, side, "width")) {
    return false;
  }
  const otherSide = side === "left" ? "right" : "left";
  if (independent) {
    const linked = point?.width?.linked !== false;
    setRibbonPointSideWidth(point, defaultWidth, side, halfWidth, {
      linked: false,
      round,
    });
    point.width.linked = linked;
    clearCollapsedEdgePointSides(point);
    return true;
  }
  // With the other side locked, this side is written alone.
  if (point?.width?.linked === false || isRibbonSideLocked(point, otherSide, "width")) {
    setRibbonPointSideWidth(point, defaultWidth, side, halfWidth, {
      linked: false,
      round,
    });
    return true;
  }
  const width = normalizeWidth(point?.width);
  const total = width.left + width.right;
  const share = total > 0 ? width[side] / total : 0.5;
  if (!(share > 0)) {
    return false;
  }
  // The dragged side lands at the cursor; the other follows the share. (The total writer rounds the other way.)
  const value = Math.max(0, round(halfWidth));
  width[side] = value;
  width[otherSide] = Math.max(0, round((value * (1 - share)) / share));
  point.width = width;
  clearCollapsedEdgePointSides(point);
  return true;
}

export function setRibbonPointTotalWidth(
  point,
  defaultWidth,
  totalWidth,
  { round = Math.round } = {}
) {
  // Both halves are rewritten here, so a lock on either one holds the whole.
  if (
    isRibbonSideLocked(point, "left", "width") ||
    isRibbonSideLocked(point, "right", "width")
  ) {
    return;
  }
  const width = normalizeWidth(point?.width);
  const total = Math.max(0, asFiniteNumber(totalWidth, 0));
  const currentTotal = width.left + width.right;
  const leftFrac = currentTotal > 0 ? width.left / currentTotal : 0.5;
  // Rounds one side and takes the remainder, so the stored total is exact.
  const rounded = Math.max(0, round(total));
  width.left = Math.min(rounded, Math.max(0, round(total * leftFrac)));
  width.right = rounded - width.left;
  point.width = width;
  clearCollapsedEdgePointSides(point);
}

export function setRibbonPointWidthDistribution(
  point,
  defaultWidth,
  distribution,
  { round = Math.round } = {}
) {
  const width = normalizeWidth(point?.width);
  const total = width.left + width.right;
  const d = Math.max(-100, Math.min(100, asFiniteNumber(distribution, 0)));
  width.left = Math.max(0, round((total * (1 + d / 100)) / 2));
  width.right = Math.max(0, round((total * (1 - d / 100)) / 2));
  point.width = width;
  clearCollapsedEdgePointSides(point);
}

// The preset width is a total, written like a typed total. The caller applies the projection side; the contour default width is untouched.
export function applyRibbonWidthPreset(point, defaultWidth, preset, options = {}) {
  const normalized = normalizeWidthPreset(preset);
  setRibbonPointTotalWidth(point, defaultWidth, normalized.width, options);
}

export function setRibbonPointWidthLinked(point, linked) {
  const width = normalizeWidth(point?.width);
  width.linked = linked === true;
  point.width = width;
}

export function setRibbonPointWidthTied(point, tied) {
  const width = normalizeWidth(point?.width);
  width.tied = tied === true;
  point.width = width;
}

// Unrecognized values clear the lock.
export function setRibbonPointEdgePointAngleLock(point, lock) {
  point.edgePointAngleLock = VALID_EDGE_POINT_ANGLE_LOCKS.has(lock)
    ? (lock ?? null)
    : null;
}

export function setRibbonPointEdgePointAngleLockMode(point, mode) {
  point.edgePointAngleLockMode = VALID_EDGE_POINT_ANGLE_LOCK_MODES.has(mode)
    ? mode
    : DEFAULT_EDGE_POINT_ANGLE_LOCK_MODE;
}

export function setRibbonContourSingleSided(contour, sideOrNull) {
  contour.singleSided = VALID_SINGLE_SIDED.has(sideOrNull) ? sideOrNull : null;
}

// Flips the generated outline's winding, leaving the centerline (reversing points would swap every per-side field).
export function setRibbonContourReversed(contour, reversed) {
  contour.reversed = reversed === true;
}

export function setRibbonCapParameters(point, values, { round = null } = {}) {
  if (!values || typeof values !== "object") {
    return;
  }
  if (VALID_CAP_STYLES.has(values.capStyle)) {
    point.capStyle = values.capStyle;
  }
  if (VALID_CAP_BALL_SIDES.has(values.capBallSide)) {
    point.capBallSide = values.capBallSide;
  }
  for (const field of CAP_POINT_FIELDS) {
    if (field in values && Number.isFinite(values[field])) {
      point[field] = round ? round(values[field]) : values[field];
    }
  }
}

// Partial merge: only keys in `values` are written.
export function setRibbonSerifParameters(point, values) {
  if (!values || typeof values !== "object") {
    return;
  }
  const serif = normalizeSerif(point?.serif);
  // Links first, so a write setting a link and a value reads the new link.
  if (values.links && typeof values.links === "object") {
    for (const field of SERIF_HALF_FIELDS) {
      if (field in values.links) {
        serif.links[field] = values.links[field] === true;
      }
    }
  }
  const halfValues = (side) =>
    values[side] && typeof values[side] === "object" ? values[side] : null;
  for (const side of ["left", "right"]) {
    const own = halfValues(side);
    if (!own) {
      continue;
    }
    const other = halfValues(side === "left" ? "right" : "left");
    const otherSide = side === "left" ? "right" : "left";
    for (const field of SERIF_HALF_FIELDS) {
      if (!(field in own)) {
        continue;
      }
      const value = Number.isFinite(own[field]) ? own[field] : 0;
      serif[side][field] = value;
      // A closed chain carries a one-half write across; naming both halves sets both.
      if (serif.links[field] && !(other && field in other)) {
        serif[otherSide][field] = value;
      }
    }
  }
  if (VALID_SERIF_AXIS_MODES.has(values.axisMode)) {
    serif.axisMode = values.axisMode;
  }
  if (VALID_SERIF_SIDES.has(values.sides)) {
    serif.sides = values.sides;
  }
  for (const field of SERIF_TERMINAL_FIELDS) {
    if (!(field in values)) {
      continue;
    }
    const value = values[field];
    // Empty input (mixed selection) leaves the angles unchanged.
    serif[field] = Number.isFinite(value)
      ? value
      : field === "axisAngle" || field === "axisTilt"
        ? serif[field]
        : 0;
  }
  // Clamped to tip-to-tip, so the panel shows the value that draws.
  serif.undersideCupBalance = Math.min(Math.max(serif.undersideCupBalance, -1), 1);
  point.serif = serif;
}

// Preset fields: both halves, per-field links, axis mode with angle and tilt, underside cup. A switched-off side is stored as zeros.
export const SERIF_PRESET_FIELDS = Object.freeze([
  ...SERIF_HALF_FIELDS,
  "undersideCup",
  "undersideCupTension",
  "undersideCupBalance",
]);

const SERIF_CUP_FIELDS = Object.freeze([
  "undersideCup",
  "undersideCupTension",
  "undersideCupBalance",
]);

function normalizeSerifPresetHalf(block) {
  const half = {};
  for (const field of SERIF_HALF_FIELDS) {
    const value = Number(block?.[field]);
    half[field] = Number.isFinite(value) ? value : 0;
  }
  return half;
}

function normalizeSerifPreset(preset) {
  // A one-wing preset applies to both halves with all links closed.
  const left = normalizeSerifPresetHalf(preset?.left ?? preset);
  const right = preset?.right ? normalizeSerifPresetHalf(preset.right) : { ...left };
  const links = {};
  for (const field of SERIF_HALF_FIELDS) {
    links[field] = preset?.links?.[field] !== false;
  }
  const normalized = {
    left,
    right,
    links,
    axisMode: VALID_SERIF_AXIS_MODES.has(preset?.axisMode)
      ? preset.axisMode
      : "perpendicular",
    axisAngle: Number.isFinite(Number(preset?.axisAngle))
      ? Number(preset.axisAngle)
      : 0,
    axisTilt: Number.isFinite(Number(preset?.axisTilt)) ? Number(preset.axisTilt) : 0,
  };
  for (const field of SERIF_CUP_FIELDS) {
    const value = Number(preset?.[field]);
    // Presets without a cup tension keep the captured foot.
    normalized[field] = Number.isFinite(value)
      ? value
      : (SERIF_FIELD_DEFAULTS[field] ?? 0);
  }
  return normalized;
}

export const SERIF_PRESETS = Object.freeze(
  [{ name: "Default", wingLength: 20, tipThickness: 20, wingSlope: 20 }].map((preset) =>
    Object.freeze({ name: preset.name, ...normalizeSerifPreset(preset) })
  )
);

export const DEFAULT_SERIF_PRESET = SERIF_PRESETS[0];

export function defaultSerifPresetList() {
  return ["uppercase", "lowercase"].map((glyphCase) => ({
    ...cloneRibbonDefaultValue(DEFAULT_SERIF_PRESET),
    case: glyphCase,
  }));
}

// Ensures each case has Default (prepended if missing); edited ones stay.
function withDefaultSerifPresets(list) {
  const stored = Array.isArray(list) ? list : [];
  const missing = defaultSerifPresetList().filter(
    (entry) =>
      !stored.some(
        (preset) =>
          preset?.name === DEFAULT_SERIF_PRESET.name &&
          (preset?.case ?? "uppercase") === entry.case
      )
  );
  return [...missing, ...stored];
}

// Switched-off sides are captured as zeros.
export function captureSerifPreset(point) {
  const serif = normalizeSerif(point?.serif);
  const zeroes = { ...SERIF_HALF_ZEROS };
  return normalizeSerifPreset({
    left: serif.sides === "right" ? zeroes : serif.left,
    right: serif.sides === "left" ? zeroes : serif.right,
    links: serif.links,
    axisMode: serif.axisMode,
    axisAngle: serif.axisAngle,
    axisTilt: serif.axisTilt,
    undersideCup: serif.undersideCup,
    undersideCupTension: serif.undersideCupTension,
    undersideCupBalance: serif.undersideCupBalance,
  });
}

// Whether the point has its own serif shape, whatever its cap style; compared against the empty shape.
export function hasRibbonSerifShape(point) {
  return (
    JSON.stringify(captureSerifPreset(point)) !== JSON.stringify(captureSerifPreset({}))
  );
}

export function applySerifPreset(preset) {
  const normalized = normalizeSerifPreset(preset);
  return {
    ...normalized,
    left: { ...normalized.left },
    right: { ...normalized.right },
    links: { ...normalized.links },
  };
}

export function makeSerifPreset(name = "Serif") {
  return { name, ...normalizeSerifPreset(DEFAULT_SERIF_PRESET) };
}

// Terminal preset fields per cap kind. Presets shape, never place: orientation fields such as capBallSide are excluded.
const TERMINAL_PRESET_TYPES = Object.freeze({
  serif: {
    fields: SERIF_PRESET_FIELDS,
    key: RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS,
  },
  sharp: {
    fields: Object.freeze(["capAngle", "capDistance"]),
    key: RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_SHARP,
  },
  round: {
    fields: Object.freeze(["capRadiusRatio", "capTension"]),
    key: RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_ROUNDED,
  },
  drop: {
    fields: Object.freeze([
      "capBallRatio",
      "capBallShape",
      "capBallEasing",
      "capBallEaseCurvature",
    ]),
    key: RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP,
  },
});

export const VALID_TERMINAL_PRESET_TYPES = new Set(Object.keys(TERMINAL_PRESET_TYPES));

export function getTerminalPresetSourceKey(type) {
  return TERMINAL_PRESET_TYPES[type]?.key ?? null;
}

export function getTerminalPresetFields(type) {
  return TERMINAL_PRESET_TYPES[type]?.fields ?? null;
}

export function normalizeTerminalPreset(type, preset) {
  const spec = TERMINAL_PRESET_TYPES[type];
  if (!spec) {
    return null;
  }
  const name = typeof preset?.name === "string" ? preset.name : "";
  const glyphCase = VALID_WIDTH_PRESET_CASES.has(preset?.case)
    ? preset.case
    : "uppercase";
  if (type === "serif") {
    return { type, name, case: glyphCase, ...normalizeSerifPreset(preset) };
  }
  const shape = {};
  for (const field of spec.fields) {
    const value = Number(preset?.[field]);
    shape[field] = Number.isFinite(value) ? value : 0;
  }
  return { type, name, case: glyphCase, ...shape };
}

// Uses the hand-edit writers. Always writes `capStyle`, changing the point's kind.
export function applyTerminalPreset(point, type, preset) {
  const spec = TERMINAL_PRESET_TYPES[type];
  if (!spec) {
    return;
  }
  if (type === "serif") {
    setRibbonCapParameters(point, { capStyle: "serif" });
    setRibbonSerifParameters(point, applySerifPreset(preset));
    return;
  }
  const values = { capStyle: type };
  for (const field of spec.fields) {
    const value = Number(preset?.[field]);
    values[field] = Number.isFinite(value) ? value : 0;
  }
  setRibbonCapParameters(point, values);
}

// Points can be bound by name to a width and a terminal preset. Hand edits to bound values lift the bond.
// A changed preset makes the bond stale; the designer refreshes it.
export const RIBBON_PRESET_KINDS = Object.freeze(["width", "terminal"]);

function normalizePointPreset(preset) {
  const normalized = {};
  for (const kind of RIBBON_PRESET_KINDS) {
    if (typeof preset?.[kind] === "string" && preset[kind]) {
      normalized[kind] = preset[kind];
    }
  }
  return Object.keys(normalized).length ? normalized : null;
}

export function getRibbonPointPreset(point, kind) {
  return normalizePointPreset(point?.preset)?.[kind] ?? null;
}

export function setRibbonPointPreset(point, kind, name) {
  setPointPresetField(point, "preset", kind, name);
}

// The preset last applied, by name. Edits do not lift it; the point just reads as differing.
export function getRibbonPointPresetPick(point, kind) {
  return normalizePointPreset(point?.presetPick)?.[kind] ?? null;
}

export function setRibbonPointPresetPick(point, kind, name) {
  setPointPresetField(point, "presetPick", kind, name);
}

function setPointPresetField(point, field, kind, name) {
  const normalized = normalizePointPreset({
    ...(point[field] || {}),
    [kind]: name || null,
  });
  if (normalized) {
    point[field] = normalized;
  } else {
    delete point[field];
  }
}

function ribbonPointPresetSignature(point, kind, contour) {
  if (kind === "width") {
    return `${getRibbonPointWidth(point, contour?.defaultWidth)}|${
      contour?.singleSided ?? "both"
    }`;
  }
  const type = point.capStyle ?? null;
  if (type === "serif") {
    return `serif:${JSON.stringify(captureSerifPreset(point))}`;
  }
  const fields = getTerminalPresetFields(type) || [];
  return `${type}:${JSON.stringify(fields.map((field) => point[field] ?? null))}`;
}

// A width preset includes the projection side, so applying it can change a bond's values.
export function isRibbonPointPresetStale(point, kind, preset, contour) {
  const applied = structuredClone(point);
  let appliedContour = contour;
  if (kind === "width") {
    const normalized = normalizeWidthPreset(preset);
    applyRibbonWidthPreset(applied, contour?.defaultWidth, normalized);
    appliedContour = {
      ...contour,
      singleSided: normalized.side === "both" ? null : normalized.side,
    };
  } else {
    applyTerminalPreset(applied, point.capStyle, preset);
  }
  return (
    ribbonPointPresetSignature(applied, kind, appliedContour) !==
    ribbonPointPresetSignature(point, kind, contour)
  );
}

// Lifts bonds whose covered values changed since `before`, matching by contour and point id.
export function liftChangedPresetBindings(before, after) {
  for (const contour of after?.contours || []) {
    const beforeContour = getRibbonContour(before, contour.id);
    if (!beforeContour) {
      continue;
    }
    for (const point of contour.points) {
      if (point.type || !(point.preset || point.presetPick)) {
        continue;
      }
      const beforePoint = beforeContour.points.find((p) => p.id === point.id);
      if (!beforePoint) {
        continue;
      }
      if ((point.capStyle ?? null) !== (beforePoint.capStyle ?? null)) {
        setRibbonPointPresetPick(point, "terminal", null);
      }
      for (const kind of RIBBON_PRESET_KINDS) {
        if (
          getRibbonPointPreset(point, kind) &&
          ribbonPointPresetSignature(point, kind, contour) !==
            ribbonPointPresetSignature(beforePoint, kind, beforeContour)
        ) {
          setRibbonPointPreset(point, kind, null);
        }
      }
    }
  }
}

export function setRibbonCornerParameters(point, values, { round = null } = {}) {
  if (!values || typeof values !== "object") {
    return;
  }
  const corner = normalizeCorner(point.corner);
  if ("linked" in values) {
    corner.linked = values.linked === true;
  }
  // Bounded here: scrub, typed field and preset all reach this writer.
  const sides =
    corner.linked || !values.side ? ["left", "right"] : [assertCornerSide(values.side)];
  // Without a contour, a linked distance is the centerline's; with one, setRibbonCornerSideDistance converts the side's value.
  if (corner.linked && Number.isFinite(values.distance)) {
    corner.distance = Math.max(0, round ? round(values.distance) : values.distance);
  }
  for (const side of sides) {
    if (Number.isFinite(values.distance)) {
      const distance = round ? round(values.distance) : values.distance;
      corner[side].distance = Math.max(0, distance);
    }
    if (Number.isFinite(values.curvature)) {
      corner[side].curvature = clampCornerCurvature(values.curvature);
    }
  }
  point.corner = corner;
}

// Linked corners: one centerline distance, each side offset from it like the stroke from its ribbon.
// The inner side reaches zero first and stays sharp; below that reach both grow from zero together. `distribution` (-100..100) shifts distance between sides, keeping the sum.
export function linkedCornerSideDistances({
  distance,
  distribution = 0,
  outerHalfWidth,
  innerHalfWidth,
  halfTurnTangent,
  leftIsOuter,
}) {
  const centerline = Math.max(0, asFiniteNumber(distance, 0));
  const outerReach = Math.max(0, outerHalfWidth) * Math.max(0, halfTurnTangent);
  const innerReach = Math.max(0, innerHalfWidth) * Math.max(0, halfTurnTangent);
  const concentric = (value) => ({
    outer: value + outerReach,
    inner: Math.max(value - innerReach, 0),
  });
  const ramp = innerReach > CORNER_REACH_EPSILON ? innerReach : outerReach;
  let natural;
  if (ramp <= CORNER_REACH_EPSILON) {
    natural = { outer: centerline, inner: centerline };
  } else if (centerline >= ramp) {
    natural = concentric(centerline);
  } else {
    const edge = concentric(ramp);
    natural = {
      outer: (edge.outer * centerline) / ramp,
      inner: (edge.inner * centerline) / ramp,
    };
  }
  const left = leftIsOuter ? natural.outer : natural.inner;
  const right = leftIsOuter ? natural.inner : natural.outer;
  const sum = left + right;
  const share = Math.max(-100, Math.min(100, asFiniteNumber(distribution, 0))) / 100;
  if (share >= 0) {
    const shiftedRight = right * (1 - share);
    return { left: sum - shiftedRight, right: shiftedRight };
  }
  const shiftedLeft = left * (1 + share);
  return { left: shiftedLeft, right: sum - shiftedLeft };
}

const CORNER_REACH_EPSILON = 1e-9;

function ribbonCornerGeometry(contour, point) {
  const points = contour?.points || [];
  const arms = cornerArmDirections(points, contour?.closed, points.indexOf(point));
  const left = getEffectiveEdgePointHalfWidth(contour, point, "left");
  const right = getEffectiveEdgePointHalfWidth(contour, point, "right");
  const leftIsOuter = arms ? cornerSideIsOuter(arms.dir1, arms.dir2, 1) : true;
  return {
    outerHalfWidth: leftIsOuter ? left : right,
    innerHalfWidth: leftIsOuter ? right : left,
    halfTurnTangent: arms ? cornerHalfTurnTangent(arms.dir1, arms.dir2) : 0,
    leftIsOuter,
  };
}

export function getRibbonCornerDistances(contour, point) {
  const corner = normalizeCorner(point?.corner);
  if (!corner.linked) {
    return { left: corner.left.distance, right: corner.right.distance };
  }
  return linkedCornerSideDistances({
    ...ribbonCornerGeometry(contour, point),
    distance: corner.distance,
    distribution: corner.distribution,
  });
}

// Centerline distance where one side reaches `target`, keeping the distribution; fixed bisection.
export function centerlineCornerDistanceFor(contour, point, side, target) {
  return solveCenterlineCornerDistance(
    contour,
    point,
    (sides) => sides[assertCornerSide(side)],
    target,
    normalizeCorner(point?.corner).distribution
  );
}

function solveCenterlineCornerDistance(contour, point, read, target, distribution) {
  const geometry = ribbonCornerGeometry(contour, point);
  const at = (distance) =>
    read(linkedCornerSideDistances({ ...geometry, distance, distribution }));
  const goal = Math.max(0, asFiniteNumber(target, 0));
  if (at(0) >= goal) {
    return 0;
  }
  let high = Math.max(goal, 1);
  for (let doubling = 0; at(high) < goal; doubling++) {
    if (doubling > 40) {
      return null;
    }
    high *= 2;
  }
  let low = 0;
  for (let step = 0; step < 60; step++) {
    const middle = (low + high) / 2;
    if (at(middle) < goal) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

// Linked: converted to the centerline distance, so the other side follows.
export function setRibbonCornerSideDistance(contour, point, side, value) {
  const corner = normalizeCorner(point.corner);
  if (!corner.linked) {
    corner[assertCornerSide(side)].distance = Math.max(0, asFiniteNumber(value, 0));
    point.corner = corner;
    return;
  }
  const centerline = centerlineCornerDistanceFor(contour, point, side, value);
  if (centerline === null) {
    return;
  }
  corner.distance = centerline;
  point.corner = corner;
}

export function setRibbonCornerDistribution(point, distribution) {
  const corner = normalizeCorner(point.corner);
  corner.distribution = Math.max(-100, Math.min(100, asFiniteNumber(distribution, 0)));
  point.corner = corner;
}

// Opening the link stores each side's drawn value (nothing moves); closing finds the centerline distance that keeps the sum.
export function setRibbonCornerLinked(contour, point, linked) {
  const corner = normalizeCorner(point.corner);
  if (corner.linked === (linked === true)) {
    return;
  }
  if (!linked) {
    const sides = getRibbonCornerDistances(contour, point);
    corner.left.distance = sides.left;
    corner.right.distance = sides.right;
    corner.linked = false;
  } else {
    const sum = corner.left.distance + corner.right.distance;
    corner.distribution = 0;
    corner.distance =
      solveCenterlineCornerDistance(
        contour,
        point,
        (sides) => sides.left + sides.right,
        sum,
        0
      ) ?? 0;
    corner.linked = true;
  }
  point.corner = corner;
}

function assertCornerSide(side) {
  if (side !== "left" && side !== "right") {
    throw new Error(`invalid ribbon corner side: ${side}`);
  }
  return side;
}

// Removes the entry so the generator re-derives the handle; also clears `detached` (callers re-anchor if needed).
export function resetRibbonEditableEdgePointHandle(point, side, role) {
  const offsets = normalizeHandleOffsets(point?.handleOffsets);
  delete offsets[getRibbonHandleOffsetKey(side, role)];
  point.handleOffsets = offsets;
}

export function resetRibbonEditableEdgePointHandles(point, side) {
  assertRibbonEdgePointSide(side);
  for (const role of ["in", "out"]) {
    resetRibbonEditableEdgePointHandle(point, side, role);
  }
}

export function resetRibbonEdgePointSlide(point, side) {
  assertRibbonEdgePointSide(side);
  const nudge = normalizeNudge(point?.nudge);
  nudge[side] = 0;
  point.nudge = nudge;
  setRibbonPointVSlide(point, side, 0);
}

export function isRibbonSideLocked(point, side, kind) {
  assertRibbonEdgePointSide(side);
  assertRibbonLockKind(kind);
  // A preset-bound width is held like a width lock; preset writes lift the bond around themselves.
  if (kind === "width" && getRibbonPointPreset(point, "width")) {
    return true;
  }
  return normalizeLocked(point?.locked)[side][kind];
}

// Any lock on this side; not a substitute for a specific kind.
export function isRibbonSideLockedAtAll(point, side) {
  assertRibbonEdgePointSide(side);
  const locks = normalizeLocked(point?.locked)[side];
  return RIBBON_LOCK_KINDS.some((kind) => locks[kind]);
}

export function setRibbonSideLocked(point, side, kind, locked) {
  assertRibbonEdgePointSide(side);
  assertRibbonLockKind(kind);
  const next = normalizeLocked(point?.locked);
  next[side][kind] = locked === true;
  point.locked = next;
}

// Clears one side's adjustments; locks stay.
export function resetRibbonEditableEdgePoint(point, side) {
  assertRibbonEdgePointSide(side);
  const nudge = normalizeNudge(point?.nudge);
  nudge[side] = 0;
  point.nudge = nudge;
  const handleNudge = normalizeNudge(point?.handleNudge);
  handleNudge[side] = 0;
  point.handleNudge = handleNudge;
  setRibbonSegmentCurvature(point, side, null);
  setRibbonPointVSlide(point, side, 0);
  resetRibbonEditableEdgePointHandles(point, side);
  // Bulb points hang off both edge points, so either side's reset clears them.
  if (point.capBallEdits) {
    point.capBallEdits = normalizeCapBallEdits(null);
  }
}

function clearCollapsedEdgePointSides(point) {
  for (const side of ["left", "right"]) {
    if (getRibbonPointHalfWidth(point, null, side) < 0.5) {
      resetRibbonEditableEdgePoint(point, side);
    }
  }
}

// Widths, nudges and handle offsets are relative and stay.
export function translateRibbonData(ribbonData, dx, dy) {
  const data = deepCopyObject(ribbonData);
  for (const contour of data?.contours || []) {
    for (const point of contour.points || []) {
      point.x = asFiniteNumber(point.x, 0) + dx;
      point.y = asFiniteNumber(point.y, 0) + dy;
    }
  }
  return data;
}

function affineFlipsOrientation(affine) {
  return affine.xx * affine.yy - affine.xy * affine.yx < 0;
}

function swapProperties(object, firstKey, secondKey) {
  if (!object || typeof object !== "object") {
    return;
  }
  const hasFirst = Object.hasOwn(object, firstKey);
  const hasSecond = Object.hasOwn(object, secondKey);
  const first = object[firstKey];
  const second = object[secondKey];
  if (hasSecond) {
    object[firstKey] = second;
  } else {
    delete object[firstKey];
  }
  if (hasFirst) {
    object[secondKey] = first;
  } else {
    delete object[secondKey];
  }
}

function swapSideName(value) {
  return value === "left" ? "right" : value === "right" ? "left" : value;
}

// Handle offsets are glyph-space vectors: only the linear part applies. Reflections swap left and right.
export function transformRibbonPointMetadata(point, affine) {
  const linearX = (x, y) => affine.xx * x + affine.yx * y;
  const linearY = (x, y) => affine.xy * x + affine.yy * y;
  if (point.handleOffsets && typeof point.handleOffsets === "object") {
    for (const key of Object.keys(point.handleOffsets)) {
      const offset = point.handleOffsets[key];
      if (!offset || typeof offset !== "object") {
        continue;
      }
      const ox = asFiniteNumber(offset.x, 0);
      const oy = asFiniteNumber(offset.y, 0);
      offset.x = linearX(ox, oy);
      offset.y = linearY(ox, oy);
      if (Number.isFinite(offset.turn) && affineFlipsOrientation(affine)) {
        offset.turn = -offset.turn;
      }
    }
  }

  if (!affineFlipsOrientation(affine) || point.type) {
    return;
  }
  for (const field of [
    "width",
    "nudge",
    "handleNudge",
    "locked",
    "segmentCurvature",
    "serif",
    "corner",
    "vSlide",
  ]) {
    swapProperties(point[field], "left", "right");
  }
  negateCornerDistribution(point);
  swapProperties(point.handleOffsets, "leftIn", "rightIn");
  swapProperties(point.handleOffsets, "leftOut", "rightOut");
  point.capBallSide = swapSideName(point.capBallSide);
  // Swapping halves must also swap which sides are built.
  if (point.serif && typeof point.serif === "object") {
    point.serif.sides = swapSideName(point.serif.sides);
  }
  if (Number.isFinite(point.capAngle)) {
    point.capAngle = -point.capAngle;
  }
  // The absolute axis angle reflects like capAngle; `axisMode`, `tipCutAngle` and `wingSlope` are in their half's frame and only swap.
  if (Number.isFinite(point.serif?.axisAngle)) {
    point.serif.axisAngle = -point.serif.axisAngle;
  }
  // A mirror maps the frame to (-M(axis), M(depth)), so the tilt negates.
  if (Number.isFinite(point.serif?.axisTilt)) {
    point.serif.axisTilt = -point.serif.axisTilt;
  }
}

// Contour-wide side ownership: only for fully selected contours.
export function transformRibbonContourMetadata(contour, affine) {
  if (!affineFlipsOrientation(affine)) {
    return;
  }
  contour.singleSided = swapSideName(contour.singleSided);
  contour.capBallSide = swapSideName(contour.capBallSide);
}

export function transformRibbonData(ribbonData, affine) {
  const data = deepCopyObject(ribbonData);
  for (const contour of data?.contours || []) {
    transformRibbonContourMetadata(contour, affine);
    for (const point of contour.points || []) {
      const [x, y] = affine.transformPoint(
        asFiniteNumber(point.x, 0),
        asFiniteNumber(point.y, 0)
      );
      point.x = x;
      point.y = y;
      transformRibbonPointMetadata(point, affine);
    }
  }
  return data;
}

// Re-keys all ids from nextId, remapping provenance, so pasted ids never collide. Returns { data, nextId }.
export function allocateRibbonIds(ribbonData, nextId) {
  const data = deepCopyObject(ribbonData);
  let counter = Number.isInteger(nextId) && nextId > 0 ? nextId : 1;
  const contourIdMap = new Map();
  const pointIdMap = new Map();
  for (const contour of data?.contours || []) {
    const oldContourId = contour.id;
    contour.id = counter++;
    contourIdMap.set(oldContourId, contour.id);
    for (const point of contour.points || []) {
      const oldPointId = point.id;
      point.id = counter++;
      pointIdMap.set(oldPointId, point.id);
    }
  }
  for (const entry of data?.generated || []) {
    if (contourIdMap.has(entry.ribbonContourId)) {
      entry.ribbonContourId = contourIdMap.get(entry.ribbonContourId);
    }
    for (const mapEntry of entry.pointMap || []) {
      if (pointIdMap.has(mapEntry.ribbonPointId)) {
        mapEntry.ribbonPointId = pointIdMap.get(mapEntry.ribbonPointId);
      }
    }
  }
  data.nextId = counter;
  return { data, nextId: counter };
}

export function getRibbonEdgePointSidesForPoint(contour, point) {
  if (!point || point.type) {
    return [];
  }
  if (contour?.singleSided === "left" || contour?.singleSided === "right") {
    return [contour.singleSided];
  }
  return ["left", "right"];
}

// On-curves whose edge points move with this one, or null. Shared by drag and rendering so gizmo, stored width and geometry agree.
export function getTiedEdgePointGroup(contour, point) {
  if (!point || point.type) {
    return null;
  }
  const points = contour?.points || [];
  if (!points.includes(point)) {
    return null;
  }
  const isClosed = contour.closed === true;
  const segments = buildSegmentsFromRibbonPoints(points, isClosed);
  return (
    collectTiedEdgePointGroups(
      segments,
      isClosed,
      edgePointTiedByDefault,
      collectSerifTerminals(segments, isClosed, contour.capStyle)
    ).get(point) || null
  );
}

// The tie group ignoring opt-outs, for re-tying a freed straight.
export function getRibbonEdgePointTieGroup(contour, point) {
  if (!point || point.type) {
    return null;
  }
  const points = contour?.points || [];
  if (!points.includes(point)) {
    return null;
  }
  const isClosed = contour.closed === true;
  const segments = buildSegmentsFromRibbonPoints(points, isClosed);
  return (
    collectTiedEdgePointGroups(
      segments,
      isClosed,
      () => true,
      collectSerifTerminals(segments, isClosed, contour.capStyle)
    ).get(point) || null
  );
}

// The flag belongs to the straight: written on every member at once.
export function setRibbonEdgePointTiedAcrossGroup(contour, point, tied) {
  const group = getRibbonEdgePointTieGroup(contour, point) || [point];
  const defaultWidth = contour?.defaultWidth;
  // Widths are read before the flag changes, so no edge point jumps.
  const widths = new Map(
    group.map((member) => [
      member,
      Object.fromEntries(
        ["left", "right"].map((side) => [
          side,
          tied
            ? getRibbonPointHalfWidth(point, defaultWidth, side)
            : getEffectiveEdgePointHalfWidth(contour, member, side),
        ])
      ),
    ])
  );
  for (const member of group) {
    setRibbonPointWidthTied(member, tied);
    if (group.length < 2) {
      continue;
    }
    for (const side of ["left", "right"]) {
      setRibbonPointSideWidth(member, defaultWidth, side, widths.get(member)[side], {
        linked: false,
      });
    }
  }
}

// Stored value, or the tied group's mean. Matches coupledHalfWidths in ribbon-generator.js.
export function getEffectiveEdgePointHalfWidth(contour, point, side) {
  const group = getTiedEdgePointGroup(contour, point);
  // Width-locked sides keep their own value, so siblings cannot move them.
  if (!group || isRibbonSideLocked(point, side, "width")) {
    return getRibbonPointHalfWidth(point, contour?.defaultWidth, side);
  }
  return meanHalfWidth(group, (member) =>
    getRibbonPointHalfWidth(member, contour?.defaultWidth, side)
  );
}

// Mean, continuous in every input.
export function meanHalfWidth(group, halfWidthOf) {
  return group.reduce((total, member) => total + halfWidthOf(member), 0) / group.length;
}

// The drawn outline point for one edge point end at a corner, or null. `outline` must be from the same layer.
function getGeneratedEdgePointPoint(outline, contour, point, side, pointIndex) {
  const { ribbonData, path } = outline || {};
  if (!ribbonData || !path) {
    return null;
  }
  // Ends read from the outline: corners, smooth points sliding along handles, and cap ends.
  const address = findGeneratedPathAddress(
    ribbonData,
    contour.id,
    point.id,
    side,
    "onCurve"
  );
  if (!address) {
    return null;
  }
  try {
    const drawn = path.getPoint(
      path.getAbsolutePointIndex(address.pathContourIndex, address.contourPointIndex)
    );
    return drawn ? { x: drawn.x, y: drawn.y } : null;
  } catch {
    return null;
  }
}

export function getRibbonEdgePointPosition(contour, point, side, outline = null) {
  assertRibbonEdgePointSide(side);
  if (!getRibbonEdgePointSidesForPoint(contour, point).includes(side)) {
    return null;
  }
  const pointIndex = (contour.points || []).indexOf(point);
  // At corners the outer side reaches the meeting point, the inner side the drawn crossing, and past the miter limit each arm its own end.
  // With an outline, the end is read through provenance so it cannot leave the outline.
  if (outline) {
    const drawn = getGeneratedEdgePointPoint(outline, contour, point, side, pointIndex);
    if (drawn) {
      return drawn;
    }
  }
  const normal = calculateNormalAtRibbonPoint(
    contour,
    pointIndex >= 0 ? pointIndex : point.id
  );
  const defaultWidth = contour.defaultWidth;
  const leftHalfWidth = getEffectiveEdgePointHalfWidth(contour, point, "left");
  const rightHalfWidth = getEffectiveEdgePointHalfWidth(contour, point, "right");
  const halfWidth =
    contour.singleSided === "left" || contour.singleSided === "right"
      ? leftHalfWidth + rightHalfWidth
      : getEffectiveEdgePointHalfWidth(contour, point, side);
  const nudge = getRibbonPointNudge(point, side, defaultWidth);
  // A forced edge point's end reaches the stroke's edge, not just the width.
  const reach = ribbonEdgePointReach(contour, pointIndex >= 0 ? pointIndex : point.id);
  const slideNormal = ribbonEdgePointGeometry(
    contour,
    pointIndex >= 0 ? pointIndex : point.id
  ).unlocked;
  return projectRibbonEdgePointPoint(
    point,
    normal,
    halfWidth * reach,
    side,
    nudge,
    slideNormal
  );
}

// Both ends of a point's edge point; single-sided, one end is on the centerline. Null without an edge point.
export function getRibbonEdgePointEndpoints(contour, point, outline = null) {
  const activeSingleSide =
    contour.singleSided === "left" || contour.singleSided === "right"
      ? contour.singleSided
      : null;
  return {
    left:
      activeSingleSide === "right"
        ? point
        : getRibbonEdgePointPosition(contour, point, "left", outline),
    right:
      activeSingleSide === "left"
        ? point
        : getRibbonEdgePointPosition(contour, point, "right", outline),
  };
}

const VALID_GENERATED_ROLES = new Set(["onCurve", "in", "out"]);

export function findGeneratedPathAddress(ribbonData, contourId, pointId, side, role) {
  const bulbRole = bulbRoleOfSide(side);
  if (side !== "left" && side !== "right" && !bulbRole) {
    throw new Error(`invalid editable generated side: ${side}`);
  }
  if (!VALID_GENERATED_ROLES.has(role)) {
    throw new Error(`invalid editable generated role: ${role}`);
  }
  const numericContourId = asStrictRibbonInteger(contourId);
  const numericPointId = asStrictRibbonInteger(pointId);
  if (numericContourId === null || numericPointId === null) {
    return null;
  }
  const key = bulbRole
    ? generatedAddressKey(numericPointId, "bulb", bulbRole, role)
    : generatedAddressKey(numericPointId, "side", side, role);
  for (const generatedEntry of ribbonData?.generated || []) {
    if (generatedEntry?.ribbonContourId !== numericContourId) continue;
    const contourPointIndex = generatedAddressIndex(generatedEntry.pointMap || []).get(
      key
    );
    if (contourPointIndex !== undefined) {
      return {
        pathContourIndex: generatedEntry.pathContourIndex,
        contourPointIndex,
        pathPointIndex: contourPointIndex,
      };
    }
  }
  return null;
}

function generatedAddressKey(pointId, kind, name, role) {
  return `${pointId}|${kind}|${name}|${role}`;
}

// First index of each address per point map, so lookups are not quadratic. Keyed by map; the length check catches in-place growth.
const generatedAddressIndices = new WeakMap();

function generatedAddressIndex(pointMap) {
  let cached = generatedAddressIndices.get(pointMap);
  if (cached?.length === pointMap.length) {
    return cached.index;
  }
  const index = new Map();
  for (let i = 0; i < pointMap.length; i++) {
    const provenance = pointMap[i];
    if (!Number.isInteger(provenance?.ribbonPointId)) continue;
    const key = provenance.bulbRole
      ? generatedAddressKey(
          provenance.ribbonPointId,
          "bulb",
          provenance.bulbRole,
          provenance.bulbSlot
        )
      : generatedAddressKey(
          provenance.ribbonPointId,
          "side",
          provenance.side,
          provenance.role
        );
    if (!index.has(key)) index.set(key, i);
  }
  cached = { length: pointMap.length, index };
  generatedAddressIndices.set(pointMap, cached);
  return index;
}

function asStrictRibbonInteger(value) {
  if (Number.isInteger(value)) return value;
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) {
    return Number(value);
  }
  return null;
}

const RIBBON_EDGE_POINT_KEY_KIND = "ribbonEdgePoint";

export function makeRibbonEdgePointKey(contourId, pointId, side) {
  assertRibbonEdgePointSide(side);
  return `${RIBBON_EDGE_POINT_KEY_KIND}/${contourId}/${pointId}/${side}`;
}

export function parseRibbonEdgePointKey(key) {
  const parts = `${key}`.split("/");
  if (parts.length !== 4 || parts[0] !== RIBBON_EDGE_POINT_KEY_KIND) {
    throw new Error(`invalid ribbon edgePoint key: ${key}`);
  }
  const [, contourId, pointId, side] = parts;
  assertRibbonEdgePointSide(side);
  if (!contourId || !pointId) {
    throw new Error(`invalid ribbon edgePoint key: ${key}`);
  }
  return { contourId, pointId, side };
}

export function getRibbonEdgePointAddress(ribbonData, contourId, pointId, side) {
  assertRibbonEdgePointSide(side);
  const contours = ribbonData?.contours || [];
  const contourIndex = contours.findIndex(
    (contour) => `${contour.id}` === `${contourId}`
  );
  if (contourIndex < 0) return null;
  const contour = contours[contourIndex];
  const points = contour.points || [];
  const pointIndex = points.findIndex((point) => `${point.id}` === `${pointId}`);
  if (pointIndex < 0) return null;
  const point = points[pointIndex];
  if (point.type || !getRibbonEdgePointSidesForPoint(contour, point).includes(side)) {
    return null;
  }
  return {
    contour,
    contourIndex,
    point,
    pointIndex,
    side,
    defaultWidth: contour.defaultWidth,
    normal: calculateNormalAtRibbonPoint(contour, pointIndex),
    // Slides run along the centerline, square to the unforced edge point, as in the generator.
    slideNormal: ribbonEdgePointGeometry(contour, pointIndex).unlocked,
    edgePointReach: ribbonEdgePointReach(contour, pointIndex),
  };
}

export function createRibbonEdgePointExecutor(
  address,
  behaviorName = "edge-point-default",
  { interpolationAxis = null, carryNudgeToHandles = false } = {}
) {
  const { contour, point, side, defaultWidth, normal } = address;
  // A forced end lies further out than its width, so drags are scaled.
  const edgePointReach = address.edgePointReach || 1;
  const leftHalfWidth = getRibbonPointHalfWidth(point, defaultWidth, "left");
  const rightHalfWidth = getRibbonPointHalfWidth(point, defaultWidth, "right");
  const isSingleSided =
    contour.singleSided === "left" || contour.singleSided === "right";
  const originalHalfWidth = isSingleSided
    ? leftHalfWidth + rightHalfWidth
    : getRibbonPointHalfWidth(point, defaultWidth, side);
  const originalNudge = getRibbonPointNudge(point, side, defaultWidth);
  const originalHandleNudge = getRibbonPointHandleNudge(point, side);
  const slideNormal = address.slideNormal || normal;
  const tangent = { x: -slideNormal.y, y: slideNormal.x };
  const adjustable = !isRibbonSideLocked(point, side, "slide");
  const forceTangent =
    behaviorName === "edge-point-tangent" ||
    behaviorName === "edge-point-tangent-interpolate";
  // A: this side alone. Published per frame so write and drag agree.
  const independent = behaviorName === "edge-point-independent";
  const interpolateRequested =
    behaviorName === "edge-point-interpolate" ||
    behaviorName === "edge-point-tangent-interpolate";
  const interpolate = adjustable && interpolateRequested;
  // Alt slides along the axis; a slide-locked side refuses the gesture.
  const frozen = interpolateRequested && !adjustable;
  const axis = interpolate
    ? interpolationAxis || { dir: tangent, hasHandle: {} }
    : null;
  return {
    contourId: contour.id,
    pointId: point.id,
    side,
    normal,
    applyDelta(delta, { constrainMode = null, round = Math.round } = {}) {
      if (frozen) {
        return {
          halfWidth: originalHalfWidth,
          nudge: originalNudge,
          handleNudge: originalHandleNudge,
          side,
          independent,
        };
      }
      if (axis) {
        const deltaAlongAxis = delta.x * axis.dir.x + delta.y * axis.dir.y;
        const axisDotTangent = axis.dir.x * tangent.x + axis.dir.y * tangent.y;
        const deltaNudge = axisDotTangent * deltaAlongAxis;
        return {
          halfWidth: originalHalfWidth,
          nudge: round(originalNudge + deltaNudge),
          handleNudge: originalHandleNudge,
          side,
          independent,
        };
      }
      const normalSign = side === "left" ? 1 : -1;
      const normalDelta =
        (normalSign * (delta.x * normal.x + delta.y * normal.y)) / edgePointReach;
      const tangentDelta = delta.x * tangent.x + delta.y * tangent.y;
      const tangentOnly = forceTangent || constrainMode === "tangent";
      const halfWidth = tangentOnly
        ? originalHalfWidth
        : Math.max(0, round(originalHalfWidth + normalDelta));
      const nudge =
        adjustable && tangentOnly ? round(originalNudge + tangentDelta) : originalNudge;
      const handleNudge =
        adjustable && tangentOnly && carryNudgeToHandles
          ? round(originalHandleNudge + tangentDelta)
          : originalHandleNudge;
      return { halfWidth, nudge, handleNudge, side, independent };
    },
  };
}

export function applyRibbonEdgePointExecutorResult(address, result) {
  const { contour, point, side, defaultWidth } = address;
  if (contour.singleSided === "left" || contour.singleSided === "right") {
    setSingleSidedTotalWidth(point, defaultWidth, side, result.halfWidth);
  } else {
    // A zero-share side refuses (the nudge still applies). Under A it lifts off the centerline.
    setRibbonPointWidthFromSide(point, defaultWidth, side, result.halfWidth, {
      independent: result.independent === true,
    });
  }
  if (!isRibbonSideLocked(point, side, "slide")) {
    setRibbonPointSideNudge(point, side, result.nudge);
  }
  if (!isRibbonSideLocked(point, side, "handles")) {
    setRibbonPointSideHandleNudge(point, side, result.handleNudge);
    for (const [role, offset] of Object.entries(result.handleOffsets || {})) {
      setRibbonHandleOffset(point, side, role, offset, { round: (value) => value });
    }
  }
}

// Pass the outline generated from this section so corner ends match the drawing.
export function* iterRibbonEdgePointTargets(ribbonData, path = null) {
  const outline = path ? { ribbonData, path } : null;
  for (const contour of ribbonData?.contours || []) {
    for (let pointIndex = 0; pointIndex < (contour.points || []).length; pointIndex++) {
      const point = contour.points[pointIndex];
      if (point.type) continue;
      const normal = calculateNormalAtRibbonPoint(contour, pointIndex);
      for (const side of getRibbonEdgePointSidesForPoint(contour, point)) {
        yield {
          selectionKey: makeRibbonEdgePointKey(contour.id, point.id, side),
          contour,
          contourId: contour.id,
          point,
          pointId: point.id,
          pointIndex,
          side,
          defaultWidth: contour.defaultWidth,
          normal,
          position: getRibbonEdgePointPosition(contour, point, side, outline),
        };
      }
    }
  }
}

function setSingleSidedTotalWidth(point, defaultWidth, side, totalWidth) {
  // Single-sided: a lock on the visible side holds the whole edge.
  if (isRibbonSideLocked(point, side, "width")) {
    return;
  }
  const linked = point.width?.linked !== false;
  const value = Math.max(0, totalWidth);
  if (linked) {
    const half = value / 2;
    for (const s of ["left", "right"]) {
      setRibbonPointSideWidth(point, defaultWidth, s, half, {
        linked: false,
        round: (value) => value,
      });
    }
    point.width.linked = true;
    return;
  }
  const oppositeSide = side === "left" ? "right" : "left";
  const opposite = getRibbonPointHalfWidth(point, defaultWidth, oppositeSide);
  setRibbonPointSideWidth(point, defaultWidth, side, value - opposite, {
    linked: false,
  });
}

const EDITABLE_GENERATED_POINT_KEY_KIND = "editableGeneratedPoint";
const EDITABLE_GENERATED_HANDLE_KEY_KIND = "editableGeneratedHandle";
const EDITABLE_VALID_GENERATED_SIDES = new Set([
  "left",
  "right",
  ...CAP_BALL_EDIT_ROLES.map(bulbSideOfRole),
]);
const EDITABLE_VALID_HANDLE_ROLES = new Set(["in", "out"]);

export function makeEditableGeneratedPointKey(contourId, pointId, side) {
  assertGeneratedSide(side);
  assertNumericId(contourId, "contourId");
  assertNumericId(pointId, "pointId");
  return `${EDITABLE_GENERATED_POINT_KEY_KIND}/${contourId}/${pointId}/${side}`;
}

export function parseEditableGeneratedPointKey(key) {
  const parts = normalizeGeneratedKeyParts(key, EDITABLE_GENERATED_POINT_KEY_KIND, 4);
  const [, contourId, pointId, side] = parts;
  assertGeneratedSide(side);
  assertNumericId(contourId, "contourId");
  assertNumericId(pointId, "pointId");
  return { contourId, pointId, side, role: "onCurve" };
}

export function makeEditableGeneratedHandleKey(contourId, pointId, side, role) {
  assertGeneratedSide(side);
  assertHandleRole(role);
  assertNumericId(contourId, "contourId");
  assertNumericId(pointId, "pointId");
  return `${EDITABLE_GENERATED_HANDLE_KEY_KIND}/${contourId}/${pointId}/${side}/${role}`;
}

export function parseEditableGeneratedHandleKey(key) {
  const parts = normalizeGeneratedKeyParts(key, EDITABLE_GENERATED_HANDLE_KEY_KIND, 5);
  const [, contourId, pointId, side, role] = parts;
  assertGeneratedSide(side);
  assertHandleRole(role);
  assertNumericId(contourId, "contourId");
  assertNumericId(pointId, "pointId");
  return { contourId, pointId, side, role };
}

export function resolveGeneratedPointProvenance(ribbonData, path, pathPointIndex) {
  if (!ribbonData || !path || !Number.isInteger(pathPointIndex)) return null;
  let pathContourIndex;
  let contourPointIndex;
  try {
    [pathContourIndex, contourPointIndex] =
      path.getContourAndPointIndex(pathPointIndex);
  } catch {
    return null;
  }
  const generatedEntry = (ribbonData.generated || []).find(
    (entry) => entry?.pathContourIndex === pathContourIndex
  );
  const provenance = generatedEntry?.pointMap?.[contourPointIndex];
  if (!provenance || !VALID_GENERATED_ROLES.has(provenance.role)) return null;
  const contourId = provenance.ribbonContourId ?? generatedEntry.ribbonContourId;
  const pointId = provenance.ribbonPointId;
  if (!Number.isInteger(contourId) || !Number.isInteger(pointId)) return null;
  const contourIndex = (ribbonData.contours || []).findIndex(
    (contour) => contour.id === contourId
  );
  if (contourIndex < 0) return null;
  const contour = ribbonData.contours[contourIndex];
  const pointIndex = (contour.points || []).findIndex((point) => point.id === pointId);
  if (pointIndex < 0) return null;
  return {
    generatedEntry,
    pathContourIndex,
    pathPointIndex,
    contourId,
    pointId,
    side: provenance.side,
    role: provenance.role,
    bulbRole: provenance.bulbRole ?? null,
    bulbSlot: provenance.bulbSlot ?? null,
    contour,
    contourIndex,
    point: contour.points[pointIndex],
    pointIndex,
  };
}

export function resolveEditableGeneratedTarget(ribbonData, path, pathPointIndex) {
  const provenance = resolveGeneratedPointProvenance(ribbonData, path, pathPointIndex);
  if (!provenance) return null;
  // Bulb points belong to the cap; as edge points a drag would move the ball's anchor.
  if (provenance.bulbRole) {
    if (!CAP_BALL_EDIT_ROLES.includes(provenance.bulbRole)) return null;
    const side = bulbSideOfRole(provenance.bulbRole);
    const role = provenance.bulbSlot;
    const kind =
      role === "onCurve"
        ? EDITABLE_GENERATED_POINT_KEY_KIND
        : EDITABLE_GENERATED_HANDLE_KEY_KIND;
    return {
      ...provenance,
      side,
      role,
      kind,
      selectionKey:
        role === "onCurve"
          ? makeEditableGeneratedPointKey(
              provenance.contourId,
              provenance.pointId,
              side
            )
          : makeEditableGeneratedHandleKey(
              provenance.contourId,
              provenance.pointId,
              side,
              role
            ),
    };
  }
  if (!EDITABLE_VALID_GENERATED_SIDES.has(provenance.side)) return null;
  if (bulbRoleOfSide(provenance.side)) return null;
  if (provenance.point?.type) return null;
  const lockKind = provenance.role === "onCurve" ? "slide" : "handles";
  if (isRibbonSideLocked(provenance.point, provenance.side, lockKind)) return null;
  const kind =
    provenance.role === "onCurve"
      ? EDITABLE_GENERATED_POINT_KEY_KIND
      : EDITABLE_GENERATED_HANDLE_KEY_KIND;
  if (kind === EDITABLE_GENERATED_HANDLE_KEY_KIND) assertHandleRole(provenance.role);
  const selectionKey =
    kind === EDITABLE_GENERATED_POINT_KEY_KIND
      ? makeEditableGeneratedPointKey(
          provenance.contourId,
          provenance.pointId,
          provenance.side
        )
      : makeEditableGeneratedHandleKey(
          provenance.contourId,
          provenance.pointId,
          provenance.side,
          provenance.role
        );
  return { ...provenance, kind, selectionKey };
}

export function getRibbonHandleDirectionForPoint(contour, pointIndex, role) {
  assertHandleRole(role);
  const points = contour?.points || [];
  const point = points[pointIndex];
  if (!point || point.type) return null;
  const handleIndex =
    role === "in"
      ? getPreviousGeneratedContourPointIndex(contour, pointIndex)
      : getNextGeneratedContourPointIndex(contour, pointIndex);
  const handle = points[handleIndex];
  if (!handle?.type) return null;
  const direction = normalizeVector(subVectors(handle, point));
  return vectorLength(direction) ? direction : null;
}

function normalizeGeneratedKeyParts(key, kind, expectedLength) {
  let parts = `${key}`.split("/");
  if (parts[0] !== kind) parts = [kind, ...parts];
  if (parts.length !== expectedLength || parts[0] !== kind) {
    throw new Error(`invalid ${kind} key: ${key}`);
  }
  return parts;
}

function assertGeneratedSide(side) {
  if (!EDITABLE_VALID_GENERATED_SIDES.has(side))
    throw new Error(`invalid editable generated side: ${side}`);
}

function assertHandleRole(role) {
  if (!EDITABLE_VALID_HANDLE_ROLES.has(role))
    throw new Error(`invalid editable generated handle role: ${role}`);
}

function assertNumericId(value, name) {
  if (asStrictRibbonInteger(value) === null)
    throw new Error(`invalid editable generated ${name}: ${value}`);
}

function getPreviousGeneratedContourPointIndex(contour, pointIndex) {
  if (pointIndex > 0) return pointIndex - 1;
  return contour?.closed ? (contour.points || []).length - 1 : -1;
}

function getNextGeneratedContourPointIndex(contour, pointIndex) {
  if (pointIndex < (contour?.points || []).length - 1) return pointIndex + 1;
  return contour?.closed ? 0 : -1;
}

export function buildSegmentsFromRibbonPoints(points, closed) {
  return buildContourSegments(points, closed);
}

const edgePointTiedByDefault = (point) => point?.width?.tied !== false;

// Open-contour ends with a serif cap (point style, falling back to the contour's). Closed contours have none.
export function collectSerifTerminals(segments, isClosed, contourCapStyle) {
  const terminals = new Set();
  if (isClosed || !segments?.length) {
    return terminals;
  }
  const ends = [segments[0].startPoint, segments[segments.length - 1].endPoint];
  for (const point of ends) {
    if ((point?.capStyle ?? contourCapStyle) === "serif") {
      terminals.add(point);
    }
  }
  return terminals;
}

// Coupling is defined in offset-contour.js; the ribbon adds `width.tied` opt-outs and serif terminals.
export function collectTiedEdgePointGroups(
  segments,
  isClosed,
  isTied = edgePointTiedByDefault,
  serifTerminals = new Set()
) {
  return collectCoupledPointGroups(segments, isClosed, isTied, serifTerminals);
}

// Max reach of a forced edge point in half-widths (two stroke widths, as the corner join). Bites past about 76 degrees.
export const EDGE_POINT_ANGLE_LOCK_LIMIT = 4;

// Reach along a forced edge point in half-widths (1 without a lock). `stroke`: 1/cos(turn); `edgePoint`: 1, stroke thins by cos(turn) (interpolates).
export function edgePointAngleLockReach(point, forcedNormal, unlockedNormal) {
  if (!point?.edgePointAngleLock) {
    return 1;
  }
  if (
    (point.edgePointAngleLockMode ?? DEFAULT_EDGE_POINT_ANGLE_LOCK_MODE) === "edgePoint"
  ) {
    return 1;
  }
  const cosTurn = Math.abs(
    forcedNormal.x * unlockedNormal.x + forcedNormal.y * unlockedNormal.y
  );
  return cosTurn > 1 / EDGE_POINT_ANGLE_LOCK_LIMIT
    ? 1 / cosTurn
    : EDGE_POINT_ANGLE_LOCK_LIMIT;
}

// Direction before and after any forced angle, and the forced reach, in one walk.
function ribbonEdgePointGeometry(ribbonContour, pointIndexOrPointId) {
  const points = ribbonContour?.points || [];
  const pointIndex =
    pointIndexOrPointId >= 0 && pointIndexOrPointId < points.length
      ? pointIndexOrPointId
      : points.findIndex((point) => point.id === pointIndexOrPointId);
  // At a corner the bar lies on the bisector reaching the outline points; past folds or the miter limit it stays square to the arriving arm.
  const corner = cornerEdgePointPlacement(points, ribbonContour?.closed, pointIndex);
  const unlocked =
    corner?.normal ??
    calculateContourNormalAtPoint(points, ribbonContour?.closed, pointIndex);
  const cornerScale = corner?.scale ?? 1;
  const point = points[pointIndex];
  if (!point || point.type) {
    return { normal: unlocked, unlocked, reach: cornerScale };
  }
  const normal = getEffectiveNormal(point, unlocked);
  // A lock replaces the corner reach; the two never multiply.
  return {
    normal,
    unlocked,
    reach: point.edgePointAngleLock
      ? edgePointAngleLockReach(point, normal, unlocked)
      : cornerScale,
  };
}

export function calculateNormalAtRibbonPoint(ribbonContour, pointIndexOrPointId) {
  return ribbonEdgePointGeometry(ribbonContour, pointIndexOrPointId).normal;
}

// Bar reach in half-widths; drags divide by it.
export function ribbonEdgePointReach(ribbonContour, pointIndexOrPointId) {
  return ribbonEdgePointGeometry(ribbonContour, pointIndexOrPointId).reach;
}

// Nudges slide along the centerline, square to `slideNormal` (the edge point normal unless forced).
export function projectRibbonEdgePointPoint(
  point,
  normal,
  halfWidth,
  side,
  nudge = 0,
  slideNormal = normal
) {
  const sign = side === "left" ? 1 : -1;
  const tangent = { x: -slideNormal.y, y: slideNormal.x };
  const baseX = Math.round(point.x + sign * normal.x * halfWidth);
  const baseY = Math.round(point.y + sign * normal.y * halfWidth);
  return {
    x: Math.round(baseX + tangent.x * nudge),
    y: Math.round(baseY + tangent.y * nudge),
  };
}

// Memoized per section object (called per frame per layer). Writes replace the object; the result is shared, so mutations clone first.
const _normalizedRibbonCache = new WeakMap();

function _getNormalizedRibbon(rawSection) {
  if (!rawSection) {
    return null;
  }
  if (typeof rawSection !== "object") {
    return normalizeRibbonData(rawSection);
  }
  let normalized = _normalizedRibbonCache.get(rawSection);
  if (!normalized) {
    normalized = normalizeRibbonData(rawSection);
    _normalizedRibbonCache.set(rawSection, normalized);
  }
  return normalized;
}

export function getRibbonData(layerOrCustomData) {
  if (layerOrCustomData?.customData) {
    const internalRibbon = getFontraInternalSection(
      layerOrCustomData,
      FONTRA_INTERNAL_SECTIONS.RIBBON
    );
    return _getNormalizedRibbon(internalRibbon);
  }
  const customData = layerOrCustomData?.customData ?? layerOrCustomData;
  const internalRibbon =
    customData?.[FONTRA_INTERNAL_KEY]?.[FONTRA_INTERNAL_SECTIONS.RIBBON];
  return _getNormalizedRibbon(internalRibbon);
}

// Rounds unit fields in place (interpolated ribbons are fractional). Tensions, curvatures, ratios and angles are untouched.
export function roundRibbonCoordinates(ribbonData, round = Math.round) {
  const roundField = (holder, field) => {
    if (holder && Number.isFinite(holder[field])) {
      holder[field] = round(holder[field]);
    }
  };

  for (const contour of ribbonData?.contours || []) {
    roundField(contour, "defaultWidth");
    for (const point of contour.points || []) {
      roundField(point, "x");
      roundField(point, "y");
      if (point.type) {
        continue;
      }
      for (const side of ["left", "right"]) {
        roundField(point.width, side);
        roundField(point.nudge, side);
        roundField(point.handleNudge, side);
        roundField(point.corner?.[side], "distance");
        for (const field of SERIF_UNIT_FIELDS) {
          roundField(point.serif?.[side], field);
        }
      }
      for (const offset of Object.values(point.handleOffsets || {})) {
        roundField(offset, "x");
        roundField(offset, "y");
      }
      roundField(point, "capDistance");
    }
  }
  return ribbonData;
}

// Must match the four fields ribbon-generator.js scales in normalized units mode.
const SERIF_UNIT_FIELDS = ["wingLength", "tipThickness", "wingSlope", "reach"];

export function setRibbonData(layer, ribbonData) {
  if (!layer) {
    return;
  }
  if (ribbonData === null || ribbonData === undefined) {
    clearRibbonData(layer);
    return;
  }
  setFontraInternalSection(
    layer,
    FONTRA_INTERNAL_SECTIONS.RIBBON,
    normalizeRibbonData(ribbonData)
  );
}

export function clearRibbonData(layer) {
  if (!layer) {
    return;
  }
  deleteFontraInternalSection(layer, FONTRA_INTERNAL_SECTIONS.RIBBON);
}

// Applies the angle lock, keeping the normal's sign. The generator imports this copy.
export function getEffectiveNormal(point, calculatedNormal) {
  if (point?.edgePointAngleLock === "vertical") {
    return { x: 0, y: calculatedNormal.y >= 0 ? 1 : -1 };
  }
  if (point?.edgePointAngleLock === "horizontal") {
    return { x: calculatedNormal.x >= 0 ? 1 : -1, y: 0 };
  }
  return calculatedNormal;
}

function allocateRibbonId(ribbonData, requestedId = undefined) {
  if (Number.isInteger(requestedId) && requestedId > 0) {
    if (ribbonData) {
      ribbonData.nextId = Math.max(ribbonData.nextId || 1, requestedId + 1);
    }
    return requestedId;
  }
  if (!ribbonData) {
    return 1;
  }
  const id = Math.max(1, asInteger(ribbonData.nextId, 1));
  ribbonData.nextId = id + 1;
  return id;
}

function normalizeId(value, ribbonData, usedIds) {
  let id = Number.isInteger(value) && value > 0 ? value : null;
  if (!id || usedIds?.has(id)) {
    id = allocateRibbonId(ribbonData);
  } else if (ribbonData) {
    ribbonData.nextId = Math.max(ribbonData.nextId || 1, id + 1);
  }
  usedIds?.add(id);
  return id;
}

function maxUsedId(usedIds) {
  return usedIds?.size ? Math.max(...usedIds) : 0;
}

function normalizeWidth(width) {
  return {
    left: asNonNegativeNumber(width?.left, DEFAULT_RIBBON_WIDTH / 2),
    right: asNonNegativeNumber(width?.right, DEFAULT_RIBBON_WIDTH / 2),
    linked: width?.linked !== false,
    // On by default: smooth points joined by a straight define each other's direction.
    tied: width?.tied !== false,
  };
}

// The sign names the side, so it flips when sides swap.
function negateCornerDistribution(point) {
  if (point.corner && Number.isFinite(point.corner.distribution)) {
    point.corner.distribution = -point.corner.distribution || 0;
  }
}

function normalizeCornerSide(side) {
  return {
    distance: Math.max(0, asFiniteNumber(side?.distance, 0)),
    curvature: clampCornerCurvature(side?.curvature),
  };
}

// Linked by default; always present.
function normalizeCorner(corner) {
  const left = normalizeCornerSide(corner?.left);
  return {
    linked: corner?.linked !== false,
    // Centerline distance; defaults to the left side's.
    distance: Math.max(0, asFiniteNumber(corner?.distance, left.distance)),
    distribution: Math.max(
      -100,
      Math.min(100, asFiniteNumber(corner?.distribution, 0))
    ),
    left,
    right: normalizeCornerSide(corner?.right),
  };
}

function clampCornerCurvature(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_CORNER_CURVATURE;
  }
  return Math.min(Math.max(value, 0), 1);
}

function normalizeSerifHalf(half) {
  const normalized = {};
  for (const field of SERIF_HALF_FIELDS) {
    normalized[field] = Number.isFinite(half?.[field]) ? half[field] : 0;
  }
  return normalized;
}

function normalizeSerif(serif) {
  // One link per half field, closed by default; halves shaped apart read all open unless set explicitly.
  const shapedApart = serif?.sides === "split" || serif?.linked === false;
  const links = {};
  for (const field of SERIF_HALF_FIELDS) {
    const stored = serif?.links?.[field];
    links[field] = typeof stored === "boolean" ? stored : !shapedApart;
  }
  const normalized = {
    left: normalizeSerifHalf(serif?.left),
    right: normalizeSerifHalf(serif?.right),
    links,
    sides: VALID_SERIF_SIDES.has(serif?.sides) ? serif.sides : "both",
    axisMode: VALID_SERIF_AXIS_MODES.has(serif?.axisMode)
      ? serif.axisMode
      : "perpendicular",
  };
  normalized.axisAngle = Number.isFinite(serif?.axisAngle) ? serif.axisAngle : 0;
  normalized.axisTilt = Number.isFinite(serif?.axisTilt) ? serif.axisTilt : 0;
  for (const field of SERIF_TERMINAL_FIELDS) {
    if (field === "axisAngle" || field === "axisTilt") continue;
    normalized[field] = Number.isFinite(serif?.[field])
      ? serif[field]
      : (SERIF_FIELD_DEFAULTS[field] ?? 0);
  }
  return normalized;
}

// Pinned tension per side of the generated segment starting here; null is unpinned, not zero. Keyed on the start point since right sides run backwards.
function normalizeSegmentCurvature(curvature) {
  const clamp = (value) =>
    Number.isFinite(value)
      ? Math.min(Math.max(value, 0), MAX_STORED_SEGMENT_TENSION)
      : null;
  return {
    left: clamp(curvature?.left),
    right: clamp(curvature?.right),
  };
}

// Share of the neighbouring segment's parameter, -1..1, positive toward the next ribbon point.
function normalizeVSlide(vSlide) {
  const clamp = (value) => Math.min(Math.max(asFiniteNumber(value, 0), -1), 1);
  return { left: clamp(vSlide?.left), right: clamp(vSlide?.right) };
}

export function getRibbonPointVSlide(point, side) {
  assertRibbonEdgePointSide(side);
  return normalizeVSlide(point?.vSlide)[side];
}

export function setRibbonPointVSlide(point, side, value) {
  assertRibbonEdgePointSide(side);
  const vSlide = normalizeVSlide(point?.vSlide);
  vSlide[side] = Math.min(Math.max(asFiniteNumber(value, 0), -1), 1);
  point.vSlide = vSlide;
}

function normalizeNudge(nudge) {
  return {
    left: asFiniteNumber(nudge?.left, 0),
    right: asFiniteNumber(nudge?.right, 0),
  };
}

// Three locks per side: `handles` (curvature), `slide` (on-curve along the edge point), `width` (edge distance). Absent is unlocked; locks never clear adjustments.
export const RIBBON_LOCK_KINDS = Object.freeze(["handles", "slide", "width"]);

function assertRibbonLockKind(kind) {
  if (!RIBBON_LOCK_KINDS.includes(kind)) {
    throw new Error(`invalid ribbon lock kind: ${kind}`);
  }
}

function normalizeLockedSide(locked) {
  const side = {};
  for (const kind of RIBBON_LOCK_KINDS) {
    side[kind] = locked?.[kind] === true;
  }
  return side;
}

function normalizeLocked(locked) {
  return {
    left: normalizeLockedSide(locked?.left),
    right: normalizeLockedSide(locked?.right),
  };
}

function normalizeHandleOffsets(handleOffsets) {
  return handleOffsets &&
    typeof handleOffsets === "object" &&
    !Array.isArray(handleOffsets)
    ? deepCopyObject(handleOffsets)
    : {};
}

function assertRibbonEdgePointSide(side) {
  if (side !== "left" && side !== "right") {
    throw new Error(`invalid ribbon edgePoint side: ${side}`);
  }
}

function assertRibbonHandleRole(role) {
  if (role !== "in" && role !== "out") {
    throw new Error(`invalid ribbon handle role: ${role}`);
  }
}

function asInteger(value, fallback) {
  return Number.isInteger(value) ? value : fallback;
}

function asFiniteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function asNonNegativeNumber(value, fallback) {
  return Math.max(0, asFiniteNumber(value, fallback));
}

// Generated segment curvature in the generator's unit: handle length over distance to the tangent intersection,
// along published axes (colinearity rotates drawn handles); drawn directions only without axes.
function generatedSegmentTension(points, axes, controls) {
  if (!axes) {
    return calculateSegmentTension(controls[0], points[0], controls[1], points[3]);
  }
  const domain = buildHandleDomain(points[0], points[3], axes[0], axes[1]);
  // reach * maxTension is the real intersection, since the reach is a clamped scale.
  const tensionAt = (control, anchor, reach, ceiling) =>
    Math.hypot(control.x - anchor.x, control.y - anchor.y) / (reach * ceiling);
  return harmonicMeanTension({
    start: tensionAt(controls[0], points[0], domain.startReach, domain.maxStartTension),
    end: tensionAt(controls[1], points[3], domain.endReach, domain.maxEndTension),
  });
}

// Address of a generated point (contour, point, side, role), stable across regeneration.
export function findGeneratedOutputPosition(generated, contourId, pointId, side, role) {
  for (const entry of generated?.provenance || []) {
    if (entry.ribbonContourId !== contourId) {
      continue;
    }
    const pointMap = entry.pointMap || [];
    for (let i = 0; i < pointMap.length; i++) {
      const provenance = pointMap[i];
      if (
        provenance?.ribbonPointId === pointId &&
        provenance.side === side &&
        provenance.role === role
      ) {
        return generated.contours[entry.generatedContourIndex]?.points?.[i] || null;
      }
    }
  }
  return null;
}

// Construction axis per handle; a collapsed handle still has one. Needed by every reader of a beveled segment.
export function generatedSegmentHandleAxes(provenance) {
  return [provenance?.[1]?.constructionAxis, provenance?.[2]?.constructionAxis];
}

// Axes for the handle lengths: published axes for whole segments, the snapshot for cut ones (emitted handles belong to the leftover piece).
function constructionSegmentAxes(segmentPoints, provenance, constructionPoints) {
  if (untrimmedConstructionSegment(segmentPoints, provenance)) {
    if (constructionPoints?.length !== 4) {
      return null;
    }
    const start = normalizeVector(
      subVectors(constructionPoints[1], constructionPoints[0])
    );
    const end = normalizeVector(
      subVectors(constructionPoints[2], constructionPoints[3])
    );
    return start && end ? [start, end] : null;
  }
  const start = provenance?.[1]?.constructionAxis;
  const end = provenance?.[2]?.constructionAxis;
  return start && end ? [start, end] : null;
}

// Curvature-gizmo drag on a generated segment as ribbon writes: two writes, since the handles belong to different ribbon points.
// Declined without provenance. The result is a pin, because displacements become meaningless when the ribbon moves.
export function calculateGeneratedCurvatureEdits({
  segmentPoints,
  provenance,
  delta,
  maxTension = 1,
}) {
  const addresses = [provenance?.[1], provenance?.[2]];
  // Right sides run backwards, so segments may carry 'in' first; each write names its role.
  if (
    addresses.some(
      (address) =>
        !address ||
        (address.role !== "in" && address.role !== "out") ||
        address.ribbonPointId === undefined
    ) ||
    addresses[0].role === addresses[1].role
  ) {
    return null;
  }
  const constructionPoints = generatedSegmentConstructionPoints(
    segmentPoints,
    provenance
  );
  // `pinned`: furthest the shared shift goes while the shorter handle stays on its point. `moved`: where the drag asked.
  const handleAxes = generatedSegmentHandleAxes(provenance);
  const options = {
    maxTension,
    axisSegmentPoints: segmentPoints,
    handleAxes,
  };
  const pinned = calculateControlPointsFromCurvatureDelta(
    delta,
    constructionPoints,
    options
  );
  const moved = calculateControlPointsFromCurvatureDelta(delta, constructionPoints, {
    ...options,
    allowCollapse: true,
  });
  if (!pinned || !moved) {
    return null;
  }
  const tension = generatedSegmentTension(
    constructionPoints,
    constructionSegmentAxes(segmentPoints, provenance, constructionPoints),
    pinned
  );
  if (!Number.isFinite(tension) || tension < 0) {
    return null;
  }
  // 'out' at index 1 means ribbon order, so the start is index 0.
  const segmentPointIndex = addresses[0].role === "out" ? 0 : 3;
  const start = provenance[segmentPointIndex];
  if (!start || start.role !== "onCurve" || start.ribbonPointId === undefined) {
    return null;
  }
  // Ball segments return the two handles; the writer converts them to bulb handle lengths.
  if (isBulbBallSegment(provenance)) {
    return { bulb: true, segmentPointIndex, tension, controls: pinned };
  }
  // Below the pin's floor the remainder is a displacement on the handle still off its point, measured against the pinned reading.
  const collapse = [1, 2]
    .map((index) => {
      const address = provenance[index];
      const offsetDelta = {
        x: moved[index - 1].x - pinned[index - 1].x,
        y: moved[index - 1].y - pinned[index - 1].y,
      };
      if (!address || (!offsetDelta.x && !offsetDelta.y)) {
        return null;
      }
      return {
        segmentPointIndex: index,
        ribbonPointId: address.ribbonPointId,
        side: address.side,
        role: address.role,
        offsetDelta,
      };
    })
    .filter((entry) => entry);

  return {
    segmentPointIndex,
    ribbonPointId: start.ribbonPointId,
    side: start.side,
    tension,
    collapse,
    // Above the floor a stored sub-floor displacement is released.
    releaseCollapse: tension > 0,
  };
}

// Cubic segments of generated contours with their four points' provenance; usable only if all four share a side.
// Cached per ribbon data and path shape (paths are edited in place).
const _generatedTunniSegmentsCache = new WeakMap();

export function buildGeneratedTunniSegments(ribbonData, path) {
  if (!ribbonData || typeof ribbonData !== "object" || !path) {
    return computeGeneratedTunniSegments(ribbonData, path);
  }
  const cached = _generatedTunniSegmentsCache.get(ribbonData);
  if (
    cached &&
    cached.path === path &&
    cached.numContours === path.numContours &&
    cached.numPoints === path.numPoints &&
    generatedTunniSegmentsStillMatch(cached.segments, path)
  ) {
    return cached.segments;
  }
  const segments = computeGeneratedTunniSegments(ribbonData, path);
  _generatedTunniSegmentsCache.set(ribbonData, {
    path,
    numContours: path.numContours,
    numPoints: path.numPoints,
    segments,
  });
  return segments;
}

function generatedTunniSegmentsStillMatch(segments, path) {
  for (const segment of segments) {
    for (let i = 0; i < 4; i++) {
      const current = path.getPoint(segment.parentPointIndices[i]);
      const point = segment.points[i];
      if (!current || current.x !== point.x || current.y !== point.y) {
        return false;
      }
    }
  }
  return true;
}

function computeGeneratedTunniSegments(ribbonData, path) {
  const segments = [];
  if (!path) {
    return segments;
  }
  for (const entry of ribbonData?.generated || []) {
    const pathContourIndex = entry.pathContourIndex;
    if (!Number.isInteger(pathContourIndex) || pathContourIndex < 0) {
      continue;
    }
    const pointMap = entry.pointMap || [];
    const contourSignedArea = getPathContourSignedArea(path, pathContourIndex);
    let contourStart;
    try {
      contourStart = path.getAbsolutePointIndex(pathContourIndex, 0);
    } catch {
      continue;
    }
    let segmentIndex = 0;
    for (const segment of path.iterContourDecomposedSegments(pathContourIndex)) {
      const index = segmentIndex++;
      if (segment.points?.length !== 4) {
        continue;
      }
      const pointIndices = segment.parentPointIndices.map(
        (absolute) => absolute - contourStart
      );
      if (pointIndices.some((i) => pointMap[i]?.bulbPreview)) continue;
      const isCubicControl = (absolute) =>
        (path.pointTypes[absolute] & VarPackedPath.POINT_TYPE_MASK) ===
        VarPackedPath.OFF_CURVE_CUBIC;
      if (
        !isCubicControl(segment.parentPointIndices[1]) ||
        !isCubicControl(segment.parentPointIndices[2])
      ) {
        continue;
      }
      const provenance = pointIndices.map((pointIndex) => pointMap[pointIndex] || null);
      if (provenance.some((item) => !item)) {
        continue;
      }
      const bulbBall = isBulbBallSegment(provenance);
      if (bulbBall && !hasForwardTangentIntersection(segment.points)) continue;
      const side = bulbBall ? null : provenance[0].side;
      if (
        !bulbBall &&
        ((side !== "left" && side !== "right") ||
          provenance.some((item) => item.side !== side))
      ) {
        continue;
      }
      // Collapsed segments have no gizmo axis.
      const [p0, p1, p2, p3] = segment.points;
      const under = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1;
      if (under(p0, p3) && under(p0, p1) && under(p3, p2)) {
        continue;
      }
      const generatedSegment = {
        pathContourIndex,
        segmentIndex: index,
        ribbonContourId: entry.ribbonContourId,
        side,
        pointIndices,
        parentPointIndices: [...segment.parentPointIndices],
        points: segment.points,
        provenance,
        contourSignedArea,
        bulb: bulbBall,
      };
      generatedSegment.onCurveMovable = getGeneratedOnCurveMovability(
        ribbonData,
        generatedSegment
      );
      // Locked gizmos are not offered at all.
      const locks = getGeneratedSegmentLocks(ribbonData, generatedSegment);
      generatedSegment.handlesLocked = locks.handlesLocked;
      generatedSegment.onCurveMovable = generatedSegment.onCurveMovable.map(
        (movable, index) => movable && !locks.slideLocked[index]
      );
      segments.push(generatedSegment);
    }
  }
  return segments;
}

function getPathContourSignedArea(path, contourIndex) {
  let contour;
  try {
    contour = path.getUnpackedContour(contourIndex);
  } catch {
    return 0;
  }
  const points = contour.points || [];
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const next = points[(index + 1) % points.length];
    area += point.x * next.y - next.x * point.y;
  }
  return area / 2;
}

function findGeneratedSegmentRibbonContour(ribbonData, segment) {
  const contourId = segment.provenance[0]?.ribbonContourId ?? segment.ribbonContourId;
  return (ribbonData?.contours || []).find((item) => item?.id === contourId);
}

// Locks governing a segment's gizmos: a handle lock at either end removes the curvature gizmo; the on-curve gizmo is per end.
function getGeneratedSegmentLocks(ribbonData, segment) {
  const contour = findGeneratedSegmentRibbonContour(ribbonData, segment);
  const lockedAt = (index, kind) => {
    const provenance = segment.provenance[index];
    if (!contour || !provenance?.side) {
      return false;
    }
    const point = (contour.points || []).find(
      (candidate) => candidate?.id === provenance.ribbonPointId
    );
    return point ? isRibbonSideLocked(point, provenance.side, kind) : false;
  };
  return {
    handlesLocked: [0, 1, 2, 3].some((index) => lockedAt(index, "handles")),
    slideLocked: [lockedAt(0, "slide"), lockedAt(3, "slide")],
  };
}

function getGeneratedOnCurveMovability(ribbonData, segment) {
  const contour = findGeneratedSegmentRibbonContour(ribbonData, segment);
  if (!contour) {
    return [false, false];
  }
  // Ball segment ends are cap geometry: no on-curve gizmo.
  if (isBulbBallSegment(segment.provenance)) {
    return [false, false];
  }
  const startIndex = contour.points?.findIndex(
    (point) => point?.id === segment.provenance[0]?.ribbonPointId
  );
  const endIndex = contour.points?.findIndex(
    (point) => point?.id === segment.provenance[3]?.ribbonPointId
  );
  if (startIndex < 0 || endIndex < 0) {
    return [false, false];
  }
  const runsInRibbonOrder = segment.provenance[1]?.role === "out";
  return [
    isFarRibbonSegmentStraight(contour, startIndex, runsInRibbonOrder ? -1 : 1),
    isFarRibbonSegmentStraight(contour, endIndex, runsInRibbonOrder ? 1 : -1),
  ];
}

function isFarRibbonSegmentStraight(contour, pointIndex, direction) {
  const points = contour.points || [];
  if (!points.length) {
    return false;
  }
  let index = pointIndex;
  for (let steps = 0; steps < points.length; steps++) {
    index += direction;
    if (index < 0 || index >= points.length) {
      return !contour.closed;
    }
    if (!points[index]?.type) {
      return true;
    }
    return false;
  }
  return false;
}

// Glyph units, so it stays on the outline when zoomed.
export const GENERATED_ON_CURVE_GIZMO_OFFSET = 30;

// Two decimals, with a dot for a stored pin.
export function formatGeneratedCurvature(curvature) {
  return `${curvature.tension.toFixed(2)}${curvature.pinned ? "•" : ""}`;
}

// A direct handle drag discards the segment's pin. `out` owns its own point's pin, `in` the previous on-curve's.
export function clearRibbonSegmentCurvatureForHandle(contour, point, side, role) {
  const owner = getRibbonSegmentHandles(contour, point, role)?.owner;
  if (!owner || getRibbonSegmentCurvature(owner, side) === null) {
    return false;
  }
  setRibbonSegmentCurvature(owner, side, null);
  return true;
}

// `out` at the start point and `in` at the end point; the pin sets both.
export function getRibbonSegmentHandles(contour, point, role) {
  const points = contour?.points || [];
  const index = points.indexOf(point);
  if (index < 0 || (role !== "in" && role !== "out")) {
    return null;
  }
  const step = (from, direction) => {
    let cursor = from;
    do {
      cursor =
        direction < 0
          ? getPreviousPointIndex(contour, cursor)
          : getNextPointIndex(contour, cursor);
    } while (cursor >= 0 && points[cursor]?.type);
    return cursor;
  };
  const ownerIndex = role === "out" ? index : step(index, -1);
  if (ownerIndex < 0) {
    return null;
  }
  const farIndex = role === "in" ? index : step(index, 1);
  const owner = points[ownerIndex] || null;
  const far = farIndex >= 0 ? points[farIndex] || null : null;
  if (!owner) {
    return null;
  }
  return {
    owner,
    far,
    handles: [
      { point: owner, role: "out" },
      ...(far ? [{ point: far, role: "in" }] : []),
    ],
  };
}

// Uncut segment a point publishes for the measured side (one per arm at inner corners); index 0 means it starts the segment.
// Trimmed terminals publish the uncut segment; serifs publish none (their pin applies after the trim), falling back to the emitted one.
function storedConstructionSegment(item, index) {
  const perArm =
    index === 0 ? item?.constructionSegmentOut : item?.constructionSegmentIn;
  const stored = perArm ?? item?.constructionSegment;
  return stored?.length === 4 ? stored : null;
}

function untrimmedConstructionSegment(segmentPoints, provenance) {
  if (segmentPoints?.length !== 4) {
    return null;
  }
  // Ball segments are drawn as built; the entry end carries the outer wall's snapshot.
  if (isBulbBallSegment(provenance)) {
    return null;
  }
  const carrier = provenance?.findIndex(
    (item, index) => storedConstructionSegment(item, index) !== null
  );
  if (carrier === undefined || carrier < 0) {
    return null;
  }
  const stored = storedConstructionSegment(provenance[carrier], carrier);
  if (
    stored.some((point) => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))
  ) {
    return null;
  }
  // The uncut end tells the orientation.
  const anchor = carrier === 0 ? segmentPoints[3] : segmentPoints[0];
  const anchorIndex = carrier === 0 ? 3 : 0;
  const near = Math.hypot(
    stored[anchorIndex].x - anchor.x,
    stored[anchorIndex].y - anchor.y
  );
  const far = Math.hypot(
    stored[3 - anchorIndex].x - anchor.x,
    stored[3 - anchorIndex].y - anchor.y
  );
  return far < near ? [...stored].reverse() : stored;
}

// As constructed: subtracting the published nudges gives the space stored numbers live in.
export function generatedSegmentConstructionPoints(segmentPoints, provenance) {
  const untrimmed = untrimmedConstructionSegment(segmentPoints, provenance);
  const points = untrimmed ?? segmentPoints;
  return points.map((point, index) => {
    // On-curves and handles carry different nudges; subtract both.
    const displacement =
      index === 0 || index === 3
        ? provenance?.[index]?.nudge
        : untrimmed
          ? null
          : provenance?.[index]?.handleNudge;
    return {
      x: point.x - asFiniteNumber(displacement?.x, 0),
      y: point.y - asFiniteNumber(displacement?.y, 0),
    };
  });
}

// The pin's ribbon point: the segment start, index 0 in ribbon order, 3 when backwards.
export function generatedSegmentPinAddress(ribbonData, segment) {
  const startIndex = segment?.provenance?.[1]?.role === "out" ? 0 : 3;
  const entry = segment?.provenance?.[startIndex];
  if (!entry || entry.ribbonPointId === undefined) {
    return null;
  }
  const address = getRibbonPointAddress(
    ribbonData,
    entry.ribbonContourId ?? segment.ribbonContourId,
    entry.ribbonPointId
  );
  if (!address) {
    return null;
  }
  return { ...address, side: segment.side };
}

// A segment made only of ball points; its gizmo writes bulb handle lengths (no pin).
export function isBulbBallSegment(provenance) {
  return (
    provenance?.length === 4 &&
    provenance.every((item) => CAP_BALL_EDIT_ROLES.includes(item?.bulbRole))
  );
}

// Construction tension and whether it is a stored pin.
export function getGeneratedSegmentCurvature(ribbonData, segment) {
  const points = generatedSegmentConstructionPoints(
    segment?.points,
    segment?.provenance
  );
  if (points?.length !== 4 || points.some((point) => !point)) {
    return null;
  }
  // No forward intersection, no tension; fall back to a drawn curve that keeps its intersection.
  let tension;
  if (hasForwardTangentIntersection(points)) {
    tension = generatedSegmentTension(
      points,
      constructionSegmentAxes(segment?.points, segment?.provenance, points),
      [points[1], points[2]]
    );
  } else if (hasForwardTangentIntersection(segment.points)) {
    const drawn = segment.points;
    tension = generatedSegmentTension(drawn, null, [drawn[1], drawn[2]]);
  } else {
    return null;
  }
  if (!Number.isFinite(tension) || tension <= 0) {
    return null;
  }
  if (isBulbBallSegment(segment.provenance)) {
    return { tension, pinned: false };
  }
  const address = generatedSegmentPinAddress(ribbonData, segment);
  const pin = address ? getRibbonSegmentCurvature(address.point, address.side) : null;
  return { tension, pinned: pin !== null && pin !== undefined };
}

export function calculateGeneratedOnCurveGizmoPoint(
  segment,
  offset = GENERATED_ON_CURVE_GIZMO_OFFSET
) {
  const anchor = calculateCurvatureGizmoPoint(segment.points);
  if (!anchor) {
    return null;
  }
  const [p0, p1, p2, p3] = segment.points;
  const tangent = normalizeVector({
    x: -p0.x - p1.x + p2.x + p3.x,
    y: -p0.y - p1.y + p2.y + p3.y,
  });
  if (!tangent) {
    return null;
  }
  const outwardNormal =
    segment.contourSignedArea >= 0
      ? { x: tangent.y, y: -tangent.x }
      : { x: -tangent.y, y: tangent.x };
  return {
    x: anchor.x + outwardNormal.x * offset,
    y: anchor.y + outwardNormal.y * offset,
  };
}

// On-curve gizmo first: they only compete on very flat segments, where it still works.
export function generatedTunniHitTest(point, size, ribbonData, path, options = {}) {
  const {
    includeOnCurve = true,
    includeCurvature = true,
    onCurveOffset = GENERATED_ON_CURVE_GIZMO_OFFSET,
  } = options;
  const segments = buildGeneratedTunniSegments(ribbonData, path);
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (includeOnCurve && segment.onCurveMovable?.some(Boolean)) {
      const gizmoPoint = calculateGeneratedOnCurveGizmoPoint(segment, onCurveOffset);
      if (gizmoPoint && distance(point, gizmoPoint) <= size) {
        return { type: "generated-on-curve", segment, gizmoPoint };
      }
    }
    if (includeCurvature && !segment.handlesLocked) {
      const anchor = calculateCurvatureGizmoPoint(segment.points);
      if (anchor && distance(point, anchor) <= size) {
        return { type: "generated-curvature", segment, gizmoPoint: anchor };
      }
    }
  }
  return null;
}

// On-curve-gizmo drag as ribbon writes, in absolute coordinates: up or right spreads the ends. Declined if an address is missing.
export function calculateGeneratedOnCurveEdits({
  segmentPoints,
  provenance,
  delta,
  movable = [true, true],
}) {
  const addresses = [provenance?.[0], provenance?.[3]];
  if (
    addresses.some(
      (address) =>
        !address || address.role !== "onCurve" || address.ribbonPointId === undefined
    )
  ) {
    return null;
  }
  const movableEnds = [Boolean(movable[0]), Boolean(movable[1])];
  const movableCount = Number(movableEnds[0]) + Number(movableEnds[1]);
  if (!movableCount) {
    return null;
  }

  // Projection onto the 45 degree axis, as the basic Tunni control.
  let spread = (delta.x + delta.y) / Math.SQRT2;

  // Closing stops before an edge point passes its handle.
  const nudgeScale = movableCount === 1 ? 2 : 1;
  const reaches = [
    distance(segmentPoints[0], segmentPoints[1]),
    distance(segmentPoints[3], segmentPoints[2]),
  ];
  const maxClosing = Math.min(
    ...reaches.flatMap((reach, index) =>
      movableEnds[index]
        ? [Math.max(reach - MIN_GENERATED_HANDLE_LENGTH, 0) / nudgeScale]
        : []
    )
  );
  spread = Math.max(spread, -maxClosing);

  // Right sides run backwards; the role keeps both sides spreading outward.
  const orientation = provenance[1]?.role === "out" ? 1 : -1;

  return addresses.map((address, index) => {
    const nudgeDelta = movableEnds[index]
      ? (index === 0 ? -spread : spread) * orientation * nudgeScale
      : 0;
    return {
      ribbonPointId: address.ribbonPointId,
      side: address.side,
      role: address.role,
      nudgeDelta,
    };
  });
}
