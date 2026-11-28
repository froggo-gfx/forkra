import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import { applyChange } from "@fontra/core/changes.js";
import {
  generateFromRibbon,
  outlineContourToPackedPath,
} from "@fontra/core/ribbon-generator.js";
import {
  liftChangedPresetBindings,
  alignRibbonSmoothHandles,
  applyFixedEdgePointDelta,
  applyRibbonDistributionDelta,
  applyRibbonEdgePointExecutorResult,
  clearRibbonSegmentCurvatureForHandle,
  createRibbonEdgePointExecutor,
  equalizeEditableGeneratedHandleOffsets,
  equalizeRibbonHandleFromDelta,
  equalizeRibbonHandleToPoint,
  findGeneratedPathAddress,
  getRibbonData,
  translateRibbonData,
  getRibbonHandleDirectionForPoint,
  getRibbonHandleEqualizeInfo,
  getRibbonHandleOffset,
  getRibbonPointAddress,
  getRibbonEdgePointAddress,
  getRibbonEdgePointPosition,
  getRibbonSegmentCurvature,
  getRibbonSegmentHandles,
  getTiedEdgePointGroup,
  isRibbonSideLocked,
  makeEditableGeneratedHandleKey,
  makeEditableGeneratedPointKey,
  makeEmptyRibbonData,
  makeRibbonEdgePointKey,
  normalizeRibbonData,
  parseEditableGeneratedHandleKey,
  parseEditableGeneratedPointKey,
  parseRibbonPointKey,
  parseRibbonEdgePointKey,
  setRibbonData,
  setRibbonHandleOffset,
  setRibbonHandleTurn,
  snapHandleAngle,
  setRibbonSegmentCurvature,
  reverseRibbonContourPoints,
  transformRibbonPointMetadata,
} from "@fontra/core/ribbon-model.js";
import { isObjectEmpty, parseSelection, range } from "@fontra/core/utils.ts";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { dotVector, mulVectorScalar } from "@fontra/core/vector.js";
import {
  createBulbHandleTargetEntries,
  createBulbPointTargetEntries,
  isBulbSelectionItem,
} from "./bulb-editing.js";
import { EditBehaviorFactory } from "./edit-behavior.js";
import {
  correctTensionAwareDragContour,
  makeAxisLock,
} from "./tension-aware-editing.js";

// During an edit, bulbs are built as their reference ball so nothing jumps.
let bulbReferencePreview = false;
let bulbReferencePreviewUsed = false;
export function setBulbReferencePreview(enabled) {
  const used = bulbReferencePreviewUsed;
  bulbReferencePreview = enabled;
  if (enabled) bulbReferencePreviewUsed = false;
  return used;
}

export function makeRibbonPointKey(contourId, pointId) {
  return `ribbonPoint/${contourId}/${pointId}`;
}

export { getRibbonPointAddress, parseRibbonPointKey };

// A on an edge point end moves its ribbon point.
export function getRibbonModifierBehaviorName(event, modifiers = {}, targetKinds) {
  const canFixEdgePoint =
    targetKinds.has("ribbonPoint") || targetKinds.has("ribbonEdgePoint");
  // A is part of the name, since only a name change rebuilds entries mid-drag.
  const suffix = modifiers.independentEdgePointMode ? "-independent" : "";
  if (modifiers.fixedEdgePointCompressMode && canFixEdgePoint) {
    return `fixed-edge-point-compress${suffix}`;
  }
  if (modifiers.fixedEdgePointMode && canFixEdgePoint) {
    return `fixed-edge-point${suffix}`;
  }
  // A on the ribbon (no D or S): the point moves across the stroke and the outline stays. Edge point selections read A as a width edit.
  if (
    modifiers.independentEdgePointMode &&
    targetKinds.has("ribbonPoint") &&
    !targetKinds.has("ribbonEdgePoint")
  ) {
    return RIBBON_DISTRIBUTE_BEHAVIOR_NAME;
  }
  return null;
}

export const RIBBON_DISTRIBUTE_BEHAVIOR_NAME = "ribbon-distribute";

export function isFixedEdgePointBehaviorName(behaviorName) {
  return behaviorName?.startsWith("fixed-edge-point") === true;
}

export function fixedEdgePointBehaviorIsCompress(behaviorName) {
  return behaviorName?.startsWith("fixed-edge-point-compress") === true;
}

// A suspends link and distribution: the dragged side takes the cursor's width.
export function ribbonBehaviorIsIndependentEdgePoint(behaviorName) {
  return behaviorName?.endsWith("-independent") === true;
}

// Plain drags change width; Z slides along the tangent; Alt interpolates the nudge. A has no effect under Z or Alt.
export function getRibbonEdgePointBehaviorName(event, modifiers = {}) {
  if (modifiers.tangentEdgePointMode && event?.altKey)
    return "edge-point-tangent-interpolate";
  if (modifiers.tangentEdgePointMode) return "edge-point-tangent";
  if (event?.altKey) return "edge-point-interpolate";
  if (modifiers.independentEdgePointMode) return "edge-point-independent";
  return "edge-point-default";
}

export function ribbonEdgePointBehaviorIsTangentSlide(behaviorName) {
  return (
    behaviorName === "edge-point-tangent" ||
    behaviorName === "edge-point-tangent-interpolate"
  );
}

// Width-editing drags (Alt and Z move without changing width).
const WIDTH_EDITING_EDGE_POINT_BEHAVIOR_NAMES = new Set([
  "edge-point-default",
  "edge-point-independent",
  "fixed-edge-point",
  "fixed-edge-point-compress",
  "fixed-edge-point-independent",
  "fixed-edge-point-compress-independent",
]);

export function ribbonEdgePointBehaviorShowsWidth(behaviorName) {
  return WIDTH_EDITING_EDGE_POINT_BEHAVIOR_NAMES.has(behaviorName);
}

export function getSelectionTargetKinds(selection) {
  const parsed = parseSelection([...selection]);
  const kinds = new Set();
  if (parsed.ribbonPoint?.length) kinds.add("ribbonPoint");
  if (parsed.ribbonEdgePoint?.length) kinds.add("ribbonEdgePoint");
  if (parsed.editableGeneratedPoint?.length) kinds.add("editableGeneratedPoint");
  if (parsed.editableGeneratedHandle?.length) kinds.add("editableGeneratedHandle");
  return kinds;
}

export function makeRibbonModifierOptions(behaviorName, extra = {}) {
  return {
    ...extra,
    behaviorName,
    equalize: behaviorName?.startsWith("equalize") === true,
    fixedEdgePoint: isFixedEdgePointBehaviorName(behaviorName),
    fixedEdgePointCompress: fixedEdgePointBehaviorIsCompress(behaviorName),
    independentEdgePoint: ribbonBehaviorIsIndependentEdgePoint(behaviorName),
  };
}

// Edit-layer ids are canonical; other layers resolve by structural ordinal. Null if the structure differs.
export function resolveRibbonAddressAcrossLayers(
  referenceRibbonData,
  targetRibbonData,
  contourId,
  pointId
) {
  const reference = getRibbonPointAddress(referenceRibbonData, contourId, pointId);
  if (!reference) {
    return null;
  }
  if (referenceRibbonData === targetRibbonData) {
    return reference;
  }
  const contour = targetRibbonData?.contours?.[reference.contourIndex];
  const point = contour?.points?.[reference.pointIndex];
  if (!contour || !point || !point.type !== !reference.point.type) {
    return null;
  }
  return {
    contour,
    contourIndex: reference.contourIndex,
    point,
    pointIndex: reference.pointIndex,
  };
}

// Master-wide generator settings via a reader for the current master.
let readRibbonGenerationOptions = () => ({});

