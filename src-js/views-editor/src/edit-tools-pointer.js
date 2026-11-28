import { applyLatchedPointerMode } from "./pointer-modes.js";
import {
  eventMatchesActionBaseKey,
  eventMatchesActionShortCut,
  makeHoldKeyRelease,
} from "@fontra/core/actions.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import {
  ChangeCollector,
  applyChange,
  consolidateChanges,
} from "@fontra/core/changes.js";
import { translate } from "@fontra/core/localization.js";
import { connectContours, toggleSmooth } from "@fontra/core/path-functions.js";
import {
  centeredRect,
  normalizeRect,
  offsetRect,
  pointInRect,
  rectSize,
} from "@fontra/core/rectangle.ts";
import {
  difference,
  isSuperset,
  symmetricDifference,
  union,
} from "@fontra/core/set-ops.js";
import {
  getRibbonData,
  parseEditableGeneratedHandleKey,
} from "@fontra/core/ribbon-model.js";
import { dragSnapPolicy } from "@fontra/core/snapping.js";
import { Transform } from "@fontra/core/transform.js";
import {
  assert,
  boolInt,
  enumerate,
  isMac,
  modulo,
  parseSelection,
  range,
} from "@fontra/core/utils.ts";
import { copyBackgroundImage, copyComponent } from "@fontra/core/var-glyph.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import * as vector from "@fontra/core/vector.js";
import {
  BASE_EXPAND_BEHAVIOR_NAME,
  createBaseExpandTargetEntries,
  getBaseExpandBehaviorName,
} from "./base-expand-editing.js";
import { EditBehaviorFactory } from "./edit-behavior.js";
import { BaseTool, shouldInitiateDrag } from "./edit-tools-base.js";
import { handlesEqual } from "./edit-tools-pen.js";
import {
  HANDLE_LENGTH_BEHAVIOR_NAME,
  createHandleLengthTargetEntries,
  getHandleLengthBehaviorName,
} from "./handle-length-editing.js";
import { rulerExtraLinesFor } from "./edit-tools-power-ruler.js";
import { deleteMarkers, handleMarkerDrag, unaimMarker } from "./marker-editing.js";

import { MeasureInteraction } from "./measure-interactions.js";
import { getPinPoint } from "./panel-transformation.js";
import {
  POINT_SLIDE_BEHAVIOR_NAME,
  createPointSlideTargetEntries,
  getPointSlideBehaviorName,
} from "./point-slide-editing.js";
import { equalGlyphSelection } from "./scene-controller.js";
import {
  resetPanelGeneratedHandle,
  resetPanelEdgePoints,
} from "./ribbon-panel-edits.js";
import {
  createEditableGeneratedHandleTargetEntries,
  createEditableGeneratedPointTargetEntries,
  createRibbonEdgePointTargetEntries,
  getSelectionTargetKinds,
  getRibbonModifierBehaviorName,
  getRibbonEdgePointBehaviorName,
  hasRibbonPointSelection,
  isFixedEdgePointBehaviorName,
  makeRibbonModifierOptions,
  makeRibbonPointKey,
  makeRibbonPointTargetEntry,
  makeRibbonTensionAwareTargetEntry,
  parseRibbonPointKey,
  toggleRibbonSmooth,
} from "./ribbon-editing.js";
import {
  SnappingSession,
  draggedPointsAreCorners,
  constraintLineForDelta,
  draggedSnapPositions,
  landedSnapAnchors,
  selectedPointIndices,
} from "./snapping-interactions.js";
import {
  createTensionAwareTargetEntries,
  getTensionAwareBehaviorName,
  isPathTensionAwareBehaviorName,
  isRibbonTensionAwareBehaviorName,
} from "./tension-aware-editing.js";
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
  strokeRoundNode,
  strokeSquareNode,
} from "./visualization-layer-definitions.js";
import {
  findTunniGizmo,
  isTunniOnCurveType,
  tunniGizmoContourKey,
  TunniGizmoReveal,
} from "./tunni-gizmos.js";
import { GIZMO_TUNING } from "./gizmo.js";
import {
  equalizeSegmentDistances,
  equalizeRibbonTunniTensions,
  handleGeneratedTunniCommand,
  handleGeneratedTunniDrag,
  handleRibbonTunniDrag,
  handleTunniDrag,
} from "./tunni-interactions.js";

const MARKER_AIM_REVEAL_MS = 500;
// Screen-pixel radius for showing a ray's aim handle.
const MARKER_AIM_REVEAL_RADIUS = 24;

const transformHandleMargin = 6;
const transformHandleSize = 8;
const rotationHandleSizeFactor = 1.2;
const REALTIME_EDGE_POINT_TANGENT_ACTION = "action.realtime.edge-point-tangent";
const REALTIME_FIXED_EDGE_POINT_ACTION = "action.realtime.fixed-edge-point";
const REALTIME_FIXED_EDGE_POINT_COMPRESS_ACTION =
  "action.realtime.fixed-edge-point-compress";
const REALTIME_TENSION_AWARE_ACTION = "action.realtime.tension-aware";
const REALTIME_INDEPENDENT_EDGE_POINT_ACTION = "action.realtime.independent-edge-point";
const REALTIME_POWER_TENSION_AWARE_ACTION = "action.realtime.power-tension-aware";
const REALTIME_POINT_SLIDE_ACTION = "action.realtime.point-slide";
const REALTIME_HANDLE_LENGTH_ACTION = "action.realtime.handle-length";

const REALTIME_MODIFIER_ACTIONS = [
  {
    action: REALTIME_EDGE_POINT_TANGENT_ACTION,
    modeProperty: "tangentEdgePointMode",
  },
  {
    action: REALTIME_FIXED_EDGE_POINT_ACTION,
    modeProperty: "fixedEdgePointMode",
  },
  {
    action: REALTIME_FIXED_EDGE_POINT_COMPRESS_ACTION,
    modeProperty: "fixedEdgePointCompressMode",
  },
  {
    action: REALTIME_TENSION_AWARE_ACTION,
    modeProperty: "tensionAwareMode",
    // Alt with X or C is the proportional drag, so Alt may be pressed first.
    acceptsAlt: true,
  },
  {
    action: REALTIME_INDEPENDENT_EDGE_POINT_ACTION,
    modeProperty: "independentEdgePointMode",
  },
  {
    action: REALTIME_POWER_TENSION_AWARE_ACTION,
    modeProperty: "powerTensionAwareMode",
    acceptsAlt: true,
  },
  {
    action: REALTIME_POINT_SLIDE_ACTION,
    modeProperty: "pointSlideMode",
  },
  {
    action: REALTIME_HANDLE_LENGTH_ACTION,
    modeProperty: "handleLengthMode",
  },
];

export class PointerTools {
  identifier = "pointer-tools";
  subTools = [PointerTool, PointerToolScale];
}

export class PointerTool extends BaseTool {
  iconPath = "tool-pointer";
  identifier = "pointer-tool";

  constructor(...args) {
    super(...args);
    this.measureInteraction = new MeasureInteraction(this);
    this.tangentEdgePointMode = false;
    this.fixedEdgePointMode = false;
    this.fixedEdgePointCompressMode = false;
    this.tensionAwareMode = false;
    this.independentEdgePointMode = false;
    this.powerTensionAwareMode = false;
    this.pointSlideMode = false;
    this.handleLengthMode = false;
    this._realtimeModifierKeyUpHandlers = new Map();
    this._boundRealtimeModifierWindowBlur = null;
    // A chip-enabled mode has no key hold to cancel Alt's keyup (`makeHoldKeyRelease`).
    window.addEventListener("keyup", (event) => {
      if (
        event.key === "Alt" &&
        this.sceneController.selectedTool === this &&
        this._altBelongsToTensionAware()
      ) {
        event.preventDefault();
      }
    });
    // One reveal per scene, read by the drawing layers; every pointer tool must use it.
    this.sceneModel.gizmoReveal ??= new TunniGizmoReveal(() =>
      this.canvasController.requestUpdate()
    );
  }

  get gizmoReveal() {
    return this.sceneModel.gizmoReveal;
  }

  // Nearest gizmo: Tunni or ray aim handle, each found independently.
  _findGizmo(point, radius, positionedGlyph, aimRadius = radius) {
    const tunni = this._findTunniGizmo(point, radius, positionedGlyph);
    const pixel = this.sceneController.onePixelUnit;
    const aim = this.sceneModel.markerAimGizmoAtPoint(
      point,
      aimRadius,
      positionedGlyph,
      pixel
    );
    return aim && (!tunni || aim.distance < tunni.distance) ? aim : tunni;
  }

