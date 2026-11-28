import {
  RIBBON_CONVERSION_REFUSALS,
  appendRibbonContourFromPathContour,
  ribbonConversionRefusal,
} from "@fontra/core/ribbon-from-contour.js";
import { generateFromRibbon } from "@fontra/core/ribbon-generator.js";
import { makeEmptyRibbonData } from "@fontra/core/ribbon-model.js";
import { expect } from "chai";

function drawnContour() {
  return {
    isClosed: false,
    points: [
      { x: 0, y: 0 },
      { x: 30, y: 40, type: "cubic" },
      { x: 70, y: 60, type: "cubic" },
      { x: 100, y: 100, smooth: true },
      { x: 200, y: 100 },
    ],
  };
}

describe("ribbon-from-contour", () => {
  describe("refusals", () => {
    it("refuses a contour carrying quadratic off-curve points", () => {
      const contour = {
        isClosed: true,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 50, type: "quad" },
          { x: 100, y: 0 },
        ],
      };
      expect(ribbonConversionRefusal(contour)).to.equal(
        RIBBON_CONVERSION_REFUSALS.QUADRATIC
      );
      expect(
        appendRibbonContourFromPathContour(makeEmptyRibbonData(), contour, {
          width: 60,
        })
      ).to.equal(null);
    });

    it("refuses a contour with no on-curve points", () => {
      const contour = {
        isClosed: true,
        points: [
          { x: 0, y: 0, type: "cubic" },
          { x: 50, y: 50, type: "cubic" },
        ],
      };
      expect(ribbonConversionRefusal(contour)).to.equal(
        RIBBON_CONVERSION_REFUSALS.NO_ON_CURVE_POINTS
      );
    });

    it("accepts an ordinary cubic contour", () => {
      expect(ribbonConversionRefusal(drawnContour())).to.equal(null);
    });
  });

  describe("the copy", () => {
    it("keeps every coordinate, type and smooth flag exactly as drawn", () => {
      const ribbonData = makeEmptyRibbonData();
      const contour = appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
        width: 60,
      });
      expect(contour.points.length).to.equal(5);
      expect(contour.points.map((point) => [point.x, point.y])).to.deep.equal([
        [0, 0],
        [30, 40],
        [70, 60],
        [100, 100],
        [200, 100],
      ]);
      expect(contour.points.map((point) => point.type)).to.deep.equal([
        null,
        "cubic",
        "cubic",
        null,
        null,
      ]);
      expect(contour.points.map((point) => point.smooth)).to.deep.equal([
        false,
        false,
        false,
        true,
        false,
      ]);
    });

    it("carries the closed flag", () => {
      const ribbonData = makeEmptyRibbonData();
      const contour = appendRibbonContourFromPathContour(
        ribbonData,
        { ...drawnContour(), isClosed: true },
        { width: 60 }
      );
      expect(contour.closed).to.equal(true);
    });

    it("writes the width onto every on-curve point, not only onto the contour", () => {
      const ribbonData = makeEmptyRibbonData();
      const contour = appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
        width: 80,
      });
      expect(contour.defaultWidth).to.equal(80);
      for (const point of contour.points) {
        if (point.type) {
          continue;
        }
        expect(point.width.left).to.equal(40);
        expect(point.width.right).to.equal(40);
      }
    });

    it("gives every contour and point an id nothing else in the ribbon holds", () => {
      const ribbonData = makeEmptyRibbonData();
      const first = appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
        width: 60,
      });
      const second = appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
        width: 60,
      });
      const ids = [
        first.id,
        second.id,
        ...first.points.map((point) => point.id),
        ...second.points.map((point) => point.id),
      ];
      expect(new Set(ids).size).to.equal(ids.length);
    });

    it("records the side mode it was given", () => {
      const ribbonData = makeEmptyRibbonData();
      expect(
        appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
          width: 60,
        }).singleSided
      ).to.equal(null);
      expect(
        appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
          width: 60,
          singleSided: "left",
        }).singleSided
      ).to.equal("left");
    });
  });

  describe("what the stroke comes out as", () => {
    it("leaves the drawn contour on one edge when the stroke is single-sided", () => {
      const ribbonData = makeEmptyRibbonData();
      appendRibbonContourFromPathContour(ribbonData, drawnContour(), {
        width: 60,
        singleSided: "left",
      });
      const generated = generateFromRibbon(ribbonData);
      const outline = generated.contours[0].points;
      for (const drawn of drawnContour().points) {
        if (drawn.type) {
          continue;
        }
        const landed = outline.some(
          (point) =>
            Math.abs(point.x - drawn.x) < 0.5 && Math.abs(point.y - drawn.y) < 0.5
        );
        expect(landed, `no outline point at ${drawn.x},${drawn.y}`).to.equal(true);
      }
    });

    it("builds a stroke either side of the drawn contour when it is double-sided", () => {
      const ribbonData = makeEmptyRibbonData();
      appendRibbonContourFromPathContour(ribbonData, drawnContour(), { width: 60 });
      const generated = generateFromRibbon(ribbonData);
      expect(generated.contours.length).to.equal(1);
      const ys = generated.contours[0].points.map((point) => point.y);
      expect(Math.min(...ys)).to.be.at.most(70.5);
      expect(Math.max(...ys)).to.be.at.least(129.5);
    });

    it("emits two contours from a closed drawn contour", () => {
      const ribbonData = makeEmptyRibbonData();
      appendRibbonContourFromPathContour(
        ribbonData,
        {
          isClosed: true,
          points: [
            { x: 0, y: 0 },
            { x: 200, y: 0 },
            { x: 200, y: 200 },
            { x: 0, y: 200 },
          ],
        },
        { width: 40 }
      );
      expect(generateFromRibbon(ribbonData).contours.length).to.equal(2);
    });
  });
});