export function setRibbonGenerationOptionsReader(reader) {
  readRibbonGenerationOptions = reader || (() => ({}));
}

export function getRibbonGenerationOptions() {
  return readRibbonGenerationOptions();
}

export function editRibbon(layerGlyph, mutate, options = {}) {
  return recordChanges(layerGlyph, (layerGlyphProxy) => {
    applyRibbonMutation(layerGlyphProxy, mutate, options);
  });
}

// Moves contours, components and ribbon together; regeneration replaces the moved generated contours.
export function translateGlyphOutline(layerGlyph, deltaX) {
  if (!deltaX) {
    return;
  }
  // Moves anchors, guidelines and the background image too, not only the outline.
  layerGlyph.move(deltaX, 0);
  if (getRibbonData(layerGlyph)) {
    editRibbon(layerGlyph, (ribbonData) => {
      const moved = translateRibbonData(ribbonData, deltaX, 0);
      ribbonData.contours = moved.contours;
      ribbonData.nextId = moved.nextId;
    });
  }
}

// Each frame rebuilds from the mouse-down state; after contours were replaced, move-only writes would hit missing contours.
const dragsThatReplacedContours = new WeakSet();

export function makeEditRibbonChange(layerGlyph, mutate, options = {}) {
  const scratch = cloneLayerGlyphForRibbonEdit(layerGlyph);
  let replacedContours = dragsThatReplacedContours.has(layerGlyph);
  const changes = recordChanges(scratch, (scratchProxy) => {
    replacedContours =
      applyRibbonMutation(scratchProxy, mutate, {
        ...options,
        replaceContours: replacedContours,
      }) || replacedContours;
  });
  if (replacedContours) {
    dragsThatReplacedContours.add(layerGlyph);
  }
  return changes;
}

// Write path for callers with their own open change (editRibbon is the usual entry). Set replaceContours if the path was restructured.
export function applyRibbonEditInPlace(layerGlyph, mutate, options = {}) {
  return applyRibbonMutation(layerGlyph, mutate, options);
}

function applyRibbonMutation(layerGlyph, mutate, options = {}) {
  const original = getRibbonData(layerGlyph);
  if (!original && !options.createIfMissing) {
    return false;
  }

  const working = normalizeRibbonData(
    structuredClone(original || makeEmptyRibbonData())
  );
  mutate(working);
  // Hand edits to bonded values lift the bond; preset writes say so.
  if (
    !options.presetWrite &&
    original?.contours?.some((contour) =>
      contour.points?.some((point) => point.preset || point.presetPick)
    )
  ) {
    liftChangedPresetBindings(normalizeRibbonData(structuredClone(original)), working);
  }
  const preview = options.bulbPreview ?? bulbReferencePreview;
  const generated = generateFromRibbon(working, {
    ...readRibbonGenerationOptions(),
    bulbPreview: preview,
  });
  if (
    preview &&
    generated.provenance.some((entry) =>
      entry.pointMap.some((point) => point?.bulbPreview)
    )
  )
    bulbReferencePreviewUsed = true;
  const replacedContours = replaceGeneratedRibbonContours(
    layerGlyph,
    working,
    generated,
    options.replaceContours === true
  );
  setRibbonData(layerGlyph, working);
  return replacedContours;
}

export function cloneLayerGlyphForRibbonEdit(layerGlyph) {
  return {
    ...layerGlyph,
    path: layerGlyph.path.copy(),
    customData: structuredClone(layerGlyph.customData || {}),
  };
}

export function replaceGeneratedRibbonContours(
  layerGlyph,
  ribbonData,
  generated,
  replaceContours = false
) {
  const previous = (ribbonData.generated || []).filter(
    (entry) =>
      Number.isInteger(entry.pathContourIndex) &&
      entry.pathContourIndex >= 0 &&
      entry.pathContourIndex < layerGlyph.path.numContours
  );

  if (
    !replaceContours &&
    canUpdateGeneratedContoursInPlace(layerGlyph.path, previous, generated)
  ) {
    // Steady state: update coordinates in place, keeping pathContourIndex and contour order (needed for interpolation).
    ribbonData.generated = previous.map((entry, i) => {
      const pathContourIndex = entry.pathContourIndex;
      const contour = generated.contours[i];
      for (const [j, point] of contour.points.entries()) {
        const pointIndex = layerGlyph.path.getAbsolutePointIndex(pathContourIndex, j);
        layerGlyph.path.setPointPosition(pointIndex, point.x, point.y);
      }
      return {
        ribbonContourId: generated.provenance[i].ribbonContourId,
        pathContourIndex,
        pointMap: generated.provenance[i].pointMap,
      };
    });
    return false;
  }

  // Topology changed: delete old generated contours (descending) and insert new ones at the first's position, since change objects are built at drag start.
  const previousIndices = previous
    .map((entry) => entry.pathContourIndex)
    .sort((a, b) => b - a);
  for (const pathContourIndex of previousIndices) {
    layerGlyph.path.deleteContour(pathContourIndex);
  }
  const insertBase = previousIndices.length
    ? Math.min(...previousIndices)
    : layerGlyph.path.numContours;
  ribbonData.generated = generated.contours.map((contour, i) => {
    const pathContourIndex = insertBase + i;
    layerGlyph.path.insertContour(
      pathContourIndex,
      outlineContourToPackedPath(contour)
    );
    return {
      ribbonContourId: generated.provenance[i].ribbonContourId,
      pathContourIndex,
      pointMap: generated.provenance[i].pointMap,
    };
  });
  return true;
}

function canUpdateGeneratedContoursInPlace(path, previousEntries, generated) {
  if (previousEntries.length !== generated.contours.length) {
    return false;
  }
  return previousEntries.every((entry, i) => {
    const contour = generated.contours[i];
    // Positional pairing needs both sides to agree on contour order.
    if (entry.ribbonContourId !== generated.provenance[i].ribbonContourId) {
      return false;
    }
    if (path.getNumPointsOfContour(entry.pathContourIndex) !== contour.points.length) {
      return false;
    }
    const existing = path.getUnpackedContour(entry.pathContourIndex);
    if (existing.isClosed !== (contour.isClosed === true)) {
      return false;
    }
    return contour.points.every(
      (point, j) =>
        (existing.points[j].type || null) === (point.type || null) &&
        (existing.points[j].smooth === true) === (point.smooth === true)
    );
  });
}

export function hasRibbonPointSelection(selection) {
  return !!parseSelection([...selection]).ribbonPoint?.length;
}

export function toggleRibbonSmooth(layer, selection, forceValue = null) {
  const ribbonData = getRibbonData(layer);
  if (!ribbonData) return null;
  const { ribbonPoint } = parseSelection([...selection]);
  const keys = ribbonPoint || [];
  if (!keys.length) return null;

  return editRibbon(layer, (working) => {
    let newValue = forceValue;
    for (const item of keys) {
      const { contourId, pointId } = parseRibbonPointKey(item);
      const address = getRibbonPointAddress(working, contourId, pointId);
      if (!address || address.point.type) continue;
      const [prevPoint, nextPoint] = ribbonNeighborPoints(
        address.contour,
        address.pointIndex
      );
      // As toggleSmooth: corners between straights and open endpoints cannot be smooth.
      if (
        (!prevPoint || !nextPoint || (!prevPoint.type && !nextPoint.type)) &&
        !address.point.smooth
      ) {
        continue;
      }
      if (newValue === null) {
        newValue = !address.point.smooth;
      }
      address.point.smooth = newValue;
      if (newValue) {
        alignRibbonSmoothHandles(address.point, prevPoint, nextPoint);
      }
    }
  });
}

