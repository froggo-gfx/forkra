import {
  calculateDistanceAndAngle,
  calculateHandleMeasure,
} from "@fontra/core/distance-angle.js";
import {
  buildGeneratedTunniSegments,
  DEFAULT_RIBBON_WIDTH,
  findGeneratedPathAddress,
  getGeneratedPathContourIndices,
  getGeneratedSegmentCurvature,
  getRibbonHandleOffset,
  getRibbonPointHalfWidth,
  getRibbonPointNudge,
  getRibbonPointVSlide,
  iterRibbonCurveSegments,
  parseRibbonPointKey,
  resolveGeneratedPointProvenance,
} from "@fontra/core/ribbon-model.js";
import {
  calculateSegmentTension,
  hasForwardTangentIntersection,
} from "@fontra/core/tunni-calculations.js";
import { parseSelection, round } from "@fontra/core/utils.ts";
import { VarPackedPath } from "@fontra/core/var-path.js";

const NO_VALUE = "—";
const formatNumber = (value) => String(round(value, 1));
const formatAngle = (value) => `${formatNumber(value)}°`;
const formatTension = (value) => (value == null ? NO_VALUE : value.toFixed(2));

function formatDelta(delta, suffix = "") {
  const rounded = round(delta ?? 0, 1);
  return rounded ? ` (${rounded > 0 ? "+" : ""}${rounded}${suffix})` : "";
}

const coordinate = (number, { x, y }) => ({
  number,
  x: round(x, 1),
  y: round(y, 1),
});

// Info tooltip content for the hovered (else selected) point, or null. `hoveredSegment`: a generated segment's two path indices (not in hoverSelection).
export function describePointInfo(layerGlyph, ribbonData, options) {
  const { selection, hoverSelection, hoveredSegment } = options;
  const path = layerGlyph?.path;
  if (!path) {
    return null;
  }
  const context = { path, ribbonData };
  let targets = resolveTargets(context, hoverSelection);
  if (!targets.length && hoveredSegment) {
    targets = hoveredSegment
      .filter((index) => index < path.numPoints)
      .map((index) => ({ index }));
  }
  if (!targets.length) {
    targets = resolveTargets(context, selection);
  }
  if (!targets.length) {
    return null;
  }
  if (targets.length === 1) {
    return targets[0].contour
      ? describeRibbonPoint(targets[0])
      : describePathPoint(context, targets[0].index);
  }
  return (
    (targets.length === 2 && describeSegment(context, targets)) ||
    describeMultiple(context, targets)
  );
}

function resolveTargets({ path, ribbonData }, selection) {
  const parsed = parseSelection([...(selection || [])]);
  const indices = new Set(parsed.point || []);
  const addGenerated = (item, role) => {
    const [contourId, pointId, side, handleRole] = `${item}`.split("/");
    const address = findGeneratedPathAddress(
      ribbonData,
      contourId,
      pointId,
      side,
      role ?? handleRole
    );
    if (address && address.pathContourIndex < path.numContours) {
      indices.add(
        path.getAbsolutePointIndex(address.pathContourIndex, address.contourPointIndex)
      );
    }
  };
  (parsed.ribbonEdgePoint || []).forEach((item) => addGenerated(item, "onCurve"));
  (parsed.editableGeneratedPoint || []).forEach((item) =>
    addGenerated(item, "onCurve")
  );
  (parsed.editableGeneratedHandle || []).forEach((item) => addGenerated(item));

  const targets = [...indices]
    .filter((index) => index < path.numPoints)
    .map((index) => ({ index }));
  for (const item of parsed.ribbonPoint || []) {
    const key = parseRibbonPointKey(item);
    const contour = ribbonData?.contours?.find(({ id }) => id === key?.contourId);
    const pointIndex = contour?.points?.findIndex(({ id }) => id === key.pointId) ?? -1;
    if (pointIndex >= 0) {
      targets.push({ contour, pointIndex });
    }
  }
  return targets;
}

function describeDisabled(title, coordinates, message) {
  return { title, disabled: true, coordinates, message, tags: [], parameters: [] };
}

