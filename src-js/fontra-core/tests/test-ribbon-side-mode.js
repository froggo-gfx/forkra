import {
  collapsedSideForSingleSided,
  generateFromRibbon,
  moveCenterlineForSingleSidedChange,
} from "@fontra/core/ribbon-generator.js";
import {
  makeEmptyRibbonData,
  normalizeRibbonData,
  setRibbonContourSingleSided,
} from "@fontra/core/ribbon-model.js";
import { expect } from "chai";

function makeContour({ left = 60, right = 20, singleSided = null, nudge = null } = {}) {
  const ribbonData = normalizeRibbonData({
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: left + right,
        singleSided,
        points: [
          {
            id: 2,
            x: 0,
            y: 0,
            width: { left, right },
            ...(nudge ? { nudge } : {}),
          },
          {
            id: 3,
            x: 200,
            y: 0,
            width: { left, right },
            ...(nudge ? { nudge } : {}),
          },
        ],
      },
    ],
  });
  return ribbonData;
}

function changeMode(ribbonData, targetMode, options = {}) {
  const working = structuredClone(ribbonData);
  moveCenterlineForSingleSidedChange(
    ribbonData.contours[0],
    working.contours[0],
    targetMode,
    options
  );
  setRibbonContourSingleSided(working.contours[0], targetMode);
  return working;
}

function strokeExtent(ribbonData) {
  const ys = generateFromRibbon(ribbonData).contours[0].points.map((point) => point.y);
  return { low: Math.min(...ys), high: Math.max(...ys) };
}

