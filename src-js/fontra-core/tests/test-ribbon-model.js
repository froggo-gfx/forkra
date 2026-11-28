import {
  DEFAULT_CORNER_CURVATURE,
  DEFAULT_SERIF_PRESET,
  DEFAULT_RIBBON_WIDTH,
  RIBBON_SCHEMA_VERSION,
  allocateRibbonIds,
  appendRibbonContour,
  appendRibbonPoint,
  applySerifPreset,
  buildSegmentsFromRibbonPoints,
  calculateNormalAtRibbonPoint,
  captureSerifPreset,
  clearRibbonData,
  closeRibbonContour,
  deleteRibbonPoints,
  getRibbonContour,
  getRibbonData,
  getRibbonHandleOffset,
  getRibbonHandleOffsetKey,
  getRibbonPoint,
  getRibbonPointHalfWidth,
  getRibbonPointNudge,
  getRibbonPointWidth,
  getRibbonEdgePointEndpoints,
  getRibbonEdgePointPosition,
  getRibbonEdgePointSidesForPoint,
  getRibbonEdgePointTieGroup,
  getTiedEdgePointGroup,
  balanceRibbonPoints,
  harmonizeRibbonPoints,
  joinRibbonContours,
  makeEmptyRibbonData,
  makeRibbonContour,
  makeRibbonPoint,
  measureGeneratedHalfWidths,
  normalizeRibbonData,
  normalizeRibbonPoint,
  projectRibbonEdgePointPoint,
  resetRibbonEditableEdgePoint,
  resetRibbonEditableEdgePointHandle,
  resetRibbonEditableEdgePointHandles,
  resetRibbonEdgePointSlide,
  reverseRibbonContourPoints,
  setRibbonCapParameters,
  setRibbonContourDefaultWidth,
  setRibbonContourReversed,
  setRibbonContourSingleSided,
  setRibbonCornerParameters,
  setRibbonData,
  setRibbonHandleDetached,
  setRibbonHandleTurn,
  snapHandleAngle,
  setRibbonHandleOffset,
  setRibbonPointEdgePointAngleLock,
  setRibbonPointSideNudge,
  setRibbonPointSideWidth,
  setRibbonPointTotalWidth,
  setRibbonPointWidthDistribution,
  setRibbonPointWidthFromSide,
  setRibbonPointWidthLinked,
  setRibbonEdgePointTiedAcrossGroup,
  setRibbonSerifParameters,
  ribbonEdgePointReach,
  splitRibbonContourAtPoint,
  transformRibbonData,
  transformRibbonPointMetadata,
  translateRibbonData,
  updateRibbonPoint,
  roundRibbonCoordinates,
} from "@fontra/core/ribbon-model.js";
import { Transform } from "@fontra/core/transform.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

describe("splitting a ribbon contour", () => {
  function makeOpenRibbon() {
    const ribbon = makeEmptyRibbonData();
    const contour = appendRibbonContour(ribbon, {
      closed: false,
      defaultWidth: 60,
      singleSided: "left",
    });
    for (const data of [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 140, y: 40, type: "cubic" },
      { x: 160, y: 80, type: "cubic" },
      { x: 200, y: 100 },
    ]) {
      appendRibbonPoint(ribbon, contour.id, data);
    }
    return { ribbon, contour };
  }

  function makeClosedRibbon() {
    const ribbon = makeEmptyRibbonData();
    const contour = appendRibbonContour(ribbon, { closed: true });
    for (const data of [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]) {
      appendRibbonPoint(ribbon, contour.id, data);
    }
    return { ribbon, contour };
  }

  it("opens a closed contour at the point, which then appears at both ends", () => {
    const { ribbon, contour } = makeClosedRibbon();
    const middle = contour.points[1];
    splitRibbonContourAtPoint(ribbon, contour.id, middle.id);

    expect(ribbon.contours).to.have.length(1);
    const split = ribbon.contours[0];
    expect(split.id).to.equal(contour.id);
    expect(split.closed).to.equal(false);
    expect(split.points).to.have.length(4);
    expect(split.points[0]).to.include({ x: 100, y: 0 });
    expect(split.points.at(-1)).to.include({ x: 100, y: 0 });
    expect(split.points[0].id).to.equal(middle.id);
    expect(split.points.at(-1).id).to.not.equal(middle.id);
  });

  it("cuts an open contour into two, keeping every segment", () => {
    const { ribbon, contour } = makeOpenRibbon();
    const middle = contour.points[1];
    splitRibbonContourAtPoint(ribbon, contour.id, middle.id);

    expect(ribbon.contours).to.have.length(2);
    const [first, second] = ribbon.contours;
    expect(first.id).to.equal(contour.id);
    expect(second.id).to.not.equal(contour.id);
    expect(first.points).to.have.length(2);
    expect(second.points).to.have.length(4);
    expect(first.points.at(-1)).to.include({ x: 100, y: 0 });
    expect(second.points[0]).to.include({ x: 100, y: 0 });
    expect(second.points[1].type).to.equal("cubic");
    expect(second.points[2].type).to.equal("cubic");
  });

  it("gives the new contour the old one's own settings", () => {
    const { ribbon, contour } = makeOpenRibbon();
    splitRibbonContourAtPoint(ribbon, contour.id, contour.points[1].id);
    const second = ribbon.contours[1];
    expect(second.defaultWidth).to.equal(60);
    expect(second.singleSided).to.equal("left");
    expect(second.closed).to.equal(false);
  });

  it("carries every setting onto both copies of the cut point", () => {
    const { ribbon, contour } = makeOpenRibbon();
    const middle = contour.points[1];
    setRibbonPointSideWidth(middle, 60, "left", 17, { linked: false });
    splitRibbonContourAtPoint(ribbon, contour.id, middle.id);
    const [first, second] = ribbon.contours;
    expect(getRibbonPointHalfWidth(first.points.at(-1), 60, "left")).to.equal(17);
    expect(getRibbonPointHalfWidth(second.points[0], 60, "left")).to.equal(17);
  });

  it("leaves neither new end smooth", () => {
    const { ribbon, contour } = makeOpenRibbon();
    const middle = contour.points[1];
    middle.smooth = true;
    splitRibbonContourAtPoint(ribbon, contour.id, middle.id);
    const [first, second] = ribbon.contours;
    expect(first.points.at(-1).smooth).to.equal(false);
    expect(second.points[0].smooth).to.equal(false);
  });

  it("does nothing at an open contour's own ends", () => {
    const { ribbon, contour } = makeOpenRibbon();
    for (const point of [contour.points[0], contour.points.at(-1)]) {
      expect(splitRibbonContourAtPoint(ribbon, contour.id, point.id)).to.equal(null);
    }
    expect(ribbon.contours).to.have.length(1);
    expect(ribbon.contours[0].points).to.have.length(5);
  });

  it("does nothing at a handle, or at a point that is not there", () => {
    const { ribbon, contour } = makeOpenRibbon();
    expect(
      splitRibbonContourAtPoint(ribbon, contour.id, contour.points[2].id)
    ).to.equal(null);
    expect(splitRibbonContourAtPoint(ribbon, contour.id, 999)).to.equal(null);
    expect(ribbon.contours).to.have.length(1);
  });
});

describe("ribbon-model constructors and normalization", () => {
  it("creates an empty ribbon data object", () => {
    expect(makeEmptyRibbonData()).to.deep.equal({
      version: RIBBON_SCHEMA_VERSION,
      nextId: 1,
      contours: [],
      generated: [],
    });
  });

  it("allocates stable contour and point ids from nextId", () => {
    const ribbon = makeEmptyRibbonData();
    const contour = makeRibbonContour({}, ribbon);
    const p0 = makeRibbonPoint({ x: 10, y: 20 }, ribbon);
    const p1 = makeRibbonPoint({ x: 30, y: 40, type: "cubic" }, ribbon);

    expect(contour.id).to.equal(1);
    expect(p0.id).to.equal(2);
    expect(p1.id).to.equal(3);
    expect(ribbon.nextId).to.equal(4);
    expect(contour.defaultWidth).to.equal(DEFAULT_RIBBON_WIDTH);
    expect(p0.type).to.equal(null);
    expect(p1.type).to.equal("cubic");
  });

  it("normalizes missing and malformed fields without reusing ids", () => {
    const normalized = normalizeRibbonData({
      version: 99,
      nextId: 2,
      contours: [
        {
          id: 10,
          closed: true,
          singleSided: "right",
          points: [
            { id: 11, x: 1, y: 2, width: { left: 10, right: 20, linked: false } },
            { x: Number.NaN, y: Infinity, type: "bogus" },
          ],
        },
      ],
      generated: [{ ribbonContourId: 10, pathContourIndex: 3, pointMap: [] }],
    });

    expect(normalized.version).to.equal(1);
    expect(normalized.nextId).to.equal(13);
    expect(normalized.contours[0].id).to.equal(10);
    expect(normalized.contours[0].closed).to.equal(true);
    expect(normalized.contours[0].singleSided).to.equal("right");
    expect(normalized.contours[0].points[0].id).to.equal(11);
    expect(normalized.contours[0].points[1]).to.include({
      id: 12,
      x: 0,
      y: 0,
      type: null,
    });
    expect(normalized.generated).to.deep.equal([
      { ribbonContourId: 10, pathContourIndex: 3, pointMap: [] },
    ]);
  });

  it("preserves cap and corner parameters through normalization", () => {
    const normalized = normalizeRibbonData({
      nextId: 1,
      contours: [
        {
          capStyle: "round",
          reversed: true,
          points: [
            { x: 0, y: 0, capStyle: "sharp", capAngle: 30, capDistance: 12 },
            {
              x: 10,
              y: 0,
              capStyle: "bogus",
              capRadiusRatio: 0.25,
              capTension: 0.6,
            },
          ],
        },
      ],
    });

    const contour = normalized.contours[0];
    expect(contour).to.include({
      capStyle: "round",
      reversed: true,
    });
    expect(contour.points[0]).to.include({
      capStyle: "sharp",
      capAngle: 30,
      capDistance: 12,
    });
    expect(contour.points[1].capStyle).to.equal(null);
    expect(contour.points[1]).to.include({
      capRadiusRatio: 0.25,
      capTension: 0.6,
    });
  });

  it("normalizes the corner block, per side, linked by default", () => {
    const normalized = normalizeRibbonData({
      nextId: 1,
      contours: [
        {
          points: [
            { x: 0, y: 0, corner: { left: { distance: 12, curvature: 0.3 } } },
            { x: 50, y: 0 },
          ],
        },
      ],
    });

    const points = normalized.contours[0].points;
    expect(points[0].corner).to.deep.equal({
      linked: true,
      distance: 12,
      distribution: 0,
      left: { distance: 12, curvature: 0.3 },
      right: { distance: 0, curvature: DEFAULT_CORNER_CURVATURE },
    });
    expect(points[1].corner).to.deep.equal({
      linked: true,
      distance: 0,
      distribution: 0,
      left: { distance: 0, curvature: DEFAULT_CORNER_CURVATURE },
      right: { distance: 0, curvature: DEFAULT_CORNER_CURVATURE },
    });
  });

  it("drops the four withdrawn corner fields", () => {
    const normalized = normalizeRibbonData({
      nextId: 1,
      contours: [
        {
          cornerTrimRatio: 0.5,
          cornerRadiusBoost: 1.5,
          points: [
            {
              x: 0,
              y: 0,
              cornerRoundness: 0.4,
              cornerReach: 0.6,
              roundnessStrength: 1.5,
              cornerAsymmetry: 0.25,
            },
          ],
        },
      ],
    });

    const contour = normalized.contours[0];
    expect(contour.cornerTrimRatio).to.equal(undefined);
    expect(contour.cornerRadiusBoost).to.equal(undefined);
    expect(contour.points[0].cornerRoundness).to.equal(undefined);
    expect(contour.points[0].cornerReach).to.equal(undefined);
    expect(contour.points[0].roundnessStrength).to.equal(undefined);
    expect(contour.points[0].cornerAsymmetry).to.equal(undefined);
  });
});

