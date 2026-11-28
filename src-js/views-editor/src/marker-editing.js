// The only write path for markers: each function writes all editable layers as one undo item, except placement (active source only).

import { recordChanges } from "@fontra/core/change-recorder.js";
import { ChangeCollector } from "@fontra/core/changes.js";
import {
  DIMENSION_LABEL_GRIP,
  aimCollapsedRay,
  markerGeometry,
} from "@fontra/core/marker-measure.js";
import {
  aimedCast,
  aimedRayOnPoint,
  allocateMarkerId,
  computeMarkerSignature,
  getMarkerData,
  getMarkerGroups,
  getMarkers,
  markerIndicesChanged,
  markerKind,
  nearestOnCurvePlace,
  nearestOnCurvePoint,
  nearestPlaceOnRibbon,
  refreshedMarkers,
  resolveMarkerEnd,
  setMarkerData,
  snapToCurvatureApex,
  unaimedRay,
  withAnchorPosition,
} from "@fontra/core/marker-model.js";
import { getRibbonData } from "@fontra/core/ribbon-model.js";
import { constrainHorVerDiag } from "./edit-behavior.js";

export const CURVATURE_APEX_REACH = 2;

export const MARKER_EDIT_SENDER = { senderID: "marker-editing" };

// Whole section: a partial write could desync an address and its signature.
function mutateMarkerData(layerGlyph, mutate) {
  const data = getMarkerData(layerGlyph) || { markers: [], groups: [] };
  const working = {
    ...data,
    markers: [...(data.markers || [])],
    groups: [...(data.groups || [])],
  };
  if (mutate(working) === false) {
    return;
  }
  setMarkerData(layerGlyph, working);
}

export async function runMarkerEdit(
  sceneController,
  undoLabel,
  applyToLayer,
  { editLayerOnly = false } = {}
) {
  return await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const entries = Object.entries(editingLayers);
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];

    const allChanges = [];
    for (const [layerName, layerGlyph] of entries) {
      if (editLayerOnly && layerGlyph !== editLayerGlyph) {
        continue;
      }
      const changes = recordChanges(layerGlyph, (proxy) => {
        mutateMarkerData(proxy, (data) => applyToLayer(data, proxy));
      });
      allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
    }

    const combined = new ChangeCollector().concat(...allChanges);
    await sendIncrementalChange(combined.change);
    return { changes: combined, undoLabel, broadcast: true };
  }, MARKER_EDIT_SENDER);
}

// Recorded against the whole glyph; layers with components are skipped (their contours cannot be numbered).
export function recordMarkerAnchorRefresh(glyph) {
  return recordChanges(glyph, (proxy) => {
    for (const [layerName, layer] of Object.entries(proxy.layers || {})) {
      const layerGlyph = layer?.glyph;
      if (!layerGlyph || layerGlyph.components?.length) {
        continue;
      }
      const markers = getMarkers(layerGlyph);
      if (!markers.length) {
        continue;
      }
      const refreshed = refreshedMarkers(
        markers,
        layerGlyph.path,
        getRibbonData(layerGlyph)
      );
      if (!refreshed) {
        continue;
      }
      mutateMarkerData(layerGlyph, (data) => {
        data.markers = refreshed;
      });
    }
  });
}

// Id from the edit layer, written to every layer, so copies match.
export async function placeMarker(
  sceneController,
  makeMarker,
  undoLabel = "Place Marker"
) {
  let id;
  return await runMarkerEdit(
    sceneController,
    undoLabel,
    (data, layerGlyph) => {
      id ??= allocateMarkerId(layerGlyph);
      const marker = makeMarker(id, layerGlyph);
      if (!marker) {
        return false;
      }
      data.markers.push({ ...marker, id });
    },
    { editLayerOnly: true }
  );
}

export async function deleteMarkers(sceneController, ids, undoLabel = "Delete Marker") {
  const doomed = new Set(ids);
  return await runMarkerEdit(sceneController, undoLabel, (data) => {
    data.markers = data.markers.filter((marker) => !doomed.has(marker.id));
  });
}

