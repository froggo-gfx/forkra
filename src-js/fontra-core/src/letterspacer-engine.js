import { PathHitTester } from "./path-hit-tester.js";
import { decomposedToTransform, Transform } from "./transform.js";

// Row spacing in font units.
const MEASURING_STEP = 5;

// Margin of an empty row: clamped to full depth and never an extreme.
const EMPTY_ROW_MARGIN = 1e6;

// Float noise under one unit does not round up.
const ROUND_UP_NOISE = 1e-6;

function roundUp(value) {
  return Math.ceil(value - ROUND_UP_NOISE);
}

export function polygonArea(points) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    s += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.abs(s) * 0.5;
}

export function setDepth(margins, extreme, maxDepth, isLeft) {
  if (isLeft) {
    const limit = extreme + maxDepth;
    return margins.map((p) => ({
      x: Math.min(p.x, limit),
      y: p.y,
    }));
  } else {
    const limit = extreme - maxDepth;
    return margins.map((p) => ({
      x: Math.max(p.x, limit),
      y: p.y,
    }));
  }
}

// An open counter is only as deep as a 45 degree line from its opening: one step inward per row.
export function closeCountersAt45(margins, step, isLeft) {
  const out = margins.map((p) => ({ ...p }));
  const inward = isLeft ? 1 : -1;
  for (let i = 0; i < out.length - 1; i++) {
    if ((out[i + 1].x - out[i].x) * inward > step) {
      out[i + 1].x = out[i].x + step * inward;
    }
  }
  for (let i = out.length - 2; i >= 0; i--) {
    if ((out[i].x - out[i + 1].x) * inward > step) {
      out[i].x = out[i + 1].x + step * inward;
    }
  }
  return out;
}

export function closePolygon(margins, extreme, minY, maxY) {
  const polygon = [...margins];
  polygon.push({ x: extreme, y: maxY });
  polygon.push({ x: extreme, y: minY });
  return polygon;
}

export function calculateSidebearing(polygon, targetArea, amplitudeY) {
  const currentArea = polygonArea(polygon);
  const shortfall = targetArea - currentArea;
  return shortfall / amplitudeY;
}

export function computeTargetAreaFromSidebearing(
  polygonAreaValue,
  sidebearing,
  amplitudeY
) {
  return polygonAreaValue + sidebearing * amplitudeY;
}

export function computeParamAreaFromTargetArea(
  targetArea,
  fontMetrics,
  amplitudeY,
  factor = 1
) {
  const upmScale = Math.pow(fontMetrics.upm / 1000, 2);
  if (amplitudeY === 0 || upmScale === 0 || factor === 0) {
    return 0;
  }
  return (targetArea * fontMetrics.xHeight) / (amplitudeY * 100 * upmScale * factor);
}

// The group sets the multiplier and the reference only the zone, so a typed reference replaces only the reference.
export function applyManualReference(autoSettings, manualReference) {
  const reference = (manualReference || "").trim();
  return reference ? { ...autoSettings, referenceGlyph: reference } : autoSettings;
}

// Extremes in the measuring frame; results are whole units.
export function planSpacingWrite({
  xMin,
  xMax,
  xAdvance,
  lsb,
  rsb,
  writeLeft,
  writeRight,
}) {
  const deltaX = writeLeft ? roundUp(lsb - xMin) : 0;
  if (writeRight) {
    return { deltaX, xAdvance: roundUp(xMax + deltaX + rsb) };
  }
  return { deltaX, xAdvance: Number.isFinite(xAdvance) ? xAdvance + deltaX : xAdvance };
}

// Keeps composites in place when a base glyph moves by `deltaX` (in base coordinates, through the component transform). Returns whether any moved.
export function compensateComponentsForBaseShift(layerGlyph, baseGlyphName, deltaX) {
  let moved = false;
  for (const component of layerGlyph.components) {
    if (component.name !== baseGlyphName) {
      continue;
    }
    const [dx, dy] = decomposedToTransform({
      ...component.transformation,
      translateX: 0,
      translateY: 0,
      tCenterX: 0,
      tCenterY: 0,
    }).transformPoint(deltaX, 0);
    if (dx) {
      component.transformation.translateX -= dx;
    }
    if (dy) {
      component.transformation.translateY -= dy;
    }
    moved = true;
  }
  return moved;
}

