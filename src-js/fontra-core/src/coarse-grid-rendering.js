import { coarseGridDotTile } from "./coarse-grid-presets.js";

const coarseGridTiles = new Map();
const coarseGridRasters = new WeakMap();

// Fills the view box with dots at `spacing` as one pattern in device pixels. False when the dots are few enough to draw individually.
export function fillCoarseGridDotTile(ctx, spacing, radius, color, viewBox) {
  const m = ctx.getTransform();
  const scale = Math.hypot(m.a, m.b);
  const tile = coarseGridDotTile({
    period: spacing * scale,
    radius: radius * scale,
    originX: m.e,
    originY: m.f,
  });
  if (!tile) {
    return false;
  }
  const key = `${tile.size}|${tile.radius}|${color}`;
  let pattern = coarseGridTiles.get(key);
  if (!pattern) {
    const canvas = new OffscreenCanvas(tile.size, tile.size);
    const tileContext = canvas.getContext("2d");
    tileContext.fillStyle = color;
    tileContext.beginPath();
    tileContext.arc(tile.size / 2, tile.size / 2, tile.radius, 0, 2 * Math.PI);
    tileContext.fill();
    pattern = ctx.createPattern(canvas, "repeat");
    if (coarseGridTiles.size >= 256) {
      coarseGridTiles.delete(coarseGridTiles.keys().next().value);
    }
    coarseGridTiles.set(key, pattern);
  }
  pattern.setTransform(
    new DOMMatrix([tile.matrix.a, 0, 0, tile.matrix.d, tile.matrix.e, tile.matrix.f])
  );
  const corners = [
    m.transformPoint({ x: viewBox.xMin, y: viewBox.yMin }),
    m.transformPoint({ x: viewBox.xMax, y: viewBox.yMax }),
  ];
  const left = Math.min(corners[0].x, corners[1].x);
  const top = Math.min(corners[0].y, corners[1].y);
  const width = Math.abs(corners[1].x - corners[0].x);
  const height = Math.abs(corners[1].y - corners[0].y);
  const rasterKey = [
    key,
    ...Object.values(tile.matrix),
    left,
    top,
    width,
    height,
    ctx.canvas.width,
    ctx.canvas.height,
  ].join("|");
  let rasters = coarseGridRasters.get(ctx);
  if (!rasters) {
    rasters = [];
    coarseGridRasters.set(ctx, rasters);
  }
  const index = rasters.findIndex((entry) => entry.key === rasterKey);
  // A moving view draws directly; caching only pays once the same view repeats.
  const raster =
    index >= 0
      ? rasters.splice(index, 1)[0]
      : rasters.length >= 2
        ? rasters.shift()
        : {};
  raster.key = rasterKey;
  rasters.push(raster);
  const period = spacing * scale;
  const halfHeight = tile.radius * tile.matrix.d + 2;
  const paint = (target) => {
    target.fillStyle = pattern;
    if (period <= 2 * halfHeight + 2) {
      target.fillRect(left, top, width, height);
    } else {
      // Skia filters transparent gaps as expensively as dots. Include the antialiasing fringe.
      const bottom = Math.min(top + height, target.canvas.height);
      const firstRow = Math.ceil((Math.max(top, 0) - halfHeight - m.f) / period);
      for (let row = firstRow; m.f + row * period - halfHeight < bottom; row++) {
        const y = m.f + row * period;
        const rowTop = Math.max(top, Math.floor(y - halfHeight));
        const rowBottom = Math.min(bottom, Math.ceil(y + halfHeight));
        target.fillRect(left, rowTop, width, rowBottom - rowTop);
      }
    }
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (index < 0) {
    paint(ctx);
  } else {
    raster.canvas ??= new OffscreenCanvas(1, 1);
    const canvas = raster.canvas;
    if (raster.imageKey !== rasterKey) {
      if (canvas.width !== ctx.canvas.width) canvas.width = ctx.canvas.width;
      if (canvas.height !== ctx.canvas.height) canvas.height = ctx.canvas.height;
      const target = canvas.getContext("2d");
      target.clearRect(0, 0, canvas.width, canvas.height);
      paint(target);
      raster.imageKey = rasterKey;
    }
    ctx.drawImage(canvas, 0, 0);
  }
  ctx.restore();
  return true;
}
