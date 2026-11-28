import { measureRuler } from "@fontra/core/marker-measure.js";
import { aimedDirection, getMarkers, markerKind } from "@fontra/core/marker-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import { BaseTool, shouldInitiateDrag } from "./edit-tools-base.js";
import {
  deleteMarkers,
  handleMarkerDrag,
  markerRulerGizmoKey,
  placeMarker,
  rulerPlacement,
} from "./marker-editing.js";
import { drawGizmo } from "./gizmo.js";
import {
  MARKER_LABEL_COLORS,
  LABEL_COLORS_DARK_MODE,
  LABEL_SCREEN_PARAMETERS,
  drawLabel,
} from "@fontra/core/canvas-labels.js";
import * as vector from "@fontra/core/vector.js";
import {
  MARKER_HOVER_COLORS,
  eachMarker,
  hoverParameters,
  traceTriangle,
} from "./visualization-layer-markers.js";
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
  strokeLine,
} from "./visualization-layer-definitions.js";

// A ruler measures every black and white span its line crosses. A click places it square to the nearest outline; it follows the cursor while held.

let thePowerRulerTool; // singleton

const POWER_RULER_IDENTIFIER = "fontra.power.ruler";

registerVisualizationLayerDefinition({
  identifier: POWER_RULER_IDENTIFIER,
  name: "sidebar.user-settings.glyph.powerruler",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 600,
  screenParameters: {
    strokeWidth: 1,
    intersectionRadius: 4,
    gripRadius: 4,
    hoverRingGap: 3,
    gizmoSize: 7,
    pixel: 1,
    ...LABEL_SCREEN_PARAMETERS,
  },
  colors: {
    strokeColor: "var(--editor-marker-rest-ruler)",
    ...MARKER_LABEL_COLORS,
    ...MARKER_HOVER_COLORS,
    intersectionColor: "var(--editor-marker-rest-ruler)",
    gizmoRestColor: "var(--editor-glyph-basic-node-gizmo-rest)",
    gripColor: "var(--editor-marker-rest-ruler)",
    selectedGripColor: "var(--editor-marker-rest-plaque-inverted)",
    gizmoHaloColor: "var(--editor-marker-gizmo-halo)",
  },
  colorsDarkMode: {
    strokeColor: "#FFF6",
    ...LABEL_COLORS_DARK_MODE,
    intersectionColor: "#F696",
    gripColor: "#6BFD",
    selectedGripColor: "#9EFF",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) =>
    thePowerRulerTool?.draw(context, positionedGlyph, parameters, model, controller),
});

// Side bearings plus the outline; with the CJK frame on, its four sides.
export function rulerExtraLines(editor, glyphController) {
  const extraLines = [];
  let doTopAndBottom = false;
  let left, right, top, bottom;
  if (editor.visualizationLayersSettings.model["fontra.cjk.design.frame"]) {
    doTopAndBottom = true;
    const { frameBottomLeft, frameHeight } =
      editor.cjkDesignFrame.cjkDesignFrameParameters;
    left = frameBottomLeft.x;
    right = glyphController.xAdvance - frameBottomLeft.x;
    bottom = frameBottomLeft.y;
    top = bottom + frameHeight;
  } else {
    left = 0;
    right = glyphController.xAdvance;
    top = editor.fontController.unitsPerEm;
    bottom = -editor.fontController.unitsPerEm;
  }

  for (const x of [left, right]) {
    extraLines.push({ p1: { x: x, y: bottom }, p2: { x: x, y: top } });
  }

  if (doTopAndBottom) {
    for (const y of [bottom, top]) {
      extraLines.push({ p1: { x: left, y: y }, p2: { x: right, y: y } });
    }
  }
  return extraLines;
}

// Also used by the pointer and marker tools.
export function rulerExtraLinesFor(editor, sceneController) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  return positionedGlyph ? rulerExtraLines(editor, positionedGlyph.glyph) : undefined;
}

export class PowerRulerTool extends BaseTool {
  iconPath = "tool-ruler";
  identifier = "power-ruler-tool";

  constructor(editor) {
    super(editor);
    thePowerRulerTool = this;
    this.placing = null;
  }

  draw(context, positionedGlyph, parameters, model, controller) {
    const extraLines = rulerExtraLines(this.editor, positionedGlyph.glyph);
    for (const { marker, geometry, isSelected, isHovered } of eachMarker(
      positionedGlyph,
      model,
      "ruler",
      { extraLines }
    )) {
      const drawn = isHovered ? hoverParameters(parameters) : parameters;
      drawRuler(context, drawn, geometry);
      drawGizmo(
        context,
        model.gizmoReveal,
        markerRulerGizmoKey(marker.id),
        geometry.basePoint,
        {
          ...drawn,
          gizmoColor: parameters.hoverLineColor,
          gizmoHaloColor: parameters.gizmoHaloColor,
        },
        { hint: true }
      );
    }
    if (this.placing) {
      const direction = aimedDirection({ angle: this.placing.angle });
      drawRuler(context, parameters, {
        ...measureRuler(
          positionedGlyph.glyph.flattenedPathHitTester,
          this.placing.at,
          direction,
          extraLines
        ),
      });
    }
  }

  haveHoveredGlyph(event) {
    const point = this.sceneController.localPoint(event);
    return !!this.sceneModel.glyphAtPoint(point);
  }

