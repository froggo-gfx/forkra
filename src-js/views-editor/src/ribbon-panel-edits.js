// All edits go through editRibbon as one undo item; never call setRibbonData or regenerateRibbonContours directly.

import { ChangeCollector } from "@fontra/core/changes.js";
import { isScrubCancelled } from "@fontra/core/number-scrub.js";
import { MAX_TIP_CUT_ANGLE } from "@fontra/core/serif-geometry.js";
import {
  SERIF_HALF_DEFAULTS,
  generateFromRibbon,
  moveCenterlineForSingleSidedChange,
} from "@fontra/core/ribbon-generator.js";
import {
  DEFAULT_SERIF_PRESET,
  hasRibbonSerifShape,
  applySerifPreset,
  applyRibbonWidthPreset,
  applyTerminalPreset,
  clearRibbonSegmentCurvatureForHandle,
  closeRibbonContour,
  findGeneratedOutputPosition,
  findGeneratedPathAddress,
  getRibbonContour,
  getRibbonData,
  getRibbonHandleOffset,
  getRibbonHandleOffsetKey,
  getRibbonPointHalfWidth,
  getRibbonPointPreset,
  getRibbonPointWidth,
  setRibbonPointPreset,
  setRibbonPointPresetPick,
  getRibbonPointPresetPick,
  balanceRibbonPoints,
  harmonizeRibbonPoints,
  getTiedEdgePointGroup,
  isRibbonSideLocked,
  isRibbonSideLockedAtAll,
  joinRibbonContours,
  clearRibbonEdgePointCurvaturePins,
  resetRibbonEditableEdgePoint,
  resetRibbonEditableEdgePointHandle,
  resetRibbonEditableEdgePointHandles,
  resetRibbonEdgePointSlide,
  setRibbonCapParameters,
  setRibbonContourReversed,
  setRibbonContourSingleSided,
  getRibbonCornerDistances,
  setRibbonCornerDistribution,
  setRibbonCornerLinked,
  setRibbonCornerParameters,
  setRibbonCornerSideDistance,
  setRibbonData,
  setRibbonHandleDetached,
  setRibbonHandleOffset,
  setRibbonPointEdgePointAngleLock,
  setRibbonPointEdgePointAngleLockMode,
  setRibbonPointTotalWidth,
  setRibbonPointWidthDistribution,
  setRibbonPointWidthFromSide,
  setRibbonPointWidthLinked,
  setRibbonEdgePointTiedAcrossGroup,
  setRibbonSerifParameters,
  setRibbonSideLocked,
  splitRibbonContourAtPoint,
  planRibbonContourSimplify,
} from "@fontra/core/ribbon-model.js";
import {
  editRibbon,
  getRibbonGenerationOptions,
  resolveRibbonAddressAcrossLayers,
} from "./ribbon-editing.js";
import { ribbonContourEndpointIndices } from "./ribbon-panel-model.js";

// The panel ignores echoes with this sender, so dragged sliders are not rebuilt.
export const RIBBON_PANEL_SENDER = { senderID: "ribbon-panel-edits" };

function resolveContourAcrossLayers(reference, target, contourId) {
  const contourIndex = (reference?.contours || []).findIndex(
    (contour) => contour.id === contourId
  );
  if (contourIndex < 0) {
    return null;
  }
  if (reference === target) {
    return reference.contours[contourIndex];
  }
  return target?.contours?.[contourIndex] || null;
}

export async function runRibbonPanelEdit(
  sceneController,
  undoLabel,
  applyToLayer,
  editOptions = {}
) {
  return await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const entries = Object.entries(editingLayers);
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
    const referenceRibbonData = getRibbonData(editLayerGlyph);

    const allChanges = [];
    for (const [layerName, layerGlyph] of entries) {
      const isEditLayer = layerGlyph === editLayerGlyph;
      const changes = editRibbon(
        layerGlyph,
        (working) => {
          applyToLayer(working, referenceRibbonData, isEditLayer);
        },
        editOptions
      );
      allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
    }

    const combined = new ChangeCollector().concat(...allChanges);
    await sendIncrementalChange(combined.change);
    return { changes: combined, undoLabel, broadcast: true };
  }, RIBBON_PANEL_SENDER);
}

// Resolves each address by stable id in the edit layer, by structural ordinal elsewhere.
export async function editSelectedRibbonPoints(
  sceneController,
  selectionAddresses,
  mutator,
  undoLabel,
  editOptions = {}
) {
  if (!selectionAddresses.length) {
    return null;
  }
  return await runRibbonPanelEdit(
    sceneController,
    undoLabel,
    (working, reference) => {
      const written = [];
      for (const address of selectionAddresses) {
        const resolved = resolveRibbonAddressAcrossLayers(
          reference,
          working,
          address.contourId,
          address.pointId
        );
        if (!resolved || resolved.point.type) {
          continue;
        }
        mutator(resolved.point, address, {
          contour: resolved.contour,
          defaultWidth: resolved.contour.defaultWidth,
        });
        written.push(resolved);
      }
      if (editOptions.tiedWidths) {
        shareWidthsWithTiedEdgePoints(written);
      }
    },
    editOptions
  );
}

