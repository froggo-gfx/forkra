// Read-only selection aggregation for the ribbon panel; edits go through ribbon-panel-edits.js.

import {
  SERIF_HALF_FIELDS,
  getRibbonHandleOffset,
  getEffectiveEdgePointHalfWidth,
  getRibbonPointHalfWidth,
  getRibbonEdgePointAddress,
  getRibbonEdgePointSidesForPoint,
  getRibbonEdgePointTieGroup,
  getTerminalPresetFields,
  captureSerifPreset,
  RIBBON_LOCK_KINDS,
  isRibbonSideLocked,
  bulbRoleOfSide,
  parseEditableGeneratedHandleKey,
  parseEditableGeneratedPointKey,
  parseRibbonEdgePointKey,
} from "@fontra/core/ribbon-model.js";
import { getRibbonCornerDistances } from "@fontra/core/ribbon-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import { getRibbonPointAddress, parseRibbonPointKey } from "./ribbon-editing.js";

function resolvePointAddress(ribbonData, contourId, pointId) {
  return getRibbonPointAddress(ribbonData, Number(contourId), Number(pointId));
}

// Ribbon points, edge points, generated points and contours; edits use stable ids, indices are display only.
export function collectRibbonPanelSelection({ selection, ribbonData }) {
  const result = {
    points: [],
    edgePoints: [],
    generatedPoints: [],
    generatedHandles: [],
    contours: [],
  };
  if (!ribbonData) {
    return result;
  }
  const parsed = parseSelection([...(selection || [])]);
  const seenContours = new Set();

  const noteContour = (address) => {
    if (address && !seenContours.has(address.contour.id)) {
      seenContours.add(address.contour.id);
      result.contours.push({
        contourId: address.contour.id,
        contour: address.contour,
        contourIndex: address.contourIndex,
      });
    }
  };

  for (const item of parsed.ribbonPoint || []) {
    const { contourId, pointId } = parseRibbonPointKey(item);
    const address = resolvePointAddress(ribbonData, contourId, pointId);
    if (!address) continue;
    result.points.push({
      contourId: address.contour.id,
      pointId: address.point.id,
      contour: address.contour,
      contourIndex: address.contourIndex,
      point: address.point,
      pointIndex: address.pointIndex,
    });
    noteContour(address);
  }

  for (const item of parsed.ribbonEdgePoint || []) {
    const { contourId, pointId, side } = parseRibbonEdgePointKey(
      `ribbonEdgePoint/${item}`
    );
    const address = getRibbonEdgePointAddress(ribbonData, contourId, pointId, side);
    if (!address) continue;
    result.edgePoints.push({
      contourId: address.contour.id,
      pointId: address.point.id,
      side,
      contour: address.contour,
      contourIndex: address.contourIndex,
      point: address.point,
      pointIndex: address.pointIndex,
    });
    noteContour(address);
  }

  for (const item of parsed.editableGeneratedPoint || []) {
    let parsedKey;
    try {
      parsedKey = parseEditableGeneratedPointKey(`editableGeneratedPoint/${item}`);
    } catch {
      continue;
    }
    const address = resolvePointAddress(
      ribbonData,
      parsedKey.contourId,
      parsedKey.pointId
    );
    if (!address) continue;
    result.generatedPoints.push({
      contourId: address.contour.id,
      pointId: address.point.id,
      side: parsedKey.side,
      contour: address.contour,
      point: address.point,
      pointIndex: address.pointIndex,
    });
    noteContour(address);
  }

  for (const item of parsed.editableGeneratedHandle || []) {
    let parsedKey;
    try {
      parsedKey = parseEditableGeneratedHandleKey(`editableGeneratedHandle/${item}`);
    } catch {
      continue;
    }
    const address = resolvePointAddress(
      ribbonData,
      parsedKey.contourId,
      parsedKey.pointId
    );
    if (!address) continue;
    result.generatedHandles.push({
      contourId: address.contour.id,
      pointId: address.point.id,
      side: parsedKey.side,
      role: parsedKey.role,
      contour: address.contour,
      point: address.point,
      pointIndex: address.pointIndex,
    });
    noteContour(address);
  }

  return result;
}