  // Only rulers; the marker tool handles other markers.
  rulerAtPoint(event) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return undefined;
    }
    const point = this.sceneController.localPoint(event);
    const target = this.sceneModel.markerAtPoint(
      point,
      this.sceneController.mouseClickMargin,
      positionedGlyph
    );
    if (!target) {
      return undefined;
    }
    const marker = getMarkers(this.sceneModel._getEditLayerGlyph(positionedGlyph)).find(
      (candidate) => candidate.id === target.markerId
    );
    return marker && markerKind(marker) === "ruler" ? marker : undefined;
  }

  handleHover(event) {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      this.editor.tools["pointer-tool"].handleHover(event);
      return;
    }
    const ruler = this.rulerAtPoint(event);
    this.sceneController.hoverSelection = ruler
      ? new Set([`marker/${ruler.id}`])
      : new Set();
    if (!ruler && this.haveHoveredGlyph(event)) {
      this.editor.tools["pointer-tool"].handleHover(event);
      return;
    }
    this.canvasController.requestUpdate();
    this.setCursor();
  }

  setCursor() {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      this.editor.tools["pointer-tool"].setCursor();
    } else {
      this.canvasController.canvas.style.cursor = "default";
    }
  }

  async handleDrag(eventStream, initialEvent) {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      await this.editor.tools["pointer-tool"].handleDrag(eventStream, initialEvent);
      return;
    }
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return;
    }

    const ruler = this.rulerAtPoint(initialEvent);
    if (ruler) {
      if (initialEvent.detail == 2 || initialEvent.myTapCount == 2) {
        eventStream.done();
        await deleteMarkers(this.sceneController, [ruler.id], "Delete Ruler");
        this.sceneController.selection = new Set();
        return;
      }
      this.sceneController.selection = new Set([`marker/${ruler.id}`]);
      if (await shouldInitiateDrag(eventStream, initialEvent)) {
        await handleMarkerDrag({
          sceneController: this.sceneController,
          eventStream,
          initialEvent,
          markerId: ruler.id,
          extraLines: rulerExtraLines(this.editor, positionedGlyph.glyph),
        });
      }
      return;
    }

    if (this.haveHoveredGlyph(initialEvent)) {
      await this.editor.tools["pointer-tool"].handleDrag(eventStream, initialEvent);
      return;
    }
    await this.placeRuler(eventStream, initialEvent, positionedGlyph);
  }

  // Written once on release: one undo step.
  async placeRuler(eventStream, initialEvent, positionedGlyph) {
    const glyphController = positionedGlyph.glyph;
    const extraLines = rulerExtraLines(this.editor, glyphController);
    const placementAt = (event) => {
      const point = this.sceneController.localPoint(event);
      return rulerPlacement(
        glyphController.flattenedPathHitTester,
        { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
        extraLines,
        event.shiftKey
      );
    };

    this.placing = placementAt(initialEvent);
    this.canvasController.requestUpdate();
    for await (const event of eventStream) {
      if (event.type === "mousemove" || event.type === "mouseup") {
        this.placing = placementAt(event) || this.placing;
        this.canvasController.requestUpdate();
      }
    }
    const placed = this.placing;
    this.placing = null;
    this.canvasController.requestUpdate();
    if (!placed) {
      return;
    }
    await placeMarker(
      this.sceneController,
      () => ({ kind: "ruler", ends: [], at: placed.at, angle: placed.angle }),
      "Place Ruler"
    );
  }

  handleKeyDown(event) {
    if (event.key === "Backspace") {
      const doomed = rulerIdsIn(this.sceneController.selection);
      if (doomed.length) {
        event.stopImmediatePropagation();
        deleteMarkers(this.sceneController, doomed, "Delete Ruler");
        this.sceneController.selection = new Set();
        return true;
      }
    }
    return super.handleKeyDown(event);
  }
}

function rulerIdsIn(selection) {
  return (parseSelection(selection || []).marker || []).map(String);
}

// Black spans read normally on the label, white spans inverted.
function drawRuler(context, parameters, { intersections, measurePoints }) {
  if (!intersections || intersections.length < 2) {
    return;
  }
  const p1 = intersections[0];
  const p2 = intersections.at(-1);

  context.lineWidth = parameters.strokeWidth;
  context.strokeStyle = parameters.strokeColor;
  strokeLine(context, p1.x, p1.y, p2.x, p2.y);

  // Triangles aim into the black; along the ruler when black is on neither or both sides.
  context.fillStyle = parameters.intersectionColor;
  const along = vector.normalizeVector(vector.subVectors(p2, p1));
  let winding = 0;
  for (const intersection of intersections) {
    const insideBefore = !!winding;
    winding += intersection.winding || 0;
    const insideAfter = !!winding;
    const into = insideBefore && !insideAfter ? -1 : 1;
    traceTriangle(
      context,
      { point: intersection, direction: { x: along.x * into, y: along.y * into } },
      parameters.intersectionRadius,
      0
    );
    context.fill();
  }

  for (const measurePoint of measurePoints) {
    if (measurePoint.distance < 0.1) {
      continue;
    }
    drawLabel(context, parameters, measurePoint, measurePoint.distance.toString(), {
      inverse: !measurePoint.inside,
    });
  }
}