// Tied groups draw at the mean, so a single member's write would land halfway; copy it to the others (but not members already written).
function shareWidthsWithTiedEdgePoints(written) {
  const writtenPoints = new Set(written.map(({ point }) => point));
  for (const { contour, point } of written) {
    for (const member of getTiedEdgePointGroup(contour, point) || []) {
      if (
        writtenPoints.has(member) ||
        isRibbonSideLocked(member, "left", "width") ||
        isRibbonSideLocked(member, "right", "width")
      ) {
        continue;
      }
      if (point.width === undefined) {
        delete member.width;
      } else {
        member.width = structuredClone(point.width);
      }
    }
  }
}

export async function setPanelPointPresetBond(
  sceneController,
  pointAddresses,
  kind,
  name,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      setRibbonPointPreset(point, kind, name);
      // Unlocking keeps the pick.
      if (name) {
        setRibbonPointPresetPick(point, kind, name);
      }
    },
    undoLabel,
    { presetWrite: true }
  );
}

// Bonds to deleted presets are kept. Lift the bond first: bound widths refuse writes.
export async function resetPanelPointPresets(
  sceneController,
  pointAddresses,
  kind,
  applyDefault,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, context) => {
      setRibbonPointPreset(point, kind, null);
      setRibbonPointPresetPick(point, kind, null);
      applyDefault(point, context);
    },
    undoLabel
  );
}

export async function refreshPanelPointPresets(
  sceneController,
  pointAddresses,
  kind,
  resolvePreset,
  applyPreset,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, context) => {
      const bound = getRibbonPointPreset(point, kind);
      const name = bound ?? getRibbonPointPresetPick(point, kind);
      const preset = resolvePreset(name);
      if (preset) {
        setRibbonPointPreset(point, kind, null);
        applyPreset(point, preset, context);
        setRibbonPointPreset(point, kind, bound);
        setRibbonPointPresetPick(point, kind, name);
      }
    },
    undoLabel,
    { presetWrite: true }
  );
}

export async function editSelectedRibbonContours(
  sceneController,
  contourAddresses,
  mutator,
  undoLabel,
  editOptions = {}
) {
  if (!contourAddresses.length) {
    return null;
  }
  return await runRibbonPanelEdit(
    sceneController,
    undoLabel,
    (working, reference) => {
      for (const address of contourAddresses) {
        const contour = resolveContourAcrossLayers(
          reference,
          working,
          address.contourId
        );
        if (!contour) {
          continue;
        }
        mutator(contour, address);
      }
    },
    editOptions
  );
}

export async function setPanelPointSideWidth(
  sceneController,
  pointAddresses,
  side,
  value,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { defaultWidth }) => {
      setRibbonPointWidthFromSide(point, defaultWidth, side, value);
    },
    undoLabel,
    { tiedWidths: true }
  );
}

export async function setPanelPointTotalWidth(
  sceneController,
  pointAddresses,
  value,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { defaultWidth }) => {
      setRibbonPointTotalWidth(point, defaultWidth, value);
    },
    undoLabel,
    { tiedWidths: true }
  );
}

// Preset widths are totals; the caller writes the projection side.
export async function setPanelPointWidthPreset(
  sceneController,
  pointAddresses,
  preset,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { defaultWidth }) => {
      // Lift the bond for the preset's own write.
      const bound = getRibbonPointPreset(point, "width");
      setRibbonPointPreset(point, "width", null);
      applyRibbonWidthPreset(point, defaultWidth, preset);
      if (bound) {
        setRibbonPointPreset(point, "width", preset.name || bound);
      }
      setRibbonPointPresetPick(point, "width", preset.name);
    },
    undoLabel,
    { presetWrite: true, tiedWidths: true }
  );
}

export async function setPanelPointDistribution(
  sceneController,
  pointAddresses,
  value,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { defaultWidth }) => {
      setRibbonPointWidthDistribution(point, defaultWidth, value);
    },
    undoLabel,
    { tiedWidths: true }
  );
}

