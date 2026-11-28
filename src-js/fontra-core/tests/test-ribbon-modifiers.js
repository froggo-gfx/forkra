import { applyChange } from "@fontra/core/changes.js";
import {
  applyFixedEdgePointDelta,
  equalizeEditableGeneratedHandleOffsets,
  equalizeRibbonHandleFromDelta,
  equalizeRibbonHandleToPoint,
  findGeneratedPathAddress,
  getRibbonData,
  getRibbonHandleEqualizeInfo,
  getRibbonSegmentCurvature,
  makeRibbonContour,
  makeRibbonPoint,
  normalizeRibbonData,
  parseRibbonPointKey,
  setRibbonData,
  setRibbonSegmentCurvature,
} from "@fontra/core/ribbon-model.js";
import { Transform } from "@fontra/core/transform.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";
import { EditBehaviorFactory } from "../../views-editor/src/edit-behavior.js";
import {
  createEditableGeneratedHandleTargetEntries,
  editRibbon,
  makeRibbonPointKey,
  makeRibbonPointTargetEntry,
} from "../../views-editor/src/ribbon-editing.js";
import {
  setPanelPointTotalWidth,
  setPanelPointWidthPreset,
} from "../../views-editor/src/ribbon-panel-edits.js";

before(() => {
  globalThis.window = {
    coarseGridSpacing: 1,
    event: null,
  };
});

describe("ribbon point key helpers", () => {
  it("rejects malformed keys instead of returning NaN addresses", () => {
    expect(parseRibbonPointKey("ribbonPoint/10")).to.equal(null);
    expect(parseRibbonPointKey("ribbonPoint/x/1")).to.equal(null);
    expect(parseRibbonPointKey("ribbonPoint/10/1/extra")).to.equal(null);
  });
});

describe("ribbon modifier fixed-edge-point helpers", () => {
  it("moves selected on-curve points and expands the opposite anchored width", () => {
    const original = makeLineRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    const changed = applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/10/1"]),
      "ribbonPoint/10/1",
      { x: 0, y: -10 }
    );

    expect(changed).to.equal(true);
    expect(working.contours[0].points[0]).to.include({ x: 0, y: -10 });
    expect(working.contours[0].points[0].width).to.deep.equal({
      tied: true,
      left: 50,
      right: 50,
      linked: true,
    });
  });

  it("compresses the drag-side anchored width", () => {
    const original = makeLineRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/10/1"]),
      "ribbonPoint/10/1",
      { x: 0, y: -10 },
      { compress: true }
    );

    expect(working.contours[0].points[0]).to.include({ x: 0, y: -10 });
    expect(working.contours[0].points[0].width).to.deep.equal({
      tied: true,
      left: 30,
      right: 30,
      linked: true,
    });
  });

  it("returns false without a clicked point or with a clicked off-curve point", () => {
    const original = makeLineRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    expect(
      applyFixedEdgePointDelta(original, working, new Set(["ribbonPoint/10/1"]), null, {
        x: 0,
        y: -10,
      })
    ).to.equal(false);

    const cubicOriginal = normalizeRibbonData({
      contours: [
        {
          id: 20,
          points: [
            { id: 1, x: 0, y: 0 },
            { id: 2, x: 50, y: 50, type: "cubic" },
            { id: 3, x: 100, y: 0 },
          ],
        },
      ],
    });
    const cubicWorking = normalizeRibbonData(structuredClone(cubicOriginal));
    expect(
      applyFixedEdgePointDelta(
        cubicOriginal,
        cubicWorking,
        new Set(["ribbonPoint/20/2"]),
        "ribbonPoint/20/2",
        { x: 0, y: -10 }
      )
    ).to.equal(false);
  });

  it("moves cubic control points with selected segment endpoints", () => {
    const original = normalizeRibbonData({
      contours: [
        {
          id: 30,
          defaultWidth: 80,
          points: [
            { id: 1, x: 0, y: 0, width: { left: 40, right: 40, linked: true } },
            { id: 2, x: 30, y: 50, type: "cubic" },
            { id: 3, x: 70, y: 50, type: "cubic" },
            { id: 4, x: 100, y: 0, width: { left: 40, right: 40, linked: true } },
          ],
        },
      ],
    });
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/30/1", "ribbonPoint/30/4"]),
      "ribbonPoint/30/1",
      { x: 0, y: -10 },
      { scaleControlPoints: true }
    );

    expect(working.contours[0].points[1]).not.to.include({ x: 30, y: 50 });
    expect(working.contours[0].points[2]).not.to.include({ x: 70, y: 50 });
    expect(working.contours[0].points[1].y).to.be.lessThan(50);
    expect(working.contours[0].points[2].y).to.be.lessThan(50);
  });
});

