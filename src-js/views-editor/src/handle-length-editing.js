import { recordChanges } from "@fontra/core/change-recorder.js";
import {
  handleOwnerIndex,
  slideHandleAlongItself,
} from "@fontra/core/handle-length.js";
import { getRibbonData, parseRibbonPointKey } from "@fontra/core/ribbon-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import * as vector from "@fontra/core/vector.js";
import {
  cloneLayerGlyphForRibbonEdit,
  makeEditRibbonChange,
  resolveRibbonAddressAcrossLayers,
} from "./ribbon-editing.js";

export const HANDLE_LENGTH_BEHAVIOR_NAME = "handle-length";

// B-drag behaviour name; generated-contour handles do not engage (their ribbon owns them). Null falls through to a plain move.
export function getHandleLengthBehaviorName(
  modifiers,
  targetKinds,
  selection,
  layerGlyph,
  { isGeneratedContour = null } = {}
) {
  if (!modifiers?.handleLengthMode) return null;
  if (targetKinds?.has("ribbonEdgePoint")) return null;
  const targets = findHandleTargets(layerGlyph, selection, { isGeneratedContour });
  return targets ? HANDLE_LENGTH_BEHAVIOR_NAME : null;
}

// Selected handles with their on-curves; ribbon handles win over drawn ones (a ribbon write regenerates the outline).
function findHandleTargets(
  layerGlyph,
  selection,
  { isGeneratedContour = null, referenceRibbonData = null } = {}
) {
  const { point: pointSelection, ribbonPoint } = parseSelection(selection || new Set());
  if (ribbonPoint?.length) {
    const handles = findRibbonHandles(layerGlyph, ribbonPoint, referenceRibbonData);
    if (handles.length) return { ribbon: true, handles };
  }
  if (pointSelection?.length && layerGlyph?.path) {
    const handles = findPathHandles(
      layerGlyph.path,
      pointSelection,
      isGeneratedContour
    );
    if (handles.length) return { ribbon: false, handles };
  }
  return null;
}

function findPathHandles(path, pointIndices, isGeneratedContour) {
  const handles = [];
  for (const pointIndex of pointIndices) {
    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    if (isGeneratedContour?.(contourIndex)) continue;
    const contour = path.getUnpackedContour(contourIndex);
    const owner = handleOwnerIndex(contour.points, contour.isClosed, contourPointIndex);
    if (owner < 0) continue;
    handles.push({
      pointIndex,
      ownerIndex: pointIndex - contourPointIndex + owner,
    });
  }
  return handles;
}

function findRibbonHandles(layerGlyph, keys, referenceRibbonData) {
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData) return [];
  const handles = [];
  for (const key of keys) {
    const parsed = parseRibbonPointKey(`${key}`);
    if (!parsed) continue;
    const address = resolveRibbonAddressAcrossLayers(
      referenceRibbonData || ribbonData,
      ribbonData,
      parsed.contourId,
      parsed.pointId
    );
    if (!address) continue;
    const owner = handleOwnerIndex(
      address.contour.points,
      address.contour.closed === true,
      address.pointIndex
    );
    if (owner < 0) continue;
    handles.push({
      contourIndex: address.contourIndex,
      pointIndex: address.pointIndex,
      ownerIndex: owner,
    });
  }
  return handles;
}

// One target per layer, each along its own direction, so masters keep their angles. Frames record against a fresh pre-drag copy.
export function createHandleLengthTargetEntries(
  layerGlyph,
  selection,
  { isGeneratedContour = null, referenceRibbonData = null } = {}
) {
  const targets = findHandleTargets(layerGlyph, selection, {
    isGeneratedContour,
    referenceRibbonData,
  });
  if (!targets) return [];
  const write = targets.ribbon
    ? makeRibbonWriter(layerGlyph, targets.handles)
    : makePathWriter(layerGlyph, targets.handles);

  let rollbackChange = null;
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(delta) {
        const changes = write(delta);
        rollbackChange = changes.rollbackChange;
        return changes.change;
      },
      makeChangeForTransformation() {
        return null;
      },
    },
  ];
}

function makePathWriter(layerGlyph, handles) {
  const originalPath = layerGlyph.path.copy();
  return (delta) => {
    const scratch = { ...layerGlyph, path: originalPath.copy() };
    return recordChanges(scratch, (layerGlyphProxy) => {
      for (const { pointIndex, ownerIndex } of handles) {
        const moved = vector.roundVector(
          slideHandleAlongItself(
            originalPath.getPoint(ownerIndex),
            originalPath.getPoint(pointIndex),
            delta
          )
        );
        layerGlyphProxy.path.setPointPosition(pointIndex, moved.x, moved.y);
      }
    });
  };
}

function makeRibbonWriter(layerGlyph, handles) {
  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layerGlyph);
  const originalContours = getRibbonData(originalLayerGlyph).contours;
  return (delta) =>
    makeEditRibbonChange(originalLayerGlyph, (working) => {
      for (const { contourIndex, pointIndex, ownerIndex } of handles) {
        const points = originalContours[contourIndex].points;
        const moved = vector.roundVector(
          slideHandleAlongItself(points[ownerIndex], points[pointIndex], delta)
        );
        const point = working.contours[contourIndex].points[pointIndex];
        point.x = moved.x;
        point.y = moved.y;
      }
    });
}