// Applies a streaming drag live as one undo record; each tick restores the pre-drag layers so relative drags do not compound.
async function streamOntoRibbon(sceneController, valueStream, mutate, undoLabel) {
  const THROTTLE_MS = 32;
  return await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const entries = Object.entries(editingLayers);
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
    const referenceRibbonData = getRibbonData(editLayerGlyph);

    const originals = entries.map(([layerName, layerGlyph]) => ({
      layerName,
      layerGlyph,
      path: layerGlyph.path.copy(),
      ribbon: structuredClone(getRibbonData(layerGlyph)),
    }));

    const restoreOriginals = () => {
      for (const original of originals) {
        original.layerGlyph.path = original.path.copy();
        setRibbonData(original.layerGlyph, structuredClone(original.ribbon));
      }
    };

    const applyValue = (value) => {
      const allChanges = [];
      for (const [layerName, layerGlyph] of entries) {
        const changes = editRibbon(
          layerGlyph,
          (working) => {
            mutate(working, referenceRibbonData, value);
          },
          { bulbPreview: true }
        );
        allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
      }
      return new ChangeCollector().concat(...allChanges);
    };

    let lastValue = null;
    let lastApplied = null;
    let lastCollector = null;
    let lastTime = 0;
    let cancelled = false;
    for await (const value of valueStream) {
      if (isScrubCancelled(value)) {
        cancelled = true;
        break;
      }
      lastValue = value;
      const now = Date.now();
      if (now - lastTime < THROTTLE_MS) {
        continue;
      }
      lastTime = now;
      restoreOriginals();
      lastCollector = applyValue(value);
      lastApplied = value;
      await sendIncrementalChange(lastCollector.change, true);
    }

    // No changes: abandoned drags stay out of the undo stack.
    if (cancelled) {
      if (lastCollector) {
        restoreOriginals();
        await sendIncrementalChange(lastCollector.rollbackChange);
      }
      return;
    }
    if (lastValue === null) {
      return;
    }
    if (lastApplied !== lastValue || !lastCollector) {
      restoreOriginals();
      lastCollector = applyValue(lastValue);
    }
    await sendIncrementalChange(lastCollector.change);
    return { changes: lastCollector, undoLabel, broadcast: true };
  }, RIBBON_PANEL_SENDER);
}

export async function setPanelPointValuesStream(
  sceneController,
  pointAddresses,
  valueStream,
  applyToPoint,
  undoLabel,
  { tiedWidths = false } = {}
) {
  if (!pointAddresses.length) {
    return null;
  }
  return streamOntoRibbon(
    sceneController,
    valueStream,
    (working, reference, value) => {
      const written = [];
      for (const address of pointAddresses) {
        const resolved = resolveRibbonAddressAcrossLayers(
          reference,
          working,
          address.contourId,
          address.pointId
        );
        if (!resolved || resolved.point.type) {
          continue;
        }
        applyToPoint(resolved.point, resolved.contour, value);
        written.push(resolved);
      }
      if (tiedWidths) {
        shareWidthsWithTiedEdgePoints(written);
      }
    },
    undoLabel
  );
}

export async function setPanelPointDistributionStream(
  sceneController,
  pointAddresses,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, contour, value) => {
      setRibbonPointWidthDistribution(point, contour.defaultWidth, value);
    },
    undoLabel,
    { tiedWidths: true }
  );
}

export async function setPanelPointLinked(
  sceneController,
  pointAddresses,
  linked,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      setRibbonPointWidthLinked(point, linked);
    },
    undoLabel
  );
}

export async function setPanelPointTied(
  sceneController,
  pointAddresses,
  tied,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    // Written across the whole group, or the other end keeps a stale tie.
    (point, address, { contour }) => {
      setRibbonEdgePointTiedAcrossGroup(contour, point, tied);
    },
    undoLabel
  );
}

// Scrubs apply the change since drag start (mixed selections keep their differences), restoring the pre-drag ribbon each frame.

export async function nudgePanelPointWidthStream(
  sceneController,
  pointAddresses,
  side,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, contour, change) => moveOnePointWidth(point, contour, side, added(change)),
    undoLabel,
    { tiedWidths: true }
  );
}

function moveOnePointWidth(point, contour, side, next) {
  const defaultWidth = contour.defaultWidth;
  if (side === "total") {
    setRibbonPointTotalWidth(
      point,
      defaultWidth,
      next(getRibbonPointWidth(point, defaultWidth))
    );
    return;
  }
  setRibbonPointWidthFromSide(
    point,
    defaultWidth,
    side,
    next(getRibbonPointHalfWidth(point, defaultWidth, side))
  );
}

// Changes are added; functions ("*2") are applied.
const added = (amount) =>
  typeof amount === "function" ? amount : (current) => current + Number(amount);

export async function nudgePanelCapParameterStream(
  sceneController,
  pointAddresses,
  field,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, _contour, change) => moveOnePointCapParameter(point, field, added(change)),
    undoLabel
  );
}

// Unstored parameters start from zero.
function moveOnePointCapParameter(point, field, next) {
  setRibbonCapParameters(point, {
    [field]: next(Number.isFinite(point[field]) ? point[field] : 0),
  });
}

export async function applyPanelPointWidthSnapshot(
  sceneController,
  pointAddresses,
  snapshot,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, address) => {
      const entry = snapshot.get(`${address.contourId}/${address.pointId}`);
      if (!entry) {
        return;
      }
      point.width = {
        left: Math.max(0, entry.left),
        right: Math.max(0, entry.right),
        linked: entry.linked !== false,
      };
    },
    undoLabel
  );
}

// Plain writes keep the centerline still. keepForm first moves it onto the collapsing edge; keepEdits picks the drawn or solved edge.
export async function setPanelContourSingleSided(
  sceneController,
  contourAddresses,
  sideOrNull,
  undoLabel,
  { keepForm = false, keepEdits = false, presetWrite = false } = {}
) {
  return editSelectedRibbonContours(
    sceneController,
    contourAddresses,
    (contour) => {
      if (keepForm) {
        moveCenterlineForSingleSidedChange(
          structuredClone(contour),
          contour,
          sideOrNull,
          { respectChanges: keepEdits, generationOptions: getRibbonGenerationOptions() }
        );
      }
      setRibbonContourSingleSided(contour, sideOrNull);
    },
    undoLabel,
    { presetWrite }
  );
}

