import { expect } from "chai";
import { addOverlap } from "@fontra/core/corner-overlap.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { Bezier } from "bezier-js";

const arcLength = ([p1, p2, p3, p4]) =>
  new Bezier(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y, p4.x, p4.y).length();

function contourPath(...contours) {
  const path = new VarPackedPath();
  for (const points of contours) {
    path.appendUnpackedContour({ isClosed: true, points });
  }
  return path;
}

// A cubic quarter-arc into a corner, then a straight out. The corner is a notch, so black lies past it on both sides.
function cornerPath() {
  const path = new VarPackedPath();
  path.appendUnpackedContour({
    isClosed: true,
    points: [
      { x: 0, y: 100 },
      { x: 55, y: 100, type: "cubic" },
      { x: 100, y: 55, type: "cubic" },
      { x: 100, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: -200 },
      { x: 300, y: -200 },
      { x: 300, y: 200 },
      { x: 0, y: 200 },
    ],
  });
  return path;
}

// An L with this wall thickness; the corner at index 3 turns into the walls.
function thinCornerPath(wall) {
  return [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    { x: 200, y: wall },
    { x: wall, y: wall },
    { x: wall, y: 200 },
    { x: 0, y: 200 },
  ];
}

function curvatureAt(points, t) {
  const [p1, p2, p3, p4] = points;
  const d1 = (a, b) => ({ x: 3 * (b.x - a.x), y: 3 * (b.y - a.y) });
  const at = (pts, u) => {
    const [a, b, c] = pts;
    return {
      x: a.x * (1 - u) ** 2 + 2 * b.x * (1 - u) * u + c.x * u ** 2,
      y: a.y * (1 - u) ** 2 + 2 * b.y * (1 - u) * u + c.y * u ** 2,
    };
  };
  const first = [d1(p1, p2), d1(p2, p3), d1(p3, p4)];
  const second = [
    { x: 2 * (first[1].x - first[0].x), y: 2 * (first[1].y - first[0].y) },
    { x: 2 * (first[2].x - first[1].x), y: 2 * (first[2].y - first[1].y) },
  ];
  const v = at(first, t);
  const a = {
    x: second[0].x * (1 - t) + second[1].x * t,
    y: second[0].y * (1 - t) + second[1].y * t,
  };
  return (v.x * a.y - v.y * a.x) / Math.hypot(v.x, v.y) ** 3;
}

