import {
  eventMatchesActionShortCut,
  makeHoldKeyRelease,
} from "@fontra/core/actions.js";
import { measureRuler } from "@fontra/core/marker-measure.js";
import { aimedDirection } from "@fontra/core/marker-model.js";
import { centeredRect } from "@fontra/core/rectangle.ts";
import {
  getRibbonPointHalfWidth,
  getRibbonPointNudge,
  getRibbonPointWidth,
  getRibbonEdgePointAddress,
  generatedPathContourIndices,
  getRibbonData,
  getRibbonPoint,
  getRibbonEdgePointPosition,
} from "@fontra/core/ribbon-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import { VarPackedPath } from "@fontra/core/var-path.js";
import * as vector from "@fontra/core/vector.js";
import { rulerPlacement } from "./marker-editing.js";

const REALTIME_MEASURE_ACTION = "action.realtime.measure";
const REALTIME_MEASURE_DIRECT_ACTION = "action.realtime.measure-direct";

export class MeasureInteraction {
  constructor(tool) {
    this.tool = tool;
    this._boundKeyUp = null;
    this._boundAltKeyDown = null;
    this._boundAltKeyUp = null;
    this._boundWindowBlur = null;
  }

  get sceneController() {
    return this.tool.sceneController;
  }

  get sceneModel() {
    return this.tool.sceneModel;
  }

  get canvasController() {
    return this.tool.canvasController;
  }

  get isActive() {
    return this.sceneModel.measureMode;
  }

  handleKeyDown(event) {
    if (
      eventMatchesActionShortCut(REALTIME_MEASURE_ACTION, event) ||
      eventMatchesActionShortCut(REALTIME_MEASURE_DIRECT_ACTION, event)
    ) {
      if (!this.sceneModel.measureMode) {
        this.sceneModel.setMeasureActive(true, {
          showDirect:
            eventMatchesActionShortCut(REALTIME_MEASURE_DIRECT_ACTION, event) ||
            event.altKey,
        });
        const isRelease = makeHoldKeyRelease(REALTIME_MEASURE_ACTION, event);
        this._boundKeyUp = (e) => {
          if (isRelease(e)) this._end();
        };
        window.addEventListener("keyup", this._boundKeyUp);
        this._boundAltKeyDown = (e) => this._handleAltKeyDown(e);
        window.addEventListener("keydown", this._boundAltKeyDown);
        this._boundAltKeyUp = (e) => this._handleAltKeyUp(e);
        window.addEventListener("keyup", this._boundAltKeyUp);
        this._boundWindowBlur = () => this._end();
        window.addEventListener("blur", this._boundWindowBlur);
        this.canvasController.requestUpdate();
      }
      return true;
    }
    return false;
  }

  handleHover(event) {
    if (!this.sceneModel.measureMode) return false;
    const point = this.sceneController.localPoint(event);
    const size = this.sceneController.mouseClickMargin;
    this.sceneModel.setMeasureShowDirect(event.altKey);
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();

    const handle = this._findControlPointForMeasure(point, size, positionedGlyph);
    const edgePoint = handle
      ? null
      : this._findRibbonEdgePointForMeasure(point, size, positionedGlyph);

    // With a selection the hovered distance comes first. Ribbon handles are passed as the point to measure to.
    const distance = this._findSelectionDistance(
      point,
      size,
      positionedGlyph,
      handle?.type === "ribbon" ? handle.p1 : edgePoint?.p2
    );
    let target = distance ? { kind: "selectionDistance", payload: distance } : null;
    if (!target && handle) {
      target = { kind: "handle", payload: handle };
    }
    if (!target && edgePoint) {
      target = { kind: "ribbonEdgePoint", payload: edgePoint };
    }
    if (!target) {
      const segment = this._findSegmentForMeasure(point, size, positionedGlyph);
      if (segment) target = { kind: "segment", payload: segment };
    }
    if (!target) {
      const stem = this._findStemForMeasure(point, positionedGlyph);
      if (stem) target = { kind: "stem", payload: stem };
    }
    if (!target) {
      const points = this._getMeasurePointsFromSelection();
      if (points) target = { kind: "points", payload: points };
    }

    const current = this.sceneModel.getMeasureHoverTarget();
    if (!this._targetsEqual(target, current)) {
      this.sceneModel.setMeasureHoverTarget(
        target?.kind ?? null,
        target?.payload ?? null
      );
      this.canvasController.requestUpdate();
    }
    return true;
  }

