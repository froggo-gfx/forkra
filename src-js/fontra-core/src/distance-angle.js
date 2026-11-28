import { applicationSettingsController } from "./application-settings.js";
import {
  drawLabel,
  drawPlaque,
  LABEL_TUNING,
  measureLabelAlpha,
  measureLabelFontSize,
  setLabelFont,
  setMeasureLabelFont,
  cssPixel,
  labelOverComb,
} from "./canvas-labels.js";

// Must be a face calculateBadgeDimensions recognises.
const LABEL_MEASURE_FAMILY = "label";
import {
  calculateControlHandlePoint,
  calculateTunniPoint,
} from "./tunni-calculations.js";
import { distance } from "./vector.js";

export const DISTANCE_ANGLE_COLOR = "rgba(0, 153, 255, 0.75)";
export const DISTANCE_ANGLE_BADGE_COLOR = "rgba(0, 153, 255, 0.75)";
export const DISTANCE_ANGLE_TEXT_COLOR = "white";
export const DISTANCE_ANGLE_BADGE_PADDING = 4;
export const DISTANCE_ANGLE_BADGE_RADIUS = 5;
export const DISTANCE_ANGLE_FONT_SIZE = 7;

export const OFFCURVE_DISTANCE_COLOR = "rgba(0, 200, 0, 0.75)";
export const OFFCURVE_DISTANCE_BADGE_COLOR = "rgba(0, 200, 0, 0.75)";
export const OFFCURVE_DISTANCE_TEXT_COLOR = "white";
export const OFFCURVE_DISTANCE_BADGE_PADDING = 4;
export const OFFCURVE_DISTANCE_BADGE_RADIUS = 5;
export const OFFCURVE_DISTANCE_FONT_SIZE = 7;

export function unitVectorFromTo(pointB, pointA) {
  let dx = pointA.x - pointB.x;
  let dy = pointA.y - pointB.y;
  const length = Math.sqrt(dx * dx + dy * dy);

  if (length === 0) {
    return { x: 0, y: 0 };
  }

  return { x: dx / length, y: dy / length };
}
export function calculateDistanceAndAngle(point1, point2) {
  const dx = point2.x - point1.x;
  const dy = point2.y - point1.y;

  const distance = Math.hypot(dx, dy);

  // Angle from a horizontal through the lower point.
  const bottomPoint = point1.y <= point2.y ? point1 : point2;
  const topPoint = point1.y <= point2.y ? point2 : point1;

  const relDx = topPoint.x - bottomPoint.x;
  const relDy = topPoint.y - bottomPoint.y;

  let rads = Math.atan2(relDy, relDx);
  let degs = rads * (180 / Math.PI);

  degs = Math.abs(degs);
  if (degs > 90) {
    degs = 180 - degs;
  }

  return {
    distance: distance,
    angle: degs,
  };
}

export function calculateManhattanDistance(point1, point2) {
  const dx = Math.abs(point2.x - point1.x);
  const dy = Math.abs(point2.y - point1.y);
  return dx + dy;
}

export function calculateProjectedDistanceComponents(point1, point2) {
  return {
    dx: Math.abs(point2.x - point1.x),
    dy: Math.abs(point2.y - point1.y),
  };
}

let measuringContext = null;

// Measured at the tuned size and scaled, as setMeasureLabelFont draws.
export function calculateBadgeDimensions(text, fontSize, fontFamily = "sans-serif") {
  measuringContext ??= document.createElement("canvas").getContext("2d");
  const context = measuringContext;
  let widthScale = 1;
  if (fontFamily === LABEL_MEASURE_FAMILY) {
    setLabelFont(context, LABEL_TUNING.measureSize);
    widthScale = fontSize / LABEL_TUNING.measureSize;
  } else {
    context.font = `${fontSize}px ${fontFamily}`;
  }

  const lines = text.split("\n");
  let maxWidth = 0;

  for (const line of lines) {
    const metrics = context.measureText(line);
    maxWidth = Math.max(maxWidth, metrics.width * widthScale);
  }

  const width = maxWidth + DISTANCE_ANGLE_BADGE_PADDING * 2;
  const height = lines.length * fontSize + DISTANCE_ANGLE_BADGE_PADDING * 2;

  return {
    width: width,
    height: height,
    radius: DISTANCE_ANGLE_BADGE_RADIUS,
  };
}

export function calculateBadgePosition(midPoint, unitVector, badgeWidth, badgeHeight) {
  return {
    x: midPoint.x - badgeWidth / 2,
    y: midPoint.y - badgeHeight / 2,
  };
}

export function formatDistanceAndAngle(distance, angle) {
  return `${distance.toFixed(1)}\n${angle.toFixed(1)}°`;
}

export function calculateHandleMeasure(segmentPoints, hoveredHandleSide) {
  if (!segmentPoints || segmentPoints.length !== 4) {
    return null;
  }
  if (hoveredHandleSide !== "start" && hoveredHandleSide !== "end") {
    return null;
  }

  const [onStart, offStart, offEnd, onEnd] = segmentPoints;
  const anchorPoint = hoveredHandleSide === "start" ? onStart : onEnd;
  const handlePoint = hoveredHandleSide === "start" ? offStart : offEnd;
  const { distance: handleDistance, angle } = calculateDistanceAndAngle(
    anchorPoint,
    handlePoint
  );

  // Per-handle tension: handle length over its distance to the Tunni point. Parallel handles fall back to the midpoint.
  const tunniPoint =
    calculateTunniPoint(segmentPoints) || calculateControlHandlePoint(segmentPoints);
  const anchorToTunni = tunniPoint ? distance(anchorPoint, tunniPoint) : 0;
  const tension = anchorToTunni > 0 ? handleDistance / anchorToTunni : null;

  return {
    distance: handleDistance,
    angle,
    tension: Number.isFinite(tension) ? tension : null,
  };
}

export function calculateOffCurveAngle(offCurvePoint, onCurvePoint) {
  const dx = offCurvePoint.x - onCurvePoint.x;
  const dy = offCurvePoint.y - onCurvePoint.y;

  let rads = Math.atan2(dy, dx);
  let degs = rads * (180 / Math.PI);

  degs = Math.abs(degs);
  if (degs > 90) {
    degs = 180 - degs;
  }

  return degs;
}

export function formatDistanceAngle(distance, angle) {
  return `${distance.toFixed(1)} / ${angle.toFixed(1)}°`;
}

export function formatDistanceTensionAngle(distance, tension, angle) {
  return `${distance.toFixed(1)}\n${tension.toFixed(2)}\n${angle.toFixed(1)}°`;
}