export class LetterspacerEngine {
  constructor(params, fontMetrics) {
    this.params = params;
    this.upm = fontMetrics.upm;
    this.xHeight = fontMetrics.xHeight;
    // Negative leans right, as in UFO and post.
    this.slantTangent = Math.tan(((fontMetrics.italicAngle || 0) * Math.PI) / 180);
    this.scanLines = [];
    this.leftPolygon = [];
    this.rightPolygon = [];
    this.leftSBPolygon = [];
    this.rightSBPolygon = [];
    this.leftSBLine = null;
    this.rightSBLine = null;
    this.lsb = null;
    this.rsb = null;
    this.leftMarginsProcessed = [];
    this.rightMarginsProcessed = [];
    this.leftExtreme = null;
    this.rightExtreme = null;
    this.leftFullExtreme = null;
    this.rightFullExtreme = null;
    this.leftDepthLimit = null;
    this.rightDepthLimit = null;
  }

  // Slant removed about half the x-height, which stays fixed, so advances keep their meaning.
  uprightPath(path) {
    if (!this.slantTangent) {
      return path;
    }
    const shear = new Transform(
      1,
      0,
      this.slantTangent,
      1,
      (-this.slantTangent * this.xHeight) / 2,
      0
    );
    return path.transformed(shear);
  }

  slantX(x, y) {
    return x - this.slantTangent * (y - this.xHeight / 2);
  }

  uprightBounds(path) {
    return getPathBounds(this.uprightPath(path));
  }

  currentSidebearings(path, xAdvance) {
    const bounds = this.uprightBounds(path);
    if (!bounds) {
      return null;
    }
    return { lsb: bounds.xMin, rsb: xAdvance - bounds.xMax };
  }

  computeSpacing(path, refMinY, refMaxY, factor = 1) {
    this.lsb = null;
    this.rsb = null;
    const measured = this.measure(path, refMinY, refMaxY);
    if (!measured) {
      return { lsb: null, rsb: null, noRefIntersections: !!this.noRefIntersections };
    }
    const { amplitudeY, leftDistance, rightDistance } = measured;

    const areaUPM = this.params.area * factor * Math.pow(this.upm / 1000, 2);
    const targetArea = (amplitudeY * areaUPM * 100) / this.xHeight;

    const leftZone = calculateSidebearing(this.leftPolygon, targetArea, amplitudeY);
    const rightZone = calculateSidebearing(this.rightPolygon, targetArea, amplitudeY);

    // Written from the outline's extreme, so anything past the zone's extreme overhangs.
    this.lsb = roundUp(leftZone - leftDistance);
    this.rsb = roundUp(rightZone - rightDistance);

    this.leftSBLine = this.leftExtreme - leftZone;
    this.rightSBLine = this.rightExtreme + rightZone;

    return { lsb: this.lsb, rsb: this.rsb, noRefIntersections: false };
  }

  // Area matching the current spacing, averaged over both sides. Null when nothing is in the zone.
  areaFromCurrentSpacing(path, xAdvance, refMinY, refMaxY, factor = 1) {
    const measured = this.measure(path, refMinY, refMaxY);
    if (!measured) {
      return null;
    }
    const { amplitudeY, leftDistance, rightDistance } = measured;
    const current = this.currentSidebearings(path, xAdvance);
    const metrics = { upm: this.upm, xHeight: this.xHeight };
    const areaFor = (polygon, zoneSidebearing) =>
      computeParamAreaFromTargetArea(
        computeTargetAreaFromSidebearing(
          polygonArea(polygon),
          zoneSidebearing,
          amplitudeY
        ),
        metrics,
        amplitudeY,
        factor
      );
    return (
      (areaFor(this.leftPolygon, current.lsb + leftDistance) +
        areaFor(this.rightPolygon, current.rsb + rightDistance)) /
      2
    );
  }

