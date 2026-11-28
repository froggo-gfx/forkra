import { Bezier } from "bezier-js";
import {
  getFontraInternalSection,
  setFontraInternalSection,
} from "./fontra-internal-data.js";
import { FONTRA_INTERNAL_SECTIONS } from "./fontra-internal-schema.js";
import {
  buildRibbonTunniSegments,
  getRibbonContour,
  getRibbonPoint,
} from "./ribbon-model.js";
import { solveCubicBezierCurvature } from "./curvature.js";
import * as vector from "./vector.js";

// Markers store addresses only; distances are derived. Ids are never reused, so copies across sources match.
// Kinds: ray or dimension (by their ends), ruler (at, angle), curvature (one end).

export function markerKind(marker) {
  if (marker.kind === "ruler" || marker.kind === "curvature") {
    return marker.kind;
  }
  return (marker.ends || []).some((end) => end.kind === "cast") ? "ray" : "dimension";
}

export function getMarkerData(layerGlyph) {
  return getFontraInternalSection(layerGlyph, FONTRA_INTERNAL_SECTIONS.MARKERS);
}

export function setMarkerData(layerGlyph, data) {
  setFontraInternalSection(layerGlyph, FONTRA_INTERNAL_SECTIONS.MARKERS, data);
}

export function getMarkers(layerGlyph) {
  return getMarkerData(layerGlyph)?.markers || [];
}

export function getMarkerGroups(layerGlyph) {
  return getMarkerData(layerGlyph)?.groups || [];
}

export function allocateMarkerId(layerGlyph) {
  const data = getMarkerData(layerGlyph) || { markers: [], groups: [] };
  const next = Math.max(data.nextId || 0, highestUsedId(data) + 1);
  setMarkerData(layerGlyph, { ...data, nextId: next + 1 });
  return `marker${next}`;
}

function highestUsedId(data) {
  let highest = -1;
  for (const marker of data.markers || []) {
    const number = parseInt(String(marker.id).replace(/^marker/, ""));
    if (Number.isFinite(number) && number > highest) {
      highest = number;
    }
  }
  return highest;
}

// Signature: each contour's point count and closed flag. It verifies addresses; undoing a structural edit restores it and revives the marker.

export function computeMarkerSignature(path) {
  const counts = [];
  const closed = [];
  for (let i = 0; i < path.contourInfo.length; i++) {
    counts.push(path.getNumPointsOfContour(i));
    closed.push(!!path.contourInfo[i].isClosed);
  }
  return { counts, closed };
}

// The anchor's last position, only for checking the outline is still there.
export function withAnchorPosition(end, path, ribbonData) {
  if (end.kind !== "pathSegment" && end.kind !== "pathPoint") {
    return end;
  }
  const resolved = resolveMarkerAnchor(end, { path, ribbonData });
  if (resolved.verdict !== "ok") {
    return end;
  }
  return { ...end, at: { x: resolved.point.x, y: resolved.point.y } };
}

// Allowed drift from the remembered spot, in font units. Exact subdivision lands far below this.
const REPAIR_TOLERANCE = 0.5;

// 1: address resolves and the outline is unchanged: the anchor rides. 2: the place moved to a new address: rewrite it.
// 3: the place is gone: stale, keeping its spot for repair.
export function resolveMarkerEnd(end, { path, ribbonData, indicesChanged } = {}) {
  if (end?.kind === "free") {
    return { verdict: "stale", end, point: { x: end.x, y: end.y } };
  }
  if (end?.kind !== "pathSegment" && end?.kind !== "pathPoint") {
    const resolved = resolveMarkerAnchor(end, { path, ribbonData });
    return { ...resolved, end };
  }

  const direct = resolveMarkerAnchor(end, { path, ribbonData });

  // With unchanged indices the address wins; preferring the remembered position would pull the marker off the outline.
  if (!indicesChanged) {
    return direct.verdict === "ok" ? { ...direct, end } : { verdict: "stale", end };
  }

  if (!end.at) {
    return direct.verdict === "ok" ? { ...direct, end } : { verdict: "stale", end };
  }

  // A ray anchor is any spot on the outline; a dimension end names a point, gone if deleted even when its position remains on the outline.
  const found =
    end.kind === "pathPoint"
      ? nearestPointOnPath(path, end.at)
      : nearestPlaceOnPath(path, end.at);
  if (found && isSamePlace(found.point, end.at)) {
    const rewritten = { ...end, ...found.address, at: end.at };
    const resolved = resolveMarkerAnchor(rewritten, { path, ribbonData });
    if (resolved.verdict === "ok") {
      return { ...resolved, end: rewritten };
    }
  }
  return { verdict: "stale", end, point: { x: end.at.x, y: end.at.y } };
}

