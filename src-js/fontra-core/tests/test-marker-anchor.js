import { resolveMarkerAnchor } from "@fontra/core/marker-model.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

function cubicPath() {
  const path = new VarPackedPath();
  path.appendUnpackedContour({
    points: [
      { x: 0, y: 0 },
      { x: 0, y: 100, type: "cubic" },
      { x: 100, y: 100, type: "cubic" },
      { x: 100, y: 0 },
    ],
    isClosed: true,
  });
  return path;
}

describe("marker-model — resolving an anchor", () => {
  it("resolves a segment anchor to a point on the curve", () => {
    const result = resolveMarkerAnchor(
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 0, t: 0.5 },
      { path: cubicPath() }
    );
    expect(result.verdict).to.equal("ok");
    expect(result.point.x).to.be.closeTo(50, 0.001);
    expect(result.point.y).to.be.closeTo(75, 0.001);
  });

  it("resolves a unit normal square to the derivative", () => {
    const result = resolveMarkerAnchor(
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 0, t: 0.5 },
      { path: cubicPath() }
    );
    expect(Math.hypot(result.normal.x, result.normal.y)).to.be.closeTo(1, 0.001);
    expect(Math.abs(result.normal.x)).to.be.closeTo(0, 0.001);
    expect(Math.abs(result.normal.y)).to.be.closeTo(1, 0.001);
  });

  it("aims the normal into the black whichever way the contour runs", () => {
    const reversed = new VarPackedPath();
    reversed.appendUnpackedContour({
      points: [
        { x: 100, y: 0 },
        { x: 100, y: 100, type: "cubic" },
        { x: 0, y: 100, type: "cubic" },
        { x: 0, y: 0 },
      ],
      isClosed: true,
    });
    for (const path of [cubicPath(), reversed]) {
      const result = resolveMarkerAnchor(
        { kind: "pathSegment", contourIndex: 0, segmentIndex: 0, t: 0.5 },
        { path }
      );
      expect(result.normal.y).to.be.closeTo(-1, 0.001);
      const centreY = result.point.y + result.normal.y / result.curvature;
      expect(centreY).to.be.lessThan(result.point.y);
    }
  });

  it("resolves a point anchor to its coordinates, with no normal", () => {
    const result = resolveMarkerAnchor(
      { kind: "pathPoint", contourIndex: 0, pointIndex: 3 },
      { path: cubicPath() }
    );
    expect(result.verdict).to.equal("ok");
    expect(result.point).to.deep.include({ x: 100, y: 0 });
    expect(result.normal).to.equal(undefined);
  });

  it("stales an out-of-range contour index rather than throwing", () => {
    const result = resolveMarkerAnchor(
      { kind: "pathSegment", contourIndex: 7, segmentIndex: 0, t: 0.5 },
      { path: cubicPath() }
    );
    expect(result.verdict).to.equal("stale");
  });

  it("stales an out-of-range segment index", () => {
    const result = resolveMarkerAnchor(
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 9, t: 0.5 },
      { path: cubicPath() }
    );
    expect(result.verdict).to.equal("stale");
  });

  it("stales a ribbon anchor whose point is gone", () => {
    const result = resolveMarkerAnchor(
      { kind: "ribbonPoint", contourId: "c1", pointId: "p1", t: 0.5 },
      { path: cubicPath(), ribbonData: { contours: [] } }
    );
    expect(result.verdict).to.equal("stale");
  });
});