describe("ribbon-model layer persistence helpers", () => {
  it("sets, normalizes, reads, and clears ribbon data on a layer", () => {
    const layer = {};
    setRibbonData(layer, {
      nextId: 1,
      contours: [{ points: [{ x: 10, y: 20 }] }],
    });

    const ribbon = getRibbonData(layer);
    expect(ribbon.version).to.equal(1);
    expect(ribbon.contours).to.have.length(1);
    expect(ribbon.contours[0].points[0]).to.include({ x: 10, y: 20 });
    expect(ribbon.contours[0].points[0].id).to.be.a("number");

    clearRibbonData(layer);
    expect(getRibbonData(layer)).to.equal(null);
  });

  it("returns null for absent or malformed ribbon data", () => {
    expect(getRibbonData(null)).to.equal(null);
    expect(getRibbonData({ customData: {} })).to.equal(null);
  });
});

describe("ribbon-model geometry helpers", () => {
  it("reads symmetric and asymmetric widths from the canonical schema", () => {
    const point = makeRibbonPoint({
      width: { left: 12, right: 18, linked: false },
    });
    expect(getRibbonPointHalfWidth(point, DEFAULT_RIBBON_WIDTH, "left")).to.equal(12);
    expect(getRibbonPointHalfWidth(point, DEFAULT_RIBBON_WIDTH, "right")).to.equal(18);
    expect(getRibbonPointWidth(point, DEFAULT_RIBBON_WIDTH)).to.equal(30);
    expect(getRibbonPointWidth(point, DEFAULT_RIBBON_WIDTH, "left")).to.equal(24);
    expect(getRibbonPointWidth(point, DEFAULT_RIBBON_WIDTH, "right")).to.equal(36);
  });

  it("returns nudge only for unlocked non-zero-width sides", () => {
    const point = makeRibbonPoint({
      nudge: { left: 7, right: 9 },
      locked: { right: { slide: true } },
    });
    expect(getRibbonPointNudge(point, "left")).to.equal(7);
    expect(getRibbonPointNudge(point, "right")).to.equal(0);

    const zeroWidthPoint = makeRibbonPoint({
      width: { left: 0, right: 40, linked: false },
      nudge: { left: 11, right: 13 },
    });
    expect(getRibbonPointNudge(zeroWidthPoint, "left")).to.equal(0);
    expect(getRibbonPointNudge(zeroWidthPoint, "right")).to.equal(13);
  });

  it("builds line and cubic segments between on-curve ribbon points", () => {
    const points = [
      makeRibbonPoint({ id: 1, x: 0, y: 0 }),
      makeRibbonPoint({ id: 2, x: 25, y: 50, type: "cubic" }),
      makeRibbonPoint({ id: 3, x: 75, y: 50, type: "cubic" }),
      makeRibbonPoint({ id: 4, x: 100, y: 0 }),
    ];
    const segments = buildSegmentsFromRibbonPoints(points, false);
    expect(segments).to.have.length(1);
    expect(segments[0].startPoint.id).to.equal(1);
    expect(segments[0].endPoint.id).to.equal(4);
    expect(segments[0].controlPoints.map((point) => point.id)).to.deep.equal([2, 3]);
  });

  it("calculates normals and edgePoint endpoints using the donor orientation", () => {
    const contour = makeRibbonContour({
      points: [
        makeRibbonPoint({ id: 1, x: 0, y: 0 }),
        makeRibbonPoint({ id: 2, x: 100, y: 0 }),
      ],
    });
    const normal = calculateNormalAtRibbonPoint(contour, 0);
    expect(normal.x).to.be.closeTo(0, 1e-9);
    expect(normal.y).to.be.closeTo(-1, 1e-9);

    expect(
      projectRibbonEdgePointPoint(contour.points[0], normal, 40, "left")
    ).to.deep.equal({
      x: 0,
      y: -40,
    });
    expect(
      projectRibbonEdgePointPoint(contour.points[0], normal, 40, "right", 10)
    ).to.deep.equal({
      x: 10,
      y: 40,
    });
  });
});

describe("ribbon-model edgePoint mutation helpers", () => {
  it("sets linked symmetric side widths", () => {
    const point = makeRibbonPoint({
      width: { left: 40, right: 40, linked: true },
    });

    setRibbonPointSideWidth(point, DEFAULT_RIBBON_WIDTH, "left", 55);

    expect(point.width).to.deep.equal({
      left: 55,
      right: 55,
      linked: true,
      tied: true,
    });
  });

  it("sets unlinked asymmetric side widths without changing the opposite side", () => {
    const point = makeRibbonPoint({
      width: { left: 40, right: 60, linked: false },
    });

    setRibbonPointSideWidth(point, DEFAULT_RIBBON_WIDTH, "left", 55);

    expect(point.width).to.deep.equal({
      left: 55,
      right: 60,
      linked: false,
      tied: true,
    });
  });

  it("initializes missing width from the global default width", () => {
    const point = { id: 1, x: 0, y: 0, type: null };

    setRibbonPointSideWidth(point, 120, "right", 55, { linked: false });

    expect(point.width).to.deep.equal({
      tied: true,
      left: DEFAULT_RIBBON_WIDTH / 2,
      right: 55,
      linked: false,
    });
  });

  it("returns only the active edgePoint side for single-sided contours", () => {
    const contour = makeRibbonContour({ singleSided: "right" });
    const point = makeRibbonPoint();

    expect(getRibbonEdgePointSidesForPoint(contour, point)).to.deep.equal(["right"]);
  });

  it("sets canonical side nudge values", () => {
    const point = makeRibbonPoint();

    setRibbonPointSideNudge(point, "left", 12.4);
    setRibbonPointSideNudge(point, "right", -8.6);

    expect(point.nudge).to.deep.equal({ left: 12, right: -9 });
  });

  it("sets non-negative rounded contour default widths", () => {
    const contour = makeRibbonContour({ defaultWidth: 80 });

    setRibbonContourDefaultWidth(contour, -12.4);
    expect(contour.defaultWidth).to.equal(0);

    setRibbonContourDefaultWidth(contour, 95.6);
    expect(contour.defaultWidth).to.equal(96);
  });
});

describe("ribbon-model handle offset helpers", () => {
  it("returns a default handle offset for missing values", () => {
    expect(getRibbonHandleOffset({}, "left", "in")).to.deep.equal({
      x: 0,
      y: 0,
      detached: false,
      collapsedByCurvature: false,
      turn: 0,
      turnKeepsLength: false,
    });
  });

  it("stores whether a hand turn keeps the handle's length", () => {
    const point = makeRibbonPoint();
    setRibbonHandleTurn(point, "left", "out", 12, { keepsLength: true });
    expect(getRibbonHandleOffset(point, "left", "out").turnKeepsLength).to.be.true;
    setRibbonHandleOffset(point, "left", "out", { x: 3, y: 4 });
    const offset = getRibbonHandleOffset(point, "left", "out");
    expect(offset.turn).to.equal(12);
    expect(offset.turnKeepsLength).to.be.true;
    setRibbonHandleTurn(point, "left", "out", 12);
    expect(getRibbonHandleOffset(point, "left", "out").turnKeepsLength).to.be.false;
  });

  it("sets rounded canonical 2D handle offsets", () => {
    const point = makeRibbonPoint();

    setRibbonHandleOffset(point, "left", "out", { x: 12.4, y: -3.7 });

    expect(point.handleOffsets.leftOut).to.deep.equal({
      x: 12,
      y: -4,
      detached: false,
    });
  });

  it("sets detached state for both handles on a side", () => {
    const point = makeRibbonPoint();

    setRibbonHandleDetached(point, "right", true);

    expect(point.handleOffsets.rightIn).to.deep.equal({
      x: 0,
      y: 0,
      detached: true,
    });
    expect(point.handleOffsets.rightOut).to.deep.equal({
      x: 0,
      y: 0,
      detached: true,
    });
  });

  it("clears detached state again (un-detach)", () => {
    const point = makeRibbonPoint({
      handleOffsets: {
        rightIn: { x: 5, y: 6, detached: true },
        rightOut: { x: -5, y: -6, detached: true },
      },
    });

    setRibbonHandleDetached(point, "right", false);

    expect(point.handleOffsets.rightIn).to.deep.equal({
      x: 5,
      y: 6,
      detached: false,
    });
    expect(point.handleOffsets.rightOut).to.deep.equal({
      x: -5,
      y: -6,
      detached: false,
    });
  });

  it("rejects invalid handle sides and roles", () => {
    expect(() => getRibbonHandleOffsetKey("center", "in")).to.throw(
      "invalid ribbon edgePoint side"
    );
    expect(() => getRibbonHandleOffsetKey("left", "middle")).to.throw(
      "invalid ribbon handle role"
    );
  });
});

describe("ribbon-model id accessors and mutators", () => {
  it("appends contours and points using stable ids", () => {
    const ribbon = makeEmptyRibbonData();
    const contour = appendRibbonContour(ribbon, { closed: true });
    const p0 = appendRibbonPoint(ribbon, contour.id, { x: 100, y: 200 });
    const p1 = appendRibbonPoint(ribbon, contour.id, { x: 150, y: 250 });

    expect(getRibbonContour(ribbon, contour.id)).to.equal(contour);
    expect(getRibbonPoint(ribbon, contour.id, p0.id)).to.equal(p0);
    expect(getRibbonPoint(ribbon, contour.id, p1.id)).to.equal(p1);
    expect(ribbon.nextId).to.equal(4);
  });

  it("updates a point by id and keeps canonical point shape", () => {
    const ribbon = makeEmptyRibbonData();
    const contour = appendRibbonContour(ribbon);
    const point = appendRibbonPoint(ribbon, contour.id, { x: 10, y: 20 });

    const updated = updateRibbonPoint(ribbon, contour.id, point.id, {
      x: Number.NaN,
      y: 35,
      type: "bogus",
      width: { left: 14, right: 18, linked: false },
    });

    expect(updated).to.equal(getRibbonPoint(ribbon, contour.id, point.id));
    expect(updated).to.include({ id: point.id, x: 0, y: 35, type: null });
    expect(updated.width).to.deep.equal({
      left: 14,
      right: 18,
      linked: false,
      tied: true,
    });
  });

  it("deletes points by id and reports missing targets", () => {
    const ribbon = makeEmptyRibbonData();
    const contour = appendRibbonContour(ribbon);
    const point = appendRibbonPoint(ribbon, contour.id, { x: 10, y: 20 });

    expect(deleteRibbonPoints(ribbon, [[contour.id, point.id]])).to.equal(true);
    expect(getRibbonContour(ribbon, contour.id)).to.equal(null);
    expect(deleteRibbonPoints(ribbon, [[contour.id, point.id]])).to.equal(false);
    expect(appendRibbonPoint(ribbon, 999, { x: 1, y: 2 })).to.equal(null);
    expect(updateRibbonPoint(ribbon, 999, point.id, { x: 1 })).to.equal(null);
  });
});