function describeMultiple({ path }, targets) {
  return describeDisabled(
    "multiple",
    targets
      .slice(0, 2)
      .map((target) =>
        target.contour
          ? coordinate(target.pointIndex, target.contour.points[target.pointIndex])
          : coordinate(target.index, path.getPoint(target.index))
      ),
    "too-many-points"
  );
}

function describeEnabled(title, coordinates, tags, parameters = []) {
  return { title, disabled: false, coordinates, tags, parameters };
}

// A one-handle smooth point is a tension point; lines on both sides stay smooth.
function characterOf(isSmooth, handleCount) {
  return !isSmooth ? "corner" : handleCount === 1 ? "tension" : "smooth";
}

function describeHandleParameters(measure, deltas) {
  if (!measure) {
    return [];
  }
  return [
    {
      label: "distance",
      value: formatNumber(measure.distance) + formatDelta(deltas?.distance),
    },
    { label: "tension", value: formatTension(measure.tension) },
    {
      label: "angle",
      value: formatAngle(measure.angle) + formatDelta(deltas?.angle, "°"),
    },
  ];
}

function describeRibbonPoint({ contour, pointIndex }) {
  const { points, closed } = contour;
  const point = points[pointIndex];
  const coordinates = [coordinate(pointIndex, point)];
  if (point.type) {
    const segment = [...iterRibbonCurveSegments(contour)].find(({ offCurvePoints }) =>
      offCurvePoints.includes(point)
    );
    if (segment?.offCurvePoints.length === 1) {
      return describeDisabled("point", coordinates, "quadratic");
    }
    return describeEnabled(
      "point",
      coordinates,
      ["off-curve", "ribbon"],
      describeHandleParameters(
        segment &&
          calculateHandleMeasure(
            [segment.startPoint, ...segment.offCurvePoints, segment.endPoint],
            segment.offCurvePoints[0] === point ? "start" : "end"
          )
      )
    );
  }
  const neighbours = [pointIndex - 1, pointIndex + 1].map((index) =>
    closed ? points[(index + points.length) % points.length] : points[index]
  );
  const defaultWidth = contour.defaultWidth ?? DEFAULT_RIBBON_WIDTH;
  const [left, right] = ["left", "right"].map((side) =>
    getRibbonPointHalfWidth(point, defaultWidth, side)
  );
  const parameters = [
    {
      label: "width",
      value: `${formatNumber(left + right)} [${formatNumber(left)}/${formatNumber(right)}]`,
    },
  ];
  if (!closed && (pointIndex === 0 || pointIndex === points.length - 1)) {
    parameters.push({
      label: "terminal",
      terminal: point.capStyle ?? contour.capStyle ?? "butt",
    });
  }
  return describeEnabled(
    "point",
    coordinates,
    [
      "on-curve",
      "ribbon",
      characterOf(point.smooth, neighbours.filter((other) => other?.type).length),
    ],
    parameters
  );
}

function pathPointKind(path, index) {
  return path.pointTypes[index] & VarPackedPath.POINT_TYPE_MASK;
}

// Source ribbon point; bulb points report as plain generated points.
function generatedOwner({ path, ribbonData }, index) {
  const owner = resolveGeneratedPointProvenance(ribbonData, path, index);
  return owner && !owner.bulbRole && ["left", "right"].includes(owner.side)
    ? owner
    : null;
}

function pathNeighbours(path, index) {
  const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(index);
  const count = path.getNumPointsOfContour(contourIndex);
  const isClosed = path.contourInfo[contourIndex].isClosed;
  const neighbours = [];
  for (const other of [contourPointIndex - 1, contourPointIndex + 1]) {
    if (isClosed || (other >= 0 && other < count)) {
      neighbours.push(
        path.getAbsolutePointIndex(contourIndex, (other + count) % count)
      );
    }
  }
  return neighbours;
}

