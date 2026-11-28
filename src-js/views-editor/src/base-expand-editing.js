import { recordChanges } from "@fontra/core/change-recorder.js";
import {
  computeContourExpandOffsets,
  offsetContourAlongNormals,
} from "@fontra/core/offset-contour.js";
import { parseSelection } from "@fontra/core/utils.ts";

export const BASE_EXPAND_BEHAVIOR_NAME = "base-expand";

// Ribbon geometry goes to the ribbon version. Both expand keys behave alike: drag direction decides growth.
export function getBaseExpandBehaviorName(modifiers, targetKinds, selection) {
  if (!modifiers?.fixedEdgePointMode && !modifiers?.fixedEdgePointCompressMode)
    return null;
  if (targetKinds?.has("ribbonPoint") || targetKinds?.has("ribbonEdgePoint"))
    return null;
  const { point: pointSelection } = parseSelection(selection || new Set());
  return pointSelection?.length ? BASE_EXPAND_BEHAVIOR_NAME : null;
}

function collectSelectedOnCurvesByContour(path, pointIndices, isGeneratedContour) {
  const byContour = new Map();
  for (const pointIndex of pointIndices) {
    const point = path.getPoint(pointIndex);
    if (!point || point.type) continue;
    const [contourIndex] = path.getContourAndPointIndex(pointIndex);
    if (isGeneratedContour?.(contourIndex)) continue;
    let indices = byContour.get(contourIndex);
    if (!indices) {
      indices = new Set();
      byContour.set(contourIndex, indices);
    }
    indices.add(pointIndex);
  }
  return byContour;
}

// For contours without the axis point: expand their own groups by the axis contour's projected distance.
function borrowOffsets(contour, selectedIndices, axisContour, axisIndex, delta) {
  const axisOffsets = computeContourExpandOffsets(
    axisContour.points,
    axisContour.isClosed,
    new Set([axisIndex]),
    axisIndex,
    delta
  );
  const distance = axisOffsets.get(axisIndex);
  if (distance === undefined) return new Map();
  const own = computeContourExpandOffsets(
    contour.points,
    contour.isClosed,
    selectedIndices,
    [...selectedIndices][0],
    { x: 0, y: 0 }
  );
  for (const key of own.keys()) own.set(key, distance);
  return own;
}

// One target entry for the path: positions are recomputed from the pre-drag geometry each frame. `options.isGeneratedContour(i)` marks contours to skip.
export function createBaseExpandTargetEntries(
  layerGlyph,
  selection,
  clickedPointIndex,
  { isGeneratedContour = null } = {}
) {
  const { point: pointSelection } = parseSelection(selection || new Set());
  if (!pointSelection?.length || !layerGlyph?.path) return [];
  const path = layerGlyph.path;
  const byContour = collectSelectedOnCurvesByContour(
    path,
    pointSelection,
    isGeneratedContour
  );
  if (!byContour.size) return [];

  // The clicked point sets the axis; for a marquee drag, the first selected on-curve.
  const clickedIsUsable = [...byContour.values()].some((indices) =>
    indices.has(clickedPointIndex)
  );
  const axisPointIndex = clickedIsUsable
    ? clickedPointIndex
    : [...byContour.values()][0].values().next().value;
  const [axisContourIndex] = path.getContourAndPointIndex(axisPointIndex);
  const axisContour = path.getUnpackedContour(axisContourIndex);
  const axisContourStart = path.getAbsolutePointIndex(axisContourIndex, 0);

  const originals = new Map();
  for (const contourIndex of byContour.keys()) {
    originals.set(contourIndex, {
      contour: path.getUnpackedContour(contourIndex),
      startIndex: path.getAbsolutePointIndex(contourIndex, 0),
    });
  }

  // Each frame records against a fresh copy of the pre-drag path, so the rollback covers the whole gesture.
  const originalPath = path.copy();

  let rollbackChange = null;
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(delta) {
        const scratch = { ...layerGlyph, path: originalPath.copy() };
        const changes = recordChanges(scratch, (layerGlyphProxy) => {
          for (const [contourIndex, selectedAbsolute] of byContour) {
            const { contour, startIndex } = originals.get(contourIndex);
            const selectedIndices = new Set(
              [...selectedAbsolute].map((absolute) => absolute - startIndex)
            );
            const clickedIndex =
              contourIndex === axisContourIndex
                ? axisPointIndex - axisContourStart
                : -1;
            // Other contours use the axis contour's projected distance, so the whole selection travels equally.
            const offsets =
              clickedIndex >= 0
                ? computeContourExpandOffsets(
                    contour.points,
                    contour.isClosed,
                    selectedIndices,
                    clickedIndex,
                    delta
                  )
                : borrowOffsets(
                    contour,
                    selectedIndices,
                    axisContour,
                    axisPointIndex - axisContourStart,
                    delta
                  );
            if (!offsets.size) continue;
            const workingPoints = structuredClone(contour.points);
            if (
              !offsetContourAlongNormals(
                contour.points,
                contour.isClosed,
                offsets,
                workingPoints,
                { offsetCorners: true }
              )
            ) {
              continue;
            }
            for (let i = 0; i < workingPoints.length; i++) {
              const before = contour.points[i];
              const after = workingPoints[i];
              if (after.x === before.x && after.y === before.y) continue;
              layerGlyphProxy.path.setPointPosition(startIndex + i, after.x, after.y);
            }
          }
        });
        rollbackChange = changes.rollbackChange;
        return changes.change;
      },
      makeChangeForTransformation() {
        return null;
      },
    },
  ];
}
