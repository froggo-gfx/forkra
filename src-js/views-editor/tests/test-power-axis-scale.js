import { expect } from "chai";
import {
  applyPowerAxisScale,
  correctTensionAwareDragContour,
  POWER_TENSION_AWARE_BEHAVIOR_NAME,
} from "../src/tension-aware-editing.js";

const K = 27.6;
function circleContour() {
  return [
    { x: 100, y: 50, smooth: true },
    { x: 100, y: 50 + K, type: "cubic" },
    { x: 50 + K, y: 100, type: "cubic" },
    { x: 50, y: 100, smooth: true },
    { x: 50 - K, y: 100, type: "cubic" },
    { x: 0, y: 50 + K, type: "cubic" },
    { x: 0, y: 50, smooth: true },
    { x: 0, y: 50 - K, type: "cubic" },
    { x: 50 - K, y: 0, type: "cubic" },
    { x: 50, y: 0, smooth: true },
    { x: 50 + K, y: 0, type: "cubic" },
    { x: 100, y: 50 - K, type: "cubic" },
  ];
}

function movedCopy(points, movedIndices, delta) {
  const moved = new Set([movedIndices].flat());
  return points.map((point, index) =>
    moved.has(index)
      ? { ...point, x: point.x + delta.x, y: point.y + delta.y }
      : { ...point }
  );
}

describe("power axis scale", () => {
  it("carries the extremes between the clicked point and the anchor", () => {
    const before = circleContour();
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].x).to.equal(60);
    expect(after[9].x).to.equal(60);
    expect(after[6].x).to.equal(0);
    expect(after[0].x).to.equal(120);
  });

  it("leaves the cross axis alone", () => {
    const before = circleContour();
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].y).to.equal(100);
    expect(after[9].y).to.equal(0);
  });

  it("walks the contour, not the axis order", () => {
    const before = circleContour();
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[1].x).to.equal(100);
  });

  it("writes nothing when the drag states no axis amount", () => {
    const before = circleContour();
    const delta = { x: 0, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after.map((point) => point.x)).to.deep.equal(before.map((point) => point.x));
  });

  it("writes nothing when the run reaches no anchor", () => {
    const before = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const delta = { x: 10, y: 0 };
    const after = movedCopy(before, 1, delta);
    applyPowerAxisScale(before, after, false, new Set([1]), delta);
    expect(after[0].x).to.equal(0);
  });
});

describe("power axis scale, drawn glyphs", () => {
  it("still reads a hand-placed extreme as one", () => {
    const before = circleContour();
    before[2].y = 99.5;
    before[4].y = 100.5;
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].x).to.equal(60);
  });

  it("carries an extreme that carries no smooth flag", () => {
    const before = circleContour().map((point) => {
      const { smooth, ...rest } = point;
      return rest;
    });
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].x).to.equal(60);
  });

  it("stops at a corner, which is not square across the axis", () => {
    const before = circleContour();
    before[2].y = 80;
    before[4].y = 80;
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].x).to.equal(50);
  });
});

function circleWithSlantedTop() {
  const points = circleContour();
  points[2] = { ...points[2], y: 110 };
  points[4] = { ...points[4], y: 90 };
  return points;
}

describe("power axis scale, a slanted smooth point", () => {
  it("stops the run, being no extreme", () => {
    const before = circleWithSlantedTop();
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, 0, delta);
    applyPowerAxisScale(before, after, true, new Set([0]), delta);
    expect(after[3].x).to.equal(50);
  });

  it("moves alone when dragged, and the extremes around it still scale", () => {
    const before = circleWithSlantedTop();
    const delta = { x: 0, y: 20 };
    const after = movedCopy(before, [2, 3, 4], delta);
    applyPowerAxisScale(before, after, true, new Set([3]), delta);
    expect(after[6].y).to.equal(60);
    expect(after[0].y).to.equal(60);
    expect(after[3].y).to.equal(120);
    expect(after[9].y).to.equal(0);
  });
});

function legOfN() {
  return [
    { x: 58, y: 0 },
    { x: 118, y: 0 },
    { x: 117, y: 349, smooth: true },
    { x: 117, y: 429, type: "cubic" },
    { x: 162, y: 476, type: "cubic" },
    { x: 214, y: 476, smooth: true },
    { x: 269, y: 476, type: "cubic" },
    { x: 294, y: 420, type: "cubic" },
    { x: 294, y: 349, smooth: true },
    { x: 294, y: -5 },
    { x: 358, y: -5 },
    { x: 358, y: 370, smooth: true },
    { x: 358, y: 471, type: "cubic" },
    { x: 300, y: 530, type: "cubic" },
    { x: 225, y: 530, smooth: true },
    { x: 165, y: 530, type: "cubic" },
    { x: 134, y: 496, type: "cubic" },
    { x: 114, y: 461 },
    { x: 113, y: 461 },
    { x: 117, y: 520 },
    { x: 58, y: 520 },
  ];
}