describe("ribbon modifier equalize helpers", () => {
  it("finds the smooth on-curve and opposite handle for a cubic off-curve", () => {
    const contour = makeSmoothHandleContour();

    expect(getRibbonHandleEqualizeInfo(contour, 2)).to.deep.equal({
      smoothPointId: 1,
      oppositePointId: 3,
      smoothIndex: 1,
      oppositeIndex: 3,
    });
  });

  it("equalizes ribbon handle drag around the smooth point", () => {
    const contour = makeSmoothHandleContour();

    const changed = equalizeRibbonHandleToPoint(contour, 2, { x: 80, y: 0 });

    expect(changed).to.equal(true);
    expect(contour.points[2]).to.include({ x: 80, y: 0 });
    expect(contour.points[3]).to.include({ x: 20, y: 0 });
  });

  it("equalizes ribbon handle arrow nudge while preserving opposite direction", () => {
    const contour = makeSmoothHandleContour();

    const changed = equalizeRibbonHandleFromDelta(contour, 2, { x: 20, y: 0 });

    expect(changed).to.equal(true);
    expect(contour.points[2]).to.include({ x: 80, y: 0 });
    expect(contour.points[3]).to.include({ x: 20, y: 0 });
  });

  it("equalizes editable generated handle lengths around the edgePoint point", () => {
    const point = makeRibbonPoint({
      handleOffsets: {
        leftIn: { x: 0, y: 0, detached: false },
        leftOut: { x: 5, y: 0, detached: false },
      },
    });
    const geometry = {
      edgePointPos: { x: 0, y: 0 },
      draggedPos: { x: 25, y: 0 },
      oppositePos: { x: -10, y: 0 },
      draggedBase: { x: 20, y: 0 },
      oppositeBase: { x: -10, y: 0 },
      draggedDirection: { x: 1, y: 0 },
      draggedDetached: false,
      oppositeDetached: false,
    };

    const changed = equalizeEditableGeneratedHandleOffsets(
      point,
      "left",
      "out",
      { x: 15, y: 0 },
      geometry
    );

    expect(changed).to.equal(true);
    expect(point.handleOffsets.leftOut).to.deep.equal({
      x: 20,
      y: 0,
      detached: false,
    });
    expect(point.handleOffsets.leftIn).to.deep.equal({
      x: -30,
      y: 0,
      detached: false,
    });
  });

  it("equalize can move the dragged handle inside its base position", () => {
    const point = makeRibbonPoint({
      handleOffsets: {
        leftIn: { x: 0, y: 0, detached: false },
        leftOut: { x: 0, y: 0, detached: false },
      },
    });
    const geometry = {
      edgePointPos: { x: 0, y: 0 },
      draggedPos: { x: 20, y: 0 },
      oppositePos: { x: -20, y: 0 },
      draggedBase: { x: 20, y: 0 },
      oppositeBase: { x: -20, y: 0 },
      draggedDirection: { x: 1, y: 0 },
      draggedDetached: false,
      oppositeDetached: false,
    };

    const changed = equalizeEditableGeneratedHandleOffsets(
      point,
      "left",
      "out",
      { x: -15, y: 0 },
      geometry
    );

    expect(changed).to.equal(true);
    expect(point.handleOffsets.leftOut).to.deep.equal({
      x: -15,
      y: 0,
      detached: false,
    });
    expect(point.handleOffsets.leftIn).to.deep.equal({
      x: 15,
      y: 0,
      detached: false,
    });
  });
});

