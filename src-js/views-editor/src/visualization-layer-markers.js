import {
  MARKER_LABEL_COLORS,
  LABEL_COLORS_DARK_MODE,
  LABEL_SCREEN_PARAMETERS,
  drawLabel,
  labelMetrics,
} from "@fontra/core/canvas-labels.js";
import {
  DIMENSION_LABEL_GRIP,
  markerGeometry,
  rayAimHandlePoint,
} from "@fontra/core/marker-measure.js";
import { markerKind } from "@fontra/core/marker-model.js";
import { getRibbonData } from "@fontra/core/ribbon-model.js";
import { parseSelection, round } from "@fontra/core/utils.ts";
import * as vector from "@fontra/core/vector.js";
import { drawGizmo } from "./gizmo.js";
import {
  getVisibleMarkers,
  markerAimGizmoKey,
  markerRulerGizmoKey,
} from "./marker-editing.js";
import {
  fillCircle,
  glyphSelector,
  registerVisualizationLayerDefinition,
  strokeLine,
} from "./visualization-layer-definitions.js";

// Rays and dimensions read differently, so two layers.

const RAYS_IDENTIFIER = "fontra.markers.rays";
const DIMENSIONS_IDENTIFIER = "fontra.markers.dimensions";

function getEditLayerGlyph(positionedGlyph, model) {
  const editLayerName =
    model.sceneSettings?.editLayerName || positionedGlyph.glyph?.layerName;
  return (
    (editLayerName &&
      positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph) ||
    positionedGlyph.glyph
  );
}

function markerIdsIn(selection) {
  const ids = new Set();
  const parsed = parseSelection(selection || []);
  for (const id of parsed.marker || []) {
    ids.add(String(id));
  }
  for (const key of parsed.markerEnd || []) {
    ids.add(String(key).split("/")[0]);
  }
  return ids;
}

export function* eachMarker(positionedGlyph, model, kind, geometryOptions = {}) {
  const layerGlyph = getEditLayerGlyph(positionedGlyph, model);
  const ribbonData = getRibbonData(layerGlyph);
  const selected = markerIdsIn(model.selection);
  const hovered = markerIdsIn(model.hoverSelection);
  for (const marker of getVisibleMarkers(layerGlyph)) {
    if (markerKind(marker) !== kind) {
      continue;
    }
    yield {
      marker,
      geometry: markerGeometry(
        positionedGlyph.glyph,
        marker,
        ribbonData,
        geometryOptions
      ),
      isSelected: selected.has(String(marker.id)),
      isHovered:
        hovered.has(String(marker.id)) ||
        !!model.gizmoReveal?.isArmed(markerAimGizmoKey(marker.id)) ||
        !!model.gizmoReveal?.isArmed(markerRulerGizmoKey(marker.id)),
    };
  }
}

// Hover rings and selection fills the grip. `direction` grips are triangles tipped on the point; stale markers' grips are dots.
export function hoverParameters(parameters) {
  return {
    ...parameters,
    strokeColor: parameters.hoverLineColor,
    staleColor: parameters.hoverLineColor,
    staleLinkColor: parameters.hoverLineColor,
    gripColor: parameters.hoverLineColor,
    intersectionColor: parameters.hoverLineColor,
    labelFillColor: parameters.hoverPlaqueColor,
    labelTextColor: parameters.hoverPlaqueInvertedColor,
    labelBorderColor: parameters.hoverLineColor,
  };
}

export const MARKER_HOVER_COLORS = {
  hoverLineColor: "var(--editor-marker-ruler)",
  hoverPlaqueColor: "var(--editor-marker-plaque)",
  hoverPlaqueInvertedColor: "var(--editor-marker-plaque-inverted)",
};

export function drawGrips(context, parameters, grips, isSelected, isHovered, color) {
  for (const grip of grips) {
    const radius = isSelected ? parameters.gripRadius * 1.6 : parameters.gripRadius;
    if (isHovered && !grip.direction) {
      context.strokeStyle = color;
      context.lineWidth = parameters.strokeWidth;
      context.beginPath();
      context.arc(
        grip.point.x,
        grip.point.y,
        parameters.gripRadius + parameters.hoverRingGap,
        0,
        2 * Math.PI
      );
      context.stroke();
    }
    context.fillStyle = color;
    if (grip.direction) {
      traceTriangle(context, grip, radius, 0);
      context.fill();
    } else {
      fillCircle(context, grip.point.x, grip.point.y, radius);
    }
  }
}

