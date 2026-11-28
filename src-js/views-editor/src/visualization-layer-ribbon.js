import { applicationSettingsController } from "@fontra/core/application-settings.js";
import {
  drawCubicHandleLabelPair,
  registerLabelArm,
  registerLabelContours,
} from "@fontra/core/distance-angle.js";
import {
  buildGeneratedTunniSegments,
  buildRibbonTunniSegments,
  calculateGeneratedOnCurveGizmoPoint,
  calculateRibbonTrueTunniPoint,
  calculateRibbonTunniPoint,
  formatGeneratedCurvature,
  generatedSegmentHandleAxes,
  getGeneratedSegmentCurvature,
  getRibbonData,
  getRibbonHandleOffset,
  getRibbonPointNudge,
  getRibbonEdgePointEndpoints,
  isRibbonSideLocked,
  isRibbonSideLockedAtAll,
  findGeneratedPathAddress,
  parseEditableGeneratedHandleKey,
  makeEditableGeneratedHandleKey,
  makeEditableGeneratedPointKey,
  makeRibbonEdgePointKey,
  segmentToTunniPoints,
} from "@fontra/core/ribbon-model.js";
import {
  calculateCurvatureGizmoAxis,
  calculateCurvatureGizmoPoint,
} from "@fontra/core/tunni-calculations.js";
import { parseSelection } from "@fontra/core/utils.ts";

import {
  generatedTunniSegmentId,
  isTunniControlLive,
  ribbonTunniSegmentId,
  TUNNI_SETTINGS,
  tunniGizmoKey,
  tunniLabelAlpha,
} from "./tunni-gizmos.js";
import {
  drawDiamondNode,
  drawGizmoLabel,
  drawTunniTensionLabel,
  fillRoundNode,
  glyphSelector,
  registerVisualizationLayerDefinition,
  strokeLine,
  TUNNI_GIZMO_COLORS,
  TUNNI_GIZMO_COLORS_DARK,
  TUNNI_LABEL_COLOR,
} from "./visualization-layer-definitions.js";
import { drawGizmo } from "./gizmo.js";

// Ribbon and path from the same glyph: provenance indexes into the generated path.
function getRibbonLayerGlyph(positionedGlyph, model) {
  const editLayerName =
    model.sceneSettings?.editLayerName || positionedGlyph.glyph?.layerName;
  const layerGlyph =
    editLayerName && positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph;
  return layerGlyph || positionedGlyph.glyph;
}

function getRibbonDataFromGlyph(positionedGlyph, model) {
  return getRibbonData(getRibbonLayerGlyph(positionedGlyph, model));
}

function getOnCurvePointIndices(contour) {
  const indices = [];
  for (let i = 0; i < contour.points.length; i++) {
    if (!contour.points[i].type) {
      indices.push(i);
    }
  }
  return indices;
}

function ribbonContourToPath2d(contour) {
  const path = new Path2D();
  const points = contour.points || [];
  const onCurveIndices = getOnCurvePointIndices(contour);
  if (!onCurveIndices.length) {
    return path;
  }

  const firstIndex = onCurveIndices[0];
  path.moveTo(points[firstIndex].x, points[firstIndex].y);

  let i = firstIndex + 1;
  const limit = contour.closed ? firstIndex + points.length + 1 : points.length;
  while (i < limit) {
    const point = points[i % points.length];
    if (!point.type) {
      path.lineTo(point.x, point.y);
      i += 1;
      continue;
    }

    // Open contours must not wrap, or malformed trailing off-curves draw a phantom segment.
    const next = contour.closed ? points[(i + 1) % points.length] : points[i + 1];
    const afterNext = contour.closed ? points[(i + 2) % points.length] : points[i + 2];
    if (
      point.type === "cubic" &&
      next?.type === "cubic" &&
      afterNext &&
      !afterNext.type
    ) {
      path.bezierCurveTo(point.x, point.y, next.x, next.y, afterNext.x, afterNext.y);
      i += 3;
      continue;
    }
    if ((point.type === "quad" || point.type === "cubic") && next && !next.type) {
      path.quadraticCurveTo(point.x, point.y, next.x, next.y);
      i += 2;
      continue;
    }
    i += 1;
  }

  if (contour.closed) {
    path.closePath();
  }
  return path;
}

