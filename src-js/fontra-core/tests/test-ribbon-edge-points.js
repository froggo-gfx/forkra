import { applyChange } from "@fontra/core/changes.js";
import { generateFromRibbon } from "@fontra/core/ribbon-generator.js";
import {
  applyRibbonEdgePointExecutorResult,
  createRibbonEdgePointExecutor,
  findGeneratedPathAddress,
  getEffectiveEdgePointHalfWidth,
  getGeneratedSegmentCurvature,
  getRibbonContour,
  getRibbonData,
  getRibbonEdgePointAddress,
  getRibbonPointHalfWidth,
  getRibbonEdgePointEndpoints,
  getRibbonEdgePointPosition,
  isRibbonSideLocked,
  isRibbonSideLockedAtAll,
  setRibbonPointSideWidth,
  setRibbonPointTotalWidth,
  setRibbonPointWidthFromSide,
  setRibbonSegmentCurvature,
  setRibbonSideLocked,
  getTiedEdgePointGroup,
  makeRibbonContour,
  makeRibbonPoint,
  normalizeRibbonData,
  setRibbonData,
  setRibbonHandleDetached,
  setRibbonHandleOffset,
} from "@fontra/core/ribbon-model.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";
import {
  createEditableGeneratedPointTargetEntries,
  createRibbonEdgePointTargetEntries,
  editRibbon,
  ribbonEdgePointBehaviorShowsWidth,
} from "../../views-editor/src/ribbon-editing.js";
import { computeEdgePointDetachConversions } from "../../views-editor/src/ribbon-panel-edits.js";

describe("ribbon edgePoint executor", () => {
  const makeAddress = (side, pointData = {}) => {
    const ribbon = normalizeRibbonData({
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
              ...pointData,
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
    return getRibbonEdgePointAddress(ribbon, 10, 1, side);
  };

  const makeDelta = (address, side, normalAmount, tangentAmount) => {
    const n = address.normal;
    const t = { x: -n.y, y: n.x };
    const normalSign = side === "left" ? 1 : -1;
    return {
      x: normalSign * normalAmount * n.x + tangentAmount * t.x,
      y: normalSign * normalAmount * n.y + tangentAmount * t.y,
    };
  };

  it("free drag on an unlocked edgePoint changes width only, never nudge", () => {
    const address = makeAddress("left");
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(50);
    expect(result.nudge).to.equal(0);
  });

  it("edge-point-tangent drag on an unlocked edgePoint changes nudge only", () => {
    const address = makeAddress("left");
    const executor = createRibbonEdgePointExecutor(address, "edge-point-tangent");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(7);
  });

  it("tangent constrain mode on an unlocked edgePoint changes nudge only", () => {
    const address = makeAddress("left");
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7), {
      constrainMode: "tangent",
    });

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(7);
  });

  it("slide-locked edgePoints never nudge, even under edge-point-tangent", () => {
    const address = makeAddress("left", { locked: { left: { slide: true } } });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-tangent");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(0);
  });

  it("alt-drag interpolation slides nudge without carrying handles", () => {
    const address = makeAddress("left", {
      handleOffsets: {
        leftIn: { x: 3, y: 0 },
        leftOut: { x: -2, y: 0 },
      },
    });
    const n = address.normal;
    const tangent = { x: -n.y, y: n.x };
    const executor = createRibbonEdgePointExecutor(address, "edge-point-interpolate", {
      interpolationAxis: {
        dir: tangent,
        hasHandle: { in: true, out: true },
      },
    });

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(7);
    expect(result).to.not.have.property("handleOffsets");
  });

  it("interpolation without an axis falls back to pure tangent nudge", () => {
    const address = makeAddress("left");
    const executor = createRibbonEdgePointExecutor(address, "edge-point-interpolate");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(7);
  });

  it("interpolation on a slide-locked edgePoint does nothing at all", () => {
    const address = makeAddress("left", { locked: { left: { slide: true } } });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-interpolate");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7));

    expect(result.halfWidth).to.equal(40);
    expect(result.nudge).to.equal(0);
    expect(result.handleNudge).to.equal(0);
  });

  it("applying an interpolation result leaves handle offsets unchanged", () => {
    const address = makeAddress("left", {
      handleOffsets: { leftOut: { x: 0, y: 0 } },
    });
    const n = address.normal;
    const tangent = { x: -n.y, y: n.x };
    const executor = createRibbonEdgePointExecutor(address, "edge-point-interpolate", {
      interpolationAxis: { dir: tangent, hasHandle: { out: true } },
    });

    const result = executor.applyDelta(makeDelta(address, "left", 0, 5));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.nudge.left).to.equal(5);
    expect(address.point.handleOffsets.leftOut).to.deep.include({
      x: 0,
      y: 0,
    });
    expect(address.point.handleOffsets.leftIn).to.equal(undefined);
  });

  it("applying an executor result persists nudge only for unlocked sides", () => {
    const address = makeAddress("right");
    const executor = createRibbonEdgePointExecutor(address, "edge-point-tangent");

    const result = executor.applyDelta(makeDelta(address, "right", 0, -5));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.nudge.right).to.equal(-5);
    expect(address.point.width.right).to.equal(40);
  });

  it("a linked edgePoint drag keeps the width distribution", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 20, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    // 70 on a 75/25 split: the far side follows in proportion, not by ten.
    expect(address.point.width.left).to.equal(70);
    expect(address.point.width.right).to.equal(23);
  });

  it("a linked edgePoint drag leaves a zero far side at zero", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 0, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.left).to.equal(70);
    expect(address.point.width.right).to.equal(0);
  });

  it("a edgePoint with no width of its own refuses a linked drag", () => {
    const address = makeAddress("right", {
      width: { left: 60, right: 0, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "right", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.right).to.equal(0);
    expect(address.point.width.left).to.equal(60);
  });

  it("an unlinked edgePoint drag still moves one side alone", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 20, linked: false },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-default");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.left).to.equal(70);
    expect(address.point.width.right).to.equal(20);
  });

  it("an independent edgePoint drag leaves the linked far side where it stands", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 20, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-independent");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.left).to.equal(70);
    expect(address.point.width.right).to.equal(20);
    expect(address.point.width.linked).to.equal(true);
  });

  it("an independent edgePoint drag lifts a zero side off the centerline", () => {
    const address = makeAddress("right", {
      width: { left: 60, right: 0, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-independent");

    const result = executor.applyDelta(makeDelta(address, "right", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.right).to.equal(10);
    expect(address.point.width.left).to.equal(60);
  });

  it("an independent edgePoint drag still refuses a width-locked side", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 20, linked: true },
      locked: { left: { width: true } },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-independent");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 0));
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.left).to.equal(60);
    expect(address.point.width.right).to.equal(20);
  });

  it("an independent edgePoint drag still slides on the tangent under Z", () => {
    const address = makeAddress("left", {
      width: { left: 60, right: 20, linked: true },
    });
    const executor = createRibbonEdgePointExecutor(address, "edge-point-independent");

    const result = executor.applyDelta(makeDelta(address, "left", 10, 7), {
      constrainMode: "tangent",
    });
    applyRibbonEdgePointExecutorResult(address, result);

    expect(address.point.width.left).to.equal(60);
    expect(address.point.width.right).to.equal(20);
    expect(result.nudge).to.equal(7);
  });
});