// Per end, since an end names one contour. A changed contour count or a missing contour checks the whole path.
export function markerIndicesChanged(marker, path, end = undefined) {
  const then = marker.signature;
  if (!then?.counts) {
    return true;
  }
  const now = computeMarkerSignature(path);
  if (then.counts.length !== now.counts.length) {
    return true;
  }
  const differs = (i) =>
    now.counts[i] !== then.counts[i] || now.closed[i] !== then.closed[i];
  const contourIndex = end?.contourIndex;
  if (
    endIsPathAnchored(end || {}) &&
    Number.isInteger(contourIndex) &&
    contourIndex >= 0 &&
    contourIndex < now.counts.length
  ) {
    return differs(contourIndex);
  }
  return now.counts.some((count, i) => differs(i));
}

function isSamePlace(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= REPAIR_TOLERANCE;
}

// Nearest outline point to a remembered position, accepted only if it lands on that spot.
function nearestPointOnPath(path, at) {
  if (!path) {
    return undefined;
  }
  let best;
  for (let contourIndex = 0; contourIndex < path.contourInfo.length; contourIndex++) {
    const numPoints = path.getNumPointsOfContour(contourIndex);
    for (let pointIndex = 0; pointIndex < numPoints; pointIndex++) {
      const point = path.getContourPoint(contourIndex, pointIndex);
      const d = Math.hypot(point.x - at.x, point.y - at.y);
      if (!best || d < best.d) {
        best = { d, point, address: { contourIndex, pointIndex } };
      }
    }
  }
  return best;
}

function nearestPlaceOnPath(path, at) {
  if (!path) {
    return undefined;
  }
  let best;
  for (let contourIndex = 0; contourIndex < path.contourInfo.length; contourIndex++) {
    let segmentIndex = 0;
    for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
      const projected = new Bezier(segment.points).project(at);
      if (projected && (!best || projected.d < best.d)) {
        best = {
          d: projected.d,
          point: { x: projected.x, y: projected.y },
          address: { contourIndex, segmentIndex, t: projected.t },
        };
      }
      segmentIndex++;
    }
  }
  return best;
}

// Stale when any end's named place is gone; points inserted elsewhere do not count.
export function markerIsStale(marker, path, ribbonData) {
  if (marker.broken) {
    return true;
  }
  return (marker.ends || []).some(
    (end) =>
      end.kind !== "cast" &&
      resolveMarkerEnd(end, {
        path,
        ribbonData,
        indicesChanged: markerIndicesChanged(marker, path, end),
      }).verdict !== "ok"
  );
}

// Updates remembered positions after an edit; markers with unresolved ends are left. Returns a new list or null.
export function refreshedMarkers(markers, path, ribbonData) {
  let changed = false;
  const signature = computeMarkerSignature(path);
  const refreshed = (markers || []).map((marker) => {
    if (marker.broken) {
      return marker;
    }
    const resolved = marker.ends.map((end) =>
      end.kind === "cast"
        ? null
        : resolveMarkerEnd(end, {
            path,
            ribbonData,
            indicesChanged: markerIndicesChanged(marker, path, end),
          })
    );
    if (resolved.some((anchor) => anchor && anchor.verdict !== "ok")) {
      return marker;
    }
    const ends = marker.ends.map((end, i) =>
      resolved[i] ? withAnchorPosition(resolved[i].end, path, ribbonData) : end
    );
    const next = { ...marker, ends, signature };
    if (sameMarker(next, marker)) {
      return marker;
    }
    changed = true;
    return next;
  });
  return changed ? refreshed : null;
}