describe("ribbon modifier target-entry parity fixtures", () => {
  it("applies fixed-edge-point ribbon point movement through target-entry persistence", () => {
    const layer = makeLayerGlyph(makeLineRibbon());
    const selection = new Set(["ribbonPoint/10/1"]);
    const targetEntry = makeRibbonPointTargetEntry(
      layer,
      selection,
      "fixed-edge-point",
      getRibbonData(layer),
      { clickedRibbonPointKey: makeRibbonPointKey(10, 1) }
    );
    const behavior = new EditBehaviorFactory(layer, selection, false, {
      targetEntries: [targetEntry],
    }).getBehavior("fixed-edge-point");

    applyChange(layer, behavior.makeChangeForDelta({ x: 0, y: -10 }));

    const point = getRibbonData(layer).contours[0].points[0];
    expect(point).to.include({ x: 0, y: -10 });
    expect(point.width).to.deep.equal({
      left: 50,
      right: 50,
      linked: true,
      tied: true,
    });
    expect(layer.path.numContours).to.be.greaterThan(0);
  });

  it("applies fixed-edge-point-compress ribbon point movement through target-entry persistence", () => {
    const layer = makeLayerGlyph(makeLineRibbon());
    const selection = new Set(["ribbonPoint/10/1"]);
    const targetEntry = makeRibbonPointTargetEntry(
      layer,
      selection,
      "fixed-edge-point-compress",
      getRibbonData(layer),
      { clickedRibbonPointKey: makeRibbonPointKey(10, 1) }
    );
    const behavior = new EditBehaviorFactory(layer, selection, false, {
      targetEntries: [targetEntry],
    }).getBehavior("fixed-edge-point-compress");

    applyChange(layer, behavior.makeChangeForDelta({ x: 0, y: -10 }));

    const point = getRibbonData(layer).contours[0].points[0];
    expect(point).to.include({ x: 0, y: -10 });
    expect(point.width).to.deep.equal({
      left: 30,
      right: 30,
      linked: true,
      tied: true,
    });
  });

  it("ignores fixed-edge-point ribbon point selections on layers without ribbon data", () => {
    const layer = makeLayerGlyph();

    expect(
      makeRibbonPointTargetEntry(
        layer,
        new Set(["ribbonPoint/10/1"]),
        "fixed-edge-point",
        null,
        { clickedRibbonPointKey: makeRibbonPointKey(10, 1) }
      )
    ).to.equal(null);
  });

  it("equalizes ribbon handles through target-entry persistence", () => {
    const layer = makeLayerGlyph(
      normalizeRibbonData({
        contours: [
          makeRibbonContour({
            id: 40,
            points: makeSmoothHandleContour().points,
          }),
        ],
      })
    );
    const selection = new Set(["ribbonPoint/40/2"]);
    const targetEntry = makeRibbonPointTargetEntry(
      layer,
      selection,
      "equalize",
      getRibbonData(layer)
    );
    const behavior = new EditBehaviorFactory(layer, selection, false, {
      targetEntries: [targetEntry],
    }).getBehavior("equalize");

    applyChange(layer, behavior.makeChangeForDelta({ x: 20, y: 0 }));

    const points = getRibbonData(layer).contours[0].points;
    expect(points[2]).to.include({ x: 80, y: 0 });
    expect(points[3]).to.include({ x: 20, y: 0 });
  });

  it("mirrors a whole one-sided contour by reversing its direction and keeping its side", () => {
    const source = makeSmoothHandleContour();
    for (const point of source.points) point.y = point.x / 2;
    const layer = makeLayerGlyph(
      normalizeRibbonData({
        contours: [{ ...source, singleSided: "left" }],
      })
    );
    const original = structuredClone(getRibbonData(layer).contours[0].points);
    const selection = new Set([
      "ribbonPoint/40/4",
      "ribbonPoint/40/1",
      "ribbonPoint/40/5",
    ]);
    const targetEntry = makeRibbonPointTargetEntry(
      layer,
      selection,
      "default",
      getRibbonData(layer)
    );
    const behavior = new EditBehaviorFactory(layer, selection, false, {
      targetEntries: [targetEntry],
    }).getTransformBehavior("default");

    applyChange(
      layer,
      behavior.makeChangeForTransformation(new Transform().scale(1, -1))
    );

    const contour = getRibbonData(layer).contours[0];
    expect(contour.singleSided).to.equal("left");
    expect(contour.points.map(({ id, x, y }) => ({ id, x, y }))).to.deep.equal(
      original.reverse().map(({ id, x, y }) => ({ id, x, y: -y + 0 }))
    );
  });

  it("bounds editable generated handle equalization through the live target-entry path", () => {
    const layer = makeLayerGlyph(makeEditableGeneratedHandleRibbon());
    editRibbon(layer, () => {});
    const selection = new Set(["editableGeneratedHandle/80/4/left/out"]);
    const targetEntries = createEditableGeneratedHandleTargetEntries(
      layer,
      selection,
      "alternate",
      { referenceRibbonData: getRibbonData(layer) }
    );
    const behavior = new EditBehaviorFactory(layer, selection, false, {
      targetEntries,
    }).getBehavior("alternate");

    const positionOf = (role) => {
      const pathAddress = findGeneratedPathAddress(
        getRibbonData(layer),
        80,
        4,
        "left",
        role
      );
      return layer.path.getPoint(
        layer.path.getAbsolutePointIndex(
          pathAddress.pathContourIndex,
          pathAddress.contourPointIndex
        )
      );
    };
    const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const edgePointBefore = positionOf("onCurve");
    const outBefore = positionOf("out");
    const baseOutLength = distance(outBefore, edgePointBefore);
    const inward = {
      x: ((edgePointBefore.x - outBefore.x) / baseOutLength) * 10,
      y: ((edgePointBefore.y - outBefore.y) / baseOutLength) * 10,
    };

    applyChange(layer, behavior.makeChangeForDelta(inward));

    const edgePoint = positionOf("onCurve");
    const outLength = distance(positionOf("out"), edgePoint);
    const inLength = distance(positionOf("in"), edgePoint);
    expect(inLength).to.be.closeTo(30, 0.001);
    expect(inLength).to.be.lessThan(outLength);
    expect(outLength).to.be.lessThan(baseOutLength);
  });
});

