import { recordChanges } from "@fontra/core/change-recorder.js";
import { ChangeCollector } from "@fontra/core/changes.js";
import {
  areRibbonTensionsEqualized,
  buildRibbonTunniSegments,
  calculateGeneratedCurvatureEdits,
  calculateGeneratedOnCurveEdits,
  calculateRibbonControlPointsFromTunniDelta,
  calculateRibbonEqualizedControlPoints,
  calculateRibbonOnCurveFromTunni,
  calculateRibbonTrueTunniPoint,
  calculateRibbonTunniPoint,
  findGeneratedOutputPosition,
  generatedSegmentConstructionPoints,
  generatedSegmentHandleAxes,
  getRibbonData,
  getRibbonCapBallEdit,
  getRibbonHandleOffset,
  getRibbonPointNudge,
  segmentToTunniPoints,
  isRibbonSideLocked,
  setRibbonHandleDetached,
  setRibbonHandleOffset,
  setRibbonPointSideNudge,
  setRibbonSegmentCurvature,
  isBulbBallSegment,
  setRibbonCapBallEdit,
} from "@fontra/core/ribbon-model.js";
import { generateFromRibbon } from "@fontra/core/ribbon-generator.js";
import {
  areTensionsEqualized,
  calculateCurvatureDragScale,
  calculateCurvatureGizmoAxis,
  calculateEqualizedControlPoints,
  calculateHarmonicHandleDrag,
  calculateTunniPoint,
  harmonicDragLead,
  snapToGrid,
} from "@fontra/core/tunni-calculations.js";
import { assert } from "@fontra/core/utils.ts";
import { makeAxisLock } from "./tension-aware-editing.js";
import {
  distance,
  dotVector,
  normalizeVector,
  subVectors,
} from "@fontra/core/vector.js";
import { editRibbon, resolveRibbonAddressAcrossLayers } from "./ribbon-editing.js";

// Alt frees both handles along their directions; Alt+Shift keeps the leading end's curvature. The lead latches once the pointer has moved enough.
const HARMONIC_LEAD_DEAD_ZONE = 2;

function latchHarmonicLead(segmentPoints) {
  let lead = null;
  return (delta) => {
    if (lead === null && Math.hypot(delta.x, delta.y) >= HARMONIC_LEAD_DEAD_ZONE) {
      lead = harmonicDragLead(segmentPoints, delta);
    }
    return lead;
  };
}