// Resolve all ids before cutting (cuts change structure), then find each point by id (a second cut may move it to a new contour).
export async function splitPanelRibbonContours(
  sceneController,
  pointAddresses,
  undoLabel
) {
  if (!pointAddresses.length) {
    return null;
  }
  return await runRibbonPanelEdit(sceneController, undoLabel, (working, reference) => {
    const pointIds = [];
    for (const address of pointAddresses) {
      const resolved = resolveRibbonAddressAcrossLayers(
        reference,
        working,
        address.contourId,
        address.pointId
      );
      if (resolved && !resolved.point.type) {
        pointIds.push(resolved.point.id);
      }
    }
    for (const pointId of pointIds) {
      const contour = working.contours.find((candidate) =>
        candidate.points.some((point) => point.id === pointId)
      );
      if (contour) {
        splitRibbonContourAtPoint(working, contour.id, pointId);
      }
    }
  });
}

// Resolved per layer before joining; every layer takes the same join.
export async function joinPanelRibbonContours(
  sceneController,
  firstEnd,
  secondEnd,
  undoLabel
) {
  if (!firstEnd || !secondEnd) {
    return null;
  }
  return await runRibbonPanelEdit(sceneController, undoLabel, (working, reference) => {
    const resolved = [firstEnd, secondEnd].map((end) =>
      resolveRibbonAddressAcrossLayers(reference, working, end.contourId, end.pointId)
    );
    if (resolved.some((address) => !address)) {
      return;
    }
    joinRibbonContours(
      working,
      { contourId: resolved[0].contour.id, pointId: resolved[0].point.id },
      { contourId: resolved[1].contour.id, pointId: resolved[1].point.id }
    );
  });
}

export async function closePanelRibbonContours(
  sceneController,
  contourAddresses,
  undoLabel
) {
  if (!contourAddresses.length) {
    return null;
  }
  return await runRibbonPanelEdit(sceneController, undoLabel, (working, reference) => {
    for (const address of contourAddresses) {
      const resolved = resolveRibbonAddressAcrossLayers(
        reference,
        working,
        address.contourId,
        address.pointId
      );
      if (resolved) {
        closeRibbonContour(working, resolved.contour.id);
      }
    }
  });
}

// Each layer recomputes from its own handles; only the edit layer reports (structure is shared).
export async function harmonizePanelRibbonPoints(
  sceneController,
  pointAddresses,
  options,
  undoLabel
) {
  if (!pointAddresses.length) {
    return new Map();
  }
  const reports = new Map();
  await runRibbonPanelEdit(
    sceneController,
    undoLabel,
    (working, reference, isEditLayer) => {
      const pointKeys = new Set();
      for (const address of pointAddresses) {
        const resolved = resolveRibbonAddressAcrossLayers(
          reference,
          working,
          address.contourId,
          address.pointId
        );
        if (resolved) {
          pointKeys.add(`${resolved.contour.id}/${resolved.point.id}`);
        }
      }
      const report = harmonizeRibbonPoints(working, pointKeys, options);
      if (isEditLayer) {
        reports.set(sceneController.sceneSettings?.editLayerName, report);
      }
    }
  );
  return reports;
}

// Plans from all centerlines together, then writes each layer.
export async function simplifyPanelRibbonContours(
  sceneController,
  contourIds,
  simplify,
  undoLabel
) {
  if (!contourIds.length) {
    return 0;
  }
  let changedCount = 0;
  await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const kept = new Set(sceneController.simplifyLayers(editingLayers));
    const entries = Object.entries(editingLayers).filter(([, layerGlyph]) =>
      kept.has(layerGlyph)
    );
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
    const reference = getRibbonData(editLayerGlyph);
    const layerData = entries.map(([, layerGlyph]) => getRibbonData(layerGlyph));
    if (!reference || layerData.some((data) => !data)) {
      return;
    }

    let nextId = Math.max(...layerData.map((data) => data.nextId ?? 1));
    const plans = [];
    for (const contourId of contourIds) {
      const ordinal = reference.contours.findIndex(
        (contour) => contour.id === contourId
      );
      const contours = layerData.map((data) => data.contours[ordinal]);
      if (ordinal < 0 || contours.some((contour) => !contour)) {
        continue;
      }
      const plan = planRibbonContourSimplify(contours, simplify, nextId);
      if (!plan) {
        continue;
      }
      nextId = plan.nextId;
      plans.push({ contourIds: contours.map((contour) => contour.id), plan });
    }
    if (!plans.length) {
      return;
    }
    changedCount = plans.length;

    const allChanges = entries.map(([layerName, layerGlyph], layerIndex) =>
      editRibbon(layerGlyph, (working) => {
        for (const { contourIds: ids, plan } of plans) {
          const contour = getRibbonContour(working, ids[layerIndex]);
          if (contour) {
            contour.points = structuredClone(plan.pointsPerLayer[layerIndex]);
          }
        }
        working.nextId = Math.max(working.nextId ?? 1, nextId);
      }).prefixed(["layers", layerName, "glyph"])
    );
    const combined = new ChangeCollector().concat(...allChanges);
    await sendIncrementalChange(combined.change);
    return { changes: combined, undoLabel, broadcast: true };
  }, RIBBON_PANEL_SENDER);
  return changedCount;
}