describe("fixed-edge-point drag geometry", () => {
  it("offsets a curved segment instead of shearing its handles", () => {
    const original = makeArcRibbon();
    const working = normalizeRibbonData(structuredClone(original));
    const radiusBefore = midRadius(original.contours[0].points);

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/50/1", "ribbonPoint/50/4"]),
      "ribbonPoint/50/1",
      { x: 20, y: 0 }
    );

    const points = working.contours[0].points;
    expect(points[0]).to.include({ x: 120, y: 0 });
    expect(points[3]).to.include({ x: 0, y: 120 });
    expect(midRadius(points) - radiusBefore).to.be.closeTo(20, 0.6);
  });

  it("carries a tension point's whole straight, not just the dragged end", () => {
    const original = makeTensionPointRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/60/1"]),
      "ribbonPoint/60/1",
      { x: 0, y: -10 }
    );

    const points = working.contours[0].points;
    expect(points[0]).to.include({ x: 0, y: -10 });
    expect(points[1]).to.include({ x: 100, y: -10 });
    expect(points[1].width.right).to.equal(points[0].width.right);
  });

  it("changes only the width on a single-sided contour", () => {
    const original = makeSingleSidedRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/70/1", "ribbonPoint/70/2"]),
      "ribbonPoint/70/1",
      { x: 0, y: -10 }
    );

    const before = original.contours[0].points[0];
    const after = working.contours[0].points[0];
    expect(after).to.include({ x: before.x, y: before.y });
    expect(after.width.left + after.width.right).to.equal(
      before.width.left + before.width.right + 10
    );
  });

  const distributionOf = (point) => {
    const total = point.width.left + point.width.right;
    return total > 0 ? ((point.width.left - point.width.right) / total) * 100 : 0;
  };

  it("leaves the width distribution alone on a single-sided contour", () => {
    const original = makeSingleSidedRibbon();
    original.contours[0].points[0].width = { left: 60, right: 20 };
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/70/1", "ribbonPoint/70/2"]),
      "ribbonPoint/70/1",
      { x: 0, y: -10 }
    );

    const after = working.contours[0].points[0];
    expect(after.width.left + after.width.right).to.equal(90);
    // Whole-unit sides: 60/20 at total 90 wants 67.5/22.5 and lands on 68/22. One unit is 100/total percent (1.2 here).
    expect(distributionOf(after)).to.be.closeTo(
      distributionOf(original.contours[0].points[0]),
      100 / 90
    );
  });

  it("stops a single-sided drag at a total width of 2, not at the far side's", () => {
    const original = makeSingleSidedRibbon();
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/70/1", "ribbonPoint/70/2"]),
      "ribbonPoint/70/1",
      { x: 0, y: 500 }
    );

    for (const point of working.contours[0].points) {
      expect(point.width.left + point.width.right).to.equal(2);
    }
  });

  it("holds a point still once its own edgePoint is at the floor", () => {
    const original = makeLineRibbon();
    original.contours[0].points[0].width = { left: 40, right: 40 };
    original.contours[0].points[1].width = { left: 4, right: 4 };
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/10/1", "ribbonPoint/10/2"]),
      "ribbonPoint/10/1",
      { x: 0, y: 20 },
      { compress: true }
    );

    const [wide, narrow] = working.contours[0].points;
    expect(narrow.width.right).to.equal(1);
    expect(narrow.y).to.equal(original.contours[0].points[1].y + 3);
    expect(wide.width.right).to.equal(20);
    expect(wide.y).to.equal(original.contours[0].points[0].y + 20);
  });

  it("stops the handles too, not just the on-curves", () => {
    const atTheFloor = makeArcRibbon();
    for (const point of atTheFloor.contours[0].points) {
      point.width = { left: 12, right: 12, linked: true };
    }
    const selection = new Set(["ribbonPoint/50/1", "ribbonPoint/50/4"]);
    const drag = (magnitude) => {
      const working = normalizeRibbonData(structuredClone(atTheFloor));
      applyFixedEdgePointDelta(
        atTheFloor,
        working,
        selection,
        "ribbonPoint/50/1",
        { x: magnitude, y: 0 },
        { compress: true }
      );
      return working.contours[0].points;
    };

    expect(drag(200)).to.deep.equal(drag(11));
  });

  it("stops on whichever of the two sides runs out first", () => {
    const original = makeLineRibbon();
    original.contours[0].points[0].width = { left: 60, right: 10, linked: true };
    original.contours[0].points[1].width = { left: 60, right: 10, linked: true };
    const working = normalizeRibbonData(structuredClone(original));

    applyFixedEdgePointDelta(
      original,
      working,
      new Set(["ribbonPoint/10/1", "ribbonPoint/10/2"]),
      "ribbonPoint/10/1",
      { x: 0, y: -40 },
      { compress: true }
    );

    for (const point of working.contours[0].points) {
      expect(point.width.right).to.equal(1);
      expect(point.width.left).to.equal(51);
    }
  });
});

