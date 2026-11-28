import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { ChangeCollector } from "@fontra/core/changes.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import {
  DEFAULT_RIBBON_WIDTH,
  RIBBON_SOURCE_DEFAULT_KEYS,
  appendRibbonContour,
  appendRibbonPoint,
  closeRibbonContour,
  getRibbonData,
  getRibbonGlyphCase,
  makeRibbonPoint,
  measureGeneratedHalfWidths,
  resolveEffectiveSourceRibbonDefault,
} from "@fontra/core/ribbon-model.js";
import "@fontra/web-components/multi-select-dropdown.js";
import "@fontra/web-components/segmented-control.js";
import { smolCSS, smolEntry } from "@fontra/web-components/smol.js";
import { parseSelection } from "@fontra/core/utils.ts";
import * as vector from "@fontra/core/vector.js";
import { Bezier } from "bezier-js";
import { BaseTool } from "./edit-tools-base.js";
import { shiftConstrainPoint } from "./edit-tools-pen.js";
import {
  editRibbon,
  getRibbonPointAddress,
  hasRibbonPointSelection,
  makeRibbonPointKey,
  parseRibbonPointKey,
  resolveRibbonAddressAcrossLayers,
} from "./ribbon-editing.js";
import { SnappingSession } from "./snapping-interactions.js";

// The heading row is in the document, so smol styles go there.
html.addStyleSheet(smolCSS());

export class RibbonPenTool extends BaseTool {
  iconPath = "tool-ribbon-pen";
  identifier = "ribbon-pen-tool";

  get penSettings() {
    if (!this._penSettings) {
      this._penSettings = new RibbonPenSettings(this);
    }
    return this._penSettings;
  }

  activate() {
    super.activate();
    this.penSettings.show(true);
  }