function describePathPoint(context, index) {
  const { path, ribbonData } = context;
  const coordinates = [coordinate(index, path.getPoint(index))];
  const [contourIndex] = path.getContourAndPointIndex(index);
  const generated = getGeneratedPathContourIndices(ribbonData).has(contourIndex);
  const objectTags = generated ? ["generated"] : [];
  const owner = generated ? generatedOwner(context, index) : null;
  if (pathPointKind(path, index) !== VarPackedPath.ON_CURVE) {
    return describePathHandle(context, index, coordinates, objectTags, owner);
  }

  const handleCount = pathNeighbours(path, index).filter(
    (neighbour) => pathPointKind(path, neighbour) !== VarPackedPath.ON_CURVE
  ).length;
  const isSmooth = !!(path.pointTypes[index] & VarPackedPath.SMOOTH_FLAG);
  const tags = ["on-curve", ...objectTags, characterOf(isSmooth, handleCount)];
  if (!owner) {
    return describeEnabled("point", coordinates, tags);
  }

  const defaultWidth = owner.contour.defaultWidth ?? DEFAULT_RIBBON_WIDTH;
  const interpolation = getRibbonPointNudge(owner.point, owner.side, defaultWidth);
  const slide = getRibbonPointVSlide(owner.point, owner.side);
  const parameters = [
    {
      label: "width",
      value: formatNumber(
        getRibbonPointHalfWidth(owner.point, defaultWidth, owner.side)
      ),
    },
  ];
  if (interpolation) {
    parameters.push({ label: "interpolation", value: formatNumber(interpolation) });
  }
  if (slide) {
    parameters.push({ label: "slide", value: `${round(slide * 100, 1)}%` });
  }
  if (interpolation || slide) {
    tags.push("adjusted");
  }
  return describeEnabled("point", coordinates, tags, parameters);
}

function describePathHandle(context, index, coordinates, objectTags, owner) {
  const { path } = context;
  if (pathPointKind(path, index) === VarPackedPath.OFF_CURVE_QUAD) {
    return describeDisabled("point", coordinates, "quadratic");
  }
  const [contourIndex] = path.getContourAndPointIndex(index);
  const segment = [...path.iterContourDecomposedSegments(contourIndex)].find(
    ({ points, parentPointIndices }) =>
      points.length === 4 && parentPointIndices.slice(1, 3).includes(index)
  );
  const isStart = segment?.parentPointIndices[1] === index;
  const measure = segment
    ? calculateHandleMeasure(segment.points, isStart ? "start" : "end")
    : null;
  const adjusted = owner && handleIsAdjusted(owner);
  const deltas =
    adjusted && measure
      ? handleDeltas(context, owner, index, segment.points, isStart)
      : null;
  return describeEnabled(
    "point",
    coordinates,
    ["off-curve", ...objectTags, ...(adjusted ? ["adjusted"] : [])],
    describeHandleParameters(measure, deltas)
  );
}

function handleIsAdjusted({ point, side, role }) {
  if (role !== "in" && role !== "out") {
    return false;
  }
  const offset = getRibbonHandleOffset(point, side, role);
  return !!(
    offset.x ||
    offset.y ||
    offset.turn ||
    offset.detached ||
    point.handleNudge?.[side]
  );
}

const handleAngle = ({ x, y }) => (Math.atan2(y, x) * 180) / Math.PI;

// Attached handles: the offset is the delta (the generator publishes the applied part). Detached: offset from the on-curve, no delta.
// shortcut: a length-changing turn also refits the length, which is not counted.
function handleDeltas({ path }, owner, index, points, isStart) {
  const { point, side, role } = owner;
  const offset = getRibbonHandleOffset(point, side, role);
  if (offset.detached) {
    return null;
  }
  const [, contourPointIndex] = path.getContourAndPointIndex(index);
  const applied =
    owner.generatedEntry.pointMap[contourPointIndex]?.honoredAdjustment ?? offset;
  const anchor = isStart ? points[0] : points[3];
  const handle = isStart ? points[1] : points[2];
  const vector = { x: handle.x - anchor.x, y: handle.y - anchor.y };
  // Rounded as the generator rounds, so it equals the outline's movement.
  const ideal = {
    x: Math.round(handle.x - applied.x) - anchor.x,
    y: Math.round(handle.y - applied.y) - anchor.y,
  };
  // Signed and unfolded; the displayed angle folds to 0..90.
  const moved = handleAngle(vector) - handleAngle(ideal);
  return {
    distance: Math.hypot(vector.x, vector.y) - Math.hypot(ideal.x, ideal.y),
    angle: ((moved + offset.turn + 540) % 360) - 180,
  };
}

