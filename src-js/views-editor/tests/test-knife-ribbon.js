import { expect } from "chai";
import { makeEmptyRibbonData, appendRibbonContour } from "@fontra/core/ribbon-model.js";
import { ribbonKnifePath, sliceRibbon } from "../src/knife-ribbon.js";
import { PathHitTester } from "@fontra/core/path-hit-tester.js";

describe("knife ribbon centerlines", () => {
  for (const closed of [false, true]) {
    it(`cuts a ${closed ? "closed" : "open"} centerline and keeps its metadata`, () => {
      const data = makeEmptyRibbonData();
      appendRibbonContour(data, {
        closed,
        defaultWidth: 74,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      });
      const path = ribbonKnifePath(data);
      const hits = new PathHitTester(path).lineIntersections(
        { x: 50, y: -10 },
        { x: 50, y: 10 }
      );
      expect(hits).to.have.length(1);
      sliceRibbon(data, hits);
      expect(data.contours).to.have.length(closed ? 1 : 2);
      expect(data.contours.every((c) => !c.closed && c.defaultWidth === 74)).to.equal(
        true
      );
      const ends = data.contours.flatMap((c) => [c.points[0], c.points.at(-1)]);
      expect(ends.filter((p) => p.x === 50 && p.y === 0)).to.have.length(2);
      const ids = data.contours.flatMap((c) => c.points.map((p) => p.id));
      expect(new Set(ids).size).to.equal(ids.length);
    });
  }
});

it("uses the target layer geometry at the reference intersection parameter", () => {
  const data = makeEmptyRibbonData();
  appendRibbonContour(data, {
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    closed: false,
  });
  const hits = new PathHitTester(ribbonKnifePath(data)).lineIntersections(
    { x: 50, y: -10 },
    { x: 50, y: 10 }
  );
  const other = structuredClone(data);
  other.contours[0].points[1].x = 200;
  sliceRibbon(other, hits);
  expect(other.contours[0].points.at(-1).x).to.equal(100);
});
it("splits a cubic at every crossing", () => {
  const data = makeEmptyRibbonData();
  appendRibbonContour(data, {
    closed: false,
    points: [
      { x: 0, y: 0 },
      { x: 0, y: 100, type: "cubic" },
      { x: 100, y: 100, type: "cubic" },
      { x: 100, y: 0 },
    ],
  });
  const hits = new PathHitTester(ribbonKnifePath(data)).lineIntersections(
    { x: -10, y: 50 },
    { x: 110, y: 50 }
  );
  expect(hits).to.have.length(2);
  sliceRibbon(data, hits);
  expect(data.contours).to.have.length(3);
  expect(data.contours.every((c) => c.points.length === 4)).to.equal(true);
});

it("records regeneration as one reversible edit", async () => {
  globalThis.window ??= {};
  const { StaticGlyph } = await import("@fontra/core/var-glyph.js");
  const { setRibbonData, getRibbonData } = await import("@fontra/core/ribbon-model.js");
  const { recordChanges } = await import("@fontra/core/change-recorder.js");
  const { applyChange } = await import("@fontra/core/changes.js");
  const { applyRibbonEditInPlace } = await import("../src/ribbon-editing.js");
  const glyph = StaticGlyph.fromObject({});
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
  const original = JSON.stringify(glyph);
  const hits = new PathHitTester(ribbonKnifePath(data)).lineIntersections(
    { x: 50, y: -10 },
    { x: 50, y: 10 }
  );
  const changes = recordChanges(glyph, (proxy) =>
    applyRibbonEditInPlace(proxy, (working) => sliceRibbon(working, hits), {
      replaceContours: true,
    })
  );
  const sliced = JSON.stringify(glyph);
  expect(getRibbonData(glyph).contours).to.have.length(2);
  for (let i = 0; i < 2; i++) {
    applyChange(glyph, changes.rollbackChange);
    expect(JSON.stringify(glyph)).to.equal(original);
    applyChange(glyph, changes.change);
    expect(JSON.stringify(glyph)).to.equal(sliced);
  }
});

it("interpolates asymmetric widths at a cut", () => {
  const data = makeEmptyRibbonData();
  appendRibbonContour(data, {
    closed: false,
    points: [
      { x: 0, y: 0, width: { left: 10, right: 20, linked: false } },
      { x: 100, y: 0, width: { left: 30, right: 60, linked: false } },
    ],
  });
  const hits = new PathHitTester(ribbonKnifePath(data)).lineIntersections(
    { x: 50, y: -10 },
    { x: 50, y: 10 }
  );
  sliceRibbon(data, hits);
  expect(data.contours[0].points.at(-1).width).to.include({
    left: 20,
    right: 40,
    linked: false,
  });
});