function sameMarker(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function endIsPathAnchored(end) {
  return end.kind === "pathSegment" || end.kind === "pathPoint";
}

// 'ok' or 'stale'; unresolvable is stale, never guessed or thrown.

export function resolveMarkerAnchor(end, { path, ribbonData } = {}) {
  switch (end?.kind) {
    case "pathSegment":
      return resolvePathSegment(end, path);
    case "pathPoint":
      return resolvePathPoint(end, path);
    case "ribbonPoint":
      return resolveRibbonPoint(end, ribbonData);
    default:
      return STALE;
  }
}

const STALE = Object.freeze({ verdict: "stale" });

function resolvePathSegment(end, path) {
  const bezier = pathSegmentBezier(path, end.contourIndex, end.segmentIndex);
  if (!bezier) {
    return STALE;
  }
  const side = blackSide(path);
  const normal = normalAt(bezier, end.t);
  return {
    verdict: "ok",
    point: bezier.get(end.t),
    normal: { x: normal.x * side, y: normal.y * side },
    curvature: signedCurvatureAt(bezier, end.t) * side,
  };
}

// 1 when the outer contour (largest control-polygon area) runs counter-clockwise, -1 otherwise.
function blackSide(path) {
  let largest = 0;
  for (let c = 0; c < path.contourInfo.length; c++) {
    const n = path.getNumPointsOfContour(c);
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = path.getContourPoint(c, i);
      const b = path.getContourPoint(c, (i + 1) % n);
      area += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area) > Math.abs(largest)) {
      largest = area;
    }
  }
  return largest < 0 ? -1 : 1;
}

function resolvePathPoint(end, path) {
  if (
    !path ||
    end.contourIndex < 0 ||
    end.contourIndex >= path.contourInfo.length ||
    end.pointIndex < 0 ||
    end.pointIndex >= path.getNumPointsOfContour(end.contourIndex)
  ) {
    return STALE;
  }
  const point = path.getContourPoint(end.contourIndex, end.pointIndex);
  return point ? { verdict: "ok", point } : STALE;
}

function resolveRibbonPoint(end, ribbonData) {
  const bezier = ribbonSegmentBezier(end, ribbonData);
  if (!bezier) {
    return STALE;
  }
  return {
    verdict: "ok",
    point: bezier.get(end.t),
    normal: normalAt(bezier, end.t),
    curvature: signedCurvatureAt(bezier, end.t),
  };
}

function ribbonSegmentBezier(end, ribbonData) {
  const contour = ribbonData ? getRibbonContour(ribbonData, end.contourId) : undefined;
  if (!contour || !getRibbonPoint(ribbonData, end.contourId, end.pointId)) {
    return undefined;
  }
  const segment = buildRibbonTunniSegments(contour).find(
    (segment) => segment.startPointId === end.pointId
  );
  if (!segment) {
    return undefined;
  }
  return new Bezier(
    [segment.startPoint, ...segment.controlPoints, segment.endPoint].map((point) => ({
      x: point.x,
      y: point.y,
    }))
  );
}