  // Selection ids are canonical on the edit layer; other layers resolve by structural ordinal.
  _getEditLayerRibbonData() {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph?.glyph?.canEdit) {
      return null;
    }
    const editLayerName =
      this.sceneSettings?.editLayerName || positionedGlyph.glyph?.layerName;
    const layerGlyph =
      editLayerName && positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph;
    return getRibbonData(layerGlyph || positionedGlyph.glyph);
  }

  _getGlyphPoint(event) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return null;
    }
    const point = this.sceneController.localPoint(event);
    return {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };
  }

  _hitTestRibbonPoint(event) {
    const point = this.sceneController.localPoint(event);
    const size = this.sceneController.mouseClickMargin;
    const parsedCurrentSelection = parseSelection([...this.sceneController.selection]);
    const hit = this.sceneModel.ribbonPointAtPoint(point, size, parsedCurrentSelection);
    const key = [...hit][0];
    return key ? parseRibbonPointKey(key) : null;
  }

  handleHover(event) {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      // Clear the pen's mark when not editing.
      this._setPenPointHover(null);
      this._endSnapping();
      this.editor.tools["pointer-tool"].handleHover(event);
      return;
    }
    this.setCursor();
    // The preview decides whether snapping runs.
    this._updateInsertHandlesPreview(event);
    this._updateSnapHover(event);
    this._updatePenPointHover(event);
  }

  // One session per hover; nothing excluded.
  _snapSession() {
    const glyphName = this.sceneModel.selectedGlyph?.glyphName;
    if (!this._snapping || this._snappingGlyph !== glyphName) {
      this._snapping = new SnappingSession(this.sceneController, {
        excludePointIndices: [],
        keepSelectedRibbonPoints: true,
      });
      this._snappingGlyph = glyphName;
    }
    return this._snapping;
  }

  // Re-read: the pen adds geometry, and the last point is a source.
  _snapPoint(event) {
    const session = this._snapSession();
    const point = this.sceneController.selectedGlyphPoint(event);
    return point ? session.resolve(point) : point;
  }

  // Hover redraws fire only on the pen's own changes, so the snap draw has its own trigger.
  _updateSnapHover(event) {
    const session = this._snapSession();
    session.refresh();
    // Alt over a line places handles at its thirds; no guides.
    session.suppressed = !!this.sceneModel.ribbonInsertHandles;
    const point = this.sceneController.selectedGlyphPoint(event);
    if (point) {
      session.resolve(point);
    }
    const snapState = JSON.stringify([
      this.sceneModel.snapHeldCandidates?.map((c) => [
        c.kind,
        c.x,
        c.y,
        c.dx,
        c.dy,
        // Curve projections are told apart by their four points.
        c.points,
      ]),
      this.sceneModel.snapIndicator,
    ]);
    if (snapState !== this._lastSnapState) {
      this._lastSnapState = snapState;
      this.canvasController.requestUpdate();
    }
  }

  _endSnapping() {
    this._snapping?.end();
    this._snapping = null;
    this._lastSnapState = undefined;
  }

  // Shows what a click on a hovered ribbon point will do: close, resume or select.
  _getPenPointHoverTarget(event) {
    const hit = this._hitTestRibbonPoint(event);
    if (!hit) {
      return null;
    }
    const ribbonData = this._getEditLayerRibbonData();
    if (!ribbonData) {
      return null;
    }
    const address = getRibbonPointAddress(ribbonData, hit.contourId, hit.pointId);
    if (!address) {
      return null;
    }
    let kind;
    if (this._getCloseTarget(hit)) {
      kind = "close";
    } else if (this.sceneController.selection.size) {
      // Drawing: the click places a point here too.
      return null;
    } else if (
      this._getOpenEndpointAt(ribbonData, ribbonData, hit.contourId, hit.pointId)
    ) {
      kind = "resume";
    } else {
      kind = "select";
    }
    return { x: address.point.x, y: address.point.y, kind };
  }

  // Repaint only when the answer changes.
  _updatePenPointHover(event) {
    this._setPenPointHover(this._getPenPointHoverTarget(event));
  }

  _setPenPointHover(target) {
    const previous = this.sceneModel.ribbonPenHoverTarget;
    if (
      previous?.kind === target?.kind &&
      previous?.x === target?.x &&
      previous?.y === target?.y
    ) {
      return;
    }
    this.sceneModel.ribbonPenHoverTarget = target;
    this.canvasController.requestUpdate();
  }

  _updateInsertHandlesPreview(event) {
    let preview = null;
    if (event.altKey && !this._hitTestRibbonPoint(event)) {
      const centerlineHit = this._hitTestRibbonCenterline(event);
      if (centerlineHit?.isLineSegment) {
        const ribbonData = this._getEditLayerRibbonData();
        const address =
          ribbonData &&
          getRibbonPointAddress(
            ribbonData,
            centerlineHit.contourId,
            centerlineHit.startPointId
          );
        const endAddress =
          ribbonData &&
          getRibbonPointAddress(
            ribbonData,
            centerlineHit.contourId,
            centerlineHit.endPointId
          );
        if (address && endAddress) {
          const start = address.point;
          const end = endAddress.point;
          preview = {
            points: [
              {
                x: Math.round(start.x + (end.x - start.x) / 3),
                y: Math.round(start.y + (end.y - start.y) / 3),
              },
              {
                x: Math.round(start.x + ((end.x - start.x) * 2) / 3),
                y: Math.round(start.y + ((end.y - start.y) * 2) / 3),
              },
            ],
          };
        }
      }
    }
    if (!insertHandlesEqual(this.sceneModel.ribbonInsertHandles, preview)) {
      this.sceneModel.ribbonInsertHandles = preview;
      this.canvasController.requestUpdate();
    }
  }

  async handleDrag(eventStream, initialEvent) {
    if (!this.sceneModel.selectedGlyph?.isEditing) {
      await this.editor.tools["pointer-tool"].handleDrag(eventStream, initialEvent);
      return;
    }

    const ribbonHit = this._hitTestRibbonPoint(initialEvent);
    if (ribbonHit) {
      const closeTarget = this._getCloseTarget(ribbonHit);
      if (closeTarget) {
        await this._handleCloseRibbonContour(closeTarget);
        eventStream.done();
        return;
      }
      // Only when idle: while drawing a click must place a point.
      if (!this.sceneController.selection.size) {
        this.sceneController.selection = new Set([
          makeRibbonPointKey(ribbonHit.contourId, ribbonHit.pointId),
        ]);
        eventStream.done();
        return;
      }
      // Drawing: add a point; never insert into a centerline under it.
      await this._handleAddRibbonPoint(eventStream, initialEvent);
      return;
    }

    const centerlineHit = this._hitTestRibbonCenterline(initialEvent);
    if (centerlineHit) {
      // While drawing, a hit on another contour's centerline extends the drawn contour.
      const drawingContourId = this._getDrawingContourId();
      if (drawingContourId != null && centerlineHit.contourId !== drawingContourId) {
        await this._handleAddRibbonPoint(eventStream, initialEvent);
        return;
      }
      if (initialEvent.altKey && centerlineHit.isLineSegment) {
        await this._handleInsertRibbonHandles(centerlineHit);
      } else {
        await this._handleInsertRibbonPoint(centerlineHit);
      }
      eventStream.done();
      return;
    }

    await this._handleAddRibbonPoint(eventStream, initialEvent);
  }

  _getDrawingEndpointPosition() {
    const ribbonData = this._getEditLayerRibbonData();
    if (!ribbonData) {
      return null;
    }
    const endpoint = this._getSelectedOpenEndpoint(ribbonData, ribbonData);
    return endpoint ? { x: endpoint.point.x, y: endpoint.point.y } : null;
  }

  _getDrawingContourId() {
    const ribbonData = this._getEditLayerRibbonData();
    if (!ribbonData) {
      return null;
    }
    const endpoint = this._getSelectedOpenEndpoint(ribbonData, ribbonData);
    return endpoint ? endpoint.contour.id : null;
  }

  // One editRibbon mutation on every editable layer as one undo item. `applyMutation(working, reference)` returns selection keys (edit layer only);
  // the layer's glyph is passed so a mutation can read its outline.
  async _editRibbonAcrossLayers(undoLabel, applyMutation) {
    await this.sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const editingLayers = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      const entries = Object.entries(editingLayers);
      if (!entries.length) {
        return;
      }
      const editLayerName = this.sceneSettings?.editLayerName;
      const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
      const referenceRibbonData = getRibbonData(editLayerGlyph);

      let primarySelection = null;
      const allChanges = [];
      for (const [layerName, layerGlyph] of entries) {
        const isEditLayer = layerGlyph === editLayerGlyph;
        const changes = editRibbon(
          layerGlyph,
          (working) => {
            const selectionKeys = applyMutation(
              working,
              referenceRibbonData,
              layerGlyph
            );
            if (isEditLayer && selectionKeys) {
              primarySelection = new Set(selectionKeys);
            }
          },
          { createIfMissing: true }
        );
        allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
      }

      const combined = new ChangeCollector().concat(...allChanges);
      await sendIncrementalChange(combined.change);
      if (primarySelection) {
        this.sceneController.selection = primarySelection;
      }
      return { changes: combined, undoLabel, broadcast: true };
    });
  }

  _getSelectedOpenEndpoint(ribbonData, referenceRibbonData) {
    const { ribbonPoint } = parseSelection([...this.sceneController.selection]);
    if (!ribbonPoint || ribbonPoint.length !== 1) {
      return null;
    }
    const { contourId, pointId } = parseRibbonPointKey(ribbonPoint[0]);
    return this._getOpenEndpointAt(ribbonData, referenceRibbonData, contourId, pointId);
  }

  _getOpenEndpointAt(ribbonData, referenceRibbonData, contourId, pointId) {
    const address = resolveRibbonAddressAcrossLayers(
      referenceRibbonData || ribbonData,
      ribbonData,
      contourId,
      pointId
    );
    if (!address || address.contour.closed || address.point.type) {
      return null;
    }
    const onCurves = address.contour.points.filter((point) => !point.type);
    if (onCurves.length < 1) {
      return null;
    }
    if (onCurves[0].id === address.point.id) {
      return { ...address, appendMode: "prepend" };
    }
    if (onCurves.at(-1).id === address.point.id) {
      return { ...address, appendMode: "append" };
    }
    return null;
  }

  async _handleAddRibbonPoint(eventStream, initialEvent) {
    let glyphPoint = this._snapPoint(initialEvent);
    if (!glyphPoint) {
      eventStream.done();
      return;
    }
    // Shift snaps to a whole angle from the previous point, from the edit layer, so all layers agree.
    if (initialEvent.shiftKey) {
      const previous = this._getDrawingEndpointPosition();
      if (previous) {
        glyphPoint = shiftConstrainPoint(previous, glyphPoint);
      }
    }
    const pointData = {
      x: Math.round(glyphPoint.x),
      y: Math.round(glyphPoint.y),
      type: null,
      smooth: false,
    };

    await this._editRibbonAcrossLayers(
      translate("edit-tools-ribbon.undo.add-point"),
      (working, referenceRibbonData) => {
        const endpoint = this._getSelectedOpenEndpoint(working, referenceRibbonData);
        if (endpoint) {
          // Continuing keeps the previous point's width per layer, so tapers do not reset.
          const point = makeRibbonPoint(
            { ...pointData, width: { ...endpoint.point.width } },
            working
          );
          if (endpoint.appendMode === "append") {
            endpoint.contour.points.push(point);
          } else {
            endpoint.contour.points.unshift(point);
          }
          return [makeRibbonPointKey(endpoint.contour.id, point.id)];
        }
        // Widths are per point; the first point takes the pen's width.
        const defaultWidth = this.penSettings.width();
        const contour = appendRibbonContour(working, {
          closed: false,
          defaultWidth,
          singleSided: this.penSettings.singleSided(),
          points: [],
        });
        const point = appendRibbonPoint(working, contour.id, {
          ...pointData,
          width: { left: defaultWidth / 2, right: defaultWidth / 2 },
        });
        return [makeRibbonPointKey(contour.id, point.id)];
      }
    );

    // No drag-to-curve: consume drag events.
    for await (const event of eventStream) {
    }
  }

  _getCloseTarget(ribbonHit) {
    const ribbonData = this._getEditLayerRibbonData();
    if (!ribbonData) {
      return null;
    }
    const { ribbonPoint } = parseSelection([...this.sceneController.selection]);
    if (!ribbonPoint || ribbonPoint.length !== 1) {
      return null;
    }
    const selected = parseRibbonPointKey(ribbonPoint[0]);
    if (selected.contourId !== ribbonHit.contourId) {
      return null;
    }
    const address = getRibbonPointAddress(
      ribbonData,
      ribbonHit.contourId,
      ribbonHit.pointId
    );
    if (!address || address.contour.closed) {
      return null;
    }
    const onCurves = address.contour.points.filter((point) => !point.type);
    if (onCurves.length < 2) {
      return null;
    }
    const firstId = onCurves[0].id;
    const lastId = onCurves.at(-1).id;
    const clickedId = ribbonHit.pointId;
    const selectedId = selected.pointId;
    const opposite =
      (selectedId === lastId && clickedId === firstId) ||
      (selectedId === firstId && clickedId === lastId);
    if (!opposite) {
      return null;
    }
    return { contourId: ribbonHit.contourId, clickedPointId: clickedId };
  }

  async _handleCloseRibbonContour(closeTarget) {
    await this._editRibbonAcrossLayers(
      translate("edit-tools-ribbon.undo.close-contour"),
      (working, referenceRibbonData) => {
        const address = resolveRibbonAddressAcrossLayers(
          referenceRibbonData || working,
          working,
          closeTarget.contourId,
          closeTarget.clickedPointId
        );
        if (!address) {
          return null;
        }
        closeRibbonContour(working, address.contour.id);
        return [makeRibbonPointKey(closeTarget.contourId, closeTarget.clickedPointId)];
      }
    );
  }

  _hitTestRibbonCenterline(event) {
    const ribbonData = this._getEditLayerRibbonData();
    if (!ribbonData?.contours?.length) {
      return null;
    }
    const glyphPoint = this._getGlyphPoint(event);
    if (!glyphPoint) {
      return null;
    }
    const margin = this.sceneController.mouseClickMargin * 1.5;

    for (const contour of ribbonData.contours) {
      const points = contour.points;
      const onCurveIndices = [];
      for (let i = 0; i < points.length; i++) {
        if (!points[i].type) {
          onCurveIndices.push(i);
        }
      }
      if (onCurveIndices.length < 2) {
        continue;
      }

      for (let i = 0; i < onCurveIndices.length - 1; i++) {
        const startIdx = onCurveIndices[i];
        const endIdx = onCurveIndices[i + 1];
        const hasOffCurve = endIdx - startIdx > 1;
        const bezierPoints = points.slice(startIdx, endIdx + 1);
        const hit = this._projectToSegment(glyphPoint, bezierPoints);
        if (hit && hit.distance <= margin) {
          return {
            contourId: contour.id,
            startPointId: points[startIdx].id,
            endPointId: points[endIdx].id,
            t: hit.t,
            point: hit.point,
            isLineSegment: !hasOffCurve,
            isClosingSegment: false,
          };
        }
      }

      if (contour.closed) {
        const lastIdx = onCurveIndices[onCurveIndices.length - 1];
        const firstIdx = onCurveIndices[0];
        const bezierPoints = [
          points[lastIdx],
          ...points.slice(lastIdx + 1),
          ...points.slice(0, firstIdx),
          points[firstIdx],
        ];
        const hasOffCurve = bezierPoints.length > 2;
        const hit = this._projectToSegment(glyphPoint, bezierPoints);
        if (hit && hit.distance <= margin) {
          return {
            contourId: contour.id,
            startPointId: points[lastIdx].id,
            endPointId: points[firstIdx].id,
            t: hit.t,
            point: hit.point,
            isLineSegment: !hasOffCurve,
            isClosingSegment: true,
          };
        }
      }
    }
    return null;
  }

  _projectToSegment(point, controlPoints) {
    if (controlPoints.length < 2) {
      return null;
    }
    if (controlPoints.length === 2) {
      return this._projectToLine(point, controlPoints[0], controlPoints[1]);
    }
    const bezier = makeBezier(controlPoints);
    const projected = bezier.project(point);
    return {
      distance: projected.d,
      t: projected.t,
      point: { x: projected.x, y: projected.y },
    };
  }

  _projectToLine(point, lineStart, lineEnd) {
    const dx = lineEnd.x - lineStart.x;
    const dy = lineEnd.y - lineStart.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) {
      return {
        distance: vector.distance(point, lineStart),
        t: 0,
        point: { ...lineStart },
      };
    }
    let t = ((point.x - lineStart.x) * dx + (point.y - lineStart.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    const closest = { x: lineStart.x + t * dx, y: lineStart.y + t * dy };
    return { distance: vector.distance(point, closest), t, point: closest };
  }

  _locateHitSegment(working, referenceRibbonData, hit) {
    const reference = referenceRibbonData || working;
    const start = resolveRibbonAddressAcrossLayers(
      reference,
      working,
      hit.contourId,
      hit.startPointId
    );
    const end = resolveRibbonAddressAcrossLayers(
      reference,
      working,
      hit.contourId,
      hit.endPointId
    );
    if (!start || !end || start.contour !== end.contour) {
      return null;
    }
    return {
      contour: start.contour,
      startIndex: start.pointIndex,
      endIndex: end.pointIndex,
    };
  }

  // A point inserted into a stroke takes the stroke's measured width there, along the line between its neighbours (the tangent when splitting a curve).
  // If measuring fails the point keeps its own width.
  _applyMeasuredWidth(working, contour, layerGlyph, pointId) {
    const index = contour.points.findIndex((point) => point.id === pointId);
    if (index < 0 || !layerGlyph) {
      return;
    }
    const count = contour.points.length;
    const previous =
      contour.points[index > 0 ? index - 1 : contour.isClosed ? count - 1 : -1];
    const next =
      contour.points[index < count - 1 ? index + 1 : contour.isClosed ? 0 : -1];
    if (!previous || !next) {
      return;
    }
    const point = contour.points[index];
    const measured = measureGeneratedHalfWidths(
      working,
      contour.id,
      layerGlyph.path,
      { x: point.x, y: point.y },
      { x: next.x - previous.x, y: next.y - previous.y }
    );
    if (!measured) {
      return;
    }
    const left = roundHalfWidth(measured.left);
    const right = roundHalfWidth(measured.right);
    point.width = {
      ...point.width,
      left,
      right,
      // Equal sides stay tied; unequal ones must not be, or the first edit would discard one.
      linked: left === right,
    };
  }

  async _handleInsertRibbonPoint(centerlineHit) {
    await this._editRibbonAcrossLayers(
      translate("edit-tools-ribbon.undo.insert-point"),
      (working, referenceRibbonData, layerGlyph) => {
        const seg = this._locateHitSegment(working, referenceRibbonData, centerlineHit);
        if (!seg) {
          return null;
        }
        const { contour, startIndex, endIndex } = seg;
        const t = centerlineHit.t;

        if (centerlineHit.isLineSegment) {
          const startPoint = contour.points[startIndex];
          const endPoint = contour.points[endIndex];
          const newPoint = makeRibbonPoint(
            {
              x: Math.round(startPoint.x + (endPoint.x - startPoint.x) * t),
              y: Math.round(startPoint.y + (endPoint.y - startPoint.y) * t),
              type: null,
              smooth: false,
            },
            working
          );
          const insertIndex = centerlineHit.isClosingSegment
            ? contour.points.length
            : startIndex + 1;
          contour.points.splice(insertIndex, 0, newPoint);
          this._applyMeasuredWidth(working, contour, layerGlyph, newPoint.id);
          return [makeRibbonPointKey(contour.id, newPoint.id)];
        }

        const newOnCurveId = centerlineHit.isClosingSegment
          ? this._splitClosingCubic(working, contour, startIndex, endIndex, t)
          : this._splitCubic(working, contour, startIndex, endIndex, t);
        if (newOnCurveId == null) {
          return null;
        }
        this._applyMeasuredWidth(working, contour, layerGlyph, newOnCurveId);
        return [makeRibbonPointKey(contour.id, newOnCurveId)];
      }
    );
  }

  _splitCubic(working, contour, startIndex, endIndex, t) {
    const points = contour.points;
    const bezierPoints = points.slice(startIndex, endIndex + 1);
    const bezier = makeBezier(bezierPoints);
    const split = bezier.split(t);
    const splitPoint = bezier.get(t);
    const insert = [];
    for (let k = 1; k < split.left.points.length - 1; k++) {
      insert.push(
        makeRibbonPoint(
          {
            x: Math.round(split.left.points[k].x),
            y: Math.round(split.left.points[k].y),
            type: "cubic",
          },
          working
        )
      );
    }
    const newOnCurve = makeRibbonPoint(
      {
        x: Math.round(splitPoint.x),
        y: Math.round(splitPoint.y),
        type: null,
        smooth: true,
      },
      working
    );
    insert.push(newOnCurve);
    for (let k = 1; k < split.right.points.length - 1; k++) {
      insert.push(
        makeRibbonPoint(
          {
            x: Math.round(split.right.points[k].x),
            y: Math.round(split.right.points[k].y),
            type: "cubic",
          },
          working
        )
      );
    }
    points.splice(startIndex + 1, endIndex - startIndex - 1, ...insert);
    return newOnCurve.id;
  }

  // Closing segments wrap, so the contour is rebuilt from its first on-curve.
  _splitClosingCubic(working, contour, lastOnCurveIndex, firstOnCurveIndex, t) {
    const points = contour.points;
    const bezierPoints = [
      points[lastOnCurveIndex],
      ...points.slice(lastOnCurveIndex + 1),
      ...points.slice(0, firstOnCurveIndex),
      points[firstOnCurveIndex],
    ];
    const bezier = makeBezier(bezierPoints);
    const split = bezier.split(t);
    const splitPoint = bezier.get(t);

    const newPoints = [];
    for (let j = firstOnCurveIndex; j <= lastOnCurveIndex; j++) {
      newPoints.push(points[j]);
    }
    for (let k = 1; k < split.left.points.length - 1; k++) {
      newPoints.push(
        makeRibbonPoint(
          {
            x: Math.round(split.left.points[k].x),
            y: Math.round(split.left.points[k].y),
            type: "cubic",
          },
          working
        )
      );
    }
    const newOnCurve = makeRibbonPoint(
      {
        x: Math.round(splitPoint.x),
        y: Math.round(splitPoint.y),
        type: null,
        smooth: true,
      },
      working
    );
    newPoints.push(newOnCurve);
    for (let k = 1; k < split.right.points.length - 1; k++) {
      newPoints.push(
        makeRibbonPoint(
          {
            x: Math.round(split.right.points[k].x),
            y: Math.round(split.right.points[k].y),
            type: "cubic",
          },
          working
        )
      );
    }
    contour.points = newPoints;
    return newOnCurve.id;
  }

  async _handleInsertRibbonHandles(centerlineHit) {
    await this._editRibbonAcrossLayers(
      translate("edit-tools-ribbon.undo.insert-handles"),
      (working, referenceRibbonData) => {
        const seg = this._locateHitSegment(working, referenceRibbonData, centerlineHit);
        if (!seg) {
          return null;
        }
        const { contour, startIndex, endIndex } = seg;
        const startPoint = contour.points[startIndex];
        const endPoint = contour.points[endIndex];
        const handle1 = makeRibbonPoint(
          {
            x: Math.round(startPoint.x + (endPoint.x - startPoint.x) / 3),
            y: Math.round(startPoint.y + (endPoint.y - startPoint.y) / 3),
            type: "cubic",
          },
          working
        );
        const handle2 = makeRibbonPoint(
          {
            x: Math.round(startPoint.x + ((endPoint.x - startPoint.x) * 2) / 3),
            y: Math.round(startPoint.y + ((endPoint.y - startPoint.y) * 2) / 3),
            type: "cubic",
          },
          working
        );
        const insertIndex = centerlineHit.isClosingSegment
          ? contour.points.length
          : startIndex + 1;
        contour.points.splice(insertIndex, 0, handle1, handle2);
        return [
          makeRibbonPointKey(contour.id, handle1.id),
          makeRibbonPointKey(contour.id, handle2.id),
        ];
      }
    );
  }

  async doDelete(event) {
    if (hasRibbonPointSelection(this.sceneController.selection)) {
      await this._handleDeleteRibbonPoints();
    } else {
      await this.editor.doDelete(event);
    }
  }

  async _handleDeleteRibbonPoints() {
    const { ribbonPoint } = parseSelection([...this.sceneController.selection]);
    const selectedIds = (ribbonPoint || []).map((item) => parseRibbonPointKey(item));
    if (!selectedIds.length) {
      return;
    }

    await this._editRibbonAcrossLayers(
      translate("edit-tools-ribbon.undo.delete-point"),
      (working, referenceRibbonData) => {
        const reference = referenceRibbonData || working;
        const deleteRefs = new Set();
        for (const { contourId, pointId } of selectedIds) {
          const address = resolveRibbonAddressAcrossLayers(
            reference,
            working,
            contourId,
            pointId
          );
          if (address) {
            deleteRefs.add(address.point);
          }
        }
        if (!deleteRefs.size) {
          return null;
        }

        // Deleting an on-curve point orphans its adjacent off-curve handles;
        // remove those too so no dangling handles remain.
        for (const contour of working.contours) {
          const pts = contour.points;
          const n = pts.length;
          for (let i = 0; i < n; i++) {
            if (pts[i].type || !deleteRefs.has(pts[i])) {
              continue;
            }
            const neighbors = [];
            if (i > 0) {
              neighbors.push(pts[i - 1]);
            } else if (contour.closed) {
              neighbors.push(pts[n - 1]);
            }
            if (i < n - 1) {
              neighbors.push(pts[i + 1]);
            } else if (contour.closed) {
              neighbors.push(pts[0]);
            }
            for (const neighbor of neighbors) {
              if (neighbor.type) {
                deleteRefs.add(neighbor);
              }
            }
          }
        }

        for (let ci = working.contours.length - 1; ci >= 0; ci--) {
          const contour = working.contours[ci];
          contour.points = contour.points.filter((point) => !deleteRefs.has(point));
          const onCurveCount = contour.points.filter((point) => !point.type).length;
          if (onCurveCount === 0) {
            working.contours.splice(ci, 1);
          } else if (contour.closed && onCurveCount < 2) {
            contour.closed = false;
          }
        }

        return [];
      }
    );
  }

  deactivate() {
    super.deactivate();
    this.penSettings.show(false);
    this._endSnapping();
    delete this.sceneModel.ribbonInsertHandles;
    delete this.sceneModel.ribbonPenHoverTarget;
    this.sceneController.hoverSelection = new Set();
    this.canvasController.requestUpdate();
  }

  // Deselecting ends the contour; no data changes, no undo record.
  handleContextMenu(event) {
    this.sceneController.selection = new Set();
    this._endSnapping();
    delete this.sceneModel.ribbonInsertHandles;
    delete this.sceneModel.ribbonPenHoverTarget;
    this.sceneController.hoverSelection = new Set();
    this.canvasController.requestUpdate();
    return true;
  }

  setCursor() {
    this.canvasController.canvas.style.cursor = this.sceneModel.selectedGlyph?.isEditing
      ? "crosshair"
      : "default";
  }
}

