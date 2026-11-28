export function normalizePairsPerRow(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 100 ? number : 6;
}

// Once per new scene, before publishing. pairDistance in font units; half an em when unset.
export function layoutPairPreview(scene, pairsPerRow, unitsPerEm, pairDistance) {
  const lines = scene.positionedLines;
  if (!lines.length) return scene;
  const columns = normalizePairsPerRow(pairsPerRow);
  const em = unitsPerEm || 1000;
  const gap =
    Number.isFinite(pairDistance) && pairDistance >= 0 ? pairDistance : em * 0.5;
  // Advances, not kerned widths, so dragging a kern moves no other cells.
  const cellWidth =
    Math.max(
      em,
      ...lines.map((line) =>
        line.glyphs.reduce((width, item) => width + (item.glyph.xAdvance || 0), 0)
      )
    ) + gap;
  const rowHeight = em * 1.1;
  const moveBounds = (bounds, dx, dy) =>
    bounds && {
      xMin: bounds.xMin + dx,
      xMax: bounds.xMax + dx,
      yMin: bounds.yMin + dy,
      yMax: bounds.yMax + dy,
    };
  let rightEdge = 0;
  lines.forEach((line, index) => {
    const x = (index % columns) * cellWidth;
    const y = -Math.floor(index / columns) * rowHeight || 0;
    const dx = x - line.origin.x;
    const dy = y - line.origin.y;
    line.origin = { x, y };
    line.endPoint = { x: line.endPoint.x + dx, y: line.endPoint.y + dy };
    line.bounds = moveBounds(line.bounds, dx, dy);
    for (const glyph of line.glyphs) {
      glyph.x += dx;
      glyph.y += dy;
      glyph.bounds = moveBounds(glyph.bounds, dx, dy);
    }
    rightEdge = Math.max(rightEdge, line.endPoint.x, line.bounds?.xMax || 0);
  });
  scene.longestLineLength = rightEdge;
  return scene;
}

export function firstPairOfLines(lines) {
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const left = line[i].glyphName;
      const right = line[i + 1].glyphName;
      if (left && right) {
        return [left, right];
      }
    }
  }
  return null;
}