describe("a curvature pin on a corner-cut segment", () => {
  const makeCornerRibbon = () =>
    normalizeRibbonData({
      contours: [
        makeRibbonContour({
          id: 12,
          closed: false,
          defaultWidth: 60,
          capStyle: "butt",
          points: [
            makeRibbonPoint({
              id: 15,
              x: 443,
              y: 168,
              width: { left: 40, right: 40, linked: true },
              edgePointAngleLock: "horizontal",
            }),
            makeRibbonPoint({ id: 16, x: 443, y: 470, type: "cubic" }),
            makeRibbonPoint({ id: 17, x: 264, y: 436, type: "cubic" }),
            makeRibbonPoint({
              id: 14,
              x: 223,
              y: 168,
              width: { left: 24, right: 21, linked: false },
              edgePointAngleLock: "horizontal",
            }),
            makeRibbonPoint({ id: 18, x: 170, y: 439, type: "cubic" }),
            makeRibbonPoint({ id: 19, x: 88, y: 512, type: "cubic" }),
            makeRibbonPoint({
              id: 13,
              x: 88,
              y: 168,
              width: { left: 48, right: 40, linked: true },
            }),
          ],
        }),
      ],
    });

  const generatedSegments = (ribbon) => {
    const generated = generateFromRibbon(ribbon);
    const found = new Map();
    for (const [contourIndex, entry] of (generated.provenance || []).entries()) {
      const points = generated.contours[contourIndex].points;
      const pointMap = entry.pointMap || [];
      for (let i = 0; i + 3 < points.length; i++) {
        const indices = [i, i + 1, i + 2, i + 3];
        const quad = indices.map((k) => points[k]);
        if (quad[0].type || quad[3].type) continue;
        if (quad[1].type !== "cubic" || quad[2].type !== "cubic") continue;
        const provenance = indices.map((k) => pointMap[k]);
        const start = provenance[provenance[1]?.role === "out" ? 0 : 3];
        if (start?.ribbonPointId === undefined) continue;
        found.set(`${start.ribbonPointId}/${start.side}`, {
          points: quad.map((p) => ({ x: p.x, y: p.y, type: p.type })),
          provenance,
        });
      }
    }
    return found;
  };

  const readBack = (pointId, side, pin) => {
    const ribbon = makeCornerRibbon();
    for (const contour of ribbon.contours) {
      for (const point of contour.points) {
        if (point.id === pointId) {
          setRibbonSegmentCurvature(point, side, pin);
        }
      }
    }
    const segment = generatedSegments(ribbon).get(`${pointId}/${side}`);
    return getGeneratedSegmentCurvature(ribbon, segment)?.tension;
  };

  it("round-trips on the uncut side of the same stroke", () => {
    for (const pin of [0.3, 0.5, 0.8, 1.0]) {
      expect(readBack(15, "right", pin)).to.be.closeTo(pin, 0.02);
    }
  });

  it("round-trips on the cut side", () => {
    for (const pin of [0.3, 0.5, 0.8, 1.0]) {
      expect(readBack(15, "left", pin)).to.be.closeTo(pin, 0.02);
    }
  });

  it("round-trips on the cut side of the second corner arm", () => {
    for (const pin of [0.3, 0.5, 0.8, 1.0]) {
      expect(readBack(14, "left", pin)).to.be.closeTo(pin, 0.02);
    }
  });
});