function midRadius(points) {
  const [p0, p1, p2, p3] = points;
  const at = (a, b, c, d) => (a + 3 * b + 3 * c + d) / 8;
  return Math.hypot(at(p0.x, p1.x, p2.x, p3.x), at(p0.y, p1.y, p2.y, p3.y));
}

function makeArcRibbon() {
  return normalizeRibbonData({
    contours: [
      makeRibbonContour({
        id: 50,
        defaultWidth: 80,
        points: [
          makeRibbonPoint({ id: 1, x: 100, y: 0 }),
          makeRibbonPoint({ id: 2, x: 100, y: 55, type: "cubic" }),
          makeRibbonPoint({ id: 3, x: 55, y: 100, type: "cubic" }),
          makeRibbonPoint({ id: 4, x: 0, y: 100 }),
        ],
      }),
    ],
  });
}

function makeTensionPointRibbon() {
  return normalizeRibbonData({
    contours: [
      makeRibbonContour({
        id: 60,
        defaultWidth: 80,
        points: [
          makeRibbonPoint({ id: 1, x: 0, y: 0 }),
          makeRibbonPoint({ id: 2, x: 100, y: 0, smooth: true }),
          makeRibbonPoint({ id: 3, x: 150, y: 0, type: "cubic" }),
          makeRibbonPoint({ id: 4, x: 200, y: 100 }),
        ],
      }),
    ],
  });
}