export async function balancePanelRibbonPoints(
  sceneController,
  pointAddresses,
  undoLabel
) {
  if (!pointAddresses.length) {
    return;
  }
  await runRibbonPanelEdit(sceneController, undoLabel, (working, reference) => {
    const pointKeys = new Set();
    for (const address of pointAddresses) {
      const resolved = resolveRibbonAddressAcrossLayers(
        reference,
        working,
        address.contourId,
        address.pointId
      );
      if (resolved) {
        pointKeys.add(`${resolved.contour.id}/${resolved.point.id}`);
      }
    }
    balanceRibbonPoints(working, pointKeys);
  });
}

// Changes generated geometry, so it goes through here.
export async function togglePanelContourReversed(
  sceneController,
  contourAddresses,
  undoLabel
) {
  return editSelectedRibbonContours(
    sceneController,
    contourAddresses,
    (contour) => {
      setRibbonContourReversed(contour, contour.reversed !== true);
    },
    undoLabel
  );
}

export async function setPanelCapParameters(
  sceneController,
  pointAddresses,
  values,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      setRibbonCapParameters(point, values);
    },
    undoLabel
  );
}

// Round caps clear both sides' edge point adjustments.
export async function setPanelCapStyle(
  sceneController,
  pointAddresses,
  capStyle,
  undoLabel,
  presetValues = null
) {
  const presetFields =
    capStyle === "round"
      ? ["capRadiusRatio", "capTension"]
      : capStyle === "sharp"
        ? ["capAngle", "capDistance"]
        : capStyle === "drop"
          ? ["capBallRatio", "capBallShape", "capBallEasing", "capBallEaseCurvature"]
          : [];
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { contour }) => {
      const endpoints = ribbonContourEndpointIndices(contour);
      if (!endpoints) {
        return;
      }
      const pointIndex = contour.points.indexOf(point);
      if (pointIndex !== endpoints.first && pointIndex !== endpoints.last) {
        return;
      }
      setRibbonCapParameters(point, { capStyle });
      // Seed fields only on points without them.
      const seeded = {};
      for (const field of presetFields) {
        if (!Number.isFinite(point[field]) && Number.isFinite(presetValues?.[field])) {
          seeded[field] = presetValues[field];
        }
      }
      if (Object.keys(seeded).length) {
        setRibbonCapParameters(point, seeded);
      }
      // The default serif preset applies only to points never shaped; switching away and back keeps the serif.
      if (capStyle === "serif" && !hasRibbonSerifShape(point)) {
        setRibbonSerifParameters(point, applySerifPreset(DEFAULT_SERIF_PRESET));
      }
    },
    undoLabel
  );
}

export async function setPanelTerminalPreset(
  sceneController,
  pointAddresses,
  type,
  preset,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      applyTerminalPreset(point, type, preset);
      if (getRibbonPointPreset(point, "terminal") && preset.name) {
        setRibbonPointPreset(point, "terminal", preset.name);
      }
      setRibbonPointPresetPick(point, "terminal", preset.name);
    },
    undoLabel,
    { presetWrite: true }
  );
}

export async function setPanelSerifParameters(
  sceneController,
  pointAddresses,
  values,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { contour }) => {
      const endpoints = ribbonContourEndpointIndices(contour);
      if (!endpoints) {
        return;
      }
      const pointIndex = contour.points.indexOf(point);
      if (pointIndex !== endpoints.first && pointIndex !== endpoints.last) {
        return;
      }
      setRibbonSerifParameters(point, values);
    },
    undoLabel
  );
}

function isRibbonContourEndpoint(contour, point) {
  const endpoints = ribbonContourEndpointIndices(contour);
  if (!endpoints) {
    return false;
  }
  const pointIndex = contour.points.indexOf(point);
  return pointIndex === endpoints.first || pointIndex === endpoints.last;
}

// Closing copies left to right.
export async function setPanelSerifLink(
  sceneController,
  pointAddresses,
  field,
  linked,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { contour }) => {
      if (!isRibbonContourEndpoint(contour, point)) {
        return;
      }
      setRibbonSerifParameters(point, { links: { [field]: linked === true } });
      if (linked === true) {
        setRibbonSerifParameters(point, {
          left: { [field]: point.serif.left[field] },
        });
      }
    },
    undoLabel
  );
}

export async function forcePanelSerifSide(
  sceneController,
  pointAddresses,
  fromSide,
  fields,
  undoLabel
) {
  const toSide = fromSide === "left" ? "right" : "left";
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { contour }) => {
      if (!isRibbonContourEndpoint(contour, point)) {
        return;
      }
      const half = {};
      for (const field of fields) {
        half[field] = point.serif?.[fromSide]?.[field] ?? 0;
      }
      setRibbonSerifParameters(point, { [toSide]: half });
    },
    undoLabel
  );
}

