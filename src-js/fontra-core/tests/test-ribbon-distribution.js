import { expect } from "chai";
import {
  applyRibbonDistributionDelta,
  calculateNormalAtRibbonPoint,
  getRibbonPointHalfWidth,
  getRibbonPointWidth,
} from "@fontra/core/ribbon-model.js";

function ribbon({ left = 35, right = 35, singleSided = null, locked = null } = {}) {
  const point = (id, y) => ({
    id,
    x: 100,
    y,
    type: null,
    smooth: false,
    width: { left, right, linked: true, tied: false },
    ...(locked
      ? {
          locked: {
            left: { handles: false, slide: false, width: locked === "left" },
            right: { handles: false, slide: false, width: locked === "right" },
          },
        }
      : {}),
  });
  return {
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 70,
        singleSided,
        points: [point(2, 0), point(3, 200)],
      },
    ],
  };
}

function drag(options, delta) {
  const original = ribbon(options);
  const working = structuredClone(original);
  const changed = applyRibbonDistributionDelta(
    original,
    working,
    new Set(["ribbonPoint/1/2"]),
    "ribbonPoint/1/2",
    delta
  );
  return { original, working, changed, point: working.contours[0].points[0] };
}

describe("A on a ribbon point: the outline stands still", () => {
  it("trades the two half-widths, so both edges hold", () => {
    const { point, original } = drag({}, { x: 10, y: 0 });
    const before = original.contours[0].points[0];
    const normal = calculateNormalAtRibbonPoint(original.contours[0], 0);
    const edges = (p, contour) => ({
      left: {
        x: p.x + normal.x * getRibbonPointHalfWidth(p, 70, "left"),
        y: p.y + normal.y * getRibbonPointHalfWidth(p, 70, "left"),
      },
      right: {
        x: p.x - normal.x * getRibbonPointHalfWidth(p, 70, "right"),
        y: p.y - normal.y * getRibbonPointHalfWidth(p, 70, "right"),
      },
    });
    expect(Math.abs(point.x - before.x)).to.equal(10);
    expect(edges(point)).to.deep.equal(edges(before));
    expect(getRibbonPointWidth(point, 70)).to.equal(70);
  });

  it("carries the drag along the stroke nowhere", () => {
    const { point, changed } = drag({}, { x: 0, y: 25 });
    expect(changed).to.equal(true);
    expect(point.y).to.equal(0);
    expect(getRibbonPointHalfWidth(point, 70, "left")).to.equal(35);
  });

  it("writes the total on a single-sided contour, and moves the point", () => {
    const { point, original } = drag({ singleSided: "left" }, { x: 10, y: 0 });
    const before = original.contours[0].points[0];
    const normal = calculateNormalAtRibbonPoint(original.contours[0], 0);
    expect(Math.abs(point.x - before.x)).to.equal(10);
    const visibleEdge = (p) => p.x + normal.x * getRibbonPointWidth(p, 70);
    expect(visibleEdge(point)).to.equal(visibleEdge(before));
  });

  it("stops the travel where the giving side reaches its floor", () => {
    const { point, original } = drag({ left: 3, right: 35 }, { x: 60, y: 0 });
    const travel = Math.abs(point.x - original.contours[0].points[0].x);
    expect(travel).to.equal(2);
    expect(getRibbonPointHalfWidth(point, 70, "left")).to.equal(1);
  });

  it("holds the point still when either side's width is locked", () => {
    const { point, changed } = drag({ locked: "right" }, { x: 10, y: 0 });
    expect(changed).to.equal(false);
    expect(point.x).to.equal(100);
    expect(getRibbonPointHalfWidth(point, 70, "left")).to.equal(35);
  });
});