function ribbonNeighborPoints(contour, pointIndex) {
  const points = contour.points;
  const numPoints = points.length;
  let prevIndex = pointIndex - 1;
  let nextIndex = pointIndex + 1;
  if (contour.closed) {
    prevIndex = (prevIndex + numPoints) % numPoints;
    nextIndex = nextIndex % numPoints;
  }
  const prevPoint =
    prevIndex >= 0 && prevIndex !== pointIndex ? points[prevIndex] : undefined;
  const nextPoint =
    nextIndex < numPoints && nextIndex !== pointIndex ? points[nextIndex] : undefined;
  return [prevPoint, nextPoint];
}

export function shiftGeneratedContourIndices(ribbonData, startIndex, delta) {
  for (const entry of ribbonData?.generated || []) {
    if (entry.pathContourIndex >= startIndex) {
      entry.pathContourIndex += delta;
    }
  }
}

// Records a generated-index shift in the surrounding change, after non-ribbon edits insert or delete contours before the generated block.
export function recordRibbonContourIndexShift(layerGlyph, startIndex, delta) {
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData?.generated?.length || !delta) {
    return;
  }
  const updated = structuredClone(ribbonData);
  shiftGeneratedContourIndices(updated, startIndex, delta);
  setRibbonData(layerGlyph, updated);
}

// For edits that are not simple shifts (slice, split, contour deletion): tag each generated contour's first point, edit, read the tags back.

const GENERATED_MARKER_ATTR = "fontra.ribbon.tmp.generated-contour";

// Mutates `path`: use only on detached copies.
export function markGeneratedContoursForRemap(path, ribbonData) {
  for (const [ordinal, entry] of (ribbonData?.generated || []).entries()) {
    const contourIndex = entry.pathContourIndex;
    if (
      !Number.isInteger(contourIndex) ||
      contourIndex < 0 ||
      contourIndex >= path.numContours ||
      !path.getNumPointsOfContour(contourIndex)
    ) {
      continue;
    }
    const pointIndex = path.getAbsolutePointIndex(contourIndex, 0);
    const point = path.getPoint(pointIndex);
    point.attrs = { ...point.attrs, [GENERATED_MARKER_ATTR]: ordinal };
    path.setPoint(pointIndex, point);
  }
}

export function readGeneratedContourRemap(path) {
  const remap = new Map();
  for (const pointIndex of range(path.numPoints)) {
    const point = path.getPoint(pointIndex);
    const ordinal = point.attrs?.[GENERATED_MARKER_ATTR];
    if (ordinal === undefined) {
      continue;
    }
    const [contourIndex] = path.getContourAndPointIndex(pointIndex);
    remap.set(ordinal, contourIndex);
    point.attrs = { ...point.attrs };
    delete point.attrs[GENERATED_MARKER_ATTR];
    path.setPoint(pointIndex, point);
  }
  if (
    path.pointAttributes &&
    !path.pointAttributes.some((attrs) => attrs && !isObjectEmpty(attrs))
  ) {
    path.pointAttributes = null;
  }
  return remap;
}

export function remapGeneratedEntries(ribbonData, remap) {
  const updated = structuredClone(ribbonData);
  for (const [ordinal, entry] of updated.generated.entries()) {
    if (remap.has(ordinal)) {
      entry.pathContourIndex = remap.get(ordinal);
    }
  }
  return updated;
}

// Dry-runs the edit on a marked copy to find where generated contours land; apply the remap after the real edit. Null without generated contours.
export function computeGeneratedContourRemap(layerGlyph, structuralEditFn) {
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData?.generated?.length) {
    return null;
  }
  const scratch = layerGlyph.path.copy();
  markGeneratedContoursForRemap(scratch, ribbonData);
  structuralEditFn(scratch);
  return readGeneratedContourRemap(scratch);
}

export function applyGeneratedContourRemap(layerGlyph, remap) {
  if (!remap) {
    return;
  }
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData?.generated?.length) {
    return;
  }
  setRibbonData(layerGlyph, remapGeneratedEntries(ribbonData, remap));
}

export function getRibbonSelectionBounds(layer, selection) {
  const ribbonData = getRibbonData(layer);
  if (!ribbonData) return undefined;
  const { ribbonPoint } = parseSelection([...selection]);
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  for (const item of ribbonPoint || []) {
    const { contourId, pointId } = parseRibbonPointKey(item);
    const address = getRibbonPointAddress(ribbonData, contourId, pointId);
    if (!address) continue;
    const { x, y } = address.point;
    xMin = Math.min(xMin, x);
    yMin = Math.min(yMin, y);
    xMax = Math.max(xMax, x);
    yMax = Math.max(yMax, y);
  }
  if (xMin > xMax) return undefined;
  return { xMin, yMin, xMax, yMax };
}

export function makeRibbonPointTargetEntry(
  layer,
  selection,
  behaviorName,
  referenceRibbonData = null,
  options = {}
) {
  const ribbonData = getRibbonData(layer);
  if (!ribbonData) return null;
  const reference = referenceRibbonData || ribbonData;
  const selected = collectRibbonPointSelection(selection, reference, ribbonData);

  if (isFixedEdgePointBehaviorName(behaviorName)) {
    // Only this behavior reads edge points; otherwise plain edge point drags (width edits) would drag the ribbon too.
    const withEdgePointOwners = withRibbonEdgePointOwners(
      selected,
      selection,
      reference,
      ribbonData
    );
    if (!withEdgePointOwners.length) return null;
    return makeFixedEdgePointRibbonPointTargetEntry(
      layer,
      ribbonData,
      reference,
      withEdgePointOwners,
      behaviorName,
      options
    );
  }

  if (!selected.length) return null;

  if (behaviorName === RIBBON_DISTRIBUTE_BEHAVIOR_NAME) {
    return makeDistributionRibbonPointTargetEntry(
      layer,
      ribbonData,
      reference,
      selected,
      options
    );
  }

  if (behaviorName === "equalize" || behaviorName === "equalize-constrain") {
    return makeEqualizeRibbonHandleTargetEntry(
      layer,
      ribbonData,
      reference,
      selected,
      behaviorName
    );
  }

  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const synthetic = makeSyntheticRibbonPathInstance(ribbonData, selected);
  // Separate factories: EditBehaviorFactory caches by behaviorName regardless of doFullTransform.
  const deltaFactory = new EditBehaviorFactory(synthetic.instance, synthetic.selection);
  const transformFactory = new EditBehaviorFactory(
    synthetic.instance,
    synthetic.selection
  );
  const syntheticDeltaBehavior = deltaFactory.getBehavior(behaviorName);
  const syntheticTransformBehavior =
    transformFactory.getTransformBehavior(behaviorName);
  const selectedPointIdsByContour = new Map();
  for (const { contourId, pointId } of selected) {
    let pointIds = selectedPointIdsByContour.get(contourId);
    if (!pointIds) {
      pointIds = new Set();
      selectedPointIdsByContour.set(contourId, pointIds);
    }
    pointIds.add(pointId);
  }

  let rollbackChange = null;
  const makeChange = (behavior, method, argument, transformMetadata = false) => {
    // 1. Apply the point rules to the synthetic path (absolute coordinates).
    applyChange(synthetic.instance, behavior[method](argument));
    // 2. Copy every mapped point back, since rules also move neighbours.
    const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
      for (const [pointIndex, address] of synthetic.pointAddresses) {
        const target = resolveRibbonAddressAcrossLayers(
          ribbonData,
          working,
          address.contourId,
          address.pointId
        );
        if (!target) continue;
        const [x, y] = synthetic.instance.path.getPointPosition(pointIndex);
        target.point.x = x;
        target.point.y = y;
      }
      if (transformMetadata) {
        for (const [contourId, pointIds] of selectedPointIdsByContour) {
          const contourAddress = getRibbonPointAddress(
            working,
            contourId,
            pointIds.values().next().value
          );
          if (!contourAddress) {
            continue;
          }
          const { contour } = contourAddress;
          for (const pointId of pointIds) {
            const pointAddress = getRibbonPointAddress(working, contourId, pointId);
            if (pointAddress) {
              transformRibbonPointMetadata(pointAddress.point, argument);
            }
          }
          // All on-curves selected: a mirror flips the side frame and reversing flips it back, so sides keep their names.
          if (
            argument.xx * argument.yy - argument.xy * argument.yx < 0 &&
            contour.points.every((point) => point.type || pointIds.has(point.id))
          ) {
            contour.points = reverseRibbonContourPoints(contour).points;
          }
        }
      }
    });
    rollbackChange = changes.rollbackChange;
    return changes.change;
  };

  return {
    get rollbackChange() {
      return rollbackChange;
    },
    makeChangeForDelta(delta) {
      return makeChange(syntheticDeltaBehavior, "makeChangeForDelta", delta);
    },
    pointPositionsForDelta(delta) {
      const positions = syntheticDeltaBehavior.pointPositionsForDelta(delta);
      const keyed = new Map();
      for (const [pointIndex, address] of synthetic.pointAddresses) {
        if (positions.has(pointIndex)) {
          keyed.set(
            `${address.contourId}/${address.pointId}`,
            positions.get(pointIndex)
          );
        }
      }
      return keyed;
    },
    makeChangeForTransformation(transformation) {
      return makeChange(
        syntheticTransformBehavior,
        "makeChangeForTransformation",
        transformation,
        true
      );
    },
  };
}