// Snaps to the nearest curvature apex within `reach`; unchanged without one.
export function snapToCurvatureApex(end, { path, ribbonData } = {}, cursor, reach) {
  const bezier =
    end?.kind === "pathSegment"
      ? pathSegmentBezier(path, end.contourIndex, end.segmentIndex)
      : end?.kind === "ribbonPoint"
        ? ribbonSegmentBezier(end, ribbonData)
        : undefined;
  if (!bezier || bezier.points.length < 3) {
    return end;
  }
  let best;
  for (const t of curvatureApexes(bezier)) {
    const at = bezier.get(t);
    const distance = Math.hypot(at.x - cursor.x, at.y - cursor.y);
    if (distance <= reach && (!best || distance < best.distance)) {
      best = { t, distance };
    }
  }
  if (!best) {
    return end;
  }
  return withAnchorPosition({ ...end, t: best.t }, path, ribbonData);
}

// Interior curvature peaks: sampled, then golden-section refined. Peaks at the ends belong to the joint.
function curvatureApexes(bezier) {
  const size = (t) => Math.abs(signedCurvatureAt(bezier, t));
  const values = [];
  for (let i = 0; i <= APEX_SAMPLES; i++) {
    values.push(size(i / APEX_SAMPLES));
  }
  const apexes = [];
  for (let i = 1; i < APEX_SAMPLES; i++) {
    if (!(values[i] > values[i - 1] && values[i] >= values[i + 1])) {
      continue;
    }
    let lo = (i - 1) / APEX_SAMPLES;
    let hi = (i + 1) / APEX_SAMPLES;
    for (let step = 0; step < 50; step++) {
      const a = hi - (hi - lo) * GOLDEN;
      const b = lo + (hi - lo) * GOLDEN;
      if (size(a) < size(b)) {
        lo = a;
      } else {
        hi = b;
      }
    }
    apexes.push((lo + hi) / 2);
  }
  return apexes;
}

const APEX_SAMPLES = 64;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

function pathSegmentBezier(path, contourIndex, segmentIndex) {
  if (!path || contourIndex < 0 || contourIndex >= path.contourInfo.length) {
    return undefined;
  }
  let i = 0;
  for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
    if (i++ === segmentIndex) {
      return new Bezier(segment.points);
    }
  }
  return undefined;
}

// Cast end angle in degrees, in glyph space (the normal is meaningless at corners). No angle: plain ray.
export function aimedCast(direction) {
  const degrees = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  return { kind: "cast", angle: Math.round(degrees * 100) / 100 };
}

export function aimedDirection(castEnd) {
  if (typeof castEnd?.angle !== "number") {
    return null;
  }
  const radians = (castEnd.angle * Math.PI) / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
}

// Signed so the circle centre is at point + normal / curvature. Magnitude as SpeedPunk's solveCubicBezierCurvature.
function signedCurvatureAt(bezier, t) {
  if (bezier.points.length < 3) {
    return 0;
  }
  const d1 = bezier.derivative(t);
  const d2 = bezier.dderivative(t);
  const size = solveCubicBezierCurvature([d1.x, d1.y], [d2.x, d2.y]);
  return Math.sign(d1.x * d2.y - d1.y * d2.x) * size;
}

function normalAt(bezier, t) {
  const derivative = bezier.derivative(t);
  return vector.normalizeVector({ x: -derivative.y, y: derivative.x });
}

// Nearest centerline place (not hit-testable as outline). Uses stable ids, so it never needs repair.
export function nearestPlaceOnRibbon(ribbonData, at) {
  let best;
  for (const contour of ribbonData?.contours || []) {
    for (const segment of buildRibbonTunniSegments(contour)) {
      const points = [segment.startPoint, ...segment.controlPoints, segment.endPoint];
      if (points.some((point) => !point)) {
        continue;
      }
      const projected = new Bezier(
        points.map((point) => ({ x: point.x, y: point.y }))
      ).project(at);
      if (!projected || (best && projected.d >= best.distance)) {
        continue;
      }
      best = {
        distance: projected.d,
        point: { x: projected.x, y: projected.y },
        end: {
          kind: "ribbonPoint",
          contourId: contour.id,
          pointId: segment.startPointId,
          t: projected.t,
        },
      };
    }
  }
  return best;
}