function selectCorrectOffCurvePoint(
  path,
  nextPointIndex,
  nextPointConfig,
  currentPointIndex
) {
  if (nextPointConfig.offCurvePoints.length === 1) {
    return nextPointConfig.offCurvePoints[0];
  }

  if (nextPointConfig.offCurvePoints.length === 2) {
    const [contourIndex, contourPointIndex] =
      path.getContourAndPointIndex(nextPointIndex);
    const contourInfo = path.contourInfo[contourIndex];
    const startPoint =
      contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
    const endPoint = contourInfo.endPoint;
    const numPoints = endPoint - startPoint + 1;

    const offCurvePoint1 = nextPointConfig.offCurvePoints[0];
    const offCurvePoint2 = nextPointConfig.offCurvePoints[1];

    let offCurveIndex1 = -1;
    let offCurveIndex2 = -1;

    for (let i = 0; i < numPoints; i++) {
      const actualPointIndex = startPoint + i;
      const point = path.getPoint(actualPointIndex);

      if (point && point.x === offCurvePoint1.x && point.y === offCurvePoint1.y) {
        offCurveIndex1 = actualPointIndex;
      }

      if (point && point.x === offCurvePoint2.x && point.y === offCurvePoint2.y) {
        offCurveIndex2 = actualPointIndex;
      }
    }

    if (offCurveIndex1 === -1 || offCurveIndex2 === -1) {
      return nextPointConfig.offCurvePoints[0];
    }

    // Uses the off-curve just before the next on-curve: it controls the segment ending there.

    if (contourInfo.isClosed) {
      const normalizedNextIndex = (nextPointIndex - startPoint + numPoints) % numPoints;
      const normalizedOffCurve1 = (offCurveIndex1 - startPoint + numPoints) % numPoints;
      const normalizedOffCurve2 = (offCurveIndex2 - startPoint + numPoints) % numPoints;

      const dist1 = (normalizedNextIndex - normalizedOffCurve1 + numPoints) % numPoints;
      const dist2 = (normalizedNextIndex - normalizedOffCurve2 + numPoints) % numPoints;

      return dist1 <= dist2 ? offCurvePoint1 : offCurvePoint2;
    } else {
      if (offCurveIndex1 < nextPointIndex && offCurveIndex2 < nextPointIndex) {
        return offCurveIndex1 > offCurveIndex2 ? offCurvePoint1 : offCurvePoint2;
      } else if (offCurveIndex1 < nextPointIndex) {
        return offCurvePoint1;
      } else if (offCurveIndex2 < nextPointIndex) {
        return offCurvePoint2;
      } else {
        return nextPointConfig.offCurvePoints[0];
      }
    }
  }

  return nextPointConfig.offCurvePoints[0];
}
export function formatManhattanDistance(distance) {
  return `${distance.toFixed(1)}`;
}

export function checkPointConfiguration(path, pointIndex) {
  const point = path.getPoint(pointIndex);
  if (!point) {
    return null;
  }

  const pointType = path.pointTypes[pointIndex] & 0x07;
  if (pointType !== 0) {
    return null;
  }

  const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
  const contourInfo = path.contourInfo[contourIndex];
  const startPoint =
    contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
  const endPoint = contourInfo.endPoint;
  const numPoints = endPoint - startPoint + 1;

  let prevPointIndex, nextPointIndex;
  if (contourInfo.isClosed) {
    prevPointIndex = startPoint + ((contourPointIndex - 1 + numPoints) % numPoints);
    nextPointIndex = startPoint + ((contourPointIndex + 1) % numPoints);
  } else {
    prevPointIndex = contourPointIndex > 0 ? pointIndex - 1 : null;
    nextPointIndex = contourPointIndex < numPoints - 1 ? pointIndex + 1 : null;
  }

  const prevPoint = prevPointIndex !== null ? path.getPoint(prevPointIndex) : null;
  const nextPoint = nextPointIndex !== null ? path.getPoint(nextPointIndex) : null;

  const prevPointType =
    prevPointIndex !== null ? path.pointTypes[prevPointIndex] & 0x07 : null;
  const nextPointType =
    nextPointIndex !== null ? path.pointTypes[nextPointIndex] & 0x07 : null;

  if ((path.pointTypes[pointIndex] & 0x08) !== 0) {
    if (prevPoint && nextPoint && prevPointType !== 0 && nextPointType !== 0) {
      return {
        type: "smooth",
        point: point,
        offCurvePoints: [prevPoint, nextPoint],
      };
    }
  }

  const offCurvePoints = [];
  if (prevPoint && prevPointType !== 0) {
    offCurvePoints.push(prevPoint);
  }
  if (nextPoint && nextPointType !== 0) {
    offCurvePoints.push(nextPoint);
  }

  if (offCurvePoints.length === 1) {
    return {
      type: "single",
      point: point,
      offCurvePoints: offCurvePoints,
    };
  }

  if (offCurvePoints.length === 2) {
    return {
      type: "corner",
      point: point,
      offCurvePoints: offCurvePoints,
    };
  }

  return null;
}

export function calculateDistancesToOffCurvePoints(onCurvePoint, offCurvePoints) {
  return offCurvePoints.map((offCurvePoint) => {
    const dx = offCurvePoint.x - onCurvePoint.x;
    const dy = offCurvePoint.y - onCurvePoint.y;
    const distance = Math.hypot(dx, dy);
    return {
      point: offCurvePoint,
      distance: distance,
    };
  });
}