// Lock marks lie along the freedom they remove: width across the edge point, slide along it, handle as an arc. Unlocked ends get no marks.
function drawSideLockMarks(context, parameters, sourcePoint, edgePointEnd, side) {
  // Width moves along the edge point direction; slide runs across. Collapsed sides have no direction: arc only.
  const dx = edgePointEnd.x - sourcePoint.x;
  const dy = edgePointEnd.y - sourcePoint.y;
  const length = Math.hypot(dx, dy);
  const along = length > 1e-9 ? { x: dx / length, y: dy / length } : null;
  const across = along ? { x: -along.y, y: along.x } : null;
  const gap = parameters.lockMarkGap;
  const half = parameters.lockMarkLength / 2;

  const tick = (direction, offset) => {
    if (!direction) {
      return;
    }
    const cx = edgePointEnd.x + offset.x * gap;
    const cy = edgePointEnd.y + offset.y * gap;
    strokeLine(
      context,
      cx - direction.x * half,
      cy - direction.y * half,
      cx + direction.x * half,
      cy + direction.y * half
    );
  };

  if (isRibbonSideLocked(sourcePoint, side, "width") && along) {
    tick(along, across);
  }
  if (isRibbonSideLocked(sourcePoint, side, "slide") && across) {
    tick(across, { x: -across.x, y: -across.y });
  }
  if (isRibbonSideLocked(sourcePoint, side, "handles")) {
    context.beginPath();
    context.arc(
      edgePointEnd.x,
      edgePointEnd.y,
      parameters.lockArcRadius,
      0.15 * Math.PI,
      0.85 * Math.PI
    );
    context.stroke();
  }
}

// The EdgePoints opacity fades edge point lines and points together; false when fully faded.
function applyEdgePointsOpacity(context) {
  const percent = applicationSettingsController.model.ribbonEdgePointsOpacity ?? 100;
  const opacity = Math.min(1, Math.max(0, percent / 100));
  context.globalAlpha *= opacity;
  return opacity > 0;
}

// Circle, or a diamond for a slid end; diamonds are 10% bigger to read alike. `inset` grows thicker rings inward.
function drawEdgePointEnd(context, point, size, slid, inset = 0) {
  // A diamond's tip moves sqrt(2) times as far as its sides.
  const half = (slid ? size * 1.1 : size) / 2 - inset * (slid ? Math.SQRT2 : 1);
  context.beginPath();
  if (slid) {
    context.moveTo(point.x, point.y - half);
    context.lineTo(point.x + half, point.y);
    context.lineTo(point.x, point.y + half);
    context.lineTo(point.x - half, point.y);
    context.closePath();
  } else {
    context.arc(point.x, point.y, half, 0, 2 * Math.PI);
  }
  context.fill();
  context.stroke();
}

function segmentChord(segment) {
  const points = segmentToTunniPoints(segment);
  return points ? [points[0], points[points.length - 1]] : null;
}

function getEdgePointPoints(contour, pointIndex, outline) {
  const point = contour.points[pointIndex];
  const activeSingleSide =
    contour.singleSided === "left" || contour.singleSided === "right"
      ? contour.singleSided
      : null;
  const { left, right } = getRibbonEdgePointEndpoints(contour, point, outline);
  return {
    center: point,
    left,
    unlockedLeft:
      activeSingleSide === "right" ? false : !isRibbonSideLockedAtAll(point, "left"),
    right,
    unlockedRight:
      activeSingleSide === "left" ? false : !isRibbonSideLockedAtAll(point, "right"),
  };
}

function getRibbonEdgePointSelectionSets(model) {
  return {
    selected: new Set(
      (parseSelection(model.selection).ribbonEdgePoint || []).map(
        (item) => `ribbonEdgePoint/${item}`
      )
    ),
    hovered: new Set(
      (parseSelection(model.hoverSelection).ribbonEdgePoint || []).map(
        (item) => `ribbonEdgePoint/${item}`
      )
    ),
  };
}

function getEditableGeneratedSelectionSets(model) {
  return {
    selectedPoints: new Set(
      (parseSelection(model.selection).editableGeneratedPoint || []).map(
        (item) => `editableGeneratedPoint/${item}`
      )
    ),
    hoveredPoints: new Set(
      (parseSelection(model.hoverSelection).editableGeneratedPoint || []).map(
        (item) => `editableGeneratedPoint/${item}`
      )
    ),
    selectedHandles: new Set(
      (parseSelection(model.selection).editableGeneratedHandle || []).map(
        (item) => `editableGeneratedHandle/${item}`
      )
    ),
    hoveredHandles: new Set(
      (parseSelection(model.hoverSelection).editableGeneratedHandle || []).map(
        (item) => `editableGeneratedHandle/${item}`
      )
    ),
  };
}

function getRibbonPointSelectionSets(model) {
  return {
    selected: new Set(parseSelection(model.selection).ribbonPoint || []),
    hovered: new Set(parseSelection(model.hoverSelection).ribbonPoint || []),
  };
}