export async function handleTunniDrag({
  sceneController,
  eventStream,
  initialEvent,
  gizmo,
}) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  if (!positionedGlyph) {
    return;
  }
  const segment = gizmo.segment;
  const originalPoints = segment.points.map((point) => ({ x: point.x, y: point.y }));
  const isOnCurve = gizmo.type === "on-curve";

  if (!isOnCurve && initialEvent.ctrlKey && initialEvent.shiftKey) {
    await equalizeSegmentDistances(segment, originalPoints, sceneController);
    return;
  }

  const tunniSegment = {
    startPoint: originalPoints[0],
    controlPoints: [originalPoints[1], originalPoints[2]],
    endPoint: originalPoints[3],
  };
  const originalTunniPoint = calculateTunniPoint(originalPoints);
  if (isOnCurve && !originalTunniPoint) {
    return;
  }
  const harmonicLead = latchHarmonicLead(originalPoints);
  // Alt on the on-curve gizmo moves the ends unequally, held to one latched axis.
  const lockDeltaToAxis = makeAxisLock();
  const [onIndex1, controlIndex1, controlIndex2, onIndex2] = segment.parentPointIndices;
  const startPoint = sceneController.localPoint(initialEvent);

  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const layerInfo = Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    ).map(([layerName, layerGlyph]) => ({
      layerGlyph,
      changePath: ["layers", layerName, "glyph"],
    }));
    assert(layerInfo.length >= 1, "no layer to edit");

    let accumulated = new ChangeCollector();
    let dragged = false;

    for await (const event of eventStream) {
      if (event.type === "mouseup") {
        break;
      }
      if (event.type !== "mousemove") {
        continue;
      }
      const currentPoint = sceneController.localPoint(event);
      const delta = {
        x: currentPoint.x - startPoint.x,
        y: currentPoint.y - startPoint.y,
      };
      const round = sceneController.sceneSettings?.gridSnapEnabled
        ? Math.round
        : (value) => value;

      let writes = null;
      if (isOnCurve) {
        const moved = event.altKey ? lockDeltaToAxis(delta) : delta;
        const endpoints = calculateRibbonOnCurveFromTunni(
          { x: originalTunniPoint.x + moved.x, y: originalTunniPoint.y + moved.y },
          tunniSegment,
          !event.altKey
        );
        writes = endpoints && [
          [onIndex1, endpoints[0]],
          [onIndex2, endpoints[1]],
        ];
      } else {
        const harmonic = event.altKey && event.shiftKey;
        const lead = harmonic ? harmonicLead(delta) : null;
        const controlPoints = harmonic
          ? lead === null
            ? null
            : calculateHarmonicHandleDrag(originalPoints, delta, lead)
          : calculateRibbonControlPointsFromTunniDelta(
              delta,
              tunniSegment,
              !event.altKey
            );
        writes = controlPoints && [
          [controlIndex1, controlPoints[0]],
          [controlIndex2, controlPoints[1]],
        ];
      }
      if (!writes) {
        continue;
      }
      dragged = true;

      let frame = new ChangeCollector();
      for (const { layerGlyph, changePath } of layerInfo) {
        const layerChanges = recordChanges(layerGlyph, (proxy) => {
          for (const [index, point] of writes) {
            proxy.path.setPointPosition(index, round(point.x), round(point.y));
          }
        });
        frame = frame.concat(layerChanges.prefixed(changePath));
      }
      accumulated = accumulated.concat(frame);
      await sendIncrementalChange(frame.change, true);
    }

    if (!dragged || !accumulated.hasChange) {
      return;
    }

    return {
      changes: accumulated,
      undoLabel: isOnCurve ? "Slide Curve Ends" : "Change Curve Curvature",
      broadcast: true,
    };
  });
}

export async function handleRibbonTunniDrag({
  sceneController,
  eventStream,
  initialEvent,
  tunniHit,
}) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  if (!positionedGlyph) {
    return;
  }

  const startPoint = sceneController.localPoint(initialEvent);
  const startGlyphPoint = {
    x: startPoint.x - positionedGlyph.x,
    y: startPoint.y - positionedGlyph.y,
  };
  const originalSegment = copyRibbonTunniSegment(tunniHit.segment);
  const isTrueTunni = tunniHit.type === "true-tunni";
  const originalTunniPoint = isTrueTunni
    ? calculateRibbonTrueTunniPoint(originalSegment)
    : calculateRibbonTunniPoint(originalSegment);
  if (!originalTunniPoint) {
    return;
  }
  // Decided on the pointer's layer and applied to all, so the same handle leads in every master.
  const harmonicLead = latchHarmonicLead(segmentToTunniPoints(originalSegment));
  const lockDeltaToAxis = makeAxisLock();

  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const layerInfo = Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    )
      .map(([layerName, layerGlyph]) => ({
        layerName,
        layerGlyph,
        changePath: ["layers", layerName, "glyph"],
        originalRibbonData: getRibbonData(layerGlyph),
      }))
      .filter((entry) => entry.originalRibbonData?.contours?.length);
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
      const currentPoint = sceneController.localPoint(event);
      const currentGlyphPoint = {
        x: currentPoint.x - positionedGlyph.x,
        y: currentPoint.y - positionedGlyph.y,
      };
      const delta = {
        x: currentGlyphPoint.x - startGlyphPoint.x,
        y: currentGlyphPoint.y - startGlyphPoint.y,
      };
      const moved = isTrueTunni && event.altKey ? lockDeltaToAxis(delta) : delta;
      const nextTrueTunniPoint = {
        x: originalTunniPoint.x + moved.x,
        y: originalTunniPoint.y + moved.y,
      };
      const round = sceneController.sceneSettings?.gridSnapEnabled
        ? Math.round
        : (value) => value;
      let frame = new ChangeCollector();

      for (const { layerGlyph, changePath, originalRibbonData } of layerInfo) {
        const changes = editRibbon(layerGlyph, (working) => {
          const target = resolveRibbonTunniSegment(
            originalRibbonData,
            working,
            tunniHit
          );
          if (!target) {
            return;
          }
          if (isTrueTunni) {
            const endpoints = calculateRibbonOnCurveFromTunni(
              nextTrueTunniPoint,
              target.originalSegment,
              !event.altKey
            );
            if (!endpoints) {
              return;
            }
            const [nextStartPoint, nextEndPoint] = endpoints;
            writePointPosition(
              target.workingContour.points[target.originalSegment.startIndex],
              nextStartPoint,
              round
            );
            writePointPosition(
              target.workingContour.points[target.originalSegment.endIndex],
              nextEndPoint,
              round
            );
          } else {
            const harmonic = event.altKey && event.shiftKey;
            const lead = harmonic ? harmonicLead(delta) : null;
            const controlPoints = harmonic
              ? lead === null
                ? null
                : calculateHarmonicHandleDrag(
                    segmentToTunniPoints(target.originalSegment),
                    delta,
                    lead
                  )
              : calculateRibbonControlPointsFromTunniDelta(
                  delta,
                  target.originalSegment,
                  !event.altKey
                );
            if (!controlPoints) {
              return;
            }
            const [controlIndex1, controlIndex2] =
              target.originalSegment.controlIndices;
            writePointPosition(
              target.workingContour.points[controlIndex1],
              controlPoints[0],
              round
            );
            writePointPosition(
              target.workingContour.points[controlIndex2],
              controlPoints[1],
              round
            );
          }
        });
        if (changes.hasChange) {
          frame = frame.concat(changes.prefixed(changePath));
        }
      }

      if (!frame.hasChange) {
        continue;
      }
      dragged = true;
      accumulated = accumulated.concat(frame);
      await sendIncrementalChange(frame.change, true);
    }

    if (!dragged || !accumulated.hasChange) {
      return;
    }

    return {
      changes: accumulated,
      undoLabel: isTrueTunni
        ? "Slide Centerline Curve Ends"
        : "Change Ribbon Curvature",
      broadcast: true,
    };
  });
}