function makeSingleSidedRibbon() {
  return normalizeRibbonData({
    contours: [
      makeRibbonContour({
        id: 70,
        defaultWidth: 80,
        singleSided: "left",
        points: [
          makeRibbonPoint({ id: 1, x: 0, y: 0 }),
          makeRibbonPoint({ id: 2, x: 100, y: 0 }),
        ],
      }),
    ],
  });
}

function makeLineRibbon() {
  return normalizeRibbonData({
    contours: [
      makeRibbonContour({
        id: 10,
        defaultWidth: 80,
        points: [
          makeRibbonPoint({
            id: 1,
            x: 0,
            y: 0,
            width: { left: 40, right: 40, linked: true },
          }),
          makeRibbonPoint({
            id: 2,
            x: 100,
            y: 0,
            width: { left: 40, right: 40, linked: true },
          }),
        ],
      }),
    ],
  });
}

function makeSmoothHandleContour() {
  return makeRibbonContour({
    id: 40,
    points: [
      makeRibbonPoint({ id: 4, x: 0, y: 0 }),
      makeRibbonPoint({ id: 1, x: 50, y: 0, smooth: true }),
      makeRibbonPoint({ id: 2, x: 60, y: 0, type: "cubic" }),
      makeRibbonPoint({ id: 3, x: 40, y: 0, type: "cubic" }),
      makeRibbonPoint({ id: 5, x: 100, y: 0 }),
    ],
  });
}

function makeLayerGlyph(ribbonData = null) {
  const layer = {
    path: new VarPackedPath(),
    components: [],
    anchors: [],
    guidelines: [],
    customData: {},
  };
  if (ribbonData) {
    setRibbonData(layer, ribbonData);
  }
  return layer;
}

describe("direct handle drags override a stored curvature", () => {
  const dragHandle = (layer, role, delta) => {
    const selection = new Set([`editableGeneratedHandle/80/4/left/${role}`]);
    const targetEntries = createEditableGeneratedHandleTargetEntries(
      layer,
      selection,
      "generated-handle-move",
      { referenceRibbonData: getRibbonData(layer) }
    );
    expect(targetEntries).to.have.length(1);
    applyChange(layer, targetEntries[0].makeChangeForDelta(delta));
  };

  const pointById = (layer, id) =>
    getRibbonData(layer).contours[0].points.find((point) => point.id === id);

  const pin = (layer, id) => getRibbonSegmentCurvature(pointById(layer, id), "left");

  const makePinnedLayer = () => {
    const layer = makeLayerGlyph(makeEditableGeneratedHandleRibbon());
    editRibbon(layer, (working) => {
      for (const id of [1, 4]) {
        setRibbonSegmentCurvature(
          working.contours[0].points.find((point) => point.id === id),
          "left",
          0.6
        );
      }
    });
    return layer;
  };

  it("clears the pin of the segment an out handle leaves", () => {
    const layer = makePinnedLayer();
    expect(pin(layer, 4)).to.equal(0.6);
    dragHandle(layer, "out", { x: 4, y: -3 });
    expect(pin(layer, 4)).to.equal(null);
    expect(pin(layer, 1)).to.equal(0.6);
  });

  it("clears the pin of the segment an in handle arrives on", () => {
    const layer = makePinnedLayer();
    dragHandle(layer, "in", { x: 4, y: -3 });
    expect(pin(layer, 1)).to.equal(null);
    expect(pin(layer, 4)).to.equal(0.6);
  });

  const generatedPosition = (layer, pointId, role) => {
    const pathAddress = findGeneratedPathAddress(
      getRibbonData(layer),
      80,
      pointId,
      "left",
      role
    );
    return layer.path.getPoint(
      layer.path.getAbsolutePointIndex(
        pathAddress.pathContourIndex,
        pathAddress.contourPointIndex
      )
    );
  };

  it("holds both of the segment's handles still while the pin is discarded", () => {
    const layer = makePinnedLayer();
    const before = [
      generatedPosition(layer, 4, "out"),
      generatedPosition(layer, 7, "in"),
    ];
    dragHandle(layer, "out", { x: 0, y: 0 });
    expect(pin(layer, 4)).to.equal(null);
    expect(generatedPosition(layer, 4, "out")).to.deep.equal(before[0]);
    expect(generatedPosition(layer, 7, "in")).to.deep.equal(before[1]);
  });
});