// Distances >= 0; wingSlope signed; tipCutAngle capped at the geometry's limit so the stored value cannot run away.
const SERIF_NUDGE_BOUNDS = {
  wingSlope: { min: null, max: null },
  tipThickness: { min: null, max: null },
  tipCutAngle: { min: -MAX_TIP_CUT_ANGLE, max: MAX_TIP_CUT_ANGLE },
};
const DEFAULT_SERIF_NUDGE_BOUNDS = { min: 0, max: null };

// Unstored values start from the generator's migration value.
function nudgeOnePointSerif(point, contour, targets, next) {
  const values = {};
  for (const { side, field } of targets) {
    const stored = side ? point.serif?.[side]?.[field] : point.serif?.[field];
    const current = Number.isFinite(stored)
      ? stored
      : side
        ? (SERIF_HALF_DEFAULTS[field] ?? 0)
        : 0;
    // Rounded like the generator rounds; ease distance is bounded by the writer.
    const bounds = SERIF_NUDGE_BOUNDS[field] ?? DEFAULT_SERIF_NUDGE_BOUNDS;
    let raw = next(current);
    if (bounds.min != null) {
      raw = Math.max(raw, bounds.min);
    }
    if (bounds.max != null) {
      raw = Math.min(raw, bounds.max);
    }
    const moved = Math.round(raw);
    if (side) {
      values[side] = { ...(values[side] || {}), [field]: moved };
    } else {
      values[field] = moved;
    }
  }
  setRibbonSerifParameters(point, values);
}

export async function nudgePanelSerifValueStream(
  sceneController,
  pointAddresses,
  targets,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, contour, change) => {
      const endpoints = ribbonContourEndpointIndices(contour);
      if (!endpoints) {
        return;
      }
      const pointIndex = contour.points.indexOf(point);
      if (pointIndex !== endpoints.first && pointIndex !== endpoints.last) {
        return;
      }
      nudgeOnePointSerif(point, contour, targets, added(change));
    },
    undoLabel
  );
}

export async function setPanelSerifParametersStream(
  sceneController,
  pointAddresses,
  valueStream,
  makeValues,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, contour, value) => {
      const endpoints = ribbonContourEndpointIndices(contour);
      if (!endpoints) {
        return;
      }
      const pointIndex = contour.points.indexOf(point);
      if (pointIndex !== endpoints.first && pointIndex !== endpoints.last) {
        return;
      }
      setRibbonSerifParameters(point, makeValues(value));
    },
    undoLabel
  );
}

// At a terminal the edge point is the cap base; at a corner it replaces the bisector.
export async function setPanelEdgePointAngleLock(
  sceneController,
  pointAddresses,
  edgePointAngleLock,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      setRibbonPointEdgePointAngleLock(point, edgePointAngleLock);
    },
    undoLabel
  );
}

// Only points with a lock are written.
export async function setPanelEdgePointAngleLockMode(
  sceneController,
  pointAddresses,
  mode,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point) => {
      if (!point.edgePointAngleLock) {
        return;
      }
      setRibbonPointEdgePointAngleLockMode(point, mode);
    },
    undoLabel
  );
}

export async function setPanelCornerParameters(
  sceneController,
  pointAddresses,
  values,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    pointAddresses,
    (point, _address, { contour }) => {
      // Opening keeps each side's drawn value; linked sides convert back to the centerline distance.
      if ("linked" in values) {
        setRibbonCornerLinked(contour, point, values.linked);
      } else if (Number.isFinite(values.distance)) {
        setRibbonCornerSideDistance(contour, point, values.side, values.distance);
      } else if (Number.isFinite(values.distribution)) {
        setRibbonCornerDistribution(point, values.distribution);
      } else {
        setRibbonCornerParameters(point, values);
      }
    },
    undoLabel
  );
}

export async function nudgePanelCornerDistanceStream(
  sceneController,
  pointAddresses,
  side,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, contour, change) =>
      setRibbonCornerSideDistance(
        contour,
        point,
        side,
        added(change)(getRibbonCornerDistances(contour, point)[side])
      ),
    undoLabel
  );
}

export async function setPanelCornerDistributionStream(
  sceneController,
  pointAddresses,
  valueStream,
  undoLabel
) {
  return setPanelPointValuesStream(
    sceneController,
    pointAddresses,
    valueStream,
    (point, _contour, value) => setRibbonCornerDistribution(point, Number(value)),
    undoLabel
  );
}

export async function resetPanelEdgePoints(
  sceneController,
  edgePointAddresses,
  { handlesOnly = false, part = handlesOnly ? "handles" : "all" } = {},
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    edgePointAddresses,
    (point, address, { contour }) => {
      // Locks block every route, resets included.
      if (part === "slide") {
        if (isRibbonSideLocked(point, address.side, "slide")) {
          return;
        }
        resetRibbonEdgePointSlide(point, address.side);
      } else if (part === "handles") {
        if (isRibbonSideLocked(point, address.side, "handles")) {
          return;
        }
        resetRibbonEditableEdgePointHandles(point, address.side);
        // The pin sets the handle lengths, so it is cleared too.
        clearRibbonEdgePointCurvaturePins(contour, point, address.side);
      } else {
        if (isRibbonSideLockedAtAll(point, address.side)) {
          return;
        }
        resetRibbonEditableEdgePoint(point, address.side);
        clearRibbonEdgePointCurvaturePins(contour, point, address.side);
      }
    },
    undoLabel
  );
}