function strokeRoundNode(context, point, size) {
  context.beginPath();
  context.arc(point.x, point.y, size / 2, 0, 2 * Math.PI);
  context.stroke();
}

function strokeSquareNode(context, point, size) {
  context.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
}

function fillSquareNode(context, point, size) {
  context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
}

function forEachRibbonContour(positionedGlyph, model, callback) {
  const layerGlyph = getRibbonLayerGlyph(positionedGlyph, model);
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData?.contours?.length) {
    return;
  }
  // So corner ends are read from the outline itself.
  const outline = layerGlyph?.path ? { ribbonData, path: layerGlyph.path } : null;
  for (const contour of ribbonData.contours) {
    if (contour.points?.length) {
      callback(contour, outline);
    }
  }
}

function forEachEditableGeneratedTarget(positionedGlyph, model, callback) {
  const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
  const path = positionedGlyph.glyph.path;
  if (!ribbonData?.generated?.length || !path) {
    return;
  }
  for (const entry of ribbonData.generated) {
    if (!Number.isInteger(entry.pathContourIndex)) {
      continue;
    }
    for (const [contourPointIndex, provenance] of (entry.pointMap || []).entries()) {
      if (
        !provenance ||
        (provenance.role !== "onCurve" &&
          provenance.role !== "in" &&
          provenance.role !== "out") ||
        (provenance.side !== "left" && provenance.side !== "right") ||
        // Bulb points are not held by edge point locks.
        provenance.bulbRole
      ) {
        continue;
      }
      const contourId = provenance.ribbonContourId ?? entry.ribbonContourId;
      const contour = (ribbonData.contours || []).find(
        (contour) => contour.id === contourId
      );
      const sourcePoint = (contour?.points || []).find(
        (point) => point.id === provenance.ribbonPointId
      );
      // Marks only generated targets on locked sides: on-curves by the slide lock, handles by the handle lock.
      const lockKind = provenance.role === "onCurve" ? "slide" : "handles";
      if (
        !contour ||
        sourcePoint?.type ||
        !isRibbonSideLocked(sourcePoint, provenance.side, lockKind)
      ) {
        continue;
      }
      let pathPointIndex;
      try {
        pathPointIndex = path.getAbsolutePointIndex(
          entry.pathContourIndex,
          contourPointIndex
        );
      } catch {
        continue;
      }
      callback({
        point: path.getPoint(pathPointIndex),
        contour,
        sourcePoint,
        contourId,
        pointId: sourcePoint.id,
        side: provenance.side,
        role: provenance.role,
      });
    }
  }
}

// Edge point ends draw above other ribbon layers, with lock marks.
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.edge-point-points",
  name: "Ribbon edge points",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 560,
  screenParameters: {
    // Ribbon node size; 2px ring grown inward.
    endpointSize: 6,
    strokeWidth: 1,
    edgePointEndStrokeWidth: 2,
    lockMarkLength: 7,
    lockMarkGap: 4,
    lockArcRadius: 8,
  },
  colors: {
    edgePointColor: "var(--editor-glyph-ribbon-ribbon-centerline)",
    edgePointFillColor: "#9a9af8",
    edgePointHoverFillColor: "#5d5dd0",
    edgePointRestFillColor: "var(--surface-base-basic-0)",
    edgePointSelectedFillColor:
      "var(--editor-glyph-ribbon-node-edge-point-selected-fill)",
    edgePointSelectedStrokeColor:
      "var(--editor-glyph-ribbon-node-edge-point-selected-stroke)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (!applyEdgePointsOpacity(context)) {
      return;
    }
    const edgePointSelection = getRibbonEdgePointSelectionSets(model);
    context.lineWidth = parameters.edgePointEndStrokeWidth;
    context.strokeStyle = parameters.edgePointColor;
    const edgePointEndInset =
      (parameters.edgePointEndStrokeWidth - parameters.strokeWidth) / 2;
    const edgePointFill = (selected, hovered) =>
      selected
        ? parameters.edgePointSelectedFillColor
        : hovered
          ? parameters.edgePointHoverFillColor
          : parameters.edgePointFillColor;
    forEachRibbonContour(positionedGlyph, model, (contour, outline) => {
      for (const pointIndex of getOnCurvePointIndices(contour)) {
        const point = contour.points[pointIndex];
        const edgePoint = getEdgePointPoints(contour, pointIndex, outline);
        for (const side of ["left", "right"]) {
          if (contour.singleSided && contour.singleSided !== side) {
            continue;
          }
          const key = makeRibbonEdgePointKey(contour.id, point.id, side);
          const locked =
            side === "left" ? !edgePoint.unlockedLeft : !edgePoint.unlockedRight;
          const selected = edgePointSelection.selected.has(key);
          context.strokeStyle = selected
            ? parameters.edgePointSelectedStrokeColor
            : parameters.edgePointColor;
          context.fillStyle = edgePointFill(
            selected,
            edgePointSelection.hovered.has(key)
          );
          drawEdgePointEnd(
            context,
            edgePoint[side],
            parameters.endpointSize,
            !!getRibbonPointNudge(point, side),
            edgePointEndInset
          );
          if (locked) {
            drawSideLockMarks(context, parameters, point, edgePoint[side], side);
          }
        }
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.centerline",
  name: "Ribbon centerline",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 508,
  screenParameters: {
    pixel: 1,
  },
  colors: {
    strokeColor: "var(--editor-glyph-ribbon-ribbon-centerline)",
  },
  colorsDarkMode: {
    strokeColor: "var(--editor-glyph-ribbon-ribbon-centerline)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    // Screen pixels; one value per Show generated geometry state.
    const settings = applicationSettingsController.model;
    const width =
      settings.ribbonShowGeneratedGeometry !== false
        ? settings.ribbonCenterlineWidth
        : settings.ribbonCenterlineWidthUngenerated;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineWidth = (Number(width) || 1.5) * parameters.pixel;
    context.strokeStyle = parameters.strokeColor;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      context.stroke(ribbonContourToPath2d(contour));
    });
  },
});

