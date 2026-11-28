import { applicationSettingsController } from "@fontra/core/application-settings.js";
import {
  buildGeneratedTunniSegments,
  buildRibbonTunniSegments,
  calculateGeneratedOnCurveGizmoPoint,
  calculateRibbonTrueTunniPoint,
  calculateRibbonTunniPoint,
  getGeneratedPathContourIndices,
  segmentToTunniPoints,
} from "@fontra/core/ribbon-model.js";
import {
  calculateCurvatureGizmoPoint,
  calculateTunniPoint,
} from "@fontra/core/tunni-calculations.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { distance } from "@fontra/core/vector.js";
import { GIZMO_TUNING, GIZMO_TUNING_DEFAULTS, GizmoReveal } from "./gizmo.js";

// Tunni gizmos on all three curve kinds: switches, positions, reveal timing. An off switch disables both drawing and function.

export const TUNNI_SETTINGS = {
  basicCurvature: "fontra.tunni.curvature",
  basicOnCurve: "fontra.tunni.on-curve",
  basicLabels: "fontra.tunni.labels",
  ribbonCurvature: "fontra.ribbon.tunni-curvature",
  ribbonOnCurve: "fontra.ribbon.tunni-on-curve",
  ribbonLabels: "fontra.ribbon.tunni-labels",
  // On: gizmos edit generated outlines and their points cannot be dragged; off: the reverse.
  generatedMode: "fontra.ribbon.generated-tunni",
  generatedCurvature: "fontra.ribbon.generated-curvature",
  generatedOnCurve: "fontra.ribbon.generated-on-curve",
  generatedLabels: "fontra.ribbon.generated-curvature-labels",
};

// The curvature switch is the main toggle; on-curve gizmos and labels need it.
export const TUNNI_KINDS = {
  basic: {
    curvature: TUNNI_SETTINGS.basicCurvature,
    onCurve: TUNNI_SETTINGS.basicOnCurve,
    labels: TUNNI_SETTINGS.basicLabels,
  },
  ribbon: {
    curvature: TUNNI_SETTINGS.ribbonCurvature,
    onCurve: TUNNI_SETTINGS.ribbonOnCurve,
    labels: TUNNI_SETTINGS.ribbonLabels,
  },
  generated: {
    curvature: TUNNI_SETTINGS.generatedCurvature,
    onCurve: TUNNI_SETTINGS.generatedOnCurve,
    labels: TUNNI_SETTINGS.generatedLabels,
  },
};

// Whether a control ("curvature", "onCurve", "labels") is live; generated ones need gizmo mode.
export function isTunniControlLive(settingsModel, kind, control) {
  const keys = TUNNI_KINDS[kind];
  const on = (key) => settingsModel?.[key] === true;
  const main =
    on(keys.curvature) &&
    (kind !== "generated" ||
      (on(TUNNI_SETTINGS.generatedMode) &&
        applicationSettingsController.model.ribbonShowGeneratedGeometry !== false));
  return control === "curvature" ? main : main && on(keys[control]);
}

export function isTunniOnCurveType(type) {
  return type === "on-curve" || type === "true-tunni" || type === "generated-on-curve";
}

// Leaving gizmo mode turns gizmos off; entering it restores the curvature gizmo.
export function coupleGeneratedGizmoSettings(settings) {
  const { generatedMode, generatedCurvature, generatedOnCurve } = TUNNI_SETTINGS;
  // Listeners read the current value, so a stale notice cannot undo a newer switch.
  settings.addKeyListener(generatedMode, () => {
    if (settings.model[generatedMode] === true) {
      settings.model[generatedCurvature] = true;
    } else {
      settings.model[generatedCurvature] = false;
      settings.model[generatedOnCurve] = false;
    }
  });
  settings.addKeyListener([generatedCurvature, generatedOnCurve], (event) => {
    if (settings.model[event.key] === true && settings.model[generatedMode] !== true) {
      settings.model[generatedMode] = true;
    }
  });
}

// Labels follow their gizmo unless "Always show labels" is on.
export function tunniLabelAlpha(model, key) {
  return applicationSettingsController.model.tunniLabelsAlwaysVisible
    ? 1
    : (model.gizmoReveal?.alpha(key) ?? 0);
}

export function tunniGizmoKey(kind, type, id) {
  return `${kind}:${type}:${id}`;
}