describe("corner overlap", () => {
  it("splits the selected corner into two points", () => {
    const before = cornerPath();
    const after = addOverlap(before, [3]);
    expect(after.numPoints).to.equal(before.numPoints + 1);
    expect(before.numPoints).to.equal(9);
  });

  it("extends the curved side along its own curvature, not along the chord", () => {
    const before = cornerPath();
    const curveBefore = [0, 1, 2, 3].map((i) => before.getPoint(i));
    const after = addOverlap(before, [3]);
    const curveAfter = [0, 1, 2, 3].map((i) => after.getPoint(i));

    expect(curveAfter[1]).to.not.deep.equal(curveBefore[1]);
    expect(curveAfter[2]).to.not.deep.equal(curveBefore[2]);

    const oldEnd = curvatureAt(curveBefore, 1);
    const sampled = [0.6, 0.7, 0.8, 0.9, 0.98].map((t) => curvatureAt(curveAfter, t));
    expect(Math.min(...sampled)).to.be.below(oldEnd);
    expect(Math.max(...sampled)).to.be.above(oldEnd);

    expect(curveAfter[3].y).to.be.below(curveBefore[3].y);
  });

  it("extends the straight side along its own direction", () => {
    const after = addOverlap(cornerPath(), [3]);
    const lineStart = after.getPoint(4);
    expect(lineStart.y).to.equal(0);
    expect(lineStart.x).to.equal(110);
  });

  it("runs exactly the overlap distance past the corner", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      isClosed: true,
      points: [
        { x: 186, y: 526 },
        { x: 153, y: 526, type: "cubic" },
        { x: 129, y: 510, type: "cubic" },
        { x: 114, y: 478 },
        { x: 113, y: 478 },
        { x: 107, y: 520 },
        { x: 0, y: 520 },
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 526 },
      ],
    });
    const before = [0, 1, 2, 3].map((i) => path.getPoint(i));
    const after = addOverlap(path, [3]);
    const extended = [0, 1, 2, 3].map((i) => after.getPoint(i));
    const added = arcLength(extended) - arcLength(before);
    expect(added).to.be.closeTo(10, 0.05);
    expect(after.getPoint(4).x).to.be.closeTo(124, 1e-6);
  });

  it("keeps the extended handles off-curve and every other flag as drawn", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      isClosed: true,
      points: [
        { x: 186, y: 526, smooth: true },
        { x: 153, y: 526, type: "cubic" },
        { x: 129, y: 510, type: "cubic" },
        { x: 114, y: 478 },
        { x: 113, y: 478 },
        { x: 107, y: 520 },
      ],
    });
    const after = addOverlap(path, [3]);
    expect(after.getPoint(1).type).to.equal("cubic");
    expect(after.getPoint(2).type).to.equal("cubic");
    expect(after.getPoint(0).smooth).to.equal(true);
    expect(after.getPoint(3).smooth).to.not.equal(true);
    expect(after.getPoint(4).smooth).to.not.equal(true);
  });

  it("leaves a smooth point alone", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      isClosed: true,
      points: [
        { x: 186, y: 526, smooth: true },
        { x: 153, y: 526, type: "cubic" },
        { x: 129, y: 510, type: "cubic" },
        { x: 114, y: 478 },
        { x: 113, y: 478 },
        { x: 220, y: 500, type: "cubic" },
        { x: 210, y: 526, type: "cubic" },
      ],
    });
    const after = addOverlap(path, [0]);
    expect(after.numPoints).to.equal(path.numPoints);
    expect(after.getPoint(0)).to.deep.equal(path.getPoint(0));
  });

  it("shortens the overlap so it stays in the black of a thin wall", () => {
    const after = addOverlap(contourPath(thinCornerPath(5.5)), [3]);
    expect(after.getPoint(3)).to.deep.include({ x: 0.5, y: 5.5 });
    expect(after.getPoint(4)).to.deep.include({ x: 5.5, y: 0.5 });
  });

  it("counts the black of another contour", () => {
    const cover = [
      { x: -50, y: -50 },
      { x: 50, y: -50 },
      { x: 50, y: 50 },
      { x: -50, y: 50 },
    ];
    const after = addOverlap(contourPath(thinCornerPath(5.5), cover), [3]);
    expect(after.getPoint(3)).to.deep.include({ x: -4.5, y: 5.5 });
    expect(after.getPoint(4)).to.deep.include({ x: 5.5, y: -4.5 });
  });

  it("stops at a counter", () => {
    const box = [
      { x: 0, y: -100 },
      { x: 200, y: -100 },
      { x: 200, y: 50 },
      { x: 45, y: 50 },
      { x: 45, y: 100 },
      { x: 0, y: 100 },
    ];
    const counter = [
      { x: 38.5, y: 40 },
      { x: 38.5, y: 60 },
      { x: 42.5, y: 60 },
      { x: 42.5, y: 40 },
    ];
    const after = addOverlap(contourPath(box, counter), [3]);
    expect(after.getPoint(3)).to.deep.include({ x: 43, y: 50 });
    expect(after.getPoint(4)).to.deep.include({ x: 45, y: 48 });
  });

  it("keeps the smallest overlap at an outer corner, where every distance is white", () => {
    const square = contourPath([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ]);
    const after = addOverlap(square, [1]);
    expect(after.numPoints).to.equal(square.numPoints + 1);
    expect(after.getPoint(1)).to.deep.include({ x: 101, y: 0 });
    expect(after.getPoint(2)).to.deep.include({ x: 100, y: -1 });
  });

  it("leaves an unselected corner alone", () => {
    const before = cornerPath();
    const after = addOverlap(before, []);
    expect(after.numPoints).to.equal(before.numPoints);
  });
});
