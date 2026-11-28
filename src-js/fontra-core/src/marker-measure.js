import {
  aimedCast,
  aimedDirection,
  aimedRayOnPoint,
  markerIndicesChanged,
  markerKind,
  resolveMarkerAnchor,
  resolveMarkerEnd,
} from "./marker-model.js";
import {
  getRibbonContour,
  getRibbonPoint,
  getRibbonEdgePointSidesForPoint,
} from "./ribbon-model.js";
import { round } from "./utils.ts";
import * as vector from "./vector.js";

// Accumulates winding across crossings; a span is black where the total is non-zero. Span i is between intersections i and i + 1.

export function walkRayIntersections(intersections) {
  const measurePoints = [];
  let winding = 0;
  for (let i = 0; i < intersections.length - 1; i++) {
    winding += intersections[i].winding;
    const j = i + 1;
    const v = vector.subVectors(intersections[j], intersections[i]);
    const measurePoint = vector.addVectors(
      intersections[i],
      vector.mulVectorScalar(v, 0.5)
    );
    measurePoint.distance = round(Math.hypot(v.x, v.y), 1);
    measurePoint.inside = !!winding;
    measurePoints.push(measurePoint);
  }
  return measurePoints;
}

// Casts along the normal until the outline leaves the black, crossing interior edges of overlaps. Null if it never leaves; callers must handle null.

export function measureRay(pathHitTester, origin, direction, extraLines = undefined) {
  // Crossings come unordered.
  const intersections = pathHitTester
    .rayIntersections(origin, direction, extraLines)
    .map((intersection) => ({
      ...intersection,
      along: vector.dotVector(vector.subVectors(intersection, origin), direction),
    }))
    .sort((a, b) => a.along - b.along);

  const spans = walkRayIntersections(intersections);
  const start = spanAtOrigin(intersections);
  if (start === undefined || !spans[start]?.inside) {
    return null;
  }
  // Continue across consecutive inside spans: an overlap's interior edge does not end the black.
  let end = start;
  while (spans[end + 1]?.inside) {
    end++;
  }
  const farPoint = intersections[end + 1];
  const v = vector.subVectors(farPoint, origin);
  return { farPoint, distance: Math.hypot(v.x, v.y) };
}