export function checkOffCurvePointConfiguration(path, pointIndex) {
  const point = path.getPoint(pointIndex);
  if (!point) {
    return null;
  }

  const pointType = path.pointTypes[pointIndex] & 0x07;
  if (pointType === 0) {
    return null;
  }

  const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
  const contourInfo = path.contourInfo[contourIndex];
  const startPoint =
    contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
  const endPoint = contourInfo.endPoint;
  const numPoints = endPoint - startPoint + 1;

  let prevPointIndex, nextPointIndex;
  if (contourInfo.isClosed) {
    prevPointIndex = startPoint + ((contourPointIndex - 1 + numPoints) % numPoints);
    nextPointIndex = startPoint + ((contourPointIndex + 1) % numPoints);
  } else {
    prevPointIndex = contourPointIndex > 0 ? pointIndex - 1 : null;
    nextPointIndex = contourPointIndex < numPoints - 1 ? pointIndex + 1 : null;
  }

  const prevPoint = prevPointIndex !== null ? path.getPoint(prevPointIndex) : null;
  const nextPoint = nextPointIndex !== null ? path.getPoint(nextPointIndex) : null;

  const prevPointType =
    prevPointIndex !== null ? path.pointTypes[prevPointIndex] & 0x07 : null;
  const nextPointType =
    nextPointIndex !== null ? path.pointTypes[nextPointIndex] & 0x07 : null;

  let onCurvePoint = null;
  if (prevPoint && prevPointType === 0) {
    onCurvePoint = prevPoint;
  } else if (nextPoint && nextPointType === 0) {
    onCurvePoint = nextPoint;
  }

  if (onCurvePoint) {
    let onCurvePointIndex = null;
    if (prevPoint && prevPointType === 0) {
      onCurvePointIndex = prevPointIndex;
    } else if (nextPoint && nextPointType === 0) {
      onCurvePointIndex = nextPointIndex;
    }

    if (onCurvePointIndex !== null) {
      const onCurveConfig = checkPointConfiguration(path, onCurvePointIndex);
      if (onCurveConfig) {
        return {
          type: "offcurve",
          point: onCurvePoint,
          offCurvePoints: [point],
        };
      }
    }
  }

  return null;
}

export function calculateDistancesFromPoint(pointIndex, path) {
  let pointConfig = checkPointConfiguration(path, pointIndex);

  if (!pointConfig) {
    pointConfig = checkOffCurvePointConfiguration(path, pointIndex);
  }

  if (!pointConfig) {
    return null;
  }

  const distances = calculateDistancesToOffCurvePoints(
    pointConfig.point,
    pointConfig.offCurvePoints
  );

  return {
    type: pointConfig.type,
    point: pointConfig.point,
    distances: distances,
  };
}

export function drawLine(context, point1, point2, strokeWidth, color) {
  context.strokeStyle = color;
  context.lineWidth = strokeWidth;
  strokeLine(context, point1.x, point1.y, point2.x, point2.y);
}

export function drawBadge(context, x, y, width, height, radius, color) {
  context.fillStyle = color;

  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + radius);
  context.lineTo(x + width, y + height - radius);
  context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  context.lineTo(x + radius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
  context.closePath();
  context.fill();
}

export function drawText(context, text, x, y, color, fontSize) {
  context.save();
  context.fillStyle = color;
  context.font = `${fontSize}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.scale(1, -1);

  const lines = text.split("\n");
  const lineHeight = fontSize;
  const totalHeight = lines.length * lineHeight;

  for (let i = 0; i < lines.length; i++) {
    const lineY = -y - totalHeight / 2 + (i + 0.5) * lineHeight;
    context.fillText(lines[i], x, lineY);
  }

  context.restore();
}

export function drawOffCurveDistanceVisualization(
  context,
  positionedGlyph,
  parameters,
  model,
  controller
) {
  const { point: selectedPointIndices } = parseSelection(model.selection);

  if (!selectedPointIndices || selectedPointIndices.length === 0) {
    return;
  }

  const path = positionedGlyph.glyph.path;

  const offCurveGroups = new Map();

  for (const pointIndex of selectedPointIndices) {
    const pointType = path.pointTypes[pointIndex] & 0x07;
    if (pointType === 0) {
      continue;
    }

    const [contourIndex, contourPointIndex] = path.getContourAndPointIndex(pointIndex);
    const contourInfo = path.contourInfo[contourIndex];
    const startPoint =
      contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
    const endPoint = contourInfo.endPoint;
    const numPoints = endPoint - startPoint + 1;

    let prevPointIndex, nextPointIndex;
    if (contourInfo.isClosed) {
      prevPointIndex = startPoint + ((contourPointIndex - 1 + numPoints) % numPoints);
      nextPointIndex = startPoint + ((contourPointIndex + 1) % numPoints);
    } else {
      prevPointIndex = contourPointIndex > 0 ? pointIndex - 1 : null;
      nextPointIndex = contourPointIndex < numPoints - 1 ? pointIndex + 1 : null;
    }

    let onCurvePointIndex = null;
    if (prevPointIndex !== null) {
      const prevPointType = path.pointTypes[prevPointIndex] & 0x07;
      if (prevPointType === 0) {
        onCurvePointIndex = prevPointIndex;
      }
    }

    if (onCurvePointIndex === null && nextPointIndex !== null) {
      const nextPointType = path.pointTypes[nextPointIndex] & 0x07;
      if (nextPointType === 0) {
        onCurvePointIndex = nextPointIndex;
      }
    }

    if (onCurvePointIndex !== null) {
      if (!offCurveGroups.has(onCurvePointIndex)) {
        offCurveGroups.set(onCurvePointIndex, []);
      }
      offCurveGroups.get(onCurvePointIndex).push({
        index: pointIndex,
        point: path.getPoint(pointIndex),
      });
    }
  }

  for (const [onCurvePointIndex, offCurvePoints] of offCurveGroups.entries()) {
    const onCurvePoint = path.getPoint(onCurvePointIndex);

    let nextPoint = null;
    let nextPointIndex = null;
    const [contourIndex, contourPointIndex] =
      path.getContourAndPointIndex(onCurvePointIndex);
    const contourInfo = path.contourInfo[contourIndex];
    const startPoint =
      contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
    const endPoint = contourInfo.endPoint;
    const numPoints = endPoint - startPoint + 1;

    if (contourInfo.isClosed) {
      let searchIndex = (contourPointIndex + 1) % numPoints;
      while (searchIndex !== contourPointIndex) {
        const actualPointIndex = startPoint + searchIndex;
        const pointType = path.pointTypes[actualPointIndex] & 0x07;
        if (pointType === 0) {
          nextPointIndex = actualPointIndex;
          break;
        }
        searchIndex = (searchIndex + 1) % numPoints;
      }
    } else {
      for (let i = contourPointIndex + 1; i < numPoints; i++) {
        const actualPointIndex = startPoint + i;
        const pointType = path.pointTypes[actualPointIndex] & 0x07;
        if (pointType === 0) {
          nextPointIndex = actualPointIndex;
          break;
        }
      }
    }

    nextPoint = nextPointIndex !== null ? path.getPoint(nextPointIndex) : null;

    for (const offCurvePointData of offCurvePoints) {
      const offCurvePoint = offCurvePointData.point;
      const offCurvePointIndex = offCurvePointData.index;

      const dx = offCurvePoint.x - onCurvePoint.x;
      const dy = offCurvePoint.y - onCurvePoint.y;
      const distance = Math.hypot(dx, dy);

      let angle = 0;

      if (nextPoint && nextPointIndex !== null) {
        angle = calculateOffCurveAngle(offCurvePoint, onCurvePoint);
      }

      drawLine(
        context,
        onCurvePoint,
        offCurvePoint,
        parameters.strokeWidth,
        parameters.strokeColor
      );

      const text = formatDistanceAngle(distance, angle);

      const midPoint = {
        x: (onCurvePoint.x + offCurvePoint.x) / 2,
        y: (onCurvePoint.y + offCurvePoint.y) / 2,
      };

      const unitVector = unitVectorFromTo(onCurvePoint, offCurvePoint);

      const perpVector = { x: -unitVector.y, y: unitVector.x };

      // context.scale(1, -1) flips y, so 'above' is positive y.
      const textOffset = 8;
      const consistentPerpVector =
        perpVector.y >= 0
          ? perpVector
          : {
              x: -perpVector.x,
              y: -perpVector.y,
            };

      const textPosition = {
        x: midPoint.x + consistentPerpVector.x * textOffset,
        y: midPoint.y + consistentPerpVector.y * textOffset,
      };

      context.save();
      context.fillStyle = "rgba(26, 82, 26, 1)";
      context.font = `${OFFCURVE_DISTANCE_FONT_SIZE}px sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "alphabetic";
      context.scale(1, -1);

      if (context.letterSpacing !== undefined) {
        context.letterSpacing = "-0.11px";
      }

      context.fillText(text, textPosition.x, -textPosition.y);
      context.restore();
    }
  }
}