// Generated segment gizmo drags write existing ribbon fields (handle offsets, nudges), computed once and applied as deltas per layer.

// Drags on a beveled segment start from the distance mapping the released base onto the bevel; only the gizmo's own collapse is released.
function collapsedSegmentBase(ribbonData, segment) {
  const addresses = [segment.provenance?.[1], segment.provenance?.[2]];
  if (isBulbBallSegment(segment.provenance) || addresses.some((address) => !address)) {
    return null;
  }
  const scratch = structuredClone(ribbonData);
  const marked = [];
  for (const address of addresses) {
    const point = findRibbonPointById(
      scratch,
      address.ribbonContourId ?? segment.ribbonContourId,
      address.ribbonPointId
    );
    const offset = point
      ? getRibbonHandleOffset(point, address.side, address.role)
      : null;
    if (!offset?.collapsedByCurvature) {
      marked.push(false);
      continue;
    }
    marked.push(true);
    setRibbonHandleOffset(point, address.side, address.role, {
      x: 0,
      y: 0,
      detached: offset.detached,
    });
  }
  if (!marked.some(Boolean)) {
    return null;
  }

  const generated = generateFromRibbon(scratch);
  const points = segment.provenance.map((address) =>
    findGeneratedOutputPosition(
      generated,
      address.ribbonContourId ?? segment.ribbonContourId,
      address.ribbonPointId,
      address.side,
      address.role
    )
  );
  if (points.some((point) => !point)) {
    return null;
  }
  const basePoints = points.map((point) => ({ x: point.x, y: point.y }));
  const seed = collapseSeedDelta(basePoints, segment);
  return seed ? { points: basePoints, seed, marked } : null;
}

// Depth along the axis as drag distance from the released base, read from the handle still off its point (or the longer).
function collapseSeedDelta(basePoints, segment) {
  const handleAxes = generatedSegmentHandleAxes(segment.provenance);
  const axis = calculateCurvatureGizmoAxis(basePoints, handleAxes);
  const scale = calculateCurvatureDragScale(basePoints, handleAxes);
  if (!axis || !scale) {
    return null;
  }
  // In the base's units, which the drag holds fixed.
  const drawn = segment.points;
  const drops = [
    distance(drawn[0], drawn[1]) / scale.units[0] - scale.tensions[0],
    distance(drawn[3], drawn[2]) / scale.units[1] - scale.tensions[1],
  ];
  // The deeper handle gets the full increment; the shallower stops at its point.
  const increment = Math.min(...drops);
  const distanceAlongAxis = (increment * (scale.units[0] + scale.units[1])) / 2;
  return { x: axis.x * distanceAlongAxis, y: axis.y * distanceAlongAxis };
}