// X on a ribbon: the path rule runs on a synthetic centerline path, recomputed from the pre-drag ribbon each frame.
export function makeRibbonTensionAwareTargetEntry(
  layer,
  selection,
  referenceRibbonData = null,
  behaviorName = "ribbon-tension-aware"
) {
  const ribbonData = getRibbonData(layer);
  if (!ribbonData) return null;
  const reference = referenceRibbonData || ribbonData;
  const selected = collectRibbonPointSelection(selection, reference, ribbonData);
  if (!selected.length) return null;

  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const synthetic = makeSyntheticRibbonPathInstance(ribbonData, selected);
  const originalPath = synthetic.instance.path.copy();
  const factory = new EditBehaviorFactory(
    { ...synthetic.instance, path: originalPath },
    synthetic.selection
  );
  const baseBehavior = factory.getBehavior("default");
  // The axis latches for the gesture, as for paths.
  const lockDeltaToAxis = makeAxisLock();

  // The moved body per contour, resolved once; the run grows from its edges.
  const movedByContour = new Map();
  for (const item of synthetic.selection) {
    const pointIndex = parseInt(item.split("/")[1], 10);
    const [contourIndex, contourPointIndex] =
      originalPath.getContourAndPointIndex(pointIndex);
    if (!movedByContour.has(contourIndex)) {
      movedByContour.set(contourIndex, new Set());
    }
    movedByContour.get(contourIndex).add(contourPointIndex);
  }

  let rollbackChange = null;
  return {
    get rollbackChange() {
      return rollbackChange;
    },
    makeChangeForDelta(rawDelta) {
      const delta = lockDeltaToAxis(rawDelta);
      const moved = { ...synthetic.instance, path: originalPath.copy() };
      applyChange(moved, baseBehavior.makeChangeForDelta(delta));
      const corrected = new Map(); // absolute path point index -> {x, y}
      for (
        let contourIndex = 0;
        contourIndex < moved.path.numContours;
        contourIndex++
      ) {
        const before = originalPath.getUnpackedContour(contourIndex);
        const after = moved.path.getUnpackedContour(contourIndex);
        correctTensionAwareDragContour(
          before.points,
          after.points,
          after.isClosed,
          movedByContour.get(contourIndex),
          delta,
          behaviorName
        );
        const startIndex = moved.path.getAbsolutePointIndex(contourIndex, 0);
        after.points.forEach((point, i) => corrected.set(startIndex + i, point));
      }
      const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
        for (const [pointIndex, address] of synthetic.pointAddresses) {
          const target = resolveRibbonAddressAcrossLayers(
            ribbonData,
            working,
            address.contourId,
            address.pointId
          );
          const point = corrected.get(pointIndex);
          if (!target || !point) continue;
          target.point.x = point.x;
          target.point.y = point.y;
        }
      });
      rollbackChange = changes.rollbackChange;
      return changes.change;
    },
    makeChangeForTransformation() {
      return null;
    },
  };
}

function makeFixedEdgePointRibbonPointTargetEntry(
  layer,
  ribbonData,
  referenceRibbonData,
  selected,
  behaviorName,
  options
) {
  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const selectedPointKeys = new Set(
    selected.map((item) => makeRibbonPointKey(item.contourId, item.pointId))
  );
  const clickedPointKey =
    resolveClickedRibbonPointKey(
      ribbonData,
      referenceRibbonData,
      options.clickedRibbonPointKey
    ) || selectedPointKeys.values().next().value;
  let rollbackChange = null;
  return {
    get rollbackChange() {
      return rollbackChange;
    },
    makeChangeForDelta(delta) {
      const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
        applyFixedEdgePointDelta(
          ribbonData,
          working,
          selectedPointKeys,
          clickedPointKey,
          delta,
          {
            compress: fixedEdgePointBehaviorIsCompress(behaviorName),
            independent: ribbonBehaviorIsIndependentEdgePoint(behaviorName),
            scaleControlPoints: true,
          }
        );
      });
      rollbackChange = changes.rollbackChange;
      return changes.change;
    },
    makeChangeForTransformation() {
      return null;
    },
  };
}

// A on a ribbon point, like the fixed-edge-point entry.
function makeDistributionRibbonPointTargetEntry(
  layer,
  ribbonData,
  referenceRibbonData,
  selected,
  options
) {
  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const selectedPointKeys = new Set(
    selected.map((item) => makeRibbonPointKey(item.contourId, item.pointId))
  );
  const clickedPointKey =
    resolveClickedRibbonPointKey(
      ribbonData,
      referenceRibbonData,
      options.clickedRibbonPointKey
    ) || selectedPointKeys.values().next().value;
  let rollbackChange = null;
  return {
    get rollbackChange() {
      return rollbackChange;
    },
    makeChangeForDelta(delta) {
      const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
        applyRibbonDistributionDelta(
          ribbonData,
          working,
          selectedPointKeys,
          clickedPointKey,
          delta,
          { scaleControlPoints: true }
        );
      });
      rollbackChange = changes.rollbackChange;
      return changes.change;
    },
    makeChangeForTransformation() {
      return null;
    },
  };
}