function archWithSlantedPoint() {
  return [
    { x: 0, y: 0 },
    { x: 0, y: 50, type: "cubic" },
    { x: 50, y: 100, type: "cubic" },
    { x: 100, y: 100, smooth: true },
    { x: 150, y: 100, type: "cubic" },
    { x: 180, y: 90, type: "cubic" },
    { x: 200, y: 80, smooth: true },
    { x: 220, y: 70, type: "cubic" },
    { x: 250, y: 40, type: "cubic" },
    { x: 300, y: 40, smooth: true },
    { x: 350, y: 40, type: "cubic" },
    { x: 400, y: 80, type: "cubic" },
    { x: 400, y: 120 },
  ];
}

describe("power axis scale, dragging a slanted point along an arch", () => {
  it("scales the extreme on each side against its own fixed end", () => {
    const before = archWithSlantedPoint();
    const delta = { x: 50, y: 0 };
    const after = movedCopy(before, [5, 6, 7], delta);
    applyPowerAxisScale(before, after, false, new Set([6]), delta);
    expect(after[3].x).to.equal(125);
    expect(after[9].x).to.equal(325);
    expect(after[6].x).to.equal(250);
    expect(after[0].x).to.equal(0);
    expect(after[12].x).to.equal(400);
  });

  it("keeps every handle's direction once the correction has run", () => {
    const before = archWithSlantedPoint();
    const delta = { x: 50, y: 0 };
    const after = movedCopy(before, [5, 6, 7], delta);
    correctTensionAwareDragContour(
      before,
      after,
      false,
      new Set([6]),
      delta,
      POWER_TENSION_AWARE_BEHAVIOR_NAME
    );
    for (const handle of [2, 4]) expect(after[handle].y).to.equal(100);
    for (const handle of [8, 10]) expect(after[handle].y).to.equal(40);
    const slope = (point) =>
      (after[6].y - after[point].y) / (after[6].x - after[point].x);
    expect(slope(5)).to.be.closeTo(-0.5, 0.05);
    expect(slope(7)).to.be.closeTo(-0.5, 0.05);
  });

  it("carries each extreme's handles with it", () => {
    const before = archWithSlantedPoint();
    const delta = { x: 50, y: 0 };
    const after = movedCopy(before, [5, 6, 7], delta);
    applyPowerAxisScale(before, after, false, new Set([6]), delta);
    expect(after[2].x).to.equal(75);
    expect(after[4].x).to.equal(175);
  });
});

describe("power axis scale, a selection of several points", () => {
  it("carries a run at each end of the moved body", () => {
    const before = legOfN();
    const leg = [8, 9, 10, 11];
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, leg, delta);
    applyPowerAxisScale(before, after, true, new Set(leg), delta);
    expect(after[5].x).to.be.above(before[5].x);
    expect(after[14].x).to.be.above(before[14].x);
    expect(after[2].x).to.equal(before[2].x);
    expect(after[17].x).to.equal(before[17].x);
  });

  it("does not stop at a neighbour that shares the pivot's coordinate", () => {
    const before = legOfN();
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, [8, 9, 10, 11], delta);
    applyPowerAxisScale(before, after, true, new Set([8, 9, 10, 11]), delta);
    expect(after[9].x).to.equal(314);
  });

  it("writes nothing when the whole contour moves", () => {
    const before = legOfN();
    const all = before.map((point, index) => index);
    const delta = { x: 20, y: 0 };
    const after = movedCopy(before, all, delta);
    applyPowerAxisScale(before, after, true, new Set(all), delta);
    expect(after[5].x).to.equal(before[5].x + 20);
  });
});

function centerlineOfN() {
  return [
    { x: 461, y: 224 },
    { x: 461, y: 311, type: "cubic" },
    { x: 433, y: 364, type: "cubic" },
    { x: 387, y: 364, smooth: true },
    { x: 457, y: 364, type: "cubic" },
    { x: 321, y: 263, type: "cubic" },
    { x: 266, y: 263, smooth: true },
    { x: 213, y: 263, type: "cubic" },
    { x: 208, y: 364, type: "cubic" },
    { x: 145, y: 364, smooth: true },
    { x: 102, y: 364, type: "cubic" },
    { x: 68, y: 308, type: "cubic" },
    { x: 68, y: 233 },
  ];
}

describe("power axis scale, the handles", () => {
  it("carries each handle with its own point", () => {
    const before = centerlineOfN();
    const delta = { x: 40, y: 0 };
    const after = movedCopy(before, [0], delta);
    applyPowerAxisScale(before, after, false, new Set([0]), delta);
    for (const [handle, point] of [
      [2, 3],
      [4, 3],
      [5, 6],
      [7, 6],
      [8, 9],
      [10, 9],
    ]) {
      expect(after[handle].x - after[point].x).to.equal(
        before[handle].x - before[point].x
      );
    }
  });

  it("leaves the anchor's own handle alone", () => {
    const before = centerlineOfN();
    const delta = { x: 40, y: 0 };
    const after = movedCopy(before, [0], delta);
    applyPowerAxisScale(before, after, false, new Set([0]), delta);
    expect(after[12].x).to.equal(before[12].x);
    expect(after[11].x).to.equal(before[11].x);
  });
});