// The handle after an on-curve is its 'out'; otherwise it is the next on-curve's 'in'.
function anchorOnCurveEntry(entry) {
  if (!entry.point?.type) {
    return entry;
  }
  const points = entry.contour?.points || [];
  const n = points.length;
  const closed = entry.contour?.closed === true;
  const at = (index) => {
    if (closed) {
      return points[((index % n) + n) % n];
    }
    return index >= 0 && index < n ? points[index] : null;
  };
  const indexAt = (index) => (closed ? ((index % n) + n) % n : index);
  const prev = at(entry.pointIndex - 1);
  let anchorIndex = null;
  if (prev && !prev.type) {
    anchorIndex = indexAt(entry.pointIndex - 1);
  } else {
    for (let step = 1; step < n; step++) {
      const candidate = at(entry.pointIndex + step);
      if (!candidate) {
        break;
      }
      if (!candidate.type) {
        anchorIndex = indexAt(entry.pointIndex + step);
        break;
      }
    }
  }
  if (anchorIndex === null) {
    return null;
  }
  return {
    contourId: entry.contourId,
    pointId: points[anchorIndex].id,
    contour: entry.contour,
    point: points[anchorIndex],
    pointIndex: anchorIndex,
  };
}

export function collectWidthEditPoints(panelSelection) {
  const byKey = new Map();
  const add = (entry) => {
    if (!entry) {
      return;
    }
    const key = `${entry.contourId}/${entry.pointId}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        contourId: entry.contourId,
        pointId: entry.pointId,
        contour: entry.contour,
        point: entry.point,
        pointIndex: entry.pointIndex,
      });
    }
  };
  for (const entry of panelSelection.points) add(anchorOnCurveEntry(entry));
  for (const entry of panelSelection.edgePoints) add(entry);
  for (const entry of panelSelection.generatedPoints) add(anchorOnCurveEntry(entry));
  for (const entry of panelSelection.generatedHandles) {
    add(anchorOnCurveEntry(entry));
  }
  return [...byKey.values()];
}

// { value, mixed } (first value when mixed); `disabled` when empty.
function reduceValues(values, { tolerance = 0 } = {}) {
  if (!values.length) {
    return { value: null, mixed: false, disabled: true, placeholder: null };
  }
  const first = values[0];
  const mixed = values.some((value) =>
    typeof value === "number" && typeof first === "number"
      ? Math.abs(value - first) > tolerance
      : value !== first
  );
  return {
    value: mixed ? null : first,
    mixed,
    disabled: false,
    placeholder: mixed ? "mixed" : null,
  };
}

function pointDefaultWidth(entry) {
  return entry.contour?.defaultWidth;
}

// Shows drawn widths: tied edge points show the group value.
function effectiveHalfWidths(entry) {
  return {
    left: getEffectiveEdgePointHalfWidth(entry.contour, entry.point, "left"),
    right: getEffectiveEdgePointHalfWidth(entry.contour, entry.point, "right"),
  };
}

export function summarizeRibbonPointWidths(selectedPoints) {
  const halves = selectedPoints.map(effectiveHalfWidths);
  const left = reduceValues(halves.map((half) => half.left));
  const right = reduceValues(halves.map((half) => half.right));
  const total = reduceValues(halves.map((half) => half.left + half.right));
  const distribution = reduceValues(
    halves.map((half) => {
      const sum = half.left + half.right;
      return sum > 0 ? ((half.left - half.right) / sum) * 100 : 0;
    })
  );
  const linked = reduceValues(
    selectedPoints.map((entry) => entry.point?.width?.linked !== false)
  );
  // Only points with a straight to tie across answer; with none the toggle greys.
  const tieable = selectedPoints.filter((entry) =>
    getRibbonEdgePointTieGroup(entry.contour, entry.point)
  );
  const tied = {
    ...reduceValues(tieable.map((entry) => entry.point?.width?.tied !== false)),
    canTie: tieable.length > 0,
  };
  // Single-sided: per-side values describe nothing visible; greyed, not hidden, since they return when double-sided.
  const singleSided =
    selectedPoints.length > 0 &&
    selectedPoints.every(
      (entry) =>
        entry.contour?.singleSided === "left" || entry.contour?.singleSided === "right"
    );
  return { left, right, total, distribution, linked, tied, singleSided };
}

// -100..100: negative favours right. Matches setRibbonPointWidthDistribution.
export function pointDistribution(point, defaultWidth) {
  const left = getRibbonPointHalfWidth(point, defaultWidth, "left");
  const right = getRibbonPointHalfWidth(point, defaultWidth, "right");
  const total = left + right;
  if (total <= 0) {
    return 0;
  }
  return ((left - right) / total) * 100;
}

// Width preset from a selection (total and projection), or null. Terminal shape null when endpoints disagree; unstored fields use their fallback.
export function captureSelectionTerminalShape(panelSelection, type, fallbacks) {
  const points = panelSelection ? collectWidthEditPoints(panelSelection) : [];
  if (!points.length) {
    return null;
  }
  if (type === "serif") {
    const captured = points.map((entry) => captureSerifPreset(entry.point));
    const first = JSON.stringify(captured[0]);
    return captured.every((preset) => JSON.stringify(preset) === first)
      ? captured[0]
      : null;
  }
  const fields = getTerminalPresetFields(type);
  if (!fields) {
    return null;
  }
  const shape = {};
  for (const field of fields) {
    const values = new Set(
      points.map((entry) => entry.point[field] ?? fallbacks?.[field])
    );
    if (values.size !== 1) {
      return null;
    }
    [shape[field]] = values;
  }
  return shape;
}

export function captureSelectionTerminalPreset(panelSelection, fallbacks) {
  const points = panelSelection ? collectWidthEditPoints(panelSelection) : [];
  const style = summarizeRibbonCapStyleSelection(points);
  const type = style.canEdit && !style.mixed ? style.value : null;
  if (!type || !getTerminalPresetFields(type)) {
    return null;
  }
  const shape = captureSelectionTerminalShape(panelSelection, type, fallbacks);
  return shape ? { type, shape } : null;
}

export function captureSelectionWidthPreset(panelSelection) {
  const points = collectWidthEditPoints(panelSelection);
  const contours = panelSelection?.contours || [];
  if (!points.length || !contours.length) {
    return null;
  }
  const total = summarizeRibbonPointWidths(points).total;
  const projection = summarizeRibbonContourSelection(contours).singleSided;
  if (total.mixed || total.value == null || projection.mixed) {
    return null;
  }
  return { width: total.value, side: projection.value ?? "both" };
}

export function summarizeRibbonContourSelection(contours) {
  return {
    singleSided: reduceValues(
      contours.map((entry) => entry.contour.singleSided ?? null)
    ),
    defaultWidth: reduceValues(contours.map((entry) => entry.contour.defaultWidth)),
  };
}

export function ribbonContourEndpointIndices(contour) {
  if (!contour || contour.closed) {
    return null;
  }
  let first = -1;
  let last = -1;
  const points = contour.points || [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      if (first < 0) {
        first = i;
      }
      last = i;
    }
  }
  return first < 0 ? null : { first, last };
}

// Only when all selected points are open endpoints. Falls back point, contour, 'butt'.
function isSerifEnd(entry) {
  const endpoints = entry.contour ? ribbonContourEndpointIndices(entry.contour) : null;
  return (
    !!endpoints &&
    (entry.pointIndex === endpoints.first || entry.pointIndex === endpoints.last) &&
    (entry.point.capStyle ?? entry.contour.capStyle) === "serif"
  );
}

export function summarizeRibbonCapStyleSelection(selectedPoints) {
  if (!selectedPoints.length) {
    return { canEdit: false, mixed: false, value: null };
  }
  const styles = [];
  for (const entry of selectedPoints) {
    const endpoints = ribbonContourEndpointIndices(entry.contour);
    if (
      !endpoints ||
      (entry.pointIndex !== endpoints.first && entry.pointIndex !== endpoints.last)
    ) {
      return { canEdit: false, mixed: false, value: null };
    }
    styles.push(entry.point.capStyle ?? entry.contour.capStyle ?? "butt");
  }
  const reduced = reduceValues(styles);
  return { canEdit: true, mixed: reduced.mixed, value: reduced.value };
}

export function summarizeRibbonEdgePointAngleLockSelection(selectedPoints) {
  // Not offered at serif ends.
  selectedPoints = selectedPoints.filter((entry) => !isSerifEnd(entry));
  if (!selectedPoints.length) {
    return { canEdit: false, mixed: false, value: null, mode: {} };
  }
  const reduced = reduceValues(
    selectedPoints.map((entry) => entry.point.edgePointAngleLock ?? null)
  );
  // Offered only when a selected point has a lock.
  const locked = selectedPoints.filter((entry) => entry.point.edgePointAngleLock);
  const mode = reduceValues(
    locked.map((entry) => entry.point.edgePointAngleLockMode ?? "stroke")
  );
  return {
    canEdit: true,
    mixed: reduced.mixed,
    value: reduced.value,
    mode: { canEdit: locked.length > 0, mixed: mode.mixed, value: mode.value },
  };
}

export function summarizeRibbonCapSelection(selectedPoints) {
  return {
    capStyle: reduceValues(selectedPoints.map((entry) => entry.point.capStyle ?? null)),
    capRadiusRatio: reduceValues(
      selectedPoints.map((entry) => entry.point.capRadiusRatio ?? null)
    ),
    capTension: reduceValues(
      selectedPoints.map((entry) => entry.point.capTension ?? null)
    ),
    capAngle: reduceValues(selectedPoints.map((entry) => entry.point.capAngle ?? null)),
    capDistance: reduceValues(
      selectedPoints.map((entry) => entry.point.capDistance ?? null)
    ),
    capBallRatio: reduceValues(
      selectedPoints.map((entry) => entry.point.capBallRatio ?? null)
    ),
    capBallShape: reduceValues(
      selectedPoints.map((entry) => entry.point.capBallShape ?? null)
    ),
    capBallEasing: reduceValues(
      selectedPoints.map((entry) => entry.point.capBallEasing ?? null)
    ),
    capBallEaseCurvature: reduceValues(
      selectedPoints.map((entry) => entry.point.capBallEaseCurvature ?? null)
    ),
    capBallSide: reduceValues(
      selectedPoints.map((entry) => entry.point.capBallSide ?? null)
    ),
  };
}

// Like cap style: open endpoints only.
export function summarizeRibbonSerifSelection(selectedPoints) {
  const half = (side) => {
    const summary = {};
    for (const field of SERIF_HALF_FIELDS) {
      summary[field] = reduceValues(
        selectedPoints.map((entry) => entry.point.serif?.[side]?.[field] ?? null)
      );
    }
    return summary;
  };
  const terminal = (field, fallback = null) =>
    reduceValues(selectedPoints.map((entry) => entry.point.serif?.[field] ?? fallback));
  return {
    left: half("left"),
    right: half("right"),
    sides: reduceValues(
      selectedPoints.map((entry) => entry.point.serif?.sides ?? "both")
    ),
    links: Object.fromEntries(
      SERIF_HALF_FIELDS.map((field) => [
        field,
        reduceValues(
          selectedPoints.map((entry) => entry.point.serif?.links?.[field] !== false)
        ),
      ])
    ),
    axisMode: terminal("axisMode", "perpendicular"),
    axisAngle: terminal("axisAngle", 0),
    // Zero tilt reads neutral.
    axisTilt: terminal("axisTilt", 0),
    undersideCup: terminal("undersideCup"),
    undersideCupTension: terminal("undersideCupTension"),
    // Zero balance is the midpoint between tips.
    undersideCupBalance: terminal("undersideCupBalance", 0),
  };
}

// Only when every selected point is a non-smooth, non-endpoint on-curve.
export function summarizeRibbonCornerSelection(selectedPoints) {
  let canEdit = selectedPoints.length > 0;
  for (const entry of selectedPoints) {
    if (entry.point.smooth) {
      canEdit = false;
      break;
    }
    if (!entry.contour.closed) {
      const endpoints = ribbonContourEndpointIndices(entry.contour);
      if (
        !endpoints ||
        entry.pointIndex === endpoints.first ||
        entry.pointIndex === endpoints.last
      ) {
        canEdit = false;
        break;
      }
    }
  }
  const sideValue = (side, field) =>
    reduceValues(
      selectedPoints.map((entry) => entry.point.corner?.[side]?.[field] ?? null)
    );
  // The side's drawn distance (from the centerline when linked).
  const sideDistance = (side) =>
    reduceValues(
      selectedPoints.map(
        (entry) => getRibbonCornerDistances(entry.contour, entry.point)[side]
      )
    );
  return {
    canEdit,
    linked: reduceValues(
      selectedPoints.map((entry) => entry.point.corner?.linked !== false)
    ),
    distribution: reduceValues(
      selectedPoints.map((entry) => entry.point.corner?.distribution ?? 0)
    ),
    left: {
      distance: sideDistance("left"),
      curvature: sideValue("left", "curvature"),
    },
    right: {
      distance: sideDistance("right"),
      curvature: sideValue("right", "curvature"),
    },
  };
}

// Edge points to act on: explicit selection as is; otherwise both edge points of each owning on-curve. `derived` marks the latter.
export function collectEdgePointEditTargets(panelSelection) {
  if (panelSelection?.edgePoints?.length) {
    return { edgePoints: panelSelection.edgePoints, derived: false };
  }
  const edgePoints = [];
  const seen = new Set();
  for (const entry of collectWidthEditPoints(panelSelection)) {
    for (const side of getRibbonEdgePointSidesForPoint(entry.contour, entry.point)) {
      const key = `${entry.contourId}/${entry.pointId}/${side}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      edgePoints.push({ ...entry, side });
    }
  }
  return { edgePoints, derived: true };
}