// The wall a serif is cut into, dashed. The generator publishes the pieces.
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.serif-cut-walls",
  name: "Serif cut-away",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 504,
  screenParameters: {
    strokeWidth: 1,
    lineDash: [4, 3],
  },
  colors: {
    strokeColor: "rgba(34, 121, 210, 0.55)",
  },
  colorsDarkMode: {
    strokeColor: "rgba(95, 178, 255, 0.6)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    if (!ribbonData?.generated?.length) {
      return;
    }
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.strokeColor;
    context.setLineDash(parameters.lineDash);
    for (const entry of ribbonData.generated) {
      for (const provenance of entry.pointMap || []) {
        for (const piece of Object.values(provenance?.serifCutWalls || {})) {
          if (piece?.length !== 4) {
            continue;
          }
          const path = new Path2D();
          path.moveTo(piece[0].x, piece[0].y);
          path.bezierCurveTo(
            piece[1].x,
            piece[1].y,
            piece[2].x,
            piece[2].y,
            piece[3].x,
            piece[3].y
          );
          context.stroke(path);
        }
      }
    }
    context.setLineDash([]);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.handles",
  name: "Ribbon handles",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 545,
  screenParameters: {
    strokeWidth: 1,
  },
  colors: {
    strokeColor: "var(--editor-glyph-ribbon-node-handle)",
  },
  colorsDarkMode: {
    strokeColor: "var(--editor-glyph-ribbon-node-handle)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.strokeColor;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      const points = contour.points;
      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        if (!point.type) {
          continue;
        }
        const previous = points[(i - 1 + points.length) % points.length];
        const next = points[(i + 1) % points.length];
        if (previous && !previous.type) {
          strokeLine(context, previous.x, previous.y, point.x, point.y);
        } else if (previous?.type && next && !next.type) {
          strokeLine(context, next.x, next.y, point.x, point.y);
        }
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.nodes",
  name: "Ribbon points",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 550,
  screenParameters: {
    cornerSize: 6,
    handleSize: 4,
    smoothSize: 6,
  },
  colors: {
    fillColor: "var(--editor-glyph-ribbon-node-rest)",
  },
  colorsDarkMode: {
    fillColor: "var(--editor-glyph-ribbon-node-rest)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    context.fillStyle = parameters.fillColor;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const point of contour.points) {
        if (point.type) {
          if (model.handlesHiddenForDrag) continue;
          fillRoundNode(context, point, parameters.handleSize);
        } else if (point.smooth) {
          fillRoundNode(context, point, parameters.smoothSize);
        } else {
          fillSquareNode(context, point, parameters.cornerSize);
        }
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.selected-nodes",
  name: "Selected ribbon points",
  selectionFunc: glyphSelector("editing"),
  zIndex: 552,
  screenParameters: {
    cornerSize: 6,
    handleSize: 4,
    smoothSize: 6,
    strokeWidth: 1.5,
    hoverStrokeOffset: 2,
    underlayOffset: 1,
  },
  colors: {
    hoveredColor: "var(--editor-glyph-ribbon-node-hover)",
    selectedColor: "var(--editor-glyph-ribbon-node-selected)",
    underColor: "#FFFA",
  },
  colorsDarkMode: {
    hoveredColor: "var(--editor-glyph-ribbon-node-hover)",
    selectedColor: "var(--editor-glyph-ribbon-node-selected)",
    underColor: "#0008",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const { selected, hovered } = getRibbonPointSelectionSets(model);
    if (!selected.size && !hovered.size) {
      return;
    }
    const nodeSize = (point, offset = 0) =>
      point.type
        ? parameters.handleSize + offset
        : point.smooth
          ? parameters.smoothSize + offset
          : parameters.cornerSize + offset;
    const fillNode = (point, offset = 0) => {
      if (!point.type && !point.smooth) {
        fillSquareNode(context, point, nodeSize(point, offset));
      } else {
        fillRoundNode(context, point, nodeSize(point, offset));
      }
    };
    const strokeNode = (point, offset = 0) => {
      if (!point.type && !point.smooth) {
        strokeSquareNode(context, point, nodeSize(point, offset));
      } else {
        strokeRoundNode(context, point, nodeSize(point, offset));
      }
    };
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const point of contour.points) {
        const key = `${contour.id}/${point.id}`;
        const isSelected = selected.has(key);
        const isHovered = hovered.has(key);
        if ((!isSelected && !isHovered) || (point.type && model.handlesHiddenForDrag)) {
          continue;
        }
        if (isSelected) {
          context.fillStyle = parameters.underColor;
          fillNode(point, parameters.underlayOffset);
          context.fillStyle = parameters.selectedColor;
          fillNode(point);
        } else {
          context.strokeStyle = parameters.hoveredColor;
          context.lineWidth = parameters.strokeWidth;
          strokeNode(point, parameters.hoverStrokeOffset);
        }
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.selected-generated-handles",
  name: "Selected generated handles",
  selectionFunc: glyphSelector("editing"),
  zIndex: 553,
  screenParameters: { handleSize: 4, strokeWidth: 1 },
  colors: {
    fillColor: "var(--editor-glyph-generated-handle-selected-fill)",
    strokeColor: "var(--editor-glyph-generated-handle-selected-stroke)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    // No handles in gizmo mode or with the outline hidden, so no selection marks.
    if (
      model.visualizationLayersSettings?.model[TUNNI_SETTINGS.generatedMode] === true ||
      applicationSettingsController.model.ribbonShowGeneratedGeometry === false
    ) {
      return;
    }
    const keys = parseSelection(model.selection).editableGeneratedHandle;
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    const path = positionedGlyph.glyph.path;
    if (!keys?.length || !ribbonData || !path) {
      return;
    }
    context.fillStyle = parameters.fillColor;
    context.strokeStyle = parameters.strokeColor;
    context.lineWidth = parameters.strokeWidth;
    for (const key of keys) {
      const { contourId, pointId, side, role } = parseEditableGeneratedHandleKey(
        `editableGeneratedHandle/${key}`
      );
      const address = findGeneratedPathAddress(
        ribbonData,
        contourId,
        pointId,
        side,
        role
      );
      if (!address) {
        continue;
      }
      const point = path.getPoint(
        path.getAbsolutePointIndex(address.pathContourIndex, address.contourPointIndex)
      );
      fillRoundNode(context, point, parameters.handleSize);
      strokeRoundNode(context, point, parameters.handleSize - parameters.strokeWidth);
    }
  },
});

// Centerline Tunni gizmos; reveal after rest (tunni-gizmos.js).
registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.ribbonCurvature,
  name: "Ribbon curvature controls",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 720,
  screenParameters: { gizmoSize: 6, pixel: 1 },
  colors: TUNNI_GIZMO_COLORS,
  colorsDarkMode: TUNNI_GIZMO_COLORS_DARK,
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    context.fillStyle = parameters.gizmoColor;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const segment of buildRibbonTunniSegments(contour)) {
        const point = calculateRibbonTunniPoint(segment);
        if (!point) {
          continue;
        }
        drawGizmo(
          context,
          model.gizmoReveal,
          tunniGizmoKey("ribbon", "curvature", ribbonTunniSegmentId(contour, segment)),
          point,
          parameters,
          { hint: true }
        );
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.ribbonOnCurve,
  name: "Centerline slide controls",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 720,
  screenParameters: { gizmoSize: 5, strokeWidth: 1, pixel: 1 },
  colors: TUNNI_GIZMO_COLORS,
  colorsDarkMode: TUNNI_GIZMO_COLORS_DARK,
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    if (
      !isTunniControlLive(model.visualizationLayersSettings?.model, "ribbon", "onCurve")
    ) {
      return;
    }
    context.fillStyle = parameters.gizmoColor;
    context.strokeStyle = parameters.gizmoColor;
    context.lineWidth = parameters.strokeWidth;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const segment of buildRibbonTunniSegments(contour)) {
        const point = calculateRibbonTrueTunniPoint(segment);
        if (!point) {
          continue;
        }
        drawGizmo(
          context,
          model.gizmoReveal,
          tunniGizmoKey("ribbon", "on-curve", ribbonTunniSegmentId(contour, segment)),
          point,
          parameters,
          { shape: "diamond", chord: segmentChord(segment), hint: true }
        );
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.ribbonLabels,
  name: "Centerline tension labels",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 721,
  screenParameters: { labelOffset: 13, labelInset: 5 },
  colors: { labelColor: TUNNI_LABEL_COLOR },
  colorsDarkMode: { labelColor: "#7B97F2" },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    if (
      !isTunniControlLive(model.visualizationLayersSettings?.model, "ribbon", "labels")
    ) {
      return;
    }
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const segment of buildRibbonTunniSegments(contour)) {
        const points = segmentToTunniPoints(segment);
        if (points) {
          drawTunniTensionLabel(
            context,
            tunniLabelAlpha(
              model,
              tunniGizmoKey(
                "ribbon",
                "curvature",
                ribbonTunniSegmentId(contour, segment)
              )
            ),
            points,
            parameters
          );
        }
      }
    });
  },
});

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.generatedMode,
  name: "Edit ribbon outline with controls",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 548,
  draw: () => {},
});

