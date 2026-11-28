import {
  bulbRoleOfSide,
  findGeneratedPathAddress,
  getRibbonCapBallEdit,
  getRibbonData,
  parseEditableGeneratedHandleKey,
  parseEditableGeneratedPointKey,
  setRibbonCapBallEdit,
} from "@fontra/core/ribbon-model.js";
import { parseSelection } from "@fontra/core/utils.ts";
import {
  makeEditRibbonChange,
  resolveRibbonAddressAcrossLayers,
} from "./ribbon-editing.js";

// Edits the ball's points: E and its incoming handle follow the wall cut; B and C slide with Z/Alt. The easing fillet has no edits.

export function isBulbSelectionItem(item) {
  return bulbRoleOfSide(`${item}`.split("/")[2]) !== null;
}

export function createBulbPointTargetEntries(
  layerGlyph,
  selection,
  behaviorName,
  options
) {
  // Z carries; Alt (with or without Z) slides the point alone.
  const carry = behaviorName === "edge-point-tangent";
  if (
    !carry &&
    behaviorName !== "edge-point-tangent-interpolate" &&
    behaviorName !== "edge-point-interpolate"
  ) {
    return [];
  }
  const items = (parseSelection([...selection]).editableGeneratedPoint || [])
    .filter(isBulbSelectionItem)
    .map((item) => parseEditableGeneratedPointKey(`editableGeneratedPoint/${item}`))
    .filter((item) => item.side !== "bulb-entry");
  return makeBulbEntries(layerGlyph, items, options, (station, stored) => (delta) => {
    const along = dot(delta, station.tangent);
    return {
      slide: Math.round(stored.slide + along),
      carry: carry ? Math.round(stored.carry + along) : stored.carry,
    };
  });
}

export function createBulbHandleTargetEntries(
  layerGlyph,
  selection,
  behaviorName,
  options
) {
  // Ball handles keep their axes; no turn.
  if (behaviorName === "generated-handle-turn") return [];
  const equalize =
    behaviorName?.startsWith("equalize") === true ||
    behaviorName === "alternate" ||
    behaviorName === "alternate-constrain";
  const items = (parseSelection([...selection]).editableGeneratedHandle || [])
    .filter(isBulbSelectionItem)
    .map((item) => parseEditableGeneratedHandleKey(`editableGeneratedHandle/${item}`))
    .filter((item) => !(item.side === "bulb-entry" && item.role === "in"));
  return makeBulbEntries(layerGlyph, items, options, (station, stored, item) => {
    const slot = item.role;
    const other = slot === "in" ? "out" : "in";
    const handle = slot === "in" ? station.before : station.after;
    const opposite = slot === "in" ? station.after : station.before;
    const axis =
      unit(station.point, handle) ??
      (slot === "in" ? scale(station.tangent, -1) : station.tangent);
    return (delta) => {
      const along = dot(delta, axis);
      const values = { [slot]: Math.round(stored[slot] + along) };
      if (equalize && opposite) {
        const length = distance(station.point, handle) + along;
        values[other] = Math.round(
          stored[other] + length - distance(station.point, opposite)
        );
      }
      return values;
    };
  });
}

// One entry per layer; each frame rewrites the edit block from its mouse-down values, so the rollback covers the gesture.
function makeBulbEntries(layerGlyph, items, options, makeWriter) {
  const ribbonData = getRibbonData(layerGlyph);
  const reference = options?.referenceRibbonData || ribbonData;
  if (!ribbonData || !items.length) {
    return [];
  }
  const originalLayerGlyph = {
    ...layerGlyph,
    path: layerGlyph.path.copy(),
    customData: structuredClone(layerGlyph.customData || {}),
  };
  const writers = [];
  for (const item of items) {
    const role = bulbRoleOfSide(item.side);
    const address = resolveRibbonAddressAcrossLayers(
      reference,
      ribbonData,
      Number(item.contourId),
      Number(item.pointId)
    );
    if (!address) continue;
    const station = readStation(
      ribbonData,
      originalLayerGlyph.path,
      address.contour.id,
      address.point.id,
      item.side
    );
    if (!station?.tangent) continue;
    writers.push({
      contourIndex: address.contourIndex,
      pointIndex: address.pointIndex,
      role,
      write: makeWriter(station, getRibbonCapBallEdit(address.point, role), item),
    });
  }
  if (!writers.length) {
    return [];
  }
  let rollbackChange = null;
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(delta) {
        const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
          for (const { contourIndex, pointIndex, role, write } of writers) {
            const point = working.contours?.[contourIndex]?.points?.[pointIndex];
            if (point) setRibbonCapBallEdit(point, role, write(delta));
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

// Tangent from the previous handle to the next, as the generator reads it.
function readStation(ribbonData, path, contourId, pointId, side) {
  const at = (slot) => {
    const address = findGeneratedPathAddress(
      ribbonData,
      contourId,
      pointId,
      side,
      slot
    );
    if (!address) return null;
    try {
      return path.getPoint(
        path.getAbsolutePointIndex(address.pathContourIndex, address.contourPointIndex)
      );
    } catch {
      return null;
    }
  };
  const point = at("onCurve");
  if (!point) return null;
  const before = at("in");
  const after = at("out");
  const address = findGeneratedPathAddress(
    ribbonData,
    contourId,
    pointId,
    side,
    "onCurve"
  );
  const origin = ribbonData.generated?.find(
    (entry) => entry.pathContourIndex === address?.pathContourIndex
  )?.pointMap[address?.contourPointIndex];
  const tangent =
    (before && after && unit(before, after)) ||
    (after && unit(point, after)) ||
    (before && unit(before, point)) ||
    origin?.bulbTangent;
  return { point, before, after, tangent };
}

function unit(from, to) {
  if (!from || !to) return null;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length > 1e-9
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null;
}

function scale(v, factor) {
  return v ? { x: v.x * factor, y: v.y * factor } : null;
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

function distance(a, b) {
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