// Segment ids start with the contour, so a gizmo key names its contour.
export function tunniGizmoContourKey(key) {
  const [kind, , id] = key.split(":");
  return `${kind}:${id.split("/")[0]}`;
}

function isOnCurveGizmoKey(key) {
  return key.split(":")[1] === "on-curve";
}

export function* iterBasicTunniSegments(path, ribbonData) {
  if (!path) {
    return;
  }
  const generated = getGeneratedPathContourIndices(ribbonData);
  const isCubicControl = (index) =>
    (path.pointTypes[index] & VarPackedPath.POINT_TYPE_MASK) ===
    VarPackedPath.OFF_CURVE_CUBIC;
  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    if (generated.has(contourIndex)) {
      continue;
    }
    for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
      if (
        segment.points.length === 4 &&
        isCubicControl(segment.parentPointIndices[1]) &&
        isCubicControl(segment.parentPointIndices[2])
      ) {
        yield {
          contourIndex,
          segment,
          id: `${contourIndex}/${segment.parentPointIndices[0]}`,
        };
      }
    }
  }
}

export function ribbonTunniSegmentId(contour, segment) {
  return `${contour.id}/${segment.startPointId}`;
}

export function generatedTunniSegmentId(segment) {
  return `${segment.pathContourIndex}/${segment.segmentIndex}`;
}

export function tunniCurvatureSegmentPoints(key, { path, ribbonData }) {
  const [kind, , id] = key.split(":");
  if (kind === "basic") {
    for (const segment of iterBasicTunniSegments(path, ribbonData)) {
      if (segment.id === id) {
        return segment.segment.points;
      }
    }
    return null;
  }
  if (kind === "ribbon") {
    for (const contour of ribbonData?.contours || []) {
      for (const segment of buildRibbonTunniSegments(contour)) {
        if (ribbonTunniSegmentId(contour, segment) === id) {
          return segmentToTunniPoints(segment);
        }
      }
    }
    return null;
  }
  if (kind === "generated" && ribbonData?.generated?.length) {
    const segment = buildGeneratedTunniSegments(ribbonData, path).find(
      (candidate) => generatedTunniSegmentId(candidate) === id
    );
    return segment?.points ?? null;
  }
  return null;
}

// Nearest live gizmo within `radius` of `point` (glyph coordinates), or null, with the hit its drag handler takes.
export function findTunniGizmo(point, radius, { path, ribbonData, settingsModel }) {
  let best = null;
  const consider = (key, gizmoPoint, hit) => {
    if (!gizmoPoint) {
      return;
    }
    const gap = distance(point, gizmoPoint);
    if (gap <= radius && (!best || gap < best.distance)) {
      best = { key, distance: gap, gizmoPoint, ...hit };
    }
  };

  const basicCurvature = isTunniControlLive(settingsModel, "basic", "curvature");
  const basicOnCurve = isTunniControlLive(settingsModel, "basic", "onCurve");
  if (basicCurvature || basicOnCurve) {
    for (const { segment, id } of iterBasicTunniSegments(path, ribbonData)) {
      const hit = { kind: "basic", segment };
      if (basicCurvature) {
        consider(
          tunniGizmoKey("basic", "curvature", id),
          calculateCurvatureGizmoPoint(segment.points),
          { ...hit, type: "curvature" }
        );
      }
      if (basicOnCurve) {
        consider(
          tunniGizmoKey("basic", "on-curve", id),
          calculateTunniPoint(segment.points),
          { ...hit, type: "on-curve" }
        );
      }
    }
  }

  const ribbonCurvature = isTunniControlLive(settingsModel, "ribbon", "curvature");
  const ribbonOnCurve = isTunniControlLive(settingsModel, "ribbon", "onCurve");
  if (ribbonCurvature || ribbonOnCurve) {
    (ribbonData?.contours || []).forEach((contour, contourIndex) => {
      for (const segment of buildRibbonTunniSegments(contour)) {
        if (segment.controlPoints.length !== 2) {
          continue;
        }
        const id = ribbonTunniSegmentId(contour, segment);
        const hit = {
          kind: "ribbon",
          contourId: contour.id,
          contourIndex,
          segmentIndex: segment.segmentIndex,
          segment,
        };
        if (ribbonCurvature) {
          consider(
            tunniGizmoKey("ribbon", "curvature", id),
            calculateRibbonTunniPoint(segment),
            { ...hit, type: "tunni" }
          );
        }
        if (ribbonOnCurve) {
          consider(
            tunniGizmoKey("ribbon", "on-curve", id),
            calculateRibbonTrueTunniPoint(segment),
            { ...hit, type: "true-tunni" }
          );
        }
      }
    });
  }

  const generatedCurvature = isTunniControlLive(
    settingsModel,
    "generated",
    "curvature"
  );
  const generatedOnCurve = isTunniControlLive(settingsModel, "generated", "onCurve");
  if ((generatedCurvature || generatedOnCurve) && ribbonData?.generated?.length) {
    for (const segment of buildGeneratedTunniSegments(ribbonData, path)) {
      const id = generatedTunniSegmentId(segment);
      if (generatedCurvature && !segment.handlesLocked) {
        consider(
          tunniGizmoKey("generated", "curvature", id),
          calculateCurvatureGizmoPoint(segment.points),
          { kind: "generated", type: "generated-curvature", segment }
        );
      }
      if (generatedOnCurve && segment.onCurveMovable?.some(Boolean)) {
        consider(
          tunniGizmoKey("generated", "on-curve", id),
          calculateGeneratedOnCurveGizmoPoint(segment),
          { kind: "generated", type: "generated-on-curve", segment }
        );
      }
    }
  }

  return best;
}

