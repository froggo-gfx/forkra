globalThis.window = globalThis.window || {};

import { applyChange } from "@fontra/core/changes.js";
import { getRibbonData, setRibbonData } from "@fontra/core/ribbon-model.js";
import { Transform } from "@fontra/core/transform.js";
import { StaticGlyph } from "@fontra/core/var-glyph.js";
import { expect } from "chai";
import { EditBehaviorFactory } from "../src/edit-behavior.js";
import { editRibbon, makeRibbonPointTargetEntry } from "../src/ribbon-editing.js";

function onCurve(id, x, y, left, right) {
  return {
    id,
    x,
    y,
    type: null,
    smooth: false,
    width: { left, right, linked: false },
    nudge: { left: 0, right: 0 },
    handleOffsets: {},
  };
}

function ribbonGlyph(singleSided, left, right) {
  const glyph = StaticGlyph.fromObject({
    xAdvance: 1000,
    path: { coordinates: [], pointTypes: [], contourInfo: [] },
  });
  setRibbonData(glyph, {
    version: 1,
    nextId: 6,
    generated: [],
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 80,
        singleSided,
        capStyle: "butt",
        points: [
          onCurve(2, 408, 105, left, right),
          { id: 3, x: 745, y: 105, type: "cubic" },
          { id: 4, x: 906, y: 176, type: "cubic" },
          onCurve(5, 936, 338, left, right),
        ],
      },
    ],
  });
  editRibbon(glyph, () => {});
  return glyph;
}

function outlinePoints(path, mirror = false) {
  const points = [];
  for (let i = 0; i < path.numPoints; i++) {
    const [x, y] = path.getPointPosition(i);
    points.push(`${Math.round(mirror ? -x : x)},${Math.round(y)}`);
  }
  return points.sort();
}

function flipWholeContour(glyph) {
  const selection = new Set([2, 3, 4, 5].map((id) => `ribbonPoint/1/${id}`));
  const entry = makeRibbonPointTargetEntry(glyph, selection, "default");
  const behavior = new EditBehaviorFactory(glyph, selection, false, {
    targetEntries: [entry],
  }).getTransformBehavior("default");
  applyChange(
    glyph,
    behavior.makeChangeForTransformation(new Transform(-1, 0, 0, 1, 0, 0))
  );
}

describe("flipping a whole ribbon contour", () => {
  for (const [singleSided, left, right] of [
    ["left", 60, 60],
    ["right", 60, 60],
    [null, 20, 90],
  ]) {
    it(`mirrors the outline and keeps its sides (${singleSided}, ${left}/${right})`, () => {
      const glyph = ribbonGlyph(singleSided, left, right);
      const mirrored = outlinePoints(glyph.path, true);
      flipWholeContour(glyph);
      expect(outlinePoints(glyph.path)).to.deep.equal(mirrored);
      const contour = getRibbonData(glyph).contours[0];
      expect(contour.singleSided ?? null).to.equal(singleSided);
      for (const point of contour.points.filter((point) => !point.type)) {
        expect(point.width.left).to.equal(left);
        expect(point.width.right).to.equal(right);
      }
    });
  }
});