export function strokeLine(context, x1, y1, x2, y2) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

function parseSelection(selection) {
  const result = {};
  for (const item of selection || []) {
    const [type, index] = item.split("/");
    if (type) {
      if (!result[type]) {
        result[type] = [];
      }
      result[type].push(parseInt(index) || index);
    }
  }
  return result;
}

function drawRoundRect(context, x, y, width, height, radii) {
  // older versions of Safari don't support roundRect,
  // so we use rect instead
  context.beginPath();
  if (context.roundRect) {
    context.roundRect(x, y, width, height, radii);
  } else {
    context.rect(x, y, width, height);
  }
  context.fill();
}

// One line of point-label text in the badge face. The y flip is local, since the canvas is upside down for text.
export function drawPointStyleLabel(context, x, y, text, color) {
  const size = measureLabelFontSize(context);
  context.save();
  context.globalAlpha *= measureLabelAlpha(context);
  context.scale(1, -1);
  const k = setMeasureLabelFont(context, size);
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillStyle = color;
  context.fillText(String(text), x / k, -y / k);
  context.restore();
}

export function drawCubicHandleLabelPair(context, points, show = {}) {
  const showDistance = show.distance ?? true;
  const showTension = show.tension ?? true;
  const showAngle = show.angle ?? true;
  const [p1, p2, p3, p4] = points;

  const visualPt = calculateControlHandlePoint(points);

  const truePt = calculateTunniPoint(points);

  const tensionPt1 = truePt || visualPt;
  const tensionPt2 = truePt || visualPt;
  const tension1 = distance(p1, p2) / distance(p1, tensionPt1);
  const tension2 = distance(p4, p3) / distance(p4, tensionPt2);

  const dist1 = distance(p1, p2);
  const dist2 = distance(p4, p3);

  const angle1 = calculateOffCurveAngle(p2, p1);
  const angle2 = calculateOffCurveAngle(p3, p4);

  const visibleComponents = [];
  if (showDistance) visibleComponents.push(dist1.toFixed(1));
  if (showTension) visibleComponents.push(tension1.toFixed(2));
  if (showAngle) visibleComponents.push(`${angle1.toFixed(1)}°`);
  const text1 = visibleComponents.join("\n");

  const visibleComponents2 = [];
  if (showDistance) visibleComponents2.push(dist2.toFixed(1));
  if (showTension) visibleComponents2.push(tension2.toFixed(2));
  if (showAngle) visibleComponents2.push(`${angle2.toFixed(1)}°`);
  const text2 = visibleComponents2.join("\n");

  registerLabelArm(context, p1, p2);
  registerLabelArm(context, p4, p3);
  drawHandleLabel(context, p2, p1, visibleComponents, HANDLE_LABEL_COLOR, p4);
  drawHandleLabel(context, p3, p4, visibleComponents2, HANDLE_LABEL_COLOR, p1);
}

const HANDLE_LABEL_COLOR = "#565656";

// Labels stack beyond the handle tip; 6 font units, never under the screen minimum.
function screenPixel(context) {
  const m = context.getTransform();
  return (globalThis.devicePixelRatio || 1) / Math.hypot(m.a, m.b);
}

// Labels go the way the handle points; near-horizontal handles go away from the segment's far end, so smooth points agree.
export function handleLabelGoesUp(handle, onCurve, farEnd = null) {
  const dx = handle.x - onCurve.x;
  const dy = handle.y - onCurve.y;
  if (farEnd && Math.abs(dy) <= Math.abs(dx)) {
    return farEnd.y <= onCurve.y;
  }
  return dy >= 0;
}

const labelObstacles = new Map();

// A label keeps its spot across frames while its values are unchanged.
const labelSpotMemo = new Map();

function labelObstaclesFor(context) {
  let obstacles = labelObstacles.get(context);
  if (!obstacles) {
    obstacles = {
      boxes: [],
      arms: [],
      contours: [],
      paths: new Set(),
      choices: new Map(),
      reuse: labelSpotMemo.get(context) ?? new Map(),
    };
    labelObstacles.set(context, obstacles);
    queueMicrotask(() => {
      labelObstacles.delete(context);
      labelSpotMemo.set(context, obstacles.choices);
    });
  }
  return obstacles;
}

function devicePoint(context, point) {
  const m = context.getTransform();
  return {
    x: m.a * point.x + m.c * point.y + m.e,
    y: m.b * point.x + m.d * point.y + m.f,
  };
}

// Arms are registered before labels, so labels avoid handles drawn later.
export function registerLabelArm(context, onCurve, handle) {
  labelObstaclesFor(context).arms.push([
    devicePoint(context, onCurve),
    devicePoint(context, handle),
  ]);
}

// Contours as short pieces labels avoid: inside the black is fine, crossing a contour is not. Added once per path per frame.
export function registerLabelContours(context, path) {
  const obstacles = labelObstaclesFor(context);
  if (!path || obstacles.paths.has(path)) {
    return;
  }
  obstacles.paths.add(path);
  const m = context.getTransform();
  const toDevice = ({ x, y }) => ({
    x: m.a * x + m.c * y + m.e,
    y: m.b * x + m.d * y + m.f,
  });
  for (const [a, b] of glyphContourPieces(path)) {
    obstacles.contours.push([toDevice(a), toDevice(b)]);
  }
}

