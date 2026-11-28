import { fillCoarseGridDotTile } from "@fontra/core/coarse-grid-rendering.js";
import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { secondaryCoarseGridSpacing } from "@fontra/core/coarse-grid-presets.js";
import {
  LABEL_COLORS,
  LABEL_COLORS_DARK_MODE,
  LABEL_SCREEN_PARAMETERS,
  PLAQUE_SCREEN_PARAMETERS,
  registerLabelComb,
} from "@fontra/core/canvas-labels.js";
import {
  cachedSpeedPunkSamples,
  groupSpeedPunkContours,
  speedPunkFillContours,
  speedPunkFillGroups,
} from "@fontra/core/curvature.js";
import {
  calculateBadgeDimensions,
  calculateBadgePosition,
  calculateDistancesFromPoint,
  calculateHandleMeasure,
  calculateOffCurveAngle,
  DISTANCE_ANGLE_BADGE_COLOR,
  DISTANCE_ANGLE_BADGE_PADDING,
  DISTANCE_ANGLE_BADGE_RADIUS,
  DISTANCE_ANGLE_COLOR,
  DISTANCE_ANGLE_FONT_SIZE,
  DISTANCE_ANGLE_TEXT_COLOR,
  drawDragReadout,
  drawMeasureOverlay,
  strokeCrispLine,
  drawOffCurveDistanceVisualization,
  drawPointLabels,
  formatDistanceAndAngle,
  formatDistanceTensionAngle,
  drawHandleLabel,
  registerLabelArm,
  registerLabelContours,
  handleGizmoLines,
  OFFCURVE_DISTANCE_BADGE_COLOR,
  OFFCURVE_DISTANCE_BADGE_PADDING,
  OFFCURVE_DISTANCE_BADGE_RADIUS,
  OFFCURVE_DISTANCE_COLOR,
  OFFCURVE_DISTANCE_FONT_SIZE,
  OFFCURVE_DISTANCE_TEXT_COLOR,
  unitVectorFromTo,
} from "@fontra/core/distance-angle.js";
import { guessGlyphPlaceholderString } from "@fontra/core/glyph-data.js";
import { translate } from "@fontra/core/localization.js";
import { rectToPoints } from "@fontra/core/rectangle.ts";
import { difference, isSuperset, union } from "@fontra/core/set-ops.js";
import { collapsedSideForSingleSided } from "@fontra/core/ribbon-generator.js";
import {
  getGeneratedPathContourIndices,
  getRibbonData,
} from "@fontra/core/ribbon-model.js";
import { decomposedToTransform } from "@fontra/core/transform.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import {
  calculateCurvatureGizmoPoint,
  calculateSegmentTension,
  calculateTunniPoint,
  hasForwardTangentIntersection,
} from "@fontra/core/tunni-calculations.js";
import {
  chain,
  clamp,
  enumerate,
  makeUPlusStringFromCodePoint,
  parseSelection,
  rgbaToCSS,
  round,
  unionIndexSets,
  withSavedState,
} from "@fontra/core/utils.ts";
import { subVectors } from "@fontra/core/vector.js";
import {
  isTunniControlLive,
  iterBasicTunniSegments,
  tunniLabelAlpha,
  TUNNI_SETTINGS,
  tunniCurvatureSegmentPoints,
  tunniGizmoKey,
} from "./tunni-gizmos.js";
import { drawGizmo } from "./gizmo.js";

export const visualizationLayerDefinitions = [];

export function registerVisualizationLayerDefinition(newLayerDef) {
  let index = 0;
  let layerDef;
  for (index = 0; index < visualizationLayerDefinitions.length; index++) {
    layerDef = visualizationLayerDefinitions[index];
    if (newLayerDef.zIndex < layerDef.zIndex) {
      break;
    }
  }
  visualizationLayerDefinitions.splice(index, 0, newLayerDef);
}

export function glyphSelector(selectionMode) {
  return (visContext, layer) => {
    const glyphs = visContext.glyphsBySelectionMode[selectionMode] || [];
    return layer.selectionFilter ? glyphs.filter(layer.selectionFilter) : glyphs;
  };
}

const UPM_GRID_MIN_MAGNIFICATION = 4;

// One device pixel, fading in over the first zoom steps; lines at true positions so points sit on crossings.
registerVisualizationLayerDefinition({
  identifier: "fontra.upm.grid",
  name: "sidebar.user-settings.glyph.upmgrid",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 0,
  dontTranslate: true,
  screenParameters: { strokeWidth: 1 },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const magnification = controller.magnification;
    if (magnification < UPM_GRID_MIN_MAGNIFICATION) {
      return;
    }
    const fade = Math.min(
      1,
      0.3 +
        (0.7 * (magnification - UPM_GRID_MIN_MAGNIFICATION)) /
          (2 * UPM_GRID_MIN_MAGNIFICATION)
    );
    context.globalAlpha *= fade;
    context.strokeStyle = applicationSettingsController.model.gridFineColor;
    context.lineWidth = parameters.strokeWidth / (window.devicePixelRatio || 1);
    let { xMin, yMin, xMax, yMax } = controller.getViewBox();
    xMin -= positionedGlyph.x;
    xMax -= positionedGlyph.x;
    yMin -= positionedGlyph.y;
    yMax -= positionedGlyph.y;
    context.beginPath();
    for (let x = Math.floor(xMin); x < Math.ceil(xMax); x++) {
      context.moveTo(x, yMin);
      context.lineTo(x, yMax);
    }
    for (let y = Math.floor(yMin); y < Math.ceil(yMax); y++) {
      context.moveTo(xMin, y);
      context.lineTo(xMax, y);
    }
    context.stroke();
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.empty.selected.glyph",
  name: "Empty selected glyph",
  selectionFunc: glyphSelector("selected"),
  selectionFilter: (positionedGlyph) => positionedGlyph.isEmpty,
  zIndex: 50,
  colors: { fillColor: "#D8D8D8" /* Must be six hex digits */ },
  colorsDarkMode: { fillColor: "#585858" /* Must be six hex digits */ },
  draw: _drawEmptyGlyphLayer,
});

registerVisualizationLayerDefinition({
  identifier: "fontra.empty.hovered.glyph",
  name: "Empty hovered glyph",
  selectionFunc: glyphSelector("hovered"),
  selectionFilter: (positionedGlyph) => positionedGlyph.isEmpty,
  zIndex: 50,
  colors: { fillColor: "#E8E8E8" /* Must be six hex digits */ },
  colorsDarkMode: { fillColor: "#484848" /* Must be six hex digits */ },
  draw: _drawEmptyGlyphLayer,
});

function _drawEmptyGlyphLayer({
  context,
  positionedGlyph,
  parameters,
  model,
  controller,
}) {
  const box = positionedGlyph.unpositionedBounds;
  const fillColor = parameters.fillColor;
  if (fillColor[0] === "#" && fillColor.length === 7) {
    const gradient = context.createLinearGradient(0, box.yMin, 0, box.yMax);
    gradient.addColorStop(0.0, fillColor + "00");
    gradient.addColorStop(0.2, fillColor + "DD");
    gradient.addColorStop(0.5, fillColor + "FF");
    gradient.addColorStop(0.8, fillColor + "DD");
    gradient.addColorStop(1.0, fillColor + "00");
    context.fillStyle = gradient;
  } else {
    context.fillStyle = fillColor;
  }
  context.fillRect(box.xMin, box.yMin, box.xMax - box.xMin, box.yMax - box.yMin);
}

