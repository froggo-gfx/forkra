import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import { applyChange } from "@fontra/core/changes.js";
import { applyTensionAwareEdit } from "@fontra/core/tension-aware-edit.js";
import { parseSelection } from "@fontra/core/utils.ts";
import { EditBehaviorFactory } from "./edit-behavior.js";

export const TENSION_AWARE_BEHAVIOR_NAME = "tension-aware";
export const RIBBON_TENSION_AWARE_BEHAVIOR_NAME = "ribbon-tension-aware";
export const POWER_TENSION_AWARE_BEHAVIOR_NAME = "power-tension-aware";
export const RIBBON_POWER_TENSION_AWARE_BEHAVIOR_NAME = "ribbon-power-tension-aware";

// Alt with X or C adds the tension point slide; a separate name, since only name changes rebuild entries.
const PROPORTIONAL_SUFFIX = "-proportional";

const PATH_TENSION_AWARE_NAMES = [
  TENSION_AWARE_BEHAVIOR_NAME,
  POWER_TENSION_AWARE_BEHAVIOR_NAME,
];
const RIBBON_TENSION_AWARE_NAMES = [
  RIBBON_TENSION_AWARE_BEHAVIOR_NAME,
  RIBBON_POWER_TENSION_AWARE_BEHAVIOR_NAME,
];

export const TENSION_AWARE_DRAG_BEHAVIOR_NAMES = {
  path: PATH_TENSION_AWARE_NAMES.flatMap((name) => [name, name + PROPORTIONAL_SUFFIX]),
  ribbon: RIBBON_TENSION_AWARE_NAMES.flatMap((name) => [
    name,
    name + PROPORTIONAL_SUFFIX,
  ]),
};

export function isPathTensionAwareBehaviorName(name) {
  return TENSION_AWARE_DRAG_BEHAVIOR_NAMES.path.includes(name);
}

export function isRibbonTensionAwareBehaviorName(name) {
  return TENSION_AWARE_DRAG_BEHAVIOR_NAMES.ribbon.includes(name);
}

function readTensionAwareBehaviorName(name) {
  const proportional = !!name?.endsWith(PROPORTIONAL_SUFFIX);
  const base = proportional ? name.slice(0, -PROPORTIONAL_SUFFIX.length) : name;
  return {
    power:
      base === POWER_TENSION_AWARE_BEHAVIOR_NAME ||
      base === RIBBON_POWER_TENSION_AWARE_BEHAVIOR_NAME,
    proportional,
  };
}

// X corrects tension on any geometry, C also carries extremes along the locked axis, Alt adds the slide. Returns the behavior name or null.
export function getTensionAwareBehaviorName(modifiers, targetKinds, event = null) {
  const power = !!modifiers?.powerTensionAwareMode;
  if (!modifiers?.tensionAwareMode && !power) return null;
  // Edge point drags are width edits; X does not apply.
  if (targetKinds?.has("ribbonEdgePoint")) return null;
  const suffix = event?.altKey ? PROPORTIONAL_SUFFIX : "";
  if (targetKinds?.has("ribbonPoint")) {
    return (
      (power
        ? RIBBON_POWER_TENSION_AWARE_BEHAVIOR_NAME
        : RIBBON_TENSION_AWARE_BEHAVIOR_NAME) + suffix
    );
  }
  return (
    (power ? POWER_TENSION_AWARE_BEHAVIOR_NAME : TENSION_AWARE_BEHAVIOR_NAME) + suffix
  );
}

// Corrects one contour for one frame in place; `after` is the ordinary result for the locked delta.
export function correctTensionAwareDragContour(
  before,
  after,
  closed,
  movedIndices,
  delta,
  behaviorName
) {
  const { power, proportional } = readTensionAwareBehaviorName(behaviorName);
  const settings = applicationSettingsController.model;
  const slideOptions = proportional
    ? {
        slide: true,
        axis: axisForDelta(delta),
        slideBothTensionPoints: !!settings.slideBothTensionPoints,
      }
    : { slide: false };
  if (!power) {
    applyTensionAwareEdit(before, after, closed, slideOptions);
    return;
  }
  // Run first, then one correction; correcting before the run would round every handle twice.
  applyPowerAxisScale(before, after, closed, movedIndices, delta);
  applyTensionAwareEdit(before, after, closed, slideOptions);
}