function computeResetHandleAnchor(layerGlyph, referenceRibbonData, handleAddress) {
  const ribbonData = getRibbonData(layerGlyph);
  const resolved = resolveRibbonAddressAcrossLayers(
    referenceRibbonData,
    ribbonData,
    handleAddress.contourId,
    handleAddress.pointId
  );
  if (!resolved || resolved.point.type) {
    return null;
  }
  const { side, role } = handleAddress;
  if (getRibbonHandleOffset(resolved.point, side, role).detached !== true) {
    return null;
  }
  const scratch = structuredClone(ribbonData);
  const scratchPoint =
    scratch.contours[resolved.contourIndex]?.points?.[resolved.pointIndex];
  if (!scratchPoint) {
    return null;
  }
  const offsets = { ...(scratchPoint.handleOffsets || {}) };
  delete offsets[getRibbonHandleOffsetKey(side, role)];
  scratchPoint.handleOffsets = offsets;

  const generated = generateFromRibbon(scratch);
  const derived = findGeneratedOutputPosition(
    generated,
    resolved.contour.id,
    resolved.point.id,
    side,
    role
  );
  // Detached offsets are from the generated on-curve.
  const edgePointPoint = findGeneratedOutputPosition(
    generated,
    resolved.contour.id,
    resolved.point.id,
    side,
    "onCurve"
  );
  if (!derived || !edgePointPoint) {
    return null;
  }
  return {
    x: Math.round(derived.x - edgePointPoint.x),
    y: Math.round(derived.y - edgePointPoint.y),
  };
}

// Stays detached, re-anchored at its derived position (detach cannot survive clearing its own offset).
export async function resetPanelGeneratedHandle(
  sceneController,
  handleAddress,
  undoLabel
) {
  return await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const entries = Object.entries(editingLayers);
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
    const referenceRibbonData = getRibbonData(editLayerGlyph);

    const allChanges = [];
    for (const [layerName, layerGlyph] of entries) {
      const anchor = computeResetHandleAnchor(
        layerGlyph,
        referenceRibbonData,
        handleAddress
      );
      const changes = editRibbon(layerGlyph, (working) => {
        const resolved = resolveRibbonAddressAcrossLayers(
          referenceRibbonData,
          working,
          handleAddress.contourId,
          handleAddress.pointId
        );
        if (!resolved || resolved.point.type) {
          return;
        }
        const { side, role } = handleAddress;
        if (isRibbonSideLocked(resolved.point, side, "handles")) {
          return;
        }
        resetRibbonEditableEdgePointHandle(resolved.point, side, role);
        clearRibbonEdgePointCurvaturePins(resolved.contour, resolved.point, side, role);
        if (anchor) {
          setRibbonHandleOffset(resolved.point, side, role, {
            x: anchor.x,
            y: anchor.y,
            detached: true,
          });
        }
      });
      allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
    }

    const combined = new ChangeCollector().concat(...allChanges);
    await sendIncrementalChange(combined.change);
    return { changes: combined, undoLabel, broadcast: true };
  });
}

// Converts an offset between spaces without moving the handle: detached relative to the edge point, attached relative to the base handle
// (regenerated with this side's offsets cleared). Stores the construction position.
export function computeEdgePointDetachConversions(
  layerGlyph,
  referenceRibbonData,
  edgePointAddresses,
  detached
) {
  const ribbonData = getRibbonData(layerGlyph);
  const conversions = [];
  for (const address of edgePointAddresses) {
    const resolved = resolveRibbonAddressAcrossLayers(
      referenceRibbonData,
      ribbonData,
      address.contourId,
      address.pointId
    );
    // Detaching changes measurement, not position; independent of the handle lock.
    if (!resolved || resolved.point.type) {
      continue;
    }
    const positions = {};
    for (const role of ["in", "out", "onCurve"]) {
      const pathAddress = findGeneratedPathAddress(
        ribbonData,
        resolved.contour.id,
        resolved.point.id,
        address.side,
        role
      );
      if (!pathAddress) {
        continue;
      }
      try {
        positions[role] = layerGlyph.path.getPoint(
          layerGlyph.path.getAbsolutePointIndex(
            pathAddress.pathContourIndex,
            pathAddress.contourPointIndex
          )
        );
      } catch {
        continue;
      }
    }
    if (!positions.onCurve || (!positions.in && !positions.out)) {
      continue;
    }

    const scratch = structuredClone(ribbonData);
    const scratchContour = scratch.contours[resolved.contourIndex];
    const scratchPoint = scratchContour?.points?.[resolved.pointIndex];
    if (!scratchPoint) {
      continue;
    }
    if (detached) {
      // Measure the construction so the pin is not counted twice.
      for (const role of ["in", "out"]) {
        clearRibbonSegmentCurvatureForHandle(
          scratchContour,
          scratchPoint,
          address.side,
          role
        );
      }
    } else {
      scratchPoint.handleOffsets = {
        ...scratchPoint.handleOffsets,
        [`${address.side}In`]: { x: 0, y: 0, detached: false },
        [`${address.side}Out`]: { x: 0, y: 0, detached: false },
      };
    }
    const generated = generateFromRibbon(scratch);
    const generatedPosition = (role) =>
      findGeneratedOutputPosition(
        generated,
        resolved.contour.id,
        resolved.point.id,
        address.side,
        role
      );
    const scratchPositions = {
      in: generatedPosition("in"),
      out: generatedPosition("out"),
      onCurve: generatedPosition("onCurve"),
    };

    const offsets = {};
    for (const role of ["in", "out"]) {
      // Detaching reads the pin-cleared regeneration; re-attaching reads the on-screen handle (its base includes the pin).
      const handlePos = detached ? scratchPositions[role] : positions[role];
      const base = detached ? scratchPositions.onCurve : scratchPositions[role];
      if (!handlePos || !base) {
        continue;
      }
      offsets[role] = {
        x: Math.round(handlePos.x - base.x),
        y: Math.round(handlePos.y - base.y),
      };
    }
    if (detached) {
      correctDetachedOffsets(
        scratch,
        resolved,
        address.side,
        offsets,
        scratchPositions
      );
    }
    conversions.push({
      contourId: address.contourId,
      pointId: address.pointId,
      side: address.side,
      offsets,
    });
  }
  return conversions;
}