  _findRibbonEdgePointForMeasure(
    point,
    size,
    positionedGlyph = this.sceneModel.getSelectedPositionedGlyph()
  ) {
    const hit = this.sceneModel.ribbonEdgePointAtPoint(point, size, positionedGlyph);
    if (!hit) {
      return null;
    }
    const layerGlyph = this.sceneModel._getEditLayerGlyph(positionedGlyph);
    const ribbonData = getRibbonData(layerGlyph);
    const address = getRibbonEdgePointAddress(
      ribbonData,
      hit.contourId,
      hit.pointId,
      hit.side
    );
    if (!address) {
      return null;
    }
    const { contour, point: ribbonPoint, side, defaultWidth } = address;
    const sideWidths = {
      left: getRibbonPointHalfWidth(ribbonPoint, defaultWidth, "left"),
      right: getRibbonPointHalfWidth(ribbonPoint, defaultWidth, "right"),
    };
    return {
      p1: { x: ribbonPoint.x, y: ribbonPoint.y },
      p2: getRibbonEdgePointPosition(contour, ribbonPoint, side, {
        ribbonData,
        path: layerGlyph?.path,
      }),
      width: getRibbonPointWidth(ribbonPoint, defaultWidth),
      sideWidths,
      tangentialShift: getRibbonPointNudge(ribbonPoint, side, defaultWidth),
      side,
      type: "ribbonEdgePoint",
    };
  }

  _handleAltKeyDown(event) {
    if (!this.sceneModel.measureMode) return;
    if (event.key === "Alt" || event.altKey) {
      this.sceneModel.setMeasureShowDirect(true);
      this.canvasController.requestUpdate();
    }
  }

  _handleAltKeyUp(event) {
    if (!this.sceneModel.measureMode) return;
    if (event.key === "Alt" || !event.altKey) {
      this.sceneModel.setMeasureShowDirect(false);
      this.sceneModel.setMeasureHoverTarget(null, null);
      this.canvasController.requestUpdate();
    }
  }

  _end() {
    if (!this.sceneModel.measureMode) return;
    this.sceneModel.resetMeasureState();
    for (const [eventName, bound] of [
      ["keyup", this._boundKeyUp],
      ["keydown", this._boundAltKeyDown],
      ["keyup", this._boundAltKeyUp],
      ["blur", this._boundWindowBlur],
    ]) {
      if (bound) window.removeEventListener(eventName, bound);
    }
    this._boundKeyUp =
      this._boundAltKeyDown =
      this._boundAltKeyUp =
      this._boundWindowBlur =
        null;
    this.canvasController.requestUpdate();
  }

