import { expect } from "chai";
import {
  makeEmptyRibbonData,
  appendRibbonContour,
  getRibbonData,
  setRibbonData,
  makeRibbonEdgePointKey,
} from "../src/ribbon-model.js";
import { FONTRA_INTERNAL_SECTIONS } from "../src/fontra-internal-schema.js";

describe("ribbon code and storage names", () => {
  it("stores the ribbon section", () => {
    const data = makeEmptyRibbonData();
    const contour = appendRibbonContour(data, {
      closed: false,
      points: [
        { x: 0, y: 0, edgePointAngleLock: "vertical" },
        { x: 100, y: 0 },
      ],
    });
    const glyph = {};
    setRibbonData(glyph, data);
    expect(FONTRA_INTERNAL_SECTIONS.RIBBON).to.equal("ribbon");
    expect(FONTRA_INTERNAL_SECTIONS.RIBBON_DEFAULTS).to.equal("ribbonDefaults");
    expect(glyph.customData["fontra.internal"]).to.have.property("ribbon");
    expect(getRibbonData(glyph).contours).to.have.length(1);
    const storedPoint =
      glyph.customData["fontra.internal"].ribbon.contours[0].points[0];
    expect(storedPoint.edgePointAngleLock).to.equal("vertical");
    expect(storedPoint).not.to.have.property("ribAngleLock");
    const key = makeRibbonEdgePointKey(contour.id, contour.points[0].id, "left");
    expect(key).to.match(/^ribbonEdgePoint\//);
  });
  it("does not load the former data section", () => {
    const legacyKey = "skeleton";
    expect(
      getRibbonData({
        customData: {
          "fontra.internal": { [legacyKey]: { version: 1, contours: [] } },
        },
      })
    ).to.equal(null);
  });
});