describe("ribbon-model shape-preserving multi-point deletion", () => {
  function makeCurveContour(ribbon) {
    const contour = appendRibbonContour(ribbon);
    const a = appendRibbonPoint(ribbon, contour.id, { x: 0, y: 0 });
    const h1 = appendRibbonPoint(ribbon, contour.id, {
      x: 30,
      y: 0,
      type: "cubic",
    });
    const h2 = appendRibbonPoint(ribbon, contour.id, {
      x: 70,
      y: 40,
      type: "cubic",
    });
    const b = appendRibbonPoint(ribbon, contour.id, {
      x: 100,
      y: 40,
      smooth: true,
    });
    const h3 = appendRibbonPoint(ribbon, contour.id, {
      x: 130,
      y: 40,
      type: "cubic",
    });
    const h4 = appendRibbonPoint(ribbon, contour.id, {
      x: 170,
      y: 0,
      type: "cubic",
    });
    const c = appendRibbonPoint(ribbon, contour.id, { x: 200, y: 0 });
    return { contour, a, h1, h2, b, h3, h4, c };
  }

  it("deleting a mid on-curve removes adjacent handles and refits the bridge", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, b, c } = makeCurveContour(ribbon);

    const modified = deleteRibbonPoints(ribbon, [[contour.id, b.id]]);

    expect(modified).to.equal(true);
    const points = getRibbonContour(ribbon, contour.id).points;
    expect(points[0].id).to.equal(a.id);
    expect(points[points.length - 1].id).to.equal(c.id);
    expect(points).to.have.length(4);
    expect(points[1].type).to.equal("cubic");
    expect(points[2].type).to.equal("cubic");
    const ids = points.map((point) => point.id);
    expect(new Set(ids).size).to.equal(ids.length);
    for (const id of ids) {
      expect(id).to.be.below(ribbon.nextId);
    }
  });

  it("deleting an off-curve also removes its paired handle, leaving a line", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, h1, b } = makeCurveContour(ribbon);

    deleteRibbonPoints(ribbon, [[contour.id, h1.id]]);

    const points = getRibbonContour(ribbon, contour.id).points;
    expect(points[0].id).to.equal(a.id);
    expect(points[1].id).to.equal(b.id);
    expect(points[1].type).to.equal(null);
    expect(points.slice(2).filter((point) => point.type === "cubic")).to.have.length(2);
  });

  it("deleting an off-curve realigns the smooth point's surviving handle", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, h1, b, h3 } = makeCurveContour(ribbon);

    deleteRibbonPoints(ribbon, [[contour.id, h1.id]]);

    const points = getRibbonContour(ribbon, contour.id).points;
    const survivor = points.find((point) => point.id === h3.id);
    const along = { x: b.x - a.x, y: b.y - a.y };
    const out = { x: survivor.x - b.x, y: survivor.y - b.y };
    const offLine =
      Math.abs(along.x * out.y - along.y * out.x) / Math.hypot(along.x, along.y);
    expect(offLine).to.be.below(0.5);
    expect(along.x * out.x + along.y * out.y).to.be.above(0);
    expect(Math.hypot(out.x, out.y)).to.be.closeTo(30, 0.5);
  });

  it("deleting an open-contour endpoint clears its handles and moves cap data", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, b } = makeCurveContour(ribbon);
    updateRibbonPoint(ribbon, contour.id, a.id, {
      capStyle: "round",
      capRadiusRatio: 0.125,
      edgePointAngleLock: "vertical",
    });

    deleteRibbonPoints(ribbon, [[contour.id, a.id]]);

    const points = getRibbonContour(ribbon, contour.id).points;
    expect(points[0].id).to.equal(b.id);
    expect(points[0].type).to.equal(null);
    expect(points[0].capStyle).to.equal("round");
    expect(points[0].capRadiusRatio).to.equal(0.125);
    expect(points[0].edgePointAngleLock).to.equal("vertical");
  });

  it("moves cap fields to the new endpoint but not corner-rounding fields", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, b } = makeCurveContour(ribbon);
    updateRibbonPoint(ribbon, contour.id, a.id, {
      capStyle: "sharp",
      capAngle: 30,
      corner: {
        linked: true,
        left: { distance: 12, curvature: 0.5 },
        right: { distance: 12, curvature: 0.5 },
      },
    });

    deleteRibbonPoints(ribbon, [[contour.id, a.id]]);

    const newFirst = getRibbonContour(ribbon, contour.id).points[0];
    expect(newFirst.id).to.equal(b.id);
    expect(newFirst.capStyle).to.equal("sharp");
    expect(newFirst.capAngle).to.equal(30);
    expect(newFirst.corner?.left?.distance ?? 0).to.equal(0);
    expect(newFirst.corner?.right?.distance ?? 0).to.equal(0);
  });

  it("removes a contour once no on-curve points remain", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, a, b, c } = makeCurveContour(ribbon);

    deleteRibbonPoints(ribbon, [
      [contour.id, a.id],
      [contour.id, b.id],
      [contour.id, c.id],
    ]);

    expect(getRibbonContour(ribbon, contour.id)).to.equal(null);
  });

  it("clears the smooth flag when a surviving point loses all handles", () => {
    const ribbon = makeEmptyRibbonData();
    const { contour, h1, b, h3 } = makeCurveContour(ribbon);

    deleteRibbonPoints(ribbon, [
      [contour.id, h1.id],
      [contour.id, h3.id],
    ]);

    const points = getRibbonContour(ribbon, contour.id).points;
    const survivorB = points.find((point) => point.id === b.id);
    expect(survivorB.smooth).to.equal(false);
  });
});