// Twice `radius` long and wide, tip on the point; `gap` widens it for the hover outline.
export function traceTriangle(context, grip, radius, gap) {
  const { x: dx, y: dy } = grip.direction;
  const length = radius * 2;
  const tip = { x: grip.point.x, y: grip.point.y };
  const left = {
    x: tip.x - dx * length - dy * radius,
    y: tip.y - dy * length + dx * radius,
  };
  const right = {
    x: tip.x - dx * length + dy * radius,
    y: tip.y - dy * length - dx * radius,
  };
  const corners = [tip, left, right];
  if (gap) {
    const side = Math.hypot(length, radius);
    const base = 2 * radius;
    const perimeter = 2 * side + base;
    const area = length * radius;
    const inradius = area / (perimeter / 2);
    const center = {
      x: (base * tip.x + side * left.x + side * right.x) / perimeter,
      y: (base * tip.y + side * left.y + side * right.y) / perimeter,
    };
    const scale = (inradius + gap) / inradius;
    for (const corner of corners) {
      corner.x = center.x + (corner.x - center.x) * scale;
      corner.y = center.y + (corner.y - center.y) * scale;
    }
  }
  context.beginPath();
  context.moveTo(corners[0].x, corners[0].y);
  context.lineTo(corners[1].x, corners[1].y);
  context.lineTo(corners[2].x, corners[2].y);
  context.closePath();
}

// Number, delta from target, and angle; a ray that never left the black shows only the angle (not stale, so not greyed).
function drawReadout(context, parameters, at, geometry, marker) {
  const parts = [];
  if (geometry.distance !== null) {
    parts.push(String(round(geometry.distance, 1)));
    if (marker.target !== undefined && marker.target !== null) {
      const delta = round(geometry.distance - marker.target, 1);
      parts.push(`${delta >= 0 ? "+" : ""}${delta}`);
    }
  }
  if (geometry.angle !== null && geometry.angle !== undefined) {
    parts.push(`${round(geometry.angle, 1)}°`);
  }
  if (!parts.length) {
    return;
  }
  drawLabel(context, parameters, at, parts);
}

function drawArrowHead(context, at, direction, size) {
  const back = vector.mulVectorScalar(direction, -size);
  const side = vector.mulVectorScalar({ x: -direction.y, y: direction.x }, size * 0.4);
  context.beginPath();
  context.moveTo(at.x, at.y);
  context.lineTo(at.x + back.x + side.x, at.y + back.y + side.y);
  context.lineTo(at.x + back.x - side.x, at.y + back.y - side.y);
  context.closePath();
  context.fill();
}

function drawMarkerRays(context, positionedGlyph, baseParameters, model, controller) {
  for (const { marker, geometry, isSelected, isHovered } of eachMarker(
    positionedGlyph,
    model,
    "ray"
  )) {
    const parameters = isHovered ? hoverParameters(baseParameters) : baseParameters;
    // Stale rays: a dot, no arrow or number; still draggable for repair.
    if (geometry.stale) {
      drawGrips(
        context,
        parameters,
        geometry.grips,
        isSelected,
        isHovered,
        parameters.staleColor
      );
      continue;
    }

    const { anchorPoint, farPoint, secondFarPoint } = geometry;
    const color = isSelected ? parameters.selectedColor : parameters.strokeColor;
    context.lineWidth = isSelected
      ? parameters.strokeWidth * 2
      : parameters.strokeWidth;
    context.strokeStyle = color;
    context.fillStyle = color;

    const tips = [farPoint, secondFarPoint].filter((point) => point);
    for (const tip of tips) {
      strokeLine(context, anchorPoint.x, anchorPoint.y, tip.x, tip.y);
      const direction = vector.normalizeVector(vector.subVectors(tip, anchorPoint));
      drawArrowHead(context, tip, direction, parameters.arrowSize);
    }
    // Only the anchor gets a dot (one on the tip would hide the arrowhead); far tips stay grabbable.
    drawGrips(
      context,
      parameters,
      geometry.grips.slice(0, 1),
      isSelected,
      isHovered,
      color
    );

    const midpoint = tips.length
      ? vector.addVectors(
          anchorPoint,
          vector.mulVectorScalar(vector.subVectors(tips[0], anchorPoint), 0.5)
        )
      : anchorPoint;
    drawReadout(context, parameters, midpoint, geometry, marker);

    const aimPoint = rayAimHandlePoint(geometry, controller.onePixelUnit);
    if (aimPoint) {
      drawGizmo(context, model.gizmoReveal, markerAimGizmoKey(marker.id), aimPoint, {
        ...parameters,
        gizmoColor: color,
      });
    }
  }
}