const POWER_EPSILON = 1e-9;

function axisForDelta(delta) {
  return Math.abs(delta.x) >= Math.abs(delta.y) ? "x" : "y";
}

// On-curve indices in contour order: walking along the axis would pair points across the counter on closed shapes.
function onCurvePointIndices(points) {
  const indices = [];
  points.forEach((point, index) => {
    if (!point.type) indices.push(index);
  });
  return indices;
}

// About two degrees: drawn and interpolated extremes miss the axis slightly.
const POWER_SQUARE_TOLERANCE = 0.035;

function wrapContourIndex(index, length, closed) {
  if (index >= 0 && index < length) return index;
  return closed ? ((index % length) + length) % length : null;
}

// Eligible: on-curves whose handles are square across the axis (smooth flag not required). Wraps.
function isEligiblePowerPoint(points, index, axis, closed) {
  const point = points[index];
  if (!point || point.type) return false;
  const crossAxis = axis === "x" ? "y" : "x";
  const controls = [index - 1, index + 1]
    .map((neighbourIndex) => {
      const wrapped = wrapContourIndex(neighbourIndex, points.length, closed);
      return wrapped === null ? null : points[wrapped];
    })
    .filter((neighbour) => neighbour?.type);
  if (!controls.length) return false;
  return controls.every((control) => {
    const length = Math.hypot(control.x - point.x, control.y - point.y);
    return (
      length > POWER_EPSILON &&
      Math.abs(control[crossAxis] - point[crossAxis]) <= length * POWER_SQUARE_TOLERANCE
    );
  });
}

// Walks away from the moved body collecting extremes, stopping at the first ineligible point (the anchor) or where the contour turns back.
// Reaching the body again means no fixed end.
function collectPowerRun(
  points,
  order,
  edgeOrdinal,
  step,
  axis,
  closed,
  movedOrdinals
) {
  const pivot = points[order[edgeOrdinal]][axis];
  const run = [];
  let reach = 0;
  for (let n = 1; n <= order.length; n++) {
    let ordinal = edgeOrdinal + n * step;
    if (closed) {
      ordinal = ((ordinal % order.length) + order.length) % order.length;
      if (ordinal === edgeOrdinal) break;
    } else if (ordinal < 0 || ordinal >= order.length) {
      break;
    }
    if (movedOrdinals.has(ordinal)) return null;
    const index = order[ordinal];
    const distance = Math.abs(points[index][axis] - pivot);
    if (distance <= reach + POWER_EPSILON) {
      const anchor = run.pop();
      return anchor === undefined ? null : { run, anchor };
    }
    if (!isEligiblePowerPoint(points, index, axis, closed)) {
      return { run, anchor: index };
    }
    run.push(index);
    reach = distance;
  }
  return null;
}

// C: carries the extremes from each edge of the moved body to the next fixed landmark, keeping the stretch proportional. Writes only the locked axis.
export function applyPowerAxisScale(before, after, closed, movedIndices, delta) {
  if (!movedIndices?.size) return;
  const axis = axisForDelta(delta);
  const amount = delta[axis];
  if (!amount) return;
  const order = onCurvePointIndices(before);
  const movedOrdinals = new Set();
  order.forEach((index, ordinal) => {
    if (movedIndices.has(index)) movedOrdinals.add(ordinal);
  });
  if (!movedOrdinals.size || movedOrdinals.size === order.length) return;
  for (const edgeOrdinal of movedOrdinals) {
    // The dragged point takes the drag even if ineligible; points beyond scale between it and their anchor.
    const edgeIndex = order[edgeOrdinal];
    const pivot = before[edgeIndex][axis];
    for (const step of [-1, 1]) {
      const collected = collectPowerRun(
        before,
        order,
        edgeOrdinal,
        step,
        axis,
        closed,
        movedOrdinals
      );
      if (!collected?.run.length) continue;
      const span = before[collected.anchor][axis] - pivot;
      if (Math.abs(span) < POWER_EPSILON) continue;
      // The anchor holds, the moved edge follows; remap the run onto its new span.
      const factor = (span - amount) / span;
      for (const index of collected.run) {
        const scaled = Math.round(
          pivot + amount + (before[index][axis] - pivot) * factor
        );
        // From the current position, so mixed-axis handles stay on their line.
        const shift = scaled - after[index][axis];
        after[index] = { ...after[index], [axis]: scaled };
        // Handles travel with their point; one left behind and passing its point flips the segment.
        for (const neighbourIndex of [index - 1, index + 1]) {
          const handleIndex = wrapContourIndex(neighbourIndex, before.length, closed);
          if (handleIndex === null || !before[handleIndex]?.type) continue;
          after[handleIndex] = {
            ...after[handleIndex],
            [axis]: after[handleIndex][axis] + shift,
          };
        }
      }
    }
  }
}