function findRibbonPointById(ribbonData, contourId, pointId) {
  for (const contour of ribbonData?.contours || []) {
    if (contourId !== undefined && contour.id !== contourId) {
      continue;
    }
    const point = contour.points?.find((entry) => entry.id === pointId);
    if (point) {
      return point;
    }
  }
  return null;
}

export async function handleGeneratedTunniDrag({
  sceneController,
  eventStream,
  initialEvent,
  gizmoHit,
}) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  if (!positionedGlyph) {
    return;
  }
  const segment = gizmoHit.segment;
  const isCurvature = gizmoHit.type === "generated-curvature";
  const collapsed = isCurvature
    ? collapsedSegmentBase(
        getRibbonData(
          positionedGlyph.varGlyph?.glyph?.layers?.[positionedGlyph.glyph?.layerName]
            ?.glyph || positionedGlyph.glyph
        ),
        segment
      )
    : null;
  const originalPoints =
    collapsed?.points || segment.points.map((point) => ({ x: point.x, y: point.y }));
  // Collapsed handles contribute their published axis, so beveled segments still drag.
  const hasCrossing = isCurvature
    ? !!calculateCurvatureGizmoAxis(
        originalPoints,
        generatedSegmentHandleAxes(segment.provenance)
      )
    : !!calculateTunniPoint(originalPoints);
  if (!hasCrossing) {
    return;
  }

  const startPoint = sceneController.localPoint(initialEvent);
  const startGlyphPoint = {
    x: startPoint.x - positionedGlyph.x,
    y: startPoint.y - positionedGlyph.y,
  };

  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const layerInfo = Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    )
      .map(([layerName, layerGlyph]) => ({
        layerName,
        layerGlyph,
        changePath: ["layers", layerName, "glyph"],
        originalRibbonData: getRibbonData(layerGlyph),
      }))
      .filter((entry) => entry.originalRibbonData?.contours?.length);
    if (!layerInfo.length) {
      return;
    }

    // Read once: `working` accumulates.
    const referenceRibbonData = getRibbonData(
      positionedGlyph.varGlyph?.glyph?.layers?.[positionedGlyph.glyph?.layerName]
        ?.glyph || positionedGlyph.glyph
    );
    for (const entry of layerInfo) {
      entry.originals = segment.provenance.map((provenance) => {
        const resolved = resolveRibbonAddressAcrossLayers(
          referenceRibbonData,
          entry.originalRibbonData,
          provenance.ribbonContourId ?? segment.ribbonContourId,
          provenance.ribbonPointId
        );
        if (!resolved) {
          return null;
        }
        // Offsets on handles, nudges on edge point ends; ball segments use the bulb's edit block.
        if (provenance.bulbRole) {
          return {
            contourIndex: resolved.contourIndex,
            pointIndex: resolved.pointIndex,
            side: provenance.side,
            bulbRole: provenance.bulbRole,
            bulbSlot: provenance.bulbSlot,
            edit: getRibbonCapBallEdit(resolved.point, provenance.bulbRole),
          };
        }
        const isHandle = provenance.role === "in" || provenance.role === "out";
        return {
          contourIndex: resolved.contourIndex,
          pointIndex: resolved.pointIndex,
          side: provenance.side,
          role: provenance.role,
          offset: isHandle
            ? getRibbonHandleOffset(resolved.point, provenance.side, provenance.role)
            : null,
          nudge: isHandle
            ? 0
            : getRibbonPointNudge(
                resolved.point,
                provenance.side,
                resolved.contour.defaultWidth
              ),
        };
      });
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
      const currentPoint = sceneController.localPoint(event);
      const delta = {
        x:
          currentPoint.x -
          positionedGlyph.x -
          startGlyphPoint.x +
          (collapsed?.seed.x ?? 0),
        y:
          currentPoint.y -
          positionedGlyph.y -
          startGlyphPoint.y +
          (collapsed?.seed.y ?? 0),
      };
      const round = sceneController.sceneSettings?.gridSnapEnabled
        ? Math.round
        : (value) => value;

      const writes = isCurvature
        ? generatedCurvatureWrites(originalPoints, segment, delta, {
            fromBase: !!collapsed,
          })
        : generatedOnCurveWrites(originalPoints, segment, delta);
      if (!writes) {
        continue;
      }

      let frame = new ChangeCollector();
      for (const { layerGlyph, changePath, originals } of layerInfo) {
        const changes = editRibbon(layerGlyph, (working) => {
          for (const [index, write] of writes) {
            const original = originals[index];
            const point =
              working?.contours?.[original?.contourIndex]?.points?.[
                original?.pointIndex
              ];
            if (write.bulbHandle) {
              if (point && original?.bulbRole) {
                const anchor = originalPoints[index === 1 ? 0 : 3];
                const change =
                  distance(write.bulbHandle, anchor) -
                  distance(originalPoints[index], anchor);
                setRibbonCapBallEdit(point, original.bulbRole, {
                  [original.bulbSlot]: round(original.edit[original.bulbSlot] + change),
                });
              }
              continue;
            }
            // Curvature: the handle lock applies. Ball points have no side lock.
            if (
              !original ||
              !point ||
              ((original.side === "left" || original.side === "right") &&
                isRibbonSideLocked(point, original.side, "handles"))
            ) {
              continue;
            }
            if (write.pinnedTension !== undefined) {
              // Absolute against the original each move, so nothing compounds.
              setRibbonSegmentCurvature(point, original.side, write.pinnedTension);
            } else if (write.offsetAbsolute && original.offset) {
              const collapsed = !!(write.offsetAbsolute.x || write.offsetAbsolute.y);
              setRibbonHandleOffset(
                point,
                original.side,
                original.role,
                {
                  ...write.offsetAbsolute,
                  detached: original.offset.detached,
                  collapsedByCurvature: collapsed,
                },
                { round }
              );
            } else if (write.release && original.offset) {
              // Only the gizmo's own marked offsets; unmarked ones are the designer's.
              if (original.offset.collapsedByCurvature) {
                setRibbonHandleOffset(point, original.side, original.role, {
                  x: 0,
                  y: 0,
                  detached: original.offset.detached,
                });
              }
            } else if (write.offsetDelta && original.offset) {
              setRibbonHandleOffset(
                point,
                original.side,
                original.role,
                {
                  x: original.offset.x + write.offsetDelta.x,
                  y: original.offset.y + write.offsetDelta.y,
                  detached: original.offset.detached,
                  collapsedByCurvature:
                    write.collapsedByCurvature || original.offset.collapsedByCurvature,
                },
                { round }
              );
            } else if (write.nudgeDelta !== undefined) {
              setRibbonPointSideNudge(
                point,
                original.side,
                original.nudge + write.nudgeDelta,
                { round }
              );
            }
          }
        });
        if (changes.hasChange) {
          frame = frame.concat(changes.prefixed(changePath));
        }
      }

      if (!frame.hasChange) {
        continue;
      }
      dragged = true;
      accumulated = accumulated.concat(frame);
      await sendIncrementalChange(frame.change, true);
    }

    if (!dragged || !accumulated.hasChange) {
      return;
    }
    return {
      changes: accumulated,
      undoLabel: isCurvature ? "Change Outline Curvature" : "Slide Outline Curve Ends",
      broadcast: true,
    };
  });
}