// Gizmos on generated segments control the outline; the ribbon's control the ribbon.
registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.generatedCurvature,
  name: "Ribbon outline curvature controls",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 720,
  screenParameters: {
    lineDash: [3, 3],
    gizmoSize: 6,
    strokeWidth: 1,
    curvatureAxisLength: 18,
    pixel: 1,
  },
  colors: {
    ...TUNNI_GIZMO_COLORS,
    axisColor: "var(--editor-glyph-basic-node-gizmo-rest)",
  },
  colorsDarkMode: {
    ...TUNNI_GIZMO_COLORS_DARK,
    axisColor: "rgba(123, 151, 242, 0.6)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    if (
      !isTunniControlLive(
        model.visualizationLayersSettings?.model,
        "generated",
        "curvature"
      )
    ) {
      return;
    }
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.axisColor;
    context.fillStyle = parameters.gizmoColor;
    for (const segment of buildGeneratedTunniSegments(
      ribbonData,
      positionedGlyph.glyph.path
    )) {
      // Handle-locked sides have no curvature gizmo.
      if (segment.handlesLocked) {
        continue;
      }
      const anchor = calculateCurvatureGizmoPoint(segment.points);
      const axis = calculateCurvatureGizmoAxis(
        segment.points,
        generatedSegmentHandleAxes(segment.provenance)
      );
      drawGizmo(
        context,
        model.gizmoReveal,
        tunniGizmoKey("generated", "curvature", generatedTunniSegmentId(segment)),
        anchor,
        parameters,
        {
          hint: true,
          // The axis shows the direction the curve swells in.
          before: () => {
            if (!axis) {
              return;
            }
            context.setLineDash(parameters.lineDash);
            strokeLine(
              context,
              anchor.x,
              anchor.y,
              anchor.x + axis.x * parameters.curvatureAxisLength,
              anchor.y + axis.y * parameters.curvatureAxisLength
            );
            context.setLineDash([]);
          },
        }
      );
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.generatedOnCurve,
  name: "Ribbon outline slide controls",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 720,
  screenParameters: { gizmoSize: 5, strokeWidth: 1, pixel: 1 },
  colors: TUNNI_GIZMO_COLORS,
  colorsDarkMode: TUNNI_GIZMO_COLORS_DARK,
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    if (
      !isTunniControlLive(
        model.visualizationLayersSettings?.model,
        "generated",
        "onCurve"
      )
    ) {
      return;
    }
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.gizmoColor;
    context.fillStyle = parameters.gizmoColor;
    for (const segment of buildGeneratedTunniSegments(
      ribbonData,
      positionedGlyph.glyph.path
    )) {
      const gizmoPoint = segment.onCurveMovable?.some(Boolean)
        ? calculateGeneratedOnCurveGizmoPoint(segment)
        : null;
      if (!gizmoPoint) {
        continue;
      }
      drawGizmo(
        context,
        model.gizmoReveal,
        tunniGizmoKey("generated", "on-curve", generatedTunniSegmentId(segment)),
        gizmoPoint,
        parameters,
        {
          shape: "diamond",
          chord: [segment.points[0], segment.points[segment.points.length - 1]],
          hint: true,
        }
      );
    }
  },
});