describe("ribbon side mode", () => {
  it("names the side that lands on the centerline", () => {
    expect(collapsedSideForSingleSided("left")).to.equal("right");
    expect(collapsedSideForSingleSided("right")).to.equal("left");
    expect(collapsedSideForSingleSided(null)).to.equal(null);
  });

  it("moves nothing when the mode does not change", () => {
    const ribbonData = makeContour();
    const working = structuredClone(ribbonData);
    expect(
      moveCenterlineForSingleSidedChange(
        ribbonData.contours[0],
        working.contours[0],
        null
      )
    ).to.equal(false);
  });

  it("keeps the form with the terminal angle setting the outline was drawn with", () => {
    const ribbonData = normalizeRibbonData({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          points: [
            { id: 2, x: 408, y: 105, width: { left: 20, right: 20 } },
            { id: 3, x: 745, y: 105, type: "cubic" },
            { id: 4, x: 906, y: 176, type: "cubic" },
            { id: 5, x: 936, y: 338, width: { left: 72, right: 72 } },
          ],
        },
      ],
    });
    const startHandleRise = (generationOptions) => {
      const [start, handle] = changeMode(ribbonData, "left", {
        respectChanges: true,
        generationOptions,
      }).contours[0].points;
      return handle.y - start.y;
    };
    expect(startHandleRise({})).to.not.equal(0);
    expect(startHandleRise({ terminalAutoTurn: false })).to.equal(0);
  });

  it("moves the centerline onto the edge that is about to collapse", () => {
    const working = changeMode(makeContour(), "left");
    expect(working.contours[0].points.map((point) => point.y)).to.deep.equal([20, 20]);
  });

  it("leaves the letter where it is, going two-sided to one-sided", () => {
    const before = makeContour();
    expect(strokeExtent(before)).to.deep.equal({ low: -60, high: 20 });
    expect(strokeExtent(changeMode(before, "left"))).to.deep.equal({
      low: -60,
      high: 20,
    });
    expect(strokeExtent(changeMode(before, "right"))).to.deep.equal({
      low: -60,
      high: 20,
    });
  });

  it("leaves the letter where it is, going between the two one-sided modes", () => {
    const before = makeContour({ singleSided: "left" });
    const extent = strokeExtent(before);
    expect(strokeExtent(changeMode(before, "right"))).to.deep.equal(extent);
  });

  it("leaves the letter where it is, going back to two-sided", () => {
    const before = makeContour({ singleSided: "right" });
    const extent = strokeExtent(before);
    expect(strokeExtent(changeMode(before, null))).to.deep.equal(extent);
  });

  it("writes no width, so the stored split survives the change", () => {
    const working = changeMode(makeContour(), "left");
    for (const point of working.contours[0].points) {
      expect(point.width.left).to.equal(60);
      expect(point.width.right).to.equal(20);
    }
  });

  it("returns to the shape it started from over a round trip", () => {
    const before = makeContour();
    const back = changeMode(changeMode(before, "left"), null);
    expect(back.contours[0].points.map((point) => [point.x, point.y])).to.deep.equal(
      before.contours[0].points.map((point) => [point.x, point.y])
    );
    expect(strokeExtent(back)).to.deep.equal(strokeExtent(before));
  });

  it("lands on the solved edge, leaving a slide stored and unapplied", () => {
    const before = makeContour({ nudge: { left: 0, right: 15 } });
    const working = changeMode(before, "left");
    expect(working.contours[0].points.map((point) => point.x)).to.deep.equal([0, 200]);
    expect(working.contours[0].points[0].nudge.right).to.equal(15);
  });

  it("lands on the drawn edge when asked, and spends the slide doing it", () => {
    const before = makeContour({ nudge: { left: 0, right: 15 } });
    const working = changeMode(before, "left", { respectChanges: true });
    expect(working.contours[0].points.map((point) => point.x)).to.deep.equal([15, 215]);
    expect(working.contours[0].points[0].nudge.right).to.equal(0);
    expect(working.contours[0].points.map((point) => point.y)).to.deep.equal([20, 20]);
  });

  it("carries no slide from the side that keeps the width", () => {
    const before = makeContour({ nudge: { left: 15, right: 0 } });
    const working = changeMode(before, "left", { respectChanges: true });
    expect(working.contours[0].points.map((point) => point.x)).to.deep.equal([0, 200]);
    expect(working.contours[0].points[0].nudge.left).to.equal(15);
  });

  it("takes the drawn edge whole, handles and curvature included", () => {
    const curved = normalizeRibbonData({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              width: { left: 60, right: 20 },
              handleOffsets: { rightOut: { x: 12, y: 0 } },
              segmentCurvature: { left: null, right: 0.9 },
            },
            { id: 3, x: 60, y: 80, type: "cubic" },
            { id: 4, x: 140, y: 80, type: "cubic" },
            { id: 5, x: 200, y: 0, width: { left: 60, right: 20 } },
          ],
        },
      ],
    });

    const plain = changeMode(curved, "left");
    const drawn = changeMode(curved, "left", { respectChanges: true });

    expect(
      drawn.contours[0].points.map((point) => [point.x, point.y])
    ).to.not.deep.equal(plain.contours[0].points.map((point) => [point.x, point.y]));

    const first = drawn.contours[0].points[0];
    expect(first.handleOffsets.rightOut).to.equal(undefined);
    expect(first.segmentCurvature.right).to.equal(null);
    expect(first.handleOffsets.leftOut).to.equal(undefined);
    expect(first.segmentCurvature.left).to.equal(null);
  });

  it("leaves the kept side's adjustments alone", () => {
    const before = normalizeRibbonData({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              width: { left: 60, right: 20 },
              handleOffsets: { leftOut: { x: 9, y: 0 } },
              segmentCurvature: { left: 0.8, right: null },
            },
            { id: 3, x: 60, y: 80, type: "cubic" },
            { id: 4, x: 140, y: 80, type: "cubic" },
            { id: 5, x: 200, y: 0, width: { left: 60, right: 20 } },
          ],
        },
      ],
    });
    const working = changeMode(before, "left", { respectChanges: true });
    const first = working.contours[0].points[0];
    expect(first.handleOffsets.leftOut).to.deep.equal({ x: 9, y: 0 });
    expect(first.segmentCurvature.left).to.equal(0.8);
  });

  it("moves the centerline by each point's own distance on a tapered stroke", () => {
    const ribbonData = makeEmptyRibbonData();
    ribbonData.contours.push(
      normalizeRibbonData({
        contours: [
          {
            id: 1,
            closed: false,
            defaultWidth: 80,
            singleSided: null,
            points: [
              { id: 2, x: 0, y: 0, width: { left: 60, right: 20 } },
              { id: 3, x: 200, y: 0, width: { left: 30, right: 50 } },
            ],
          },
        ],
      }).contours[0]
    );
    const working = changeMode(ribbonData, "left");
    expect(working.contours[0].points.map((point) => point.y)).to.deep.equal([20, 50]);
  });
});