export async function setMarkerTarget(sceneController, id, target) {
  return await runMarkerEdit(sceneController, "Set Marker Target", (data) => {
    data.markers = data.markers.map((marker) =>
      marker.id === id ? withTarget(marker, target) : marker
    );
  });
}

function withTarget(marker, target) {
  const next = { ...marker };
  if (target === undefined || target === null || target === "") {
    delete next.target;
  } else {
    next.target = target;
  }
  return next;
}

// Address and signature are always written together.
export async function reanchorMarkerEnd(
  sceneController,
  id,
  endIndex,
  end,
  flattenedPath,
  undoLabel = "Reattach Marker"
) {
  const signature = computeMarkerSignature(flattenedPath);
  return await runMarkerEdit(sceneController, undoLabel, (data) => {
    data.markers = data.markers.map((marker) => {
      if (marker.id !== id) {
        return marker;
      }
      const ends = [...marker.ends];
      ends[endIndex] = end;
      return { ...marker, ends, signature };
    });
  });
}

export async function unaimMarker(sceneController, id, flattenedPath) {
  const signature = computeMarkerSignature(flattenedPath);
  return await runMarkerEdit(sceneController, "Reset Marker Direction", (data) => {
    let changed = false;
    data.markers = data.markers.map((marker) => {
      const ends = marker.id === id ? unaimedRay(marker.ends, flattenedPath) : null;
      if (!ends) {
        return marker;
      }
      changed = true;
      return { ...marker, ends, signature };
    });
    return changed;
  });
}

export async function setMarkerVisible(sceneController, id, visible) {
  return await runMarkerEdit(sceneController, "Show/Hide Marker", (data) => {
    data.markers = data.markers.map((marker) => {
      if (marker.id !== id) {
        return marker;
      }
      const next = { ...marker };
      if (visible) {
        delete next.hidden;
      } else {
        next.hidden = true;
      }
      return next;
    });
  });
}

// All markers take the same state, so a half-hidden set is never inverted.
export async function setMarkersVisible(sceneController, ids, visible) {
  const targets = new Set(ids);
  return await runMarkerEdit(sceneController, "Show/Hide Markers", (data) => {
    data.markers = data.markers.map((marker) => {
      if (!targets.has(marker.id)) {
        return marker;
      }
      const next = { ...marker };
      if (visible) {
        delete next.hidden;
      } else {
        next.hidden = true;
      }
      return next;
    });
  });
}

export async function setMarkerGroup(sceneController, id, groupId) {
  return await runMarkerEdit(sceneController, "Set Marker Group", (data) => {
    data.markers = data.markers.map((marker) => {
      if (marker.id !== id) {
        return marker;
      }
      const next = { ...marker };
      if (groupId) {
        next.groupId = groupId;
      } else {
        delete next.groupId;
      }
      return next;
    });
  });
}

export async function createGroup(sceneController, name) {
  let id;
  return await runMarkerEdit(sceneController, "Create Marker Group", (data) => {
    id ??= `group${(data.nextGroupId || 0) + 1}`;
    data.nextGroupId = (data.nextGroupId || 0) + 1;
    data.groups.push({ id, name, visible: true });
  });
}

export async function renameGroup(sceneController, id, name) {
  return await runMarkerEdit(sceneController, "Rename Marker Group", (data) => {
    data.groups = data.groups.map((group) =>
      group.id === id ? { ...group, name } : group
    );
  });
}

// Deleting a group ungroups its markers.
export async function deleteGroup(sceneController, id) {
  return await runMarkerEdit(sceneController, "Delete Marker Group", (data) => {
    data.groups = data.groups.filter((group) => group.id !== id);
    data.markers = data.markers.map((marker) => {
      if (marker.groupId !== id) {
        return marker;
      }
      const next = { ...marker };
      delete next.groupId;
      return next;
    });
  });
}