// Curvature value beside the gizmo, as its own layer; during a drag the readout shows it regardless.
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.generated-curvature-labels",
  name: "Ribbon outline tension labels",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 721,
  screenParameters: { labelOffset: 13, labelInset: 5 },
  colors: { color: TUNNI_LABEL_COLOR },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    if (model.handlesHiddenForDrag) return;
    if (
      !isTunniControlLive(
        model.visualizationLayersSettings?.model,
        "generated",
        "labels"
      )
    ) {
      return;
    }
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    for (const segment of buildGeneratedTunniSegments(
      ribbonData,
      positionedGlyph.glyph.path
    )) {
      const curvature = getGeneratedSegmentCurvature(ribbonData, segment);
      const anchor = calculateCurvatureGizmoPoint(segment.points);
      if (!curvature || !anchor) {
        continue;
      }
      // Follows its gizmo; pinned values stay at half opacity while hidden.
      const alpha = Math.max(
        tunniLabelAlpha(
          model,
          tunniGizmoKey("generated", "curvature", generatedTunniSegmentId(segment))
        ),
        curvature.pinned ? 0.5 : 0
      );
      context.globalAlpha = alpha;
      drawGizmoLabel(
        context,
        segment.points,
        anchor,
        formatGeneratedCurvature(curvature),
        parameters.color,
        // Hidden labels keep their spot.
        !(alpha > 0)
      );
      context.globalAlpha = 1;
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.insert-handles-preview",
  name: "Ribbon handle preview",
  selectionFunc: glyphSelector("editing"),
  zIndex: 565,
  screenParameters: {
    nodeSize: 5,
  },
  colors: {
    fillColor: "rgba(34, 121, 210, 0.6)",
  },
  colorsDarkMode: {
    fillColor: "rgba(95, 178, 255, 0.7)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const preview = model.ribbonInsertHandles;
    if (!preview?.points?.length) {
      return;
    }
    context.fillStyle = parameters.fillColor;
    for (const point of preview.points) {
      fillRoundNode(context, point, parameters.nodeSize);
    }
  },
});

