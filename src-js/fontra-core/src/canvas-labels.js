// Measurement label cards: pills and the Q-measure plaque, opaque (blur needs a GPU readback every frame).
// Sizes are screen pixels, converted to glyph units at the current zoom.

import { iconPath } from "./icons.js";
import { pointInRect } from "./rectangle.ts";

const LABEL_FONT_FAMILY = "fontra-ui-mono, fontra-ui-regular, monospace";
// Preload label faces, or the first labels draw in the fallback font.
const LABEL_WEIGHT = 300;
const MEASURE_LABEL_WEIGHT = 200;
for (const weight of [LABEL_WEIGHT, MEASURE_LABEL_WEIGHT]) {
  globalThis.document?.fonts?.load(`${weight} semi-condensed 10px fontra-ui-mono`);
}
globalThis.document?.fonts?.load("200 condensed 10px fontra-ui-mono");

// Tuned in the Labels debug panel, read live. measureSize is in font units; measureMin* and measureFullFadeSize in screen pixels.
export const LABEL_TUNING_DEFAULTS = Object.freeze({
  valueSize: 7,
  smallSize: 7,
  measureSize: 4,
  measureMinScreenSize: 7,
  measureMaxFade: 100,
  measureFullFadeSize: 2.5,
  showIcons: 1,
});

export const LABEL_TUNING = { ...LABEL_TUNING_DEFAULTS };
const LABEL_SEPARATOR = "•";
const LABEL_SHADOW_COLOR = "rgba(0, 0, 0, 0.2)";

export function drawLabel(context, parameters, at, parts, { inverse = false } = {}) {
  const values = (Array.isArray(parts) ? parts : [parts]).filter(
    (part) => part !== undefined && part !== null && part !== ""
  );
  if (!values.length) {
    return;
  }
  const px = parameters.labelPixel;
  context.save();
  context.translate(at.x, at.y);
  context.scale(px, -px);
  context.textBaseline = "middle";
  context.textAlign = "left";

  const metrics = labelMetrics({ labelPixel: 1 });
  const items = [];
  values.forEach((value, i) => {
    if (i) {
      items.push({ text: LABEL_SEPARATOR, size: metrics.separatorSize });
    }
    items.push({ text: String(value), size: metrics.fontSize, value: true });
  });
  for (const item of items) {
    setLabelFont(context, item.size, TRACKING);
    item.width = context.measureText(item.text).width;
  }
  const gap = metrics.gap;
  const contentWidth =
    items.reduce((sum, item) => sum + item.width, 0) + gap * (items.length - 1);
  const width = contentWidth + 2 * metrics.paddingX;
  const height = metrics.height;
  const left = -width / 2;
  const top = -height / 2;

  const fill = inverse ? parameters.labelTextColor : parameters.labelFillColor;
  const ink = inverse ? parameters.labelFillColor : parameters.labelTextColor;
  drawCardBackground(context, left, top, width, height, height / 2, {
    fill,
    border: parameters.labelBorderWidth / px,
    borderColor: parameters.labelBorderColor,
  });

  let x = left + metrics.paddingX;
  for (const item of items) {
    setLabelFont(context, item.size, TRACKING);
    context.fillStyle = item.value ? ink : parameters.labelSeparatorColor || ink;
    context.fillText(item.text, x, 0);
    x += item.width + gap;
  }
  context.restore();
}

// labelPixel is one screen pixel, expressed in font units by the layer.
export const LABEL_SCREEN_PARAMETERS = {
  labelPixel: 1,
  labelBorderWidth: 1,
};

export function labelMetrics(parameters) {
  const px = parameters.labelPixel;
  const k = LABEL_TUNING.valueSize / LABEL_TUNING_DEFAULTS.valueSize;
  return {
    fontSize: LABEL_TUNING.valueSize * px,
    separatorSize: LABEL_TUNING.smallSize * px,
    gap: 3 * k * px,
    paddingX: 8 * k * px,
    height: 18 * k * px,
  };
}

// Label size grows with zoom but never below a screen minimum.
export function measureLabelFontSize(context) {
  const m = context.getTransform();
  const pixel = globalThis.devicePixelRatio || 1;
  const screenPerUnit = Math.hypot(m.a, m.b) / pixel;
  const floor =
    screenPerUnit > 0 ? LABEL_TUNING.measureMinScreenSize / screenPerUnit : 0;
  return Math.max(LABEL_TUNING.measureSize, floor);
}