export async function handleGeneratedTunniCommand({
  sceneController,
  gizmoHit,
  command,
}) {
  const segment = gizmoHit.segment;
  let writes;
  let undoLabel;
  if (command === "equalize") {
    // Only the curvature gizmo equalizes.
    if (gizmoHit.type !== "generated-curvature") {
      return;
    }
    writes = generatedCurvatureEqualizationWrites(segment);
    undoLabel = "Balance Outline Handles";
  } else if (gizmoHit.type === "generated-curvature") {
    writes = generatedCurvatureResetWrites(segment);
    undoLabel = "Reset Outline Curvature";
  } else {
    writes = generatedOnCurveResetWrites(segment);
    undoLabel = "Reset Outline Slide";
  }
  if (!writes?.length) {
    return;
  }
  await applyGeneratedSegmentWrites(sceneController, segment, writes, undoLabel);
}

function generatedCurvatureEqualizationWrites(segment) {
  const points = generatedSegmentConstructionPoints(segment.points, segment.provenance);
  const [p0, h1, h2, p3] = points;
  const intersection = calculateTunniPoint(points);
  const u1 = normalizeVector(subVectors(h1, p0));
  const u2 = normalizeVector(subVectors(h2, p3));
  if (!intersection || !u1 || !u2) {
    return null;
  }
  const r1 = dotVector(subVectors(intersection, p0), u1);
  const r2 = dotVector(subVectors(intersection, p3), u2);
  const l1 = distance(p0, h1);
  const l2 = distance(p3, h2);
  if (r1 <= 0 || r2 <= 0 || l1 <= 0 || l2 <= 0) {
    return null;
  }
  const t1 = l1 / r1;
  const t2 = l2 / r2;
  const tension = (2 * t1 * t2) / (t1 + t2);
  if (!Number.isFinite(tension)) {
    return null;
  }
  return [
    [
      1,
      {
        offsetDelta: {
          x: p0.x + u1.x * r1 * tension - h1.x,
          y: p0.y + u1.y * r1 * tension - h1.y,
        },
      },
    ],
    [
      2,
      {
        offsetDelta: {
          x: p3.x + u2.x * r2 * tension - h2.x,
          y: p3.y + u2.y * r2 * tension - h2.y,
        },
      },
    ],
  ];
}