describe("editable generated on-curve drag modes", () => {
  const makeLayer = () => {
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
            id: 80,
            defaultWidth: 40,
            points: [
              makeRibbonPoint({ id: 1, x: 0, y: 0 }),
              makeRibbonPoint({ id: 2, x: 20, y: 40, type: "cubic" }),
              makeRibbonPoint({ id: 3, x: 50, y: 40, type: "cubic" }),
              makeRibbonPoint({
                id: 4,
                x: 60,
                y: 60,
                smooth: true,
                editable: { left: true },
              }),
              makeRibbonPoint({ id: 5, x: 70, y: 80, type: "cubic" }),
              makeRibbonPoint({ id: 6, x: 100, y: 100, type: "cubic" }),
              makeRibbonPoint({ id: 7, x: 120, y: 60 }),
            ],
          }),
        ],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  };

  const positions = (layer) =>
    Object.fromEntries(
      ["onCurve", "in", "out"].map((role) => {
        const address = findGeneratedPathAddress(
          getRibbonData(layer),
          80,
          4,
          "left",
          role
        );
        return [
          role,
          layer.path.getPoint(
            layer.path.getAbsolutePointIndex(
              address.pathContourIndex,
              address.contourPointIndex
            )
          ),
        ];
      })
    );

  const drag = (layer, behaviorName, delta) => {
    const selection = new Set(["editableGeneratedPoint/80/4/left"]);
    const entries = createEditableGeneratedPointTargetEntries(
      layer,
      selection,
      behaviorName,
      { referenceRibbonData: getRibbonData(layer) }
    );
    expect(entries).to.have.length(1);
    applyChange(layer, entries[0].makeChangeForDelta(delta));
  };

  it("Z-normal carries both adjacent generated handles with the on-curve", () => {
    const layer = makeLayer();
    const before = positions(layer);
    drag(layer, "edge-point-tangent", { x: 7, y: 4 });
    const after = positions(layer);
    const movement = {
      x: after.onCurve.x - before.onCurve.x,
      y: after.onCurve.y - before.onCurve.y,
    };
    expect(movement).to.not.deep.equal({ x: 0, y: 0 });
    for (const role of ["in", "out"]) {
      expect(
        {
          x: after[role].x - before[role].x,
          y: after[role].y - before[role].y,
        },
        `${role} handle`
      ).to.deep.equal(movement);
    }
  });

  it("carries the handles the same way when the drag came in through the edgePoint", () => {
    const layer = makeLayer();
    const before = positions(layer);
    const entries = createRibbonEdgePointTargetEntries(
      layer,
      new Set(["ribbonEdgePoint/80/4/left"]),
      "edge-point-tangent",
      { referenceRibbonData: getRibbonData(layer), constrainMode: "tangent" }
    );
    expect(entries).to.have.length(1);
    applyChange(layer, entries[0].makeChangeForDelta({ x: 7, y: 4 }));
    const after = positions(layer);
    const movement = {
      x: after.onCurve.x - before.onCurve.x,
      y: after.onCurve.y - before.onCurve.y,
    };
    expect(movement).to.not.deep.equal({ x: 0, y: 0 });
    for (const role of ["in", "out"]) {
      expect(
        { x: after[role].x - before[role].x, y: after[role].y - before[role].y },
        `${role} handle`
      ).to.deep.equal(movement);
    }
  });

  it("Z-Alt moves the on-curve while leaving adjacent handles fixed", () => {
    const layer = makeLayer();
    const before = positions(layer);
    drag(layer, "edge-point-tangent-interpolate", { x: 7, y: 4 });
    const after = positions(layer);
    expect(after.onCurve).to.not.deep.equal(before.onCurve);
    expect(after.in).to.deep.equal(before.in);
    expect(after.out).to.deep.equal(before.out);
  });

  it("keeps a prior Z-normal carry fixed during a later Z-Alt drag", () => {
    const layer = makeLayer();
    drag(layer, "edge-point-tangent", { x: 7, y: 4 });
    const carried = positions(layer);
    drag(layer, "edge-point-tangent-interpolate", { x: -5, y: 8 });
    const afterAlt = positions(layer);
    expect(afterAlt.onCurve).to.not.deep.equal(carried.onCurve);
    expect(afterAlt.in).to.deep.equal(carried.in);
    expect(afterAlt.out).to.deep.equal(carried.out);
  });
});