// Ribbon pen hover: filled ring closes, plain ring resumes, dashed ring selects only.
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.pen-hover",
  name: "Ribbon pen hover",
  selectionFunc: glyphSelector("editing"),
  zIndex: 566,
  screenParameters: {
    ringSize: 13,
    dotSize: 5,
    strokeWidth: 1.5,
    dashLength: 2.5,
  },
  colors: {
    activeColor: "#2279d2",
    inertColor: "rgba(80, 80, 80, 0.7)",
  },
  colorsDarkMode: {
    activeColor: "#5fb2ff",
    inertColor: "rgba(200, 200, 200, 0.7)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const target = model.ribbonPenHoverTarget;
    if (!target) {
      return;
    }
    const isInert = target.kind === "select";
    context.save();
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = isInert ? parameters.inertColor : parameters.activeColor;
    if (isInert) {
      context.setLineDash([parameters.dashLength, parameters.dashLength]);
    }
    context.beginPath();
    context.arc(target.x, target.y, parameters.ringSize / 2, 0, 2 * Math.PI, false);
    context.stroke();
    context.restore();
    if (target.kind === "close") {
      context.fillStyle = parameters.activeColor;
      fillRoundNode(context, target, parameters.dotSize);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.editable-markers",
  name: "Ribbon lock marks",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 560,
  screenParameters: {
    handleSize: 7,
    pointSize: 11,
    strokeWidth: 2,
  },
  colors: {
    fillColor: "rgba(161, 73, 184, 0.22)",
    hoverFillColor: "rgba(161, 73, 184, 0.35)",
    selectedFillColor: "rgba(255, 128, 0, 0.28)",
    strokeColor: "rgba(161, 73, 184, 0.95)",
    hoverStrokeColor: "rgba(161, 73, 184, 1)",
    selectedStrokeColor: "rgba(255, 128, 0, 0.95)",
  },
  colorsDarkMode: {
    fillColor: "rgba(199, 119, 221, 0.28)",
    hoverFillColor: "rgba(199, 119, 221, 0.42)",
    selectedFillColor: "rgba(255, 174, 68, 0.35)",
    strokeColor: "rgba(199, 119, 221, 0.95)",
    hoverStrokeColor: "rgba(199, 119, 221, 1)",
    selectedStrokeColor: "rgba(255, 174, 68, 1)",
  },
  // Locked endpoints are drawn by edge-point-points; this marks the generated targets they block.
  draw: ({ context, positionedGlyph, parameters, model }) => {
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.strokeColor;
    context.fillStyle = parameters.fillColor;
    const generatedSelection = getEditableGeneratedSelectionSets(model);
    forEachEditableGeneratedTarget(positionedGlyph, model, (target) => {
      const isHandle = target.role === "in" || target.role === "out";
      const key = isHandle
        ? makeEditableGeneratedHandleKey(
            target.contourId,
            target.pointId,
            target.side,
            target.role
          )
        : makeEditableGeneratedPointKey(target.contourId, target.pointId, target.side);
      const selected = isHandle
        ? generatedSelection.selectedHandles.has(key)
        : generatedSelection.selectedPoints.has(key);
      const hovered = isHandle
        ? generatedSelection.hoveredHandles.has(key)
        : generatedSelection.hoveredPoints.has(key);
      context.strokeStyle = selected
        ? parameters.selectedStrokeColor
        : hovered
          ? parameters.hoverStrokeColor
          : parameters.strokeColor;
      context.fillStyle = selected
        ? parameters.selectedFillColor
        : hovered
          ? parameters.hoverFillColor
          : parameters.fillColor;
      if (isHandle) {
        fillRoundNode(context, target.point, parameters.handleSize);
        context.stroke();
        if (
          getRibbonHandleOffset(target.sourcePoint, target.side, target.role).detached
        ) {
          drawDiamondNode(context, target.point, parameters.handleSize + 4, false);
        }
      } else {
        drawDiamondNode(context, target.point, parameters.pointSize, true);
      }
    });
  },
});