  _findControlPointForMeasure(
    point,
    size,
    positionedGlyph = this.sceneModel.getSelectedPositionedGlyph()
  ) {
    // Ribbon handles before generated path handles.
    const ribbonHandle = this.sceneModel.ribbonHandleAtPoint(
      point,
      size,
      positionedGlyph
    );
    if (ribbonHandle) {
      return { ...ribbonHandle, type: "ribbon" };
    }

    if (!positionedGlyph?.glyph?.path) {
      return null;
    }

    const glyphPoint = {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };

    const path = positionedGlyph.glyph.path;
    const candidatePointIndices = [];
    const searchRect = centeredRect(glyphPoint.x, glyphPoint.y, size);
    for (const hit of path.iterPointsInRect(searchRect)) {
      const pointType = path.pointTypes[hit.pointIndex];
      const isOnCurve = (pointType & 0x03) === 0;
      if (!isOnCurve) {
        candidatePointIndices.push(hit.pointIndex);
      }
    }

    const pointIndex = path.pointIndexNearPointFromPointIndices(
      glyphPoint,
      size,
      candidatePointIndices
    );
    if (pointIndex === undefined) return null;

    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    const contourInfo = path.contourInfo[contourIndex];
    const numContourPoints = path.getNumPointsOfContour(contourIndex);
    const contourStart = pointIndex - contourPointIndex;
    const contourEnd = contourStart + numContourPoints;

    const getPrevIdx = (idx) => {
      if (idx > contourStart) return idx - 1;
      return contourInfo.isClosed ? contourEnd - 1 : null;
    };
    const getNextIdx = (idx) => {
      if (idx < contourEnd - 1) return idx + 1;
      return contourInfo.isClosed ? contourStart : null;
    };

    const prevIdx = getPrevIdx(pointIndex);
    const nextIdx = getNextIdx(pointIndex);
    const prevType = prevIdx == null ? null : path.pointTypes[prevIdx];
    const nextType = nextIdx == null ? null : path.pointTypes[nextIdx];
    const prevIsOnCurve = prevType != null && (prevType & 0x03) === 0;
    const nextIsOnCurve = nextType != null && (nextType & 0x03) === 0;

    let anchorIdx;
    if (prevIsOnCurve) {
      anchorIdx = prevIdx;
    } else if (nextIsOnCurve) {
      anchorIdx = nextIdx;
    }
    if (anchorIdx === undefined) return null;

    const handlePos = path.getPoint(pointIndex);
    const anchorPos = path.getPoint(anchorIdx);
    if (!handlePos || !anchorPos) return null;

    return {
      p1: { x: handlePos.x, y: handlePos.y },
      p2: { x: anchorPos.x, y: anchorPos.y },
      tensionContext: this._buildPathTensionContext(path, contourIndex, pointIndex),
      pointNumber: contourPointIndex,
      type: "path",
    };
  }