export const TUNNI_GIZMO_TUNING_DEFAULTS = {
  ...GIZMO_TUNING_DEFAULTS,
  onCurveRevealDelay: 450,
  onCurveHideDelay: 600,
  onCurveFadeDuration: 400,
};
export const TUNNI_GIZMO_TUNING = Object.assign(
  GIZMO_TUNING,
  TUNNI_GIZMO_TUNING_DEFAULTS
);

// On-curve gizmos reveal per contour on slower timings: hovering any segment shows all of that contour's.
export class TunniGizmoReveal extends GizmoReveal {
  constructor(requestUpdate) {
    super(requestUpdate);
    this._armedContour = null;
    this._pendingContour = null;
    this._contourTimer = null;
    this._contourHoveredThisPass = false;
  }

  beginHoverPass() {
    super.beginHoverPass();
    this._contourHoveredThisPass = false;
  }

  endHoverPass() {
    super.endHoverPass();
    if (!this._contourHoveredThisPass) {
      this.hoverContour(null);
    }
  }

  hoverContour(contourKey) {
    this._contourHoveredThisPass = true;
    if (contourKey === this._armedContour) {
      this._cancelPendingContour();
      return;
    }
    if (contourKey && contourKey === this._pendingContour) {
      return;
    }
    this._cancelPendingContour();
    if (this._armedContour) {
      this._tweenTo("contour", this._armedContour, 0, true);
      this._armedContour = null;
    }
    if (contourKey) {
      this._pendingContour = contourKey;
      this._contourTimer = setTimeout(() => {
        this._pendingContour = null;
        this._contourTimer = null;
        this._armedContour = contourKey;
        this._tweenTo("contour", contourKey, 1, true);
      }, TUNNI_GIZMO_TUNING.onCurveRevealDelay);
    }
  }

  isContourArmed(contourKey) {
    return !!contourKey && contourKey === this._armedContour;
  }

  _cancelPendingContour() {
    clearTimeout(this._contourTimer);
    this._contourTimer = null;
    this._pendingContour = null;
  }

  // Shown by its contour; here only the hover emphasis.
  hover(key, options = {}) {
    if (key && isOnCurveGizmoKey(key)) {
      super.hover(null);
      this._setHot(options.hot && this.isArmed(key) ? key : null);
      return;
    }
    super.hover(key, options);
  }

  isArmed(key) {
    if (key && isOnCurveGizmoKey(key)) {
      return this.isContourArmed(tunniGizmoContourKey(key));
    }
    return super.isArmed(key);
  }

  alpha(key, now = performance.now()) {
    return isOnCurveGizmoKey(key)
      ? this._value("contour", tunniGizmoContourKey(key), now)
      : super.alpha(key, now);
  }

  _duration(channel, slow = false) {
    return slow && channel !== "hot"
      ? Math.max(TUNNI_GIZMO_TUNING.onCurveFadeDuration, 1)
      : super._duration(channel, slow);
  }

  _linger(slow) {
    return slow ? TUNNI_GIZMO_TUNING.onCurveHideDelay : 0;
  }
}