function generatedCurvatureResetWrites(segment) {
  const startIndex = segment.provenance[1]?.role === "out" ? 0 : 3;
  if (isBulbBallSegment(segment.provenance)) {
    return [
      [1, { bulbReset: true }],
      [2, { bulbReset: true }],
    ];
  }
  return [
    [startIndex, { pinnedTension: null }],
    [1, { resetHandle: true }],
    [2, { resetHandle: true }],
  ];
}

function generatedOnCurveResetWrites() {
  return [
    [0, { resetNudge: true }],
    [3, { resetNudge: true }],
  ];
}

async function applyGeneratedSegmentWrites(
  sceneController,
  segment,
  writes,
  undoLabel
) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  if (!positionedGlyph) {
    return;
  }
  const referenceRibbonData = getRibbonData(
    positionedGlyph.varGlyph?.glyph?.layers?.[positionedGlyph.glyph?.layerName]
      ?.glyph || positionedGlyph.glyph
  );
  await sceneController.editGlyph(async (_sendIncrementalChange, glyph) => {
    let accumulated = new ChangeCollector();
    for (const [layerName, layerGlyph] of Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    )) {
      const originalRibbonData = getRibbonData(layerGlyph);
      const changes = editRibbon(layerGlyph, (working) => {
        for (const [index, write] of writes) {
          const provenance = segment.provenance[index];
          const resolved = resolveRibbonAddressAcrossLayers(
            referenceRibbonData,
            originalRibbonData,
            provenance.ribbonContourId ?? segment.ribbonContourId,
            provenance.ribbonPointId
          );
          if (!resolved) continue;
          const originalPoint =
            originalRibbonData.contours?.[resolved.contourIndex]?.points?.[
              resolved.pointIndex
            ];
          const contour = originalRibbonData.contours?.[resolved.contourIndex];
          const point =
            working.contours?.[resolved.contourIndex]?.points?.[resolved.pointIndex];
          // Ball handles: a reset clears the length edit; a displacement along the handle becomes one.
          if (provenance.bulbRole) {
            if (!originalPoint || !point) continue;
            const slot = provenance.bulbSlot;
            const stored = getRibbonCapBallEdit(originalPoint, provenance.bulbRole);
            if (write.bulbReset) {
              setRibbonCapBallEdit(point, provenance.bulbRole, { [slot]: 0 });
            } else if (write.offsetDelta) {
              const anchor = segment.points[index === 1 ? 0 : 3];
              const handle = segment.points[index];
              const moved = {
                x: handle.x + write.offsetDelta.x,
                y: handle.y + write.offsetDelta.y,
              };
              setRibbonCapBallEdit(point, provenance.bulbRole, {
                [slot]: Math.round(
                  stored[slot] + distance(moved, anchor) - distance(handle, anchor)
                ),
              });
            }
            continue;
          }
          if (
            !originalPoint ||
            !contour ||
            !point ||
            isRibbonSideLocked(point, provenance.side, "handles")
          ) {
            continue;
          }
          if (write.pinnedTension !== undefined) {
            setRibbonSegmentCurvature(point, provenance.side, write.pinnedTension);
          } else if (write.resetHandle) {
            setRibbonHandleDetached(point, provenance.side, false);
            setRibbonHandleOffset(point, provenance.side, provenance.role, {
              x: 0,
              y: 0,
              detached: false,
            });
          } else if (write.resetNudge) {
            setRibbonPointSideNudge(point, provenance.side, 0);
          } else if (write.offsetDelta) {
            const offset = getRibbonHandleOffset(
              originalPoint,
              provenance.side,
              provenance.role
            );
            setRibbonHandleOffset(point, provenance.side, provenance.role, {
              x: offset.x + write.offsetDelta.x,
              y: offset.y + write.offsetDelta.y,
              detached: offset.detached,
              collapsedByCurvature: offset.collapsedByCurvature,
            });
          } else if (write.nudgeDelta !== undefined) {
            setRibbonPointSideNudge(
              point,
              provenance.side,
              getRibbonPointNudge(
                originalPoint,
                provenance.side,
                contour.defaultWidth
              ) + write.nudgeDelta
            );
          }
        }
      });
      if (changes.hasChange) {
        accumulated = accumulated.concat(
          changes.prefixed(["layers", layerName, "glyph"])
        );
      }
    }
    if (!accumulated.hasChange) return;
    return { changes: accumulated, undoLabel, broadcast: true };
  });
}