function drawMarkerDimensions(
  context,
  positionedGlyph,
  baseParameters,
  model,
  controller
) {
  for (const { marker, geometry, isSelected, isHovered } of eachMarker(
    positionedGlyph,
    model,
    "dimension"
  )) {
    const parameters = isHovered ? hoverParameters(baseParameters) : baseParameters;
    if (geometry.stale) {
      // A faint line between ends tells a broken dimension from a broken ray.
      if (geometry.points.length === 2) {
        context.strokeStyle = parameters.staleLinkColor;
        context.lineWidth = parameters.strokeWidth;
        const [a, b] = geometry.points;
        strokeLine(context, a.x, a.y, b.x, b.y);
      }
      drawGrips(
        context,
        parameters,
        geometry.grips,
        isSelected,
        isHovered,
        parameters.staleColor
      );
      continue;
    }
    const color = isSelected ? parameters.selectedColor : parameters.strokeColor;
    drawDimension(context, parameters, geometry, marker, color, isSelected);
    // The label is a grip; its pill shows it.
    drawGrips(
      context,
      parameters,
      geometry.grips.filter((grip) => grip.endIndex !== DIMENSION_LABEL_GRIP),
      isSelected,
      isHovered,
      color
    );
  }
}

// Dimension lines, arrows and readout, number clear of the geometry. The offset comes from the geometry, shared with the placement preview.
function drawDimension(context, parameters, geometry, marker, color, bold = false) {
  const [p1, p2] = geometry.points;
  const [q1, q2] = geometry.arrows;
  const along = geometry.along;
  context.lineWidth = bold ? parameters.strokeWidth * 2 : parameters.strokeWidth;
  context.strokeStyle = color;
  context.fillStyle = color;
  strokeLine(context, p1.x, p1.y, q1.x, q1.y);
  strokeLine(context, p2.x, p2.y, q2.x, q2.y);
  strokeLine(context, q1.x, q1.y, q2.x, q2.y);
  drawArrowHead(context, q1, vector.mulVectorScalar(along, -1), parameters.arrowSize);
  drawArrowHead(context, q2, along, parameters.arrowSize);
  const midpoint = vector.addVectors(
    q1,
    vector.mulVectorScalar(vector.subVectors(q2, q1), 0.5)
  );
  drawReadout(context, parameters, midpoint, geometry, marker);
}

function drawMarkerCurvatures(
  context,
  positionedGlyph,
  baseParameters,
  model,
  controller
) {
  for (const { marker, geometry, isSelected, isHovered } of eachMarker(
    positionedGlyph,
    model,
    "curvature"
  )) {
    const parameters = isHovered ? hoverParameters(baseParameters) : baseParameters;
    if (geometry.stale) {
      drawGrips(
        context,
        parameters,
        geometry.grips,
        isSelected,
        isHovered,
        parameters.staleColor
      );
      continue;
    }
    const color = isSelected ? parameters.selectedColor : parameters.strokeColor;
    drawCurvatureGeometry(context, parameters, geometry, color, isSelected);
    drawGrips(context, parameters, geometry.grips, isSelected, isHovered, color);
    drawLabel(
      context,
      parameters,
      curvatureReadoutPlace(geometry, parameters),
      curvatureReadout(geometry)
    );
  }
}

export function drawCurvatureGeometry(context, parameters, geometry, color, bold) {
  context.lineWidth = bold ? parameters.strokeWidth * 2 : parameters.strokeWidth;
  context.strokeStyle = color;
  const { point, center, radius } = geometry;
  if (!center || radius > CURVATURE_CIRCLE_LIMIT) {
    return;
  }
  strokeLine(context, point.x, point.y, center.x, center.y);
  context.save();
  context.globalAlpha *= 0.35;
  context.beginPath();
  context.arc(center.x, center.y, radius, 0, 2 * Math.PI);
  context.stroke();
  context.restore();
}

// Beside the dot away from the centre, covering neither the radius line nor the curve's inside.
export function curvatureReadoutPlace(geometry, parameters) {
  const { point, center } = geometry;
  const clearance = labelMetrics(parameters).height * 1.5;
  if (!center) {
    return { x: point.x, y: point.y + clearance };
  }
  const away = vector.normalizeVector(vector.subVectors(point, center));
  return vector.addVectors(point, vector.mulVectorScalar(away, clearance));
}

export function curvatureReadout(geometry) {
  const radius = Number.isFinite(geometry.radius) ? round(geometry.radius, 1) : "∞";
  const curvature = geometry.curvature ? geometry.curvature.toPrecision(4) : "0";
  return [`r ${radius}`, `κ ${curvature}`];
}