registerVisualizationLayerDefinition({
  identifier: "fontra.context.glyphs",
  name: "Context glyphs",
  selectionFunc: glyphSelector("unselected"),
  zIndex: 200,
  colors: { fillColor: "#000", errorColor: "#AAA" },
  colorsDarkMode: { fillColor: "#FFF", errorColor: "#999" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.fillStyle = positionedGlyph.glyph.errors?.length
      ? parameters.errorColor
      : parameters.fillColor;
    context.fill(positionedGlyph.glyph.flattenedPath2d);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.undefined.glyph",
  name: "Undefined glyph",
  selectionFunc: glyphSelector("all"),
  selectionFilter: (positionedGlyph) =>
    positionedGlyph.isUndefined ||
    (positionedGlyph.isEmpty && !positionedGlyph.isEditing),
  zIndex: 500,
  colors: {
    fillColor: "#0006",
    emptyFillColor: "#0002",
  },
  colorsDarkMode: {
    fillColor: "#FFF6",
    emptyFillColor: "#FFF2",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.fillStyle = positionedGlyph.isUndefined
      ? parameters.fillColor
      : parameters.emptyFillColor;
    context.textAlign = "center";
    const lineDistance = 1.2;

    const glyphNameFontSize = 0.1 * positionedGlyph.glyph.xAdvance;
    const placeholderFontSize = 0.75 * positionedGlyph.glyph.xAdvance;

    context.scale(1, -1);

    if (positionedGlyph.isUndefined) {
      context.font = `${glyphNameFontSize}px fontra-ui-regular, sans-serif`;
      context.fillText(
        positionedGlyph.glyphName,
        positionedGlyph.glyph.xAdvance / 2,
        0
      );
      if (positionedGlyph.character) {
        const uniStr = makeUPlusStringFromCodePoint(
          positionedGlyph.character.codePointAt(0)
        );
        context.fillText(
          uniStr,
          positionedGlyph.glyph.xAdvance / 2,
          -lineDistance * glyphNameFontSize
        );
      }
    }

    const codePoint = positionedGlyph.character?.codePointAt(0);
    const { glyphString, direction } = guessGlyphPlaceholderString(
      codePoint ? [codePoint] : [],
      positionedGlyph.glyphName
    );
    if (glyphString) {
      context.font = `${placeholderFontSize}px fontra-ui-regular, sans-serif`;
      context.direction = direction || context.direction;
      context.fillText(
        glyphString,
        positionedGlyph.glyph.xAdvance / 2,
        -lineDistance * glyphNameFontSize - 0.4 * placeholderFontSize
      );
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.baseline",
  name: "sidebar.user-settings.glyph.baseline",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { strokeColor: "#00000033" },
  colorsDarkMode: { strokeColor: "#FFF6" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.strokeStyle = parameters.strokeColor;
    context.lineWidth = parameters.strokeWidth;
    strokeLine(context, 0, 0, positionedGlyph.glyph.xAdvance, 0);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.lineMetrics",
  name: "sidebar.user-settings.line-metrics",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 100,
  screenParameters: { strokeWidth: 1 },
  colors: {
    strokeColor: "#00000033",
    zoneColor: "#0000000a",
    zoneStrokeColor: "#00000014",
  },
  colorsDarkMode: {
    strokeColor: "#FFF6",
    zoneColor: "#00BFFF18",
    zoneStrokeColor: "#80DFFF18",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.lineWidth = parameters.strokeWidth;

    if (!model.fontSourceInstance) {
      return;
    }
    const lineMetrics = model.fontSourceInstance.lineMetricsHorizontalLayout;
    const glyphWidth = positionedGlyph.glyph.xAdvance
      ? positionedGlyph.glyph.xAdvance
      : 0;

    // glyph box
    const pathBox = new Path2D();
    if (lineMetrics.ascender && lineMetrics.descender) {
      pathBox.rect(
        0,
        lineMetrics.descender.value,
        positionedGlyph.glyph.xAdvance,
        lineMetrics.ascender.value - lineMetrics.descender.value
      );
    }

    // collect paths: vertical metrics and alignment zones
    const zoneFillPaths = [];
    const zoneEndStrokes = new Path2D();
    for (const [key, metric] of Object.entries(lineMetrics)) {
      if (metric.zone) {
        const pathZone = new Path2D();
        pathZone.rect(0, metric.value, glyphWidth, metric.zone);
        zoneFillPaths.push(pathZone);
        const zoneY = metric.value + metric.zone;
        zoneEndStrokes.moveTo(0, zoneY);
        zoneEndStrokes.lineTo(glyphWidth, zoneY);
      }

      const pathMetric = new Path2D();
      pathMetric.moveTo(0, metric.value);
      pathMetric.lineTo(glyphWidth, metric.value);
      pathBox.addPath(pathMetric);
    }

    // draw zones (with filled path)
    context.fillStyle = parameters.zoneColor;
    zoneFillPaths.forEach((zonePath) => context.fill(zonePath));

    // draw zone top/bottom terminating stroke
    context.strokeStyle = parameters.zoneStrokeColor;
    context.stroke(zoneEndStrokes);

    // draw glyph box + vertical metrics (with stroke path)
    context.strokeStyle = parameters.strokeColor;
    context.stroke(pathBox);
  },
});

// the following icon SVG path code is from https://tabler.io/icons/icon/lock
const lockIconPath2D = new Path2D(
  `M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z
  M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0 M8 11v-4a4 4 0 1 1 8 0v4`
);

registerVisualizationLayerDefinition({
  identifier: "fontra.glyph.locking",
  name: "Glyph locking",
  selectionFunc: glyphSelector("editing"),
  zIndex: 700,
  screenParameters: { iconSize: 19 },
  colors: { strokeColor: "#000C" },
  colorsDarkMode: { strokeColor: "#FFFC" },
  draw: _drawGlyphLockIcon,
});

registerVisualizationLayerDefinition({
  identifier: "fontra.glyph.locking.non-editing",
  name: "sidebar.user-settings.glyph.lockicon",
  selectionFunc: glyphSelector("notediting"),
  userSwitchable: true,
  zIndex: 700,
  screenParameters: { iconSize: 19 },
  colors: { strokeColor: "#000C" },
  colorsDarkMode: { strokeColor: "#FFFC" },
  selectionFilter: (positionedGlyph) => !positionedGlyph.isUndefined,
  draw: _drawGlyphLockIcon,
});

function _drawGlyphLockIcon({
  context,
  positionedGlyph,
  parameters,
  model,
  controller,
}) {
  if (
    !!positionedGlyph.varGlyph?.glyph.customData["fontra.glyph.locked"] ||
    model.fontController.readOnly
  ) {
    const boundsYMin = positionedGlyph.glyph.controlBounds?.yMin || 0;
    _drawLockIcon(
      context,
      positionedGlyph.glyph.xAdvance / 2 - parameters.iconSize / 2,
      boundsYMin - 24,
      parameters.strokeColor,
      parameters.iconSize
    );
  }
}

registerVisualizationLayerDefinition({
  identifier: "fontra.anchors",
  name: "Anchors",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    strokeWidth: 1,
    originMarkerRadius: 4,
  },
  colors: { strokeColor: "#999" },
  colorsDarkMode: { strokeColor: "#999" },

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.strokeStyle = parameters.strokeColor;
    context.lineWidth = parameters.strokeWidth;
    for (const anchor of positionedGlyph.glyph.anchors) {
      strokeCircle(context, anchor.x, anchor.y, parameters.originMarkerRadius);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.selected.anchors",
  name: "Selected anchors",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    smoothSize: 8,
    strokeWidth: 1,
    hoverStrokeOffset: 4,
    underlayOffset: 2,
  },
  colors: { hoveredColor: "#BBB", selectedColor: "#000", underColor: "#FFFA" },
  colorsDarkMode: { hoveredColor: "#BBB", selectedColor: "#FFF", underColor: "#0008" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const smoothSize = parameters.smoothSize;

    const { anchor: hoveredAnchorIndices } = parseSelection(model.hoverSelection);
    const { anchor: selectedAnchorIndices } = parseSelection(model.selection);

    // Under layer
    context.fillStyle = parameters.underColor;
    for (const anchorIndex of selectedAnchorIndices || []) {
      const anchor = glyph.anchors[anchorIndex];
      if (!anchor) {
        continue;
      }
      fillRoundNode(context, anchor, smoothSize + parameters.underlayOffset);
    }

    // Selected anchor
    context.fillStyle = parameters.selectedColor;
    for (const anchorIndex of selectedAnchorIndices || []) {
      const anchor = glyph.anchors[anchorIndex];
      if (!anchor) {
        continue;
      }
      fillRoundNode(context, anchor, smoothSize);
    }

    // Hovered anchor
    context.strokeStyle = parameters.hoveredColor;
    context.lineWidth = parameters.strokeWidth;
    for (const anchorIndex of hoveredAnchorIndices || []) {
      const anchor = glyph.anchors[anchorIndex];
      if (!anchor) {
        continue;
      }
      strokeRoundNode(context, anchor, smoothSize + parameters.hoverStrokeOffset);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.anchor.names",
  name: "sidebar.user-settings.glyph.anchornames",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 600,
  screenParameters: { fontSize: 10, marginFromTop: 6 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const fontSize = parameters.fontSize;
    const marginFromTop = parameters.marginFromTop;

    const margin = 0.25 * fontSize;
    const boxHeight = 1.2 * fontSize;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    for (const anchor of positionedGlyph.glyph.anchors) {
      const pt = { x: anchor.x, y: anchor.y };

      const strLine = `${anchor.name}`;
      const width = context.measureText(strLine).width + 2 * margin;

      context.fillStyle = parameters.boxColor;
      drawRoundRect(
        context,
        pt.x - width / 2,
        -pt.y + marginFromTop,
        width,
        boxHeight,
        boxHeight / 4 // corner radius
      );

      context.fillStyle = parameters.color;
      context.fillText(strLine, pt.x, -pt.y + marginFromTop + boxHeight - margin);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.background-image",
  name: "sidebar.user-settings.glyph.background-image",
  selectionFunc: glyphSelector("all"),
  selectionFilter: (positionedGlyph) =>
    positionedGlyph.isEditing || positionedGlyph.isEmpty,
  userSwitchable: true,
  defaultOn: true,
  zIndex: 50,
  screenParameters: {
    strokeWidth: 2,
  },
  colors: { strokeColor: "#888", hoverStrokeColor: "#8885" },
  colorsDarkMode: { strokeColor: "#FFF", hoverStrokeColor: "#FFF5" },

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const backgroundImage = positionedGlyph.glyph.backgroundImage;
    if (!backgroundImage) {
      return;
    }

    const image = model.fontController.getBackgroundImageColorizedCached(
      backgroundImage.identifier,
      backgroundImage.color
        ? rgbaToCSS([
            backgroundImage.color.red,
            backgroundImage.color.green,
            backgroundImage.color.blue,
          ])
        : null,
      () => controller.requestUpdate()
    );

    if (!image) {
      return;
    }

    const affine = decomposedToTransform(backgroundImage.transformation)
      .translate(0, image.height)
      .scale(1, -1);

    withSavedState(context, () => {
      context.transform(
        affine.xx,
        affine.xy,
        affine.yx,
        affine.yy,
        affine.dx,
        affine.dy
      );
      // if (backgroundImage.color) {
      //   // TODO: solve colorizing with backgroundImage.color
      // }
      context.globalAlpha = backgroundImage.opacity;
      context.drawImage(image, 0, 0, image.width, image.height);
    });

    const backgroundImageBounds = {
      xMin: 0,
      yMin: 0,
      xMax: image.width,
      yMax: image.height,
    };
    const rectPoly = rectToPoints(backgroundImageBounds);
    const polygon = rectPoly.map((point) => affine.transformPointObject(point));

    const isSelected = model.selection.has("backgroundImage/0");
    const isHovered = model.hoverSelection.has("backgroundImage/0");

    if (isSelected || isHovered) {
      context.strokeStyle =
        isHovered && !isSelected ? parameters.hoverStrokeColor : parameters.strokeColor;
      context.lineWidth = parameters.strokeWidth;
      context.lineJoin = "round";
      strokePolygon(context, polygon);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.guidelines",
  name: "sidebar.user-settings.guidelines",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 500,
  screenParameters: {
    fontSize: 10,
    strokeWidth: 1,
    originMarkerRadius: 4,
    strokeDash: 3,
    margin: 5,
    iconSize: 12,
    smoothSize: 8,
    hoverStrokeOffset: 4,
    underlayOffset: 2,
  },
  colors: {
    strokeColor: "#0006",
    hoveredStrokeColor: "#0001",
    selectedStrokeColor: "#0002",
    hoveredSelectedStrokeColor: "#0000002B",
    strokeColorFontGuideline: "#00BFFF",
    hoveredColorIcon: "#0006",
    hoveredColor: "#BBB",
    selectedColor: "#000",
    underColor: "#FFFA",
    underColorIcon: "#F6F6F6",
  },
  colorsDarkMode: {
    strokeColor: "#FFF8",
    hoveredStrokeColor: "#FFFFFF18",
    selectedStrokeColor: "#FFF3",
    hoveredSelectedStrokeColor: "#FFF4",
    strokeColorFontGuideline: "#00BFFFC0",
    hoveredColorIcon: "#BBB",
    hoveredColor: "#BBB",
    selectedColor: "#FFF",
    underColor: "#0008",
    underColorIcon: "#333",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const smoothSize = parameters.smoothSize;

    const hoveredGuidelineIndices =
      parseSelection(model.hoverSelection).guideline ?? [];
    const selectedGuidelineIndices = parseSelection(model.selection).guideline ?? [];

    context.font = `${parameters.fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    const { xMin, yMin, xMax, yMax } = controller.getViewBox();
    parameters.strokeLength = Math.max(
      Math.sqrt((xMax - xMin) ** 2 + (yMax - yMin) ** 2),
      2000
    );

    // Draw glyph guidelines
    for (const [index, guideline] of enumerate(glyph.guidelines)) {
      const isHovered = hoveredGuidelineIndices.includes(index);
      const isSelected = selectedGuidelineIndices.includes(index);

      _drawGuideline(
        context,
        parameters,
        guideline,
        parameters.strokeColor,
        isSelected && isHovered
          ? parameters.hoveredSelectedStrokeColor
          : isSelected
            ? parameters.selectedStrokeColor
            : isHovered
              ? parameters.hoveredStrokeColor
              : null
      );
    }

    // Draw font guidelines
    if (model.fontSourceInstance) {
      for (const guideline of model.fontSourceInstance.guidelines) {
        _drawGuideline(
          context,
          parameters,
          guideline,
          parameters.strokeColorFontGuideline
        );
      }
    }

    // Hover / selection

    // Under layer
    context.fillStyle = parameters.underColor;
    for (const i of selectedGuidelineIndices || []) {
      const guideline = glyph.guidelines[i];
      if (!guideline) {
        continue;
      }
      if (guideline.locked) {
        _drawLockIcon(
          context,
          guideline.x - parameters.iconSize / 2,
          guideline.y + parameters.iconSize / 2,
          parameters.strokeColor,
          parameters.iconSize
        );
      } else {
        fillRoundNode(context, guideline, smoothSize + parameters.underlayOffset);
      }
    }

    // Hovered guideline
    context.strokeStyle = parameters.hoveredColor;
    context.lineWidth = parameters.strokeWidth;
    for (const i of hoveredGuidelineIndices || []) {
      const guideline = glyph.guidelines[i];
      if (!guideline) {
        continue;
      }
      if (guideline.locked) {
        const drawIcons = [
          [parameters.hoveredColor, 11],
          [parameters.underColorIcon, 7],
          [parameters.hoveredColorIcon, 2],
        ];
        for (const [color, strokeSize] of drawIcons) {
          _drawLockIcon(
            context,
            guideline.x - parameters.iconSize / 2,
            guideline.y + parameters.iconSize / 2,
            color,
            parameters.iconSize,
            strokeSize
          );
        }
      } else {
        strokeRoundNode(context, guideline, smoothSize + parameters.hoverStrokeOffset);
      }
    }

    // Selected guideline
    context.fillStyle = parameters.selectedColor;
    for (const i of selectedGuidelineIndices || []) {
      const guideline = glyph.guidelines[i];
      if (!guideline) {
        continue;
      }
      if (guideline.locked) {
        _drawLockIcon(
          context,
          guideline.x - parameters.iconSize / 2,
          guideline.y + parameters.iconSize / 2,
          parameters.selectedColor,
          parameters.iconSize
        );
      } else {
        fillRoundNode(context, guideline, smoothSize);
      }
    }
  },
});

function _drawGuideline(context, parameters, guideline, strokeColor, underStrokeColor) {
  withSavedState(context, () => {
    context.strokeStyle = strokeColor;
    context.lineWidth = parameters.strokeWidth;
    context.translate(guideline.x, guideline.y);

    // Draw lock icon or the "node"
    if (guideline.locked) {
      _drawLockIcon(
        context,
        -parameters.iconSize / 2,
        parameters.iconSize / 2,
        strokeColor,
        parameters.iconSize
      );
    } else {
      strokeCircle(context, 0, 0, parameters.originMarkerRadius);
    }

    withSavedState(context, () => {
      context.rotate((guideline.angle * Math.PI) / 180);
      context.scale(1, -1);

      let textWidth;
      let moveText;
      const halfMarker = parameters.originMarkerRadius / 2 + parameters.strokeWidth * 2;
      // Draw name
      if (guideline.name) {
        const strLine = `${guideline.name}`;
        textWidth = context.measureText(strLine).width;
        const textVerticalCenter = getTextVerticalCenter(context, strLine);

        context.fillStyle = strokeColor;
        moveText =
          0 - // this is centered to the guideline origin
          textWidth / 2 - // move half width left -> right aligned to origin
          halfMarker - // move half of the marker radius left + stroke width
          parameters.margin * // move one margin to left to get a short line on the left
            2; // move another margin left to get the margin on the right
        context.fillText(strLine, moveText, textVerticalCenter);
      }

      // Collect lines
      let lines = [[halfMarker, parameters.strokeLength]];
      if (guideline.name) {
        // With name
        lines.push([
          -textWidth / 2 + moveText - parameters.margin,
          -parameters.strokeLength,
        ]);
        lines.push([-parameters.margin * 2, -halfMarker]);
      } else {
        // Without name
        lines.push([-halfMarker, -parameters.strokeLength]);
      }

      // Draw lines

      if (underStrokeColor) {
        context.strokeStyle = underStrokeColor;
        context.lineWidth = parameters.strokeWidth * 3;
        for (const [x1, x2] of lines) {
          strokeLine(context, x1, 0, x2, 0);
        }
      }

      context.lineWidth = parameters.strokeWidth;
      context.strokeStyle = strokeColor;
      for (const [x1, x2] of lines) {
        strokeLineDashed(context, x1, 0, x2, 0, [
          parameters.strokeDash * 2,
          parameters.strokeDash,
        ]);
      }
    });
  });
}

function _drawLockIcon(context, x, y, strokeColor, iconSize, lineWidth = 2) {
  withSavedState(context, () => {
    context.translate(x, y);
    context.scale(iconSize / 24, (-1 * iconSize) / 24);
    context.lineWidth = lineWidth;
    context.strokeStyle = strokeColor;
    context.stroke(lockIconPath2D);
  });
}

registerVisualizationLayerDefinition({
  identifier: "fontra.crosshair",
  name: "sidebar.user-settings.glyph.dragcrosshair",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 500,
  colors: { strokeColor: "#8888" },
  colorsDarkMode: { strokeColor: "#AAA8" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const position = model.getDragCrosshairPosition(positionedGlyph);
    if (!position) {
      return;
    }
    const { x, y } = position;
    context.strokeStyle = parameters.strokeColor;
    const { xMin, yMin, xMax, yMax } = controller.getViewBox();
    const dx = -positionedGlyph.x;
    const dy = -positionedGlyph.y;
    strokeCrispLine(context, x, yMin + dy, x, yMax + dy, 1);
    strokeCrispLine(context, xMin + dx, y, xMax + dx, y, 1);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.ghostpath",
  name: "sidebar.user-settings.glyph.dragghostpath",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { strokeColor: "#AAA6" },
  colorsDarkMode: { strokeColor: "#8886" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (!model.ghostPath) {
      return;
    }
    context.lineJoin = "round";
    context.strokeStyle = parameters.strokeColor;
    context.lineWidth = parameters.strokeWidth;
    // With the outline hidden the ghost follows the drag; otherwise it is the pre-edit outline.
    context.stroke(undrawnPath2d(positionedGlyph, model) || model.ghostPath);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.path.fill",
  name: "Edit path fill",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { fillColor: "var(--editor-glyph-basic-fill)" },
  colorsDarkMode: { fillColor: "#FFF3" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.fillStyle = parameters.fillColor;
    context.fill(drawnPath2d(positionedGlyph, model, true));
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.selected.glyph",
  name: "Selected glyph",
  selectionFunc: glyphSelector("selected"),
  selectionFilter: (positionedGlyph) => !positionedGlyph.isEmpty,
  zIndex: 200,
  screenParameters: { outerStrokeWidth: 10, innerStrokeWidth: 3 },
  colors: { fillColor: "#000", strokeColor: "#7778", errorColor: "#AAA" },
  colorsDarkMode: { fillColor: "#FFF", strokeColor: "#FFF8", errorColor: "#999" },
  draw: _drawSelectedGlyphLayer,
});

registerVisualizationLayerDefinition({
  identifier: "fontra.hovered.glyph",
  name: "Hovered glyph",
  selectionFunc: glyphSelector("hovered"),
  selectionFilter: (positionedGlyph) => !positionedGlyph.isEmpty,
  zIndex: 200,
  screenParameters: { outerStrokeWidth: 10, innerStrokeWidth: 3 },
  colors: { fillColor: "#000", strokeColor: "#BBB8", errorColor: "#AAA" },
  colorsDarkMode: { fillColor: "#FFF", strokeColor: "#CCC8", errorColor: "#999" },
  draw: _drawSelectedGlyphLayer,
});

function _drawSelectedGlyphLayer({ context, positionedGlyph, parameters }) {
  drawWithDoubleStroke(
    context,
    positionedGlyph.glyph.flattenedPath2d,
    parameters.outerStrokeWidth,
    parameters.innerStrokeWidth,
    parameters.strokeColor,
    positionedGlyph.glyph.errors?.length ? parameters.errorColor : parameters.fillColor
  );
}

registerVisualizationLayerDefinition({
  identifier: "fontra.component.selection",
  name: "Component selection",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    hoveredStrokeWidth: 3,
    selectedStrokeWidth: 3,
    originMarkerStrokeWidth: 1,
    selectedOriginMarkerStrokeWidth: 2,
    originMarkerSize: 10,
    originMarkerRadius: 4,
  },
  colors: {
    hoveredStrokeColor: "#CCC",
    selectedStrokeColor: "#888",
    originMarkerColor: "#BBB",
    tCenterMarkerColor: "#777",
  },
  colorsDarkMode: {
    hoveredStrokeColor: "#666",
    selectedStrokeColor: "#AAA",
    originMarkerColor: "#BBB",
    tCenterMarkerColor: "#DDD",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;

    const selectedItems = parseComponentSelection(
      model.selection || new Set(),
      glyph.components.length
    );
    const hoveredItems = parseComponentSelection(
      model.hoverSelection || new Set(),
      glyph.components.length
    );

    selectedItems.component = union(
      union(selectedItems.component, selectedItems.componentOrigin),
      selectedItems.componentTCenter
    );

    hoveredItems.component = union(
      union(hoveredItems.component, hoveredItems.componentOrigin),
      hoveredItems.componentTCenter
    );

    hoveredItems.component = difference(
      hoveredItems.component,
      selectedItems.component
    );
    hoveredItems.componentOrigin = difference(
      hoveredItems.componentOrigin,
      selectedItems.componentOrigin
    );
    hoveredItems.componentTCenter = difference(
      hoveredItems.componentTCenter,
      selectedItems.componentTCenter
    );

    const relevantComponents = union(selectedItems.component, hoveredItems.component);

    const visibleMarkers = {
      componentOrigin: difference(
        difference(relevantComponents, selectedItems.componentOrigin),
        hoveredItems.componentOrigin
      ),
      componentTCenter: difference(
        difference(relevantComponents, selectedItems.componentTCenter),
        hoveredItems.componentTCenter
      ),
    };

    const hoveredParms = {
      color: parameters.hoveredStrokeColor,
      width: parameters.hoveredStrokeWidth,
    };
    const selectedParms = {
      color: parameters.selectedStrokeColor,
      width: parameters.selectedStrokeWidth,
    };

    context.lineJoin = "round";
    context.lineCap = "round";

    for (const [componentIndices, parms] of [
      [hoveredItems.component, hoveredParms],
      [selectedItems.component, selectedParms],
    ]) {
      for (const componentIndex of componentIndices) {
        const componentController = glyph.components[componentIndex];

        context.lineWidth = parms.width;
        context.strokeStyle = parms.color;
        context.stroke(componentController.path2d);
      }
    }

    const markerVisibleParms = {
      color: parameters.hoveredStrokeColor,
      width: parameters.originMarkerStrokeWidth,
    };
    const markerHoveredParms = {
      color: parameters.hoveredStrokeColor,
      width: parameters.selectedOriginMarkerStrokeWidth,
    };
    const markerSelectedParms = {
      color: parameters.selectedStrokeColor,
      width: parameters.selectedOriginMarkerStrokeWidth,
    };

    for (const [markers, parms] of [
      [visibleMarkers, markerVisibleParms],
      [hoveredItems, markerHoveredParms],
      [selectedItems, markerSelectedParms],
    ]) {
      // Component origin
      context.lineWidth = parms.width;
      context.strokeStyle = parameters.originMarkerColor;
      for (const componentIndex of markers.componentOrigin) {
        const componentController = glyph.components[componentIndex];
        const component = componentController.compo;

        const transformation = component.transformation;
        const [x, y] = [transformation.translateX, transformation.translateY];
        strokeLine(
          context,
          x - parameters.originMarkerSize,
          y,
          x + parameters.originMarkerSize,
          y
        );
        strokeLine(
          context,
          x,
          y - parameters.originMarkerSize,
          x,
          y + parameters.originMarkerSize
        );
      }

      // Component transformation center
      context.lineWidth = parms.width;
      context.strokeStyle = parameters.tCenterMarkerColor;
      for (const componentIndex of markers.componentTCenter) {
        const componentController = glyph.components[componentIndex];
        const component = componentController.compo;
        const transformation = component.transformation;

        const affine = decomposedToTransform(transformation);
        const [cx, cy] = affine.transformPoint(
          transformation.tCenterX,
          transformation.tCenterY
        );
        const pt1 = affine.transformPoint(
          transformation.tCenterX - parameters.originMarkerSize,
          transformation.tCenterY
        );
        const pt2 = affine.transformPoint(
          transformation.tCenterX + parameters.originMarkerSize,
          transformation.tCenterY
        );
        const pt3 = affine.transformPoint(
          transformation.tCenterX,
          transformation.tCenterY - parameters.originMarkerSize
        );
        const pt4 = affine.transformPoint(
          transformation.tCenterX,
          transformation.tCenterY + parameters.originMarkerSize
        );
        strokeLine(context, ...pt1, ...pt2);
        strokeLine(context, ...pt3, ...pt4);
        strokeCircle(context, cx, cy, parameters.originMarkerRadius);
      }
    }
  },
});

function parseComponentSelection(selection, numComponents) {
  const parsed = parseSelection(selection);
  const result = {};
  for (const prop of ["component", "componentOrigin", "componentTCenter"]) {
    result[prop] = new Set((parsed[prop] || []).filter((i) => i < numComponents));
  }
  return result;
}

const START_POINT_ARC_GAP_ANGLE = 0.25 * Math.PI;

registerVisualizationLayerDefinition({
  identifier: "fontra.startpoint.indicator",
  name: "Startpoint indicator",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: { radius: 9, strokeWidth: 2 },
  colors: { color: "#989898A0" },
  colorsDarkMode: { color: "#989898A0" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    context.strokeStyle = parameters.color;
    context.lineWidth = parameters.strokeWidth;
    const radius = parameters.radius;
    let startPointIndex = 0;
    for (const contourInfo of glyph.path.contourInfo) {
      const startPoint = glyph.path.getPoint(startPointIndex);
      let angle;
      if (startPointIndex < contourInfo.endPoint) {
        const nextPoint = glyph.path.getPoint(startPointIndex + 1);
        const direction = subVectors(nextPoint, startPoint);
        angle = Math.atan2(direction.y, direction.x);
      }
      let startAngle = 0;
      let endAngle = 2 * Math.PI;
      if (angle !== undefined) {
        startAngle += angle + START_POINT_ARC_GAP_ANGLE;
        endAngle += angle - START_POINT_ARC_GAP_ANGLE;
      }
      context.beginPath();
      context.arc(startPoint.x, startPoint.y, radius, startAngle, endAngle, false);
      context.stroke();
      startPointIndex = contourInfo.endPoint + 1;
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.contour.index",
  name: "sidebar.user-settings.glyph.contour",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 600,
  screenParameters: { fontSize: 11 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const fontSize = parameters.fontSize;

    const margin = 0.5 * fontSize;
    const boxHeight = 1.68 * fontSize;
    const bottomY = 0.75 * fontSize * -1 - boxHeight + margin / 2;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    let startPointIndex = 0;

    for (const [contourIndex, contourInfo] of enumerate(glyph.path.contourInfo)) {
      const startPoint = glyph.path.getPoint(startPointIndex);

      const strLine = `${contourIndex}`;
      const width = context.measureText(strLine).width + 2 * margin;

      context.fillStyle = parameters.boxColor;
      drawRoundRect(
        context,
        startPoint.x - width / 2,
        -startPoint.y - bottomY + margin,
        width,
        -boxHeight / 2 - 2 * margin,
        boxHeight / 4 // corner radius
      );

      context.fillStyle = parameters.color;
      context.fillText(strLine, startPoint.x, -startPoint.y - bottomY);
      startPointIndex = contourInfo.endPoint + 1;
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.component.index",
  name: "sidebar.user-settings.glyph.component",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 600,
  screenParameters: { fontSize: 11 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const fontSize = parameters.fontSize;

    const margin = 0.5 * fontSize;
    const boxHeight = 1.68 * fontSize;
    const lineHeight = fontSize;
    const bottomY = -boxHeight / 2;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    for (const [shapeIndex, componentController] of enumerate(glyph.components)) {
      const bounds = componentController.controlBounds;
      if (!bounds) {
        // Shouldn't happen due to the "empty base glyph placeholder",
        // a.k.a. makeEmptyComponentPlaceholderGlyph(), but let's be safe.
        continue;
      }
      const pt = {
        x: (bounds.xMax - bounds.xMin) / 2 + bounds.xMin,
        y: (bounds.yMax - bounds.yMin) / 2 + bounds.yMin,
      };

      const strLine1 = `${componentController.compo.name}`;
      const strLine2 = `${shapeIndex}`;
      const width =
        Math.max(
          context.measureText(strLine1).width,
          context.measureText(strLine2).width
        ) +
        2 * margin;
      context.fillStyle = parameters.boxColor;
      drawRoundRect(
        context,
        pt.x - width / 2,
        -pt.y - bottomY + margin,
        width,
        -boxHeight - 2 * margin,
        boxHeight / 4 // corner radius
      );

      context.fillStyle = parameters.color;
      context.fillText(strLine1, pt.x, -pt.y - bottomY - lineHeight);
      context.fillText(strLine2, pt.x, -pt.y - bottomY);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.base-expand.ghost",
  name: "Base expansion ghost",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: false,
  defaultOn: true,
  zIndex: 440,
  screenParameters: {
    lineWidth: 1,
  },
  colors: {
    strokeColor: "rgba(120, 120, 120, 0.55)",
  },
  colorsDarkMode: {
    strokeColor: "rgba(190, 190, 190, 0.5)",
  },
  draw: ({ context, positionedGlyph, parameters, model }) => {
    const ghostPath = model.baseExpandGhostPath;
    if (!ghostPath) {
      return;
    }
    context.lineWidth = parameters.lineWidth;
    context.strokeStyle = parameters.strokeColor;
    const path2d = new Path2D();
    ghostPath.drawToPath2d(path2d);
    context.stroke(path2d);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.component.nodes",
  name: "sidebar.user-settings.component.nodes",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 450,
  screenParameters: {
    cornerSize: 8,
    smoothSize: 8,
    handleSize: 6.5,
    strokeWidth: 1,
  },
  colors: { color: "#BBB5" },
  colorsDarkMode: { color: "#8885" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const cornerSize = parameters.cornerSize;
    const smoothSize = parameters.smoothSize;
    const handleSize = parameters.handleSize;

    context.strokeStyle = parameters.color;
    context.lineWidth = parameters.strokeWidth;
    for (const [pt1, pt2] of glyph.componentsPath.iterHandles()) {
      strokeLine(context, pt1.x, pt1.y, pt2.x, pt2.y);
    }

    context.fillStyle = parameters.color;
    for (const pt of glyph.componentsPath.iterPoints()) {
      fillNode(context, pt, cornerSize, smoothSize, handleSize);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.handles",
  name: "Bezier handles",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { color: "var(--editor-glyph-basic-node-handle)" },
  colorsDarkMode: { color: "#777" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    context.strokeStyle = parameters.color;
    context.lineWidth = parameters.strokeWidth;
    const previewCoordinates = new Set(
      [...getBulbPreviewPointIndices(positionedGlyph, model)].map((i) => {
        const p = glyph.path.getPoint(i);
        return `${p.x},${p.y}`;
      })
    );
    for (const [pt1, pt2] of glyph.path.iterHandles(
      getGizmoHiddenContourIndices(positionedGlyph, model)
    )) {
      if (
        previewCoordinates.has(`${pt1.x},${pt1.y}`) ||
        previewCoordinates.has(`${pt2.x},${pt2.y}`)
      )
        continue;
      strokeLine(context, pt1.x, pt1.y, pt2.x, pt2.y);
    }
  },
});

function getBulbPreviewPointIndices(positionedGlyph, model) {
  const result = new Set();
  const path = positionedGlyph.glyph.path;
  for (const entry of getTunniRibbonData(positionedGlyph, model)?.generated || []) {
    if (!Number.isInteger(entry.pathContourIndex)) continue;
    (entry.pointMap || []).forEach((point, i) => {
      if (point?.bulbPreview)
        result.add(path.getAbsolutePointIndex(entry.pathContourIndex, i));
    });
  }
  return result;
}

// Gizmo-edited generated contours have no handles to show.
function getGizmoHiddenContourIndices(positionedGlyph, model) {
  if (model?.handlesHiddenForDrag) {
    return new Set(positionedGlyph.glyph.path.contourInfo.keys());
  }
  if (
    model?.visualizationLayersSettings?.model["fontra.ribbon.generated-tunni"] !==
      true &&
    applicationSettingsController.model.ribbonShowGeneratedGeometry !== false
  ) {
    return null;
  }
  const indices = getGeneratedPathContourIndices(
    getTunniRibbonData(positionedGlyph, model)
  );
  return indices?.size ? indices : null;
}

function getUndrawnContourIndices(positionedGlyph, model) {
  if (applicationSettingsController.model.ribbonShowGeneratedGeometry !== false) {
    return null;
  }
  const indices = getGeneratedPathContourIndices(
    getTunniRibbonData(positionedGlyph, model)
  );
  return indices.size ? indices : null;
}

// Generated on-curves draw as edge point diamonds.
function getEdgePointEndContourIndices(positionedGlyph, model) {
  const indices = getGeneratedPathContourIndices(
    getTunniRibbonData(positionedGlyph, model)
  );
  return indices?.size ? indices : null;
}

function undrawnPath2d(positionedGlyph, model) {
  const undrawn = getUndrawnContourIndices(positionedGlyph, model);
  if (!undrawn) {
    return null;
  }
  const result = new Path2D();
  const path = positionedGlyph.glyph.flattenedPath;
  for (const i of undrawn) {
    if (i < path.numContours) {
      path.drawContourToPath2d(result, i);
    }
  }
  return result;
}

// Components follow the glyph's contours in the flattened path, so indices match.
function drawnPath2d(positionedGlyph, model, closedOnly = false) {
  const glyph = positionedGlyph.glyph;
  const undrawn = getUndrawnContourIndices(positionedGlyph, model);
  if (!undrawn) {
    return closedOnly ? glyph.closedContoursPath2d : glyph.flattenedPath2d;
  }
  const result = new Path2D();
  const path = glyph.flattenedPath;
  for (const [i, contour] of enumerate(path.contourInfo)) {
    if (!undrawn.has(i) && (!closedOnly || contour.isClosed)) {
      path.drawContourToPath2d(result, i);
    }
  }
  return result;
}

// Off-curves on suppressed contours are dropped; on-curves stay to mark the outline.
function* iterGizmoVisibleNodes(
  path,
  hiddenContourIndices,
  undrawnContourIndices,
  previewPoints,
  edgePointEndContourIndices = null
) {
  let pointIndex = 0;
  for (const point of path.iterPoints()) {
    const contourIndex = path.getContourIndex(pointIndex);
    if (
      !previewPoints?.has(pointIndex) &&
      !undrawnContourIndices?.has(contourIndex) &&
      !(!point.type && edgePointEndContourIndices?.has(contourIndex)) &&
      (!point.type || !hiddenContourIndices?.has(contourIndex))
    ) {
      yield point;
    }
    pointIndex++;
  }
}

// Absent means none, not all.
function* iterGizmoVisibleNodesByIndex(
  path,
  pointIndices,
  hiddenContourIndices,
  undrawnContourIndices,
  previewPoints,
  edgePointEndContourIndices = null
) {
  for (const pointIndex of pointIndices || []) {
    const point = path.getPoint(pointIndex);
    if (!point) {
      continue;
    }
    const contourIndex = path.getContourIndex(pointIndex);
    if (
      previewPoints?.has(pointIndex) ||
      undrawnContourIndices?.has(contourIndex) ||
      (!point.type && edgePointEndContourIndices?.has(contourIndex)) ||
      (point.type && hiddenContourIndices?.has(contourIndex))
    ) {
      continue;
    }
    yield point;
  }
}

registerVisualizationLayerDefinition({
  identifier: "fontra.nodes",
  name: "Nodes",
  selectionFunc: glyphSelector("editing"),
  zIndex: 502,
  screenParameters: { cornerSize: 6, smoothSize: 6, handleSize: 4 },
  colors: { color: "var(--editor-glyph-basic-node-rest)" },
  colorsDarkMode: { color: "#BBB" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const cornerSize = parameters.cornerSize;
    const smoothSize = parameters.smoothSize;
    const handleSize = parameters.handleSize;

    context.fillStyle = parameters.color;
    for (const pt of iterGizmoVisibleNodes(
      glyph.path,
      getGizmoHiddenContourIndices(positionedGlyph, model),
      getUndrawnContourIndices(positionedGlyph, model),
      getBulbPreviewPointIndices(positionedGlyph, model),
      getEdgePointEndContourIndices(positionedGlyph, model)
    )) {
      fillNode(context, pt, cornerSize, smoothSize, handleSize);
    }
    // Bulb on-curves have no diamond; in handles mode they are plain read-only nodes.
    for (const pt of iterHandlesModeBulbOnCurves(positionedGlyph, model)) {
      fillNode(context, pt, cornerSize, smoothSize, handleSize);
    }
  },
});

function* iterHandlesModeBulbOnCurves(positionedGlyph, model) {
  if (
    model?.visualizationLayersSettings?.model["fontra.ribbon.generated-tunni"] ===
      true ||
    applicationSettingsController.model.ribbonShowGeneratedGeometry === false
  ) {
    return;
  }
  const path = positionedGlyph.glyph.path;
  const preview = getBulbPreviewPointIndices(positionedGlyph, model);
  for (const entry of getTunniRibbonData(positionedGlyph, model)?.generated || []) {
    if (!Number.isInteger(entry.pathContourIndex)) continue;
    for (const [i, origin] of (entry.pointMap || []).entries()) {
      if (!origin?.bulbRole || origin.bulbSlot !== "onCurve") continue;
      const index = path.getAbsolutePointIndex(entry.pathContourIndex, i);
      if (!preview.has(index)) yield path.getPoint(index);
    }
  }
}

registerVisualizationLayerDefinition({
  identifier: "fontra.selected.nodes",
  name: "Selected nodes",
  selectionFunc: glyphSelector("editing"),
  zIndex: 503,
  screenParameters: {
    cornerSize: 6,
    smoothSize: 6,
    handleSize: 4,
    strokeWidth: 1,
    hoverStrokeOffset: 2,
    underlayOffset: 1,
  },
  colors: {
    hoveredColor: "var(--editor-glyph-basic-node-hover)",
    selectedColor: "var(--editor-glyph-basic-node-selected)",
    hoveredSelectedColor: "var(--editor-glyph-basic-node-selected-hover)",
    underColor: "#FFFA",
  },
  colorsDarkMode: { hoveredColor: "#BBB", selectedColor: "#FFF", underColor: "#0008" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const cornerSize = parameters.cornerSize;
    const smoothSize = parameters.smoothSize;
    const handleSize = parameters.handleSize;

    const { point: hoveredPointIndices } = parseSelection(model.hoverSelection);
    const { point: selectedPointIndices } = parseSelection(model.selection);
    const hiddenContourIndices = getGizmoHiddenContourIndices(positionedGlyph, model);
    const undrawnContourIndices = getUndrawnContourIndices(positionedGlyph, model);
    const edgePointEndContourIndices = getEdgePointEndContourIndices(
      positionedGlyph,
      model
    );

    // Under layer
    const underlayOffset = parameters.underlayOffset;
    context.fillStyle = parameters.underColor;
    for (const pt of iterGizmoVisibleNodesByIndex(
      glyph.path,
      selectedPointIndices,
      hiddenContourIndices,
      undrawnContourIndices,
      getBulbPreviewPointIndices(positionedGlyph, model),
      edgePointEndContourIndices
    )) {
      fillNode(
        context,
        pt,
        cornerSize + underlayOffset,
        smoothSize + underlayOffset,
        handleSize + underlayOffset
      );
    }
    // Selected nodes
    context.fillStyle = parameters.selectedColor;
    for (const pt of iterGizmoVisibleNodesByIndex(
      glyph.path,
      selectedPointIndices,
      hiddenContourIndices,
      undrawnContourIndices,
      getBulbPreviewPointIndices(positionedGlyph, model),
      edgePointEndContourIndices
    )) {
      fillNode(context, pt, cornerSize, smoothSize, handleSize);
    }
    const selectedSet = new Set(selectedPointIndices || []);
    context.lineWidth = parameters.strokeWidth;
    const hoverStrokeOffset = parameters.hoverStrokeOffset;
    for (const pointIndex of hoveredPointIndices || []) {
      context.strokeStyle = selectedSet.has(pointIndex)
        ? parameters.hoveredSelectedColor
        : parameters.hoveredColor;
      for (const pt of iterGizmoVisibleNodesByIndex(
        glyph.path,
        [pointIndex],
        hiddenContourIndices,
        undrawnContourIndices,
        getBulbPreviewPointIndices(positionedGlyph, model),
        edgePointEndContourIndices
      )) {
        strokeNode(
          context,
          pt,
          cornerSize + hoverStrokeOffset,
          smoothSize + hoverStrokeOffset,
          handleSize + hoverStrokeOffset
        );
      }
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.coordinates",
  name: "sidebar.user-settings.glyph.coordinates",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 600,
  screenParameters: { fontSize: 10 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const fontSize = parameters.fontSize;

    let {
      point: pointSelection,
      component: componentSelection,
      componentOrigin: componentOriginSelection,
      anchor: anchorSelection,
      guideline: guidelineSelection,
    } = parseSelection(model.sceneSettings.combinedSelection);
    componentSelection = unionIndexSets(componentSelection, componentOriginSelection);

    const margin = 0.2 * fontSize;
    const boxHeight = 1.68 * fontSize;
    const lineHeight = fontSize;
    const bottomY = 0.75 * fontSize;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    for (const pt of chain(
      iterPointsByIndex(glyph.path, pointSelection),
      iterComponentOriginsByIndex(glyph.instance.components, componentSelection),
      iterAnchorsPointsByIndex(glyph.anchors, anchorSelection),
      iterGuidelinesPointsByIndex(glyph.guidelines, guidelineSelection)
    )) {
      const xString = `${round(pt.x, 1)}`;
      const yString = `${round(pt.y, 1)}`;
      const width =
        Math.max(
          context.measureText(xString).width,
          context.measureText(yString).width
        ) +
        2 * margin;
      context.fillStyle = parameters.boxColor;
      context.fillRect(
        pt.x - width / 2,
        -pt.y - bottomY + margin,
        width,
        -boxHeight - 2 * margin
      );

      context.fillStyle = parameters.color;
      context.fillText(xString, pt.x, -pt.y - bottomY - lineHeight);
      context.fillText(yString, pt.x, -pt.y - bottomY);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.point.index",
  name: "sidebar.user-settings.glyph.point.index",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 600,
  screenParameters: { fontSize: 10 },
  colors: { boxColor: "#FFFB", color: "#000" },
  colorsDarkMode: { boxColor: "#1118", color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const glyph = positionedGlyph.glyph;
    const fontSize = parameters.fontSize;

    let { point: pointSelection } = parseSelection(
      model.sceneSettings.combinedSelection
    );

    const margin = 0.2 * fontSize;
    const boxHeight = (1.68 * fontSize) / 2;
    const bottomY = -0.75 * fontSize * 2;

    context.font = `${fontSize}px fontra-ui-regular, sans-serif`;
    context.textAlign = "center";
    context.scale(1, -1);

    for (const pointIndex of pointSelection || []) {
      const pt = glyph.path.getPoint(pointIndex);
      if (!pt) {
        continue;
      }
      const xString = `${pointIndex}`;
      const width = context.measureText(xString).width + 2 * margin;
      context.fillStyle = parameters.boxColor;
      context.fillRect(
        pt.x - width / 2,
        -pt.y - bottomY + margin,
        width,
        -boxHeight - 2 * margin
      );

      context.fillStyle = parameters.color;
      context.fillText(xString, pt.x, -pt.y - bottomY);
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.connect-insert.point",
  name: "Connect/insert point",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    connectRadius: 11,
    insertHandlesRadius: 5,
    deleteOffCurveIndicatorLength: 7,
    canDragOffCurveIndicatorRadius: 9,
    pointRingRadius: 6.5,
    inertDashLength: 2.5,
    strokeWidth: 2,
  },
  colors: { color: "#3080FF80", inertColor: "rgba(80, 80, 80, 0.7)" },
  colorsDarkMode: { color: "#50A0FF80", inertColor: "rgba(200, 200, 200, 0.7)" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const targetPoint = model.pathConnectTargetPoint;
    const insertHandles = model.pathInsertHandles;
    const danglingOffCurve = model.pathDanglingOffCurve;
    const canDragOffCurve = model.pathCanDragOffCurve;
    const inertPoint = model.pathInertPoint;
    const resumePoint = model.pathResumePoint;
    if (
      !targetPoint &&
      !insertHandles &&
      !danglingOffCurve &&
      !canDragOffCurve &&
      !inertPoint &&
      !resumePoint
    ) {
      return;
    }

    context.fillStyle = parameters.color;
    context.strokeStyle = parameters.color;
    context.lineWidth = parameters.strokeWidth;
    context.lineCap = "round";

    if (targetPoint) {
      const radius = parameters.connectRadius;
      fillRoundNode(context, targetPoint, 2 * radius);
    }
    for (const point of insertHandles?.points || []) {
      const radius = parameters.insertHandlesRadius;
      fillRoundNode(context, point, 2 * radius);
    }
    if (danglingOffCurve) {
      const d = parameters.deleteOffCurveIndicatorLength;
      const { x, y } = danglingOffCurve;
      let dx = d;
      let dy = d;
      const inner = 0.666;
      for (let i = 0; i < 4; i++) {
        [dx, dy] = [-dy, dx];
        strokeLine(context, x + inner * dx, y + inner * dy, x + dx, y + dy);
      }
    }
    if (canDragOffCurve) {
      const dashLength = (parameters.canDragOffCurveIndicatorRadius * Math.PI) / 6;
      context.setLineDash([dashLength]);
      strokeRoundNode(
        context,
        canDragOffCurve,
        2 * parameters.canDragOffCurveIndicatorRadius
      );
    }
    // Dashed ring: the pen will not use this point (mid-contour, closed, generated, or drawing). Plain ring: an idle open end that resumes on click.
    if (resumePoint) {
      context.save();
      context.lineWidth = parameters.strokeWidth;
      strokeRoundNode(context, resumePoint, 2 * parameters.pointRingRadius);
      context.restore();
    }
    if (inertPoint) {
      context.save();
      context.strokeStyle = parameters.inertColor;
      context.lineWidth = parameters.strokeWidth;
      context.setLineDash([parameters.inertDashLength, parameters.inertDashLength]);
      strokeRoundNode(context, inertPoint, 2 * parameters.pointRingRadius);
      context.restore();
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.status.color",
  name: "sidebar.user-settings.glyph.statuscolor",
  selectionFunc: glyphSelector("all"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 100,
  screenParameters: {
    minThickness: 3,
    maxThickness: 15,
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const statusFieldDefinitions =
      model.fontController.customData["fontra.sourceStatusFieldDefinitions"];
    if (!statusFieldDefinitions) {
      return;
    }

    const sourceIndex = positionedGlyph.glyph.sourceIndex;
    if (sourceIndex === undefined) {
      return;
    }

    let status =
      positionedGlyph.varGlyph.sources[sourceIndex].customData[
        "fontra.development.status"
      ];

    if (status === undefined) {
      status = statusFieldDefinitions.find((statusDef) => statusDef.isDefault)?.value;
      if (status === undefined) {
        return;
      }
    }

    if (!statusFieldDefinitions[status]) {
      return;
    }

    const color = [...statusFieldDefinitions[status].color];
    if (positionedGlyph.isEditing) {
      // in editing mode reduce opacity
      color[3] = color[3] * 0.4;
    }

    const thickness = clamp(
      0.05 * model.fontController.unitsPerEm,
      parameters.minThickness,
      parameters.maxThickness
    );
    context.fillStyle = rgbaToCSS(color);
    context.fillRect(
      0,
      -0.12 * model.fontController.unitsPerEm - thickness,
      positionedGlyph.glyph.xAdvance,
      thickness
    );
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.background.layers.nodes-and-handles",
  name: "sidebar.user-settings.glyph.background-nodes-and-handles",
  userSwitchable: true,
  defaultOn: false,
  selectionFunc: glyphSelector("editing"),
  zIndex: 490,
  screenParameters: {
    strokeWidth: 0.5,
    cornerSize: 5.5,
    smoothSize: 5.5,
    handleSize: 4.5,
  },
  colors: { backgroundColor: "#DDDF", editColor: "#BBFF" },
  colorsDarkMode: { backgroundColor: "#555F", editColor: "#559F" },

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.lineWidth = parameters.strokeWidth;

    context.strokeStyle = parameters.backgroundColor;
    context.fillStyle = parameters.backgroundColor;

    drawBackgroundHandlesAndNodes(
      context,
      Object.values(model.backgroundLayerGlyphs || {}),
      parameters.cornerSize,
      parameters.smoothSize,
      parameters.handleSize
    );

    context.strokeStyle = parameters.editColor;
    context.fillStyle = parameters.editColor;

    drawBackgroundHandlesAndNodes(
      context,
      Object.values(model.editingLayerGlyphs || {}),
      parameters.cornerSize,
      parameters.smoothSize,
      parameters.handleSize
    );
  },
});

function drawBackgroundHandlesAndNodes(
  context,
  glyphs,
  cornerSize,
  smoothSize,
  handleSize
) {
  for (const glyph of glyphs) {
    for (const [pt1, pt2] of glyph.path.iterHandles()) {
      strokeLine(context, pt1.x, pt1.y, pt2.x, pt2.y);
    }

    for (const pt of glyph.path.iterPoints()) {
      fillNode(context, pt, cornerSize, smoothSize, handleSize);
    }
  }
}

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.background.layers",
  name: "Background glyph layers",
  selectionFunc: glyphSelector("editing"),
  zIndex: 490,
  screenParameters: {
    strokeWidth: 1,
    anchorRadius: 4,
  },
  colors: { color: "#CCCF", colorAnchor: "#DDDF" },
  colorsDarkMode: { color: "#666F", colorAnchor: "#555F" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.lineJoin = "round";
    context.lineWidth = parameters.strokeWidth;
    for (const layerGlyph of Object.values(model.backgroundLayerGlyphs || {})) {
      context.strokeStyle = parameters.color;
      context.stroke(layerGlyph.flattenedPath2d);

      // visualizing anchors
      context.strokeStyle = parameters.colorAnchor;
      for (const anchor of layerGlyph.anchors) {
        strokeCircle(context, anchor.x, anchor.y, parameters.anchorRadius);
      }
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.editing.layers",
  name: "Editing glyph layers",
  selectionFunc: glyphSelector("editing"),
  zIndex: 490,
  screenParameters: {
    strokeWidth: 1,
    anchorRadius: 4,
  },
  colors: { color: "#99FF", colorAnchor: "#AAFF" },
  colorsDarkMode: { color: "#559F", colorAnchor: "#558F" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const primaryEditingInstance = positionedGlyph.glyph;
    context.lineJoin = "round";
    context.lineWidth = parameters.strokeWidth;
    for (const layerGlyph of Object.values(model.editingLayerGlyphs || {})) {
      if (layerGlyph !== primaryEditingInstance) {
        context.strokeStyle = parameters.color;
        context.stroke(layerGlyph.flattenedPath2d);

        // visualizing anchors
        context.strokeStyle = parameters.colorAnchor;
        for (const anchor of layerGlyph.anchors) {
          strokeCircle(context, anchor.x, anchor.y, parameters.anchorRadius);
        }
      }
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.path.under.stroke",
  name: "Underlying edit path stroke",
  selectionFunc: glyphSelector("editing"),
  zIndex: 490,
  screenParameters: {
    strokeWidth: 3,
  },
  colors: { color: "#FFF6" },
  colorsDarkMode: { color: "#0004" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.lineJoin = "round";
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.color;
    context.stroke(drawnPath2d(positionedGlyph, model));
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.edit.path.stroke",
  name: "Edit path stroke",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    strokeWidth: 1,
  },
  colors: { color: "var(--editor-glyph-basic-outline-rest)" },
  colorsDarkMode: { color: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.lineJoin = "round";
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = parameters.color;
    context.stroke(drawnPath2d(positionedGlyph, model));
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.rect.select",
  name: "Rect select",
  selectionFunc: glyphSelector("editing"),
  zIndex: 500,
  screenParameters: {
    strokeWidth: 1,
    lineDash: [10, 10],
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (model.selectionRect === undefined) {
      return;
    }
    const selRect = model.selectionRect;
    const x = selRect.xMin;
    const y = selRect.yMin;
    const w = selRect.xMax - x;
    const h = selRect.yMax - y;
    context.lineWidth = parameters.strokeWidth;
    context.strokeStyle = "#000";
    context.strokeRect(x, y, w, h);
    context.strokeStyle = "#FFF";
    context.setLineDash(parameters.lineDash);
    context.strokeRect(x, y, w, h);
  },
});

registerVisualizationLayerDefinition({
  identifier: "fontra.curvature",
  name: "Curvature comb",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 490,
  screenParameters: {
    illustrationPosition: "outsideOfCurve",
    baseSegmentBudget: 600,
    minSegmentsPerCurve: 5,
    adaptStepsToCurveLength: false,
  },
  colors: {
    colorStops: [
      "var(--editor-speedpunk-4)",
      "var(--editor-speedpunk-3)",
      "var(--editor-speedpunk-2)",
      "var(--editor-speedpunk-1)",
    ],
  },

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (!positionedGlyph.glyph?.path) return;

    const peakHeightGlyphUnits = model.sceneSettings?.speedPunkPeakHeightUpm ?? 24;
    const referenceTurnDegrees =
      model.sceneSettings?.speedPunkReferenceTurnDegrees ?? 90;
    const colorFlatTurnDegrees =
      model.sceneSettings?.speedPunkColorFlatTurnDegrees ?? 30;
    const colorTightTurnDegrees =
      model.sceneSettings?.speedPunkColorTightTurnDegrees ?? 120;
    const sharpness = Math.max(0.1, model.sceneSettings?.speedPunkSharpness ?? 1);
    const opacity = Math.max(
      0,
      Math.min(1, model.sceneSettings?.speedPunkOpacity ?? 0.5)
    );

    // Cached per glyph and zoom step; held across steps while zooming. Keyed on the two path settings.
    const variant = [
      applicationSettingsController.model.ribbonShowGeneratedGeometry !== false,
      !!applicationSettingsController.model.ribbonSpeedPunk,
    ].join("/");
    const quads = cachedSpeedPunkSamples(
      positionedGlyph.glyph,
      () => speedPunkPath(positionedGlyph, model),
      {
        peakHeightGlyphUnits,
        referenceTurnDegrees,
        colorFlatTurnDegrees,
        colorTightTurnDegrees,
        sharpness,
        illustrationPosition: parameters.illustrationPosition,
        colorStops: parameters.colorStops,
        baseSegmentBudget: parameters.baseSegmentBudget,
        minSegmentsPerCurve: parameters.minSegmentsPerCurve,
        zoomFactor: controller.magnification || 1.0,
        adaptStepsToCurveLength: parameters.adaptStepsToCurveLength,
      },
      variant,
      { holdRung: !!controller.isZooming }
    );
    if (!quads.length) return;

    context.save();
    context.lineCap = "round";
    context.lineJoin = "round";
    context.globalAlpha = opacity;
    const transform = context.getTransform();
    // One compound path per colour stalls the GPU at screen size; pieces two units apart cannot blend from one device pixel per unit.
    const splitFills = Math.hypot(transform.a, transform.b) >= 1;
    for (const { color, path2d, batches } of speedPunkFills(quads)) {
      context.fillStyle = color;
      if (!splitFills) {
        context.fill(path2d);
      }
      for (const batch of batches) {
        if (splitFills) {
          context.fill(batch.path2d);
        }
        registerLabelComb(context, batch.path2d, batch.bounds, transform);
      }
    }
    context.restore();
  },
});

const speedPunkFillCache = new WeakMap();

function speedPunkFills(quads) {
  let fills = speedPunkFillCache.get(quads);
  if (!fills) {
    fills = speedPunkFillGroups(quads).map(({ color, quads }) => {
      const path2d = new Path2D();
      const batches = [];
      for (const group of groupSpeedPunkContours(speedPunkFillContours(quads))) {
        const batch = new Path2D();
        for (const points of group.contours) {
          batch.moveTo(points[0][0], points[0][1]);
          for (let i = 1; i < points.length; i++) {
            batch.lineTo(points[i][0], points[i][1]);
          }
          batch.closePath();
        }
        batches.push({ path2d: batch, bounds: group.bounds });
        path2d.addPath(batch);
      }
      return { color, path2d, batches };
    });
    speedPunkFillCache.set(quads, fills);
  }
  return fills;
}

function speedPunkPath(positionedGlyph, model) {
  const path = positionedGlyph.glyph?.path;
  const undrawn = path && getUndrawnContourIndices(positionedGlyph, model);
  if (!undrawn) {
    return path;
  }
  const contours = path.unpackedContours().filter((_, i) => !undrawn.has(i));
  if (applicationSettingsController.model.ribbonSpeedPunk) {
    for (const contour of getTunniRibbonData(positionedGlyph, model)?.contours || []) {
      contours.push({
        points: contour.points.map(({ x, y, type, smooth }) => ({
          x,
          y,
          type,
          smooth,
        })),
        isClosed: !!contour.closed,
      });
    }
  }
  return VarPackedPath.fromUnpackedContours(contours);
}

//
// allGlyphsCleanVisualizationLayerDefinition is not registered, but used
// separately for the "clean" display.
//
export const allGlyphsCleanVisualizationLayerDefinition = {
  identifier: "fontra.all.glyphs",
  name: "All glyphs",
  selectionFunc: glyphSelector("all"),
  zIndex: 500,
  colors: { fillColor: "#000" },
  colorsDarkMode: { fillColor: "#FFF" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    context.fillStyle = parameters.fillColor;
    context.fill(positionedGlyph.glyph.flattenedPath2d);
  },
};

// Drawing helpers

function fillNode(context, pt, cornerNodeSize, smoothNodeSize, handleNodeSize) {
  if (!pt.type && !pt.smooth) {
    fillSquareNode(context, pt, cornerNodeSize);
  } else if (!pt.type) {
    fillRoundNode(context, pt, smoothNodeSize);
  } else {
    fillRoundNode(context, pt, handleNodeSize);
  }
}

function strokeNode(context, pt, cornerNodeSize, smoothNodeSize, handleNodeSize) {
  if (!pt.type && !pt.smooth) {
    strokeSquareNode(context, pt, cornerNodeSize);
  } else if (!pt.type) {
    strokeRoundNode(context, pt, smoothNodeSize);
  } else {
    strokeRoundNode(context, pt, handleNodeSize);
  }
}

function fillSquareNode(context, pt, nodeSize) {
  context.fillRect(pt.x - nodeSize / 2, pt.y - nodeSize / 2, nodeSize, nodeSize);
}

export function fillRoundNode(context, pt, nodeSize) {
  context.beginPath();
  context.arc(pt.x, pt.y, nodeSize / 2, 0, 2 * Math.PI, false);
  context.fill();
}

export function strokeSquareNode(context, pt, nodeSize) {
  context.strokeRect(pt.x - nodeSize / 2, pt.y - nodeSize / 2, nodeSize, nodeSize);
}

export function strokeRoundNode(context, pt, nodeSize) {
  context.beginPath();
  context.arc(pt.x, pt.y, nodeSize / 2, 0, 2 * Math.PI, false);
  context.stroke();
}

export function strokeLine(context, x1, y1, x2, y2) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

function strokeLineDashed(context, x1, y1, x2, y2, pattern = [5, 5]) {
  context.beginPath();
  context.setLineDash(pattern);
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

function strokeCircle(context, cx, cy, radius) {
  context.beginPath();
  context.arc(cx, cy, radius, 0, 2 * Math.PI, false);
  context.stroke();
}

function strokePolygon(context, points) {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (const pt of points.slice(1)) {
    context.lineTo(pt.x, pt.y);
  }
  context.closePath();
  context.stroke();
}

function drawWithDoubleStroke(
  context,
  path,
  outerLineWidth,
  innerLineWidth,
  strokeStyle,
  fillStyle
) {
  context.lineJoin = "round";
  context.lineWidth = outerLineWidth;
  context.strokeStyle = strokeStyle;
  context.stroke(path);
  context.lineWidth = innerLineWidth;
  context.strokeStyle = "black";
  context.globalCompositeOperation = "destination-out";
  context.stroke(path);
  context.globalCompositeOperation = "source-over";
  context.fillStyle = fillStyle;
  context.fill(path);
}

function lenientUnion(setA, setB) {
  if (!setA) {
    return setB || new Set();
  }
  if (!setB) {
    return setA || new Set();
  }
  return union(setA, setB);
}

function* iterPointsByIndex(path, pointIndices) {
  if (!pointIndices) {
    return;
  }
  for (const index of pointIndices) {
    const pt = path.getPoint(index);
    if (pt) {
      yield pt;
    }
  }
}

function* iterAnchorsPointsByIndex(anchors, anchorIndices) {
  if (!anchorIndices || !anchors.length) {
    return;
  }
  for (const index of anchorIndices) {
    if (anchors[index]) {
      yield anchors[index];
    }
  }
}

function* iterGuidelinesPointsByIndex(guidelines, guidelineIndices) {
  if (!guidelineIndices || !guidelines.length) {
    return;
  }
  for (const index of guidelineIndices) {
    if (guidelines[index]) {
      yield guidelines[index];
    }
  }
}

function* iterComponentOriginsByIndex(components, componentIndices) {
  if (!componentIndices) {
    return;
  }
  for (const index of componentIndices) {
    const compo = components[index];
    if (compo) {
      yield { x: compo.transformation.translateX, y: compo.transformation.translateY };
    }
  }
}

// {
//   identifier: "fontra.baseline",
//   name: "Baseline",
//   selectionFunc: glyphSelector("hovered")  // choice from all, unselected, hovered, selected, editing
//   selectionFilter: (positionedGlyph) => ...some condition...,  // OPTIONAL
//   zIndex: 50
//   screenParameters: {},  // in screen/pixel units
//   glyphParameters: {},  // in glyph units
//   colors: {},
//   colorsDarkMode: {},
//   draw: ({context, positionedGlyph, parameters, model, controller}) => { /* ... */ },
// }

function drawRoundRect(context, x, y, width, height, radii) {
  // older versions of Safari don't support roundRect,
  // so we use rect instead
  context.beginPath();
  if (context.roundRect) {
    context.roundRect(x, y, width, height, radii);
  } else {
    context.rect(x, y, width, height);
  }
  context.fill();
}

function getTextVerticalCenter(context, text) {
  const metrics = context.measureText(text);
  return (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
}

registerVisualizationLayerDefinition({
  identifier: "fontra.coarse.grid",
  name: "Coarse Grid",
  userSwitchable: true,
  zIndex: 1,
  selectionFunc: glyphSelector("editing"),
  screenParameters: {
    pixel: 1,
  },
  draw: ({ context: ctx, positionedGlyph, parameters: params, model, controller }) => {
    let { xMin, yMin, xMax, yMax } = controller.getViewBox();
    xMin -= positionedGlyph.x;
    xMax -= positionedGlyph.x;
    yMin -= positionedGlyph.y;
    yMax -= positionedGlyph.y;

    const primarySpacing = model.sceneSettings.coarseGridSpacing;
    const secondarySpacing = secondaryCoarseGridSpacing(
      applicationSettingsController.model,
      primarySpacing
    );
    const look = applicationSettingsController.model;
    const size = (look.gridSize ?? 3) * params.pixel;
    const arm = (look.gridCrossArmLength ?? 4) * params.pixel;
    const color = look.gridCoarseColor;
    ctx.fillStyle = color;

    // Too dense reads as a fill.
    if (primarySpacing > 0 && primarySpacing >= size * 2) {
      const radius = size / 2;
      // Dense dots draw as one tile.
      if (
        !fillCoarseGridDotTile(ctx, primarySpacing, radius, color, {
          xMin,
          yMin,
          xMax,
          yMax,
        })
      ) {
        ctx.beginPath();
        const xStart = Math.floor(xMin / primarySpacing) * primarySpacing;
        const yStart = Math.floor(yMin / primarySpacing) * primarySpacing;
        for (let x = xStart; x <= xMax; x += primarySpacing) {
          for (let y = yStart; y <= yMax; y += primarySpacing) {
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, 2 * Math.PI);
          }
        }
        ctx.fill();
      }
    }

    // Crosses that would touch go over the dots as one path.
    if (secondarySpacing > 0 && secondarySpacing > arm * 2 + size) {
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.lineCap = "butt";
      ctx.beginPath();
      const xStart = Math.floor(xMin / secondarySpacing) * secondarySpacing;
      const yStart = Math.floor(yMin / secondarySpacing) * secondarySpacing;
      for (let x = xStart; x <= xMax; x += secondarySpacing) {
        for (let y = yStart; y <= yMax; y += secondarySpacing) {
          ctx.moveTo(x - arm, y);
          ctx.lineTo(x + arm, y);
          ctx.moveTo(x, y - arm);
          ctx.lineTo(x, y + arm);
        }
      }
      ctx.stroke();
    }
  },
});

function getTunniRibbonData(positionedGlyph, model) {
  const editLayerName =
    model.sceneSettings?.editLayerName || positionedGlyph.glyph?.layerName;
  const layerGlyph =
    editLayerName && positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph;
  return getRibbonData(layerGlyph || positionedGlyph.glyph);
}

export const TUNNI_GIZMO_COLORS = {
  gizmoColor: "var(--editor-glyph-basic-node-gizmo-hover)",
  gizmoRestColor: "var(--editor-glyph-basic-node-gizmo-rest)",
  gizmoHaloColor: "var(--editor-glyph-basic-node-gizmo-hover-halo)",
};
export const TUNNI_LABEL_COLOR = "var(--editor-glyph-basic-node-gizmo-label)";
export const TUNNI_GIZMO_COLORS_DARK = { gizmoColor: TUNNI_GIZMO_COLORS.gizmoColor };

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.basicCurvature,
  name: "Curvature controls",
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
    for (const { segment, id } of iterBasicTunniSegments(
      positionedGlyph.glyph.path,
      getTunniRibbonData(positionedGlyph, model)
    )) {
      const point = calculateCurvatureGizmoPoint(segment.points);
      drawGizmo(
        context,
        model.gizmoReveal,
        tunniGizmoKey("basic", "curvature", id),
        point,
        parameters,
        { hint: true }
      );
    }
  },
});

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.basicOnCurve,
  name: "Curve slide controls",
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
      !isTunniControlLive(model.visualizationLayersSettings?.model, "basic", "onCurve")
    ) {
      return;
    }
    context.fillStyle = parameters.gizmoColor;
    context.strokeStyle = parameters.gizmoColor;
    context.lineWidth = parameters.strokeWidth;
    for (const { segment, id } of iterBasicTunniSegments(
      positionedGlyph.glyph.path,
      getTunniRibbonData(positionedGlyph, model)
    )) {
      const tunniPoint = calculateTunniPoint(segment.points);
      if (!tunniPoint) {
        continue;
      }
      drawGizmo(
        context,
        model.gizmoReveal,
        tunniGizmoKey("basic", "on-curve", id),
        tunniPoint,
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

registerVisualizationLayerDefinition({
  identifier: TUNNI_SETTINGS.basicLabels,
  name: "Curve tension labels",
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
      !isTunniControlLive(model.visualizationLayersSettings?.model, "basic", "labels")
    ) {
      return;
    }
    for (const { segment, id } of iterBasicTunniSegments(
      positionedGlyph.glyph.path,
      getTunniRibbonData(positionedGlyph, model)
    )) {
      drawTunniTensionLabel(
        context,
        tunniLabelAlpha(model, tunniGizmoKey("basic", "curvature", id)),
        segment.points,
        parameters
      );
    }
  },
});

// A held curvature gizmo shows its handles with lines, nodes and labels, easing in and out.
registerVisualizationLayerDefinition({
  identifier: "fontra.tunni.handle-highlight",
  name: "Tunni curvature handle highlight",
  selectionFunc: glyphSelector("editing"),
  zIndex: 719,
  screenParameters: { strokeWidth: 1.5, handleSize: 6.5, ...PLAQUE_SCREEN_PARAMETERS },
  colors: TUNNI_GIZMO_COLORS,
  colorsDarkMode: TUNNI_GIZMO_COLORS_DARK,
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (model.handlesHiddenForDrag) return;
    const dragged = model.gizmoReveal?.draggedKeys() || [];
    for (const { key, alpha } of dragged) {
      if (key.split(":")[1] !== "curvature") {
        continue;
      }
      const points = tunniCurvatureSegmentPoints(key, {
        path: positionedGlyph.glyph.path,
        ribbonData: getTunniRibbonData(positionedGlyph, model),
      });
      if (points?.length !== 4 || points.some((point) => !point)) {
        continue;
      }
      registerLabelContours(context, positionedGlyph.glyph.path);
      drawGizmoHandles(context, points, alpha, parameters, model, {
        // Gizmo mode skips generated handles; generated segments label their own.
        alwaysLabel: key.startsWith("generated:"),
      });
    }
  },
});

function drawGizmoHandles(
  context,
  points,
  alpha,
  parameters,
  model,
  { alwaysLabel = false } = {}
) {
  const [p0, p1, p2, p3] = points;
  context.save();
  context.globalAlpha = alpha;
  context.strokeStyle = parameters.gizmoColor;
  context.fillStyle = parameters.gizmoColor;
  context.lineWidth = parameters.strokeWidth;
  strokeLine(context, p0.x, p0.y, p1.x, p1.y);
  strokeLine(context, p3.x, p3.y, p2.x, p2.y);
  for (const handle of [p1, p2]) {
    fillRoundNode(context, handle, parameters.handleSize);
  }
  if (
    alwaysLabel ||
    !model.visualizationLayersSettings?.model?.["fontra.point.labels"]
  ) {
    registerLabelArm(context, p0, p1);
    registerLabelArm(context, p3, p2);
    for (const [side, handle, onCurve, farEnd] of [
      ["start", p1, p0, p3],
      ["end", p2, p3, p0],
    ]) {
      const measure = calculateHandleMeasure(points, side);
      if (measure) {
        drawHandleLabel(
          context,
          handle,
          onCurve,
          handleGizmoLines(measure),
          parameters.gizmoColor,
          farEnd
        );
      }
    }
  }
  context.restore();
}

// Alpha follows the gizmo's opacity.
export function drawTunniTensionLabel(context, alpha, segmentPoints, parameters) {
  if (!hasForwardTangentIntersection(segmentPoints)) {
    return;
  }
  const [p0, p1, p2, p3] = segmentPoints;
  const tension = calculateSegmentTension(p1, p0, p2, p3);
  const anchor = calculateCurvatureGizmoPoint(segmentPoints);
  context.save();
  context.globalAlpha = alpha;
  // Hidden labels keep their spot.
  drawGizmoLabel(
    context,
    segmentPoints,
    anchor,
    tension.toFixed(2),
    parameters.labelColor,
    !(alpha > 0)
  );
  context.restore();
}

// Beyond the gizmo, on the bulging side.
export function drawGizmoLabel(
  context,
  segmentPoints,
  anchor,
  text,
  color,
  reserveOnly = false
) {
  const p0 = segmentPoints[0];
  const p3 = segmentPoints[segmentPoints.length - 1];
  const chordMid = { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 };
  drawHandleLabel(context, anchor, chordMid, [text], color, null, reserveOnly);
}

export function drawDiamondNode(context, point, size, fill) {
  const half = size / 2;
  context.beginPath();
  context.moveTo(point.x, point.y - half);
  context.lineTo(point.x + half, point.y);
  context.lineTo(point.x, point.y + half);
  context.lineTo(point.x - half, point.y);
  context.closePath();
  if (fill) {
    context.fill();
  }
  context.stroke();
}

registerVisualizationLayerDefinition({
  identifier: "fontra.point.labels",
  name: "Contour labels",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 500,
  screenParameters: {
    strokeWidth: 1,
  },
  colors: {
    strokeColor: "rgba(44, 28, 44, 1)",
    badgeColor: "#FF00FF",
    textColor: "white",
  },
  colorsDarkMode: { strokeColor: "#FF00FF", badgeColor: "#FF00FF", textColor: "white" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawPointLabels(
      context,
      positionedGlyph,
      parameters,
      model,
      controller,
      getGizmoHiddenContourIndices(positionedGlyph, model),
      getCollapsedSidePointIndices(positionedGlyph, model)
    ),
});

// A collapsed side lies on the ribbon, already labelled.
function getCollapsedSidePointIndices(positionedGlyph, model) {
  const ribbonData = getTunniRibbonData(positionedGlyph, model);
  const path = positionedGlyph.glyph.path;
  const indices = new Set();
  for (const entry of ribbonData?.generated || []) {
    if (!(entry.pathContourIndex < path.numContours)) {
      continue;
    }
    const contour = ribbonData.contours?.find(
      (contour) => contour.id === entry.ribbonContourId
    );
    const collapsed = collapsedSideForSingleSided(contour?.singleSided);
    const pointMap = entry.pointMap || [];
    const numPoints = path.getNumPointsOfContour(entry.pathContourIndex);
    if (!collapsed || pointMap.length !== numPoints) {
      continue;
    }
    const sideAt = (index) => pointMap[(index + numPoints) % numPoints]?.side;
    for (let index = 0; index < numPoints; index++) {
      // Its handles have no side; named by their on-curve.
      if (
        sideAt(index) === collapsed ||
        (!sideAt(index) &&
          (sideAt(index - 1) === collapsed || sideAt(index + 1) === collapsed))
      ) {
        indices.add(path.getAbsolutePointIndex(entry.pathContourIndex, index));
      }
    }
  }
  return indices;
}

registerVisualizationLayerDefinition({
  identifier: "fontra.drag.readout",
  name: "sidebar.user-settings.glyph.dragreadout",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 650,
  screenParameters: { fontSize: 14, ...PLAQUE_SCREEN_PARAMETERS },
  colors: {
    textColor: "#333",
    textBgColor: "#FFFFFF",
    textBorderColor: "rgba(0, 0, 0, 0.25)",
    ribbonColor: "#0066FF",
    pathColor: "#22AA44",
  },
  colorsDarkMode: {
    textColor: "#EEE",
    textBgColor: "#333333",
    textBorderColor: "rgba(255, 255, 255, 0.25)",
    ribbonColor: "#4D94FF",
    pathColor: "#54D07D",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawDragReadout(context, positionedGlyph, parameters, model, controller),
});

registerVisualizationLayerDefinition({
  identifier: "fontra.measure.overlay",
  name: "Measure (Q)",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 650,
  screenParameters: {
    strokeWidth: 1,
    fontSize: 14,
    ...PLAQUE_SCREEN_PARAMETERS,
    ...LABEL_SCREEN_PARAMETERS,
  },
  colors: {
    ribbonColor: "#0066FF",
    pathColor: "#22AA44",
    ...LABEL_COLORS,
  },
  colorsDarkMode: {
    ribbonColor: "#4499FF",
    pathColor: "#44CC66",
    ...LABEL_COLORS_DARK_MODE,
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    drawMeasureOverlay(context, positionedGlyph, parameters, model, controller),
});

// TODO: we need drawing-tools.js
export function fillPill(context, cx, cy, length, height) {
  const radius = height / 2;
  const offset = length / 2 - radius;
  context.beginPath();
  context.arc(cx - offset, cy, radius, 0.5 * Math.PI, -0.5 * Math.PI, false);
  context.arc(cx + offset, cy, radius, -0.5 * Math.PI, 0.5 * Math.PI, false);
  context.fill();
}

export function fillCircle(context, cx, cy, radius) {
  context.beginPath();
  context.arc(cx, cy, radius, 0, 2 * Math.PI, false);
  context.fill();
}