describe("ribbon-model panel-facing mutators", () => {
  function makePoint(overrides = {}) {
    return makeRibbonPoint({ x: 0, y: 0, ...overrides });
  }

  it("total width preserves existing distribution", () => {
    const point = makePoint({ width: { left: 30, right: 10, linked: false } });
    setRibbonPointTotalWidth(point, 80, 80);
    expect(point.width.left).to.equal(60);
    expect(point.width.right).to.equal(20);
  });

  it("side width with linked true applies the same delta to the other side", () => {
    const point = makePoint({ width: { left: 40, right: 40, linked: true } });
    setRibbonPointSideWidth(point, 80, "left", 30);
    expect(point.width.left).to.equal(30);
    expect(point.width.right).to.equal(30);
  });

  it("linked side width moves an asymmetric pair by one delta", () => {
    const point = makePoint({ width: { left: 60, right: 20, linked: true } });
    setRibbonPointSideWidth(point, 80, "left", 50);
    expect(point.width.left).to.equal(50);
    expect(point.width.right).to.equal(10);
  });

  it("width from a side keeps the share, not the difference", () => {
    const point = makePoint({ width: { left: 60, right: 20, linked: true } });
    setRibbonPointWidthFromSide(point, 80, "left", 50);
    expect(point.width.left).to.equal(50);
    expect(point.width.right).to.equal(17);
  });

  it("width from a side refuses a side that holds no width", () => {
    const point = makePoint({ width: { left: 60, right: 0, linked: true } });
    expect(setRibbonPointWidthFromSide(point, 80, "right", 20)).to.equal(false);
    expect(point.width.left).to.equal(60);
    expect(point.width.right).to.equal(0);
  });

  it("width from a side states one side when unlinked", () => {
    const point = makePoint({ width: { left: 60, right: 20, linked: false } });
    setRibbonPointWidthFromSide(point, 80, "left", 50);
    expect(point.width.left).to.equal(50);
    expect(point.width.right).to.equal(20);
  });

  it("linked side width clamps the other side at zero", () => {
    const point = makePoint({ width: { left: 60, right: 20, linked: true } });
    setRibbonPointSideWidth(point, 80, "left", 10);
    expect(point.width.left).to.equal(10);
    expect(point.width.right).to.equal(0);
  });

  it("side width with linked false changes one side", () => {
    const point = makePoint({ width: { left: 40, right: 40, linked: false } });
    setRibbonPointSideWidth(point, 80, "left", 30);
    expect(point.width.left).to.equal(30);
    expect(point.width.right).to.equal(40);
  });

  it("distribution -100 collapses left and preserves total", () => {
    const point = makePoint({ width: { left: 40, right: 40, linked: false } });
    setRibbonPointWidthDistribution(point, 80, -100);
    expect(point.width.left).to.equal(0);
    expect(point.width.right).to.equal(80);
  });

  it("distribution 100 collapses right and preserves total", () => {
    const point = makePoint({ width: { left: 40, right: 40, linked: false } });
    setRibbonPointWidthDistribution(point, 80, 100);
    expect(point.width.left).to.equal(80);
    expect(point.width.right).to.equal(0);
  });

  it("linked toggle preserves current effective widths", () => {
    const point = makePoint({ width: { left: 30, right: 50, linked: false } });
    setRibbonPointWidthLinked(point, true);
    expect(point.width.left).to.equal(30);
    expect(point.width.right).to.equal(50);
    expect(point.width.linked).to.equal(true);
  });

  it("collapsing a side clears its edgePoint adjustments but not its lock", () => {
    const point = makePoint({
      width: { left: 40, right: 40, linked: false },
      locked: { left: { slide: true } },
      nudge: { left: 5, right: 5 },
      handleOffsets: { leftIn: { x: 1, y: 2, detached: true } },
    });
    setRibbonPointWidthDistribution(point, 80, -100);
    expect(point.nudge.left).to.equal(0);
    expect(point.handleOffsets.leftIn).to.equal(undefined);
    expect(point.locked.left.slide).to.equal(true);
    expect(point.nudge.right).to.equal(5);
  });

  it("single-sided null/left/right normalizes contour.singleSided", () => {
    const contour = makeRibbonContour();
    setRibbonContourSingleSided(contour, "left");
    expect(contour.singleSided).to.equal("left");
    setRibbonContourSingleSided(contour, "right");
    expect(contour.singleSided).to.equal("right");
    setRibbonContourSingleSided(contour, "bogus");
    expect(contour.singleSided).to.equal(null);
  });

  it("reversed is a boolean the contour always holds", () => {
    const contour = makeRibbonContour();
    expect(contour.reversed).to.equal(false);
    setRibbonContourReversed(contour, true);
    expect(contour.reversed).to.equal(true);
    setRibbonContourReversed(contour, false);
    expect(contour.reversed).to.equal(false);
    setRibbonContourReversed(contour, "yes");
    expect(contour.reversed).to.equal(false);
  });

  it("contour default width clamps and rounds", () => {
    const contour = makeRibbonContour();
    setRibbonContourDefaultWidth(contour, -10);
    expect(contour.defaultWidth).to.equal(0);
    setRibbonContourDefaultWidth(contour, 42.4);
    expect(contour.defaultWidth).to.equal(42);
  });

  it("cap round params write canonical cap fields only", () => {
    const point = makePoint();
    setRibbonCapParameters(point, {
      capStyle: "round",
      capRadiusRatio: 0.25,
      capTension: 0.6,
      leftWidth: 99,
    });
    expect(point.capStyle).to.equal("round");
    expect(point.capRadiusRatio).to.equal(0.25);
    expect(point.capTension).to.equal(0.6);
    expect(point.leftWidth).to.equal(undefined);
  });

  it("cap sharp params write canonical cap fields only", () => {
    const point = makePoint();
    setRibbonCapParameters(point, {
      capStyle: "sharp",
      capAngle: 30,
      capDistance: 12,
    });
    expect(point.capStyle).to.equal("sharp");
    expect(point.capAngle).to.equal(30);
    expect(point.capDistance).to.equal(12);
  });

  it("a linked corner write reaches both sides", () => {
    const point = makePoint();
    setRibbonCornerParameters(point, { side: "left", distance: 18 });
    expect(point.corner.left.distance).to.equal(18);
    expect(point.corner.right.distance).to.equal(18);
  });

  it("an unlinked corner write reaches one side", () => {
    const point = makePoint({ corner: { linked: false } });
    setRibbonCornerParameters(point, { side: "left", distance: 18 });
    expect(point.corner.left.distance).to.equal(18);
    expect(point.corner.right.distance).to.equal(0);
  });

  it("corner values are bounded where they are written", () => {
    const point = makePoint();
    setRibbonCornerParameters(point, { side: "left", distance: -5, curvature: 4 });
    expect(point.corner.left.distance).to.equal(0);
    expect(point.corner.left.curvature).to.equal(1);
  });

  it("the link flag is written on its own", () => {
    const point = makePoint();
    setRibbonCornerParameters(point, { linked: false });
    expect(point.corner.linked).to.equal(false);
  });

  it("reset edgePoint removes nudge/handle offsets/curvature for one side, leaving locks", () => {
    const point = makePoint({
      locked: { left: { handles: true }, right: { handles: true } },
      nudge: { left: 5, right: 7 },
      handleNudge: { left: 4, right: 6 },
      segmentCurvature: { left: 0.4, right: 0.7 },
      handleOffsets: {
        leftIn: { x: 1, y: 2, detached: true },
        rightOut: { x: 3, y: 4, detached: false },
      },
    });
    resetRibbonEditableEdgePoint(point, "left");
    expect(point.nudge.left).to.equal(0);
    expect(point.handleNudge.left).to.equal(0);
    expect(point.segmentCurvature.left).to.equal(null);
    expect(point.handleOffsets.leftIn).to.equal(undefined);
    expect(point.locked.left.handles).to.equal(true);
    expect(point.nudge.right).to.equal(7);
    expect(point.handleNudge.right).to.equal(6);
    expect(point.segmentCurvature.right).to.equal(0.7);
    expect(point.handleOffsets.rightOut).to.not.equal(undefined);
  });

  it("reset edgePoint slide clears only the on-curve slide for one side", () => {
    const point = makePoint({
      nudge: { left: 5, right: 7 },
      handleNudge: { left: 4, right: 6 },
      segmentCurvature: { left: 0.4, right: 0.7 },
      handleOffsets: { leftIn: { x: 1, y: 2, detached: true } },
    });
    resetRibbonEdgePointSlide(point, "left");
    expect(point.nudge.left).to.equal(0);
    expect(point.nudge.right).to.equal(7);
    expect(point.handleNudge.left).to.equal(4);
    expect(point.segmentCurvature.left).to.equal(0.4);
    expect(point.handleOffsets.leftIn).to.not.equal(undefined);
  });

  it("reset edgePoint handles removes only handle offsets for one side", () => {
    const point = makePoint({
      nudge: { left: 5, right: 7 },
      segmentCurvature: { left: 0.4, right: 0.7 },
      handleOffsets: {
        leftIn: { x: 1, y: 2, detached: true },
        rightOut: { x: 3, y: 4, detached: false },
      },
    });
    resetRibbonEditableEdgePointHandles(point, "left");
    expect(point.handleOffsets.leftIn).to.equal(undefined);
    expect(point.nudge.left).to.equal(5);
    expect(point.segmentCurvature.left).to.equal(0.4);
    expect(point.handleOffsets.rightOut).to.not.equal(undefined);
  });

  it("reset single edgePoint handle clears only that handle, not its pair", () => {
    const point = makePoint({
      nudge: { left: 5, right: 7 },
      handleOffsets: {
        leftIn: { x: 1, y: 2, detached: false },
        leftOut: { x: 3, y: 4, detached: false },
        rightIn: { x: 5, y: 6, detached: false },
      },
    });
    resetRibbonEditableEdgePointHandle(point, "left", "in");
    expect(point.handleOffsets.leftIn).to.equal(undefined);
    expect(point.handleOffsets.leftOut).to.deep.equal({ x: 3, y: 4, detached: false });
    expect(point.handleOffsets.rightIn).to.deep.equal({ x: 5, y: 6, detached: false });
    expect(point.nudge.left).to.equal(5);
  });

  it("reset single edgePoint handle drops detach so the handle re-derives", () => {
    const point = makePoint({
      handleOffsets: {
        leftIn: { x: 12, y: -8, detached: true },
        leftOut: { x: 3, y: 4, detached: true },
      },
    });
    resetRibbonEditableEdgePointHandle(point, "left", "in");
    expect(point.handleOffsets.leftIn).to.equal(undefined);
    expect(point.handleOffsets.leftOut.detached).to.equal(true);
  });

  it("reset single edgePoint handle rejects a bad side or role", () => {
    const point = makePoint({});
    expect(() => resetRibbonEditableEdgePointHandle(point, "middle", "in")).to.throw();
    expect(() =>
      resetRibbonEditableEdgePointHandle(point, "left", "onCurve")
    ).to.throw();
  });
});

describe("ribbon-model transform/translate/id-allocation", () => {
  function makeFixture() {
    return {
      version: RIBBON_SCHEMA_VERSION,
      nextId: 10,
      contours: [
        {
          id: 1,
          closed: true,
          singleSided: "left",
          capBallSide: "right",
          defaultWidth: 80,
          points: [
            {
              id: 2,
              x: 100,
              y: 200,
              type: null,
              smooth: false,
              width: { left: 30, right: 50, linked: true, tied: false },
              nudge: { left: 3, right: -7 },
              handleNudge: { left: 2, right: -5 },
              locked: {
                left: { handles: true, slide: true, width: true },
                right: { handles: false, slide: false, width: false },
              },
              segmentCurvature: { left: 0.3, right: 0.8 },
              capBallSide: "left",
              capAngle: 12,
              corner: {
                linked: false,
                left: { distance: 12, curvature: 0.4 },
                right: { distance: 30, curvature: 0.9 },
              },
              editable: { left: true, right: false },
              handleOffsets: {
                leftIn: { x: 10, y: 2, detached: true },
                leftOut: { x: 4, y: 5, detached: false },
                rightIn: { x: -6, y: 7, detached: false },
                rightOut: { x: 8, y: -9, detached: true },
              },
            },
            { id: 3, x: 150, y: 250, type: "cubic", smooth: false },
          ],
        },
      ],
      generated: [
        {
          ribbonContourId: 1,
          pathContourIndex: 0,
          pointMap: [
            { ribbonPointId: 2, side: "left", role: "onCurve" },
            { ribbonPointId: 3, side: "left", role: "in" },
          ],
        },
      ],
    };
  }

  it("translate shifts every point by (dx, dy)", () => {
    const out = translateRibbonData(makeFixture(), 5, -7);
    expect(out.contours[0].points[0].x).to.equal(105);
    expect(out.contours[0].points[0].y).to.equal(193);
    expect(out.contours[0].points[1].x).to.equal(155);
    expect(out.contours[0].points[1].y).to.equal(243);
  });

  it("translate leaves widths/nudges/handleOffsets unchanged", () => {
    const out = translateRibbonData(makeFixture(), 5, -7);
    const point = out.contours[0].points[0];
    expect(point.width).to.deep.equal({
      left: 30,
      right: 50,
      linked: true,
      tied: false,
    });
    expect(point.nudge).to.deep.equal({ left: 3, right: -7 });
    expect(point.handleNudge).to.deep.equal({ left: 2, right: -5 });
    expect(point.handleOffsets.leftIn).to.deep.equal({
      x: 10,
      y: 2,
      detached: true,
    });
  });

  it("translate does not mutate the input", () => {
    const input = makeFixture();
    translateRibbonData(input, 5, -7);
    expect(input.contours[0].points[0].x).to.equal(100);
  });

  it("transform applies the affine to point coordinates", () => {
    const out = transformRibbonData(makeFixture(), new Transform(2, 0, 0, 3, 10, 20));
    expect(out.contours[0].points[0].x).to.equal(210);
    expect(out.contours[0].points[0].y).to.equal(620);
  });

  it("transform applies only the linear part to handle offsets", () => {
    const out = transformRibbonData(makeFixture(), new Transform(2, 0, 0, 3, 10, 20));
    expect(out.contours[0].points[0].handleOffsets.leftIn.x).to.equal(20);
    expect(out.contours[0].points[0].handleOffsets.leftIn.y).to.equal(6);
    expect(out.contours[0].points[0].handleOffsets.leftIn.detached).to.equal(true);
  });

  it("transform of a reflection swaps side-owned point and contour data", () => {
    const out = transformRibbonData(makeFixture(), new Transform(-1, 0, 0, 1, 0, 0));
    const contour = out.contours[0];
    const point = contour.points[0];
    expect(point.x).to.equal(-100);
    expect(point.width).to.deep.equal({
      left: 50,
      right: 30,
      linked: true,
      tied: false,
    });
    expect(point.nudge).to.deep.equal({ left: -7, right: 3 });
    expect(point.handleNudge).to.deep.equal({ left: -5, right: 2 });
    expect(point.locked).to.deep.equal({
      left: { handles: false, slide: false, width: false },
      right: { handles: true, slide: true, width: true },
    });
    expect(point.segmentCurvature).to.deep.equal({ left: 0.8, right: 0.3 });
    expect(point.handleOffsets).to.deep.equal({
      leftIn: { x: 6, y: 7, detached: false },
      leftOut: { x: -8, y: -9, detached: true },
      rightIn: { x: -10, y: 2, detached: true },
      rightOut: { x: -4, y: 5, detached: false },
    });
    expect(point.capBallSide).to.equal("right");
    expect(point.capAngle).to.equal(-12);
    expect(point.corner.left).to.deep.equal({ distance: 30, curvature: 0.9 });
    expect(point.corner.right).to.deep.equal({ distance: 12, curvature: 0.4 });
    expect(contour.singleSided).to.equal("right");
    expect(contour.capBallSide).to.equal("left");
  });

  it("transform without reflection keeps sides and signed side parameters", () => {
    const out = transformRibbonData(makeFixture(), new Transform(0, 1, -1, 0, 0, 0));
    const contour = out.contours[0];
    const point = contour.points[0];
    expect(point.width).to.deep.equal({
      left: 30,
      right: 50,
      linked: true,
      tied: false,
    });
    expect(point.nudge).to.deep.equal({ left: 3, right: -7 });
    expect(point.segmentCurvature).to.deep.equal({ left: 0.3, right: 0.8 });
    expect(point.handleOffsets.leftIn).to.deep.equal({
      x: -2,
      y: 10,
      detached: true,
    });
    expect(point.capBallSide).to.equal("left");
    expect(point.capAngle).to.equal(12);
    expect(point.corner.left).to.deep.equal({ distance: 12, curvature: 0.4 });
    expect(point.corner.right).to.deep.equal({ distance: 30, curvature: 0.9 });
    expect(contour.singleSided).to.equal("left");
    expect(contour.capBallSide).to.equal("right");
  });

  it("allocateRibbonIds re-keys contours and points from nextId", () => {
    const { data, nextId } = allocateRibbonIds(makeFixture(), 100);
    expect(data.contours[0].id).to.equal(100);
    expect(data.contours[0].points[0].id).to.equal(101);
    expect(data.contours[0].points[1].id).to.equal(102);
    expect(nextId).to.equal(103);
    expect(data.nextId).to.equal(103);
  });

  it("allocateRibbonIds rewrites provenance references", () => {
    const { data } = allocateRibbonIds(makeFixture(), 100);
    expect(data.generated[0].ribbonContourId).to.equal(100);
    expect(data.generated[0].pointMap[0].ribbonPointId).to.equal(101);
    expect(data.generated[0].pointMap[1].ribbonPointId).to.equal(102);
  });

  it("allocateRibbonIds preserves geometry and contour flags", () => {
    const { data } = allocateRibbonIds(makeFixture(), 100);
    expect(data.contours[0].closed).to.equal(true);
    expect(data.contours[0].defaultWidth).to.equal(80);
    expect(data.contours[0].points[0].x).to.equal(100);
    expect(data.contours[0].points[0].width).to.deep.equal({
      left: 30,
      right: 50,
      linked: true,
      tied: false,
    });
  });
});