function makeEqualizeRibbonHandleTargetEntry(
  layer,
  ribbonData,
  referenceRibbonData,
  selected,
  behaviorName
) {
  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const handles = selected
    .map((item) => {
      const reference = getRibbonPointAddress(
        referenceRibbonData,
        item.referenceContourId,
        item.referencePointId
      );
      const target = reference
        ? ribbonData === referenceRibbonData
          ? reference
          : {
              contour: ribbonData?.contours?.[reference.contourIndex],
              contourIndex: reference.contourIndex,
              point:
                ribbonData?.contours?.[reference.contourIndex]?.points?.[
                  reference.pointIndex
                ],
              pointIndex: reference.pointIndex,
            }
        : null;
      if (
        !reference?.point?.type ||
        !target?.point?.type ||
        target.point.type !== reference.point.type ||
        !getRibbonHandleEqualizeInfo(reference.contour, reference.pointIndex)
      ) {
        return null;
      }
      return {
        contourId: target.contour.id,
        pointId: target.point.id,
        originalPoint: { x: target.point.x, y: target.point.y },
      };
    })
    .filter((item) => item);
  if (!handles.length) {
    return null;
  }
  const constrain = behaviorName === "equalize-constrain";
  let rollbackChange = null;
  return {
    get rollbackChange() {
      return rollbackChange;
    },
    makeChangeForDelta(delta) {
      const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
        for (const handle of handles) {
          const target = resolveRibbonAddressAcrossLayers(
            ribbonData,
            working,
            handle.contourId,
            handle.pointId
          );
          if (!target) {
            continue;
          }
          if (constrain) {
            equalizeRibbonHandleToPoint(
              target.contour,
              target.pointIndex,
              {
                x: handle.originalPoint.x + delta.x,
                y: handle.originalPoint.y + delta.y,
              },
              { constrain: true }
            );
          } else {
            equalizeRibbonHandleFromDelta(target.contour, target.pointIndex, delta);
          }
        }
      });
      rollbackChange = changes.rollbackChange;
      return changes.change;
    },
    makeChangeForTransformation() {
      return null;
    },
  };
}