export function labelContourPieces(context, path) {
  registerLabelContours(context, path);
  return labelObstaclesFor(context).contours;
}

const CONTOUR_STEPS = 8;

// Cached while the geometry is unchanged; compared by value since paths are edited in place.
const glyphContourPieceCache = new WeakMap();

function glyphContourPieces(path) {
  const geometry = [path.coordinates, path.pointTypes, path.contourInfo];
  const cached = glyphContourPieceCache.get(path);
  if (cached && sameGeometry(cached.geometry, geometry)) {
    return cached.pieces;
  }
  const pieces = [];
  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    for (const { points } of path.iterContourDecomposedSegments(contourIndex)) {
      const steps = points.length > 2 ? CONTOUR_STEPS : 1;
      let previous = { x: points[0].x, y: points[0].y };
      for (let s = 1; s <= steps; s++) {
        const next = bezierAt(points, s / steps);
        pieces.push([previous, next]);
        previous = next;
      }
    }
  }
  glyphContourPieceCache.set(path, {
    geometry: geometry.map((part) =>
      Array.from(part || [], (item) =>
        typeof item === "object" ? `${item.endPoint}|${item.isClosed}` : item
      )
    ),
    pieces,
  });
  return pieces;
}

function sameGeometry(saved, geometry) {
  return saved.every((copy, i) => {
    const part = geometry[i] || [];
    if (copy.length !== part.length) return false;
    for (let j = 0; j < copy.length; j++) {
      const item = part[j];
      const value =
        typeof item === "object" ? `${item.endPoint}|${item.isClosed}` : item;
      if (copy[j] !== value) return false;
    }
    return true;
  });
}

function bezierAt(points, t) {
  let row = points.map(({ x, y }) => ({ x, y }));
  while (row.length > 1) {
    row = row.slice(1).map((p, i) => ({
      x: row[i].x + (p.x - row[i].x) * t,
      y: row[i].y + (p.y - row[i].y) * t,
    }));
  }
  return row[0];
}

// Whether segment ab passes through the box (Liang–Barsky clipping).
function segmentCrossesBox([a, b], box) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - box.xMin],
    [dx, box.xMax - a.x],
    [-dy, a.y - box.yMin],
    [dy, box.yMax - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) {
        return false;
      }
    } else {
      const t = q / p;
      if (p < 0) {
        t0 = Math.max(t0, t);
      } else {
        t1 = Math.min(t1, t);
      }
      if (t0 > t1) {
        return false;
      }
    }
  }
  return true;
}

function deviceBox(context, xMin, yMin, xMax, yMax) {
  const m = context.getTransform();
  const xs = [];
  const ys = [];
  for (const [x, y] of [
    [xMin, yMin],
    [xMax, yMin],
    [xMin, yMax],
    [xMax, yMax],
  ]) {
    xs.push(m.a * x + m.c * y + m.e);
    ys.push(m.b * x + m.d * y + m.f);
  }
  return {
    xMin: Math.min(...xs),
    yMin: Math.min(...ys),
    xMax: Math.max(...xs),
    yMax: Math.max(...ys),
  };
}

function boxesOverlap(a, b) {
  return a.xMin < b.xMax && b.xMin < a.xMax && a.yMin < b.yMax && b.yMin < a.yMax;
}

// `reserveOnly` claims the spot without drawing, so showing the label later shifts nothing.
export function drawHandleLabel(
  context,
  handle,
  onCurve,
  lines,
  color,
  farEnd = null,
  reserveOnly = false
) {
  if (!lines.length) {
    return;
  }
  const size = measureLabelFontSize(context);
  const px = screenPixel(context);
  const lineHeight = size * 1.33 + px;
  const gap = Math.max(0, size * 0.8 - 1.5 * px);
  const blockHeight = lines.length * lineHeight;
  const up = handleLabelGoesUp(handle, onCurve, farEnd);

  context.save();
  context.globalAlpha *= measureLabelAlpha(context);
  context.fillStyle = color;
  const k = setMeasureLabelFont(context, size);
  const width = Math.max(...lines.map((line) => context.measureText(line).width)) * k;

  // Candidates: own side, other side, then beside the handle. The first overlapping no label and crossing no arm wins; covering a label is the last resort.
  const centred = handle.x - width / 2;
  const above = handle.y + gap;
  const below = handle.y - gap - blockHeight;
  const beside = handle.y - blockHeight / 2;
  const own = up ? above : below;
  const spots = [
    [centred, own],
    [centred, up ? below : above],
    [handle.x + gap, beside],
    [handle.x - gap - width, beside],
  ];
  const obstacles = labelObstaclesFor(context);
  // The context is already scaled by k, so glyph-space sizes are divided by it.
  const boxAt = ([x, y]) =>
    deviceBox(context, x / k, y / k, (x + width) / k, (y + blockHeight) / k);
  const key = [handle.x, handle.y, onCurve.x, onCurve.y, ...lines].join(",");
  // The pinned spot first, so zooming keeps labels in place. Spots clear of contours beat ones crossing a contour.
  const pinned = obstacles.reuse.get(key);
  const order = spots.map((_, i) => i);
  if (pinned !== undefined) {
    order.splice(order.indexOf(pinned), 1);
    order.unshift(pinned);
  }
  const clearOf = (i, withArms, withContours) => {
    const box = boxAt(spots[i]);
    return (
      !obstacles.boxes.some((other) => boxesOverlap(box, other)) &&
      !(withArms && obstacles.arms.some((arm) => segmentCrossesBox(arm, box))) &&
      !(withContours && obstacles.contours.some((edge) => segmentCrossesBox(edge, box)))
    );
  };
  const index =
    order.find((i) => clearOf(i, true, true)) ??
    order.find((i) => clearOf(i, true, false)) ??
    order.find((i) => clearOf(i, false, false)) ??
    order[0];
  obstacles.choices.set(key, pinned ?? index);
  const spot = spots[index];
  obstacles.boxes.push(boxAt(spot));
  if (reserveOnly) {
    context.restore();
    return;
  }

  const [left, bottom] = spot;
  const outlined = labelOverComb(
    context,
    left / k,
    bottom / k,
    width / k,
    blockHeight / k
  );
  const top = -(bottom + blockHeight);
  context.scale(1, -1);
  context.textAlign = "left";
  context.textBaseline = "middle";
  if (outlined) {
    context.strokeStyle = "#FFFFFF1A";
    context.lineJoin = "round";
    context.lineWidth = 2 * cssPixel(context);
  }
  lines.forEach((line, i) => {
    if (outlined) {
      context.strokeText(line, left / k, (top + (i + 0.5) * lineHeight) / k);
    }
    context.fillText(line, left / k, (top + (i + 0.5) * lineHeight) / k);
  });
  context.restore();
}