describe("ribbon-model serif schema", () => {
  it("captures both halves, the links, the angle and the cup, and applies them", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: {
        links: { wingLength: false },
        axisMode: "tilt",
        axisTilt: 12,
        undersideCup: 12,
        left: { wingLength: 40 },
        right: { wingLength: 30 },
      },
    });
    const preset = captureSerifPreset(point);

    expect(preset.left.wingLength).to.equal(40);
    expect(preset.right.wingLength).to.equal(30);
    expect(preset.links.wingLength).to.equal(false);
    expect(preset.links.reach).to.equal(true);
    expect(preset).to.include({ axisMode: "tilt", axisTilt: 12, undersideCup: 12 });
    expect(preset).to.not.have.property("sides");

    const applied = applySerifPreset(preset);
    expect(applied.left.wingLength).to.equal(40);
    expect(applied.right.wingLength).to.equal(30);
    expect(applied.links.wingLength).to.equal(false);
    expect(applied).to.include({ axisMode: "tilt", axisTilt: 12, undersideCup: 12 });
  });

  it("captures a side that is switched off as zeroes", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: {
        sides: "left",
        left: { wingLength: 40 },
        right: { wingLength: 30, reach: 8 },
      },
    });
    const preset = captureSerifPreset(point);
    expect(preset.left.wingLength).to.equal(40);
    expect(Object.values(preset.right).every((value) => value === 0)).to.equal(true);
  });

  it("reads a one-wing preset onto both halves, every link closed", () => {
    for (const oneWing of [
      { wingLength: 40, undersideCup: 5 },
      { left: { wingLength: 40 }, undersideCup: 5 },
    ]) {
      const applied = applySerifPreset(oneWing);
      expect(applied.left.wingLength).to.equal(40);
      expect(applied.right.wingLength).to.equal(40);
      expect(Object.values(applied.links).every((value) => value === true)).to.equal(
        true
      );
      expect(applied.axisMode).to.equal("perpendicular");
      expect(applied.undersideCup).to.equal(5);
    }
  });

  it("starts a new serif on the default preset", () => {
    expect(DEFAULT_SERIF_PRESET.name).to.equal("Default");
    for (const side of ["left", "right"]) {
      expect(DEFAULT_SERIF_PRESET[side]).to.include({
        wingLength: 20,
        tipThickness: 20,
        wingSlope: 20,
        reach: 0,
        tension: 0,
        concavity: 0,
      });
    }
    expect(DEFAULT_SERIF_PRESET.undersideCup).to.equal(0);
  });

  it("writes a linked field to both halves and an unlinked one to its own", () => {
    const point = { x: 0, y: 0 };
    setRibbonSerifParameters(point, { left: { wingLength: 30 } });
    expect(point.serif.right.wingLength).to.equal(30);

    setRibbonSerifParameters(point, { links: { reach: false } });
    setRibbonSerifParameters(point, { left: { reach: 12 } });
    expect(point.serif.left.reach).to.equal(12);
    expect(point.serif.right.reach).to.equal(0);
    expect(point.serif.links.wingLength).to.equal(true);
  });

  it("reads a split terminal, or the old link flag, as both sides with every link open", () => {
    for (const serif of [{ sides: "split" }, { linked: false }]) {
      const point = normalizeRibbonPoint({ x: 0, y: 0, serif });
      expect(point.serif.sides).to.equal("both");
      expect(
        Object.values(point.serif.links).every((value) => value === false)
      ).to.equal(true);
      expect(point.serif).to.not.have.property("linked");
    }
  });

  it("accepts serif as a cap style", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0, capStyle: "serif" });
    expect(point.capStyle).to.equal("serif");
  });

  it("fills every unset half field with zero", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: { left: { wingLength: 40 } },
    });
    expect(point.serif.left.wingLength).to.equal(40);
    expect(point.serif.left.tension).to.equal(0);
    expect(point.serif.left.concavity).to.equal(0);
    expect(point.serif.left.easeCurvature).to.equal(0);
    expect(point.serif.right.wingLength).to.equal(0);
    expect(Object.keys(point.serif.left)).to.have.length(9);
  });

  it("stores the ease distance as typed", () => {
    const point = { x: 0, y: 0 };
    setRibbonSerifParameters(point, {
      left: { wingLength: 0, wingSlope: 10, reach: 0, easeDistance: 0.4 },
    });
    expect(point.serif.left.easeDistance).to.equal(0.4);
  });

  it("does not round the ease distance with the lengths", () => {
    const data = normalizeRibbonData({
      contours: [
        {
          id: 1,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              capStyle: "serif",
              serif: { left: { easeDistance: 0.4, reach: 10.4 } },
            },
            { id: 3, x: 0, y: 100 },
          ],
        },
      ],
    });
    roundRibbonCoordinates(data);
    const { left } = data.contours[0].points[0].serif;
    expect(left.easeDistance).to.equal(0.4);
    expect(left.reach).to.equal(10);
  });

  it("defaults the axis mode, both sides and every link closed", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    expect(point.serif.axisMode).to.equal("perpendicular");
    expect(point.serif.axisAngle).to.equal(0);
    expect(point.serif.axisTilt).to.equal(0);
    expect(point.serif.sides).to.equal("both");
    expect(Object.keys(point.serif.links)).to.have.length(9);
    expect(Object.values(point.serif.links).every((value) => value === true)).to.equal(
      true
    );
  });

  it("accepts the tilt mode and stores its angle", () => {
    const point = { x: 0, y: 0 };
    setRibbonSerifParameters(point, { axisMode: "tilt", axisTilt: -18 });
    expect(point.serif.axisMode).to.equal("tilt");
    expect(point.serif.axisTilt).to.equal(-18);
  });

  it("keeps the stored tilt when the field arrives empty", () => {
    const point = { x: 0, y: 0 };
    setRibbonSerifParameters(point, { axisMode: "tilt", axisTilt: 12 });
    setRibbonSerifParameters(point, { axisTilt: null });
    expect(point.serif.axisTilt).to.equal(12);
  });

  it("rejects an unknown axis mode", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: { axisMode: "diagonal" },
    });
    expect(point.serif.axisMode).to.equal("perpendicular");
  });

  it("defaults terminal-level values to zero when unset", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    expect(point.serif.undersideCup).to.equal(0);
  });

  it("does not put serif data on off-curve points", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0, type: "cubic", serif: {} });
    expect(point.serif).to.equal(undefined);
  });
});

describe("ribbon-model serif mirroring", () => {
  const mirrorX = { xx: -1, xy: 0, yx: 0, yy: 1, dx: 0, dy: 0 };
  const scaleUp = { xx: 2, xy: 0, yx: 0, yy: 2, dx: 0, dy: 0 };

  function serifPoint() {
    return normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: {
        left: { wingLength: 40, tipCutAngle: 5 },
        right: { wingLength: 90, tipCutAngle: -12 },
        axisMode: "absolute",
        axisAngle: 30,
      },
    });
  }

  it("swaps the two halves on a determinant flip", () => {
    const point = serifPoint();
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif.left.wingLength).to.equal(90);
    expect(point.serif.right.wingLength).to.equal(40);
  });

  it("negates the absolute axis angle on a flip", () => {
    const point = serifPoint();
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif.axisAngle).to.equal(-30);
  });

  it("negates the axis tilt on a flip", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: { axisMode: "tilt", axisTilt: 22 },
    });
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif.axisTilt).to.equal(-22);
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif.axisTilt).to.equal(22);
  });

  it("leaves the axis mode alone on a flip", () => {
    const point = normalizeRibbonPoint({
      x: 0,
      y: 0,
      serif: { axisMode: "horizontal" },
    });
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif.axisMode).to.equal("horizontal");
  });

  it("does not swap halves when the determinant is positive", () => {
    const point = serifPoint();
    transformRibbonPointMetadata(point, scaleUp);
    expect(point.serif.left.wingLength).to.equal(40);
    expect(point.serif.axisAngle).to.equal(30);
  });

  it("round-trips through two mirrors", () => {
    const point = serifPoint();
    const before = JSON.parse(JSON.stringify(point.serif));
    transformRibbonPointMetadata(point, mirrorX);
    transformRibbonPointMetadata(point, mirrorX);
    expect(point.serif).to.deep.equal(before);
  });
});

describe("ribbon-model edgePoint angle lock", () => {
  it("normalizes the lock to horizontal, vertical or null", () => {
    expect(
      makeRibbonPoint({ edgePointAngleLock: "vertical" }).edgePointAngleLock
    ).to.equal("vertical");
    expect(
      makeRibbonPoint({ edgePointAngleLock: "horizontal" }).edgePointAngleLock
    ).to.equal("horizontal");
    expect(
      makeRibbonPoint({ edgePointAngleLock: "diagonal" }).edgePointAngleLock
    ).to.equal(null);
    expect(makeRibbonPoint({}).edgePointAngleLock).to.equal(null);
  });

  it("sets and clears the lock through the mutator", () => {
    const point = makeRibbonPoint({});
    setRibbonPointEdgePointAngleLock(point, "horizontal");
    expect(point.edgePointAngleLock).to.equal("horizontal");
    setRibbonPointEdgePointAngleLock(point, null);
    expect(point.edgePointAngleLock).to.equal(null);
    setRibbonPointEdgePointAngleLock(point, "sideways");
    expect(point.edgePointAngleLock).to.equal(null);
  });

  it("overrides the edgePoint normal, keeping the side orientation", () => {
    const contour = makeRibbonContour({
      points: [
        makeRibbonPoint({ id: 1, x: 0, y: 0 }),
        makeRibbonPoint({ id: 2, x: 100, y: 100, edgePointAngleLock: "vertical" }),
      ],
    });
    const free = calculateNormalAtRibbonPoint(
      makeRibbonContour({
        points: [
          makeRibbonPoint({ id: 1, x: 0, y: 0 }),
          makeRibbonPoint({ id: 2, x: 100, y: 100 }),
        ],
      }),
      1
    );
    const locked = calculateNormalAtRibbonPoint(contour, 1);
    expect(locked).to.deep.equal({ x: 0, y: free.y >= 0 ? 1 : -1 });
  });
});