// Centerline handle labels have their own layer; path points use "Point labels".
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.point-labels",
  name: "Ribbon labels",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const ribbonData = getRibbonDataFromGlyph(positionedGlyph, model);
    if (!ribbonData?.contours?.length) {
      return;
    }
    const settings = applicationSettingsController.model;
    const show = {
      distance: settings.showRibbonLabelsDistance ?? true,
      tension: settings.showRibbonLabelsTension ?? true,
      angle: settings.showRibbonLabelsAngle ?? false,
    };
    const segments = [];
    for (const contour of ribbonData.contours) {
      const points = contour.points || [];
      const numPoints = points.length;
      for (let i = 0; i < numPoints; i++) {
        const p1 = points[i];
        if (!p1 || p1.type) {
          continue;
        }
        const at = (offset) =>
          contour.closed ? points[(i + offset) % numPoints] : points[i + offset];
        const p2 = at(1);
        const p3 = at(2);
        const p4 = at(3);
        if (p2?.type === "cubic" && p3?.type === "cubic" && p4 && !p4.type) {
          segments.push([p1, p2, p3, p4]);
        }
      }
    }
    registerLabelContours(context, positionedGlyph.glyph.path);
    // Arms first, so labels avoid handles drawn later.
    for (const [p1, p2, p3, p4] of segments) {
      registerLabelArm(context, p1, p2);
      registerLabelArm(context, p4, p3);
    }
    for (const segment of segments) {
      try {
        drawCubicHandleLabelPair(context, segment, show);
      } catch (error) {}
    }
  },
});

// Ribbon points are not in the path, so they are numbered from 0 across ribbon contours, independent of path indices.
registerVisualizationLayerDefinition({
  identifier: "fontra.ribbon.point-index",
  name: "sidebar.user-settings.glyph.ribbon.point.index",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 600,
  screenParameters: { fontSize: 10 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const { selected } = getRibbonPointSelectionSets(model);
    if (!selected.size) {
      return;
    }

    const fontSize = parameters.fontSize;
    const margin = 0.2 * fontSize;
    const boxHeight = (1.68 * fontSize) / 2;
    const bottomY = -0.75 * fontSize * 2;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    let pointIndex = 0;
    forEachRibbonContour(positionedGlyph, model, (contour) => {
      for (const point of contour.points) {
        const index = pointIndex++;
        if (!selected.has(`${contour.id}/${point.id}`)) {
          continue;
        }
        const label = `${index}`;
        const width = context.measureText(label).width + 2 * margin;
        context.fillStyle = parameters.boxColor;
        context.fillRect(
          point.x - width / 2,
          -point.y - bottomY + margin,
          width,
          -boxHeight - 2 * margin
        );
        context.fillStyle = parameters.color;
        context.fillText(label, point.x, -point.y - bottomY);
      }
    });
  },
});