// `hiddenContourIndices` / `hiddenPointIndices`: handles that are not control surfaces, so their labels are skipped.
export function drawPointLabels(
  context,
  positionedGlyph,
  parameters,
  model,
  controller,
  hiddenContourIndices = null,
  hiddenPointIndices = null
) {
  const path = positionedGlyph.glyph.path;

  const settings = applicationSettingsController.model;
  const showDistance = settings.showLabelsDistance ?? true;
  const showTension = settings.showLabelsTension ?? true;
  const showAngle = settings.showLabelsAngle ?? false;

  // Point kind only: a smooth flag would otherwise read as a handle.
  const kindOf = (index) => path.pointTypes[index] & 0x07;
  const cubicHandles = new Set();

  registerLabelContours(context, path);
  // Register all arms first, so no label lands across a handle drawn later.
  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    if (hiddenContourIndices?.has(contourIndex)) {
      continue;
    }
    const start =
      contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
    const count = path.getNumPointsOfContour(contourIndex);
    const isClosed = path.contourInfo[contourIndex].isClosed;
    for (let i = 0; i < count; i++) {
      if (kindOf(start + i) === 0) {
        continue;
      }
      for (const j of [i - 1, i + 1]) {
        if (!isClosed && (j < 0 || j >= count)) {
          continue;
        }
        const neighbour = start + ((j + count) % count);
        if (kindOf(neighbour) === 0) {
          registerLabelArm(context, path.getPoint(neighbour), path.getPoint(start + i));
        }
      }
    }
  }

  context.save();

  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    if (hiddenContourIndices?.has(contourIndex)) {
      continue;
    }
    for (const segment of path.iterContourDecomposedSegments(contourIndex)) {
      if (segment.points.length === 4) {
        const pointTypes = segment.parentPointIndices.map(kindOf);

        if (pointTypes[1] === 2 && pointTypes[2] === 2) {
          cubicHandles.add(segment.parentPointIndices[1]);
          cubicHandles.add(segment.parentPointIndices[2]);
          if (hiddenPointIndices?.has(segment.parentPointIndices[1])) {
            continue;
          }
          try {
            drawCubicHandleLabelPair(context, segment.points, {
              distance: showDistance,
              tension: showTension,
              angle: showAngle,
            });
          } catch (error) {
            console.warn("Failed to calculate handle tensions:", error);
          }
        }
      }
    }
  }

  for (let pointIndex = 0; pointIndex < path.numPoints; pointIndex++) {
    const pointType = kindOf(pointIndex);

    if (
      hiddenContourIndices?.has(path.getContourIndex(pointIndex)) ||
      hiddenPointIndices?.has(pointIndex)
    ) {
      continue;
    }

    if (pointType !== 0) {
      const offCurvePoint = path.getPoint(pointIndex);

      if (cubicHandles.has(pointIndex)) {
        continue;
      }

      const [contourIndex, contourPointIndex] =
        path.getContourAndPointIndex(pointIndex);
      const contourInfo = path.contourInfo[contourIndex];
      const startPoint =
        contourIndex === 0 ? 0 : path.contourInfo[contourIndex - 1].endPoint + 1;
      const endPoint = contourInfo.endPoint;
      const numPoints = endPoint - startPoint + 1;

      let prevPointIndex, nextPointIndex;
      if (contourInfo.isClosed) {
        prevPointIndex = startPoint + ((contourPointIndex - 1 + numPoints) % numPoints);
        nextPointIndex = startPoint + ((contourPointIndex + 1) % numPoints);
      } else {
        prevPointIndex = contourPointIndex > 0 ? pointIndex - 1 : -1;
        nextPointIndex = contourPointIndex < numPoints - 1 ? pointIndex + 1 : -1;
      }

      const prevPoint = prevPointIndex >= 0 ? path.getPoint(prevPointIndex) : null;
      const nextPoint = nextPointIndex >= 0 ? path.getPoint(nextPointIndex) : null;

      const prevPointType = prevPointIndex >= 0 ? kindOf(prevPointIndex) : -1;
      const nextPointType = nextPointIndex >= 0 ? kindOf(nextPointIndex) : -1;

      let onCurvePoint = null;
      let onCurveIndex = -1;

      if (prevPoint && prevPointType === 0) {
        onCurvePoint = prevPoint;
        onCurveIndex = prevPointIndex;
      } else if (nextPoint && nextPointType === 0) {
        onCurvePoint = nextPoint;
        onCurveIndex = nextPointIndex;
      }

      if (onCurvePoint && onCurveIndex >= 0) {
        try {
          const dist = distance(onCurvePoint, offCurvePoint);

          const angle = calculateOffCurveAngle(offCurvePoint, onCurvePoint);

          const visibleComponentsOff = [];
          if (showDistance) visibleComponentsOff.push(dist.toFixed(1));
          if (showAngle) visibleComponentsOff.push(`${angle.toFixed(1)}°`);
          const text = visibleComponentsOff.join("\n");

          const sizeOff = measureLabelFontSize(context);
          const badgeDimensionsOff = calculateBadgeDimensions(
            text,
            sizeOff,
            LABEL_MEASURE_FAMILY
          );

          const unitVectorOff = unitVectorFromTo(onCurvePoint, offCurvePoint);

          const badgePositionOff = calculateBadgePosition(
            { x: offCurvePoint.x + (8 * sizeOff) / 6, y: offCurvePoint.y },
            { x: -unitVectorOff.y, y: unitVectorOff.x },
            badgeDimensionsOff.width,
            badgeDimensionsOff.height
          );

          context.save();
          context.globalAlpha *= measureLabelAlpha(context);
          context.fillStyle = "rgba(44, 28, 44, 1)";
          const k = setMeasureLabelFont(context, sizeOff);
          context.textAlign = "left";
          context.textBaseline = "middle";
          context.scale(1, -1);

          const linesOff = text.split("\n");
          const lineHeightOff = sizeOff;
          const totalHeightOff = linesOff.length * lineHeightOff;
          const startYOff =
            -(badgePositionOff.y + badgeDimensionsOff.height / 2) -
            totalHeightOff / 2 +
            lineHeightOff / 2;

          for (let i = 0; i < linesOff.length; i++) {
            context.fillText(
              linesOff[i],
              badgePositionOff.x / k,
              (startYOff + i * lineHeightOff) / k
            );
          }

          context.restore();
        } catch (error) {
          console.warn("Failed to calculate off-curve distance/angle:", error);
        }
      }
    }
  }

  context.restore();
}