// Font units beyond which the circle is not drawn.
const CURVATURE_CIRCLE_LIMIT = 3000;

const MARKER_COLORS = {
  colors: {
    strokeColor: "var(--editor-marker-rest-ruler)",
    selectedColor: "var(--editor-marker-rest-plaque-inverted)",
    staleColor: "var(--editor-marker-rest-ruler)",
    staleLinkColor: "var(--editor-marker-rest-ruler)",
    ...MARKER_LABEL_COLORS,
    ...MARKER_HOVER_COLORS,
    labelBorderColor: "var(--editor-marker-rest-ruler)",
  },
  colorsDarkMode: {
    strokeColor: "#6BFD",
    selectedColor: "#9EFF",
    staleColor: "#4CCC",
    staleLinkColor: "#4CC6",
    ...LABEL_COLORS_DARK_MODE,
  },
};

registerVisualizationLayerDefinition({
  identifier: RAYS_IDENTIFIER,
  name: "sidebar.user-settings.glyph.markers.rays",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 610,
  screenParameters: {
    strokeWidth: 1,
    gripRadius: 4,
    hoverRingGap: 3,
    arrowSize: 7,
    gizmoSize: 7,
    pixel: 1,
    ...LABEL_SCREEN_PARAMETERS,
  },
  ...MARKER_COLORS,
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawMarkerRays(context, positionedGlyph, parameters, model, controller),
});

registerVisualizationLayerDefinition({
  identifier: DIMENSIONS_IDENTIFIER,
  name: "sidebar.user-settings.glyph.markers.dimensions",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 611,
  screenParameters: {
    strokeWidth: 1,
    gripRadius: 4,
    hoverRingGap: 3,
    arrowSize: 7,
    ...LABEL_SCREEN_PARAMETERS,
  },
  ...MARKER_COLORS,
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawMarkerDimensions(context, positionedGlyph, parameters, model, controller),
});

registerVisualizationLayerDefinition({
  identifier: "fontra.markers.curvature",
  name: "sidebar.user-settings.glyph.markers.curvature",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 611,
  screenParameters: {
    strokeWidth: 1,
    gripRadius: 4,
    hoverRingGap: 3,
    ...LABEL_SCREEN_PARAMETERS,
  },
  ...MARKER_COLORS,
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawMarkerCurvatures(context, positionedGlyph, parameters, model, controller),
});

// Placement preview while hovering with the marker tool.
const PLACEMENT_PREVIEW_IDENTIFIER = "fontra.markers.placement";

let thePlacementPreview = null;

export function setMarkerPlacementPreview(preview) {
  thePlacementPreview = preview;
}

function drawPlacementPreview(context, positionedGlyph, parameters, model, controller) {
  const preview = thePlacementPreview;
  if (!preview) {
    return;
  }
  context.strokeStyle = parameters.previewColor;
  context.fillStyle = parameters.previewColor;
  context.lineWidth = parameters.strokeWidth;
  for (const tip of [preview.farPoint, preview.secondFarPoint].filter((p) => p)) {
    strokeLine(context, preview.point.x, preview.point.y, tip.x, tip.y);
    drawArrowHead(
      context,
      tip,
      vector.normalizeVector(vector.subVectors(tip, preview.point)),
      parameters.arrowSize
    );
  }
  if (preview.dimension) {
    drawDimension(context, parameters, preview.dimension, {}, parameters.previewColor);
  }
  if (preview.curvature) {
    drawCurvatureGeometry(
      context,
      parameters,
      preview.curvature,
      parameters.previewColor
    );
    drawLabel(
      context,
      parameters,
      curvatureReadoutPlace(preview.curvature, parameters),
      curvatureReadout(preview.curvature)
    );
  }
  fillCircle(context, preview.point.x, preview.point.y, parameters.gripRadius);
}

registerVisualizationLayerDefinition({
  identifier: PLACEMENT_PREVIEW_IDENTIFIER,
  name: "sidebar.user-settings.glyph.markers.placement",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: false,
  defaultOn: true,
  zIndex: 612,
  screenParameters: {
    strokeWidth: 1,
    gripRadius: 4,
    arrowSize: 7,
    ...LABEL_SCREEN_PARAMETERS,
  },
  colors: {
    previewColor: "var(--editor-marker-rest-ruler)",
    ...MARKER_LABEL_COLORS,
    ...MARKER_HOVER_COLORS,
    labelBorderColor: "var(--editor-marker-rest-ruler)",
  },
  colorsDarkMode: { previewColor: "#6BFA", ...LABEL_COLORS_DARK_MODE },
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawPlacementPreview(context, positionedGlyph, parameters, model, controller),
});