// Below the screen minimum labels fade by the cube of the distance to the full-fade size.
export function measureLabelAlpha(context) {
  const m = context.getTransform();
  const pixel = globalThis.devicePixelRatio || 1;
  const zoomedSize = (LABEL_TUNING.measureSize * Math.hypot(m.a, m.b)) / pixel;
  const minimum = LABEL_TUNING.measureMinScreenSize;
  const full = Math.min(LABEL_TUNING.measureFullFadeSize, minimum);
  if (!(minimum > 0) || zoomedSize >= minimum) {
    return 1;
  }
  if (zoomedSize <= full) {
    return 1 - LABEL_TUNING.measureMaxFade / 100;
  }
  const t = (minimum - zoomedSize) / (minimum - full);
  return 1 - (LABEL_TUNING.measureMaxFade / 100) * t * t * t;
}

export const LABEL_COLORS = {
  labelFillColor: "#FFFFFF",
  labelTextColor: "#303030",
  labelSeparatorColor: "#B4B4B4",
  labelBorderColor: "#1515150D",
};

export const LABEL_COLORS_DARK_MODE = {
  labelFillColor: "#303030",
  labelTextColor: "#F7F7F7",
  labelSeparatorColor: "#B4B4B4",
  labelBorderColor: "#1515150D",
};

export const MARKER_LABEL_COLORS = {
  labelFillColor: "var(--editor-marker-rest-plaque)",
  labelTextColor: "var(--editor-marker-rest-plaque-inverted)",
  labelSeparatorColor: null,
  labelBorderColor: "var(--editor-marker-rest-ruler)",
};

const LABEL_BORDER_COLOR = "#1515150D";

// The SpeedPunk comb drawn this frame, so labels over it get an outline. Cleared after the frame.
const labelCombs = new Map();

export function registerLabelComb(
  context,
  path2d,
  bounds,
  transform = context.getTransform()
) {
  let combs = labelCombs.get(context);
  if (!combs) {
    combs = [];
    labelCombs.set(context, combs);
    queueMicrotask(() => labelCombs.delete(context));
  }
  if (bounds) {
    const { xMin, yMin, xMax, yMax } = bounds;
    const { a, b, c, d, e, f } = transform;
    // Path2D can round vertices to float32, so the rounded boundary is never rejected.
    const margin =
      Math.max(1, Math.abs(xMin), Math.abs(yMin), Math.abs(xMax), Math.abs(yMax)) *
      2 ** -23;
    const centerX = (xMin + xMax) / 2;
    const centerY = (yMin + yMax) / 2;
    const halfX = (xMax - xMin) / 2 + margin;
    const halfY = (yMax - yMin) / 2 + margin;
    const x = a * centerX + c * centerY + e;
    const y = b * centerX + d * centerY + f;
    const reachX = Math.abs(a) * halfX + Math.abs(c) * halfY + 1;
    const reachY = Math.abs(b) * halfX + Math.abs(d) * halfY + 1;
    bounds = {
      xMin: x - reachX,
      yMin: y - reachY,
      xMax: x + reachX,
      yMax: y + reachY,
    };
  }
  combs.push({ path2d, transform, bounds });
}