  _findTunniGizmo(point, radius, positionedGlyph) {
    return findTunniGizmo(
      { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
      radius,
      {
        path: positionedGlyph.glyph.path,
        ribbonData: this.sceneModel._getEditLayerRibbonData(positionedGlyph),
        settingsModel: this.editor.visualizationLayersSettings.model,
      }
    );
  }

  // The contour whose on-curve gizmos are revealed: the hovered segment's, or the shown one while on its gizmos.
  _hoveredTunniContour(point, size, gizmo) {
    // On a shown gizmo, or on the hint ring of a hidden one.
    if (
      gizmo &&
      isTunniOnCurveType(gizmo.type) &&
      (this.gizmoReveal.isContourArmed(tunniGizmoContourKey(gizmo.key)) ||
        gizmo.distance <= GIZMO_TUNING.clickRadius * this.sceneController.onePixelUnit)
    ) {
      return tunniGizmoContourKey(gizmo.key);
    }
    const pathHit = this.sceneModel.pathHitAtPoint(point, size);
    if (Number.isInteger(pathHit?.contourIndex)) {
      const kind = this.sceneModel.isGeneratedPathContour(pathHit.contourIndex)
        ? "generated"
        : "basic";
      return `${kind}:${pathHit.contourIndex}`;
    }
    for (const key of this.sceneModel.ribbonSegmentSelectionAtPoint(point, size)) {
      const parsed = parseRibbonPointKey(key);
      if (parsed) {
        return `ribbon:${parsed.contourId}`;
      }
    }
    return null;
  }

  handleHover(event) {
    if (this.measureInteraction.handleHover(event)) {
      this.sceneController.hoveredGeneratedSegment = undefined;
      return;
    }
    const sceneController = this.sceneController;
    const point = sceneController.localPoint(event);
    const size = sceneController.mouseClickMargin;
    const selRect = centeredRect(point.x, point.y, size);
    const { selection, pathHit } = this.sceneModel.selectionAtPoint(
      point,
      size,
      sceneController.selection,
      sceneController.hoverSelection,
      this._ordinaryAltKey(event)
    );

    this.sceneController.sceneModel.showTransformSelection = true;

    let insertHandles = null;

    if (
      this.sceneModel.canEdit &&
      this._ordinaryAltKey(event) &&
      pathHit?.segment.points.length == 2
    ) {
      ({ insertHandles } = this.editor
        .getPenTool()
        .getInsertHandlesFromPathHit(pathHit));

      sceneController.hoverSelection = new Set();
      sceneController.hoverPathHit = undefined;
    } else {
      sceneController.hoverSelection = selection;
      sceneController.hoverPathHit = pathHit;
    }

    // Alt over a straight ribbon segment previews its handles.
    this.editor.tools["ribbon-pen-tool"]._updateInsertHandlesPreview(
      this.sceneModel.canEdit && !insertHandles && this._ordinaryAltKey(event)
        ? event
        : {}
    );
    if (this.sceneModel.ribbonInsertHandles) {
      sceneController.hoverSelection = new Set();
      sceneController.hoverPathHit = undefined;
    }
    sceneController.hoveredGeneratedSegment = sceneController.hoverSelection.size
      ? undefined
      : this.sceneModel.generatedSegmentAtPoint(point, size);

    if (!handlesEqual(insertHandles, this.sceneModel.pathInsertHandles)) {
      this.sceneModel.pathInsertHandles = insertHandles;
      this.canvasController.requestUpdate();
    }

    if (!sceneController.hoverSelection.size && !sceneController.hoverPathHit) {
      sceneController.hoveredGlyph = this.sceneModel.glyphAtPoint(point);
    } else {
      sceneController.hoveredGlyph = undefined;
    }

    this.sceneController.sceneModel.showTransformSelection = true;

    const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
    const pixel = sceneController.onePixelUnit;
    const gizmo = positionedGlyph
      ? this._findGizmo(
          point,
          GIZMO_TUNING.revealRadius * pixel,
          positionedGlyph,
          MARKER_AIM_REVEAL_RADIUS * pixel
        )
      : null;
    const hot = !!gizmo && gizmo.distance <= GIZMO_TUNING.clickRadius * pixel;
    this.gizmoReveal.hover(gizmo?.key ?? null, {
      hot,
      ...(gizmo?.kind === "marker-aim" ? { delay: MARKER_AIM_REVEAL_MS } : {}),
    });
    this.gizmoReveal.hoverContour(this._hoveredTunniContour(point, size, gizmo));
    if (
      hot &&
      this.gizmoReveal.isArmed(gizmo.key) &&
      !this._ribbonPointUnder(point, size)
    ) {
      // Crosshair moves on-curves; pointer reshapes between them.
      this.canvasController.canvas.style.cursor = isTunniOnCurveType(gizmo.type)
        ? "crosshair"
        : "pointer";
      return;
    }

    const resizeHandle = this.getResizeHandle(event, sceneController.selection);
    const rotationHandle = !resizeHandle
      ? this.getRotationHandle(event, sceneController.selection)
      : undefined;
    if (this.sceneController.sceneModel.hoverResizeHandle != resizeHandle) {
      this.sceneController.sceneModel.hoverResizeHandle = resizeHandle;
      this.canvasController.requestUpdate();
    }
    if (rotationHandle) {
      this.setCursorForRotationHandle(rotationHandle);
    } else if (resizeHandle) {
      this.setCursorForResizeHandle(resizeHandle);
    } else {
      this.setCursor();
    }
  }

  // Pressing a ribbon gizmo selects its segment's two points; generated gizmos select nothing.
  _ribbonPointUnder(point, size) {
    return (
      this.sceneModel.ribbonPointAtPoint(
        point,
        size,
        parseSelection(this.sceneController.selection)
      ).size > 0
    );
  }

  _selectTunniGizmoOwner(gizmo, { basic = false } = {}) {
    const keys = new Set();
    const segment = gizmo.segment;
    if (basic && gizmo.kind === "basic" && segment) {
      // Selects the segment's two on-curves, like clicking the segment.
      for (const pointIndex of [
        segment.parentPointIndices[0],
        segment.parentPointIndices.at(-1),
      ]) {
        keys.add(`point/${pointIndex}`);
      }
    } else if (gizmo.kind === "ribbon" && segment) {
      for (const pointId of [segment.startPointId, segment.endPointId]) {
        if (pointId !== undefined) {
          keys.add(makeRibbonPointKey(gizmo.contourId, pointId));
        }
      }
    }
    if (keys.size) {
      this.sceneController.selection = keys;
    }
  }

  async _handleGizmoDrag(gizmo, eventStream, initialEvent, options) {
    if (gizmo.kind !== "marker-aim" && gizmo.kind !== "marker-ruler") {
      await this._handleTunniGizmoDrag(gizmo, eventStream, initialEvent, options);
      return;
    }
    this.gizmoReveal.setDragged(gizmo.key);
    try {
      await handleMarkerDrag({
        sceneController: this.sceneController,
        eventStream,
        initialEvent,
        markerId: gizmo.markerId,
        endIndex: gizmo.endIndex,
        ...(gizmo.kind === "marker-ruler"
          ? { extraLines: rulerExtraLinesFor(this.editor, this.sceneController) }
          : { aimNow: true }),
      });
    } finally {
      this.gizmoReveal.setDragged(null);
    }
  }

  async _handleTunniGizmoDrag(
    gizmo,
    eventStream,
    initialEvent,
    { dragConfirmed = false } = {}
  ) {
    const sceneController = this.sceneController;
    const equalize = initialEvent.ctrlKey && initialEvent.shiftKey;
    if (gizmo.kind === "generated" && initialEvent.detail >= 2) {
      await handleGeneratedTunniCommand({
        sceneController,
        gizmoHit: gizmo,
        command: "reset",
      });
      return;
    }
    if (gizmo.kind === "ribbon" && gizmo.type === "tunni" && equalize) {
      await equalizeRibbonTunniTensions({ sceneController, tunniHit: gizmo });
      return;
    }
    if (gizmo.kind === "basic" && gizmo.type === "curvature" && equalize) {
      await equalizeSegmentDistances(
        gizmo.segment,
        gizmo.segment.points.map(({ x, y }) => ({ x, y })),
        sceneController
      );
      return;
    }
    // Equalizing keeps the selection; otherwise select the owner.
    this._selectTunniGizmoOwner(gizmo);
    // Curvature gizmos engage on drag; a click selects the segment, Ctrl+Shift+click on a generated one equalizes.
    if (
      CURVATURE_GIZMO_TYPES.has(gizmo.type) &&
      !dragConfirmed &&
      !(await shouldInitiateDrag(eventStream, initialEvent))
    ) {
      if (equalize && gizmo.kind === "generated") {
        await handleGeneratedTunniCommand({
          sceneController,
          gizmoHit: gizmo,
          command: "equalize",
        });
      } else {
        this._selectTunniGizmoOwner(gizmo, { basic: true });
      }
      return;
    }
    this.gizmoReveal.setDragged(gizmo.key);
    if (gizmo.kind === "generated") {
      // Re-read from live geometry each frame, even with the label layer off.
      this.sceneModel.generatedCurvatureDragTarget =
        gizmo.type === "generated-curvature"
          ? makeGeneratedCurvatureDragTarget(gizmo)
          : null;
      try {
        await handleGeneratedTunniDrag({
          sceneController,
          eventStream,
          initialEvent,
          gizmoHit: gizmo,
        });
      } finally {
        this.sceneModel.generatedCurvatureDragTarget = null;
        this.gizmoReveal.setDragged(null);
      }
      return;
    }

    if (gizmo.kind === "ribbon") {
      this.sceneModel.tunniDragTarget = makeRibbonTunniDragTarget(gizmo);
      try {
        await handleRibbonTunniDrag({
          sceneController,
          eventStream,
          initialEvent,
          tunniHit: gizmo,
        });
      } finally {
        this.sceneModel.tunniDragTarget = null;
        this.gizmoReveal.setDragged(null);
      }
      return;
    }

    this.sceneModel.tunniDragTarget = makePathTunniDragTarget(gizmo);
    try {
      await handleTunniDrag({ sceneController, eventStream, initialEvent, gizmo });
    } finally {
      this.sceneModel.tunniDragTarget = null;
      this.gizmoReveal.setDragged(null);
    }
  }

  setCursorForRotationHandle(handleName) {
    this.setCursor(`url('/images/cursor-rotate-${handleName}.svg') 16 16, auto`);
  }

  setCursorForResizeHandle(handleName) {
    if (handleName === "bottom-left" || handleName === "top-right") {
      this.setCursor("nesw-resize");
    } else if (handleName === "bottom-right" || handleName === "top-left") {
      this.setCursor("nwse-resize");
    } else if (handleName === "bottom-center" || handleName === "top-center") {
      this.setCursor("ns-resize");
    } else if (handleName === "middle-left" || handleName === "middle-right") {
      this.setCursor("ew-resize");
    } else {
      this.setCursor();
    }
  }

  setCursor(cursor = undefined) {
    if (cursor) {
      this.canvasController.canvas.style.cursor = cursor;
    } else {
      // The layer check applies only to hover.
      if (
        this.sceneController.hoverSelection?.size ||
        this.sceneController.hoverPathHit
      ) {
        this.canvasController.canvas.style.cursor = "pointer";
      } else {
        this.canvasController.canvas.style.cursor = "default";
      }
    }
  }

  async handleDrag(eventStream, initialEvent) {
    if (this.measureInteraction.isActive) {
      return;
    }
    // A hover may have set the preview before X or C.
    if (this.sceneModel.pathInsertHandles && !this._ordinaryAltKey(initialEvent)) {
      this.sceneModel.pathInsertHandles = null;
    }
    if (this.sceneModel.pathInsertHandles) {
      await this.editor.getPenTool().handleInsertHandles();
      return;
    }
    if (this.sceneModel.ribbonInsertHandles) {
      delete this.sceneModel.ribbonInsertHandles;
      const ribbonPen = this.editor.tools["ribbon-pen-tool"];
      const centerlineHit = this._ordinaryAltKey(initialEvent)
        ? ribbonPen._hitTestRibbonCenterline(initialEvent)
        : null;
      if (centerlineHit?.isLineSegment) {
        await ribbonPen._handleInsertRibbonHandles(centerlineHit);
        return;
      }
    }

    const sceneController = this.sceneController;
    const initialSelection = sceneController.selection;
    const point = sceneController.localPoint(initialEvent);
    const size = sceneController.mouseClickMargin;
    const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
    // Only shown gizmos are reachable; ribbon points under the pointer win.
    const gizmo = positionedGlyph
      ? this._findGizmo(
          point,
          GIZMO_TUNING.clickRadius * sceneController.onePixelUnit,
          positionedGlyph
        )
      : null;
    // Only generated gizmos handle double-click (reset); others pass it to the segment below.
    const passesDoubleClick =
      gizmo?.kind !== "generated" &&
      (initialEvent.detail >= 2 || initialEvent.myTapCount == 2);
    // Ribbon points outrank gizmos: a generated gizmo can sit on one.
    const gizmoTakesPress =
      gizmo &&
      this.gizmoReveal.isArmed(gizmo.key) &&
      !this._ribbonPointUnder(point, size);
    // A second press soon after a click counts as a double-click; only a stationary one selects the segment.
    let dragConfirmed = false;
    if (gizmoTakesPress && passesDoubleClick) {
      dragConfirmed = await shouldInitiateDrag(eventStream, initialEvent);
    }
    if (gizmoTakesPress && (!passesDoubleClick || dragConfirmed)) {
      await this._handleGizmoDrag(gizmo, eventStream, initialEvent, {
        dragConfirmed,
      });
      return;
    }

    const resizeHandle = this.getResizeHandle(initialEvent, initialSelection);
    const rotationHandle = this.getRotationHandle(initialEvent, initialSelection);
    if (resizeHandle || rotationHandle) {
      sceneController.sceneModel.clickedTransformSelectionHandle =
        resizeHandle || rotationHandle;
      await this.handleBoundsTransformSelection(
        initialSelection,
        eventStream,
        initialEvent,
        !!rotationHandle
      );
      delete sceneController.sceneModel.clickedTransformSelectionHandle;
      initialEvent.preventDefault();
      return;
    }

    const { selection, pathHit, isSegment } = this.sceneModel.selectionAtPoint(
      point,
      size,
      sceneController.selection,
      sceneController.hoverSelection,
      this._ordinaryAltKey(initialEvent)
    );
    let initialClickedPointIndex;
    let initialClickedRibbonPointKey;
    let initialClickedRibbonEdgePointKey;
    let initialClickedGeneratedKey;
    if (!pathHit) {
      const {
        point: pointIndices,
        ribbonPoint,
        ribbonEdgePoint,
        editableGeneratedPoint,
        editableGeneratedHandle,
      } = parseSelection(selection);
      if (pointIndices?.length) {
        initialClickedPointIndex = pointIndices[0];
      }
      if (ribbonPoint?.length) {
        const [contourId, pointId] = ribbonPoint[0].split("/").map(Number);
        initialClickedRibbonPointKey = makeRibbonPointKey(contourId, pointId);
      }
      if (ribbonEdgePoint?.length) {
        initialClickedRibbonEdgePointKey = `ribbonEdgePoint/${ribbonEdgePoint[0]}`;
      }
      if (editableGeneratedPoint?.length) {
        initialClickedGeneratedKey = `editableGeneratedPoint/${editableGeneratedPoint[0]}`;
      } else if (editableGeneratedHandle?.length) {
        initialClickedGeneratedKey = `editableGeneratedHandle/${editableGeneratedHandle[0]}`;
      }
    }
    if (initialEvent.detail == 2 || initialEvent.myTapCount == 2) {
      initialEvent.preventDefault(); // don't let our dbl click propagate to other elements
      eventStream.done();
      await this.handleDoubleClick(selection, point, initialEvent);
      return;
    }

    // Marker grips start marker drags (marker-editing.js).
    const clickedMarker = parseSelection(selection).marker || [];
    const clickedMarkerEnd = parseSelection(selection).markerEnd || [];
    if (clickedMarker.length || clickedMarkerEnd.length) {
      const [markerId, endIndex] = clickedMarkerEnd.length
        ? String(clickedMarkerEnd[0]).split("/")
        : [String(clickedMarker[0]), undefined];
      if (initialEvent.ctrlKey) {
        eventStream.done();
        const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
        if (positionedGlyph) {
          await unaimMarker(
            sceneController,
            markerId,
            positionedGlyph.glyph.flattenedPath
          );
        }
        return;
      }
      if (await shouldInitiateDrag(eventStream, initialEvent)) {
        await handleMarkerDrag({
          sceneController,
          eventStream,
          initialEvent,
          markerId,
          endIndex:
            endIndex === undefined || isNaN(Number(endIndex))
              ? endIndex
              : parseInt(endIndex, 10),
          // Takes its angle as the ruler tool does, side bearings included.
          extraLines: rulerExtraLinesFor(this.editor, sceneController),
        });
      }
      return;
    }

    if (!this.sceneSettings.selectedGlyph?.isEditing) {
      this.sceneSettings.selectedGlyph = this.sceneModel.glyphAtPoint(point);
      eventStream.done();
      return;
    }

    let initiateDrag = false;
    let initiateRectSelect = false;

    const modeFunc = getSelectModeFunction(initialEvent);
    const newSelection =
      isSegment && modeFunc === symmetricDifference
        ? toggleSegmentSelection(sceneController.selection, selection)
        : modeFunc(sceneController.selection, selection);
    const cleanSel = selection;
    // Under Shift+Z, Shift means turn; an unselected handle is selected only for its drag.
    const turnsHandle =
      initialEvent.shiftKey &&
      this.tangentEdgePointMode &&
      !!parseSelection(selection).editableGeneratedHandle?.length;
    const selectionToRestore =
      turnsHandle && !isSuperset(sceneController.selection, cleanSel)
        ? sceneController.selection
        : null;
    // Alt does not reselect (Alt-drag moves the selection), except on a component's tCenter. Shift+Alt does not toggle.
    if (turnsHandle) {
      if (selectionToRestore) {
        sceneController.selection = cleanSel;
      }
    } else if (
      !selection.size ||
      (initialEvent.shiftKey && !this._ordinaryAltKey(initialEvent)) ||
      !isSuperset(sceneController.selection, cleanSel)
    ) {
      this._selectionBeforeSingleClick = sceneController.selection;
      sceneController.selection = newSelection;
    }

    if (isSuperset(sceneController.selection, cleanSel)) {
      initiateDrag = true;
    }
    if (!selection.size) {
      initiateRectSelect = true;
    }

    if (initiateRectSelect || initiateDrag) {
      if (!(await shouldInitiateDrag(eventStream, initialEvent))) {
        initiateRectSelect = false;
        initiateDrag = false;
        if (selectionToRestore) {
          sceneController.selection = selectionToRestore;
        }
        if (!selection.size) {
          const selectedGlyph = this.sceneModel.glyphAtPoint(point);
          if (
            selectedGlyph &&
            !equalGlyphSelection(selectedGlyph, this.sceneSettings.selectedGlyph)
          ) {
            this.sceneSettings.selectedGlyph = selectedGlyph;
            eventStream.done();
            return;
          }
        }
      }
    }

    sceneController.hoveredGlyph = undefined;
    if (initiateRectSelect) {
      return await this.handleRectSelect(eventStream, initialEvent, initialSelection);
    } else if (initiateDrag) {
      this.sceneController.sceneModel.initialClickedPointIndex =
        initialClickedPointIndex;
      this.sceneController.sceneModel.initialClickedRibbonPointKey =
        initialClickedRibbonPointKey;
      this.sceneController.sceneModel.initialClickedRibbonEdgePointKey =
        initialClickedRibbonEdgePointKey;
      this.sceneController.sceneModel.initialClickedGeneratedKey =
        initialClickedGeneratedKey;
      const result = await this.handleDragSelection(eventStream, initialEvent);
      delete this.sceneController.sceneModel.initialClickedPointIndex;
      delete this.sceneController.sceneModel.initialClickedRibbonPointKey;
      delete this.sceneController.sceneModel.initialClickedRibbonEdgePointKey;
      delete this.sceneController.sceneModel.initialClickedGeneratedKey;
      delete this.sceneController.sceneModel.ribbonDragBehaviorName;
      delete this.sceneController.sceneModel.baseExpandGhostPath;
      if (selectionToRestore) {
        sceneController.selection = selectionToRestore;
      }
      return result;
    }
  }

  async handleDoubleClick(selection, point, event) {
    const sceneController = this.sceneController;
    if (!sceneController.hoverPathHit && (!selection || !selection.size)) {
      const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
      if (positionedGlyph?.isUndefined) {
        sceneController._dispatchEvent("doubleClickedUndefinedGlyph");
      } else {
        const selectedGlyph = this.sceneModel.glyphAtPoint(point);
        this.sceneSettings.selectedGlyph = selectedGlyph
          ? { ...selectedGlyph, isEditing: true }
          : undefined;
      }
    } else {
      const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;
      const clickedSelection = parseSelection(selection || []);
      const doomedMarkers = [
        ...(clickedSelection.marker || []).map(String),
        ...(clickedSelection.markerEnd || []).map((key) => String(key).split("/")[0]),
      ];
      if (doomedMarkers.length) {
        await deleteMarkers(sceneController, doomedMarkers);
        return;
      }
      if (clickedSelection.editableGeneratedHandle?.length) {
        await this.handleEditableGeneratedHandlesDoubleClick(selection);
        return;
      }
      if (clickedSelection.ribbonEdgePoint?.length) {
        await this.handleRibbonEdgePointsDoubleClick(selection);
        return;
      }
      if (hasRibbonPointSelection(sceneController.selection)) {
        // Double-click on the centerline selects the contour; on a point toggles smooth.
        const size = sceneController.mouseClickMargin;
        const directPointHit = this.sceneModel.ribbonPointAtPoint(point, size);
        if (!directPointHit.size) {
          const segmentHit = this.sceneModel.ribbonSegmentSelectionAtPoint(point, size);
          if (segmentHit.size) {
            const ribbonData = this.sceneModel._getEditLayerRibbonData(
              this.sceneModel.getSelectedPositionedGlyph()
            );
            const newSelection = new Set();
            for (const key of segmentHit) {
              const { contourId } = parseRibbonPointKey(key);
              const contour = ribbonData?.contours?.find(
                (candidate) => candidate.id === contourId
              );
              for (const contourPoint of contour?.points || []) {
                if (!contourPoint.type) {
                  newSelection.add(makeRibbonPointKey(contourId, contourPoint.id));
                }
              }
            }
            if (newSelection.size) {
              this._selectionBeforeSingleClick = undefined;
              sceneController.selection = newSelection;
              return;
            }
          }
        }
        await this.handleRibbonPointsDoubleClick();
      }
      const {
        point: pointIndices,
        component: componentIndices,
        anchor: anchorIndices,
        guideline: guidelineIndices,
        // TODO: Font Guidelines
        // fontGuideline: fontGuidelineIndices,
      } = parseSelection(sceneController.selection);
      if (componentIndices?.length && !pointIndices?.length && !anchorIndices?.length) {
        componentIndices.sort();
        sceneController.doubleClickedComponentIndices = componentIndices;
        sceneController._dispatchEvent("doubleClickedComponents");
      } else if (
        anchorIndices?.length &&
        !pointIndices?.length &&
        !componentIndices?.length
      ) {
        anchorIndices.sort();
        sceneController.doubleClickedAnchorIndices = anchorIndices;
        sceneController._dispatchEvent("doubleClickedAnchors");
      } else if (
        guidelineIndices?.length &&
        !pointIndices?.length &&
        !componentIndices?.length
      ) {
        guidelineIndices.sort();
        sceneController.doubleClickedGuidelineIndices = guidelineIndices;
        sceneController._dispatchEvent("doubleClickedGuidelines");
      } else if (pointIndices?.length && !sceneController.hoverPathHit) {
        await this.handlePointsDoubleClick(pointIndices);
      } else if (sceneController.hoverPathHit) {
        const contourIndex = sceneController.hoverPathHit.contourIndex;
        const startPoint = instance.path.getAbsolutePointIndex(contourIndex, 0);
        const endPoint = instance.path.contourInfo[contourIndex].endPoint;
        const newSelection = new Set();
        for (const i of range(startPoint, endPoint + 1)) {
          const pointType = instance.path.pointTypes[i] & VarPackedPath.POINT_TYPE_MASK;
          if (pointType === VarPackedPath.ON_CURVE) {
            newSelection.add(`point/${i}`);
          }
        }
        const selection = this._selectionBeforeSingleClick || sceneController.selection;
        this._selectionBeforeSingleClick = undefined;
        const modeFunc = getSelectModeFunction(event);
        sceneController.selection = modeFunc(selection, newSelection);
      }
    }
  }

  async handleRibbonPointsDoubleClick() {
    const selection = this.sceneController.selection;
    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        toggleRibbonSmooth(layerGlyph, selection);
      }
      return translate("edit-tools-pointer.undo.toggle-smooth");
    });
  }

  // Double-click resets a generated handle, like the panel.
  async handleEditableGeneratedHandlesDoubleClick(selection) {
    for (const key of parseSelection(selection).editableGeneratedHandle || []) {
      const handle = parseEditableGeneratedHandleKey(`editableGeneratedHandle/${key}`);
      await resetPanelGeneratedHandle(
        this.sceneController,
        {
          ...handle,
          contourId: Number(handle.contourId),
          pointId: Number(handle.pointId),
        },
        translate("sidebar.ribbon-parameters.undo.reset-this-handle")
      );
    }
    this.sceneController.selection = new Set(selection);
  }

  async handleRibbonEdgePointsDoubleClick(selection) {
    const edgePoints = (parseSelection(selection).ribbonEdgePoint || []).map((key) => {
      const [contourId, pointId, side] = `${key}`.split("/");
      return { contourId: Number(contourId), pointId: Number(pointId), side };
    });
    await resetPanelEdgePoints(
      this.sceneController,
      edgePoints,
      { part: "slide" },
      translate("sidebar.ribbon-parameters.undo.reset-slide")
    );
    this.sceneController.selection = new Set(selection);
  }

  async handlePointsDoubleClick(pointIndices) {
    let newPointType;
    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        newPointType = toggleSmooth(layerGlyph.path, pointIndices, newPointType);
      }
      return translate("edit-tools-pointer.undo.toggle-smooth");
    });
  }

  async handleRectSelect(eventStream, initialEvent, initialSelection) {
    const sceneController = this.sceneController;
    const initialPoint = sceneController.localPoint(initialEvent);
    for await (const event of eventStream) {
      const modifierEvent = sceneController.applicationSettings
        .rectSelectLiveModifierKeys
        ? event
        : initialEvent;
      const currentPoint = sceneController.localPoint(event);
      const selRect = normalizeRect({
        xMin: initialPoint.x,
        yMin: initialPoint.y,
        xMax: currentPoint.x,
        yMax: currentPoint.y,
      });
      const selection = this.sceneModel.selectionAtRect(
        selRect,
        modifierEvent.altKey ? (point) => !!point.type : (point) => !point.type
      );
      const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
      sceneController.selectionRect = offsetRect(
        selRect,
        -positionedGlyph.x,
        -positionedGlyph.y
      );

      const modeFunc = getSelectModeFunction(modifierEvent);
      sceneController.selection = modeFunc(initialSelection, selection);
    }
    sceneController.selectionRect = undefined;
    this._selectionBeforeSingleClick = undefined;
  }

  async handleDragSelection(eventStream, initialEvent) {
    this.sceneController.sceneModel.showTransformSelection = false;
    this._selectionBeforeSingleClick = undefined;
    const sceneController = this.sceneController;
    await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const initialPoint = sceneController.selectedGlyphPoint(initialEvent);
      const targetKinds = getSelectionTargetKinds(sceneController.selection);
      // Read once; each layer's ribbon entry resolves ids against it by structural ordinal.
      const editingLayers = sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      const editLayerName = sceneController.sceneSettings.editLayerName;
      const editLayerGlyph =
        editingLayers[editLayerName] || Object.values(editingLayers)[0];
      const referenceRibbonData = getRibbonData(editLayerGlyph);
      const getRealtimeModifiers = () => ({
        fixedEdgePointMode: this.fixedEdgePointMode,
        fixedEdgePointCompressMode: this.fixedEdgePointCompressMode,
        tangentEdgePointMode: this.tangentEdgePointMode,
        tensionAwareMode: this.tensionAwareMode,
        independentEdgePointMode: this.independentEdgePointMode,
        powerTensionAwareMode: this.powerTensionAwareMode,
        pointSlideMode: this.pointSlideMode,
        handleLengthMode: this.handleLengthMode,
      });
      const getSelectionBehaviorName = (rawEvent) => {
        const tensionAwareName = getTensionAwareBehaviorName(
          getRealtimeModifiers(),
          targetKinds,
          rawEvent
        );
        if (tensionAwareName) return tensionAwareName;
        // Under X or C, Alt belongs to the proportional drag.
        const event = this._withOrdinaryAltKey(rawEvent);
        return getOrdinaryBehaviorName(event);
      };
      const getOrdinaryBehaviorName = (event) =>
        getRibbonModifierBehaviorName(event, getRealtimeModifiers(), targetKinds) ||
        getPointSlideBehaviorName(
          getRealtimeModifiers(),
          targetKinds,
          sceneController.selection,
          editLayerGlyph,
          {
            isGeneratedContour: (contourIndex) =>
              this.sceneModel.isGeneratedPathContour(contourIndex),
          }
        ) ||
        getHandleLengthBehaviorName(
          getRealtimeModifiers(),
          targetKinds,
          sceneController.selection,
          editLayerGlyph,
          {
            isGeneratedContour: (contourIndex) =>
              this.sceneModel.isGeneratedPathContour(contourIndex),
          }
        ) ||
        getBaseExpandBehaviorName(
          getRealtimeModifiers(),
          targetKinds,
          sceneController.selection
        ) ||
        (hasEdgePointLikeSelection(sceneController.selection)
          ? getRibbonEdgePointBehaviorName(event, getRealtimeModifiers())
          : hasEditableGeneratedHandleSelection(sceneController.selection)
            ? getGeneratedHandleBehaviorName(event, getRealtimeModifiers())
            : getBehaviorName(event));
      let behaviorName = getSelectionBehaviorName(initialEvent);
      // Published for drag readouts, updated on every change, so mid-drag Z reaches the next frame.
      sceneController.sceneModel.ribbonDragBehaviorName = behaviorName;

      // A base curve has no centerline, so its mousedown shape is drawn as a ghost (edit layer only).
      const publishGhost = (name) => {
        sceneController.sceneModel.baseExpandGhostPath =
          name === BASE_EXPAND_BEHAVIOR_NAME
            ? layerInfo[0]?.layerGlyph?.path?.copy()
            : undefined;
      };

      // Carries the edit layer's side and parameter to every layer; reset when the behavior changes.
      let pointSlideSession = {};
      const makeRibbonTargetEntries = (layerGlyph, name, isPrimary = false) => {
        if (name === POINT_SLIDE_BEHAVIOR_NAME) {
          return createPointSlideTargetEntries(layerGlyph, sceneController.selection, {
            isGeneratedContour: (contourIndex) =>
              this.sceneModel.isGeneratedPathContour(contourIndex),
            referenceRibbonData,
            initialPointer: initialPoint,
            isPrimary,
            session: pointSlideSession,
          });
        }
        if (name === HANDLE_LENGTH_BEHAVIOR_NAME) {
          return createHandleLengthTargetEntries(
            layerGlyph,
            sceneController.selection,
            {
              isGeneratedContour: (contourIndex) =>
                this.sceneModel.isGeneratedPathContour(contourIndex),
              referenceRibbonData,
            }
          );
        }
        if (isPathTensionAwareBehaviorName(name)) {
          return createTensionAwareTargetEntries(
            layerGlyph,
            sceneController.selection,
            name,
            {
              isGeneratedContour: (contourIndex) =>
                this.sceneModel.isGeneratedPathContour(contourIndex),
              scalingEditBehavior: this.scalingEditBehavior,
            }
          );
        }
        if (isRibbonTensionAwareBehaviorName(name)) {
          const entry = makeRibbonTensionAwareTargetEntry(
            layerGlyph,
            sceneController.selection,
            referenceRibbonData,
            name
          );
          return entry ? [entry] : [];
        }
        if (name === BASE_EXPAND_BEHAVIOR_NAME) {
          return createBaseExpandTargetEntries(
            layerGlyph,
            sceneController.selection,
            sceneController.sceneModel.initialClickedPointIndex,
            {
              isGeneratedContour: (contourIndex) =>
                this.sceneModel.isGeneratedPathContour(contourIndex),
            }
          );
        }
        const modifierOptions = makeRibbonModifierOptions(name, {
          referenceRibbonData,
          clickedRibbonPointKey:
            sceneController.sceneModel.initialClickedRibbonPointKey,
        });
        if (hasEditableGeneratedHandleSelection(sceneController.selection)) {
          // Generated handles are adjustable only with Z (move) or Alt (equalize); a plain drag leaves them.
          if (!isGeneratedHandleAdjustBehavior(name)) {
            return [];
          }
          return createEditableGeneratedHandleTargetEntries(
            layerGlyph,
            sceneController.selection,
            name,
            modifierOptions
          );
        }
        // Before the edge point branch: this modifier pair routes edge points to the ribbon point.
        if (
          hasEdgePointLikeSelection(sceneController.selection) &&
          !isFixedEdgePointBehaviorName(name)
        ) {
          const targetEntries = [];
          targetEntries.push(
            ...createRibbonEdgePointTargetEntries(
              layerGlyph,
              sceneController.selection,
              name,
              {
                ...modifierOptions,
                constrainMode: this.tangentEdgePointMode ? "tangent" : null,
                clickedEdgePointKey:
                  sceneController.sceneModel.initialClickedRibbonEdgePointKey,
              }
            )
          );
          targetEntries.push(
            ...createEditableGeneratedPointTargetEntries(
              layerGlyph,
              sceneController.selection,
              name,
              {
                ...modifierOptions,
                constrainMode: this.tangentEdgePointMode ? "tangent" : null,
              }
            )
          );
          return targetEntries;
        }
        const entry = makeRibbonPointTargetEntry(
          layerGlyph,
          sceneController.selection,
          name,
          referenceRibbonData,
          modifierOptions
        );
        return entry ? [entry] : [];
      };

      const layerInfo = Object.entries(editingLayers).map(
        ([layerName, layerGlyph], layerIndex) => {
          const behaviorFactory = new EditBehaviorFactory(
            layerGlyph,
            sceneController.selection,
            this.scalingEditBehavior,
            {
              targetEntries: makeRibbonTargetEntries(
                layerGlyph,
                behaviorName,
                layerIndex === 0
              ),
            }
          );
          return {
            layerName,
            layerGlyph,
            changePath: ["layers", layerName, "glyph"],
            pathPrefix: [],
            connectDetector: sceneController.getPathConnectDetector(layerGlyph.path),
            shouldConnect: false,
            behaviorFactory,
            editBehavior: behaviorFactory.getBehavior(behaviorName),
          };
        }
      );

      assert(layerInfo.length >= 1, "no layer to edit");

      layerInfo[0].isPrimaryLayer = true;
      publishGhost(behaviorName);

      // Snapping resolves positions, the drag applies a delta: the session corrects it once.
      const snapStartPositions = draggedSnapPositions(
        sceneController,
        layerInfo[0].layerGlyph
      );
      const snapSession = new SnappingSession(sceneController, {
        excludePointIndices: selectedPointIndices(sceneController),
      });
      const cornersOnly = draggedPointsAreCorners(
        sceneController,
        layerInfo[0].layerGlyph
      );

      this.sceneController.scrollAdjustBehavior = "pin-glyph-origin";
      let editChange;

      for await (const event of eventStream) {
        const newEditBehaviorName = getSelectionBehaviorName(event);
        if (behaviorName !== newEditBehaviorName) {
          // Behavior changed, undo current changes
          behaviorName = newEditBehaviorName;
          sceneController.sceneModel.ribbonDragBehaviorName = behaviorName;
          pointSlideSession = {};
          const rollbackChanges = [];
          for (const layer of layerInfo) {
            applyChange(layer.layerGlyph, layer.editBehavior.rollbackChange);
            rollbackChanges.push(
              consolidateChanges(layer.editBehavior.rollbackChange, layer.changePath)
            );
            // Ribbon entries bind their behavior at construction, so the factory is rebuilt.
            layer.behaviorFactory = new EditBehaviorFactory(
              layer.layerGlyph,
              sceneController.selection,
              this.scalingEditBehavior,
              {
                targetEntries: makeRibbonTargetEntries(
                  layer.layerGlyph,
                  behaviorName,
                  layer.isPrimaryLayer
                ),
              }
            );
            layer.editBehavior = layer.behaviorFactory.getBehavior(behaviorName);
          }
          publishGhost(behaviorName);
          await sendIncrementalChange(consolidateChanges(rollbackChanges));
        }
        const currentPoint = sceneController.selectedGlyphPoint(event);
        const rawDelta = {
          x: currentPoint.x - initialPoint.x,
          y: currentPoint.y - initialPoint.y,
        };
        // Shift is a held line the magnet cannot overrule; under Shift+Z on a generated handle it means turn instead.
        const constraint =
          event.shiftKey && behaviorName !== "generated-handle-turn"
            ? constraintLineForDelta(rawDelta, snapStartPositions[0], {
                orthogonal: behaviorName === "alternate-constrain",
              })
            : null;
        const snapPolicy = dragSnapPolicy(event, this, { cornersOnly });
        snapSession.suppressed = snapPolicy.suppressed;
        snapSession.only = snapPolicy.only;
        const wouldBe = landedSnapAnchors(snapStartPositions, rawDelta, (probeDelta) =>
          layerInfo[0].editBehavior.pointPositionsForDelta(probeDelta)
        );
        const correction = snapSession.resolveSet(wouldBe, currentPoint, {
          constraint,
        });
        const delta = {
          x: rawDelta.x + correction.x,
          y: rawDelta.y + correction.y,
        };

        const deepEditChanges = [];
        for (const layer of layerInfo) {
          const editChange = layer.editBehavior.makeChangeForDelta(delta);
          applyChange(layer.layerGlyph, editChange);
          deepEditChanges.push(consolidateChanges(editChange, layer.changePath));
          layer.shouldConnect = layer.connectDetector.shouldConnect(
            layer.isPrimaryLayer
          );
        }

        editChange = consolidateChanges(deepEditChanges);

        await sendIncrementalChange(editChange, true); // true: "may drop"
      }
      snapSession.end();

      let changes = ChangeCollector.fromChanges(
        editChange,
        consolidateChanges(
          layerInfo.map((layer) =>
            consolidateChanges(layer.editBehavior.rollbackChange, layer.changePath)
          )
        )
      );
      let shouldConnect;
      for (const layer of layerInfo) {
        if (!layer.shouldConnect) {
          continue;
        }
        shouldConnect = true;
        if (layer.isPrimaryLayer) {
          layer.connectDetector.clearConnectIndicator();
        }

        const connectChanges = recordChanges(layer.layerGlyph, (layerGlyph) => {
          const selection = connectContours(
            layerGlyph.path,
            layer.connectDetector.connectSourcePointIndex,
            layer.connectDetector.connectTargetPointIndex
          );
          if (layer.isPrimaryLayer) {
            sceneController.selection = selection;
          }
        });
        if (connectChanges.hasChange) {
          changes = changes.concat(connectChanges.prefixed(layer.changePath));
        }
      }
      return {
        undoLabel: shouldConnect
          ? translate("edit-tools-pointer.undo.drag-selection-and-connect-contours")
          : translate("edit-tools-pointer.undo.drag-selection"),
        changes: changes,
        broadcast: true,
      };
    });
    this.sceneController.sceneModel.showTransformSelection = true;
    this.sceneController.scrollAdjustBehavior = null;
  }

  async handleBoundsTransformSelection(
    selection,
    eventStream,
    initialEvent,
    rotation = false
  ) {
    const sceneController = this.sceneController;
    const clickedHandle = sceneController.sceneModel.clickedTransformSelectionHandle;

    // The following may seem wrong, but it's correct, because we say
    // for example bottom-left and not left-bottom. Y-X order.
    const [handlePositionY, handlePositionX] = clickedHandle.split("-");

    const origin = { x: handlePositionX, y: handlePositionY };
    // origin must be the opposite side of where we have our mouse
    if (handlePositionX === "left") {
      origin.x = "right";
    } else if (handlePositionX === "right") {
      origin.x = "left";
    }
    if (handlePositionY === "top") {
      origin.y = "bottom";
    } else if (handlePositionY === "bottom") {
      origin.y = "top";
    }
    // no else because could be middle or center

    // must be set to the opposite side of the mouse if left or bottom
    const fixDragLeftValue = clickedHandle.includes("left") ? -1 : 1;
    const fixDragBottomValue = clickedHandle.includes("bottom") ? -1 : 1;

    const glyphController =
      await sceneController.sceneModel.getSelectedStaticGlyphController();

    // The following is only needed in case of rotation, because we want to have
    // the roation angle for all layers the same and not different.
    let regularPinPointSelectedLayer, altPinPointSelectedLayer;
    if (rotation) {
      const selectedLayerBounds = glyphController.getSelectionBounds(
        selection,
        this.editor.fontController.getBackgroundImageBoundsFunc
      );
      regularPinPointSelectedLayer = getPinPoint(
        selectedLayerBounds,
        origin.x,
        origin.y
      );
      altPinPointSelectedLayer = getPinPoint(selectedLayerBounds, undefined, undefined);
    }

    const staticGlyphControllers = await sceneController.getStaticGlyphControllers();

    await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const initialPoint = sceneController.selectedGlyphPoint(initialEvent);

      // Ribbon points transform through the drag's target entry; edge point and generated entries have no transform semantics.
      const editingLayers = sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      const editLayerName = sceneController.sceneSettings.editLayerName;
      const referenceRibbonData = getRibbonData(
        editingLayers[editLayerName] || Object.values(editingLayers)[0]
      );

      const layerInfo = Object.entries(editingLayers).map(([layerName, layerGlyph]) => {
        const ribbonEntry = makeRibbonPointTargetEntry(
          layerGlyph,
          sceneController.selection,
          "default",
          referenceRibbonData,
          makeRibbonModifierOptions("default", { referenceRibbonData })
        );
        const behaviorFactory = new EditBehaviorFactory(
          layerGlyph,
          sceneController.selection,
          this.scalingEditBehavior,
          {
            targetEntries: ribbonEntry ? [ribbonEntry] : [],
          }
        );
        const layerBounds = (
          staticGlyphControllers[layerName] || glyphController
        ).getSelectionBounds(
          selection,
          this.editor.fontController.getBackgroundImageBoundsFunc
        );

        return {
          layerName,
          changePath: ["layers", layerName, "glyph"],
          layerGlyph: layerGlyph,
          editBehavior: behaviorFactory.getTransformBehavior("default"),
          regularPinPoint: getPinPoint(layerBounds, origin.x, origin.y),
          altPinPoint: getPinPoint(layerBounds, undefined, undefined),
          regularPinPointSelectedLayer: regularPinPointSelectedLayer,
          altPinPointSelectedLayer: altPinPointSelectedLayer,
          selectionWidth: layerBounds.xMax - layerBounds.xMin,
          selectionHeight: layerBounds.yMax - layerBounds.yMin,
        };
      });

      this.sceneController.scrollAdjustBehavior = "pin-glyph-origin";
      let editChange;

      for await (const event of eventStream) {
        const currentPoint = sceneController.selectedGlyphPoint(event);

        const deepEditChanges = [];
        for (const layer of layerInfo) {
          const layerGlyph = layer.layerGlyph;
          const pinPoint = event.altKey ? layer.altPinPoint : layer.regularPinPoint;
          let transformation;
          if (rotation) {
            // Rotate (based on pinPoint of selected layer)
            this.sceneController.sceneModel.showTransformSelection = false;
            const pinPointSelectedLayer = event.altKey
              ? layer.altPinPointSelectedLayer
              : layer.regularPinPointSelectedLayer;
            const angle = Math.atan2(
              pinPointSelectedLayer.y - currentPoint.y,
              pinPointSelectedLayer.x - currentPoint.x
            );
            const angleInitial = Math.atan2(
              pinPointSelectedLayer.y - initialPoint.y,
              pinPointSelectedLayer.x - initialPoint.x
            );
            // Snap to 45 degrees by rounding to the nearest 45 degree angle if shift is pressed
            const rotationAngle = !event.shiftKey
              ? angle - angleInitial
              : Math.round((angle - angleInitial) / (Math.PI / 4)) * (Math.PI / 4);
            transformation = new Transform().rotate(rotationAngle);
          } else {
            // Scale (based on pinPoint)
            const delta = {
              x: (currentPoint.x - initialPoint.x) * fixDragLeftValue,
              y: (currentPoint.y - initialPoint.y) * fixDragBottomValue,
            };

            let scaleX = (layer.selectionWidth + delta.x) / layer.selectionWidth;
            let scaleY = (layer.selectionHeight + delta.y) / layer.selectionHeight;

            if (clickedHandle.includes("middle")) {
              scaleY = event.shiftKey ? scaleX : 1;
            } else if (clickedHandle.includes("center")) {
              scaleX = event.shiftKey ? scaleY : 1;
            } else if (event.shiftKey) {
              scaleX = scaleY = Math.max(scaleX, scaleY);
            }
            transformation = new Transform().scale(scaleX, scaleY);
          }

          const pinnedTransformation = new Transform()
            .translate(pinPoint.x, pinPoint.y)
            .transform(transformation)
            .translate(-pinPoint.x, -pinPoint.y);

          const editChange =
            layer.editBehavior.makeChangeForTransformation(pinnedTransformation);

          applyChange(layerGlyph, editChange);
          deepEditChanges.push(consolidateChanges(editChange, layer.changePath));
        }

        editChange = consolidateChanges(deepEditChanges);
        await sendIncrementalChange(editChange, true); // true: "may drop"
      }

      let changes = ChangeCollector.fromChanges(
        editChange,
        consolidateChanges(
          layerInfo.map((layer) =>
            consolidateChanges(layer.editBehavior.rollbackChange, layer.changePath)
          )
        )
      );

      return {
        undoLabel: rotation
          ? translate("edit-tools-pointer.undo.rotate-selection")
          : translate("edit-tools-pointer.undo.resize-selection"),
        changes: changes,
        broadcast: true,
      };
    });

    this.sceneController.scrollAdjustBehavior = null;
  }

  getRotationHandle(event, selection) {
    return this.getTransformSelectionHandle(event, selection, true);
  }

  getResizeHandle(event, selection) {
    return this.getTransformSelectionHandle(event, selection);
  }

  getTransformSelectionHandle(event, selection, rotation = false) {
    if (!this.editor.visualizationLayersSettings.model["fontra.transform.selection"]) {
      return undefined;
    }
    if (!selection.size) {
      return undefined;
    }
    const glyph = this.sceneController.sceneModel.getSelectedPositionedGlyph()?.glyph;
    if (!glyph) {
      return undefined;
    }
    const bounds = getTransformSelectionBounds(
      glyph,
      selection,
      this.editor.fontController.getBackgroundImageBoundsFunc
    );
    // bounds can be undefined if for example only one point is selected
    if (!bounds) {
      return undefined;
    }

    const handleSize =
      transformHandleSize * this.editor.visualizationLayers.scaleFactor;
    const handleMargin =
      transformHandleMargin * this.editor.visualizationLayers.scaleFactor;

    const point = this.sceneController.selectedGlyphPoint(event);
    const resizeHandles = getTransformHandles(bounds, handleMargin + handleSize / 2);
    const rotationHandles = rotation
      ? getTransformHandles(
          bounds,
          handleMargin + (handleSize * rotationHandleSizeFactor) / 2 + handleSize / 2
        )
      : {};
    for (const [handleName, handle] of Object.entries(resizeHandles)) {
      const inCircle = pointInCircleHandle(point, handle, handleSize);
      if (rotation) {
        const inSquare = pointInSquareHandle(
          point,
          rotationHandles[handleName],
          handleSize * rotationHandleSizeFactor
        );
        if (inSquare && !inCircle) {
          return handleName;
        }
      } else {
        if (inCircle) {
          return handleName;
        }
      }
    }
    return undefined;
  }

  get scalingEditBehavior() {
    return false;
  }

  handleKeyDown(event) {
    if (this.measureInteraction.handleKeyDown(event)) {
      return;
    }
    // Alt must not reach the browser while a mode key is held; see `makeHoldKeyRelease`.
    if (
      event.key === "Alt" &&
      (this._realtimeModifierKeyUpHandlers.size || this._altBelongsToTensionAware())
    ) {
      event.preventDefault();
      return;
    }
    if (this._handleRealtimeModifierKeyDown(event)) {
      event.preventDefault();
      return;
    }
    // Snap mode keys come from the base class.
    if (super.handleKeyDown(event)) {
      event.preventDefault();
      return;
    }
    if (event.key !== "Tab" || !this.sceneSettings.selectedGlyph?.isEditing) {
      return;
    }

    const glyph = this.sceneModel.getSelectedPositionedGlyph()?.glyph;
    if (!glyph) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    const selectionTypes = ["point", "component", "anchor", "guideline"];

    const parsedSelection = parseSelection(this.sceneSettings.selection);

    const numItems = {
      point: glyph.path.numPoints,
      component: glyph.components.length,
      anchor: glyph.anchors.length,
      guideline: glyph.guidelines.length,
    };

    const selectionType =
      selectionTypes.find((tp) => parsedSelection[tp]) ??
      selectionTypes.find((tp) => numItems[tp]);

    if (!selectionType) {
      return;
    }

    const currentSelection = parsedSelection[selectionType];
    const currentIndex = currentSelection?.at(event.shiftKey ? 0 : -1);
    const numSelectionItems = numItems[selectionType];
    const delta = event.shiftKey ? -1 : 1;

    const newIndex = currentSelection
      ? event.altKey && selectionType == "point"
        ? // if we are selecting points, and the alt key is pressed,
          // go to the next or previous contour
          glyph.path.getAbsolutePointIndex(
            modulo(
              glyph.path.getContourIndex(currentIndex) + delta,
              glyph.path.numContours
            ),
            event.shiftKey ? -1 : 0
          )
        : modulo(currentIndex + delta, numSelectionItems)
      : event.shiftKey
        ? numSelectionItems - 1
        : 0;

    this.sceneSettings.selection = new Set([`${selectionType}/${newIndex}`]);
  }

  // While X or C is held, Alt means nothing else.
  _altBelongsToTensionAware() {
    return this.tensionAwareMode || this.powerTensionAwareMode;
  }

  _ordinaryAltKey(event) {
    return !!event?.altKey && !this._altBelongsToTensionAware();
  }

  // The event as the ordinary rules should read it; methods stay bound to the real event.
  _withOrdinaryAltKey(event) {
    if (!event?.altKey || !this._altBelongsToTensionAware()) return event;
    return new Proxy(event, {
      get(target, property) {
        if (property === "altKey") return false;
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  _handleRealtimeModifierKeyDown(event) {
    const modifier = REALTIME_MODIFIER_ACTIONS.find((modifier) =>
      matchesRealtimeModifierKey(modifier, event)
    );
    if (!modifier) {
      return false;
    }
    if (!this[modifier.modeProperty]) {
      this[modifier.modeProperty] = true;
      if (modifier.acceptsAlt) {
        // Alt now belongs to the drag; drop the handle insertion preview.
        this.sceneModel.pathInsertHandles = null;
        delete this.sceneModel.ribbonInsertHandles;
      }
      const isRelease = makeHoldKeyRelease(modifier.action, event);
      const keyUpHandler = (e) => {
        if (isRelease(e)) this._endRealtimeModifierMode(modifier.action);
      };
      this._realtimeModifierKeyUpHandlers.set(modifier.action, keyUpHandler);
      window.addEventListener("keyup", keyUpHandler);
      this._syncPointerModes();
      if (!this._boundRealtimeModifierWindowBlur) {
        this._boundRealtimeModifierWindowBlur = () =>
          this._endAllRealtimeModifierModes();
        window.addEventListener("blur", this._boundRealtimeModifierWindowBlur);
      }
      this.canvasController.requestUpdate();
    }
    return true;
  }

  _endRealtimeModifierMode(action) {
    const modifier = REALTIME_MODIFIER_ACTIONS.find(
      (modifier) => modifier.action === action
    );
    if (!modifier || !this[modifier.modeProperty]) {
      return;
    }
    this[modifier.modeProperty] = false;
    const keyUpHandler = this._realtimeModifierKeyUpHandlers.get(action);
    if (keyUpHandler) {
      window.removeEventListener("keyup", keyUpHandler);
      this._realtimeModifierKeyUpHandlers.delete(action);
    }
    this._syncPointerModes();
    this._removeRealtimeModifierBlurHandlerIfIdle();
    this.canvasController.requestUpdate();
  }

  setLatchedPointerMode(property) {
    const { latchedPointerMode: previous } = this.sceneModel;
    if (
      previous &&
      !this._realtimeModifierKeyUpHandlers.has(
        REALTIME_MODIFIER_ACTIONS.find((m) => m.modeProperty === previous).action
      )
    ) {
      this[previous] = false;
    }
    this.sceneModel.latchedPointerMode = property;
    this._syncPointerModes();
    this.canvasController.requestUpdate();
  }

  _syncPointerModes() {
    applyLatchedPointerMode(
      this,
      this.sceneModel.latchedPointerMode,
      REALTIME_MODIFIER_ACTIONS.filter(({ action }) =>
        this._realtimeModifierKeyUpHandlers.has(action)
      ).map(({ modeProperty }) => modeProperty)
    );
    this.sceneController._dispatchEvent("pointerModesChanged");
  }

  _endAllRealtimeModifierModes() {
    let changed = false;
    for (const modifier of REALTIME_MODIFIER_ACTIONS) {
      if (this[modifier.modeProperty]) {
        this[modifier.modeProperty] = false;
        changed = true;
      }
      const keyUpHandler = this._realtimeModifierKeyUpHandlers.get(modifier.action);
      if (keyUpHandler) {
        window.removeEventListener("keyup", keyUpHandler);
      }
    }
    this._realtimeModifierKeyUpHandlers.clear();
    this._syncPointerModes();
    this._removeRealtimeModifierBlurHandlerIfIdle();
    if (changed) {
      this.canvasController.requestUpdate();
    }
  }

  _removeRealtimeModifierBlurHandlerIfIdle() {
    if (
      this._boundRealtimeModifierWindowBlur &&
      !this._realtimeModifierKeyUpHandlers.size
    ) {
      window.removeEventListener("blur", this._boundRealtimeModifierWindowBlur);
      this._boundRealtimeModifierWindowBlur = null;
    }
  }

  activate() {
    super.activate();
    this.sceneController.sceneModel.showTransformSelection = true;
    this._syncPointerModes();
    this.canvasController.requestUpdate();
  }

  deactivate() {
    super.deactivate();
    this.sceneController.sceneModel.showTransformSelection = false;
    // Previews must not outlive the tool.
    this.sceneModel.pathInsertHandles = null;
    delete this.sceneModel.ribbonInsertHandles;
    this.canvasController.requestUpdate();
  }
}

function pointInSquareHandle(point, handle, handleSize) {
  const selRect = centeredRect(handle.x, handle.y, handleSize);
  return pointInRect(point.x, point.y, selRect);
}

function pointInCircleHandle(point, handle, handleSize) {
  return vector.distance(handle, point) <= handleSize / 2;
}

function getBehaviorName(event) {
  const behaviorNames = ["default", "constrain", "alternate", "alternate-constrain"];
  return behaviorNames[boolInt(event.shiftKey) + 2 * boolInt(event.altKey)];
}

function hasRibbonEdgePointSelection(selection) {
  return !!parseSelection([...selection]).ribbonEdgePoint?.length;
}

function hasEditableGeneratedPointSelection(selection) {
  return !!parseSelection([...selection]).editableGeneratedPoint?.length;
}

function hasEditableGeneratedHandleSelection(selection) {
  return !!parseSelection([...selection]).editableGeneratedHandle?.length;
}

// Generated handles move only with Z (move), Alt (equalize) or Shift+Z (turn, at corners and terminals). Z in the name rebuilds the behavior mid-drag.
function getGeneratedHandleBehaviorName(event, modifiers = {}) {
  if (event?.shiftKey && modifiers.tangentEdgePointMode) {
    return "generated-handle-turn";
  }
  if (event?.altKey) {
    return getBehaviorName(event);
  }
  return modifiers.tangentEdgePointMode
    ? "generated-handle-move"
    : "generated-handle-default";
}

function isGeneratedHandleAdjustBehavior(name) {
  return (
    name === "generated-handle-move" ||
    name === "generated-handle-turn" ||
    name === "alternate" ||
    name === "alternate-constrain" ||
    name?.startsWith("equalize") === true
  );
}

// Path segments by their four point indices, ribbon segments by contour and endpoint ids; re-read live each frame.
function makePathTunniDragTarget(gizmo) {
  const indices = gizmo?.segment?.parentPointIndices;
  return indices?.length === 4
    ? { kind: "path", pointIndices: [...indices], gizmoKey: gizmo.key }
    : null;
}

function makeRibbonTunniDragTarget(tunniHit) {
  const contourId = tunniHit?.contourId;
  const startPointId = tunniHit?.segment?.startPoint?.id;
  const endPointId = tunniHit?.segment?.endPoint?.id;
  if (contourId == null || startPointId == null || endPointId == null) {
    return null;
  }
  return {
    kind: "ribbon",
    contourId,
    startPointId,
    endPointId,
    gizmoKey: tunniHit.key,
  };
}

// Addressed by path position so the readout uses live geometry.
const CURVATURE_GIZMO_TYPES = new Set(["curvature", "tunni", "generated-curvature"]);

function makeGeneratedCurvatureDragTarget(gizmoHit) {
  const segment = gizmoHit?.segment;
  if (!Number.isInteger(segment?.pathContourIndex)) {
    return null;
  }
  return {
    pathContourIndex: segment.pathContourIndex,
    segmentIndex: segment.segmentIndex,
  };
}

function hasEdgePointLikeSelection(selection) {
  return (
    hasRibbonEdgePointSelection(selection) ||
    hasEditableGeneratedPointSelection(selection)
  );
}

function replace(setA, setB) {
  return setB;
}

// Shift-click toggles a whole segment (a symmetric difference would drop a shared point).
function toggleSegmentSelection(currentSelection, segmentSelection) {
  return isSuperset(currentSelection, segmentSelection)
    ? difference(currentSelection, segmentSelection)
    : union(currentSelection, segmentSelection);
}

// Command adds to the selection on Mac only: on Windows Control is the coarse-grid modifier and Ctrl+Shift equalizes. Shift works on both.
function extendsSelection(event) {
  return isMac ? event.metaKey : false;
}

// Mode keys are not Shift; command keys must match menu shortcuts, and Alt too unless the mode reads it (`acceptsAlt`).
function matchesRealtimeModifierKey({ action, acceptsAlt }, event) {
  if (eventMatchesActionShortCut(action, event)) return true;
  if (event.metaKey || event.ctrlKey) return false;
  if (event.altKey && !acceptsAlt) return false;
  if (!event.shiftKey && !event.altKey) return false;
  return eventMatchesActionBaseKey(action, event);
}

function getSelectModeFunction(event) {
  return event.shiftKey
    ? extendsSelection(event)
      ? difference
      : symmetricDifference
    : extendsSelection(event)
      ? union
      : replace;
}

registerVisualizationLayerDefinition({
  identifier: "fontra.transform.selection",
  name: "edit-tools-pointer.transform.selection",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 400,
  screenParameters: {
    strokeWidth: 1,
    lineDash: [2, 4],
    handleSize: transformHandleSize,
    hoverStrokeOffset: 4,
    margin: transformHandleMargin,
  },

  colors: { handleColor: "#BBB", strokeColor: "#DDD" },
  colorsDarkMode: { handleColor: "#777", strokeColor: "#555" },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (!model.showTransformSelection) {
      return;
    }
    const transformBounds = getTransformSelectionBounds(
      positionedGlyph.glyph,
      model.selection,
      model.fontController.getBackgroundImageBoundsFunc
    );
    if (!transformBounds) {
      return;
    }

    context.strokeStyle = parameters.handleColor;
    context.lineWidth = parameters.strokeWidth;

    // The following code is helpful for designing/adjusting the invisible rotation handle areas
    // draw rotation handles
    // const rotationHandles = getTransformHandles(transformBounds, parameters.margin + parameters.handleSize * rotationHandleSizeFactor / 2 + parameters.handleSize / 2);
    // for (const [handleName, handle] of Object.entries(rotationHandles)) {
    //   strokeSquareNode(context, handle, parameters.handleSize * rotationHandleSizeFactor);
    // }

    // draw resize handles
    const handles = getTransformHandles(
      transformBounds,
      parameters.margin + parameters.handleSize / 2
    );
    for (const [handleName, handle] of Object.entries(handles)) {
      strokeRoundNode(context, handle, parameters.handleSize);
    }

    // draw resize handles hover
    if (!model.clickedTransformSelectionHandle && handles[model.hoverResizeHandle]) {
      strokeRoundNode(
        context,
        handles[model.hoverResizeHandle],
        parameters.handleSize + parameters.hoverStrokeOffset
      );
    }

    // because of the dashed line draw resize bounding box last
    context.strokeStyle = parameters.strokeColor;
    context.setLineDash(parameters.lineDash);
    context.strokeRect(
      transformBounds.xMin,
      transformBounds.yMin,
      transformBounds.xMax - transformBounds.xMin,
      transformBounds.yMax - transformBounds.yMin
    );
  },
});

export class PointerToolScale extends PointerTool {
  iconPath = "tool-pointer-scale";
  identifier = "pointer-tool-scale";

  get scalingEditBehavior() {
    return true;
  }
}

function getTransformHandles(transformBounds, margin) {
  const { width, height } = rectSize(transformBounds);

  const [x, y, w, h] = [
    transformBounds.xMin - margin,
    transformBounds.yMin - margin,
    transformBounds.xMax - transformBounds.xMin + margin * 2,
    transformBounds.yMax - transformBounds.yMin + margin * 2,
  ];

  const handles = {
    "bottom-left": { x: x, y: y },
    "bottom-center": { x: x + w / 2, y: y },
    "bottom-right": { x: x + w, y: y },
    "top-left": { x: x, y: y + h },
    "top-center": { x: x + w / 2, y: y + h },
    "top-right": { x: x + w, y: y + h },
    "middle-left": { x: x, y: y + h / 2 },
    "middle-right": { x: x + w, y: y + h / 2 },
  };

  if (width != 0 && height != 0) {
    return handles;
  }

  for (const handleName of Object.keys(handles)) {
    if (width == 0 && handleName != "top-center" && handleName != "bottom-center") {
      delete handles[handleName];
    }
    if (height == 0 && handleName != "middle-left" && handleName != "middle-right") {
      delete handles[handleName];
    }
  }

  return handles;
}

function getTransformSelectionBounds(glyph, selection, getBackgroundImageBoundsFunc) {
  if (selection.size == 1 && parseSelection(selection).point?.length == 1) {
    // Return if only a single point is selected, as in that case the "selection bounds"
    // is not really useful for the user, and is distracting instead.
    return undefined;
  }
  const selectionBounds = glyph.getSelectionBounds(
    selection,
    getBackgroundImageBoundsFunc
  );
  if (!selectionBounds) {
    return undefined;
  }
  const { width, height } = rectSize(selectionBounds);
  if (width == 0 && height == 0) {
    // return undefined if for example only one point is selected
    return undefined;
  }

  return selectionBounds;
}