  _buildPathTensionContext(path, contourIndex, hoveredPointIndex) {
    for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
      if (!segment?.points || segment.points.length !== 4) {
        continue;
      }
      const parentIndices = segment.parentPointIndices || [];
      if (parentIndices.length !== 4) {
        continue;
      }
      const off1IsCubic = (path.pointTypes[parentIndices[1]] & 0x03) === 0x02;
      const off2IsCubic = (path.pointTypes[parentIndices[2]] & 0x03) === 0x02;
      if (!off1IsCubic || !off2IsCubic) {
        continue;
      }
      let hoveredHandleSide = null;
      if (parentIndices[1] === hoveredPointIndex) {
        hoveredHandleSide = "start";
      } else if (parentIndices[2] === hoveredPointIndex) {
        hoveredHandleSide = "end";
      }
      if (!hoveredHandleSide) {
        continue;
      }
      return {
        segmentPoints: segment.points.map((pt) => ({ x: pt.x, y: pt.y })),
        hoveredHandleSide,
      };
    }
    return null;
  }

  _findSegmentForMeasure(
    point,
    size,
    positionedGlyph = this.sceneModel.getSelectedPositionedGlyph()
  ) {
    // Centerline before the generated outline.
    const ribbonSegment = this.sceneModel.ribbonSegmentAtPoint(
      point,
      size * 1.5,
      positionedGlyph
    );
    if (ribbonSegment) {
      return { ...ribbonSegment, type: "ribbon" };
    }

    if (!positionedGlyph?.glyph?.path) {
      return null;
    }

    const glyphPoint = {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };

    return this._findPathSegmentNear(
      positionedGlyph.glyph.path,
      glyphPoint,
      size * 1.5
    );
  }

  _findPathSegmentNear(path, point, margin, skipContours = undefined) {
    const contourInfo = path.contourInfo;
    if (!contourInfo?.length) return null;

    for (let contourIdx = 0; contourIdx < contourInfo.length; contourIdx++) {
      if (skipContours?.has(contourIdx)) {
        continue;
      }
      const info = contourInfo[contourIdx];
      const startPoint =
        contourIdx === 0 ? 0 : contourInfo[contourIdx - 1].endPoint + 1;
      const endPoint = info.endPoint;
      const onCurveIndices = [];
      for (let i = startPoint; i <= endPoint; i++) {
        if ((path.pointTypes[i] & 0x03) === 0) {
          onCurveIndices.push(i);
        }
      }

      for (let i = 0; i < onCurveIndices.length; i++) {
        const idx1 = onCurveIndices[i];
        const idx2 = onCurveIndices[(i + 1) % onCurveIndices.length];
        if (!info.isClosed && i === onCurveIndices.length - 1) continue;

        const p1 = path.getPoint(idx1);
        const p2 = path.getPoint(idx2);
        const controlPoints = [];
        let j = idx1 + 1;
        const limit = idx2 > idx1 ? idx2 : endPoint + 1 + idx2 - startPoint;
        while (j < limit) {
          const actualIdx = j <= endPoint ? j : startPoint + (j - endPoint - 1);
          const cp = path.getPoint(actualIdx);
          if ((path.pointTypes[actualIdx] & 0x03) !== 0) {
            controlPoints.push(cp);
          }
          j++;
        }

        const dist = this._distanceToCurve(point, p1, p2, controlPoints);
        if (dist <= margin) {
          return {
            p1: { x: p1.x, y: p1.y },
            p2: { x: p2.x, y: p2.y },
            contourIndex: contourIdx,
            type: "path",
          };
        }
      }
    }

    return null;
  }

  // In the black: the stem span a power ruler here would read around the cursor. Null in the white.
  _findStemForMeasure(point, positionedGlyph) {
    const hitTester = positionedGlyph?.glyph?.flattenedPathHitTester;
    if (!hitTester) {
      return null;
    }
    const local = { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y };
    const placement = rulerPlacement(hitTester, local, undefined, false);
    if (!placement) {
      return null;
    }
    const direction = aimedDirection({ angle: placement.angle });
    const { intersections, measurePoints } = measureRuler(
      hitTester,
      placement.at,
      direction
    );
    // Distance along the ray per crossing (cursor at 0); crossings may run against the aim, so find the span straddling 0.
    const along = (p) => vector.dotVector(vector.subVectors(p, local), direction);
    const span = measurePoints.findIndex(
      (_, i) => along(intersections[i]) * along(intersections[i + 1]) <= 0
    );
    if (span < 0 || !measurePoints[span].inside) {
      return null;
    }
    const { x: x1, y: y1 } = intersections[span];
    const { x: x2, y: y2 } = intersections[span + 1];
    return { p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 }, type: "path" };
  }

  _getMeasurePointsFromSelection() {
    const { point: pointSelection } = parseSelection(this.sceneController.selection);
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    const path = positionedGlyph?.glyph?.path;
    if (!pointSelection?.length || !path) return null;

    const points = [];
    for (const idx of pointSelection) {
      const pt = path.getPoint(idx);
      if (!pt) continue;
      points.push({ x: pt.x, y: pt.y });
    }

    if (points.length !== 2) {
      return null;
    }

    return {
      p1: points[0],
      p2: points[1],
      type: "path",
    };
  }

  _distanceToCurve(point, p1, p2, controlPoints) {
    if (!controlPoints?.length) {
      return this._distanceToSegment(point, p1, p2);
    }

    const samples = 16;
    let minDist = Infinity;

    for (let i = 0; i < samples; i++) {
      const t1 = i / samples;
      const t2 = (i + 1) / samples;
      const pt1 = this._evaluateBezier(t1, p1, p2, controlPoints);
      const pt2 = this._evaluateBezier(t2, p1, p2, controlPoints);
      const dist = this._distanceToSegment(point, pt1, pt2);
      if (dist < minDist) {
        minDist = dist;
      }
    }

    return minDist;
  }

  _evaluateBezier(t, p1, p2, controlPoints) {
    if (controlPoints.length === 2) {
      const cp1 = controlPoints[0];
      const cp2 = controlPoints[1];
      const mt = 1 - t;
      const mt2 = mt * mt;
      const mt3 = mt2 * mt;
      const t2 = t * t;
      const t3 = t2 * t;
      return {
        x: mt3 * p1.x + 3 * mt2 * t * cp1.x + 3 * mt * t2 * cp2.x + t3 * p2.x,
        y: mt3 * p1.y + 3 * mt2 * t * cp1.y + 3 * mt * t2 * cp2.y + t3 * p2.y,
      };
    }
    if (controlPoints.length === 1) {
      const cp = controlPoints[0];
      const mt = 1 - t;
      const mt2 = mt * mt;
      const t2 = t * t;
      return {
        x: mt2 * p1.x + 2 * mt * t * cp.x + t2 * p2.x,
        y: mt2 * p1.y + 2 * mt * t * cp.y + t2 * p2.y,
      };
    }
    return {
      x: p1.x + t * (p2.x - p1.x),
      y: p1.y + t * (p2.y - p1.y),
    };
  }

  _distanceToSegment(point, p1, p2) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const lengthSq = dx * dx + dy * dy;

    if (lengthSq === 0) {
      return Math.hypot(point.x - p1.x, point.y - p1.y);
    }

    let t = ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));

    const projX = p1.x + t * dx;
    const projY = p1.y + t * dy;

    return Math.hypot(point.x - projX, point.y - projY);
  }

  // With a selection, Q measures between boxes (point, contour or component); with Alt, point to point distance and angle. The selection is never a target.
  _findSelectionDistance(point, size, positionedGlyph, ribbonPoint = undefined) {
    const selection = this.sceneController.selection;
    const glyph = positionedGlyph?.glyph;
    if (!selection?.size || !glyph) {
      return null;
    }
    const selectionBox = glyph.getSelectionBounds(selection);
    if (!selectionBox) {
      return null;
    }
    const hovered = this._hoveredObject(
      point,
      size,
      positionedGlyph,
      selection,
      ribbonPoint
    );
    if (!hovered) {
      return null;
    }
    let directPoints = null;
    if (hovered.point) {
      const from = this._singleSelectedPoint(selection, glyph.path, positionedGlyph);
      if (from) {
        directPoints = { p1: from, p2: hovered.point };
      }
    }
    return {
      selectionBox,
      hoveredBox: hovered.box,
      direct: directPoints,
      type: "selectionDistance",
      key: JSON.stringify([selectionBox, hovered.box, !!directPoints]),
    };
  }

  _hoveredObject(point, size, positionedGlyph, selection, ribbonPoint) {
    const glyph = positionedGlyph.glyph;
    const path = glyph.path;
    const local = { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y };

    const pointIndex = path.pointIndexNearPoint(local, size);
    if (pointIndex !== undefined && !selection.has(`point/${pointIndex}`)) {
      const hit = path.getPoint(pointIndex);
      return {
        point: { x: hit.x, y: hit.y },
        box: { xMin: hit.x, yMin: hit.y, xMax: hit.x, yMax: hit.y },
      };
    }

    // Ribbon points are found by the centerline hit test.
    for (const key of this.sceneModel.ribbonPointAtPoint(point, size)) {
      if (selection.has(key)) {
        continue;
      }
      const hit = this._ribbonPointPosition(key, positionedGlyph);
      if (hit) {
        return {
          point: hit,
          box: { xMin: hit.x, yMin: hit.y, xMax: hit.x, yMax: hit.y },
        };
      }
    }

    if (ribbonPoint) {
      const { x, y } = ribbonPoint;
      return { point: { x, y }, box: { xMin: x, yMin: y, xMax: x, yMax: y } };
    }

    for (const key of this.sceneModel.componentSelectionAtPoint(point, size)) {
      if (selection.has(key)) {
        continue;
      }
      const index = parseSelection(new Set([key])).component?.[0];
      const bounds = glyph.components[index]?.bounds;
      if (bounds) {
        return { box: bounds };
      }
    }

    // Contours the selection touches are not targets (their points are).
    const selectedContours = this._selectedPathContours(
      selection,
      path,
      positionedGlyph
    );
    const segment = this._findPathSegmentNear(
      path,
      local,
      size * 1.5,
      selectedContours
    );
    if (segment && segment.contourIndex !== undefined) {
      const contour = path.getUnpackedContour(segment.contourIndex);
      const bounds = VarPackedPath.fromUnpackedContours([contour]).getBounds();
      if (bounds) {
        return { box: bounds };
      }
    }
    return null;
  }

  _singleSelectedPoint(selection, path, positionedGlyph) {
    if (selection.size !== 1) {
      return null;
    }
    const [key] = selection;
    const { point: outlinePoints, ribbonPoint: ribbonPoints } =
      parseSelection(selection);
    if (outlinePoints?.length === 1) {
      const from = path.getPoint(outlinePoints[0]);
      return from ? { x: from.x, y: from.y } : null;
    }
    if (ribbonPoints?.length === 1) {
      return this._ribbonPointPosition(key, positionedGlyph);
    }
    return null;
  }

  _ribbonPointPosition(key, positionedGlyph) {
    const [contourId, pointId] = String(key)
      .replace("ribbonPoint/", "")
      .split("/")
      .map(Number);
    const ribbonData = getRibbonData(
      this.sceneModel._getEditLayerGlyph(positionedGlyph)
    );
    const found = getRibbonPoint(ribbonData, contourId, pointId);
    return found ? { x: found.x, y: found.y } : null;
  }

  // Includes contours generated by selected ribbon contours.
  _selectedPathContours(selection, path, positionedGlyph) {
    const parsed = parseSelection(selection);
    const contours = new Set(
      (parsed.point || []).map((index) => path.getContourAndPointIndex(index)[0])
    );
    const ribbonData = getRibbonData(
      this.sceneModel._getEditLayerGlyph(positionedGlyph)
    );
    for (const kind of [
      "ribbonPoint",
      "ribbonEdgePoint",
      "editableGeneratedPoint",
      "editableGeneratedHandle",
    ]) {
      for (const key of parsed[kind] || []) {
        const contourId = Number(String(key).split("/")[0]);
        for (const index of generatedPathContourIndices(ribbonData, contourId)) {
          contours.add(index);
        }
      }
    }
    return contours;
  }

  _targetsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.kind !== b.kind) return false;
    if (a.payload?.key !== undefined || b.payload?.key !== undefined) {
      return a.payload?.key === b.payload?.key;
    }
    return this._measurePointsEqual(a.payload, b.payload);
  }

  _measurePointsEqual(mp1, mp2) {
    if (mp1 === mp2) return true;
    if (!mp1 || !mp2) return false;
    const t1 = mp1.tensionContext;
    const t2 = mp2.tensionContext;
    const sameTension =
      (!t1 && !t2) ||
      (t1 &&
        t2 &&
        t1.hoveredHandleSide === t2.hoveredHandleSide &&
        JSON.stringify(t1.segmentPoints) === JSON.stringify(t2.segmentPoints));
    return (
      mp1.type === mp2.type &&
      mp1.p1?.x === mp2.p1?.x &&
      mp1.p1?.y === mp2.p1?.y &&
      mp1.p2?.x === mp2.p2?.x &&
      mp1.p2?.y === mp2.p2?.y &&
      sameTension
    );
  }
}