// Pen settings in the canvas corner, stored as app settings and written only on real changes.
const PEN_SIDES = [
  { value: "center", label: "C" },
  { value: "left", label: "L" },
  { value: "right", label: "R" },
].map((side) => ({
  ...side,
  tooltip: translate(`edit-tools-ribbon.side.${side.value}.tooltip`),
}));
const CUSTOM_WIDTH = "custom";

class RibbonPenSettings {
  constructor(tool) {
    this.tool = tool;
    this.element = document.querySelector("#ribbon-pen-settings");
    const model = applicationSettingsController.model;

    this.sideControl = html.createDomElement("segmented-control", {
      options: PEN_SIDES,
      value: model.ribbonPenSide,
    });
    this.sideControl.addEventListener("change", (event) =>
      writeSetting("ribbonPenSide", event.detail.value)
    );

    this.customField = smolEntry({});
    this.customField.addEventListener("change", () => {
      const width = Number(this.customField.value);
      if (Number.isFinite(width) && width > 0) {
        writeSetting("ribbonPenCustomWidth", Math.round(width));
        writeSetting("ribbonPenWidthChoice", CUSTOM_WIDTH);
      }
      this.refresh();
    });
    this.customHeading = html.div({ class: "settings-card-heading menu-heading" }, [
      html.span({}, ["Custom width"]),
      this.customField,
    ]);
    this.customHeading.addEventListener("click", (event) => {
      if (event.target !== this.customField) {
        writeSetting("ribbonPenWidthChoice", CUSTOM_WIDTH);
        this.widthDropdown.closeMenu();
      }
    });

    this.widthDropdown = html.createDomElement("multi-select-dropdown", {
      singleChoice: true,
    });
    this.widthDropdown.header = this.customHeading;
    this.widthDropdown.style.setProperty("--multi-select-dropdown-width", "88px");
    // Read on open: the edited master's presets for the glyph's case.
    this.widthDropdown.addEventListener("mousedown", () => this.refresh(), true);
    this.widthDropdown.addEventListener("change", (event) => {
      const name = event.detail.item?.value;
      if (name) {
        writeSetting("ribbonPenWidthChoice", name);
      }
    });

    this.element.append(this.sideControl, this.widthDropdown);
    applicationSettingsController.addKeyListener(
      ["ribbonPenSide", "ribbonPenWidthChoice", "ribbonPenCustomWidth"],
      () => this.refresh()
    );
    tool.sceneSettingsController.addKeyListener(
      ["selectedGlyphName", "fontLocationSourceMapped"],
      () => this.refresh()
    );
  }