export function createRibbonEdgePointTargetEntries(
  layer,
  selection,
  behaviorName,
  { referenceRibbonData = null, constrainMode = null, clickedEdgePointKey = null } = {}
) {
  // Z carries adjacent generated handles, Z-Alt does not; edge point and generated-point drags must agree.
  const carryNudgeToHandles = behaviorName === "edge-point-tangent";
  const ribbonData = getRibbonData(layer);
  if (!ribbonData) {
    return [];
  }
  const reference = referenceRibbonData || ribbonData;
  // Tangent and interpolate drags nudge rather than change width; only width is tied, so they ignore tie groups.
  const changesWidth =
    constrainMode !== "tangent" &&
    behaviorName !== "edge-point-tangent" &&
    behaviorName !== "edge-point-interpolate" &&
    behaviorName !== "edge-point-tangent-interpolate";
  const selected = collectRibbonEdgePointSelection(selection, reference, ribbonData, {
    includeTiedEdgePoints: changesWidth,
  });
  if (!selected.length) {
    return [];
  }

  const originalLayerGlyph = cloneLayerGlyphForRibbonEdit(layer);
  const wantsInterpolation =
    behaviorName === "edge-point-interpolate" ||
    behaviorName === "edge-point-tangent-interpolate";
  const executors = selected.map((address) => ({
    reference: {
      contourId: address.reference.contour.id,
      pointId: address.reference.point.id,
      side: address.reference.side,
    },
    executor: createRibbonEdgePointExecutor(address.target, behaviorName, {
      interpolationAxis: wantsInterpolation
        ? makeEdgePointInterpolationAxis(originalLayerGlyph, ribbonData, address.target)
        : null,
      carryNudgeToHandles,
    }),
  }));

  // Every edge point takes the dragged one's width delta.
  const clickedEntry =
    (clickedEdgePointKey &&
      executors.find(
        ({ reference }) =>
          makeRibbonEdgePointKey(
            reference.contourId,
            reference.pointId,
            reference.side
          ) === clickedEdgePointKey
      )) ||
    executors[0];
  const sharedWidthDelta = executors.length > 1 && changesWidth;

  let rollbackChange = null;
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(delta) {
        let edgePointDelta = () => delta;
        if (sharedWidthDelta) {
          const { normal, side } = clickedEntry.executor;
          const widthDelta =
            (side === "left" ? 1 : -1) * (delta.x * normal.x + delta.y * normal.y);
          edgePointDelta = (executor) => {
            const sign = executor.side === "left" ? 1 : -1;
            return {
              x: executor.normal.x * widthDelta * sign,
              y: executor.normal.y * widthDelta * sign,
            };
          };
        }
        const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
          for (const { reference, executor } of executors) {
            const target = resolveRibbonEdgePointAddressAcrossLayers(
              ribbonData,
              working,
              reference.contourId,
              reference.pointId,
              reference.side
            );
            if (!target) {
              continue;
            }
            const result = executor.applyDelta(edgePointDelta(executor), {
              constrainMode,
            });
            applyRibbonEdgePointExecutorResult(target, result);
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

// Alt interpolation axis: between the generated handles on the pre-drag path, or point to single handle. Null falls back to a tangent drag.
function makeEdgePointInterpolationAxis(originalLayerGlyph, ribbonData, address) {
  const { contour, point, side } = address;
  // Slide-locked sides have none.
  if (isRibbonSideLocked(point, side, "slide")) {
    return null;
  }
  const handlePositions = {};
  for (const role of ["in", "out"]) {
    const pathAddress = findGeneratedPathAddress(
      ribbonData,
      contour.id,
      point.id,
      side,
      role
    );
    if (!pathAddress) {
      continue;
    }
    try {
      const pointIndex = originalLayerGlyph.path.getAbsolutePointIndex(
        pathAddress.pathContourIndex,
        pathAddress.contourPointIndex
      );
      handlePositions[role] = originalLayerGlyph.path.getPoint(pointIndex);
    } catch {
      continue;
    }
  }
  let lineStart;
  let lineEnd;
  if (handlePositions.in && handlePositions.out) {
    lineStart = handlePositions.in;
    lineEnd = handlePositions.out;
  } else if (handlePositions.in || handlePositions.out) {
    lineStart = getRibbonEdgePointPosition(contour, point, side);
    lineEnd = handlePositions.in || handlePositions.out;
  } else {
    return null;
  }
  if (!lineStart || !lineEnd) {
    return null;
  }
  const direction = { x: lineEnd.x - lineStart.x, y: lineEnd.y - lineStart.y };
  const length = Math.hypot(direction.x, direction.y);
  if (!length) {
    return null;
  }
  return {
    dir: { x: direction.x / length, y: direction.y / length },
    hasHandle: { in: !!handlePositions.in, out: !!handlePositions.out },
  };
}

// Selected ribbon points plus each selected edge point's point, deduplicated.
function withRibbonEdgePointOwners(
  selected,
  selection,
  referenceRibbonData,
  targetRibbonData
) {
  const { ribbonEdgePoint } = parseSelection([...selection]);
  if (!ribbonEdgePoint?.length) {
    return selected;
  }
  const merged = [...selected];
  const seen = new Set(merged.map((entry) => `${entry.contourId}/${entry.pointId}`));
  for (const item of ribbonEdgePoint) {
    // parseSelection drops the kind prefix and leaves ids as strings; lookups compare numbers.
    const parsed = parseRibbonEdgePointKey(`ribbonEdgePoint/${item}`);
    const contourId = Number(parsed.contourId);
    const pointId = Number(parsed.pointId);
    const address = resolveRibbonAddressAcrossLayers(
      referenceRibbonData,
      targetRibbonData,
      contourId,
      pointId
    );
    if (!address) {
      continue;
    }
    const key = `${address.contour.id}/${address.point.id}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({
      contourId: address.contour.id,
      pointId: address.point.id,
      referenceContourId: contourId,
      referencePointId: pointId,
    });
  }
  return merged;
}

function collectRibbonPointSelection(selection, referenceRibbonData, targetRibbonData) {
  const { ribbonPoint } = parseSelection([...selection]);
  const selected = [];
  for (const item of ribbonPoint || []) {
    const { contourId, pointId } = parseRibbonPointKey(item);
    const address = resolveRibbonAddressAcrossLayers(
      referenceRibbonData,
      targetRibbonData,
      contourId,
      pointId
    );
    if (address) {
      selected.push({
        contourId: address.contour.id,
        pointId: address.point.id,
        referenceContourId: contourId,
        referencePointId: pointId,
      });
    }
  }
  return selected;
}

function resolveClickedRibbonPointKey(
  targetRibbonData,
  referenceRibbonData,
  clickedRibbonPointKey
) {
  if (!clickedRibbonPointKey) {
    return null;
  }
  const { contourId, pointId } = parseRibbonPointKey(clickedRibbonPointKey);
  const reference = getRibbonPointAddress(referenceRibbonData, contourId, pointId);
  if (!reference) {
    return null;
  }
  const contour = targetRibbonData?.contours?.[reference.contourIndex];
  const point = contour?.points?.[reference.pointIndex];
  if (!contour || !point || point.type) {
    return null;
  }
  return makeRibbonPointKey(contour.id, point.id);
}

function collectRibbonEdgePointSelection(
  selection,
  referenceRibbonData,
  targetRibbonData,
  { includeTiedEdgePoints = false } = {}
) {
  const { ribbonEdgePoint } = parseSelection([...selection]);
  const selected = [];
  const seen = new Set();
  const addEdgePoint = (contourId, pointId, side) => {
    const key = `${contourId}/${pointId}/${side}`;
    if (seen.has(key)) {
      return;
    }
    const reference = getRibbonEdgePointAddress(
      referenceRibbonData,
      contourId,
      pointId,
      side
    );
    const target = resolveRibbonEdgePointAddressAcrossLayers(
      referenceRibbonData,
      targetRibbonData,
      contourId,
      pointId,
      side
    );
    if (reference && target) {
      seen.add(key);
      selected.push({ reference, target });
    }
  };
  for (const item of ribbonEdgePoint || []) {
    const { contourId, pointId, side } = parseRibbonEdgePointKey(
      `ribbonEdgePoint/${item}`
    );
    addEdgePoint(contourId, pointId, side);
  }
  // Tied edge points drag as a group: the generator uses their mean width.
  if (includeTiedEdgePoints) {
    for (const { reference } of [...selected]) {
      for (const member of getTiedEdgePointGroup(reference.contour, reference.point) ||
        []) {
        addEdgePoint(reference.contour.id, member.id, reference.side);
      }
    }
  }
  return selected;
}

function resolveRibbonEdgePointAddressAcrossLayers(
  referenceRibbonData,
  targetRibbonData,
  contourId,
  pointId,
  side
) {
  const reference = getRibbonEdgePointAddress(
    referenceRibbonData,
    contourId,
    pointId,
    side
  );
  if (!reference) {
    return null;
  }
  if (referenceRibbonData === targetRibbonData) {
    return reference;
  }
  const contour = targetRibbonData?.contours?.[reference.contourIndex];
  const point = contour?.points?.[reference.pointIndex];
  if (!contour || !point || point.type) {
    return null;
  }
  return getRibbonEdgePointAddress(targetRibbonData, contour.id, point.id, side);
}

function makeSyntheticRibbonPathInstance(ribbonData, selected) {
  const path = new VarPackedPath();
  const pointAddresses = new Map(); // absolute path point index -> { contourId, pointId }
  const selection = new Set();
  const selectedKeys = new Set(
    selected.map((item) => `${item.contourId}/${item.pointId}`)
  );
  let pointIndex = 0;
  for (const contour of ribbonData.contours) {
    path.appendUnpackedContour({
      points: contour.points.map((point) => ({
        x: point.x,
        y: point.y,
        ...(point.type ? { type: point.type } : {}),
        ...(point.smooth ? { smooth: true } : {}),
      })),
      isClosed: contour.closed,
    });
    for (const point of contour.points) {
      pointAddresses.set(pointIndex, { contourId: contour.id, pointId: point.id });
      if (selectedKeys.has(`${contour.id}/${point.id}`)) {
        selection.add(`point/${pointIndex}`);
      }
      pointIndex++;
    }
  }
  return {
    instance: { path, components: [], anchors: [], guidelines: [] },
    selection,
    pointAddresses,
  };
}

export function createEditableGeneratedPointTargetEntries(
  layerGlyph,
  selection,
  behaviorName,
  options = {}
) {
  const referenceRibbonData = options.referenceRibbonData || getRibbonData(layerGlyph);
  const bulbEntries = createBulbPointTargetEntries(
    layerGlyph,
    selection,
    behaviorName,
    { ...options, referenceRibbonData }
  );
  const edgePointSelection = new Set();
  for (const item of parseSelection([...selection]).editableGeneratedPoint || []) {
    if (isBulbSelectionItem(item)) continue;
    const { contourId, pointId, side } = parseEditableGeneratedPointKey(item);
    const address = getRibbonEdgePointAddress(
      referenceRibbonData,
      contourId,
      pointId,
      side
    );
    if (!address || isRibbonSideLocked(address.point, side, "slide")) continue;
    if (
      !findGeneratedPathAddress(
        referenceRibbonData,
        address.contour.id,
        address.point.id,
        side,
        "onCurve"
      )
    )
      continue;
    edgePointSelection.add(
      makeRibbonEdgePointKey(address.contour.id, address.point.id, side)
    );
  }
  if (!edgePointSelection.size) return bulbEntries;
  return [
    ...createRibbonEdgePointTargetEntries(
      layerGlyph,
      edgePointSelection,
      behaviorName,
      {
        ...options,
        referenceRibbonData,
      }
    ),
    ...bulbEntries,
  ];
}

export function createEditableGeneratedHandleTargetEntries(
  layerGlyph,
  selection,
  behaviorName,
  options = {}
) {
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData) return [];
  const referenceRibbonData = options.referenceRibbonData || ribbonData;
  const bulbEntries = createBulbHandleTargetEntries(
    layerGlyph,
    selection,
    behaviorName,
    { ...options, referenceRibbonData }
  );
  const selected = collectEditableGeneratedHandleSelectionForEditing(
    selection,
    referenceRibbonData,
    ribbonData
  );
  if (!selected.length) return bulbEntries;
  const originalLayerGlyph = {
    ...layerGlyph,
    path: layerGlyph.path.copy(),
    customData: structuredClone(layerGlyph.customData || {}),
  };
  const executors = selected.map((address) => ({
    reference: {
      contourId: address.reference.contour.id,
      pointId: address.reference.point.id,
      side: address.reference.side,
      role: address.reference.role,
    },
    executor: createEditableGeneratedHandleExecutorForEditing(
      address.target,
      behaviorName,
      originalLayerGlyph.path,
      ribbonData
    ),
  }));
  let rollbackChange = null;
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(delta) {
        const changes = makeEditRibbonChange(originalLayerGlyph, (working) => {
          for (const { reference, executor } of executors) {
            const target = resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
              ribbonData,
              working,
              reference.contourId,
              reference.pointId,
              reference.side,
              reference.role
            );
            if (target) executor.applyDelta(target, delta);
          }
        });
        rollbackChange = changes.rollbackChange;
        return changes.change;
      },
      makeChangeForTransformation() {
        return null;
      },
    },
    ...bulbEntries,
  ];
}

export function toggleEditableGeneratedHandleDetached(layerGlyph, selection) {
  const ribbonData = getRibbonData(layerGlyph);
  if (!ribbonData) return null;
  // Bulb handles belong to the cap and cannot be detached.
  const handles = (parseSelection([...selection]).editableGeneratedHandle || []).filter(
    (item) => !isBulbSelectionItem(item)
  );
  if (!handles.length) return null;
  const firstHandle = parseEditableGeneratedHandleKey(handles[0]);
  const current = resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
    ribbonData,
    ribbonData,
    firstHandle.contourId,
    firstHandle.pointId,
    firstHandle.side,
    firstHandle.role
  );
  if (!current) return null;
  const detached = !getRibbonHandleOffset(current.point, current.side, current.role)
    .detached;
  return editRibbon(layerGlyph, (working) => {
    for (const item of handles) {
      const { contourId, pointId, side, role } = parseEditableGeneratedHandleKey(item);
      const target = resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
        ribbonData,
        working,
        contourId,
        pointId,
        side,
        role
      );
      if (!target) continue;
      const offset = getRibbonHandleOffset(target.point, side, role);
      setRibbonHandleOffset(target.point, side, role, { ...offset, detached });
    }
  });
}

// Dropping a pin must not move anything: regenerate without the pin and bake each handle's movement into its offset. Measurement only.
function makeGeneratedHandlePinBakeForEditing(address, originalPath, ribbonData) {
  if (!originalPath || !ribbonData) {
    return null;
  }
  const segment = getRibbonSegmentHandles(address.contour, address.point, address.role);
  if (!segment || getRibbonSegmentCurvature(segment.owner, address.side) === null) {
    return null;
  }
  const unpinned = structuredClone(ribbonData);
  const unpinnedOwner = unpinned.contours
    ?.find((contour) => contour?.id === address.contour.id)
    ?.points?.find((point) => point?.id === segment.owner.id);
  if (!unpinnedOwner) {
    return null;
  }
  setRibbonSegmentCurvature(unpinnedOwner, address.side, null);
  const generated = generateFromRibbon(unpinned);
  const bakes = [];
  for (const handle of segment.handles) {
    const pinnedPosition = getGeneratedPathPositionForEditing(
      ribbonData,
      originalPath,
      address.contour.id,
      handle.point.id,
      address.side,
      handle.role
    );
    const unpinnedPosition = getGeneratedOutlinePositionForEditing(
      generated,
      address.contour.id,
      handle.point.id,
      address.side,
      handle.role
    );
    if (!pinnedPosition || !unpinnedPosition) {
      // Both ends or neither.
      return null;
    }
    bakes.push({
      pointId: handle.point.id,
      role: handle.role,
      offset: {
        x: pinnedPosition.x - unpinnedPosition.x,
        y: pinnedPosition.y - unpinnedPosition.y,
      },
    });
  }
  // The dragged handle's bake goes to the branch writing its offset; others are written directly.
  const isDragged = (bake) =>
    bake.pointId === address.point.id && bake.role === address.role;
  return {
    contourId: address.contour.id,
    side: address.side,
    dragged: bakes.find(isDragged)?.offset || null,
    others: bakes.filter((bake) => !isDragged(bake)),
  };
}

function getGeneratedPathPositionForEditing(
  ribbonData,
  path,
  contourId,
  pointId,
  side,
  role
) {
  const pathAddress = findGeneratedPathAddress(
    ribbonData,
    contourId,
    pointId,
    side,
    role
  );
  if (!pathAddress) {
    return null;
  }
  try {
    return path.getPoint(
      path.getAbsolutePointIndex(
        pathAddress.pathContourIndex,
        pathAddress.contourPointIndex
      )
    );
  } catch {
    return null;
  }
}

function getGeneratedOutlinePositionForEditing(
  generated,
  contourId,
  pointId,
  side,
  role
) {
  const entryIndex = (generated?.provenance || []).findIndex(
    (entry) => entry?.ribbonContourId === contourId
  );
  if (entryIndex < 0) {
    return null;
  }
  const pointMap = generated.provenance[entryIndex].pointMap || [];
  const contourPointIndex = pointMap.findIndex(
    (provenance) =>
      provenance?.ribbonPointId === pointId &&
      provenance.side === side &&
      provenance.role === role
  );
  if (contourPointIndex < 0) {
    return null;
  }
  return generated.contours?.[entryIndex]?.points?.[contourPointIndex] || null;
}

function publishedAuthoredAxis(ribbonData, contourId, pointId, side, role) {
  const generated = (ribbonData?.generated || []).find(
    (entry) => entry?.ribbonContourId === contourId
  );
  const axis = generated?.pointMap?.find(
    (provenance) =>
      provenance?.ribbonPointId === pointId &&
      provenance.side === side &&
      provenance.role === role
  )?.authoredAxis;
  return axis && Number.isFinite(axis.x) && Number.isFinite(axis.y) ? axis : null;
}

// Adds baked offsets on the per-frame working copy, so it is idempotent.
function applyGeneratedHandlePinBakeForEditing(
  contour,
  pinBake,
  { round = Math.round }
) {
  if (!contour || contour.id !== pinBake.contourId) {
    return;
  }
  for (const bake of pinBake.others) {
    const point = (contour.points || []).find((item) => item?.id === bake.pointId);
    if (!point) {
      continue;
    }
    const offset = getRibbonHandleOffset(point, pinBake.side, bake.role);
    if (offset.detached) {
      // Detached handles never saw the pin.
      continue;
    }
    setRibbonHandleOffset(point, pinBake.side, bake.role, {
      ...offset,
      x: round(offset.x + bake.offset.x),
      y: round(offset.y + bake.offset.y),
    });
  }
}

function createEditableGeneratedHandleExecutorForEditing(
  address,
  behaviorName,
  originalPath = null,
  ribbonData = null
) {
  const pinBake = makeGeneratedHandlePinBakeForEditing(
    address,
    originalPath,
    ribbonData
  );
  const storedOffset = restatedHandleOffsetForEditing(
    ribbonData,
    address,
    getRibbonHandleOffset(address.point, address.side, address.role)
  );
  const draggedBake = storedOffset.detached ? null : pinBake?.dragged;
  const originalOffset = draggedBake
    ? {
        ...storedOffset,
        x: storedOffset.x + draggedBake.x,
        y: storedOffset.y + draggedBake.y,
      }
    : storedOffset;
  const equalize =
    behaviorName?.startsWith("equalize") === true ||
    behaviorName === "alternate" ||
    behaviorName === "alternate-constrain";
  const equalizeGeometry =
    equalize && originalPath && ribbonData
      ? makeEditableGeneratedHandleEqualizeGeometryForEditing(
          address,
          originalPath,
          ribbonData,
          draggedBake
        )
      : null;
  if (behaviorName === GENERATED_HANDLE_TURN_BEHAVIOR_NAME) {
    return createEditableGeneratedHandleTurnExecutor(address, originalPath, ribbonData);
  }
  return {
    applyDelta(target, delta, { round = Math.round } = {}) {
      if (pinBake) {
        applyGeneratedHandlePinBakeForEditing(target.contour, pinBake, { round });
      }
      clearRibbonSegmentCurvatureForHandle(
        target.contour,
        target.point,
        target.side,
        target.role
      );
      if (equalize && equalizeGeometry) {
        equalizeEditableGeneratedHandleOffsets(
          target.point,
          target.side,
          target.role,
          delta,
          equalizeGeometry,
          { round }
        );
        return;
      }
      setRibbonHandleOffset(
        target.point,
        target.side,
        target.role,
        makeEditableGeneratedHandleOffsetForEditing(
          originalOffset,
          address.direction,
          delta,
          round
        )
      );
    },
  };
}

// Shift+Z turns a generated handle at a corner or terminal (smooth handles share a line), by half the swept angle for precision.
export const GENERATED_HANDLE_TURN_BEHAVIOR_NAME = "generated-handle-turn";
const GENERATED_HANDLE_TURN_SPEED = 0.5;

function createEditableGeneratedHandleTurnExecutor(address, originalPath, ribbonData) {
  const noop = { applyDelta() {} };
  if (address.point.smooth || !originalPath || !ribbonData) {
    return noop;
  }
  const positionOf = (role) => {
    const pathAddress = findGeneratedPathAddress(
      ribbonData,
      address.contour.id,
      address.point.id,
      address.side,
      role
    );
    if (!pathAddress) return null;
    try {
      return originalPath.getPoint(
        originalPath.getAbsolutePointIndex(
          pathAddress.pathContourIndex,
          pathAddress.contourPointIndex
        )
      );
    } catch {
      return null;
    }
  };
  const onCurve = positionOf("onCurve");
  const handle = positionOf(address.role);
  if (!onCurve || !handle || (onCurve.x === handle.x && onCurve.y === handle.y)) {
    return noop;
  }
  const startTurn = getRibbonHandleOffset(
    address.point,
    address.side,
    address.role
  ).turn;
  // Construction direction before rounding, so snapped angles land exactly.
  const axis = generatedHandleConstructionAxis(ribbonData, address);
  const cursorStart = Math.atan2(handle.y - onCurve.y, handle.x - onCurve.x);
  const startAngle = axis ? Math.atan2(axis.y, axis.x) : cursorStart;
  // Angle-only vs angle-and-length is read once per drag and stored on the handle.
  const keepsLength =
    applicationSettingsController.model.ribbonHandTurnKeepsLength === true;
  // Unwrapped against the previous frame, so circling the on-curve keeps turning.
  let lastSwept = 0;
  return {
    applyDelta(target, delta) {
      const cursor = { x: handle.x + delta.x, y: handle.y + delta.y };
      let swept = Math.atan2(cursor.y - onCurve.y, cursor.x - onCurve.x) - cursorStart;
      swept += 2 * Math.PI * Math.round((lastSwept - swept) / (2 * Math.PI));
      lastSwept = swept;
      const aimed = snapHandleAngle(startAngle + swept * GENERATED_HANDLE_TURN_SPEED);
      const degrees = startTurn + ((aimed - startAngle) * 180) / Math.PI;
      setRibbonHandleTurn(
        target.point,
        target.side,
        target.role,
        Math.round(degrees * 1000) / 1000,
        { keepsLength }
      );
    },
  };
}

export function generatedHandleConstructionAxis(ribbonData, address) {
  const generated = (ribbonData?.generated || []).find(
    (entry) => entry?.ribbonContourId === address.contour.id
  );
  const axis = generated?.pointMap?.find(
    (provenance) =>
      provenance?.ribbonPointId === address.point.id &&
      provenance.side === address.side &&
      provenance.role === address.role
  )?.constructionAxis;
  return axis && Number.isFinite(axis.x) && Number.isFinite(axis.y) ? axis : null;
}

// Stored offsets are requests the ceiling may refuse; drags start from the granted (on-screen) part. Detached handles have no ceiling.
function restatedHandleOffsetForEditing(ribbonData, address, storedOffset) {
  if (storedOffset.detached) {
    return storedOffset;
  }
  const generated = (ribbonData?.generated || []).find(
    (entry) => entry?.ribbonContourId === address.contour.id
  );
  const honored = generated?.pointMap?.find(
    (provenance) =>
      provenance?.ribbonPointId === address.point.id &&
      provenance.side === address.side &&
      provenance.role === address.role
  )?.honoredAdjustment;
  if (!honored || !Number.isFinite(honored.x) || !Number.isFinite(honored.y)) {
    return storedOffset;
  }
  return { ...storedOffset, x: Math.round(honored.x), y: Math.round(honored.y) };
}

function makeEditableGeneratedHandleOffsetForEditing(
  originalOffset,
  direction,
  delta,
  round = Math.round
) {
  if (originalOffset.detached)
    return {
      x: round(originalOffset.x + delta.x),
      y: round(originalOffset.y + delta.y),
      detached: true,
    };
  const projectedDelta = dotVector(delta, direction);
  const offsetDelta = mulVectorScalar(direction, projectedDelta);
  return {
    x: round(originalOffset.x + offsetDelta.x),
    y: round(originalOffset.y + offsetDelta.y),
    detached: false,
  };
}

function makeEditableGeneratedHandleEqualizeGeometryForEditing(
  address,
  originalPath,
  ribbonData,
  draggedBake = null
) {
  const oppositeRole = address.role === "in" ? "out" : "in";
  const positions = {};
  for (const role of [address.role, oppositeRole, "onCurve"]) {
    const pathAddress = findGeneratedPathAddress(
      ribbonData,
      address.contour.id,
      address.point.id,
      address.side,
      role
    );
    if (!pathAddress) return null;
    try {
      const pointIndex = originalPath.getAbsolutePointIndex(
        pathAddress.pathContourIndex,
        pathAddress.contourPointIndex
      );
      positions[role] = originalPath.getPoint(pointIndex);
    } catch {
      return null;
    }
  }
  const draggedOffset = getRibbonHandleOffset(
    address.point,
    address.side,
    address.role
  );
  const oppositeOffset = getRibbonHandleOffset(
    address.point,
    address.side,
    oppositeRole
  );
  const edgePointPos = positions.onCurve;
  const baseFor = (position, offset) =>
    offset.detached
      ? edgePointPos
      : { x: position.x - offset.x, y: position.y - offset.y };
  // The post-clear handle position the offsets are relative to.
  const unpinBase = (base) =>
    draggedBake ? { x: base.x - draggedBake.x, y: base.y - draggedBake.y } : base;
  return {
    edgePointPos,
    draggedPos: positions[address.role],
    oppositePos: positions[oppositeRole],
    draggedBase: unpinBase(baseFor(positions[address.role], draggedOffset)),
    oppositeBase: baseFor(positions[oppositeRole], oppositeOffset),
    draggedDirection: address.direction,
    draggedDetached: draggedOffset.detached === true,
    oppositeDetached: oppositeOffset.detached === true,
  };
}

function collectEditableGeneratedHandleSelectionForEditing(
  selection,
  referenceRibbonData,
  targetRibbonData
) {
  const selected = [];
  for (const item of parseSelection([...selection]).editableGeneratedHandle || []) {
    if (isBulbSelectionItem(item)) continue;
    const { contourId, pointId, side, role } = parseEditableGeneratedHandleKey(item);
    const reference = resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
      referenceRibbonData,
      referenceRibbonData,
      contourId,
      pointId,
      side,
      role
    );
    const target = resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
      referenceRibbonData,
      targetRibbonData,
      contourId,
      pointId,
      side,
      role
    );
    if (!reference || !target) continue;
    if (
      !findGeneratedPathAddress(
        referenceRibbonData,
        reference.contour.id,
        reference.point.id,
        side,
        role
      )
    )
      continue;
    selected.push({ reference, target });
  }
  return selected;
}

function resolveEditableGeneratedHandleAddressAcrossLayersForEditing(
  referenceRibbonData,
  targetRibbonData,
  contourId,
  pointId,
  side,
  role
) {
  if (side !== "left" && side !== "right")
    throw new Error(`invalid editable generated side: ${side}`);
  if (role !== "in" && role !== "out")
    throw new Error(`invalid editable generated handle role: ${role}`);
  const reference = getRibbonEdgePointAddress(
    referenceRibbonData,
    contourId,
    pointId,
    side
  );
  if (!reference || isRibbonSideLocked(reference.point, side, "handles")) return null;
  const contour = targetRibbonData?.contours?.[reference.contourIndex];
  const point = contour?.points?.[reference.pointIndex];
  if (!contour || !point || point.type || isRibbonSideLocked(point, side, "handles"))
    return null;
  const direction =
    publishedAuthoredAxis(referenceRibbonData, contourId, pointId, side, role) ??
    getRibbonHandleDirectionForPoint(contour, reference.pointIndex, role);
  if (!direction) return null;
  return {
    contour,
    contourIndex: reference.contourIndex,
    point,
    pointIndex: reference.pointIndex,
    side,
    role,
    direction,
  };
}