// Q distances between selection box `a` and hovered box `b`, as Figma measures layers: apart on one axis, the gap through the shared middle;
// apart on both, both gaps with guides; overlapping, each edge to the same edge. Returns [{p1, p2, value, guide?}].
export function boxDistanceMeasures(a, b) {
  const overlapsX = Math.max(a.xMin, b.xMin) <= Math.min(a.xMax, b.xMax);
  const overlapsY = Math.max(a.yMin, b.yMin) <= Math.min(a.yMax, b.yMax);
  const centerX = (a.xMin + a.xMax) / 2;
  const centerY = (a.yMin + a.yMax) / 2;
  const measures = [];

  if (overlapsX && overlapsY) {
    const edge = (p1, p2, value) => {
      if (value > BOX_EDGE_EPSILON) {
        measures.push({ p1, p2, value });
      }
    };
    for (const key of ["xMin", "xMax"]) {
      const [x1, x2] = [Math.min(a[key], b[key]), Math.max(a[key], b[key])];
      edge({ x: x1, y: centerY }, { x: x2, y: centerY }, x2 - x1);
    }
    for (const key of ["yMin", "yMax"]) {
      const [y1, y2] = [Math.min(a[key], b[key]), Math.max(a[key], b[key])];
      edge({ x: centerX, y: y1 }, { x: centerX, y: y2 }, y2 - y1);
    }
    return measures;
  }

  if (!overlapsX) {
    const bIsRight = b.xMin >= a.xMax;
    const [x1, x2] = bIsRight ? [a.xMax, b.xMin] : [b.xMax, a.xMin];
    const edgeX = bIsRight ? b.xMin : b.xMax;
    const measure = {
      p1: { x: x1, y: 0 },
      p2: { x: x2, y: 0 },
      value: x2 - x1,
    };
    if (overlapsY) {
      const y = (Math.max(a.yMin, b.yMin) + Math.min(a.yMax, b.yMax)) / 2;
      measure.p1.y = measure.p2.y = y;
    } else {
      measure.p1.y = measure.p2.y = centerY;
      measure.guide = {
        p1: { x: edgeX, y: centerY },
        p2: { x: edgeX, y: b.yMin > centerY ? b.yMin : b.yMax },
      };
    }
    measures.push(measure);
  }

  if (!overlapsY) {
    const bIsAbove = b.yMin >= a.yMax;
    const [y1, y2] = bIsAbove ? [a.yMax, b.yMin] : [b.yMax, a.yMin];
    const edgeY = bIsAbove ? b.yMin : b.yMax;
    const measure = {
      p1: { x: 0, y: y1 },
      p2: { x: 0, y: y2 },
      value: y2 - y1,
    };
    if (overlapsX) {
      const x = (Math.max(a.xMin, b.xMin) + Math.min(a.xMax, b.xMax)) / 2;
      measure.p1.x = measure.p2.x = x;
    } else {
      measure.p1.x = measure.p2.x = centerX;
      measure.guide = {
        p1: { x: centerX, y: edgeY },
        p2: { x: b.xMin > centerX ? b.xMin : b.xMax, y: edgeY },
      };
    }
    measures.push(measure);
  }
  return measures;
}

const BOX_EDGE_EPSILON = 0.05;

export function drawMeasureOverlay(
  context,
  positionedGlyph,
  parameters,
  model,
  controller
) {
  if (!model.measureMode) return;

  const {
    measureHoverSegment,
    measureHoverHandle,
    measureHoverPoints,
    measureHoverRibbonEdgePoint,
    measureHoverSelectionDistance,
    measureHoverStem,
    measureShowDirect,
  } = model;

  if (measureHoverSelectionDistance) {
    const color = parameters.pathColor;
    const { selectionBox, hoveredBox, direct } = measureHoverSelectionDistance;
    if (hoveredBox.xMax > hoveredBox.xMin || hoveredBox.yMax > hoveredBox.yMin) {
      context.save();
      context.strokeStyle = color;
      context.lineWidth = parameters.strokeWidth;
      context.setLineDash([]);
      context.strokeRect(
        hoveredBox.xMin,
        hoveredBox.yMin,
        hoveredBox.xMax - hoveredBox.xMin,
        hoveredBox.yMax - hoveredBox.yMin
      );
      context.restore();
    }
    if (measureShowDirect && direct) {
      const { distance: dist, angle } = calculateDistanceAndAngle(direct.p1, direct.p2);
      drawMeasureLine(
        context,
        direct.p1,
        direct.p2,
        [dist.toFixed(1), `${angle.toFixed(1)}°`],
        color,
        parameters
      );
      return;
    }
    for (const measure of boxDistanceMeasures(selectionBox, hoveredBox)) {
      if (measure.guide) {
        drawMeasureGuideLine(
          context,
          measure.guide.p1,
          measure.guide.p2,
          color,
          parameters
        );
      }
      drawMeasureLine(
        context,
        measure.p1,
        measure.p2,
        measure.value.toFixed(1),
        color,
        parameters
      );
    }
    return;
  }

  if (measureHoverHandle) {
    const { p1, p2, type } = measureHoverHandle;
    const segmentColor =
      type === "ribbon" ? parameters.ribbonColor : parameters.pathColor;
    const tensionContext = measureHoverHandle.tensionContext;
    const handleMeasure = calculateHandleMeasure(
      tensionContext?.segmentPoints,
      tensionContext?.hoveredHandleSide
    );
    const fallbackMeasure = calculateDistanceAndAngle(p2, p1);
    const dist = handleMeasure?.distance ?? fallbackMeasure.distance;
    const angle = handleMeasure?.angle ?? fallbackMeasure.angle;
    const tension = handleMeasure?.tension ?? null;
    const tensionText = tension == null ? "n/a" : tension.toFixed(2);
    drawMeasureGuideLine(context, p2, p1, segmentColor, parameters);
    drawPlaque(
      context,
      parameters,
      p1,
      {
        header: {
          left: "",
          right: [Math.round(p1.x), Math.round(p1.y)],
        },
        rows: [
          { icon: "distance", value: dist.toFixed(1) },
          { icon: "tension", value: tensionText },
          { icon: "angle", value: `${angle.toFixed(1)}°`, tracking: true },
        ],
      },
      { onIconLoad: () => controller?.requestUpdate?.() }
    );
    return;
  }

  if (measureHoverRibbonEdgePoint) {
    const { p1, p2, width, sideWidths, tangentialShift } = measureHoverRibbonEdgePoint;
    const segmentColor = parameters.ribbonColor;
    drawMeasureGuideLine(context, p1, p2, segmentColor, parameters);
    drawPlaque(
      context,
      parameters,
      p2,
      edgePointPlaque({ width, sideWidths, tangentialShift }),
      { onIconLoad: () => controller?.requestUpdate?.() }
    );
    return;
  }

  if (measureHoverStem) {
    const { p1, p2 } = measureHoverStem;
    const { distance } = calculateDistanceAndAngle(p1, p2);
    drawMeasureLine(
      context,
      p1,
      p2,
      distance.toFixed(1),
      parameters.pathColor,
      parameters
    );
    return;
  }

  if (measureHoverSegment || measureHoverPoints) {
    const { p1, p2, type } = measureHoverSegment || measureHoverPoints;
    const segmentColor =
      type === "ribbon" ? parameters.ribbonColor : parameters.pathColor;
    if (measureShowDirect) {
      const { distance: dist, angle } = calculateDistanceAndAngle(p1, p2);
      drawMeasureLine(
        context,
        p1,
        p2,
        [dist.toFixed(1), `${angle.toFixed(1)}°`],
        segmentColor,
        parameters
      );
    } else {
      const { dx, dy } = calculateProjectedDistanceComponents(p1, p2);
      const cornerPoint = { x: p2.x, y: p1.y };
      if (dx > 0.5) {
        drawMeasureLine(
          context,
          p1,
          cornerPoint,
          dx.toFixed(1),
          segmentColor,
          parameters
        );
      }
      if (dy > 0.5) {
        drawMeasureLine(
          context,
          cornerPoint,
          p2,
          dy.toFixed(1),
          segmentColor,
          parameters
        );
      }
    }
  }
}

