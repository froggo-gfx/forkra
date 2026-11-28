import { applyChange } from "@fontra/core/changes.js";
import {
  getRibbonData,
  makeRibbonContour,
  makeRibbonPoint,
  normalizeRibbonData,
  setRibbonData,
} from "@fontra/core/ribbon-model.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";
import {
  createPointSlideTargetEntries,
  getPointSlideBehaviorName,
  POINT_SLIDE_BEHAVIOR_NAME,
} from "../../views-editor/src/point-slide-editing.js";
import {
  editRibbon,
  makeRibbonPointKey,
} from "../../views-editor/src/ribbon-editing.js";

before(() => {
  globalThis.window = { coarseGridSpacing: 1, event: null };
});

function makeLayer() {
  const layer = {
    path: new VarPackedPath(),
    components: [],
    anchors: [],
    guidelines: [],
    customData: {},
  };
  setRibbonData(
    layer,
    normalizeRibbonData({
      contours: [
        makeRibbonContour({
          id: 40,
          points: [
            makeRibbonPoint({ id: 1, x: 0, y: 0 }),
            makeRibbonPoint({ id: 11, x: 0, y: 55.23, type: "cubic" }),
            makeRibbonPoint({ id: 12, x: 44.77, y: 100, type: "cubic" }),
            makeRibbonPoint({ id: 2, x: 100, y: 100, smooth: true }),
            makeRibbonPoint({ id: 21, x: 155.23, y: 100, type: "cubic" }),
            makeRibbonPoint({ id: 22, x: 200, y: 55.23, type: "cubic" }),
            makeRibbonPoint({ id: 3, x: 200, y: 0 }),
          ],
        }),
      ],
    })
  );
  editRibbon(layer, () => {});
  return layer;
}

const contourOf = (layer) => getRibbonData(layer).contours[0];

function slide(layer, delta) {
  const selection = new Set([makeRibbonPointKey(40, 2)]);
  const entries = createPointSlideTargetEntries(layer, selection, {
    referenceRibbonData: getRibbonData(layer),
    initialPointer: { x: 100, y: 100 },
    isPrimary: true,
    session: {},
  });
  expect(entries).to.have.length(1);
  const change = entries[0].makeChangeForDelta(delta);
  applyChange(layer, change);
  return entries[0];
}

describe("point slide on a ribbon centerline", () => {
  it("engages on a single ribbon point under V", () => {
    const layer = makeLayer();
    const name = getPointSlideBehaviorName(
      { pointSlideMode: true },
      new Set(["ribbonPoint"]),
      new Set([makeRibbonPointKey(40, 2)]),
      layer
    );
    expect(name).to.equal(POINT_SLIDE_BEHAVIOR_NAME);
    expect(
      getPointSlideBehaviorName(
        { pointSlideMode: true },
        new Set(["ribbonPoint"]),
        new Set([makeRibbonPointKey(40, 1)]),
        layer
      )
    ).to.equal(POINT_SLIDE_BEHAVIOR_NAME);
  });

  it("slides the point along the centerline and regenerates the outline", () => {
    const layer = makeLayer();
    const outlineBefore = JSON.stringify(layer.path);
    slide(layer, { x: -70, y: -30 });
    const points = contourOf(layer).points;
    expect(points.map((point) => point.id)).to.deep.equal([1, 11, 12, 2, 21, 22, 3]);
    const moved = points[3];
    expect(moved.x).to.be.lessThan(100);
    expect(moved.smooth).to.equal(true);
    expect(Math.hypot(moved.x - 100, moved.y)).to.be.closeTo(100, 1);
    expect(points[0]).to.deep.include({ x: 0, y: 0 });
    expect(points[6]).to.deep.include({ x: 200, y: 0 });
    expect(JSON.stringify(layer.path)).to.not.equal(outlineBefore);
  });

  it("refits the far segment as the point slides", () => {
    const layer = makeLayer();
    const handleOf = (id) => {
      const point = contourOf(layer).points.find((entry) => entry.id === id);
      return { x: point.x, y: point.y };
    };
    const before = [handleOf(21), handleOf(22)];
    slide(layer, { x: -70, y: -30 });
    const after = [handleOf(21), handleOf(22)];
    const moved = before.map((point, i) =>
      Math.hypot(after[i].x - point.x, after[i].y - point.y)
    );
    expect(Math.max(...moved)).to.be.greaterThan(1);
  });

  it("rolls the whole gesture back", () => {
    const layer = makeLayer();
    const before = JSON.stringify(getRibbonData(layer));
    const entry = slide(layer, { x: -70, y: -30 });
    applyChange(layer, entry.rollbackChange);
    expect(JSON.stringify(getRibbonData(layer))).to.equal(before);
  });
});
