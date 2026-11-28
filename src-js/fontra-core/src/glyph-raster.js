// Path to coverage bitmap; the only autokern file using a canvas.
// Output: { data (Float64Array, row-major, 0..1), width, height, originX, originY, advance } in pixels, padded by `bias`.
// Pass the same `verticalExtent` to every call so rows align across glyphs.

export function rasterizeGlyph(
  glyph,
  { renderSize, unitsPerEm, bias, verticalExtent }
) {
  const scale = renderSize / unitsPerEm;
  const bounds = glyph.controlBounds;
  const xMin = bounds ? bounds.xMin : 0;
  const xMax = bounds ? bounds.xMax : 0;
  const { yTop, yBottom } = verticalExtent;

  const pixelXMin = Math.floor(scale * xMin);
  const pixelXMax = Math.ceil(scale * xMax);
  const pixelYTop = Math.ceil(scale * yTop);
  const pixelYBottom = Math.floor(scale * yBottom);

  const width = Math.max(0, pixelXMax - pixelXMin) + 2 * bias;
  const height = Math.max(0, pixelYTop - pixelYBottom) + 2 * bias;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  // Flip y and place the ink right after the bias padding.
  context.translate(bias - pixelXMin, pixelYTop + bias);
  context.scale(scale, -scale);
  context.fillStyle = "black";
  context.fill(glyph.flattenedPath2d);

  const imageData = context.getImageData(0, 0, width, height);
  const data = new Float64Array(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = imageData.data[i * 4 + 3] / 255;
  }

  return {
    data,
    width,
    height,
    originX: bias - pixelXMin,
    originY: pixelYTop + bias,
    advance: scale * glyph.xAdvance,
  };
}