describe("edgePoint detach toggle", () => {
  const makeCurveLayer = (pointFour = {}) => {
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
            id: 80,
            defaultWidth: 80,
            points: [
              makeRibbonPoint({
                id: 1,
                x: 0,
                y: 0,
                ...(pointFour.segmentCurvature
                  ? { segmentCurvature: { left: 0.45, right: null } }
                  : {}),
              }),
              makeRibbonPoint({ id: 2, x: 30, y: 40, type: "cubic" }),
              makeRibbonPoint({ id: 3, x: 70, y: 40, type: "cubic" }),
              makeRibbonPoint({
                id: 4,
                x: 100,
                y: 0,
                smooth: true,
                handleOffsets: { leftOut: { x: 6, y: 4, detached: false } },
                ...pointFour,
              }),
              makeRibbonPoint({ id: 5, x: 130, y: -40, type: "cubic" }),
              makeRibbonPoint({ id: 6, x: 170, y: -40, type: "cubic" }),
              makeRibbonPoint({ id: 7, x: 200, y: 0 }),
            ],
          }),
        ],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  };

  const positionOf = (layer, role) => {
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

  const applyConversions = (layer, conversions, detached) => {
    editRibbon(layer, (working) => {
      const point = working.contours[0].points[3];
      for (const conversion of conversions) {
        for (const [role, offset] of Object.entries(conversion.offsets)) {
          setRibbonHandleOffset(point, "left", role, offset);
        }
        setRibbonHandleDetached(point, "left", detached);
      }
    });
  };

  it("toggling detach on and off keeps the handles in place", () => {
    const layer = makeCurveLayer();
    const addresses = [{ contourId: 80, pointId: 4, side: "left" }];
    const before = {
      in: positionOf(layer, "in"),
      out: positionOf(layer, "out"),
    };

    const detachConversions = computeEdgePointDetachConversions(
      layer,
      getRibbonData(layer),
      addresses,
      true
    );
    expect(detachConversions).to.have.length(1);
    applyConversions(layer, detachConversions, true);

    const detachedPoint = getRibbonData(layer).contours[0].points[3];
    expect(detachedPoint.handleOffsets.leftOut.detached).to.equal(true);
    for (const role of ["in", "out"]) {
      const position = positionOf(layer, role);
      expect(Math.abs(position.x - before[role].x), `${role} x`).to.be.at.most(1);
      expect(Math.abs(position.y - before[role].y), `${role} y`).to.be.at.most(1);
    }

    const attachConversions = computeEdgePointDetachConversions(
      layer,
      getRibbonData(layer),
      addresses,
      false
    );
    expect(attachConversions).to.have.length(1);
    applyConversions(layer, attachConversions, false);

    const attachedPoint = getRibbonData(layer).contours[0].points[3];
    expect(attachedPoint.handleOffsets.leftOut.detached).to.equal(false);
    for (const role of ["in", "out"]) {
      const position = positionOf(layer, role);
      expect(Math.abs(position.x - before[role].x), `${role} x`).to.be.at.most(2);
      expect(Math.abs(position.y - before[role].y), `${role} y`).to.be.at.most(2);
    }
  });

  for (const [label, pointFour] of [
    ["an on-curve nudge alone", { nudge: { left: 12, right: 0 } }],
    ["a handle nudge alone", { handleNudge: { left: 9, right: 0 } }],
    [
      "unequal nudges",
      { nudge: { left: -15, right: 0 }, handleNudge: { left: 6, right: 0 } },
    ],
    [
      "unequal nudges and a pin on both segments",
      {
        nudge: { left: 10, right: 0 },
        handleNudge: { left: -4, right: 0 },
        segmentCurvature: { left: 0.7, right: null },
      },
    ],
  ]) {
    it(`detaching moves no handle under ${label}`, () => {
      const layer = makeCurveLayer(pointFour);
      const before = { in: positionOf(layer, "in"), out: positionOf(layer, "out") };
      const conversions = computeEdgePointDetachConversions(
        layer,
        getRibbonData(layer),
        [{ contourId: 80, pointId: 4, side: "left" }],
        true
      );
      applyConversions(layer, conversions, true);
      for (const role of ["in", "out"]) {
        const position = positionOf(layer, role);
        expect(Math.abs(position.x - before[role].x), `${role} x`).to.be.at.most(1);
        expect(Math.abs(position.y - before[role].y), `${role} y`).to.be.at.most(1);
      }
    });
  }

  it("detaches a handle-locked side too", () => {
    const layer = makeCurveLayer();
    editRibbon(layer, (working) => {
      setRibbonSideLocked(working.contours[0].points[3], "left", "handles", true);
    });
    const before = { in: positionOf(layer, "in"), out: positionOf(layer, "out") };

    const conversions = computeEdgePointDetachConversions(
      layer,
      getRibbonData(layer),
      [{ contourId: 80, pointId: 4, side: "left" }],
      true
    );
    expect(conversions).to.have.length(1);
    applyConversions(layer, conversions, true);

    expect(
      getRibbonData(layer).contours[0].points[3].handleOffsets.leftOut.detached
    ).to.equal(true);
    for (const role of ["in", "out"]) {
      const position = positionOf(layer, role);
      expect(Math.abs(position.x - before[role].x), `${role} x`).to.be.at.most(1);
      expect(Math.abs(position.y - before[role].y), `${role} y`).to.be.at.most(1);
    }
  });
});