// One device pixel, drawn in device space so axis-aligned lines sit on pixel centres.
export function strokeCrispLine(context, x1, y1, x2, y2, opacity = 0.25) {
  const m = context.getTransform();
  const p = { x: m.a * x1 + m.c * y1 + m.e, y: m.b * x1 + m.d * y1 + m.f };
  const q = { x: m.a * x2 + m.c * y2 + m.e, y: m.b * x2 + m.d * y2 + m.f };
  const toPixelCentre = (v) => Math.round(v - 0.5) + 0.5;
  if (Math.abs(p.x - q.x) < 0.5) {
    p.x = q.x = toPixelCentre((p.x + q.x) / 2);
  }
  if (Math.abs(p.y - q.y) < 0.5) {
    p.y = q.y = toPixelCentre((p.y + q.y) / 2);
  }
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.lineWidth = 1;
  context.setLineDash([]);
  context.globalAlpha *= opacity;
  strokeLine(context, p.x, p.y, q.x, q.y);
  context.restore();
}

function drawMeasureLine(context, p1, p2, label, color, parameters) {
  context.strokeStyle = color;
  strokeCrispLine(context, p1.x, p1.y, p2.x, p2.y);

  drawLabel(context, parameters, { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }, label);
}

function drawMeasureGuideLine(context, p1, p2, color, parameters) {
  context.strokeStyle = color;
  strokeCrispLine(context, p1.x, p1.y, p2.x, p2.y);
}

export function handleGizmoLines({ distance, tension }) {
  return [distance.toFixed(1), tension == null ? "—" : tension.toFixed(2)];
}

// Edge point plaque: hover shows width and shift; a width drag shows width; a shift drag shows shift.
export function edgePointPlaque(
  { width, sideWidths, tangentialShift },
  state = "default"
) {
  const widthRow = {
    icon: "width",
    value: width.toFixed(1),
    sub: [sideWidths.left.toFixed(1), sideWidths.right.toFixed(1)],
  };
  const shiftRow = {
    icon: "tangentialShift",
    value: (tangentialShift ?? 0).toFixed(2),
  };
  const rows =
    state === "adjusting width"
      ? [widthRow]
      : state === "shifting"
        ? [shiftRow]
        : [widthRow, shiftRow];
  return { rows };
}

export function drawDragReadout(
  context,
  positionedGlyph,
  parameters,
  model,
  controller
) {
  for (const readout of model.getDragReadouts?.(positionedGlyph) || []) {
    const color =
      readout.kind === "ribbon" ? parameters.ribbonColor : parameters.pathColor;
    if (readout.handleLines) {
      drawHandleLabel(context, readout, readout.onCurve, readout.handleLines, color);
      continue;
    }
    if (readout.plaque) {
      drawPlaque(context, parameters, readout, readout.plaque, {
        onIconLoad: () => controller?.requestUpdate?.(),
      });
      continue;
    }
    drawMeasureLabel(context, readout.x, readout.y, readout.label, color, parameters, {
      offsetY: 8,
      alignBottom: true,
    });
  }
}

function drawMeasureLabel(context, x, y, label, color, parameters, options = {}) {
  const offsetY = options.offsetY ?? 15;
  const alignBottom = options.alignBottom ?? false;

  context.save();
  context.scale(1, -1);
  setLabelFont(context, parameters.fontSize);
  context.textAlign = "center";
  context.textBaseline = "middle";

  const lines = String(label).split("\n");
  const lineHeight = parameters.fontSize + 2;
  const totalHeight = lines.length * lineHeight;
  let textWidth = 0;
  for (const line of lines) {
    textWidth = Math.max(textWidth, context.measureText(line).width);
  }

  const padding = 4;
  const labelY = alignBottom ? -y - offsetY - totalHeight / 2 : -y - offsetY;
  const bgX = x - textWidth / 2 - padding;
  const bgY = labelY - totalHeight / 2 - padding;
  const bgW = textWidth + padding * 2;
  const bgH = totalHeight + padding * 2;

  context.beginPath();
  context.roundRect(bgX, bgY, bgW, bgH, 3);
  context.fillStyle = parameters.textBgColor;
  context.fill();
  context.strokeStyle = parameters.textBorderColor;
  context.lineWidth = 1;
  context.stroke();

  context.fillStyle = parameters.textColor;
  for (let i = 0; i < lines.length; i++) {
    const lineY = labelY + (i - (lines.length - 1) / 2) * lineHeight;
    context.fillText(lines[i], x, lineY);
  }
  context.restore();
}