// Detached handles are placed from the construction edge point: regenerate and shift by the remaining gap (three passes cover rounding).
function correctDetachedOffsets(scratch, resolved, side, offsets, targets) {
  for (let pass = 0; pass < 3; pass++) {
    const trial = structuredClone(scratch);
    const point = trial.contours[resolved.contourIndex].points[resolved.pointIndex];
    for (const [role, offset] of Object.entries(offsets)) {
      setRibbonHandleOffset(point, side, role, {
        ...getRibbonHandleOffset(point, side, role),
        x: offset.x,
        y: offset.y,
      });
    }
    setRibbonHandleDetached(point, side, true);
    const generated = generateFromRibbon(trial);
    let settled = true;
    for (const role of Object.keys(offsets)) {
      const target = targets[role];
      const landed = findGeneratedOutputPosition(
        generated,
        resolved.contour.id,
        resolved.point.id,
        side,
        role
      );
      if (!target || !landed) {
        continue;
      }
      const dx = Math.round(target.x - landed.x);
      const dy = Math.round(target.y - landed.y);
      if (dx || dy) {
        offsets[role] = { x: offsets[role].x + dx, y: offsets[role].y + dy };
        settled = false;
      }
    }
    if (settled) {
      return;
    }
  }
}

export async function setPanelEdgePointDetached(
  sceneController,
  edgePointAddresses,
  detached,
  undoLabel
) {
  if (!edgePointAddresses.length) {
    return null;
  }
  return await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
    const editingLayers = sceneController.getEditingLayerFromGlyphLayers(glyph.layers);
    const entries = Object.entries(editingLayers);
    if (!entries.length) {
      return;
    }
    const editLayerName = sceneController.sceneSettings?.editLayerName;
    const editLayerGlyph = editingLayers[editLayerName] || entries[0][1];
    const referenceRibbonData = getRibbonData(editLayerGlyph);

    const allChanges = [];
    for (const [layerName, layerGlyph] of entries) {
      const conversions = computeEdgePointDetachConversions(
        layerGlyph,
        referenceRibbonData,
        edgePointAddresses,
        detached
      );
      const changes = editRibbon(layerGlyph, (working) => {
        for (const conversion of conversions) {
          const resolved = resolveRibbonAddressAcrossLayers(
            referenceRibbonData,
            working,
            conversion.contourId,
            conversion.pointId
          );
          if (!resolved || resolved.point.type) {
            continue;
          }
          for (const [role, offset] of Object.entries(conversion.offsets)) {
            const existing = getRibbonHandleOffset(
              resolved.point,
              conversion.side,
              role
            );
            setRibbonHandleOffset(resolved.point, conversion.side, role, {
              ...existing,
              x: offset.x,
              y: offset.y,
            });
          }
          // Written last and directly: it sets and clears `detached`.
          setRibbonHandleDetached(resolved.point, conversion.side, detached);
        }
      });
      allChanges.push(changes.prefixed(["layers", layerName, "glyph"]));
    }

    const combined = new ChangeCollector().concat(...allChanges);
    await sendIncrementalChange(combined.change);
    return { changes: combined, undoLabel, broadcast: true };
  });
}

// Locks block adjustment only; stored values return on unlock.
export async function setPanelEdgePointLocked(
  sceneController,
  edgePointAddresses,
  kind,
  locked,
  undoLabel
) {
  return editSelectedRibbonPoints(
    sceneController,
    edgePointAddresses,
    (point, address) => {
      setRibbonSideLocked(point, address.side, kind, locked);
    },
    undoLabel
  );
}