describe("tied edgePoint group", () => {
  function makeTiedRibbon({ tied = true, widthAtFive = 30 } = {}) {
    const onCurve = (id, x, y, smooth, halfWidth) => ({
      id,
      x,
      y,
      type: null,
      smooth,
      width: { left: halfWidth, right: halfWidth, linked: true, tied },
    });
    const offCurve = (id, x, y) => ({ id, x, y, type: "cubic" });
    return normalizeRibbonData({
      version: 1,
      nextId: 10,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 40,
          points: [
            onCurve(2, 0, 0, false, 20),
            offCurve(3, 10, 50),
            offCurve(4, 20, 40),
            onCurve(5, 60, 60, true, widthAtFive),
            onCurve(6, 140, 100, true, 20),
            offCurve(7, 180, 120),
            offCurve(8, 190, 60),
            onCurve(9, 200, 0, false, 20),
          ],
        },
      ],
    });
  }

  function makeOneEndedRibbon(tail = []) {
    const ribbonData = makeTiedRibbon();
    const points = ribbonData.contours[0].points;
    points[4].smooth = false;
    ribbonData.contours[0].points = [...points.slice(0, 5), ...tail];
    return normalizeRibbonData(ribbonData);
  }

  const pointById = (ribbonData, id) =>
    ribbonData.contours[0].points.find((point) => point.id === id);
  const groupIds = (ribbonData, id) =>
    getTiedEdgePointGroup(ribbonData.contours[0], pointById(ribbonData, id))
      ?.map((point) => point.id)
      .sort() ?? null;

  it("groups the two smooth points across the straight, both ways", () => {
    const ribbonData = makeTiedRibbon();
    expect(groupIds(ribbonData, 5)).to.deep.equal([5, 6]);
    expect(groupIds(ribbonData, 6)).to.deep.equal([5, 6]);
  });

  it("groups nothing for points that own their direction", () => {
    const ribbonData = makeTiedRibbon();
    const contour = ribbonData.contours[0];
    expect(getTiedEdgePointGroup(contour, pointById(ribbonData, 2))).to.equal(null);
    expect(getTiedEdgePointGroup(contour, pointById(ribbonData, 9))).to.equal(null);
    expect(getTiedEdgePointGroup(contour, pointById(ribbonData, 4))).to.equal(null);
  });

  it("groups nothing once either point unticks tied edgePoints", () => {
    const ribbonData = makeTiedRibbon({ tied: false });
    const contour = ribbonData.contours[0];
    expect(getTiedEdgePointGroup(contour, pointById(ribbonData, 5))).to.equal(null);
  });

  it("ties the far end of the straight whatever it is", () => {
    const smoothTied = { left: 20, right: 20, linked: true, tied: true };
    const cases = {
      "terminal": [],
      "corner": [
        { id: 7, x: 200, y: 160, type: "cubic" },
        { id: 8, x: 240, y: 60, type: "cubic" },
        { id: 9, x: 200, y: 0, type: null, smooth: false, width: smoothTied },
      ],
      "second straight": [
        { id: 9, x: 220, y: 130, type: null, smooth: false, width: smoothTied },
      ],
    };
    for (const [name, tail] of Object.entries(cases)) {
      const ribbonData = makeOneEndedRibbon(tail);
      expect(groupIds(ribbonData, 5), name).to.deep.equal([5, 6]);
      expect(groupIds(ribbonData, 6), name).to.deep.equal([5, 6]);
    }
  });

  it("merges straights that share an end point into one group", () => {
    const smoothTied = (halfWidth) => ({
      left: halfWidth,
      right: halfWidth,
      linked: true,
      tied: true,
    });
    const ribbonData = makeOneEndedRibbon([
      { id: 9, x: 220, y: 130, type: null, smooth: true, width: smoothTied(20) },
      { id: 10, x: 260, y: 190, type: "cubic" },
      { id: 11, x: 300, y: 120, type: "cubic" },
      { id: 12, x: 320, y: 60, type: null, smooth: false, width: smoothTied(20) },
    ]);
    expect(groupIds(ribbonData, 5)).to.deep.equal([5, 6, 9]);
    expect(groupIds(ribbonData, 6)).to.deep.equal([5, 6, 9]);
    expect(groupIds(ribbonData, 9)).to.deep.equal([5, 6, 9]);
    const contour = ribbonData.contours[0];
    pointById(ribbonData, 5).width.left = 30;
    expect(
      getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, 6), "left")
    ).to.be.closeTo((30 + 20 + 20) / 3, 1e-9);
  });

  it("reports the mean half-width for a tied edgePoint, so the gizmo sits on the outline", () => {
    const ribbonData = makeTiedRibbon({ widthAtFive: 30 });
    const contour = ribbonData.contours[0];
    expect(
      getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, 5), "left")
    ).to.equal(25);
    expect(
      getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, 6), "left")
    ).to.equal(25);
  });

  it("reports the stored half-width when untied", () => {
    const ribbonData = makeTiedRibbon({ tied: false, widthAtFive: 30 });
    const contour = ribbonData.contours[0];
    expect(
      getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, 5), "left")
    ).to.equal(30);
    expect(
      getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, 6), "left")
    ).to.equal(20);
  });

  it("puts the edgePoint gizmo where the outline is even with an off-colinear handle", () => {
    const ribbonData = makeTiedRibbon({ widthAtFive: 24 });
    const contour = ribbonData.contours[0];
    const handle = contour.points.find((point) => point.id === 4);
    handle.x += 6;
    handle.y -= 4;
    const generated = generateFromRibbon(ribbonData);
    const gizmo = getRibbonEdgePointPosition(contour, pointById(ribbonData, 5), "left");
    const index = generated.provenance[0].pointMap.findIndex(
      (entry) =>
        entry &&
        entry.ribbonPointId === 5 &&
        entry.side === "left" &&
        entry.role === "onCurve"
    );
    const edgePoint = generated.contours[0].points[index];
    expect(Math.hypot(gizmo.x - edgePoint.x, gizmo.y - edgePoint.y)).to.equal(0);
  });

  it("puts the edgePoint gizmo where the generated outline actually is", () => {
    const ribbonData = makeTiedRibbon({ widthAtFive: 30 });
    const contour = ribbonData.contours[0];
    const generated = generateFromRibbon(ribbonData);
    for (const id of [5, 6]) {
      const gizmo = getRibbonEdgePointPosition(
        contour,
        pointById(ribbonData, id),
        "left"
      );
      const index = generated.provenance[0].pointMap.findIndex(
        (entry) =>
          entry &&
          entry.ribbonPointId === id &&
          entry.side === "left" &&
          entry.role === "onCurve"
      );
      const edgePoint = generated.contours[0].points[index];
      expect(
        Math.hypot(gizmo.x - edgePoint.x, gizmo.y - edgePoint.y),
        `point ${id}`
      ).to.be.below(1);
    }
  });
});