// One pin on the segment's start point; the generator reproduces it.
function generatedCurvatureWrites(originalPoints, segment, delta, { fromBase } = {}) {
  const edit = calculateGeneratedCurvatureEdits({
    segmentPoints: originalPoints,
    provenance: segment.provenance,
    delta,
  });
  if (!edit) {
    return null;
  }
  if (edit.bulb) {
    return [
      [1, { bulbHandle: edit.controls[0] }],
      [2, { bulbHandle: edit.controls[1] }],
    ];
  }
  // Below the floor the drag continues as a marked displacement on the handle still off its point, releasable later.
  const tail = new Map(
    edit.collapse.map((entry) => [entry.segmentPointIndex, entry.offsetDelta])
  );
  if (fromBase) {
    // From the released base; both written every frame, so the tail vanishes as the drag rises.
    return [
      [edit.segmentPointIndex, { pinnedTension: edit.tension }],
      ...[1, 2].map((index) => [
        index,
        { offsetAbsolute: tail.get(index) || { x: 0, y: 0 } },
      ]),
    ];
  }
  return [
    [edit.segmentPointIndex, { pinnedTension: edit.tension }],
    ...edit.collapse.map((entry) => [
      entry.segmentPointIndex,
      { offsetDelta: entry.offsetDelta, collapsedByCurvature: true },
    ]),
    ...(edit.releaseCollapse ? [1, 2].map((index) => [index, { release: true }]) : []),
  ];
}

function generatedOnCurveWrites(originalPoints, segment, delta) {
  const edits = calculateGeneratedOnCurveEdits({
    segmentPoints: originalPoints,
    provenance: segment.provenance,
    delta,
    movable: segment.onCurveMovable,
  });
  if (!edits) {
    return null;
  }
  return [
    [
      0,
      {
        nudgeDelta: edits[0].nudgeDelta,
      },
    ],
    [
      3,
      {
        nudgeDelta: edits[1].nudgeDelta,
      },
    ],
  ];
}

