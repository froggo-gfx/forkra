// Drawn contour to centerline, exactly as drawn. A one-handle smooth point beside a straight keeps its tie to it.

import { appendRibbonContour, appendRibbonPoint } from "./ribbon-model.js";

export const RIBBON_CONVERSION_REFUSALS = Object.freeze({
  // Ribbon points are on-curve or cubic off-curve; a quadratic off-curve would be read as on-curve, so such contours are refused.
  QUADRATIC: "quadratic",
  NO_ON_CURVE_POINTS: "no-on-curve-points",
});

export function ribbonConversionRefusal(contour) {
  const points = contour?.points || [];
  if (points.some((point) => point.type && point.type !== "cubic")) {
    return RIBBON_CONVERSION_REFUSALS.QUADRATIC;
  }
  if (!points.some((point) => !point.type)) {
    return RIBBON_CONVERSION_REFUSALS.NO_ON_CURVE_POINTS;
  }
  return null;
}

// Appends `contour` as a new centerline; null if refused. `width` is the total, split evenly.
// `singleSided`: null, or "left" / "right" (that side gets the whole width).
export function appendRibbonContourFromPathContour(
  ribbonData,
  contour,
  { width, singleSided = null } = {}
) {
  if (!ribbonData || ribbonConversionRefusal(contour)) {
    return null;
  }
  const totalWidth = Math.max(0, Number(width));
  if (!Number.isFinite(totalWidth)) {
    return null;
  }
  const halfWidth = totalWidth / 2;

  const ribbonContour = appendRibbonContour(ribbonData, {
    closed: contour.isClosed === true,
    defaultWidth: totalWidth,
    singleSided,
    points: [],
  });

  for (const point of contour.points) {
    const isOffCurve = !!point.type;
    appendRibbonPoint(ribbonData, ribbonContour.id, {
      x: point.x,
      y: point.y,
      type: isOffCurve ? "cubic" : null,
      smooth: point.smooth === true,
      ...(isOffCurve ? {} : { width: { left: halfWidth, right: halfWidth } }),
    });
  }

  return ribbonContour;
}
