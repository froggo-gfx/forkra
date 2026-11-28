import { fillCoarseGridDotTile } from "../../src/coarse-grid-rendering.js";
import { coarseGridDotTile } from "../../src/coarse-grid-presets.js";

// Run in a browser; these checks need real canvas rasterization.
export function testCoarseGridRendering() {
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const canvas = new OffscreenCanvas(320, 200);
  const ctx = canvas.getContext("2d");
  const viewBox = { xMin: -10, yMin: -20, xMax: 310, yMax: 180 };
  const pixels = (context) =>
    context.getImageData(0, 0, context.canvas.width, context.canvas.height).data;
  const draw = (context, spacing = 10.37, radius = 1.5, color = "#000") => {
    context.save();
    context.resetTransform();
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.restore();
    return fillCoarseGridDotTile(context, spacing, radius, color, viewBox);
  };
  const prototype = Object.getPrototypeOf(ctx);
  const fillRect = prototype.fillRect;
  const drawImage = prototype.drawImage;
  let patternFills = 0;
  let imageCopies = 0;
  prototype.fillRect = function (...args) {
    if (this.fillStyle instanceof CanvasPattern) patternFills++;
    return fillRect.apply(this, args);
  };
  prototype.drawImage = function (...args) {
    imageCopies++;
    return drawImage.apply(this, args);
  };
  try {
    ctx.translate(10, 20);
    ctx.globalAlpha = 0.11;
    draw(ctx);
    assert(imageCopies === 0, "moving view should draw directly");
    draw(ctx);
    const first = pixels(ctx);
    const fills = patternFills;
    draw(ctx);
    assert(patternFills === fills, "unchanged grid was rasterized again");
    const cached = pixels(ctx);
    assert(
      first.every((v, i) => v === cached[i]),
      "cached pixels changed"
    );

    for (const [scale, x, y, spacing, radius, color, alpha, width] of [
      [1, 10.25, 20.75, 10.37, 1.5, "#000", 0.11, 320],
      [1.25, 10.25, 20.75, 10.37, 1.5, "#000", 0.11, 320],
      [1.25, 10.25, 20.75, 17.9, 1.5, "#000", 0.11, 320],
      [1.25, 10.25, 20.75, 17.9, 3, "#fff", 0.2, 320],
      [2, -5.5, 150.25, 17.9, 3, "#fff", 0.5, 360],
    ]) {
      if (canvas.width !== width) canvas.width = width;
      ctx.setTransform(scale, 0, 0, -scale, x, y);
      ctx.globalAlpha = alpha;
      const copies = imageCopies;
      draw(ctx, spacing, radius, color);
      assert(imageCopies === copies, "moving view rebuilt and copied a raster");
      const direct = pixels(ctx);
      draw(ctx, spacing, radius, color);
      draw(ctx, spacing, radius, color);
      const reference = new OffscreenCanvas(width, 200).getContext("2d");
      reference.setTransform(ctx.getTransform());
      reference.globalAlpha = alpha;
      drawReference(reference, spacing, radius, color, viewBox);
      const expected = pixels(reference);
      for (const actual of [direct, pixels(ctx)]) {
        // RGB in transparent pixels is immaterial; compare premultiplied color.
        const mismatch = actual.findIndex((v, i) => {
          const alpha = i - (i % 4) + 3;
          return i % 4 === 3
            ? Math.abs(v - expected[i]) > 1
            : Math.abs(v * actual[alpha] - expected[i] * expected[alpha]) > 255;
        });
        assert(
          mismatch < 0,
          `grid differs at ${mismatch}: ${actual[mismatch]} vs ${
            expected[mismatch]
          }; scale=${scale}, origin=${x},${y}, spacing=${spacing}, radius=${radius}`
        );
      }
    }
    assert(!draw(ctx, 100), "sparse grid should use the circle fallback");
    return "grid cache reuse and invalidation passed";
  } finally {
    prototype.fillRect = fillRect;
    prototype.drawImage = drawImage;
  }
}

function drawReference(ctx, spacing, radius, color, viewBox) {
  const m = ctx.getTransform();
  const scale = Math.hypot(m.a, m.b);
  const tile = coarseGridDotTile({
    period: spacing * scale,
    radius: radius * scale,
    originX: m.e,
    originY: m.f,
  });
  const canvas = new OffscreenCanvas(tile.size, tile.size);
  const target = canvas.getContext("2d");
  target.fillStyle = color;
  target.beginPath();
  target.arc(tile.size / 2, tile.size / 2, tile.radius, 0, 2 * Math.PI);
  target.fill();
  const pattern = ctx.createPattern(canvas, "repeat");
  pattern.setTransform(
    new DOMMatrix([tile.matrix.a, 0, 0, tile.matrix.d, tile.matrix.e, tile.matrix.f])
  );
  const a = m.transformPoint({ x: viewBox.xMin, y: viewBox.yMin });
  const b = m.transformPoint({ x: viewBox.xMax, y: viewBox.yMax });
  ctx.resetTransform();
  ctx.fillStyle = pattern;
  ctx.fillRect(
    Math.min(a.x, b.x),
    Math.min(a.y, b.y),
    Math.abs(b.x - a.x),
    Math.abs(b.y - a.y)
  );
}