export function labelOverComb(context, left, top, width, height) {
  const combs = labelCombs.get(context);
  if (!combs?.length) {
    return false;
  }
  const m = context.getTransform();
  const points = [];
  for (const fx of [0, 0.5, 1]) {
    for (const fy of [0, 0.5, 1]) {
      const x = left + fx * width;
      const y = top + fy * height;
      points.push([m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
    }
  }
  context.save();
  try {
    return combs.some(({ path2d, transform, bounds }) => {
      const candidates = bounds
        ? points.filter(([x, y]) => pointInRect(x, y, bounds))
        : points;
      if (!candidates.length) return false;
      context.setTransform(transform);
      return candidates.some(([x, y]) => context.isPointInPath(path2d, x, y));
    });
  } finally {
    context.restore();
  }
}

export function cssPixel(context) {
  const m = context.getTransform();
  return (globalThis.devicePixelRatio || 1) / (Math.hypot(m.a, m.b) || 1);
}

const COMB_OUTLINE_COLOR = "#FFFFFF1A";

// The outline sits outside the card.
function drawCardBackground(
  context,
  left,
  top,
  width,
  height,
  radius,
  {
    fill,
    border,
    borderColor = LABEL_BORDER_COLOR,
    shadowColor = LABEL_SHADOW_COLOR,
    shadowBlur = 1,
  }
) {
  // Shadows are in device pixels and ignore the transform.
  const pixel = globalThis.devicePixelRatio || 1;
  if (labelOverComb(context, left, top, width, height)) {
    const outline = cssPixel(context);
    const out = (border || 0) + outline;
    context.save();
    context.fillStyle = COMB_OUTLINE_COLOR;
    context.beginPath();
    context.roundRect(
      left - out,
      top - out,
      width + 2 * out,
      height + 2 * out,
      radius + out
    );
    context.fill();
    context.restore();
  }
  context.save();
  context.shadowColor = shadowColor;
  context.shadowOffsetY = pixel;
  context.shadowBlur = shadowBlur * pixel;
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(left, top, width, height, radius);
  context.fill();
  context.restore();

  if (!border) {
    return;
  }
  context.lineWidth = border;
  context.strokeStyle = borderColor;
  context.beginPath();
  context.roundRect(
    left - border / 2,
    top - border / 2,
    width + border,
    height + border,
    radius + border / 2
  );
  context.stroke();
}

// The plaque stands above `at`, centred: rows of icon and value, optional small print.
// plaque = { header?: {left, right: [a, b]}, rows: [{icon, value, sub?: [a, b]}] }
export function drawPlaque(context, parameters, at, plaque, { onIconLoad } = {}) {
  const px = parameters.plaqueScale;
  const padding = PLAQUE.padding;
  const rowGap = PLAQUE.rowGap;
  const iconGap = PLAQUE.iconGap;
  const valueSize = LABEL_TUNING.valueSize;
  const smallSize = LABEL_TUNING.smallSize;
  const valueLine = valueSize * PLAQUE.valueLineRatio;
  const smallLine = smallSize * PLAQUE.smallLineRatio;

  context.save();
  context.translate(at.x, at.y);
  context.scale(px, -px);
  context.textBaseline = "middle";
  context.textAlign = "left";

  const valueFont = (tracking) =>
    setLabelFont(context, valueSize, tracking, PLAQUE.valueWeight, PLAQUE.valueStretch);
  const smallFont = () => setLabelFont(context, smallSize, TRACKING);
  const measure = (text, font) => {
    font();
    return context.measureText(text).width;
  };

  const header = plaque.header;
  let headerWidth = 0;
  if (header) {
    setLabelFont(context, smallSize, TRACKING);
    const rightWidth = joinedWidth(
      context,
      header.right,
      "•",
      PLAQUE.headerSeparatorGap
    );
    headerWidth = header.left
      ? Math.max(
          PLAQUE.minHeaderWidth,
          measure(header.left, smallFont) + iconGap + rightWidth
        )
      : rightWidth;
  }
  const rows = plaque.rows.map((row) => {
    const icon = LABEL_TUNING.showIcons ? PLAQUE_ICONS[row.icon] : null;
    const iconWidth = icon ? icon.width : 0;
    const iconHeight = icon ? icon.height : 0;
    const gap = icon ? iconGap : 0;
    const valueWidth = measure(row.value, () => valueFont(row.tracking ? TRACKING : 0));
    setLabelFont(context, smallSize, TRACKING);
    const subWidth = row.sub
      ? joinedWidth(context, row.sub, "/", PLAQUE.subSeparatorGap)
      : 0;
    const textHeight = valueLine + (row.sub ? smallLine : 0);
    return {
      ...row,
      icon,
      iconWidth,
      iconHeight,
      gap,
      width: iconWidth + gap + Math.max(valueWidth, subWidth),
      height: Math.max(iconHeight, textHeight),
    };
  });
  const contentWidth = Math.max(headerWidth, ...rows.map((row) => row.width));
  const contentHeight =
    (header ? smallLine + rowGap : 0) +
    rows.reduce((sum, row) => sum + row.height, 0) +
    rowGap * (rows.length - 1);
  const width = contentWidth + 2 * padding;
  const height = contentHeight + 2 * padding;
  const left = -width / 2;
  const top = -parameters.plaqueOffset / px - height;

  drawCardBackground(context, left, top, width, height, PLAQUE.radius, {
    fill: PLAQUE_COLORS.fill,
    border: 0,
    shadowColor: PLAQUE_COLORS.shadow,
    shadowBlur: PLAQUE.shadowBlur,
  });

  let y = top + padding;
  if (header) {
    context.fillStyle = PLAQUE_COLORS.header;
    setLabelFont(context, smallSize, TRACKING);
    context.fillText(header.left, left + padding, y + smallLine / 2);
    const gap = PLAQUE.headerSeparatorGap;
    const rightWidth = joinedWidth(context, header.right, "•", gap);
    fillJoined(
      context,
      header.right,
      "•",
      gap,
      left + padding + contentWidth - rightWidth,
      y + smallLine / 2
    );
    y += smallLine + rowGap;
  }
  for (const row of rows) {
    const x = left + padding;
    const iconTop = row.sub
      ? y + PLAQUE.subIconInset
      : y + (row.height - row.iconHeight) / 2;
    if (row.icon) {
      drawPlaqueIcon(
        context,
        row.icon,
        x,
        iconTop,
        row.iconWidth,
        row.iconHeight,
        onIconLoad
      );
    }
    const textX = x + row.iconWidth + row.gap;
    const valueTop = row.sub ? y : y + (row.height - valueLine) / 2;
    context.fillStyle = PLAQUE_COLORS.value;
    valueFont(row.tracking ? TRACKING : 0);
    context.fillText(row.value, textX, valueTop + valueLine / 2);
    if (row.sub) {
      context.fillStyle = PLAQUE_COLORS.sub;
      setLabelFont(context, smallSize, TRACKING);
      fillJoined(
        context,
        row.sub,
        "/",
        PLAQUE.subSeparatorGap,
        textX,
        valueTop + valueLine + smallLine / 2
      );
    }
    y += row.height + rowGap;
  }
  context.restore();
}

// Screen pixels; the layer's plaqueScale converts to glyph units.
const PLAQUE = {
  padding: 6,
  rowGap: 5,
  iconGap: 6,
  radius: 6,
  valueLineRatio: 10 / 9,
  smallLineRatio: 10 / 7,
  minHeaderWidth: 46,
  headerSeparatorGap: 0,
  subSeparatorGap: 0,
  subIconInset: 2,
  valueWeight: 200,
  valueStretch: "condensed",
  shadowBlur: 3,
};

function joinedWidth(context, parts, separator, gap) {
  const items = joinedItems(parts, separator);
  return (
    items.reduce((sum, text) => sum + context.measureText(text).width, 0) +
    gap * (items.length - 1)
  );
}

function fillJoined(context, parts, separator, gap, x, y) {
  for (const text of joinedItems(parts, separator)) {
    context.fillText(text, x, y);
    x += context.measureText(text).width + gap;
  }
}

function joinedItems(parts, separator) {
  const items = [];
  parts.forEach((part, i) => {
    if (i) {
      items.push(separator);
    }
    items.push(String(part));
  });
  return items;
}

const PLAQUE_COLORS = {
  fill: "#FFFFFF",
  value: "#1E1E1E",
  header: "#8D8D8D",
  sub: "#515151",
  shadow: "#EDEDED",
};

export const PLAQUE_SCREEN_PARAMETERS = {
  plaqueScale: 1,
  plaqueOffset: 8,
  labelBorderWidth: 1,
};

const TRACKING = -0.03;

// Sets the font at its tuned size and scales the context, so zoom steps reuse one font string. Returns the scale.
export function setMeasureLabelFont(context, size) {
  const base = LABEL_TUNING.measureSize;
  const scale = size / base;
  context.scale(scale, scale);
  setLabelFont(context, base, TRACKING, MEASURE_LABEL_WEIGHT);
  return scale;
}

export function setLabelFont(
  context,
  size,
  tracking = TRACKING,
  weight = LABEL_WEIGHT,
  stretch = "semi-condensed"
) {
  context.font = `${weight} ${size}px ${LABEL_FONT_FAMILY}`;
  context.fontStretch = stretch;
  context.letterSpacing = `${tracking * size}px`;
}

const PLAQUE_ICONS = {
  distance: { src: iconPath("plaque-distance"), width: 6, height: 6 },
  tension: { src: iconPath("plaque-curvature"), width: 6, height: 6 },
  angle: { src: iconPath("plaque-angle"), width: 6, height: 6 },
  width: { src: iconPath("plaque-distance"), width: 6, height: 6 },
  tangentialShift: { src: iconPath("plaque-shift"), width: 6, height: 6 },
};

const iconImages = new Map();

// Icons draw once loaded; the first request starts the load.
function drawPlaqueIcon(context, icon, x, top, width, height, onLoad) {
  if (typeof Image === "undefined") {
    return;
  }
  let image = iconImages.get(icon.src);
  if (!image) {
    image = new Image();
    image.onload = () => onLoad?.();
    image.src = icon.src;
    iconImages.set(icon.src, image);
  }
  if (image.complete && image.naturalWidth) {
    context.drawImage(image, x, top, width, height);
  }
}