describe("harmonizing a ribbon centerline", () => {
  function makeKinkedRibbon() {
    return {
      version: RIBBON_SCHEMA_VERSION,
      nextId: 10,
      contours: [
        makeRibbonContour({
          id: 1,
          closed: false,
          points: [
            makeRibbonPoint({ id: 2, x: 0, y: 0 }),
            makeRibbonPoint({ id: 3, x: 40, y: 0, type: "cubic" }),
            makeRibbonPoint({ id: 4, x: 60, y: 40, type: "cubic" }),
            makeRibbonPoint({ id: 5, x: 100, y: 60, smooth: true }),
            makeRibbonPoint({ id: 6, x: 120, y: 70, type: "cubic" }),
            makeRibbonPoint({ id: 7, x: 190, y: 60, type: "cubic" }),
            makeRibbonPoint({ id: 8, x: 200, y: 0 }),
          ],
        }),
      ],
      generated: [],
    };
  }

  it("moves the handles at a smooth centerline joint", () => {
    const ribbon = makeKinkedRibbon();
    const before = ribbon.contours[0].points.map((point) => ({ ...point }));
    const report = harmonizeRibbonPoints(ribbon);
    const after = ribbon.contours[0].points;
    expect(report.some((entry) => entry.status === "harmonized")).to.equal(true);
    const moved = after.filter(
      (point, index) => point.x !== before[index].x || point.y !== before[index].y
    );
    expect(moved.length).to.be.greaterThan(0);
    expect(moved.every((point) => point.type === "cubic")).to.equal(true);
  });

  it("touches nothing outside the points it was given", () => {
    const ribbon = makeKinkedRibbon();
    const before = ribbon.contours[0].points.map((point) => ({ ...point }));
    harmonizeRibbonPoints(ribbon, new Set(["1/2"]));
    const after = ribbon.contours[0].points;
    for (let index = 0; index < after.length; index++) {
      expect(after[index].x).to.equal(before[index].x);
      expect(after[index].y).to.equal(before[index].y);
    }
  });

  it("balances a centerline segment's handles and leaves its ends", () => {
    const ribbon = makeKinkedRibbon();
    const before = ribbon.contours[0].points.map((point) => ({ ...point }));
    balanceRibbonPoints(ribbon, new Set(["1/8"]));
    const after = ribbon.contours[0].points;
    const moved = after.filter(
      (point, index) => point.x !== before[index].x || point.y !== before[index].y
    );
    expect(moved.map((point) => point.id).sort()).to.deep.equal([6, 7]);
  });
});

describe("ribbon edgePoint direction at a corner", () => {
  const contour = {
    id: 1,
    closed: false,
    defaultWidth: 80,
    singleSided: null,
    points: [
      { id: 2, x: 0, y: 0, type: null, smooth: false },
      { id: 3, x: 100, y: 0, type: null, smooth: false },
      { id: 4, x: 100, y: 100, type: null, smooth: false },
    ],
  };

  it("lies on the split line, not square to the arriving arm", () => {
    const normal = calculateNormalAtRibbonPoint(contour, 1);
    expect(Math.abs(normal.x)).to.be.closeTo(Math.SQRT1_2, 1e-9);
    expect(Math.abs(normal.y)).to.be.closeTo(Math.SQRT1_2, 1e-9);
  });

  it("reaches the place the two edges meet", () => {
    expect(ribbonEdgePointReach(contour, 1)).to.be.closeTo(Math.SQRT2, 1e-9);
  });

  it("puts both ends on the outline's own corner points", () => {
    const point = contour.points[1];
    const left = getRibbonEdgePointPosition(contour, point, "left");
    const right = getRibbonEdgePointPosition(contour, point, "right");
    expect(left.x).to.equal(140);
    expect(left.y).to.equal(-40);
    expect(right.x).to.equal(60);
    expect(right.y).to.equal(40);
  });

  it("holds the arriving arm's answer where the corner folds back", () => {
    const folded = {
      ...contour,
      points: [
        { id: 2, x: 0, y: 0, type: null, smooth: false },
        { id: 3, x: 100, y: 0, type: null, smooth: false },
        { id: 4, x: 0, y: 0.0001, type: null, smooth: false },
      ],
    };
    expect(ribbonEdgePointReach(folded, 1)).to.equal(1);
    const normal = calculateNormalAtRibbonPoint(folded, 1);
    expect(normal.x).to.be.closeTo(0, 1e-6);
    expect(Math.abs(normal.y)).to.be.closeTo(1, 1e-6);
  });

  it("holds it past the miter limit too, where the outline holds", () => {
    const spike = {
      ...contour,
      points: [
        { id: 2, x: 0, y: 0, type: null, smooth: false },
        { id: 3, x: 100, y: 0, type: null, smooth: false },
        { id: 4, x: 0, y: 20, type: null, smooth: false },
      ],
    };
    expect(ribbonEdgePointReach(spike, 1)).to.equal(1);
  });

  it("takes each end from the outline where the outline is handed over", () => {
    const one = {
      id: 1,
      closed: false,
      defaultWidth: 60,
      singleSided: null,
      points: [
        { id: 4, x: 348, y: 0, type: null, smooth: false },
        { id: 5, x: 348, y: 388, type: null, smooth: false },
        { id: 6, x: 316, y: 304, type: "cubic" },
        { id: 7, x: 280, y: 254, type: "cubic" },
        { id: 8, x: 174, y: 226, type: null, smooth: false },
      ],
    };
    const ribbonData = {
      contours: [one],
      generated: [
        {
          ribbonContourId: 1,
          pathContourIndex: 0,
          pointMap: [
            { ribbonPointId: 4, role: "onCurve", side: "left" },
            { ribbonPointId: 5, role: "onCurve", side: "left", arm: "in" },
            { ribbonPointId: 5, role: "onCurve", side: "left", arm: "out" },
            { ribbonPointId: 5, role: "out", side: "left" },
            { ribbonPointId: 8, role: "in", side: "left" },
            { ribbonPointId: 8, role: "onCurve", side: "left" },
            { ribbonPointId: 8, role: "onCurve", side: "right" },
            { ribbonPointId: 8, role: "in", side: "right" },
            { ribbonPointId: 5, role: "out", side: "right" },
            { ribbonPointId: 5, role: "onCurve", side: "right" },
            { ribbonPointId: 4, role: "onCurve", side: "right" },
          ],
        },
      ],
    };
    const path = VarPackedPath.fromUnpackedContours([
      {
        isClosed: true,
        points: [
          { x: 378, y: 0 },
          { x: 381, y: 388 },
          { x: 317, y: 400 },
          { x: 290, y: 328, type: "cubic" },
          { x: 266, y: 281, type: "cubic" },
          { x: 166, y: 255 },
          { x: 182, y: 197 },
          { x: 246, y: 214, type: "cubic" },
          { x: 288, y: 239, type: "cubic" },
          { x: 318, y: 273 },
          { x: 318, y: 0 },
        ],
      },
    ]);
    const ends = getRibbonEdgePointEndpoints(one, one.points[1], { ribbonData, path });
    expect(ends.left).to.deep.equal({ x: 381, y: 388 });
    expect(ends.right).to.deep.equal({ x: 318, y: 273 });
  });

  it("keeps the plain answer at a point that is not a corner", () => {
    const straight = {
      ...contour,
      points: [
        { id: 2, x: 0, y: 0, type: null, smooth: false },
        { id: 3, x: 100, y: 0, type: null, smooth: false },
        { id: 4, x: 200, y: 0, type: null, smooth: false },
      ],
    };
    const outline = {
      ribbonData: { contours: [straight], generated: [] },
      path: null,
    };
    const left = getRibbonEdgePointPosition(
      straight,
      straight.points[1],
      "left",
      outline
    );
    expect(left).to.deep.equal({ x: 100, y: -40 });
  });

  it("leaves a smooth point alone", () => {
    const smooth = {
      ...contour,
      points: contour.points.map((point, index) =>
        index === 1 ? { ...point, smooth: true } : point
      ),
    };
    const normal = calculateNormalAtRibbonPoint(smooth, 1);
    expect(Math.abs(normal.x)).to.be.closeTo(Math.SQRT1_2, 1e-9);
  });
});

describe("ribbon edgePoint reach under a forced angle", () => {
  function stem(edgePointAngleLock, edgePointAngleLockMode) {
    const width = { left: 40, right: 40 };
    const point = {
      type: null,
      smooth: false,
      width,
      edgePointAngleLock,
      edgePointAngleLockMode,
    };
    return {
      id: 1,
      closed: false,
      defaultWidth: 80,
      singleSided: null,
      points: [
        { id: 2, x: 0, y: 0, ...point },
        { id: 3, x: 100, y: 100, ...point },
      ],
    };
  }

  it("reaches one half-width where no angle is forced", () => {
    expect(ribbonEdgePointReach(stem(null), 0)).to.equal(1);
  });

  it("reaches further where the angle is forced", () => {
    expect(ribbonEdgePointReach(stem("horizontal"), 0)).to.be.closeTo(Math.SQRT2, 1e-9);
  });

  it("reaches one half-width in edgePoint mode", () => {
    expect(ribbonEdgePointReach(stem("horizontal", "edgePoint"), 0)).to.equal(1);
  });

  it("puts the edgePoint bar's ends a plain half-width out in edgePoint mode", () => {
    const contour = stem("horizontal", "edgePoint");
    const point = contour.points[0];
    const left = getRibbonEdgePointPosition(contour, point, "left");
    const right = getRibbonEdgePointPosition(contour, point, "right");
    expect(Math.abs(left.x - right.x)).to.equal(80);
  });

  it("puts the forced bar's ends on the edges the stroke's own width sets", () => {
    const contour = stem("horizontal");
    const point = contour.points[0];
    const left = getRibbonEdgePointPosition(contour, point, "left");
    const right = getRibbonEdgePointPosition(contour, point, "right");
    expect(left.y).to.equal(0);
    expect(right.y).to.equal(0);
    expect(Math.abs(left.x - right.x)).to.be.closeTo(80 * Math.SQRT2, 1);
    const across = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
    expect(
      Math.abs((left.x - right.x) * across.x + (left.y - right.y) * across.y)
    ).to.be.closeTo(80, 1);
  });
});