export async function setGroupVisible(sceneController, id, visible) {
  return await runMarkerEdit(sceneController, "Show/Hide Marker Group", (data) => {
    data.groups = data.groups.map((group) =>
      group.id === id ? { ...group, visible } : group
    );
  });
}

// Group switches do not unhide markers hidden individually.
export function markerIsVisible(layerGlyph, marker) {
  if (marker.hidden) {
    return false;
  }
  if (!marker.groupId) {
    return true;
  }
  const group = getMarkerGroups(layerGlyph).find((g) => g.id === marker.groupId);
  return group ? group.visible !== false : true;
}

export function getVisibleMarkers(layerGlyph) {
  return getMarkers(layerGlyph).filter((marker) => markerIsVisible(layerGlyph, marker));
}

// Ray drags rerun the nearest-hit search per frame, staying on the starting contour. Frames record against the mouse-down state.
export function markerAimGizmoKey(markerId) {
  return `marker:aim:${markerId}`;
}

export function markerRulerGizmoKey(markerId) {
  return `marker:ruler:${markerId}`;
}

export async function handleMarkerDrag({
  sceneController,
  eventStream,
  initialEvent,
  markerId,
  endIndex,
  extraLines = undefined,
  // The aim handle appears only after hover and hold.
  aimNow = false,
}) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  if (!positionedGlyph) {
    return;
  }
  const glyphController = positionedGlyph.glyph;
  const startMarker = getMarkers(
    sceneController.sceneModel._getEditLayerGlyph(positionedGlyph)
  ).find((marker) => marker.id === markerId);
  if (!startMarker) {
    return;
  }
  const kind = markerKind(startMarker);
  const hitTester = glyphController.flattenedPathHitTester;

  // Rulers take the normal of the nearest outline.
  if (kind === "ruler") {
    await dragMarkerFrames({
      sceneController,
      eventStream,
      markerId,
      undoLabel: "Move Ruler",
      frameMarker: (point, event) => {
        const placement = rulerPlacement(
          hitTester,
          { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
          extraLines,
          event.shiftKey
        );
        return placement ? { ...startMarker, ...placement } : undefined;
      },
    });
    return;
  }

  if (kind === "dimension" && endIndex === DIMENSION_LABEL_GRIP) {
    const geometry = markerGeometry(
      glyphController,
      startMarker,
      getRibbonData(sceneController.sceneModel._getEditLayerGlyph(positionedGlyph))
    );
    if (geometry.stale) {
      return;
    }
    await dragMarkerFrames({
      sceneController,
      eventStream,
      markerId,
      undoLabel: "Move Distance Line",
      frameMarker: (point) =>
        withDimensionLine(startMarker, geometry, {
          x: point.x - positionedGlyph.x,
          y: point.y - positionedGlyph.y,
        }),
    });
    return;
  }

  const draggedEndIndex =
    endIndex ?? startMarker.ends.findIndex((end) => end.kind !== "cast");
  const isRay = kind === "ray";
  const ridesOutline = isRay || kind === "curvature";
  const ribbonData = getRibbonData(
    sceneController.sceneModel._getEditLayerGlyph(positionedGlyph)
  );

  const signature = computeMarkerSignature(glyphController.flattenedPath);
  const path = glyphController.flattenedPath;

  // Re-aims: the anchor stays, the cast end takes the anchor-to-cursor direction.
  const aiming = isRay && startMarker.ends[draggedEndIndex]?.kind === "cast";
  const anchorPoint = aiming
    ? markerGeometry(glyphController, startMarker, ribbonData).anchorPoint
    : undefined;
  if (aiming && !anchorPoint) {
    return;
  }

  const draggedMarker = (point, event) => {
    const local = {
      x: point.x - positionedGlyph.x,
      y: point.y - positionedGlyph.y,
    };
    if (aiming) {
      // Holds still until the hold time, so a selecting grab does not turn it.
      if (!aimNow && !aimHoldElapsed(initialEvent, event)) {
        return undefined;
      }
      const direction = aimTowards(anchorPoint, local, {
        constrain: event.shiftKey,
        path,
        snapRadius: sceneController.mouseClickMargin,
      });
      return direction
        ? withEnd(startMarker, draggedEndIndex, aimedCast(direction), signature, {
            path,
            ribbonData,
          })
        : undefined;
    }
    // Rays may leave the outline; the magnet resists but never restricts.
    const newEnd = ridesOutline
      ? nearestEndOnContour(hitTester, path, point, positionedGlyph, ribbonData)
      : nearestPointEnd(glyphController, point, positionedGlyph);
    if (!newEnd) {
      // Dimension ends released on nothing stay put.
      return undefined;
    }
    const placedEnd =
      kind === "curvature"
        ? snapToCurvatureApex(
            newEnd,
            { path, ribbonData },
            { x: point.x - positionedGlyph.x, y: point.y - positionedGlyph.y },
            sceneController.mouseClickMargin * CURVATURE_APEX_REACH
          )
        : newEnd;
    const moved = withEnd(startMarker, draggedEndIndex, placedEnd, signature, {
      path,
      ribbonData,
    });
    if (!isRay) {
      return moved;
    }
    // A plain ray dropped where the normal measures nothing is aimed, as on placement.
    const aimed = aimCollapsedRay(moved.ends, path, hitTester);
    return { ...moved, ends: aimed || aimedRayOnPoint(moved.ends, path) };
  };

  await dragMarkerFrames({
    sceneController,
    eventStream,
    markerId,
    undoLabel: aiming ? "Aim Marker" : "Move Marker",
    frameMarker: draggedMarker,
  });
}