// One entry for the path: each frame reruns the ordinary edit on a pre-drag copy and corrects it.
export function createTensionAwareTargetEntries(
  layerGlyph,
  selection,
  behaviorName,
  { isGeneratedContour = null, scalingEditBehavior = false } = {}
) {
  const { point: pointSelection } = parseSelection(selection || new Set());
  if (!pointSelection?.length || !layerGlyph?.path) return [];

  const originalPath = layerGlyph.path.copy();
  // Must match the factory's flag.
  const baseFactory = new EditBehaviorFactory(
    { ...layerGlyph, path: originalPath },
    selection,
    scalingEditBehavior
  );
  const baseBehavior = baseFactory.getBehavior("default");

  const movedByContour = new Map();
  for (const pointIndex of pointSelection) {
    const [contourIndex, contourPointIndex] =
      originalPath.getContourAndPointIndex(pointIndex);
    if (!movedByContour.has(contourIndex)) {
      movedByContour.set(contourIndex, new Set());
    }
    movedByContour.get(contourIndex).add(contourPointIndex);
  }

  let rollbackChange = null;
  const lockDeltaToAxis = makeAxisLock();
  const touched = new Set();
  return [
    {
      get rollbackChange() {
        return rollbackChange;
      },
      makeChangeForDelta(rawDelta) {
        // X states an axis: the larger component wins. Latched once past the dead zone.
        const delta = lockDeltaToAxis(rawDelta);
        // The match tree's raw result, without the lock.
        const written = { ...layerGlyph, path: originalPath.copy() };
        applyChange(written, baseBehavior.makeChangeForDelta(rawDelta));
        const scratch = { ...layerGlyph, path: originalPath.copy() };
        const changes = recordChanges(scratch, (layerGlyphProxy) => {
          const moved = { ...layerGlyph, path: originalPath.copy() };
          applyChange(moved, baseBehavior.makeChangeForDelta(delta));
          for (
            let contourIndex = 0;
            contourIndex < moved.path.numContours;
            contourIndex++
          ) {
            if (isGeneratedContour?.(contourIndex)) continue;
            const before = originalPath.getUnpackedContour(contourIndex);
            const after = moved.path.getUnpackedContour(contourIndex);
            const uncorrected = written.path.getUnpackedContour(contourIndex).points;
            correctTensionAwareDragContour(
              before.points,
              after.points,
              after.isClosed,
              movedByContour.get(contourIndex),
              delta,
              behaviorName
            );
            const startIndex = moved.path.getAbsolutePointIndex(contourIndex, 0);
            for (let i = 0; i < after.points.length; i++) {
              const point = after.points[i];
              const absoluteIndex = startIndex + i;
              // Write where this differs from the match tree; once written, a point is written every frame, or stale values remain.
              if (
                !touched.has(absoluteIndex) &&
                point.x === uncorrected[i].x &&
                point.y === uncorrected[i].y
              ) {
                continue;
              }
              touched.add(absoluteIndex);
              layerGlyphProxy.path.setPointPosition(absoluteIndex, point.x, point.y);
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

// A single-point drag latches its axis past the dead zone (two units).
const AXIS_LOCK_DEADZONE = 2;

export function makeAxisLock() {
  let axis = null;
  return (rawDelta) => {
    const leading = Math.abs(rawDelta.x) >= Math.abs(rawDelta.y) ? "x" : "y";
    if (
      !axis &&
      Math.max(Math.abs(rawDelta.x), Math.abs(rawDelta.y)) >= AXIS_LOCK_DEADZONE
    ) {
      axis = leading;
    }
    return (axis || leading) === "x"
      ? { x: rawDelta.x, y: 0 }
      : { x: 0, y: rawDelta.y };
  };
}