  show(on) {
    this.element.hidden = !on;
    if (on) {
      this.refresh();
    }
  }

  presets() {
    const sceneSettings = this.tool.sceneSettings;
    const list = resolveEffectiveSourceRibbonDefault(
      this.tool.editor.fontController,
      sceneSettings?.fontLocationSourceMapped || sceneSettings?.fontLocationSource,
      RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS
    );
    const glyphCase = getRibbonGlyphCase(sceneSettings?.selectedGlyphName);
    return (Array.isArray(list) ? list : []).filter(
      (preset) => preset.case === glyphCase && preset.name
    );
  }

  _pickedPreset() {
    const choice = applicationSettingsController.model.ribbonPenWidthChoice;
    return choice === CUSTOM_WIDTH
      ? null
      : (this.presets().find((preset) => preset.name === choice) ?? null);
  }

  width() {
    const preset = this._pickedPreset();
    const width = Number(
      preset ? preset.width : applicationSettingsController.model.ribbonPenCustomWidth
    );
    return Number.isFinite(width) && width > 0 ? width : DEFAULT_RIBBON_WIDTH;
  }

  singleSided() {
    const side = applicationSettingsController.model.ribbonPenSide;
    return side === "left" || side === "right" ? side : null;
  }

  refresh() {
    const model = applicationSettingsController.model;
    if (this.sideControl.value !== model.ribbonPenSide) {
      this.sideControl.value = model.ribbonPenSide;
    }
    const custom = String(model.ribbonPenCustomWidth);
    if (
      document.activeElement !== this.customField &&
      this.customField.value !== custom
    ) {
      this.customField.value = custom;
    }
    const picked = this._pickedPreset();
    this.customHeading.classList.toggle("checked", !picked);
    this.widthDropdown.label = `Custom · ${custom}`;
    this.widthDropdown.items = this.presets().map((preset) => ({
      value: preset.name,
      label: `${preset.name} · ${preset.width}`,
      checked: preset.name === picked?.name,
    }));
  }
}

function writeSetting(key, value) {
  if (applicationSettingsController.model[key] !== value) {
    applicationSettingsController.model[key] = value;
  }
}

function insertHandlesEqual(a, b) {
  if (!a && !b) {
    return true;
  }
  if (!a || !b || a.points.length !== b.points.length) {
    return false;
  }
  return a.points.every(
    (point, i) => point.x === b.points[i].x && point.y === b.points[i].y
  );
}

// Build a bezier-js curve from 3 (quad) or 4 (cubic) control points. More than 4
// points are approximated as a cubic using the outer control points.
function makeBezier(controlPoints) {
  const coords = [];
  if (controlPoints.length <= 3) {
    for (const point of controlPoints) {
      coords.push(point.x, point.y);
    }
  } else {
    const p = controlPoints;
    coords.push(
      p[0].x,
      p[0].y,
      p[1].x,
      p[1].y,
      p[p.length - 2].x,
      p[p.length - 2].y,
      p[p.length - 1].x,
      p[p.length - 1].y
    );
  }
  return new Bezier(...coords);
}

// One decimal: rounding half-widths to units would move the edge by half a unit.
function roundHalfWidth(value) {
  return Math.round(value * 10) / 10;
}