export async function dragMarkerFrames({
  sceneController,
  eventStream,
  markerId,
  undoLabel,
  frameMarker,
}) {
  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const layerInfo = Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    ).map(([layerName, layerGlyph]) => ({
      layerGlyph,
      changePath: ["layers", layerName, "glyph"],
    }));
    if (!layerInfo.length) {
      return;
    }

    let accumulated = new ChangeCollector();
    let dragged = false;

    for await (const event of eventStream) {
      if (event.type === "mouseup") {
        break;
      }
      if (event.type !== "mousemove") {
        continue;
      }
      const next = frameMarker(sceneController.localPoint(event), event);
      if (!next) {
        continue;
      }
      dragged = true;

      let frame = new ChangeCollector();
      for (const { layerGlyph, changePath } of layerInfo) {
        const layerChanges = recordChanges(layerGlyph, (proxy) => {
          mutateMarkerData(proxy, (data) => {
            data.markers = data.markers.map((marker) =>
              marker.id === markerId ? next : marker
            );
          });
        });
        frame = frame.concat(layerChanges.prefixed(changePath));
      }
      accumulated = accumulated.concat(frame);
      await sendIncrementalChange(frame.change, true);
    }

    if (!dragged || !accumulated.hasChange) {
      return;
    }
    return { changes: accumulated, undoLabel, broadcast: true };
  }, MARKER_EDIT_SENDER);
}

function withDimensionLine(marker, geometry, local) {
  if (marker.axis === "x") {
    return { ...marker, line: Math.round(local.y) };
  }
  if (marker.axis === "y") {
    return { ...marker, line: Math.round(local.x) };
  }
  const [p1] = geometry.points;
  const { along } = geometry;
  const offset = (local.x - p1.x) * -along.y + (local.y - p1.y) * along.x;
  return { ...marker, offset: Math.round(offset) };
}

export function rulerPlacement(pathHitTester, local, extraLines, constrain) {
  const nearest = pathHitTester.findNearest(local, extraLines);
  if (!nearest) {
    return null;
  }
  const derivative = nearest.segment.bezier.derivative(nearest.t);
  let direction = { x: -derivative.y, y: derivative.x };
  if (constrain) {
    direction = constrainHorVerDiag(direction);
  }
  if (!(Math.hypot(direction.x, direction.y) > 1e-9)) {
    return null;
  }
  return { at: { x: local.x, y: local.y }, angle: aimedCast(direction).angle };
}