describe("reversing a ribbon contour's own point order", () => {
  function contour() {
    return {
      id: 1,
      closed: false,
      points: [
        {
          id: 10,
          x: 0,
          y: 0,
          type: null,
          smooth: false,
          width: { left: 10, right: 30 },
          nudge: { left: 3, right: -4 },
          segmentCurvature: { left: 0.7, right: null },
          handleOffsets: { leftOut: { x: 1, y: 2 }, rightIn: { x: 5, y: 6 } },
          capBallSide: "left",
        },
        { id: 11, x: 10, y: 40, type: "cubic" },
        { id: 12, x: 30, y: 60, type: "cubic" },
        {
          id: 13,
          x: 60,
          y: 60,
          type: null,
          smooth: false,
          width: { left: 20, right: 50 },
          nudge: { left: 0, right: 0 },
          segmentCurvature: { left: null, right: null },
          handleOffsets: {},
          capBallSide: null,
        },
      ],
    };
  }

  it("reverses the points and keeps every id", () => {
    const reversed = reverseRibbonContourPoints(contour());
    expect(reversed.points.map((point) => point.id)).to.deep.equal([13, 12, 11, 10]);
  });

  it("swaps the two sides of every per-side field", () => {
    const reversed = reverseRibbonContourPoints(contour());
    expect(reversed.points[3].width).to.deep.equal({ left: 30, right: 10 });
    expect(reversed.points[3].nudge).to.deep.equal({ left: -4, right: 3 });
    expect(reversed.points[3].capBallSide).to.equal("right");
  });

  it("swaps the in and out roles as well as the sides", () => {
    const reversed = reverseRibbonContourPoints(contour());
    const point = reversed.points[3];
    expect(point.handleOffsets.rightIn).to.deep.equal({ x: 1, y: 2 });
    expect(point.handleOffsets.leftOut).to.deep.equal({ x: 5, y: 6 });
  });

  it("carries a curvature pin to the point its segment now starts at", () => {
    const reversed = reverseRibbonContourPoints(contour());
    expect(reversed.points[3].segmentCurvature.left).to.equal(null);
    expect(reversed.points[3].segmentCurvature.right).to.equal(null);
    expect(reversed.points[0].segmentCurvature.right).to.equal(0.7);
  });

  it("leaves absolute directions alone", () => {
    const source = contour();
    source.points[0].edgePointAngleLock = "horizontal";
    source.points[0].capAngle = 20;
    const reversed = reverseRibbonContourPoints(source);
    expect(reversed.points[3].edgePointAngleLock).to.equal("horizontal");
    expect(reversed.points[3].capAngle).to.equal(20);
  });

  it("is its own inverse", () => {
    const source = contour();
    const twice = reverseRibbonContourPoints(reverseRibbonContourPoints(source));
    expect(twice).to.deep.equal(source);
  });
});

describe("joining two open ribbon contours", () => {
  function data() {
    const ribbonData = { nextId: 1, contours: [] };
    const first = appendRibbonContour(ribbonData, { closed: false, points: [] });
    const a = appendRibbonPoint(ribbonData, first.id, { x: 0, y: 0 });
    const b = appendRibbonPoint(ribbonData, first.id, { x: 50, y: 0 });
    const second = appendRibbonContour(ribbonData, { closed: false, points: [] });
    const c = appendRibbonPoint(ribbonData, second.id, { x: 100, y: 0 });
    const d = appendRibbonPoint(ribbonData, second.id, { x: 150, y: 0 });
    return { ribbonData, first, second, a, b, c, d };
  }

  it("joins a tail to a head, keeping the first contour", () => {
    const { ribbonData, first, second, b, c } = data();
    const result = joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(result.contourId).to.equal(first.id);
    expect(ribbonData.contours).to.have.length(1);
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 100, 150,
    ]);
  });

  it("joins a head to a tail without reversing anything", () => {
    const { ribbonData, first, second, a, d } = data();
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: a.id },
      { contourId: second.id, pointId: d.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      100, 150, 0, 50,
    ]);
  });

  it("reverses one contour where two tails meet", () => {
    const { ribbonData, first, second, b, d } = data();
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: d.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 150, 100,
    ]);
  });

  it("reverses one contour where two heads meet", () => {
    const { ribbonData, first, second, a, c } = data();
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: a.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      50, 0, 100, 150,
    ]);
  });

  it("never reuses the absorbed contour's id", () => {
    const { ribbonData, first, second, b, c } = data();
    const spent = second.id;
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    const fresh = appendRibbonContour(ribbonData, { closed: false, points: [] });
    expect(fresh.id).to.not.equal(spent);
  });

  it("closes the contour where both ends are its own", () => {
    const { ribbonData, first, a, b } = data();
    const result = joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: a.id },
      { contourId: first.id, pointId: b.id }
    );
    expect(result.closed).to.equal(true);
    expect(ribbonData.contours[0].closed).to.equal(true);
    expect(ribbonData.contours[0].points).to.have.length(2);
  });

  it("refuses a point that is not an open end", () => {
    const { ribbonData, first, second, b, c } = data();
    appendRibbonPoint(ribbonData, first.id, { x: 75, y: 0 });
    expect(
      joinRibbonContours(
        ribbonData,
        { contourId: first.id, pointId: b.id },
        { contourId: second.id, pointId: c.id }
      )
    ).to.equal(null);
  });

  it("refuses to join a closed contour", () => {
    const { ribbonData, first, second, b, c } = data();
    ribbonData.contours[1].closed = true;
    expect(
      joinRibbonContours(
        ribbonData,
        { contourId: first.id, pointId: b.id },
        { contourId: second.id, pointId: c.id }
      )
    ).to.equal(null);
  });
});

describe("closing a ribbon contour", () => {
  function openContour() {
    const ribbonData = { nextId: 1, contours: [] };
    const contour = appendRibbonContour(ribbonData, { closed: false, points: [] });
    appendRibbonPoint(ribbonData, contour.id, { x: 0, y: 0 });
    appendRibbonPoint(ribbonData, contour.id, { x: 50, y: 0 });
    appendRibbonPoint(ribbonData, contour.id, { x: 50, y: 50 });
    return { ribbonData, contour };
  }

  it("closes an open contour of three points", () => {
    const { ribbonData, contour } = openContour();
    expect(closeRibbonContour(ribbonData, contour.id)).to.equal(true);
    expect(ribbonData.contours[0].closed).to.equal(true);
  });

  it("adds no point, so the two ends stay the ends they were", () => {
    const { ribbonData, contour } = openContour();
    closeRibbonContour(ribbonData, contour.id);
    expect(ribbonData.contours[0].points).to.have.length(3);
  });

  it("refuses a contour that is already closed", () => {
    const { ribbonData, contour } = openContour();
    closeRibbonContour(ribbonData, contour.id);
    expect(closeRibbonContour(ribbonData, contour.id)).to.equal(false);
  });

  it("refuses a contour with fewer than two on-curve points", () => {
    const ribbonData = { nextId: 1, contours: [] };
    const contour = appendRibbonContour(ribbonData, { closed: false, points: [] });
    appendRibbonPoint(ribbonData, contour.id, { x: 0, y: 0 });
    expect(closeRibbonContour(ribbonData, contour.id)).to.equal(false);
  });
});

describe("joining and closing on a point that is already there", () => {
  function pointAt(ribbonData, contourId, x, y, extra = {}) {
    return appendRibbonPoint(ribbonData, contourId, { x, y, ...extra });
  }

  function twoStrokes(meetX, meetY) {
    const ribbonData = { nextId: 1, contours: [] };
    const first = appendRibbonContour(ribbonData, { closed: false, points: [] });
    const a = pointAt(ribbonData, first.id, 0, 0);
    const b = pointAt(ribbonData, first.id, meetX, meetY);
    const second = appendRibbonContour(ribbonData, { closed: false, points: [] });
    const c = pointAt(ribbonData, second.id, 50, 0);
    const d = pointAt(ribbonData, second.id, 150, 0);
    return { ribbonData, first, second, a, b, c, d };
  }

  it("keeps one point where the two ends stand in the same place", () => {
    const { ribbonData, first, second, b, c } = twoStrokes(50, 0);
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 150,
    ]);
  });

  it("keeps the surviving contour's own point, not the absorbed one", () => {
    const { ribbonData, first, second, b, c } = twoStrokes(50, 0);
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points[1].id).to.equal(b.id);
  });

  it("hands the absorbed point's handles to the point that survives", () => {
    const { ribbonData, first, second, b, c } = twoStrokes(50, 0);
    const contour = getRibbonContour(ribbonData, second.id);
    contour.points.splice(1, 0, { id: 99, x: 70, y: 30, type: "cubic" });
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 70, 150,
    ]);
  });

  it("keeps both points where the two ends stand apart", () => {
    const { ribbonData, first, second, b, c } = twoStrokes(40, 0);
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 40, 50, 150,
    ]);
  });

  it("keeps both where only one coordinate agrees", () => {
    const { ribbonData, first, second, b, c } = twoStrokes(50, 20);
    joinRibbonContours(
      ribbonData,
      { contourId: first.id, pointId: b.id },
      { contourId: second.id, pointId: c.id }
    );
    expect(ribbonData.contours[0].points).to.have.length(4);
  });

  function loop(lastX, lastY) {
    const ribbonData = { nextId: 1, contours: [] };
    const contour = appendRibbonContour(ribbonData, { closed: false, points: [] });
    appendRibbonPoint(ribbonData, contour.id, { x: 0, y: 0 });
    appendRibbonPoint(ribbonData, contour.id, { x: 50, y: 0 });
    appendRibbonPoint(ribbonData, contour.id, { x: 50, y: 50 });
    appendRibbonPoint(ribbonData, contour.id, { x: lastX, y: lastY });
    return { ribbonData, contour };
  }

  it("drops the last point where a close would stack it on the first", () => {
    const { ribbonData, contour } = loop(0, 0);
    expect(closeRibbonContour(ribbonData, contour.id)).to.equal(true);
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 50,
    ]);
  });

  it("gives the closing segment the dropped point's handles", () => {
    const { ribbonData, contour } = loop(0, 0);
    const points = getRibbonContour(ribbonData, contour.id).points;
    points.splice(3, 0, { id: 98, x: 20, y: 60, type: "cubic" });
    closeRibbonContour(ribbonData, contour.id);
    expect(ribbonData.contours[0].points.map((point) => point.x)).to.deep.equal([
      0, 50, 50, 20,
    ]);
    expect(ribbonData.contours[0].closed).to.equal(true);
  });

  it("keeps every point where the two ends stand apart", () => {
    const { ribbonData, contour } = loop(0, 30);
    closeRibbonContour(ribbonData, contour.id);
    expect(ribbonData.contours[0].points).to.have.length(4);
  });

  it("refuses a close that would leave a single point standing alone", () => {
    const ribbonData = { nextId: 1, contours: [] };
    const contour = appendRibbonContour(ribbonData, { closed: false, points: [] });
    appendRibbonPoint(ribbonData, contour.id, { x: 0, y: 0 });
    appendRibbonPoint(ribbonData, contour.id, { x: 0, y: 0 });
    expect(closeRibbonContour(ribbonData, contour.id)).to.equal(false);
    expect(ribbonData.contours[0].closed).to.equal(false);
  });
});