// A single selected generated handle with nothing else: the only unambiguous handle reset.
export function singleGeneratedHandleTarget(panelSelection) {
  if (panelSelection?.generatedHandles?.length !== 1) {
    return null;
  }
  // Bulb handles have no side to reset.
  if (bulbRoleOfSide(panelSelection.generatedHandles[0].side)) {
    return null;
  }
  if (
    panelSelection.points.length ||
    panelSelection.edgePoints.length ||
    panelSelection.generatedPoints.length
  ) {
    return null;
  }
  return panelSelection.generatedHandles[0];
}

export function summarizeRibbonEdgePointSelection(selectedEdgePoints) {
  return {
    locked: Object.fromEntries(
      RIBBON_LOCK_KINDS.map((kind) => [
        kind,
        reduceValues(
          selectedEdgePoints.map((entry) =>
            isRibbonSideLocked(entry.point, entry.side, kind)
          )
        ),
      ])
    ),
    detached: reduceValues(
      selectedEdgePoints.map(
        (entry) =>
          getRibbonHandleOffset(entry.point, entry.side, "in").detached === true ||
          getRibbonHandleOffset(entry.point, entry.side, "out").detached === true
      )
    ),
  };
}

// Exact width objects keyed by contourId/pointId for apply/revert.
export function capturePointWidthSnapshot(selectedPoints) {
  const snapshot = new Map();
  for (const entry of selectedPoints) {
    const width = entry.point?.width;
    snapshot.set(`${entry.contourId}/${entry.pointId}`, {
      left: getRibbonPointHalfWidth(entry.point, pointDefaultWidth(entry), "left"),
      right: getRibbonPointHalfWidth(entry.point, pointDefaultWidth(entry), "right"),
      linked: width?.linked !== false,
    });
  }
  return snapshot;
}