export function nearestOnCurvePoint(path, at) {
  if (!path) {
    return undefined;
  }
  let best;
  for (let contourIndex = 0; contourIndex < path.contourInfo.length; contourIndex++) {
    const numPoints = path.getNumPointsOfContour(contourIndex);
    for (let pointIndex = 0; pointIndex < numPoints; pointIndex++) {
      const point = path.getContourPoint(contourIndex, pointIndex);
      if (point.type) {
        continue;
      }
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (!best || distance < best.distance) {
        best = { distance, point, contourIndex, pointIndex };
      }
    }
  }
  return best;
}

// Addressed as the start of the leaving segment, exactly.
export function nearestOnCurvePlace(path, at) {
  const found = nearestOnCurvePoint(path, at);
  if (!found) {
    return undefined;
  }
  const end = placeOfOnCurvePoint(path, found.contourIndex, found.pointIndex);
  if (!end) {
    return undefined;
  }
  return {
    distance: found.distance,
    point: { x: found.point.x, y: found.point.y },
    end,
  };
}

// Start of the leaving segment, or the end of the arriving one at an open contour's last point.
function placeOfOnCurvePoint(path, contourIndex, contourPointIndex) {
  // Path-wide indices.
  const pointIndex = path.getAbsolutePointIndex(contourIndex, contourPointIndex);
  const segments = [...path.iterContourDecomposedSegments(contourIndex)];
  let segmentIndex = segments.findIndex(
    (segment) => segment.pointIndices[0] === pointIndex
  );
  let t = 0;
  if (segmentIndex < 0) {
    segmentIndex = segments.findIndex(
      (segment) => segment.pointIndices.at(-1) === pointIndex
    );
    t = 1;
  }
  if (segmentIndex < 0) {
    return undefined;
  }
  return withAnchorPosition(
    { kind: "pathSegment", contourIndex, segmentIndex, t },
    path
  );
}

// Aimed rays at a segment end are addressed as that point; plain rays stay on the segment (a point has no normal).
export function aimedRayOnPoint(ends, path) {
  const anchorIndex = ends.findIndex((end) => end.kind !== "cast");
  const cast = ends.find((end) => end.kind === "cast");
  const anchor = ends[anchorIndex];
  if (
    !aimedDirection(cast) ||
    anchor?.kind !== "pathSegment" ||
    (anchor.t !== 0 && anchor.t !== 1)
  ) {
    return ends;
  }
  const segment = [...path.iterContourDecomposedSegments(anchor.contourIndex)][
    anchor.segmentIndex
  ];
  if (!segment) {
    return ends;
  }
  const absolute =
    anchor.t === 0 ? segment.pointIndices[0] : segment.pointIndices.at(-1);
  const [contourIndex, pointIndex] = path.getContourAndPointIndex(absolute);
  const next = [...ends];
  next[anchorIndex] = withAnchorPosition(
    { kind: "pathPoint", contourIndex, pointIndex },
    path
  );
  return next;
}

// Ctrl-click: removes the aim and moves a ray on a point back onto its leaving segment. Null if not aimed.
export function unaimedRay(ends, path) {
  const castIndex = ends.findIndex((end) => end.kind === "cast");
  if (castIndex < 0 || !aimedDirection(ends[castIndex])) {
    return null;
  }
  const next = ends.map((end) => {
    if (end.kind === "cast") {
      return { kind: "cast" };
    }
    if (end.kind === "pathPoint") {
      return placeOfOnCurvePoint(path, end.contourIndex, end.pointIndex) || end;
    }
    return end;
  });
  return next;
}

// Canvas label number: one run across all ribbon contours, from 0. Null if gone.
export function ribbonPointNumber(ribbonData, contourId, pointId) {
  let number = 0;
  for (const contour of ribbonData?.contours || []) {
    const points = contour.points || [];
    if (contour.id === contourId) {
      const index = points.findIndex((point) => point.id === pointId);
      return index < 0 ? null : number + index;
    }
    number += points.length;
  }
  return null;
}