export function measureDimension(p1, p2) {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

const ALONG_RAY_EPSILON = 1e-6;

// The first span not ending behind the anchor. Outline anchors sit on a boundary, centerline anchors inside a span.
function spanAtOrigin(intersections) {
  for (let i = 0; i < intersections.length - 1; i++) {
    if (intersections[i + 1].along > ALONG_RAY_EPSILON) {
      return i;
    }
  }
  return undefined;
}

// On a generated contour, an ordinary ray. On a centerline: both ways if double-sided, one way if single-sided ("left" = travel direction turned clockwise).
// Aimed rays use their own `direction`.

export function measureRibbonAnchor(
  pathHitTester,
  end,
  ribbonData,
  path,
  direction = undefined
) {
  const anchor = resolveMarkerAnchor(end, { path, ribbonData });
  if (anchor.verdict !== "ok" || !(direction || anchor.normal)) {
    return null;
  }
  if (end.kind !== "ribbonPoint") {
    const along = direction || anchor.normal;
    return (
      measureRay(pathHitTester, anchor.point, along) ||
      measureAlongEdge(path, anchor.point, along)
    );
  }

  const contour = getRibbonContour(ribbonData, end.contourId);
  const point = getRibbonPoint(ribbonData, end.contourId, end.pointId);
  const sides = getRibbonEdgePointSidesForPoint(contour, point);
  const right = direction || anchor.normal;
  const left = vector.mulVectorScalar(right, -1);

  if (sides.length === 1) {
    if (direction) {
      return measureRay(pathHitTester, anchor.point, direction);
    }
    return measureRay(pathHitTester, anchor.point, sides[0] === "left" ? left : right);
  }

  const leftMeasured = measureRay(pathHitTester, anchor.point, left);
  const rightMeasured = measureRay(pathHitTester, anchor.point, right);
  if (!leftMeasured || !rightMeasured) {
    return null;
  }
  return {
    farPoint: leftMeasured.farPoint,
    secondFarPoint: rightMeasured.farPoint,
    distance: leftMeasured.distance + rightMeasured.distance,
  };
}

// Marker geometry shared by hit test and drawing. Plain ray: one grip; aimed ray: plus one on the cast end; dimension: one per end.
// `distance` is null where the ray never leaves the black. Rulers pass their side bearings as `extraLines`.

export function markerGeometry(
  glyphController,
  marker,
  ribbonData,
  { extraLines = undefined } = {}
) {
  const path = glyphController.flattenedPath;
  const kind = markerKind(marker);
  if (kind === "ruler") {
    return rulerGeometry(glyphController.flattenedPathHitTester, marker, extraLines);
  }
  const anchors = marker.ends.map((end) =>
    end.kind === "cast"
      ? null
      : resolveMarkerEnd(end, {
          path,
          ribbonData,
          indicesChanged: markerIndicesChanged(marker, path, end),
        })
  );

  // Stale markers draw as a dot with grips at their last place, for repair; no measurement.
  const isRay = marker.ends.some((end) => end.kind === "cast");
  // Only ends that name something can fail; a ray's cast end resolves to nothing by design.
  const stale =
    marker.broken || anchors.some((anchor) => anchor && anchor.verdict !== "ok");
  if (stale) {
    const points = anchors.filter((anchor) => anchor?.point).map((a) => a.point);
    return {
      stale: true,
      isRay,
      isCurvature: kind === "curvature",
      grips: points.map((point, i) => ({ point, endIndex: isRay ? undefined : i })),
      points,
      distance: null,
    };
  }

  // After a repair the resolved addresses differ from the stored ones; measure against these.
  const resolvedEnds = marker.ends.map((end, i) => anchors[i]?.end || end);
  const hitTester = glyphController.flattenedPathHitTester;

  if (kind === "curvature") {
    return curvatureGeometry(resolvedEnds[0], path, ribbonData);
  }

  if (isRay) {
    const anchorIndex = anchors.findIndex((anchor) => anchor);
    const anchor = anchors[anchorIndex];
    const castIndex = marker.ends.findIndex((end) => end.kind === "cast");
    const aim = aimedDirection(marker.ends[castIndex]);
    const measured = measureRibbonAnchor(
      hitTester,
      resolvedEnds[anchorIndex],
      ribbonData,
      path,
      aim || undefined
    );
    // The aim arrow is a grip on the cast end; it stays at a fixed length when the aim measures nothing, so the ray can still be re-aimed.
    const tipIndex = aim ? castIndex : undefined;
    const farPoint =
      measured?.farPoint ||
      (aim
        ? vector.addVectors(
            anchor.point,
            vector.mulVectorScalar(aim, AIM_FALLBACK_LENGTH)
          )
        : null);
    // `direction` draws the grip as a triangle with its body outside the black.
    const grips = [
      {
        point: anchor.point,
        direction: farPoint
          ? vector.normalizeVector(vector.subVectors(farPoint, anchor.point))
          : undefined,
      },
    ];
    if (farPoint) {
      grips.push({ point: farPoint, endIndex: tipIndex });
    }
    if (measured?.secondFarPoint) {
      grips.push({ point: measured.secondFarPoint, endIndex: tipIndex });
    }
    // Drawn and measured direction; a plain ray that measures nothing keeps its normal.
    const direction = farPoint
      ? vector.subVectors(farPoint, anchor.point)
      : resolveMarkerAnchor(resolvedEnds[anchorIndex], { path, ribbonData }).normal;
    return {
      stale: false,
      isRay: true,
      isAimed: !!aim,
      angle: direction ? directionAngle(direction, 360) : null,
      grips,
      anchorPoint: anchor.point,
      farPoint,
      secondFarPoint: measured?.secondFarPoint || null,
      distance: measured ? measured.distance : null,
    };
  }

  // Dimensions are grabbed by their arrows; the points belong to point editing.
  const points = anchors.map((anchor) => anchor.point);
  if (marker.axis === "x" || marker.axis === "y") {
    return axisDimensionGeometry(points, marker);
  }
  const along = vector.normalizeVector(vector.subVectors(points[1], points[0]));
  // The measure line stands `offset` from the points, square to them; the label is its handle.
  const out = vector.mulVectorScalar(
    { x: -along.y, y: along.x },
    marker.offset ?? DIMENSION_WITNESS_GAP
  );
  const arrows = points.map((point) => vector.addVectors(point, out));
  return {
    stale: false,
    isRay: false,
    grips: dimensionGrips(arrows),
    points,
    arrows,
    along,
    angle: directionAngle(along, 180),
    distance: measureDimension(points[0], points[1]),
  };
}

// Label first (moves the measure line), then one arrow per end (re-anchors); arrows win where they overlap the label.
function dimensionGrips(arrows) {
  const label = vector.addVectors(
    arrows[0],
    vector.mulVectorScalar(vector.subVectors(arrows[1], arrows[0]), 0.5)
  );
  return [
    { point: label, endIndex: DIMENSION_LABEL_GRIP },
    ...arrows.map((point, i) => ({
      point,
      endIndex: i,
      direction: vector.normalizeVector(vector.subVectors(arrows[1 - i], point)),
    })),
  ];
}

export const DIMENSION_LABEL_GRIP = "label";

// Axis dimension: measures only x or only y; arrows are the points projected onto the measure line at `line`.
function axisDimensionGeometry(points, marker) {
  const across = marker.axis === "x";
  const line =
    marker.line ??
    (across
      ? Math.max(points[0].y, points[1].y) + DIMENSION_WITNESS_GAP
      : Math.max(points[0].x, points[1].x) + DIMENSION_WITNESS_GAP);
  const arrows = points.map((point) =>
    across ? { x: point.x, y: line } : { x: line, y: point.y }
  );
  const run = across ? arrows[1].x - arrows[0].x : arrows[1].y - arrows[0].y;
  const sign = Math.sign(run) || 1;
  return {
    stale: false,
    isRay: false,
    grips: dimensionGrips(arrows),
    points,
    arrows,
    along: across ? { x: sign, y: 0 } : { x: 0, y: sign },
    angle: across ? 0 : 90,
    distance: Math.abs(run),
  };
}

// Ruler: a line through the glyph at an angle, measuring every black and white span it crosses. Angle 0 to 180.
function rulerGeometry(pathHitTester, marker, extraLines) {
  const basePoint = { x: marker.at.x, y: marker.at.y };
  const direction = aimedDirection({ angle: marker.angle || 0 });
  const { intersections, measurePoints } = measureRuler(
    pathHitTester,
    basePoint,
    direction,
    extraLines
  );
  return {
    stale: false,
    isRuler: true,
    grips: [{ point: basePoint }],
    basePoint,
    direction,
    angle: directionAngle(direction, 180),
    intersections,
    measurePoints,
    distance: null,
  };
}

export function measureRuler(pathHitTester, basePoint, direction, extraLines) {
  const intersections = pathHitTester.rayIntersections(
    basePoint,
    direction,
    extraLines
  );
  return { intersections, measurePoints: walkRayIntersections(intersections) };
}

// Curvature marker: curvature and fitted-circle radius at a point. Straights have no curvature, infinite radius, no centre.
function curvatureGeometry(end, path, ribbonData) {
  const anchor = resolveMarkerAnchor(end, { path, ribbonData });
  const signed = anchor.curvature || 0;
  const center =
    signed && anchor.normal
      ? vector.addVectors(
          anchor.point,
          vector.mulVectorScalar(anchor.normal, 1 / signed)
        )
      : null;
  return {
    stale: false,
    isCurvature: true,
    grips: [
      {
        point: anchor.point,
        direction: anchor.normal ? vector.normalizeVector(anchor.normal) : undefined,
      },
    ],
    point: anchor.point,
    curvature: Math.abs(signed),
    radius: signed ? 1 / Math.abs(signed) : Infinity,
    center,
    distance: null,
    angle: null,
  };
}

// Glyph-space angle in degrees, CCW from +x, folded into [0, period): rays 0..360, dimensions 0..180. Null without a direction.
function directionAngle(direction, period) {
  if (!(Math.hypot(direction.x, direction.y) > 1e-9)) {
    return null;
  }
  const degrees = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  const folded = ((degrees % period) + period) % period;
  return folded > period - 1e-9 ? 0 : folded;
}

// Font units, so grip and drawing agree at every zoom.
export const DIMENSION_WITNESS_GAP = 40;

export const AIM_FALLBACK_LENGTH = 60;

// Screen pixels past the arrowhead, along the ray.
export const RAY_AIM_HANDLE_OFFSET = 12;

// Aim handle position, or null for stale or tipless rays. `pixel` is one screen pixel in glyph units.
export function rayAimHandlePoint(geometry, pixel) {
  if (!geometry?.isRay || geometry.stale || !geometry.farPoint) {
    return null;
  }
  const along = vector.subVectors(geometry.farPoint, geometry.anchorPoint);
  const length = Math.hypot(along.x, along.y);
  if (length < 1e-9) {
    return null;
  }
  return vector.addVectors(
    geometry.farPoint,
    vector.mulVectorScalar(along, (RAY_AIM_HANDLE_OFFSET * pixel) / length)
  );
}

// At a corner under 90 degrees the normal points outside the black: aim at the nearest other on-curve instead. Null if nothing to change.
export function aimCollapsedRay(ends, path, pathHitTester) {
  const anchorIndex = ends.findIndex((end) => end.kind !== "cast");
  const castIndex = ends.findIndex((end) => end.kind === "cast");
  const anchor = ends[anchorIndex];
  if (
    anchor?.kind !== "pathSegment" ||
    castIndex < 0 ||
    aimedDirection(ends[castIndex])
  ) {
    return null;
  }
  const resolved = resolveMarkerAnchor(anchor, { path });
  if (resolved.verdict !== "ok" || !resolved.normal) {
    return null;
  }
  if (measureRay(pathHitTester, resolved.point, resolved.normal)) {
    return null;
  }
  const target = nearestOtherOnCurve(path, resolved.point);
  if (!target) {
    return null;
  }
  const next = [...ends];
  next[castIndex] = aimedCast(vector.subVectors(target, resolved.point));
  return aimedRayOnPoint(next, path);
}

// Nearest on-curve, excluding one at the place itself (aiming at it states no direction).
function nearestOtherOnCurve(path, at) {
  let best;
  for (let contourIndex = 0; contourIndex < path.contourInfo.length; contourIndex++) {
    const numPoints = path.getNumPointsOfContour(contourIndex);
    for (let pointIndex = 0; pointIndex < numPoints; pointIndex++) {
      const point = path.getContourPoint(contourIndex, pointIndex);
      if (point.type) {
        continue;
      }
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (distance > ON_PLACE_EPSILON && (!best || distance < best.distance)) {
        best = { distance, point };
      }
    }
  }
  return best?.point;
}

const ON_PLACE_EPSILON = 1e-6;

// A ray along a straight edge cannot be hit-tested: measures the edge until the outline turns, across collinear straights.
// Within 0.01 degrees (aims store two decimals). Null if no straight runs along the ray.
export function measureAlongEdge(path, origin, direction) {
  if (!path) {
    return null;
  }
  const straights = [];
  for (let contourIndex = 0; contourIndex < path.contourInfo.length; contourIndex++) {
    for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
      if (segment.points.length === 2) {
        straights.push(segment.points);
      }
    }
  }
  let reach = 0;
  let farPoint;
  for (let found = true; found;) {
    found = false;
    for (const points of straights) {
      const along = points.map((point) =>
        vector.dotVector(vector.subVectors(point, origin), direction)
      );
      const near = Math.min(...along);
      const far = Math.max(...along);
      if (near > reach + ON_PLACE_EPSILON || far <= reach + ON_PLACE_EPSILON) {
        continue;
      }
      const onLine = points.every((point, i) => {
        const off = Math.abs(
          (point.x - origin.x) * direction.y - (point.y - origin.y) * direction.x
        );
        return off <= ON_PLACE_EPSILON + Math.abs(along[i]) * EDGE_ANGLE_TOLERANCE;
      });
      if (onLine) {
        reach = far;
        // The vertex itself: the ray ends where the outline turns.
        farPoint = points[along.indexOf(far)];
        found = true;
      }
    }
  }
  if (!farPoint) {
    return null;
  }
  const v = vector.subVectors(farPoint, origin);
  return { farPoint: { x: farPoint.x, y: farPoint.y }, distance: Math.hypot(v.x, v.y) };
}

const EDGE_ANGLE_TOLERANCE = Math.tan((0.01 * Math.PI) / 180);