function makeEditableGeneratedHandleRibbon() {
  return normalizeRibbonData({
    contours: [
      makeRibbonContour({
        id: 80,
        defaultWidth: 80,
        points: [
          makeRibbonPoint({ id: 1, x: 0, y: 0 }),
          makeRibbonPoint({ id: 2, x: 30, y: 40, type: "cubic" }),
          makeRibbonPoint({ id: 3, x: 70, y: 40, type: "cubic" }),
          makeRibbonPoint({
            id: 4,
            x: 100,
            y: 0,
            smooth: true,
            editable: { left: true },
          }),
          makeRibbonPoint({ id: 5, x: 130, y: -40, type: "cubic" }),
          makeRibbonPoint({ id: 6, x: 170, y: -40, type: "cubic" }),
          makeRibbonPoint({ id: 7, x: 200, y: 0 }),
        ],
      }),
    ],
  });
}

describe("a width written to one tied edgePoint", () => {
  const editOnLayer = (layer) => ({
    sceneSettings: { editLayerName: "a" },
    getEditingLayerFromGlyphLayers: (layers) => layers,
    editGlyph: (edit) => edit(() => {}, { layers: { a: layer } }),
  });

  const makeTiedRibbon = () =>
    normalizeRibbonData({
      contours: [
        makeRibbonContour({
          id: 10,
          defaultWidth: 80,
          points: [
            makeRibbonPoint({ id: 1, x: 0, y: 0 }),
            makeRibbonPoint({ id: 2, x: 100, y: 0, smooth: true }),
            makeRibbonPoint({ id: 3, x: 150, y: 0, type: "cubic" }),
            makeRibbonPoint({ id: 4, x: 200, y: 50, type: "cubic" }),
            makeRibbonPoint({ id: 5, x: 200, y: 100 }),
          ],
        }),
      ],
    });

  it("applies a preset in full to both edgePoints", async () => {
    const layer = makeLayerGlyph(makeTiedRibbon());
    await setPanelPointWidthPreset(
      editOnLayer(layer),
      [{ contourId: 10, pointId: 1 }],
      { name: "Wide", width: 120, side: "both" },
      "preset"
    );
    const [first, second] = getRibbonData(layer).contours[0].points;
    expect(first.width).to.include({ left: 60, right: 60 });
    expect(second.width).to.include({ left: 60, right: 60 });
  });

  it("applies a typed total in full to both edgePoints", async () => {
    const layer = makeLayerGlyph(makeTiedRibbon());
    await setPanelPointTotalWidth(
      editOnLayer(layer),
      [{ contourId: 10, pointId: 2 }],
      100,
      "total"
    );
    const [first, second] = getRibbonData(layer).contours[0].points;
    expect(first.width).to.include({ left: 50, right: 50 });
    expect(second.width).to.include({ left: 50, right: 50 });
  });
});
