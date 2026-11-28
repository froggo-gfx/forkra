import { makeHoldKeyRelease } from "@fontra/core/actions.js";
import { aimCollapsedRay, markerGeometry } from "@fontra/core/marker-measure.js";
import {
  aimedCast,
  aimedRayOnPoint,
  computeMarkerSignature,
  nearestOnCurvePoint,
  resolveMarkerEnd,
  snapToCurvatureApex,
  withAnchorPosition,
} from "@fontra/core/marker-model.js";
import { getRibbonData } from "@fontra/core/ribbon-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import * as vector from "@fontra/core/vector.js";
import { BaseTool, shouldInitiateDrag } from "./edit-tools-base.js";
import {
  CURVATURE_APEX_REACH,
  aimHoldElapsed,
  aimTowards,
  deleteMarkers,
  handleMarkerDrag,
  nearestMarkerAnchorage,
  placeMarker,
  unaimMarker,
} from "./marker-editing.js";
import { rulerExtraLinesFor } from "./edit-tools-power-ruler.js";
import { setMarkerPlacementPreview } from "./visualization-layer-markers.js";

// Places, moves and deletes markers; delegates the rest to the pointer tool (not subclassed, to avoid its drag behaviours).
// Its hit test skips the pointer's generated-geometry precedence to reach markers.
export class MarkerTool extends BaseTool {
  iconPath = "tool-marker";
  identifier = "marker-tool";

  constructor(editor) {
    super(editor);
    this.pendingDimensionEnd = null;
    this.curvatureKeyDown = false;
    this.lastHoverEvent = null;
  }

  get pointerTool() {
    return this.editor.tools["pointer-tool"];
  }

  // Hover previews the placement, cast and measured identically.
  handleHover(event) {
    this.lastHoverEvent = event;
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      setMarkerPlacementPreview(null);
      this.pointerTool.handleHover(event);
      return;
    }
    const point = this.sceneController.localPoint(event);
    const size = this.sceneController.mouseClickMargin;
    // Alt ignores placed markers, whose grips would crowd dimension targets.
    const markerTarget = event.altKey
      ? undefined
      : this.sceneModel.markerAtPoint(point, size);
    this.sceneController.hoverSelection = markerTarget
      ? new Set([
          markerTarget.endIndex === undefined
            ? `marker/${markerTarget.markerId}`
            : `markerEnd/${markerTarget.markerId}/${markerTarget.endIndex}`,
        ])
      : new Set();