describe("tied edgePoint group: serif on a straight", () => {
  const SERIF_HALF = {
    wingLength: 120,
    tipThickness: 30,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 60,
    tension: 0.7,
    concavity: 0.8,
  };

  function makeSerifRibbon({
    capStyle = "serif",
    curved = false,
    tied = true,
    neighbourWidth = 20,
    serifWidth = 50,
  } = {}) {
    const onCurve = (id, x, y, halfWidth, extra = {}) => ({
      id,
      x,
      y,
      type: null,
      smooth: false,
      width: { left: halfWidth, right: halfWidth, linked: true, tied },
      ...extra,
    });
    const offCurve = (id, x, y) => ({ id, x, y, type: "cubic" });
    return normalizeRibbonData({
      version: 1,
      nextId: 10,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle,
          points: [
            onCurve(2, 0, 0, serifWidth, {
              serif: {
                left: SERIF_HALF,
                right: SERIF_HALF,
                axisMode: "perpendicular",
                axisAngle: 0,
                undersideCup: 0,
              },
            }),
            ...(curved ? [offCurve(10, 40, 100), offCurve(11, -40, 200)] : []),
            onCurve(3, 0, 300, neighbourWidth),
            offCurve(4, 100, 400),
            offCurve(5, 200, 500),
            onCurve(6, 300, 600, 20, { capStyle: "butt" }),
          ],
        },
      ],
    });
  }

  const pointById = (ribbonData, id) =>
    ribbonData.contours[0].points.find((point) => point.id === id);
  const groupIds = (ribbonData, id) =>
    getTiedEdgePointGroup(ribbonData.contours[0], pointById(ribbonData, id))
      ?.map((point) => point.id)
      .sort() ?? null;

  it("ties the straight's two ends when a serif is on one of them", () => {
    const ribbonData = makeSerifRibbon();
    expect(groupIds(ribbonData, 2)).to.deep.equal([2, 3]);
    expect(groupIds(ribbonData, 3)).to.deep.equal([2, 3]);
  });

  it("ties nothing when the serif's own segment is a curve", () => {
    const ribbonData = makeSerifRibbon({ curved: true });
    expect(groupIds(ribbonData, 2)).to.equal(null);
    expect(groupIds(ribbonData, 3)).to.equal(null);
  });

  it("ties nothing when the terminal is not a serif", () => {
    const ribbonData = makeSerifRibbon({ capStyle: "butt" });
    expect(groupIds(ribbonData, 2)).to.equal(null);
  });

  it("ties nothing once either point unticks tied edgePoints", () => {
    expect(groupIds(makeSerifRibbon({ tied: false }), 2)).to.equal(null);
  });

  it("gives both ends one width, which either of them moves", () => {
    const ribbonData = makeSerifRibbon();
    const contour = ribbonData.contours[0];
    for (const id of [2, 3]) {
      expect(
        getEffectiveEdgePointHalfWidth(contour, pointById(ribbonData, id), "left")
      ).to.equal(35);
    }
    const wider = makeSerifRibbon({ neighbourWidth: 40 });
    expect(
      getEffectiveEdgePointHalfWidth(wider.contours[0], pointById(wider, 2), "left")
    ).to.equal(45);
  });

  it("draws the outline at the shared width, not at either stored one", () => {
    expect(generateFromRibbon(makeSerifRibbon()).contours).to.deep.equal(
      generateFromRibbon(makeSerifRibbon({ neighbourWidth: 35, serifWidth: 35 }))
        .contours
    );
  });
});

describe("getRibbonEdgePointEndpoints", () => {
  const makeContour = (extra = {}) =>
    normalizeRibbonData({
      contours: [
        makeRibbonContour({
          id: 10,
          defaultWidth: 80,
          closed: false,
          points: [
            makeRibbonPoint({ id: 1, x: 0, y: 0 }),
            makeRibbonPoint({ id: 2, x: 100, y: 0 }),
          ],
          ...extra,
        }),
      ],
    }).contours[0];

  it("gives both ends of the edgePoint on a double-sided contour", () => {
    const contour = makeContour();
    const ends = getRibbonEdgePointEndpoints(contour, contour.points[0]);
    expect(ends.left).to.not.equal(null);
    expect(ends.right).to.not.equal(null);
    expect(ends.left.x).to.equal(0);
    expect(ends.right.x).to.equal(0);
    expect(ends.left.y).to.equal(-40);
    expect(ends.right.y).to.equal(40);
  });

  it("collapses the unused side onto the centerline when single-sided", () => {
    for (const side of ["left", "right"]) {
      const contour = makeContour({ singleSided: side });
      const point = contour.points[0];
      const ends = getRibbonEdgePointEndpoints(contour, point);
      const collapsed = side === "left" ? "right" : "left";
      expect(ends[collapsed]).to.equal(point);
      expect(Math.abs(ends[side].y)).to.equal(80);
    }
  });
});