  measure(path, refMinY, refMaxY) {
    this.scanLines = [];
    this.leftPolygon = [];
    this.rightPolygon = [];
    this.leftSBPolygon = [];
    this.rightSBPolygon = [];
    this.leftMarginsProcessed = [];
    this.rightMarginsProcessed = [];
    this.noRefIntersections = false;

    const amplitudeY = refMaxY - refMinY;
    const upright = this.uprightPath(path);
    const bounds = getPathBounds(upright);
    if (!bounds || !(amplitudeY > 0)) {
      return null;
    }

    const rows = this.collectMargins(upright, bounds, refMinY, refMaxY);
    if (!rows.hasRefIntersections) {
      this.noRefIntersections = true;
      return null;
    }

    const inZone = (p) => refMinY <= p.y && p.y <= refMaxY;
    const zoneLeft = rows.leftMargins.filter(inZone);
    const zoneRight = rows.rightMargins.filter(inZone);

    this.leftFullExtreme = Math.min(...rows.leftMargins.map((p) => p.x));
    this.rightFullExtreme = Math.max(...rows.rightMargins.map((p) => p.x));
    this.leftExtreme = Math.min(...zoneLeft.map((p) => p.x));
    this.rightExtreme = Math.max(...zoneRight.map((p) => p.x));

    const maxDepth = (this.xHeight * this.params.depth) / 100;
    this.leftDepthLimit = this.leftExtreme + maxDepth;
    this.rightDepthLimit = this.rightExtreme - maxDepth;

    const processSide = (margins, extreme, depthLimit, isLeft) =>
      closeCountersAt45(
        padToZone(
          setDepth(margins, extreme, maxDepth, isLeft),
          depthLimit,
          refMinY,
          refMaxY
        ),
        MEASURING_STEP,
        isLeft
      );
    this.leftMarginsProcessed = processSide(
      zoneLeft,
      this.leftExtreme,
      this.leftDepthLimit,
      true
    );
    this.rightMarginsProcessed = processSide(
      zoneRight,
      this.rightExtreme,
      this.rightDepthLimit,
      false
    );

    this.leftPolygon = closePolygon(
      this.leftMarginsProcessed,
      this.leftExtreme,
      refMinY,
      refMaxY
    );
    this.rightPolygon = closePolygon(
      this.rightMarginsProcessed,
      this.rightExtreme,
      refMinY,
      refMaxY
    );
    this.leftSBPolygon = this.leftPolygon;
    this.rightSBPolygon = this.rightPolygon;

    return {
      amplitudeY,
      leftDistance: roundUp(this.leftExtreme - this.leftFullExtreme),
      rightDistance: roundUp(this.rightFullExtreme - this.rightExtreme),
    };
  }

  // Rows over the whole outline: parts outside the zone set the extremes.
  collectMargins(path, bounds, refMinY, refMaxY) {
    const hitTester = new PathHitTester(path, bounds);
    const leftMargins = [];
    const rightMargins = [];
    let hasRefIntersections = false;

    for (let y = bounds.yMin; y <= bounds.yMax; y += MEASURING_STEP) {
      const lineStart = { x: bounds.xMin - 100, y };
      const lineEnd = { x: bounds.xMax + 100, y };
      const intersections = hitTester.lineIntersections(lineStart, lineEnd);
      this.scanLines.push({ start: lineStart, end: lineEnd, y });

      const xs = intersections.map((i) => i.x).filter((x) => x !== undefined);
      if (xs.length) {
        leftMargins.push({ x: Math.min(...xs), y });
        rightMargins.push({ x: Math.max(...xs), y });
        hasRefIntersections ||= refMinY <= y && y <= refMaxY;
      } else {
        leftMargins.push({ x: EMPTY_ROW_MARGIN, y });
        rightMargins.push({ x: -EMPTY_ROW_MARGIN, y });
      }
    }

    return { leftMargins, rightMargins, hasRefIntersections };
  }
}

function getPathBounds(path) {
  return path.getBounds?.() || path.getControlBounds?.();
}

function padToZone(margins, depthLimit, refMinY, refMaxY) {
  const below = [];
  for (let y = margins[0].y - MEASURING_STEP; y > refMinY; y -= MEASURING_STEP) {
    below.unshift({ x: depthLimit, y });
  }
  const above = [];
  for (
    let y = margins[margins.length - 1].y + MEASURING_STEP;
    y < refMaxY;
    y += MEASURING_STEP
  ) {
    above.push({ x: depthLimit, y });
  }
  return [...below, ...margins, ...above];
}