    setMarkerPlacementPreview(
      markerTarget
        ? null
        : this.curvatureKeyDown
          ? this.curvaturePreviewAt(point)
          : this.previewAt(point, event.altKey)
    );
    this.canvasController.requestUpdate();
    this.setCursor();
  }

  previewAt(point, wantDimension) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return null;
    }
    const glyphController = positionedGlyph.glyph;
    const local = {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };
    if (wantDimension) {
      const end = nearestPathPointEnd(glyphController.flattenedPath, local);
      if (!end) {
        return null;
      }
      return {
        point: glyphController.flattenedPath.getContourPoint(
          end.contourIndex,
          end.pointIndex
        ),
      };
    }
    const end = nearestMarkerAnchorage(
      glyphController.flattenedPathHitTester,
      glyphController.flattenedPath,
      local,
      this.ribbonData
    );
    if (!end) {
      return null;
    }
    return this.rayPreview(glyphController, this.rayEnds(glyphController, end));
  }

  // Aimed along a dragged direction, else the normal; if the normal measures nothing, at the nearest on-curve.
  rayEnds(glyphController, end, direction = undefined) {
    if (direction) {
      return aimedRayOnPoint(
        [end, aimedCast(direction)],
        glyphController.flattenedPath
      );
    }
    const ends = [end, { kind: "cast" }];
    return (
      aimCollapsedRay(
        ends,
        glyphController.flattenedPath,
        glyphController.flattenedPathHitTester
      ) || ends
    );
  }

  rayPreview(glyphController, ends) {
    const geometry = markerGeometry(
      glyphController,
      {
        id: "preview",
        ends,
        signature: computeMarkerSignature(glyphController.flattenedPath),
      },
      this.ribbonData
    );
    if (geometry.stale) {
      return null;
    }
    return {
      point: geometry.anchorPoint,
      farPoint: geometry.farPoint,
      secondFarPoint: geometry.secondFarPoint,
    };
  }

  curvaturePreviewAt(point) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return null;
    }
    const glyphController = positionedGlyph.glyph;
    const end = this.curvatureEndAt(positionedGlyph, point);
    if (!end) {
      return null;
    }
    const geometry = markerGeometry(
      glyphController,
      this.curvatureMarker(glyphController, end),
      this.ribbonData
    );
    return geometry.stale ? null : { point: geometry.point, curvature: geometry };
  }

  curvatureMarker(glyphController, end) {
    return {
      kind: "curvature",
      ends: [end],
      signature: computeMarkerSignature(glyphController.flattenedPath),
    };
  }

  // On the outline or centerline, snapped to the curve's apex when near.
  curvatureEndAt(positionedGlyph, point) {
    const end = this.anchorageAt(positionedGlyph, point);
    return end
      ? snapToCurvatureApex(
          end,
          {
            path: positionedGlyph.glyph.flattenedPath,
            ribbonData: this.ribbonData,
          },
          { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
          this.sceneController.mouseClickMargin * CURVATURE_APEX_REACH
        )
      : end;
  }

  anchorageAt(positionedGlyph, point) {
    const glyphController = positionedGlyph.glyph;
    return nearestMarkerAnchorage(
      glyphController.flattenedPathHitTester,
      glyphController.flattenedPath,
      { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
      this.ribbonData
    );
  }

  deactivate() {
    setMarkerPlacementPreview(null);
    this.releaseCurvatureKey();
    super.deactivate();
  }

  // C is held; its release is watched on the window, so releases outside the canvas or focus loss end it.
  holdCurvatureKey(keyDownEvent) {
    if (this.curvatureKeyDown) {
      return;
    }
    this.curvatureKeyDown = true;
    // No action names this key, so the physical key ends the hold.
    const isRelease = makeHoldKeyRelease(null, keyDownEvent);
    this._curvatureKeyUp = (event) => {
      if (event.type === "blur" || isRelease(event) || isCurvatureKey(event)) {
        this.releaseCurvatureKey();
      }
    };
    window.addEventListener("keyup", this._curvatureKeyUp);
    window.addEventListener("blur", this._curvatureKeyUp);
    this.refreshHover();
  }

  releaseCurvatureKey() {
    if (!this.curvatureKeyDown) {
      return;
    }
    this.curvatureKeyDown = false;
    window.removeEventListener("keyup", this._curvatureKeyUp);
    window.removeEventListener("blur", this._curvatureKeyUp);
    this._curvatureKeyUp = null;
    this.refreshHover();
  }

  refreshHover() {
    if (this.lastHoverEvent) {
      this.handleHover(this.lastHoverEvent);
    }
  }

  setCursor() {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      this.pointerTool.setCursor();
      return;
    }
    this.canvasController.canvas.style.cursor = "crosshair";
  }

  handleKeyDown(event) {
    if (isCurvatureKey(event)) {
      event.stopImmediatePropagation();
      this.holdCurvatureKey(event);
      return;
    }
    if (event.key !== "Backspace") {
      return super.handleKeyDown(event);
    }
    const doomed = markerIdsIn(this.sceneController.selection);
    if (!doomed.length) {
      return;
    }
    event.stopImmediatePropagation();
    deleteMarkers(this.sceneController, doomed);
    this.sceneController.selection = new Set();
  }

  async handleDrag(eventStream, initialEvent) {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      await this.pointerTool.handleDrag(eventStream, initialEvent);
      return;
    }

    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      await this.pointerTool.handleDrag(eventStream, initialEvent);
      return;
    }

    const point = this.sceneController.localPoint(initialEvent);
    const size = this.sceneController.mouseClickMargin;
    const markerTarget = initialEvent.altKey
      ? undefined
      : this.sceneModel.markerAtPoint(point, size, positionedGlyph);

    if (markerTarget) {
      if (initialEvent.detail == 2 || initialEvent.myTapCount == 2) {
        eventStream.done();
        await deleteMarkers(this.sceneController, [markerTarget.markerId]);
        return;
      }
      this.sceneController.selection = new Set([
        markerTarget.endIndex === undefined
          ? `marker/${markerTarget.markerId}`
          : `markerEnd/${markerTarget.markerId}/${markerTarget.endIndex}`,
      ]);
      if (initialEvent.ctrlKey) {
        eventStream.done();
        await unaimMarker(
          this.sceneController,
          markerTarget.markerId,
          positionedGlyph.glyph.flattenedPath
        );
        return;
      }
      if (await shouldInitiateDrag(eventStream, initialEvent)) {
        await handleMarkerDrag({
          sceneController: this.sceneController,
          eventStream,
          initialEvent,
          markerId: markerTarget.markerId,
          endIndex: markerTarget.endIndex,
          extraLines: rulerExtraLinesFor(this.editor, this.sceneController),
        });
      }
      return;
    }

    const local = {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };
    if (this.curvatureKeyDown) {
      const end = this.curvatureEndAt(positionedGlyph, point);
      if (!end) {
        await this.pointerTool.handleDrag(eventStream, initialEvent);
        return;
      }
      eventStream.done();
      const glyphController = positionedGlyph.glyph;
      await placeMarker(
        this.sceneController,
        () => this.curvatureMarker(glyphController, end),
        "Place Curvature Marker"
      );
      return;
    }
    // Alt dimension: click two points, or drag from a point or segment for an axis dimension.
    if (initialEvent.altKey) {
      await this.handleDimensionDrag(eventStream, initialEvent, positionedGlyph, local);
      return;
    }

    // Snaps to the nearest outline or centerline (not path geometry).
    const glyphController = positionedGlyph.glyph;
    const end = nearestMarkerAnchorage(
      glyphController.flattenedPathHitTester,
      glyphController.flattenedPath,
      local,
      this.ribbonData
    );
    if (!end) {
      await this.pointerTool.handleDrag(eventStream, initialEvent);
      return;
    }
    await this.aimAndPlaceRay(eventStream, initialEvent, positionedGlyph, end);
  }

  // A quick press places a ray along the normal; holding aims it at the cursor, placed on release, so slight mouse movement does not turn it.
  async aimAndPlaceRay(eventStream, initialEvent, positionedGlyph, end) {
    const glyphController = positionedGlyph.glyph;
    const anchor = resolveMarkerEnd(end, {
      path: glyphController.flattenedPath,
      ribbonData: this.ribbonData,
    });
    if (anchor.verdict !== "ok") {
      return;
    }
    let direction = null;
    for await (const event of eventStream) {
      if (event.type !== "mousemove" && event.type !== "mouseup") {
        continue;
      }
      const point = this.sceneController.localPoint(event);
      const local = {
        x: point.x - positionedGlyph.x,
        y: point.y - positionedGlyph.y,
      };
      if (aimHoldElapsed(initialEvent, event)) {
        direction =
          aimTowards(anchor.point, local, {
            constrain: event.shiftKey,
            path: glyphController.flattenedPath,
            snapRadius: this.sceneController.mouseClickMargin,
          }) || direction;
      }
      if (event.type === "mouseup") {
        break;
      }
      if (!direction) {
        continue;
      }
      setMarkerPlacementPreview(
        this.rayPreview(glyphController, this.rayEnds(glyphController, end, direction))
      );
      this.canvasController.requestUpdate();
    }
    setMarkerPlacementPreview(null);
    await this.placeRay(
      glyphController,
      this.rayEnds(glyphController, end, direction || undefined)
    );
  }

  async placeRay(glyphController, ends) {
    const signature = computeMarkerSignature(glyphController.flattenedPath);
    await placeMarker(this.sceneController, () => ({ ends, signature }));
  }

  get ribbonData() {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    return positionedGlyph
      ? getRibbonData(this.sceneModel._getEditLayerGlyph(positionedGlyph))
      : null;
  }

  // The first click is held on the tool; the second writes the marker, so half-placed dimensions never reach the file.
  async handleDimensionDrag(eventStream, initialEvent, positionedGlyph, local) {
    const glyphController = positionedGlyph.glyph;
    const path = glyphController.flattenedPath;
    const margin = this.sceneController.mouseClickMargin;
    // A point under the cursor, then a segment, then the nearest point in range.
    const pointEnd = nearestPathPointEnd(path, local, margin);
    const segmentEnds = pointEnd ? null : segmentEndsAt(glyphController, local, margin);
    const end = pointEnd || (segmentEnds ? null : nearestPathPointEnd(path, local));
    if (!end && !segmentEnds) {
      await this.pointerTool.handleDrag(eventStream, initialEvent);
      return;
    }
    const dragging = await shouldInitiateDrag(eventStream, initialEvent);
    if (segmentEnds) {
      if (dragging) {
        await this.dragAxisDimension(eventStream, positionedGlyph, segmentEnds, local);
      }
      return;
    }
    if (dragging && this.pendingDimensionEnd) {
      const first = this.pendingDimensionEnd;
      this.pendingDimensionEnd = null;
      await this.dragAxisDimension(eventStream, positionedGlyph, [first, end], local);
      return;
    }
    await this.placeDimensionEnd(glyphController, end);
  }

  // Measures across when the drag is mostly vertical, up when mostly horizontal; the measure line sits at the cursor.
  async dragAxisDimension(eventStream, positionedGlyph, ends, startLocal) {
    const glyphController = positionedGlyph.glyph;
    const signature = computeMarkerSignature(glyphController.flattenedPath);
    let placed = null;
    for await (const event of eventStream) {
      if (event.type !== "mousemove" && event.type !== "mouseup") {
        continue;
      }
      const point = this.sceneController.localPoint(event);
      const local = { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y };
      const dx = local.x - startLocal.x;
      const dy = local.y - startLocal.y;
      if (Math.hypot(dx, dy) > 0) {
        const axis = Math.abs(dy) >= Math.abs(dx) ? "x" : "y";
        placed = { axis, line: Math.round(axis === "x" ? local.y : local.x) };
      }
      if (event.type === "mouseup") {
        break;
      }
      if (placed) {
        const geometry = markerGeometry(
          glyphController,
          { id: "preview", ends, signature, ...placed },
          this.ribbonData
        );
        setMarkerPlacementPreview(
          geometry.stale ? null : { point: geometry.points[0], dimension: geometry }
        );
        this.canvasController.requestUpdate();
      }
    }
    setMarkerPlacementPreview(null);
    this.canvasController.requestUpdate();
    if (!placed) {
      return;
    }
    await placeMarker(
      this.sceneController,
      () => ({ ends, signature, ...placed }),
      "Place Distance Marker"
    );
  }

  async placeDimensionEnd(glyphController, end) {
    if (!this.pendingDimensionEnd) {
      this.pendingDimensionEnd = end;
      return true;
    }
    const first = this.pendingDimensionEnd;
    this.pendingDimensionEnd = null;
    const signature = computeMarkerSignature(glyphController.flattenedPath);
    await placeMarker(
      this.sceneController,
      () => ({ ends: [first, end], signature }),
      "Place Distance Marker"
    );
    return true;
  }
}

