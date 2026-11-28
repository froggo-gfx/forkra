import { strokeCrispLine } from "@fontra/core/distance-angle.js";
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from "./visualization-layer-definitions.js";

// Held candidates are drawn back to their source; placed and invented guides look different (a flag, not a kind).

// The ring animates only on change (opens on approach, tightens when taken, fades when lost), then stays still.
const TRANSITION_MS = 180;

const STATE = { none: 0, near: 1, snapped: 2 };

let ringState = STATE.none;
let ringSince = 0;
let animationPending = false;

function requestAnimationTick(controller) {
  if (animationPending) {
    return;
  }
  animationPending = true;
  requestAnimationFrame(() => {
    animationPending = false;
    controller.requestUpdate();
  });
}

function easeOut(t) {
  return 1 - (1 - t) * (1 - t);
}

registerVisualizationLayerDefinition({
  identifier: "fontra.snapping.guides",
  name: "sidebar.user-settings.snapping-guides",
  selectionFunc: glyphSelector("editing"),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 600,
  screenParameters: {
    strokeWidth: 1,
    markerRadius: 3,
    nearRadius: 11,
    snappedRadius: 4.5,
  },
  colors: {
    permanentColor: "#00BFFF",
    smartColor: "#FF5FA2",
    suggestionColor: "#FF5FA2",
    ringColor: "#00BFFF",
  },
  colorsDarkMode: {
    permanentColor: "#00BFFFC0",
    smartColor: "#FF8FC0",
    suggestionColor: "#FF8FC0",
    ringColor: "#7FE0FF",
  },
  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const held = model.snapHeldCandidates || [];
    const indicator = model.snapIndicator;
    const { xMin, yMin, xMax, yMax } = controller.getViewBox();
    const reach = Math.max(Math.hypot(xMax - xMin, yMax - yMin), 2000);

    if (drawIndicator(context, parameters, indicator)) {
      requestAnimationTick(controller);
    }

    // The next target, or a rival to a held guide.
    const suggestion = model.snapSuggestion;
    context.lineWidth = parameters.strokeWidth;
    if (suggestion) {
      context.save();
      context.globalAlpha = 0.35;
      context.strokeStyle = parameters.suggestionColor;
      drawTarget(context, suggestion, reach, parameters.markerRadius);
      context.restore();
    }

    for (const candidate of held) {
      context.strokeStyle = candidate.permanent
        ? parameters.permanentColor
        : parameters.smartColor;
      drawTarget(context, candidate, reach, parameters.markerRadius);
    }
  },
});

function drawTarget(context, candidate, reach, markerRadius) {
  if (candidate.type === "curve") {
    strokeCurveProjection(context, candidate);
  } else if (candidate.type === "line") {
    strokeGuideLine(context, candidate, reach);
  }
  context.beginPath();
  context.arc(candidate.source.x, candidate.source.y, markerRadius, 0, 2 * Math.PI);
  context.stroke();
}

// The runs outside the drawn segment: the same polynomial continued.
function strokeCurveProjection(context, candidate) {
  const { points, extend } = candidate;
  for (const [from, to] of [
    [-extend, 0],
    [1, 1 + extend],
  ]) {
    context.beginPath();
    for (let i = 0; i <= 32; i++) {
      const t = from + ((to - from) * i) / 32;
      const u = 1 - t;
      const x =
        u * u * u * points[0].x +
        3 * u * u * t * points[1].x +
        3 * u * t * t * points[2].x +
        t * t * t * points[3].x;
      const y =
        u * u * u * points[0].y +
        3 * u * u * t * points[1].y +
        3 * u * t * t * points[2].y +
        t * t * t * points[3].y;
      if (i === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
    context.stroke();
  }
}

// Drawn through the source.
function strokeGuideLine(context, candidate, reach) {
  strokeCrispLine(
    context,
    candidate.source.x - candidate.dx * reach,
    candidate.source.y - candidate.dy * reach,
    candidate.source.x + candidate.dx * reach,
    candidate.source.y + candidate.dy * reach
  );
}

// True while a transition runs (only then is another frame requested).
function drawIndicator(context, parameters, indicator) {
  const now = Date.now();
  const state = !indicator
    ? STATE.none
    : indicator.snapped
      ? STATE.snapped
      : STATE.near;
  if (state !== ringState) {
    ringState = state;
    ringSince = now;
  }
  const progress = Math.min(1, (now - ringSince) / TRANSITION_MS);
  const eased = easeOut(progress);

  if (state === STATE.none) {
    if (progress >= 1 || !ringLast) {
      ringLast = null;
      return false;
    }
    drawRing(
      context,
      parameters,
      ringLast,
      ringLast.radius + eased * parameters.nearRadius,
      (1 - eased) * 0.6,
      parameters.strokeWidth
    );
    return true;
  }

  let radius;
  let alpha;
  let width;
  if (state === STATE.near) {
    radius = parameters.nearRadius * (0.25 + 0.75 * eased);
    alpha = (0.25 + 0.5 * indicator.strength) * eased;
    width = parameters.strokeWidth;
  } else {
    radius =
      parameters.nearRadius -
      eased * (parameters.nearRadius - parameters.snappedRadius);
    alpha = 1;
    width = parameters.strokeWidth * (1 + eased);
  }
  ringLast = { x: indicator.x, y: indicator.y, radius };
  drawRing(context, parameters, indicator, radius, alpha, width);
  return progress < 1;
}

let ringLast = null;

function drawRing(context, parameters, at, radius, alpha, width) {
  context.save();
  context.globalAlpha = alpha;
  context.strokeStyle = parameters.ringColor;
  context.lineWidth = width;
  context.setLineDash([]);
  context.beginPath();
  context.arc(at.x, at.y, Math.max(radius, 0.1), 0, 2 * Math.PI);
  context.stroke();
  context.restore();
}