describe("the tied flag belongs to the group, not to one edgePoint", () => {
  function contour(tiedA = true, tiedB = true) {
    return normalizeRibbonData({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 60,
          points: [
            {
              id: 1,
              x: 0,
              y: 0,
              type: null,
              smooth: false,
              width: { left: 10, right: 30, tied: tiedA },
            },
            {
              id: 2,
              x: 200,
              y: 0,
              type: null,
              smooth: true,
              width: { left: 50, right: 30, tied: tiedB },
            },
            { id: 3, x: 300, y: 0, type: "cubic" },
            { id: 4, x: 400, y: 100, type: "cubic" },
            {
              id: 5,
              x: 400,
              y: 200,
              type: null,
              smooth: false,
              width: { left: 30, right: 30 },
            },
          ],
        },
      ],
    }).contours[0];
  }

  it("names the group a edgePoint would be tied into, whatever the flags say", () => {
    const off = contour(false, false);
    expect(getTiedEdgePointGroup(off, off.points[0])).to.equal(null);
    const group = getRibbonEdgePointTieGroup(off, off.points[0]);
    expect(group).to.have.members([off.points[0], off.points[1]]);
  });

  it("clears the flag on every member", () => {
    const data = contour();
    setRibbonEdgePointTiedAcrossGroup(data, data.points[0], false);
    expect(data.points[0].width.tied).to.equal(false);
    expect(data.points[1].width.tied).to.equal(false);
  });

  it("sets it back on every member, from a point whose group is gone", () => {
    const data = contour(false, false);
    setRibbonEdgePointTiedAcrossGroup(data, data.points[0], true);
    expect(data.points[0].width.tied).to.equal(true);
    expect(data.points[1].width.tied).to.equal(true);
    expect(getTiedEdgePointGroup(data, data.points[0])).to.have.length(2);
  });

  it("tying from one edgePoint gives every member that edgePoint's widths", () => {
    const data = contour(false, false);
    setRibbonEdgePointTiedAcrossGroup(data, data.points[1], true);
    for (const point of [data.points[0], data.points[1]]) {
      expect(point.width.left).to.equal(50);
      expect(point.width.right).to.equal(30);
    }
  });

  it("untying keeps the widths the tied edgePoints showed", () => {
    const data = contour();
    setRibbonEdgePointTiedAcrossGroup(data, data.points[0], false);
    for (const point of [data.points[0], data.points[1]]) {
      expect(point.width.left).to.equal(30);
      expect(point.width.right).to.equal(30);
    }
  });

  it("leaves a edgePoint outside the group alone", () => {
    const data = contour();
    setRibbonEdgePointTiedAcrossGroup(data, data.points[0], false);
    expect(data.points[4].width.tied).to.not.equal(false);
  });

  it("writes the one edgePoint where it belongs to no group at all", () => {
    const data = contour();
    setRibbonEdgePointTiedAcrossGroup(data, data.points[4], false);
    expect(data.points[4].width.tied).to.equal(false);
    expect(data.points[0].width.tied).to.not.equal(false);
  });
});

describe("ribbon-model - the width where a point lands", () => {
  function straightStroke(halfLeft, halfRight, singleSided = null) {
    const ribbonData = {
      contours: [
        {
          id: 1,
          closed: false,
          singleSided,
          points: [
            { id: 2, x: 0, y: 0, width: { left: halfLeft, right: halfRight } },
            { id: 3, x: 200, y: 0, width: { left: halfLeft, right: halfRight } },
          ],
        },
      ],
      generated: [{ ribbonContourId: 1, pathContourIndex: 0, pointMap: [] }],
    };
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      points: [
        { x: 0, y: -halfLeft },
        { x: 200, y: -halfLeft },
        { x: 200, y: halfRight },
        { x: 0, y: halfRight },
      ],
      isClosed: true,
    });
    return { ribbonData: normalizeRibbonData(ribbonData), path };
  }

  it("measures both edges of a stroke drawn on both sides", () => {
    const { ribbonData, path } = straightStroke(40, 25);
    const measured = measureGeneratedHalfWidths(
      ribbonData,
      1,
      path,
      { x: 100, y: 0 },
      { x: 1, y: 0 }
    );
    expect(measured.left).to.be.closeTo(40, 0.001);
    expect(measured.right).to.be.closeTo(25, 0.001);
  });

  it("measures a single-sided stroke past the grid-rounded edge on the centerline", () => {
    const { ribbonData, path } = straightStroke(40, -0.4, "left");
    const measured = measureGeneratedHalfWidths(
      ribbonData,
      1,
      path,
      { x: 100, y: 0 },
      { x: 1, y: 0 }
    );
    expect(measured.left + measured.right).to.be.closeTo(40, 0.001);
  });

  it("answers nothing where a ray meets no edge", () => {
    const { ribbonData, path } = straightStroke(40, 25);
    const measured = measureGeneratedHalfWidths(
      ribbonData,
      1,
      path,
      { x: 500, y: 0 },
      { x: 1, y: 0 }
    );
    expect(measured).to.equal(null);
  });

  it("answers nothing for a contour that generated no outline", () => {
    const { ribbonData, path } = straightStroke(40, 25);
    expect(
      measureGeneratedHalfWidths(ribbonData, 99, path, { x: 100, y: 0 }, { x: 1, y: 0 })
    ).to.equal(null);
  });
});

describe("roundRibbonCoordinates", () => {
  function fractionalRibbon() {
    return normalizeRibbonData({
      version: RIBBON_SCHEMA_VERSION,
      nextId: 20,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80.4,
          points: [
            {
              id: 2,
              x: 10.4,
              y: 20.6,
              type: null,
              smooth: false,
              width: { left: 30.6, right: 20.4, linked: false },
              nudge: { left: 1.6, right: -2.4 },
              handleNudge: { left: 0.4, right: 0.6 },
              handleOffsets: { leftIn: { x: 3.6, y: -4.4, detached: false } },
              corner: {
                linked: false,
                left: { distance: 5.6, curvature: 0.55 },
                right: { distance: 0, curvature: 0.55 },
              },
              serif: { left: { wingLength: 20.6, tension: 0.75 } },
              segmentCurvature: { left: 0.625, right: null },
              capDistance: 12.4,
              capTension: 0.6,
            },
            { id: 3, x: 100.5, y: 0.5, type: null, smooth: false },
          ],
        },
      ],
      generated: [],
    });
  }

  it("rounds the fields measured in font units", () => {
    const ribbon = roundRibbonCoordinates(fractionalRibbon());
    const contour = ribbon.contours[0];
    const [point] = contour.points;
    expect(contour.defaultWidth).to.equal(80);
    expect([point.x, point.y]).to.deep.equal([10, 21]);
    expect(point.width.left).to.equal(31);
    expect(point.width.right).to.equal(20);
    expect(point.nudge).to.deep.equal({ left: 2, right: -2 });
    expect(point.handleNudge).to.deep.equal({ left: 0, right: 1 });
    expect(point.handleOffsets.leftIn.x).to.equal(4);
    expect(point.handleOffsets.leftIn.y).to.equal(-4);
    expect(point.corner.left.distance).to.equal(6);
    expect(point.serif.left.wingLength).to.equal(21);
    expect(point.capDistance).to.equal(12);
  });

  it("leaves the tensions, curvatures and ratios alone", () => {
    const ribbon = roundRibbonCoordinates(fractionalRibbon());
    const [point] = ribbon.contours[0].points;
    expect(point.segmentCurvature.left).to.equal(0.625);
    expect(point.corner.left.curvature).to.equal(0.55);
    expect(point.serif.left.tension).to.equal(0.75);
    expect(point.capTension).to.equal(0.6);
  });

  it("leaves an already-whole ribbon byte-identical", () => {
    const ribbon = roundRibbonCoordinates(fractionalRibbon());
    const before = JSON.stringify(ribbon);
    expect(JSON.stringify(roundRibbonCoordinates(ribbon))).to.equal(before);
  });
});

describe("a generated handle's turn", () => {
  it("is stored per handle, in degrees, and read back", () => {
    const point = { x: 0, y: 0 };
    setRibbonHandleTurn(point, "right", "out", 4.5);
    expect(getRibbonHandleOffset(point, "right", "out").turn).to.equal(4.5);
    expect(getRibbonHandleOffset(point, "right", "in").turn).to.equal(0);
  });

  it("survives a later offset write", () => {
    const point = { x: 0, y: 0 };
    setRibbonHandleTurn(point, "left", "in", -3);
    setRibbonHandleOffset(point, "left", "in", { x: 5, y: 2 });
    expect(getRibbonHandleOffset(point, "left", "in").turn).to.equal(-3);
  });

  it("changes sign under a mirror, with the sides swapped", () => {
    const point = { x: 0, y: 0 };
    setRibbonHandleTurn(point, "left", "out", 6);
    transformRibbonPointMetadata(point, {
      xx: -1,
      xy: 0,
      yx: 0,
      yy: 1,
      dx: 0,
      dy: 0,
    });
    expect(getRibbonHandleOffset(point, "right", "out").turn).to.equal(-6);
  });
});

describe("snapHandleAngle", () => {
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  it("snaps to 0, 30, 45, 60 and 90 degrees in every quadrant, within 2", () => {
    for (const [given, snapped] of [
      [1.5, 0],
      [31.9, 30],
      [43.2, 45],
      [61, 60],
      [88.5, 90],
      [121, 120],
      [-134, -135],
      [178.5, 180],
    ]) {
      expect(deg(snapHandleAngle(rad(given)))).to.be.closeTo(snapped, 1e-9);
    }
  });

  it("leaves an angle between the marks alone", () => {
    for (const given of [15, 37.5, 52, 75, -20]) {
      expect(deg(snapHandleAngle(rad(given)))).to.be.closeTo(given, 1e-9);
    }
  });
});

describe("the edgePoint angle lock at a serif end", () => {
  const contourWith = (endCap, contourCap = "butt") =>
    normalizeRibbonData({
      contours: [
        {
          id: 1,
          capStyle: contourCap,
          points: [
            { id: 2, x: 0, y: 0, capStyle: endCap, edgePointAngleLock: "vertical" },
            { id: 3, x: 100, y: 50, edgePointAngleLock: "horizontal" },
            { id: 4, x: 200, y: 0, edgePointAngleLock: "vertical" },
          ],
        },
      ],
    }).contours[0].points;

  it("does not hold at an end that is a serif", () => {
    expect(contourWith("serif")[0].edgePointAngleLock).to.equal(null);
  });

  it("does not hold at an end that is a serif by the contour's own style", () => {
    const points = contourWith(null, "serif");
    expect(points[0].edgePointAngleLock).to.equal(null);
    expect(points[2].edgePointAngleLock).to.equal(null);
  });

  it("holds at every other end, and at a point inside the contour", () => {
    const points = contourWith("butt");
    expect(points[0].edgePointAngleLock).to.equal("vertical");
    expect(points[1].edgePointAngleLock).to.equal("horizontal");
    expect(points[2].edgePointAngleLock).to.equal("vertical");
  });

  it("holds inside the contour even when its ends are serifs", () => {
    expect(contourWith(null, "serif")[1].edgePointAngleLock).to.equal("horizontal");
  });
});
