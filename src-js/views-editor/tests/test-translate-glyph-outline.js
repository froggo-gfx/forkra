import { expect } from "chai";
import { appendRibbonContour, makeEmptyRibbonData } from "@fontra/core/ribbon-model.js";

it("moves the outline, ribbon, anchors and guidelines together", async () => {
  globalThis.window ??= {};
  const { StaticGlyph } = await import("@fontra/core/var-glyph.js");
  const { setRibbonData, getRibbonData } = await import("@fontra/core/ribbon-model.js");
  const { applyRibbonEditInPlace, translateGlyphOutline } =
    await import("../src/ribbon-editing.js");
  const glyph = StaticGlyph.fromObject({
    xAdvance: 200,
    anchors: [{ name: "top", x: 50, y: 100 }],
    guidelines: [{ name: "g", x: 10, y: 0, angle: 90 }],
  });
  const data = makeEmptyRibbonData();
  appendRibbonContour(data, {
    closed: false,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  });
  setRibbonData(glyph, data);
  applyRibbonEditInPlace(glyph, () => {});
  const xsBefore = glyph.path.coordinates.filter((_, i) => i % 2 === 0);
  expect(xsBefore.length).to.be.above(0);

  translateGlyphOutline(glyph, 25);

  const xsAfter = glyph.path.coordinates.filter((_, i) => i % 2 === 0);
  expect(xsAfter).to.deep.equal(xsBefore.map((x) => x + 25));
  expect(getRibbonData(glyph).contours[0].points.map((p) => p.x)).to.deep.equal([
    25, 125,
  ]);
  expect(glyph.anchors[0].x).to.equal(75);
  expect(glyph.guidelines[0].x).to.equal(35);
});