export function applyPointWidthSnapshot(point, snapshot) {
  if (!snapshot) {
    return;
  }
  point.width = {
    left: Math.max(0, snapshot.left),
    right: Math.max(0, snapshot.right),
    linked: snapshot.linked !== false,
  };
}

// Compact signature of the rendered state, to skip rebuilds.
export function makeRibbonPanelStateSignature({
  glyphName,
  editingLayerNames,
  selection,
  sourceDefaultsSignature,
  panelSelection,
}) {
  const parts = [
    `g:${glyphName || ""}`,
    `L:${(editingLayerNames || []).join(",")}`,
    `s:${[...(selection || [])].sort().join(",")}`,
    `d:${sourceDefaultsSignature || ""}`,
  ];
  if (panelSelection) {
    for (const entry of collectWidthEditPoints(panelSelection)) {
      parts.push(
        // Tracks `locked` for outside lock changes; not handle offsets, which change every drag frame.
        `p:${entry.contourId}/${entry.pointId}:${JSON.stringify(entry.point.width)}:${JSON.stringify(entry.point.nudge)}:${JSON.stringify(entry.point.locked)}:${entry.point.capStyle}:${entry.point.capRadiusRatio}:${entry.point.capTension}:${entry.point.capAngle}:${entry.point.capDistance}:${entry.point.capBallRatio}:${entry.point.capBallShape}:${entry.point.capBallEasing}:${entry.point.capBallEaseCurvature}:${entry.point.capBallSide}:${entry.point.corner?.linked}:${JSON.stringify(entry.point.serif)}`
      );
    }
    for (const entry of panelSelection.contours) {
      parts.push(
        `c:${entry.contourId}:${entry.contour.singleSided}:${entry.contour.defaultWidth}`
      );
    }
  }
  return parts.join("|");
}
