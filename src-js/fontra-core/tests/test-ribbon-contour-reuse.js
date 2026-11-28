import {
  generateFromRibbon,
  ribbonContourCache,
} from "@fontra/core/ribbon-generator.js";
import { makeRibbonContour, makeRibbonPoint } from "@fontra/core/ribbon-model.js";
import { expect } from "chai";

function strokes(count, firstX = 0) {
  const contours = [];
  for (let j = 0; j < count; j++) {
    const x = 500 * j;
    const base = 100 * j;
    contours.push(
      makeRibbonContour({
        id: base + 1,
        defaultWidth: 80,
        points: [
          makeRibbonPoint({ id: base + 2, x: x + (j === 0 ? firstX : 0), y: 0 }),
          makeRibbonPoint({ id: base + 3, x, y: 120, type: "cubic" }),
          makeRibbonPoint({ id: base + 4, x: x + 200, y: 200, type: "cubic" }),
          makeRibbonPoint({ id: base + 5, x: x + 240, y: 400 }),
        ],
      })
    );
  }
  return { contours, generated: [] };
}

function fresh(data, options) {
  ribbonContourCache.clear();
  return generateFromRibbon(data, options);
}

describe("ribbon contour reuse", () => {
  it("regenerates only the contour that changed", () => {
    ribbonContourCache.clear();
    generateFromRibbon(strokes(8));
    const misses = ribbonContourCache.misses;
    generateFromRibbon(strokes(8, 1));
    expect(ribbonContourCache.misses - misses).to.equal(1);
  });

  it("emits what a full generation emits after a local edit", () => {
    ribbonContourCache.clear();
    generateFromRibbon(strokes(4));
    const reused = generateFromRibbon(strokes(4, 7));
    expect(reused).to.deep.equal(fresh(strokes(4, 7)));
  });

  it("does not reuse across different options", () => {
    ribbonContourCache.clear();
    generateFromRibbon(strokes(2));
    const misses = ribbonContourCache.misses;
    generateFromRibbon(strokes(2), { bulbPreview: true });
    expect(ribbonContourCache.misses - misses).to.equal(2);
  });

  it("hands out results a caller can change without changing the next one", () => {
    ribbonContourCache.clear();
    const first = generateFromRibbon(strokes(1));
    first.contours[0].points[0].x = 9999;
    first.provenance[0].pointMap[0] = null;
    expect(generateFromRibbon(strokes(1))).to.deep.equal(fresh(strokes(1)));
  });

  it("numbers generated contours by their place in this output", () => {
    ribbonContourCache.clear();
    generateFromRibbon(strokes(3));
    const data = strokes(3);
    data.contours.shift();
    const result = generateFromRibbon(data);
    expect(result.provenance.map((entry) => entry.generatedContourIndex)).to.deep.equal(
      [0, 1]
    );
  });
});