describe("the three side locks are independent", () => {
  const makePoint = (locked) =>
    normalizeRibbonData({
      contours: [
        makeRibbonContour({
          id: 10,
          defaultWidth: 80,
          points: [makeRibbonPoint({ id: 1, x: 0, y: 0, locked })],
        }),
      ],
    }).contours[0];

  it("reads each kind on its own", () => {
    const contour = makePoint({ left: { slide: true } });
    const point = contour.points[0];
    expect(isRibbonSideLocked(point, "left", "slide")).to.equal(true);
    expect(isRibbonSideLocked(point, "left", "handles")).to.equal(false);
    expect(isRibbonSideLocked(point, "left", "width")).to.equal(false);
    expect(isRibbonSideLocked(point, "right", "slide")).to.equal(false);
    expect(isRibbonSideLockedAtAll(point, "left")).to.equal(true);
    expect(isRibbonSideLockedAtAll(point, "right")).to.equal(false);
  });

  it("refuses an unknown kind rather than answering false", () => {
    const point = makePoint({}).points[0];
    expect(() => isRibbonSideLocked(point, "left", "everything")).to.throw();
  });

  it("setting one kind leaves the other two alone", () => {
    const point = makePoint({ left: { handles: true } }).points[0];
    setRibbonSideLocked(point, "left", "width", true);
    expect(point.locked.left).to.deep.equal({
      handles: true,
      slide: false,
      width: true,
    });
  });
});

describe("a width-locked side holds its edge", () => {
  const makeContour = (locked) =>
    normalizeRibbonData({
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
              locked,
            }),
          ],
        }),
      ],
    }).contours[0];

  it("refuses to be written", () => {
    const point = makeContour({ left: { width: true } }).points[0];
    const written = setRibbonPointWidthFromSide(point, 80, "left", 10);
    expect(written).to.equal(false);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
  });

  it("overrides the distribution when the other side is dragged", () => {
    const point = makeContour({ left: { width: true } }).points[0];
    setRibbonPointWidthFromSide(point, 80, "right", 10);
    expect(getRibbonPointHalfWidth(point, 80, "right")).to.equal(10);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
  });

  it("moves nothing when the lock goes on", () => {
    const contour = makeContour();
    const point = contour.points[0];
    const before = getEffectiveEdgePointHalfWidth(contour, point, "left");
    setRibbonSideLocked(point, "left", "width", true);
    expect(getEffectiveEdgePointHalfWidth(contour, point, "left")).to.equal(before);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
    expect(getRibbonPointHalfWidth(point, 80, "right")).to.equal(40);
  });

  it("keeps its own number rather than a tied group's mean", () => {
    const contour = normalizeRibbonData({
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
              locked: { left: { width: true } },
            }),
            makeRibbonPoint({
              id: 2,
              x: 100,
              y: 0,
              width: { left: 60, right: 60, linked: true },
            }),
          ],
        }),
      ],
    }).contours[0];
    const locked = contour.points[0];
    expect(getEffectiveEdgePointHalfWidth(contour, locked, "left")).to.equal(40);
  });
});

describe("a width lock holds against every writer", () => {
  const makeContour = (locked) =>
    normalizeRibbonData({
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
              locked,
            }),
          ],
        }),
      ],
    }).contours[0];

  it("refuses the lowest side writer, which the fixed-edge-point drag goes through", () => {
    const point = makeContour({ left: { width: true } }).points[0];
    setRibbonPointSideWidth(point, 80, "left", 10);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
  });

  it("lets the free side move alone, without the linked companion write", () => {
    const point = makeContour({ left: { width: true } }).points[0];
    setRibbonPointSideWidth(point, 80, "right", 60);
    expect(getRibbonPointHalfWidth(point, 80, "right")).to.equal(60);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
  });

  it("refuses a total-width write, which rewrites both halves", () => {
    const point = makeContour({ right: { width: true } }).points[0];
    setRibbonPointTotalWidth(point, 80, 200);
    expect(getRibbonPointHalfWidth(point, 80, "left")).to.equal(40);
    expect(getRibbonPointHalfWidth(point, 80, "right")).to.equal(40);
  });
});