const PLACE_DIMENSION_RADIUS = 30;

// Only on-curves: handles are not places on the drawing.
function nearestPathPointEnd(path, local, radius = PLACE_DIMENSION_RADIUS) {
  const best = nearestOnCurvePoint(path, local);
  if (!best || best.distance > radius) {
    return undefined;
  }
  return withAnchorPosition(
    {
      kind: "pathPoint",
      contourIndex: best.contourIndex,
      pointIndex: best.pointIndex,
    },
    path
  );
}

// The segment's two on-curves under the cursor, or null beyond `margin`.
function segmentEndsAt(glyphController, local, margin) {
  const hit = glyphController.flattenedPathHitTester.findNearest(local);
  if (!hit?.segment || Math.hypot(hit.x - local.x, hit.y - local.y) > margin) {
    return null;
  }
  const path = glyphController.flattenedPath;
  const indices = hit.segment.pointIndices;
  return [indices[0], indices.at(-1)].map((absolute) => {
    const [contourIndex, pointIndex] = path.getContourAndPointIndex(absolute);
    return withAnchorPosition({ kind: "pathPoint", contourIndex, pointIndex }, path);
  });
}

function isCurvatureKey(event) {
  return (
    (event.key === "c" || event.key === "C" || event.code === "KeyC") &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  );
}

function markerIdsIn(selection) {
  const parsed = parseSelection(selection || []);
  return [
    ...(parsed.marker || []).map(String),
    ...(parsed.markerEnd || []).map((key) => String(key).split("/")[0]),
  ];
}