function describeSegment(context, [first, second]) {
  if (first.contour && second.contour) {
    return describeRibbonSegment(first, second);
  }
  return first.contour || second.contour
    ? null
    : describePathSegment(context, first.index, second.index);
}

function describeRibbonSegment(first, second) {
  if (first.contour !== second.contour) {
    return null;
  }
  const { points } = first.contour;
  const pair = [points[first.pointIndex], points[second.pointIndex]];
  const segment = [...iterRibbonCurveSegments(first.contour)].find(
    ({ startPoint, endPoint }) => pair.includes(startPoint) && pair.includes(endPoint)
  );
  if (!segment) {
    return null;
  }
  return describeSegmentShape(
    [segment.startPoint, segment.endPoint].map((point) =>
      coordinate(points.indexOf(point), point)
    ),
    [segment.startPoint, ...segment.offCurvePoints, segment.endPoint],
    ["ribbon"],
    plainCurvature
  );
}

// shortcut: a quadratic run with implied on-curves reads as multiple, until quadratics get math.
function describePathSegment(context, firstIndex, secondIndex) {
  const { path, ribbonData } = context;
  const pair = [firstIndex, secondIndex];
  const [contourIndex] = path.getContourAndPointIndex(firstIndex);
  if (
    path.getContourAndPointIndex(secondIndex)[0] !== contourIndex ||
    pair.some((index) => pathPointKind(path, index) !== VarPackedPath.ON_CURVE)
  ) {
    return null;
  }
  const segment = [...path.iterContourDecomposedSegments(contourIndex)].find(
    ({ parentPointIndices }) =>
      pair.includes(parentPointIndices[0]) && pair.includes(parentPointIndices.at(-1))
  );
  if (!segment) {
    return null;
  }
  const generated = getGeneratedPathContourIndices(ribbonData).has(contourIndex);
  return describeSegmentShape(
    [segment.parentPointIndices[0], segment.parentPointIndices.at(-1)].map((index) =>
      coordinate(index, path.getPoint(index))
    ),
    segment.points,
    generated ? ["generated"] : [],
    generated
      ? (points) => generatedCurvature(context, segment, points)
      : plainCurvature
  );
}

function describeSegmentShape(coordinates, points, objectTags, curvatureOf) {
  if (points.length === 2) {
    const { distance, angle } = calculateDistanceAndAngle(points[0], points[1]);
    return describeEnabled(
      "segment",
      coordinates,
      ["straight", ...objectTags],
      [
        { label: "length", value: formatNumber(distance) },
        { label: "angle", value: formatAngle(angle) },
      ]
    );
  }
  if (points.length !== 4) {
    return describeDisabled("segment", coordinates, "quadratic");
  }
  return describeEnabled(
    "segment",
    coordinates,
    ["curved", ...objectTags],
    [{ label: "curvature", value: formatTension(curvatureOf(points)) }]
  );
}

function plainCurvature(points) {
  const [p0, p1, p2, p3] = points;
  return hasForwardTangentIntersection(points)
    ? calculateSegmentTension(p1, p0, p2, p3)
    : null;
}

// Generated segments with a gizmo report the gizmo's value; others the drawn shape.
function generatedCurvature({ path, ribbonData }, segment, points) {
  const gizmoSegment = buildGeneratedTunniSegments(ribbonData, path).find(
    ({ parentPointIndices }) =>
      parentPointIndices[0] === segment.parentPointIndices[0] &&
      parentPointIndices[3] === segment.parentPointIndices.at(-1)
  );
  return gizmoSegment
    ? (getGeneratedSegmentCurvature(ribbonData, gizmoSegment)?.tension ?? null)
    : plainCurvature(points);
}