describe("a slid smooth point", () => {
  const makeDLayer = () => {
    const layer = {
      path: new VarPackedPath(),
      components: [],
      anchors: [],
      guidelines: [],
      customData: {},
    };
    const onCurve = (id, x, y, half, smooth) =>
      makeRibbonPoint({ id, x, y, smooth, width: { left: half, right: half } });
    const handle = (id, x, y) => makeRibbonPoint({ id, x, y, type: "cubic" });
    setRibbonData(
      layer,
      normalizeRibbonData({
        contours: [
          makeRibbonContour({
            id: 1,
            defaultWidth: 80,
            singleSided: "right",
            points: [
              onCurve(5, 220, 125, 5.5, false),
              handle(12, 209, 115),
              handle(13, 187, 107),
              onCurve(14, 172, 107, 20.5, true),
              handle(15, 154, 107),
              handle(16, 148, 119),
              onCurve(3, 148, 150, 40, true),
              onCurve(2, 148, 474, 40, false),
            ],
          }),
        ],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  };
  const drawn = (layer, role) => {
    const address = findGeneratedPathAddress(
      getRibbonData(layer),
      1,
      14,
      "right",
      role
    );
    return layer.path.getPoint(
      layer.path.getAbsolutePointIndex(
        address.pathContourIndex,
        address.contourPointIndex
      )
    );
  };

  it("slides on this stroke, so the rest of these tests mean something", () => {
    expect(drawn(makeDLayer(), "onCurve").x).to.not.equal(172);
  });

  it("puts the edgePoint's end on the slid outline point", () => {
    const layer = makeDLayer();
    const ribbon = getRibbonData(layer);
    const contour = ribbon.contours[0];
    const point = contour.points[3];
    const ends = getRibbonEdgePointEndpoints(contour, point, {
      ribbonData: ribbon,
      path: layer.path,
    });
    const onCurve = drawn(layer, "onCurve");
    expect(ends.right.x).to.equal(onCurve.x);
    expect(ends.right.y).to.equal(onCurve.y);
  });

  it("detaching its edgePoint moves nothing", () => {
    const layer = makeDLayer();
    const before = Object.fromEntries(
      ["in", "onCurve", "out"].map((role) => [role, drawn(layer, role)])
    );
    const conversions = computeEdgePointDetachConversions(
      layer,
      getRibbonData(layer),
      [{ contourId: 1, pointId: 14, side: "right" }],
      true
    );
    editRibbon(layer, (working) => {
      const point = working.contours[0].points[3];
      for (const conversion of conversions) {
        for (const [role, offset] of Object.entries(conversion.offsets)) {
          setRibbonHandleOffset(point, "right", role, offset);
        }
        setRibbonHandleDetached(point, "right", true);
      }
    });
    for (const role of ["in", "onCurve", "out"]) {
      const after = drawn(layer, role);
      expect(Math.abs(after.x - before[role].x), `${role} x`).to.be.at.most(1);
      expect(Math.abs(after.y - before[role].y), `${role} y`).to.be.at.most(1);
    }
  });
});

describe("a edgePoint slide at a forced edgePoint angle", () => {
  const makeAddress = () => {
    const ribbon = normalizeRibbonData({
      contours: [
        {
          id: 10,
          closed: false,
          defaultWidth: 40,
          points: [
            makeRibbonPoint({ id: 1, x: 0, y: 0 }),
            makeRibbonPoint({
              id: 2,
              x: 100,
              y: 100,
              width: { left: 20, right: 20, linked: true },
            }),
            makeRibbonPoint({ id: 3, x: 200, y: 200 }),
          ],
        },
      ],
    });
    ribbon.contours[0].points[1].edgePointAngleLock = "horizontal";
    return getRibbonEdgePointAddress(ribbon, 10, 2, "left");
  };

  it("measures a Z-drag along the centerline, the way the generator slides", () => {
    const address = makeAddress();
    expect(address.normal.y).to.equal(0);
    const executor = createRibbonEdgePointExecutor(address, "edge-point-tangent");
    const along = 10 / Math.SQRT2;
    const result = executor.applyDelta({ x: along, y: along });
    expect(Math.abs(result.nudge)).to.equal(10);
  });
});

describe("which edgePoint drags show the width plaque", () => {
  it("shows on the width drags", () => {
    for (const name of [
      "edge-point-default",
      "edge-point-independent",
      "fixed-edge-point",
      "fixed-edge-point-compress",
      "fixed-edge-point-independent",
      "fixed-edge-point-compress-independent",
    ]) {
      expect(ribbonEdgePointBehaviorShowsWidth(name), name).to.equal(true);
    }
  });

  it("hides on Alt and Z, and on anything else", () => {
    for (const name of [
      "edge-point-interpolate",
      "edge-point-tangent",
      "edge-point-tangent-interpolate",
      "point-slide",
      undefined,
    ]) {
      expect(ribbonEdgePointBehaviorShowsWidth(name), String(name)).to.equal(false);
    }
  });
});

describe("findGeneratedPathAddress lookup cost", () => {
  const makeData = (count, reads) => {
    const entries = [];
    for (let id = 1; id <= count; id++) {
      entries.push({ ribbonPointId: id, side: "left", role: "onCurve" });
      entries.push({ ribbonPointId: id, side: "right", role: "onCurve" });
    }
    const pointMap = new Proxy(entries, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads.count++;
        return target[key];
      },
    });
    return { generated: [{ ribbonContourId: 1, pathContourIndex: 0, pointMap }] };
  };

  it("reads the point map a linear number of times over a whole pass", () => {
    const reads = { count: 0 };
    const count = 1000;
    const data = makeData(count, reads);
    for (let id = 1; id <= count; id++) {
      for (const side of ["left", "right"]) {
        const address = findGeneratedPathAddress(data, 1, id, side, "onCurve");
        expect(address.contourPointIndex).to.equal((id - 1) * 2 + (side === "right"));
      }
    }
    expect(reads.count).to.be.below(count * 10);
  });

  it("keeps the first match where provenance repeats", () => {
    const data = {
      generated: [
        {
          ribbonContourId: 1,
          pathContourIndex: 0,
          pointMap: [
            { ribbonPointId: 1, side: "left", role: "onCurve" },
            { ribbonPointId: 1, side: "left", role: "onCurve" },
          ],
        },
      ],
    };
    expect(
      findGeneratedPathAddress(data, 1, 1, "left", "onCurve").contourPointIndex
    ).to.equal(0);
  });

  it("answers from a new point map after regeneration", () => {
    const data = makeData(3, { count: 0 });
    findGeneratedPathAddress(data, 1, 2, "left", "onCurve");
    data.generated = [
      {
        ribbonContourId: 1,
        pathContourIndex: 4,
        pointMap: [{ ribbonPointId: 2, side: "left", role: "onCurve" }],
      },
    ];
    const address = findGeneratedPathAddress(data, 1, 2, "left", "onCurve");
    expect(address.pathContourIndex).to.equal(4);
    expect(address.contourPointIndex).to.equal(0);
  });
});