export async function equalizeRibbonTunniTensions({ sceneController, tunniHit }) {
  if (areRibbonTensionsEqualized(tunniHit.segment)) {
    return true;
  }

  let handled = false;
  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    let accumulated = new ChangeCollector();
    const layerInfo = Object.entries(
      sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
    )
      .map(([layerName, layerGlyph]) => ({
        layerName,
        layerGlyph,
        changePath: ["layers", layerName, "glyph"],
        originalRibbonData: getRibbonData(layerGlyph),
      }))
      .filter((entry) => entry.originalRibbonData?.contours?.length);

    for (const { layerGlyph, changePath, originalRibbonData } of layerInfo) {
      const changes = editRibbon(layerGlyph, (working) => {
        const target = resolveRibbonTunniSegment(originalRibbonData, working, tunniHit);
        if (!target || areRibbonTensionsEqualized(target.originalSegment)) {
          return;
        }
        const controlPoints = calculateRibbonEqualizedControlPoints(
          target.originalSegment
        );
        if (!controlPoints) {
          return;
        }
        const [controlIndex1, controlIndex2] = target.originalSegment.controlIndices;
        writePointPosition(
          target.workingContour.points[controlIndex1],
          controlPoints[0],
          Math.round
        );
        writePointPosition(
          target.workingContour.points[controlIndex2],
          controlPoints[1],
          Math.round
        );
      });
      if (changes.hasChange) {
        accumulated = accumulated.concat(changes.prefixed(changePath));
      }
    }

    if (!accumulated.hasChange) {
      return;
    }
    handled = true;
    return {
      changes: accumulated,
      undoLabel: "Balance Centerline Handles",
      broadcast: true,
    };
  });

  return handled;
}

function copyRibbonTunniSegment(segment) {
  return {
    ...segment,
    startPoint: { ...segment.startPoint },
    endPoint: { ...segment.endPoint },
    controlPoints: segment.controlPoints.map((point) => ({ ...point })),
    controlPointIds: [...(segment.controlPointIds || [])],
    controlIndices: [...(segment.controlIndices || [])],
  };
}

function resolveRibbonTunniSegment(referenceRibbonData, workingRibbonData, hit) {
  const referenceContour = referenceRibbonData?.contours?.[hit.contourIndex];
  const workingContour = workingRibbonData?.contours?.[hit.contourIndex];
  if (!referenceContour || !workingContour) {
    return null;
  }
  const referenceSegments = buildRibbonTunniSegments(referenceContour);
  const originalSegment = referenceSegments[hit.segmentIndex];
  if (
    !originalSegment ||
    originalSegment.controlPoints.length !== 2 ||
    !workingContour.points?.[originalSegment.startIndex] ||
    !workingContour.points?.[originalSegment.endIndex]
  ) {
    return null;
  }
  for (const index of originalSegment.controlIndices) {
    if (!workingContour.points?.[index]?.type) {
      return null;
    }
  }
  return { originalSegment, workingContour };
}

function writePointPosition(point, nextPoint, round) {
  point.x = round(nextPoint.x);
  point.y = round(nextPoint.y);
}

export async function equalizeSegmentDistances(
  segment,
  segmentPoints,
  sceneController
) {
  if (areTensionsEqualized(segmentPoints)) {
    return;
  }

  const newControlPoints = calculateEqualizedControlPoints(segmentPoints);

  try {
    await sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        const path = layerGlyph.path;

        if (!path || !segment?.parentPointIndices) {
          console.warn("Invalid path or segment indices", {
            path: !!path,
            parentPointIndices: segment?.parentPointIndices,
          });
          return "Balance Handles"; // Undo label is still needed on early return.
        }

        const controlPoint1Index = segment.parentPointIndices[1];
        const controlPoint2Index = segment.parentPointIndices[2];

        if (controlPoint1Index === undefined || controlPoint2Index === undefined) {
          console.warn("Invalid control point indices", {
            controlPoint1Index: controlPoint1Index,
            controlPoint2Index: controlPoint2Index,
          });
          return "Balance Handles"; // Undo label is still needed on early return.
        }

        const rounded1 = snapToGrid(newControlPoints[0]);
        const rounded2 = snapToGrid(newControlPoints[1]);

        path.setPointPosition(controlPoint1Index, rounded1.x, rounded1.y);
        path.setPointPosition(controlPoint2Index, rounded2.x, rounded2.y);
      }
      return "Balance Handles";
    });
  } catch (error) {
    console.error("Error equalizing control point distances:", error);
    throw error;
  }
}