export function aimTowards(anchorPoint, local, { constrain, path, snapRadius } = {}) {
  let target = local;
  if (!constrain && path && snapRadius) {
    const nearest = nearestOnCurvePoint(path, local);
    if (
      nearest &&
      nearest.distance <= snapRadius &&
      Math.hypot(nearest.point.x - anchorPoint.x, nearest.point.y - anchorPoint.y) >
        1e-9
    ) {
      target = nearest.point;
    }
  }
  let delta = { x: target.x - anchorPoint.x, y: target.y - anchorPoint.y };
  if (constrain) {
    delta = constrainHorVerDiag(delta);
  }
  const length = Math.hypot(delta.x, delta.y);
  return length > 1e-9 ? { x: delta.x / length, y: delta.y / length } : null;
}

export const AIM_HOLD_MS = 500;

export function aimHoldElapsed(initialEvent, event) {
  return event.timeStamp - initialEvent.timeStamp >= AIM_HOLD_MS;
}

// Re-anchoring clears the declared break; the signature is written only once all other ends resolve.
function withEnd(marker, endIndex, end, signature, { path, ribbonData } = {}) {
  const ends = [...marker.ends];
  ends[endIndex] = end;
  const othersResolve = ends.every(
    (candidate, i) =>
      i === endIndex ||
      candidate.kind === "cast" ||
      resolveMarkerEnd(candidate, {
        path,
        ribbonData,
        indicesChanged: markerIndicesChanged(marker, path, candidate),
      }).verdict === "ok"
  );
  const repaired = {
    ...marker,
    ends,
    signature: othersResolve ? signature : marker.signature,
  };
  if (othersResolve) {
    delete repaired.broken;
  }
  return repaired;
}

// Within reach the ray grips the outline (true nearest point), beyond it stays where dropped.
function nearestEndOnContour(hitTester, path, point, positionedGlyph, ribbonData) {
  const local = {
    x: point.x - positionedGlyph.x,
    y: point.y - positionedGlyph.y,
  };
  const found = nearestMarkerAnchorage(hitTester, path, local, ribbonData);
  return found || { kind: "free", x: local.x, y: local.y };
}

// Targets the nearer of outline and centerline within reach (path checks cannot see ribbons). On-curves rank nearer, winning close ties.
const ON_CURVE_PULL = 0.4;

export function nearestMarkerAnchorage(hitTester, path, local, ribbonData) {
  const candidates = [];

  const hit = hitTester.findNearest(local);
  if (hit && hit.contourIndex !== undefined) {
    candidates.push({
      distance: Math.hypot(hit.x - local.x, hit.y - local.y),
      point: { x: hit.x, y: hit.y },
      end: withAnchorPosition(
        {
          kind: "pathSegment",
          contourIndex: hit.contourIndex,
          segmentIndex: hit.segmentIndex,
          t: hit.t,
        },
        path
      ),
    });
  }

  const ribbonHit = nearestPlaceOnRibbon(ribbonData, local);
  if (ribbonHit) {
    candidates.push(ribbonHit);
  }

  // On-curves pull harder; the pull is a ranking weight, not reach.
  const onCurve = nearestOnCurvePlace(path, local);
  if (onCurve) {
    candidates.push({ ...onCurve, distance: onCurve.distance * ON_CURVE_PULL });
  }

  candidates.sort((a, b) => a.distance - b.distance);
  const best = candidates[0];
  return best && best.distance <= MARKER_MAGNET_REACH ? best.end : undefined;
}

function nearestPointEnd(glyphController, point, positionedGlyph) {
  const local = {
    x: point.x - positionedGlyph.x,
    y: point.y - positionedGlyph.y,
  };
  const path = glyphController.flattenedPath;
  const best = nearestOnCurvePoint(path, local);
  if (!best || best.distance > MARKER_REANCHOR_RADIUS) {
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

// Grip distance in font units.
const MARKER_MAGNET_REACH = 24;

const MARKER_REANCHOR_RADIUS = 30;
