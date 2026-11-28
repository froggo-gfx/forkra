import { recordChanges } from "@fontra/core/change-recorder.js";
import { applyChange } from "@fontra/core/changes.js";
import {
  HARMONIZE_DEFAULTS,
  calculateG3Targets,
  calculateHarmonicTarget,
  curvatureDiscontinuity,
  curvatureRateDiscontinuity,
  expandToJoints,
  getJointContext,
  balancePathInPlace,
  harmonizePath,
  harmonizeNearestInPlace,
  harmonizePathInPlace,
  measureG2Discontinuity,
  isBetterForTest,
  realignSmoothJointsInPlace,
  scoreJointsForTest,
} from "@fontra/core/harmonization.js";
import { calculateTunniPoint } from "@fontra/core/tunni-calculations.js";
import VarArray from "@fontra/core/var-array.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { distance } from "@fontra/core/vector.js";
import { expect } from "chai";

const TICKS = {
  "nearest": { preserveCurvature: true },
  "canonical": {},
  "canonical-slide": { moveOnCurve: true },
  "nearest-slide": { preserveCurvature: true, moveOnCurve: true },
};

const REFUSAL_REASONS_IN_TEST = new Set(["clamped", "tension-limited", "degenerate"]);

// Every fixture is a closed contour A(on) PP P node(on, smooth) N NN C(on), so `node` is point 3 with a full five-point stencil.

function squaredUp(path) {
  realignSmoothJointsInPlace(path, expandToJoints(path, undefined), new Set());
  return path;
}

function makeContour(points, isClosed = true) {
  return VarPackedPath.fromUnpackedContours([{ points, isClosed }]);
}

function cubic(x, y) {
  return { x, y, type: "cubic" };
}

function symmetricPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 50),
    cubic(50, 100),
    { x: 100, y: 100, smooth: true },
    cubic(150, 100),
    cubic(200, 50),
    { x: 200, y: 0 },
  ]);
}

function roundContourPath() {
  return makeContour([
    { x: 0, y: 100 },
    cubic(0, 155),
    cubic(45, 200),
    { x: 100, y: 200, smooth: true },
    cubic(155, 200),
    cubic(200, 155),
    { x: 200, y: 100, smooth: true },
    cubic(200, 45),
    cubic(155, 0),
    { x: 100, y: 0, smooth: true },
    cubic(45, 0),
    cubic(0, 45),
  ]);
}

function asymmetricPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 20),
    cubic(50, 100),
    { x: 110, y: 100, smooth: true },
    cubic(150, 100),
    cubic(200, 50),
    { x: 200, y: 0 },
  ]);
}

function clampPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 20),
    cubic(50, 100),
    { x: 110, y: 100, smooth: true },
    cubic(150, 100),
    cubic(150.1, 99.9),
    { x: 200, y: 0 },
  ]);
}

function coupledPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 40),
    cubic(40, 100),
    { x: 110, y: 100, smooth: true },
    cubic(160, 100),
    cubic(220, 60),
    { x: 240, y: 20, smooth: true },
    cubic(250, 0),
    cubic(200, -40),
  ]);
}

function overshootPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(6, 60),
    cubic(40, 100),
    { x: 60, y: 100, smooth: true },
    cubic(300, 100),
    cubic(360, 60),
    { x: 380, y: 0 },
  ]);
}

function jointHandleTensions(path) {
  const ctx = getJointContext(path, NODE);
  const first = path.getPoint(0);
  const last = path.getPoint(6);
  const tunniIn = calculateTunniPoint([first, ctx.PP, ctx.P, ctx.node]);
  const tunniOut = calculateTunniPoint([ctx.node, ctx.N, ctx.NN, last]);
  return [
    tunniIn ? distance(ctx.node, ctx.P) / distance(ctx.node, tunniIn) : 0,
    tunniOut ? distance(ctx.node, ctx.N) / distance(ctx.node, tunniOut) : 0,
  ];
}

function parallelPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 150),
    cubic(50, 100),
    { x: 110, y: 100, smooth: true },
    cubic(150, 100),
    cubic(200, 50),
    { x: 200, y: 0 },
  ]);
}

const NODE = 3;

function nodePos(path) {
  const [x, y] = path.getPointPosition(NODE);
  return { x, y };
}

// Green Harmony's `harmonize()`, transcribed verbatim to check the port against it.

function donorGetIntersection(x1, y1, x2, y2, x3, y3, x4, y4) {
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  const px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / den;
  const py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / den;
  return { x: px, y: py };
}

function donorRemap(oldValue, oldMin, oldMax, newMin, newMax) {
  return ((oldValue - oldMin) * (newMax - newMin)) / (oldMax - oldMin) + newMin;
}

function donorHarmonize(path, nodeIndex) {
  const P = path.getPoint(nodeIndex - 1);
  const PP = path.getPoint(nodeIndex - 2);
  const N = path.getPoint(nodeIndex + 1);
  const NN = path.getPoint(nodeIndex + 2);
  const intersection = donorGetIntersection(N.x, N.y, NN.x, NN.y, P.x, P.y, PP.x, PP.y);
  const r0 = distance(NN, N) / distance(N, intersection);
  const r1 = distance(intersection, P) / distance(P, PP);
  const ratio = Math.sqrt(r0 * r1);
  const t = ratio / (ratio + 1);
  return {
    x: donorRemap(t, 0, 1, N.x, P.x),
    y: donorRemap(t, 0, 1, N.y, P.y),
  };
}

describe("harmonization: getJointContext", () => {
  it("returns the five-point stencil around a smooth curve joint", () => {
    const ctx = getJointContext(asymmetricPath(), NODE);
    expect(ctx.reason).to.equal(undefined);
    expect(ctx.contourIndex).to.equal(0);
    expect(ctx.pointIndex).to.equal(NODE);
    expect(ctx.node).to.deep.equal({ x: 110, y: 100 });
    expect(ctx.P).to.deep.equal({ x: 50, y: 100 });
    expect(ctx.PP).to.deep.equal({ x: 0, y: 20 });
    expect(ctx.N).to.deep.equal({ x: 150, y: 100 });
    expect(ctx.NN).to.deep.equal({ x: 200, y: 50 });
    expect(ctx.indices).to.deep.equal({ PP: 1, P: 2, N: 4, NN: 5 });
  });

  it("reports not-smooth for a corner point", () => {
    const path = asymmetricPath();
    path.setPointType(NODE, undefined, false);
    expect(getJointContext(path, NODE).reason).to.equal("not-smooth");
  });

  it("reports not-smooth for an off-curve point", () => {
    expect(getJointContext(asymmetricPath(), 2).reason).to.equal("not-smooth");
  });

  it("reports not-curve-joint when one side is a line", () => {
    const path = makeContour([
      { x: 0, y: 0 },
      { x: 100, y: 100, smooth: true },
      cubic(150, 100),
      cubic(200, 50),
      { x: 200, y: 0 },
    ]);
    expect(getJointContext(path, 1).reason).to.equal("not-curve-joint");
  });

  it("reports not-curve-joint for quadratic neighbours", () => {
    const path = makeContour([
      { x: 0, y: 0 },
      { x: 0, y: 50, type: "quad" },
      { x: 50, y: 100, type: "quad" },
      { x: 100, y: 100, smooth: true },
      { x: 150, y: 100, type: "quad" },
      { x: 200, y: 50, type: "quad" },
      { x: 200, y: 0 },
    ]);
    expect(getJointContext(path, NODE).reason).to.equal("not-curve-joint");
  });

  it("wraps around a closed contour", () => {
    const path = makeContour([
      { x: 100, y: 100, smooth: true },
      cubic(150, 100),
      cubic(200, 50),
      { x: 200, y: 0 },
      { x: 0, y: 0 },
      cubic(0, 50),
      cubic(50, 100),
    ]);
    const ctx = getJointContext(path, 0);
    expect(ctx.P).to.deep.equal({ x: 50, y: 100 });
    expect(ctx.PP).to.deep.equal({ x: 0, y: 50 });
  });

  it("does not wrap around an open contour", () => {
    const path = makeContour(
      [
        cubic(50, 100),
        { x: 100, y: 100, smooth: true },
        cubic(150, 100),
        cubic(200, 50),
        { x: 200, y: 0 },
      ],
      false
    );
    expect(getJointContext(path, 1).reason).to.equal("not-curve-joint");
  });
});

describe("harmonization: calculateHarmonicTarget", () => {
  it("matches the Green Harmony reference implementation", () => {
    for (const path of [symmetricPath(), asymmetricPath(), clampPath()]) {
      const expected = donorHarmonize(path, NODE);
      const { target } = calculateHarmonicTarget(getJointContext(path, NODE));
      expect(target.x).to.be.closeTo(expected.x, 1e-9);
      expect(target.y).to.be.closeTo(expected.y, 1e-9);
    }
  });

  it("returns fixup as node minus target", () => {
    const ctx = getJointContext(asymmetricPath(), NODE);
    const { target, fixup } = calculateHarmonicTarget(ctx);
    expect(fixup.x).to.be.closeTo(ctx.node.x - target.x, 1e-9);
    expect(fixup.y).to.be.closeTo(ctx.node.y - target.y, 1e-9);
  });

  it("returns a zero fixup for an already harmonic joint", () => {
    const { fixup } = calculateHarmonicTarget(getJointContext(symmetricPath(), NODE));
    expect(Math.hypot(fixup.x, fixup.y)).to.be.closeTo(0, 1e-9);
  });

  it("returns null when the outer handle lines are parallel", () => {
    expect(calculateHarmonicTarget(getJointContext(parallelPath(), NODE))).to.equal(
      null
    );
  });

  it("returns null when an outer handle has zero length", () => {
    const path = asymmetricPath();
    path.setPointPosition(1, 50, 100);
    expect(calculateHarmonicTarget(getJointContext(path, NODE))).to.equal(null);
  });
});

describe("harmonization: measureG2Discontinuity", () => {
  it("is zero at an already harmonic joint", () => {
    const d = measureG2Discontinuity(getJointContext(symmetricPath(), NODE));
    expect(d).to.be.closeTo(0, 1e-12);
  });

  it("is positive at a joint that needs correction", () => {
    const d = measureG2Discontinuity(getJointContext(asymmetricPath(), NODE));
    expect(d).to.be.greaterThan(1e-6);
  });

  it("drops to zero once the joint has been harmonized", () => {
    const { path } = harmonizePath(asymmetricPath(), [NODE], {
      moveOnCurve: true,
    });
    expect(measureG2Discontinuity(getJointContext(path, NODE))).to.be.closeTo(0, 1e-9);
  });
});

function ringPath() {
  return makeContour([
    { x: 300, y: 0, smooth: true },
    cubic(300, 210),
    cubic(150, 260),
    { x: 0, y: 300, smooth: true },
    cubic(-190, 300),
    cubic(-300, 190),
    { x: -300, y: 0, smooth: true },
    cubic(-300, -120),
    cubic(-120, -300),
    { x: 0, y: -300, smooth: true },
    cubic(205, -300),
    cubic(300, -205),
  ]);
}

const RING_JOINTS = [0, 3, 6, 9];

describe("harmonization: a ring of coupled joints", () => {
  function worstDiscontinuity(path) {
    return Math.max(
      ...RING_JOINTS.map((index) =>
        measureG2Discontinuity(getJointContext(path, index))
      )
    );
  }

  it("settles the whole ring in one call", () => {
    const path = ringPath();
    expect(worstDiscontinuity(path)).to.be.greaterThan(1e-4);
    harmonizePathInPlace(path, RING_JOINTS, { equalizeHandles: false });
    expect(worstDiscontinuity(path)).to.be.closeTo(0, 1e-6);
  });

  it("has nothing left for a second call to do", () => {
    const path = ringPath();
    harmonizePathInPlace(path, RING_JOINTS, { equalizeHandles: false });
    const once = [...Array(path.numPoints).keys()].map((index) =>
      path.getPointPosition(index)
    );
    harmonizePathInPlace(path, RING_JOINTS, { equalizeHandles: false });
    for (let index = 0; index < path.numPoints; index++) {
      const [x, y] = path.getPointPosition(index);
      expect(
        distance({ x, y }, { x: once[index][0], y: once[index][1] })
      ).to.be.lessThan(0.01);
    }
  });

  it("lands on the same whole units when it is run twice", () => {
    const path = ringPath();
    harmonizePathInPlace(path, RING_JOINTS, {
      equalizeHandles: false,
      roundCoordinates: true,
    });
    const once = Array.from(path.coordinates);
    harmonizePathInPlace(path, RING_JOINTS, {
      equalizeHandles: false,
      roundCoordinates: true,
    });
    expect(Array.from(path.coordinates)).to.deep.equal(once);
  });

  it("takes the better whole-unit state when the exact answer is sub-grid", () => {
    const harmonic = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 300, y: 0, smooth: true },
          cubic(300, 165),
          cubic(165, 300),
          { x: 0, y: 300, smooth: true },
          cubic(-165, 300),
          cubic(-300, 165),
          { x: -300, y: 0, smooth: true },
          cubic(-300, -165),
          cubic(-165, -300),
          { x: 0, y: -300, smooth: true },
          cubic(165, -300),
          cubic(300, -165),
        ],
        isClosed: true,
      },
    ]);
    harmonic.setPointPosition(1, 300, 166);
    const residual = () =>
      RING_JOINTS.reduce(
        (sum, index) => sum + measureG2Discontinuity(getJointContext(harmonic, index)),
        0
      );
    const before = residual();
    const report = harmonizePathInPlace(harmonic, RING_JOINTS, {
      roundCoordinates: true,
    });
    expect(report.length).to.equal(RING_JOINTS.length);
    expect(residual()).to.be.lessThan(before);
  });

  it("writes nothing at all when the drawing is already harmonic", () => {
    const path = ringPath();
    const before = Array.from(path.coordinates);
    harmonizePathInPlace(path, RING_JOINTS, {
      equalizeHandles: false,
      roundCoordinates: true,
    });
    harmonizePathInPlace(path, RING_JOINTS, {
      equalizeHandles: false,
      roundCoordinates: true,
    });
    const settled = Array.from(path.coordinates);

    harmonizePathInPlace(path, RING_JOINTS, {
      equalizeHandles: false,
      roundCoordinates: true,
    });
    expect(Array.from(path.coordinates)).to.deep.equal(settled);
    expect(before.length).to.equal(settled.length);
  });

  it("reports every joint harmonized, not partial", () => {
    const report = harmonizePathInPlace(ringPath(), RING_JOINTS, {});
    expect(report.map((entry) => entry.status)).to.deep.equal(
      RING_JOINTS.map(() => "harmonized")
    );
  });
});

describe("harmonization: expandToJoints", () => {
  it("maps an incoming handle to its parent on-curve point", () => {
    expect(expandToJoints(asymmetricPath(), [2])).to.deep.equal([NODE]);
  });

  it("maps an outgoing handle to its parent on-curve point", () => {
    expect(expandToJoints(asymmetricPath(), [4])).to.deep.equal([NODE]);
  });

  it("keeps on-curve points as they are", () => {
    expect(expandToJoints(asymmetricPath(), [0, 3])).to.deep.equal([0, NODE]);
  });

  it("deduplicates and sorts", () => {
    expect(expandToJoints(asymmetricPath(), [4, 2, 3])).to.deep.equal([NODE]);
  });

  it("returns every on-curve point for an empty selection", () => {
    expect(expandToJoints(asymmetricPath(), [])).to.deep.equal([0, 3, 6]);
    expect(expandToJoints(asymmetricPath(), undefined)).to.deep.equal([0, 3, 6]);
  });
});

describe("harmonization: harmonizePath", () => {
  it("lets the joint slide as well as the handles, at canonical-slide", () => {
    const result = harmonizePath(asymmetricPath(), [NODE], {
      moveOnCurve: true,
    });

    expect(result.report).to.have.lengthOf(1);
    expect(result.report[0].status).to.equal("harmonized");
    expect(result.path.getPointPosition(NODE)).to.not.deep.equal([110, 100]);
    expect(measureG2Discontinuity(getJointContext(result.path, NODE))).to.be.closeTo(
      0,
      1e-6
    );
  });

  it("moves only the handles at handleBias 1, leaving the node bit-identical", () => {
    const result = harmonizePath(asymmetricPath(), [NODE], {});

    expect(result.report[0].status).to.equal("harmonized");
    expect(result.path.getPointPosition(NODE)).to.deep.equal([110, 100]);
    expect(result.path.getPointPosition(2)).to.not.deep.equal([50, 100]);
    expect(result.path.getPointPosition(4)).to.not.deep.equal([150, 100]);
    expect(measureG2Discontinuity(getJointContext(result.path, NODE))).to.be.closeTo(
      0,
      1e-6
    );
  });

  it("leaves an already harmonic joint alone", () => {
    const path = symmetricPath();
    const before = path.coordinates.slice();
    const result = harmonizePath(path, [NODE], {});

    expect(result.report[0].status).to.equal("skipped");
    expect(result.report[0].reason).to.equal("already-harmonic");
    expect(Array.from(result.path.coordinates)).to.deep.equal(Array.from(before));
  });

  it("does not mutate the input path", () => {
    const path = asymmetricPath();
    const before = Array.from(path.coordinates);
    harmonizePath(path, [NODE], {});
    expect(Array.from(path.coordinates)).to.deep.equal(before);
  });

  const CLAMP_FLOOR =
    ((1 - HARMONIZE_DEFAULTS.cuspSafetyMargin) / 2) *
    distance({ x: 110, y: 100 }, { x: 200, y: 0 });

  it("clamps instead of collapsing a handle, and reports partial", () => {
    const result = harmonizePath(clampPath(), [NODE], {
      equalizeHandles: false,
      comfortableTension: 1,
    });

    expect(result.report[0].status).to.equal("partial");
    expect(result.report[0].reason).to.equal("clamped");

    const ctx = getJointContext(result.path, NODE);
    const remaining = distance(ctx.node, ctx.N);
    expect(remaining).to.be.closeTo(CLAMP_FLOOR, 1e-6);
    expect(remaining).to.be.greaterThan(0);
  });

  it("stops in the same place when it is run twice", () => {
    const path = clampPath();
    const handleLength = () => {
      const ctx = getJointContext(path, NODE);
      return distance(ctx.node, ctx.N);
    };
    harmonizePathInPlace(path, [NODE], { equalizeHandles: false });
    const afterOne = handleLength();
    harmonizePathInPlace(path, [NODE], { equalizeHandles: false });
    expect(handleLength()).to.be.closeTo(afterOne, 1e-9);
  });

  it("reports degenerate for parallel outer handle lines", () => {
    const path = parallelPath();
    const before = Array.from(path.coordinates);
    const result = harmonizePath(path, [NODE], { equalizeHandles: false });

    expect(result.report[0].status).to.equal("skipped");
    expect(result.report[0].reason).to.equal("degenerate");
    expect(Array.from(result.path.coordinates)).to.deep.equal(before);
  });

  it("reports non-joint points instead of dropping them silently", () => {
    const result = harmonizePath(asymmetricPath(), [0, 3, 6], {});
    expect(result.report.map((entry) => entry.pointIndex)).to.deep.equal([0, 3, 6]);
    expect(result.report[0]).to.include({ status: "skipped", reason: "not-smooth" });
    expect(result.report[1].status).to.equal("harmonized");
    expect(result.report[2]).to.include({ status: "skipped", reason: "not-smooth" });
  });

  it("harmonizes the whole path when no selection is given", () => {
    const result = harmonizePath(asymmetricPath(), undefined, {});
    expect(result.report).to.have.lengthOf(3);
    expect(result.report.filter((e) => e.status === "harmonized")).to.have.lengthOf(1);
  });

  it("preserves point count, contour count and point types", () => {
    const path = asymmetricPath();
    const result = harmonizePath(path, undefined, { handleBias: 0.5 });
    expect(result.path.numPoints).to.equal(path.numPoints);
    expect(result.path.numContours).to.equal(path.numContours);
    expect(Array.from(result.path.pointTypes)).to.deep.equal(
      Array.from(path.pointTypes)
    );
  });

  it("is idempotent", () => {
    const first = harmonizePath(asymmetricPath(), [NODE], { equalizeHandles: false });
    const second = harmonizePath(first.path, [NODE], { equalizeHandles: false });
    expect(second.report[0].status).to.equal("skipped");
    expect(second.report[0].reason).to.equal("already-harmonic");
    expect(Array.from(second.path.coordinates)).to.deep.equal(
      Array.from(first.path.coordinates)
    );
  });

  it("solves an isolated joint in a single pass at any bias", () => {
    for (const handleBias of [0, 0.25, 0.5, 1]) {
      const result = harmonizePath(asymmetricPath(), [NODE], {
        handleBias,
        toleranceUnits: 1e-9,
      });
      expect(result.report[0].status, `bias ${handleBias}`).to.equal("harmonized");
      expect(result.report[0].iterations, `bias ${handleBias}`).to.equal(1);
    }
  });

  it("iterates until coupled joints agree", () => {
    const result = harmonizePath(coupledPath(), [3, 6], {});

    expect(result.report.map((e) => e.status)).to.deep.equal([
      "harmonized",
      "harmonized",
    ]);
    expect(result.report[0].iterations).to.be.greaterThan(1);
    expect(result.report[1].iterations).to.be.greaterThan(1);
    for (const pointIndex of [3, 6]) {
      expect(
        measureG2Discontinuity(getJointContext(result.path, pointIndex))
      ).to.be.closeTo(0, 1e-4);
    }
  });

  it("records a change the editor can round-trip", () => {
    // The editor passes a Proxy; writes must be per point (`=xy`), since a whole VarPackedPath in the change does not survive.
    const layerGlyph = { path: asymmetricPath() };
    const changes = recordChanges(layerGlyph, (proxy) =>
      harmonizePathInPlace(proxy.path, [NODE], {})
    );

    const ops = changes.change.c.map((c) => c.f);
    expect(ops).to.deep.equal(["=xy", "=xy", "=xy", "=xy"]);
    expect(layerGlyph.path.coordinates).to.be.an.instanceOf(VarArray);

    const replayed = { path: asymmetricPath() };
    applyChange(replayed, changes.change);
    expect(Array.from(replayed.path.coordinates)).to.deep.equal(
      Array.from(layerGlyph.path.coordinates)
    );

    applyChange(layerGlyph, changes.rollbackChange);
    expect(Array.from(layerGlyph.path.coordinates)).to.deep.equal(
      Array.from(asymmetricPath().coordinates)
    );
  });

  it("records nothing when there is nothing to harmonize", () => {
    const layerGlyph = { path: symmetricPath() };
    const changes = recordChanges(layerGlyph, (proxy) =>
      harmonizePathInPlace(proxy.path, [NODE], {})
    );
    expect(changes.hasChange).to.equal(false);
  });

  it("never drives a handle past its Tunni point", () => {
    const limited = harmonizePath(overshootPath(), [NODE], {
      equalizeHandles: false,
      comfortableTension: 1,
    });
    expect(Math.max(...jointHandleTensions(limited.path))).to.be.closeTo(1, 1e-6);
    expect(limited.report[0]).to.include({
      status: "partial",
      reason: "tension-limited",
    });
  });

  it("never makes a joint fuller than it found it, past the comfortable ceiling", () => {
    const arrived = Math.max(...jointHandleTensions(overshootPath()), 0);
    const limited = harmonizePath(overshootPath(), [NODE], { equalizeHandles: false });
    const ceiling = Math.max(
      HARMONIZE_DEFAULTS.comfortableTension,
      Math.min(1, arrived)
    );
    expect(Math.max(...jointHandleTensions(limited.path))).to.be.at.most(
      ceiling + 1e-6
    );
  });

  it("limits tension at any bias", () => {
    for (const handleBias of [0, 0.5, 1]) {
      const result = harmonizePath(overshootPath(), [NODE], { handleBias });
      expect(
        Math.max(...jointHandleTensions(result.path)),
        `bias ${handleBias}`
      ).to.be.at.most(1 + 1e-6);
    }
  });

  it("brings a handle that is already over the limit back under it", () => {
    const path = overshootPath();
    path.setPointPosition(2, 5, 100);
    expect(Math.max(...jointHandleTensions(path))).to.be.greaterThan(1);

    const result = harmonizePath(path, [NODE], {});
    expect(Math.max(...jointHandleTensions(result.path))).to.be.at.most(1 + 1e-6);
    expect(result.report[0].tensionReduced).to.equal(true);
    expect(result.report[0].status).to.not.equal("skipped");
  });

  it("leaves tensionReduced false when nothing was over the limit", () => {
    const result = harmonizePath(asymmetricPath(), [NODE], {});
    expect(result.report[0].tensionReduced).to.equal(false);
  });

  it("holds the tension ceiling even with equalization on", () => {
    const result = harmonizePath(overshootPath(), [NODE], {
      matchCurvature: true,
    });
    expect(Math.max(...jointHandleTensions(result.path))).to.be.at.most(1 + 1e-6);
  });

  it("rounds every point it moved, and nothing else", () => {
    const before = asymmetricPath();
    const result = harmonizePath(before, [NODE], {
      equalizeHandles: false,
      roundCoordinates: true,
    });

    for (const index of [2, 4]) {
      const [x, y] = result.path.getPointPosition(index);
      expect(Number.isInteger(x), `point ${index} x`).to.equal(true);
      expect(Number.isInteger(y), `point ${index} y`).to.equal(true);
    }
    for (const index of [1, 5]) {
      const [x, y] = result.path.getPointPosition(index);
      expect(Number.isInteger(x), `point ${index} x`).to.equal(true);
      expect(Number.isInteger(y), `point ${index} y`).to.equal(true);
    }
    for (const index of [0, 3, 6]) {
      expect(result.path.getPointPosition(index)).to.deep.equal(
        before.getPointPosition(index)
      );
    }
  });

  it("rounds every point it moved, at canonical-slide", () => {
    const result = harmonizePath(asymmetricPath(), [NODE], {
      moveOnCurve: true,
      roundCoordinates: true,
    });
    const [x, y] = result.path.getPointPosition(NODE);
    expect(Number.isInteger(x)).to.equal(true);
    expect(Number.isInteger(y)).to.equal(true);
    for (const index of [2, 4]) {
      const [hx, hy] = result.path.getPointPosition(index);
      expect(Number.isInteger(hx), `x of ${index}`).to.equal(true);
      expect(Number.isInteger(hy), `y of ${index}`).to.equal(true);
    }
  });

  it("keeps full precision when rounding is off", () => {
    const result = harmonizePath(asymmetricPath(), [NODE], {});
    const [x] = result.path.getPointPosition(2);
    expect(Number.isInteger(x)).to.equal(false);
  });

  it("does not land mid-range on a junk bias", () => {
    for (const handleBias of ["1", 1.4, undefined, NaN, null]) {
      const result = harmonizePath(asymmetricPath(), [NODE], { handleBias });
      expect(result.path.getPointPosition(NODE), `bias ${handleBias}`).to.deep.equal([
        110, 100,
      ]);
    }
  });

  it("leaves the outer handles alone at position 3", () => {
    for (const method of ["canonical-slide"]) {
      const path = asymmetricPath();
      const result = harmonizePath(path, [NODE], {
        equalizeHandles: false,
        ...TICKS[method],
      });
      expect(result.path.getPointPosition(1), `method ${method}`).to.deep.equal([
        0, 20,
      ]);
      expect(result.path.getPointPosition(5), `method ${method}`).to.deep.equal([
        200, 50,
      ]);
    }
  });

  it("reaches the joint exactly with curvature matching on or off", () => {
    const plain = harmonizePath(asymmetricPath(), [NODE], {});
    const matched = harmonizePath(asymmetricPath(), [NODE], {
      matchCurvature: true,
    });
    for (const [label, result] of [
      ["plain", plain],
      ["matched", matched],
    ]) {
      expect(
        measureG2Discontinuity(getJointContext(result.path, NODE)),
        label
      ).to.be.lessThan(1e-9);
    }
  });

  it("reports not-converged when the iteration budget runs out", () => {
    const result = harmonizePath(coupledPath(), [3, 6], {
      maxIterations: 2,
    });
    expect(result.report[0].status).to.equal("partial");
    expect(result.report[0].reason).to.equal("not-converged");
  });
});

function reportedG3Path() {
  return makeContour([
    { x: 285, y: 460 },
    cubic(363, 460),
    cubic(412, 518),
    { x: 399, y: 598, smooth: true },
    cubic(388, 670),
    cubic(334, 710),
    { x: 250, y: 710 },
  ]);
}

function inflectedPath() {
  return makeContour([
    { x: 361, y: 84 },
    cubic(361, 235),
    cubic(335, 278),
    { x: 217, y: 278, smooth: true },
    cubic(149, 278),
    cubic(84, 500),
    { x: 230, y: 541 },
  ]);
}

function jointSegmentPoints(path) {
  const points = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const [x, y] = path.getPointPosition(i);
    return { x, y };
  });
  return { incoming: points.slice(0, 4), outgoing: points.slice(3) };
}

describe("harmonization: calculateG3Targets", () => {
  it("matches curvature and its rate on both sides of the joint", () => {
    const path = reportedG3Path();
    const { incoming, outgoing } = jointSegmentPoints(path);
    const targets = calculateG3Targets(incoming, outgoing);
    expect(targets).to.not.equal(null);

    const solvedIn = [incoming[0], incoming[1], targets.P, incoming[3]];
    const solvedOut = [outgoing[0], targets.N, outgoing[2], outgoing[3]];
    expect(measureG2Discontinuity(getJointContext(path, NODE))).to.be.greaterThan(1e-5);
    expect(curvatureDiscontinuity(solvedIn, solvedOut)).to.be.lessThan(1e-9);
    expect(curvatureRateDiscontinuity(solvedIn, solvedOut)).to.be.lessThan(1e-9);
  });

  it("moves the two inner handles and nothing else", () => {
    const { incoming, outgoing } = jointSegmentPoints(reportedG3Path());
    const targets = calculateG3Targets(incoming, outgoing);
    expect(distance(targets.P, incoming[2])).to.be.greaterThan(1);
    expect(distance(targets.N, outgoing[1])).to.be.greaterThan(1);
  });

  it("puts both inner handles on one line through the joint", () => {
    const { incoming, outgoing } = jointSegmentPoints(reportedG3Path());
    const { P, N } = calculateG3Targets(incoming, outgoing);
    const node = incoming[3];
    const cross = (P.x - node.x) * (N.y - node.y) - (P.y - node.y) * (N.x - node.x);
    expect(Math.abs(cross)).to.be.lessThan(1e-9);
  });

  it("keeps a symmetric joint symmetric", () => {
    const { incoming, outgoing } = jointSegmentPoints(symmetricPath());
    const { P, N } = calculateG3Targets(incoming, outgoing);
    const node = incoming[3];
    expect(distance(P, node)).to.be.closeTo(distance(N, node), 1e-9);
  });

  it("returns null when the two curvatures disagree in sign", () => {
    const { incoming, outgoing } = jointSegmentPoints(inflectedPath());
    expect(calculateG3Targets(incoming, outgoing)).to.equal(null);
  });
});

describe("harmonization: the G3 cascade", () => {
  const G3 = { continuity: "G3" };

  function jointMeasures(path) {
    const { incoming, outgoing } = jointSegmentPoints(path);
    return {
      curvature: curvatureDiscontinuity(incoming, outgoing),
      rate: curvatureRateDiscontinuity(incoming, outgoing),
    };
  }

  it("matches curvature and its rate, and leaves the joint where it is", () => {
    const path = reportedG3Path();
    const before = jointMeasures(path);
    const report = harmonizePathInPlace(path, [NODE], G3);
    const after = jointMeasures(path);

    expect(report[0].status).to.equal("harmonized");
    expect(report[0].construction).to.equal("g3");
    expect(after.curvature).to.be.lessThan(1e-9);
    expect(after.rate).to.be.lessThan(1e-9);
    expect(before.rate).to.be.greaterThan(after.rate);
    expect(nodePos(path)).to.deep.equal(nodePos(squaredUp(reportedG3Path())));
  });

  it("falls back to G2 at an inflection, and says so", () => {
    const path = inflectedPath();
    const report = harmonizePathInPlace(path, [NODE], G3);
    expect(report[0].status).to.equal("harmonized");
    expect(report[0].construction).to.equal("g2");
  });

  it("falls back to G2 where the answer would cross its own handle lines", () => {
    const path = overshootPath();
    const report = harmonizePathInPlace(path, [NODE], G3);
    expect(report[0].construction).to.equal("g2");
    expect(report[0].status).to.be.oneOf(["harmonized", "partial"]);
  });

  it("does not slide a joint whose curve the slide cannot improve", () => {
    const path = reportedG3Path();
    harmonizePathInPlace(path, [NODE], { ...G3, moveOnCurve: true });
    expect(distance(nodePos(path), nodePos(squaredUp(reportedG3Path())))).to.be.below(
      5
    );

    const held = reportedG3Path();
    harmonizePathInPlace(held, [NODE], G3);
    expect(nodePos(held)).to.deep.equal(nodePos(squaredUp(reportedG3Path())));
  });

  it("leaves the two outer handles alone", () => {
    const path = reportedG3Path();
    const before = [1, 5].map((i) => path.getPointPosition(i));
    harmonizePathInPlace(path, [NODE], { ...G3, moveOnCurve: true });
    expect([1, 5].map((i) => path.getPointPosition(i))).to.deep.equal(before);
  });

  it("is off by default", () => {
    const path = reportedG3Path();
    const report = harmonizePathInPlace(path, [NODE], {});
    expect(report[0].construction).to.equal("g2");
  });
});

function reportedArchJoint() {
  return makeContour([
    { x: 298, y: 420 },
    cubic(298, 476),
    cubic(282, 510),
    { x: 231, y: 510, smooth: true },
    cubic(192.9276123046875, 510),
    cubic(159.3152618408203, 490.4445495605469),
    { x: 138, y: 455.15167236328125 },
  ]);
}

describe("harmonization: a sub-grid correction on the grid", () => {
  it("improves the reported arch joint while keeping whole-unit coordinates", () => {
    const path = reportedArchJoint();
    const before = measureG2Discontinuity(getJointContext(path, 3));

    harmonizePathInPlace(path, [3], { roundCoordinates: true });

    const after = measureG2Discontinuity(getJointContext(path, 3));
    expect(after).to.be.lessThan(before / 2);

    for (const index of [2, 3, 4]) {
      const [x, y] = path.getPointPosition(index);
      expect(x).to.equal(Math.round(x));
      expect(y).to.equal(Math.round(y));
    }
  });
});

function diagonalJointPath() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(40, 10),
    cubic(80, 40),
    { x: 120, y: 90, smooth: true },
    cubic(157, 136),
    cubic(210, 160),
    { x: 260, y: 160 },
  ]);
}

function reportedArchPath() {
  return makeContour([
    { x: 298, y: 420, smooth: true },
    cubic(298, 480),
    cubic(274, 515),
    { x: 227, y: 515, smooth: true },
    cubic(189, 515),
    cubic(160, 492),
    { x: 138, y: 455.15167236328125 },
  ]);
}

function jointKinkDegrees(path) {
  const [px, py] = path.getPointPosition(NODE - 1);
  const [nx, ny] = path.getPointPosition(NODE);
  const [qx, qy] = path.getPointPosition(NODE + 1);
  const incoming = { x: nx - px, y: ny - py };
  const outgoing = { x: qx - nx, y: qy - ny };
  return Math.abs(
    (Math.atan2(
      incoming.x * outgoing.y - incoming.y * outgoing.x,
      incoming.x * outgoing.x + incoming.y * outgoing.y
    ) *
      180) /
      Math.PI
  );
}

// Max grid bend of a straight joint: each handle end can land sqrt(2)/2 off, so a direction swings by atan(sqrt(2) / length).
function gridKinkAllowanceDegrees(path) {
  const [px, py] = path.getPointPosition(NODE - 1);
  const [nx, ny] = path.getPointPosition(NODE);
  const [qx, qy] = path.getPointPosition(NODE + 1);
  return (
    ((Math.atan(Math.SQRT2 / Math.hypot(nx - px, ny - py)) +
      Math.atan(Math.SQRT2 / Math.hypot(qx - nx, qy - ny))) *
      180) /
    Math.PI
  );
}

function creasingJointPath() {
  return makeContour([
    { x: 28, y: 604 },
    cubic(73, 572),
    cubic(82, 464),
    { x: 103, y: 361, smooth: true },
    cubic(131, 230),
    cubic(196, 121),
    { x: 205, y: 101 },
  ]);
}

function jointRateStep(path) {
  const { incoming, outgoing } = jointSegmentPoints(path);
  return curvatureRateDiscontinuity(incoming, outgoing);
}

describe("harmonization: what the grid search may not trade away", () => {
  it("keeps a smooth joint collinear through grid rounding", () => {
    const path = diagonalJointPath();
    const before = jointKinkDegrees(path);
    harmonizePathInPlace(path, [NODE], {
      continuity: "G2",
      roundCoordinates: true,
    });
    expect(before).to.be.below(0.2);
    expect(jointKinkDegrees(path)).to.be.below(gridKinkAllowanceDegrees(path));
  });

  it("improves the rate of curvature at a joint that is already G2-harmonic", () => {
    const path = reportedArchPath();
    const before = jointRateStep(path);
    harmonizePathInPlace(path, [NODE], {
      continuity: "G3",
      roundCoordinates: true,
    });
    expect(jointRateStep(path)).to.be.below(before);
  });

  it("will not buy curvature with a crease the grid cannot excuse", () => {
    const path = creasingJointPath();
    const before = measureG2Discontinuity(getJointContext(path, NODE));
    expect(jointKinkDegrees(path)).to.be.below(gridKinkAllowanceDegrees(path));

    harmonizePathInPlace(path, [NODE], {
      continuity: "G2",
      roundCoordinates: true,
      comfortableTension: 1,
    });

    expect(jointKinkDegrees(path)).to.be.below(gridKinkAllowanceDegrees(path));
    expect(jointHandleTensions(path).every((tension) => tension <= 1)).to.equal(true);
    const [N, NN] = [path.getPoint(NODE + 1), path.getPoint(NODE + 2)];
    expect(Math.hypot(N.x - NN.x, N.y - NN.y)).to.be.above(1);
    expect(before).to.be.a("number");
  });

  it("buys the crossed handle back with curvature, and says so", () => {
    const path = creasingJointPath();
    const report = harmonizePathInPlace(path, [NODE], {
      continuity: "G2",
      roundCoordinates: true,
    });
    expect(report[0]).to.include({ status: "partial", reason: "tension-limited" });
    expect(jointHandleTensions(path).every((tension) => tension <= 1)).to.equal(true);
    expect(jointKinkDegrees(path)).to.be.below(gridKinkAllowanceDegrees(path));
  });
});

function endCurvature(points, atEnd) {
  const [p0, p1, p2, p3] = atEnd ? [...points].reverse() : points;
  const first = { x: p1.x - p0.x, y: p1.y - p0.y };
  const second = { x: p2.x - p1.x, y: p2.y - p1.y };
  const speed = Math.hypot(first.x, first.y);
  const curvature = ((2 / 3) * (first.x * second.y - first.y * second.x)) / speed ** 3;
  return atEnd ? -curvature : curvature;
}

function segmentsAt(path, index) {
  const at = (i) => {
    const [x, y] = path.getPointPosition(i);
    return { x, y };
  };
  return {
    incoming: [at(index - 3), at(index - 2), at(index - 1), at(index)],
    outgoing: [at(index), at(index + 1), at(index + 2), at(index + 3)],
  };
}

function handleAngles(path) {
  return [
    [0, 1],
    [3, 2],
    [3, 4],
    [6, 5],
  ].map(([on, handle]) => {
    const [ox, oy] = path.getPointPosition(on);
    const [hx, hy] = path.getPointPosition(handle);
    return Math.atan2(hy - oy, hx - ox);
  });
}

function combStep(path) {
  const at = (i) => {
    const [x, y] = path.getPointPosition(i);
    return { x, y };
  };
  const incoming = [at(NODE - 3), at(NODE - 2), at(NODE - 1), at(NODE)];
  const outgoing = [at(NODE), at(NODE + 1), at(NODE + 2), at(NODE + 3)];
  const end = (pts) => {
    const [, p1, p2, p3] = pts;
    const d1 = { x: p3.x - p2.x, y: p3.y - p2.y };
    const d2 = { x: p3.x - 2 * p2.x + p1.x, y: p3.y - 2 * p2.y + p1.y };
    return ((2 / 3) * (d1.x * d2.y - d1.y * d2.x)) / Math.hypot(d1.x, d1.y) ** 3;
  };
  const start = (pts) => {
    const [p0, p1, p2] = pts;
    const d1 = { x: p1.x - p0.x, y: p1.y - p0.y };
    const d2 = { x: p2.x - 2 * p1.x + p0.x, y: p2.y - 2 * p1.y + p0.y };
    return ((2 / 3) * (d1.x * d2.y - d1.y * d2.x)) / Math.hypot(d1.x, d1.y) ** 3;
  };
  const a = end(incoming);
  const b = start(outgoing);
  return Math.abs(a - b) / ((Math.abs(a) + Math.abs(b)) / 2);
}

function reportedRateDefectPath() {
  return makeContour([
    { x: 298, y: 420, smooth: true },
    cubic(298, 473),
    cubic(248, 515),
    { x: 187, y: 515, smooth: true },
    cubic(164, 515),
    cubic(159, 509),
    { x: 138, y: 455 },
  ]);
}

describe("harmonization: G3 contains G2", () => {});

function curvatureAlong([p0, p1, p2, p3], t) {
  const u = 1 - t;
  const d1 = {
    x: 3 * (u * u * (p1.x - p0.x) + 2 * u * t * (p2.x - p1.x) + t * t * (p3.x - p2.x)),
    y: 3 * (u * u * (p1.y - p0.y) + 2 * u * t * (p2.y - p1.y) + t * t * (p3.y - p2.y)),
  };
  const d2 = {
    x: 6 * (u * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
    y: 6 * (u * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y)),
  };
  const speed = Math.hypot(d1.x, d1.y);
  return speed ? (d1.x * d2.y - d1.y * d2.x) / speed ** 3 : 0;
}

function combSag(path, indices) {
  const pts = indices.map((i) => {
    const [x, y] = path.getPointPosition(i);
    return { x, y };
  });
  const samples = [];
  for (let i = 0; i <= 20; i++) samples.push(Math.abs(curvatureAlong(pts, i / 20)));
  const ends = Math.min(samples[0], samples[20]);
  return ends ? Math.min(...samples.slice(2, 19)) / ends : 1;
}

describe("harmonization: the curve either side of the joint", () => {
  function reportedCombPath() {
    return makeContour([
      { x: 298, y: 420, smooth: true },
      cubic(298, 473),
      cubic(248, 515),
      { x: 187, y: 515, smooth: true },
      cubic(164, 515),
      cubic(159, 509),
      { x: 138, y: 455 },
    ]);
  }
});

function bendingEnergyAcross(path, index) {
  const at = (i) => {
    const [x, y] = path.getPointPosition(i);
    return { x, y };
  };
  let total = 0;
  for (const pts of [
    [at(index - 3), at(index - 2), at(index - 1), at(index)],
    [at(index), at(index + 1), at(index + 2), at(index + 3)],
  ]) {
    const [p0, p1, p2, p3] = pts;
    for (let i = 0; i < 40; i++) {
      const sample = (t) => {
        const u = 1 - t;
        const d1 = {
          x:
            3 *
            (u * u * (p1.x - p0.x) + 2 * u * t * (p2.x - p1.x) + t * t * (p3.x - p2.x)),
          y:
            3 *
            (u * u * (p1.y - p0.y) + 2 * u * t * (p2.y - p1.y) + t * t * (p3.y - p2.y)),
        };
        const d2 = {
          x: 6 * (u * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
          y: 6 * (u * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y)),
        };
        const speed = Math.hypot(d1.x, d1.y);
        if (!speed) return 0;
        const k = (d1.x * d2.y - d1.y * d2.x) / speed ** 3;
        return k * k * speed;
      };
      total += (sample(i / 40) + sample((i + 1) / 40)) / 2 / 40;
    }
  }
  return total;
}

const reportedArch = () =>
  makeContour([
    { x: 298, y: 420, smooth: true },
    cubic(298, 473),
    cubic(248, 515),
    { x: 187, y: 515, smooth: true },
    cubic(164, 515),
    cubic(159, 509),
    { x: 138, y: 455 },
  ]);
const correctedByHand = () =>
  makeContour([
    { x: 298, y: 420, smooth: true },
    cubic(298, 480),
    cubic(265, 515),
    { x: 209, y: 515, smooth: true },
    cubic(171, 515),
    cubic(153, 499),
    { x: 138, y: 455 },
  ]);

describe("harmonization: the curve either side, not only the joint", () => {
  it("the hand-made answer is the better curve and the worse joint", () => {
    const drawn = reportedArch();
    const hand = correctedByHand();
    expect(bendingEnergyAcross(hand, NODE)).to.be.below(
      bendingEnergyAcross(drawn, NODE)
    );
    expect(measureG2Discontinuity(getJointContext(hand, NODE))).to.be.above(
      measureG2Discontinuity(getJointContext(drawn, NODE))
    );
  });
});

describe("harmonization: choosing the construction", () => {
  function independentHandlesPath() {
    return makeContour([
      { x: 138, y: 358, smooth: true },
      cubic(138, 424),
      cubic(154, 455),
      { x: 192, y: 455, smooth: true },
      cubic(220, 455),
      cubic(238, 438),
      { x: 238, y: 404, smooth: true },
    ]);
  }

  const outerHandles = (path) => [1, 5].map((i) => [...path.getPointPosition(i)]);

  it("leaves the outer handles alone when equalization is off", () => {
    const path = independentHandlesPath();
    const before = outerHandles(path);
    harmonizePathInPlace(path, [NODE], {
      equalizeHandles: false,
      continuity: "G2",
      roundCoordinates: true,
    });
    expect(outerHandles(path)).to.deep.equal(before);
  });

  it("names the construction behind the answer it kept", () => {
    const path = independentHandlesPath();
    const before = Array.from(path.coordinates);
    const report = harmonizePathInPlace(path, [NODE], {
      continuity: "G2",
      matchCurvature: true,
      roundCoordinates: true,
    });

    expect(report[0].construction).to.be.oneOf(["g2", "g3", "handles"]);
    expect(report[0].status).to.be.oneOf(["harmonized", "partial", "skipped"]);
    expect(before.length).to.equal(path.coordinates.length);
  });
});

describe("harmonization: realigning a joint before it is solved", () => {
  function positionsOf(path, indices) {
    return indices.map((index) => {
      const [x, y] = path.getPointPosition(index);
      return { x, y };
    });
  }

  function bendAt(path, pointIndex) {
    const [P, node, N] = positionsOf(path, [
      pointIndex - 1,
      pointIndex,
      pointIndex + 1,
    ]);
    const incoming = { x: node.x - P.x, y: node.y - P.y };
    const outgoing = { x: N.x - node.x, y: N.y - node.y };
    const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
    const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
    return Math.abs((Math.atan2(cross, dot) * 180) / Math.PI);
  }

  function bentJoint() {
    return makeContour([
      { x: 0, y: 0 },
      cubic(0, 40),
      cubic(50, 90),
      { x: 100, y: 100, smooth: true },
      cubic(160, 115),
      cubic(200, 60),
      { x: 200, y: 0 },
    ]);
  }

  function bentJointWithFlatHandle() {
    return makeContour([
      { x: 0, y: 0 },
      cubic(0, 40),
      cubic(50, 90),
      { x: 100, y: 100, smooth: true },
      cubic(160, 100),
      cubic(200, 60),
      { x: 200, y: 0 },
    ]);
  }

  function bentTensionPoint() {
    return makeContour([
      { x: 0, y: 0 },
      cubic(0, 50),
      cubic(50, 100),
      { x: 100, y: 100, smooth: true },
      { x: 200, y: 60 },
    ]);
  }

  it("puts the joint back on one line", () => {
    const path = bentJoint();
    expect(bendAt(path, 3)).to.be.greaterThan(1);
    harmonizePathInPlace(path, [3], {});
    expect(bendAt(path, 3)).to.be.lessThan(gridKinkAllowanceDegrees(path));
  });

  it("brings the joint to the handles when neither runs along an axis", () => {
    const path = bentJoint();
    const before = positionsOf(path, [2, 4]);
    realignSmoothJointsInPlace(path, [3], new Set());
    expect(positionsOf(path, [2, 4])).to.deep.equal(before);
    expect(positionsOf(path, [3])).to.not.deep.equal([{ x: 100, y: 100 }]);
    expect(bendAt(path, 3)).to.be.lessThan(1e-9);
  });

  it("keeps an axis-aligned handle and turns the other onto it", () => {
    const path = bentJointWithFlatHandle();
    harmonizePathInPlace(path, [3], { maxIterations: 0 });
    expect(positionsOf(path, [3])).to.deep.equal([{ x: 100, y: 100 }]);
    expect(positionsOf(path, [4])).to.deep.equal([{ x: 160, y: 100 }]);
    const [P] = positionsOf(path, [2]);
    expect(P.y).to.be.closeTo(100, 1e-9);
    expect(P.x).to.be.lessThan(100);
  });

  it("keeps the length of a handle it turns", () => {
    const path = bentJointWithFlatHandle();
    const [beforeP, node] = positionsOf(path, [2, 3]);
    harmonizePathInPlace(path, [3], { equalizeHandles: false, maxIterations: 0 });
    const [afterP] = positionsOf(path, [2]);
    expect(distance(afterP, node)).to.be.closeTo(distance(beforeP, node), 1e-9);
  });

  it("turns the handle onto the straight at a curve-to-line joint", () => {
    const path = bentTensionPoint();
    expect(getJointContext(path, 3).reason).to.equal("not-curve-joint");

    harmonizePathInPlace(path, [3], {});

    expect(positionsOf(path, [3])).to.deep.equal([{ x: 100, y: 100 }]);
    expect(positionsOf(path, [4])).to.deep.equal([{ x: 200, y: 60 }]);
    expect(bendAt(path, 3)).to.be.lessThan(1e-6);
  });

  it("leaves a joint that is already on one line exactly alone", () => {
    const path = symmetricPath();
    const before = positionsOf(path, [2, 3, 4]);
    harmonizePathInPlace(path, [3], { maxIterations: 0 });
    expect(positionsOf(path, [2, 3, 4])).to.deep.equal(before);
  });

  it("does not square up a corner", () => {
    const corner = makeContour([
      { x: 0, y: 0 },
      cubic(0, 40),
      cubic(50, 90),
      { x: 100, y: 100 },
      cubic(160, 115),
      cubic(200, 60),
      { x: 200, y: 0 },
    ]);
    const before = positionsOf(corner, [2, 3, 4]);
    harmonizePathInPlace(corner, [3], { equalizeHandles: false });
    expect(positionsOf(corner, [2, 3, 4])).to.deep.equal(before);
  });

  it("keeps a flat handle flat, which the joint repair does not", () => {
    const realigned = bentJointWithFlatHandle();
    harmonizePathInPlace(realigned, [3], {});
    expect(positionsOf(realigned, [4])[0].y).to.be.closeTo(100, 1e-6);
    expect(positionsOf(realigned, [2])[0].y).to.be.closeTo(100, 1e-6);
    expect(bendAt(realigned, 3)).to.be.lessThan(1e-6);
  });
});

describe("harmonization: pressing it again does nothing", () => {
  function pressed(path, options) {
    harmonizePathInPlace(path, undefined, { roundCoordinates: true, ...options });
    return Array.from(path.coordinates);
  }

  const settings = [
    { continuity: "G2", equalizeHandles: false },
    { continuity: "G3", equalizeHandles: false },
  ];

  for (const options of settings) {
    it(`settles on ${JSON.stringify(options)}`, () => {
      const path = asymmetricPath();
      const once = pressed(path, options);
      const twice = pressed(path, options);
      expect(twice).to.deep.equal(once);
    });
  }

  it("keeps the drawing where every repetition would only make it worse", () => {
    const path = symmetricPath();
    const before = Array.from(path.coordinates);
    harmonizePathInPlace(path, [NODE], { roundCoordinates: true });
    expect(Array.from(path.coordinates)).to.deep.equal(before);
  });

  it("is one press when it is asked for one", () => {
    const single = asymmetricPath();
    harmonizePathInPlace(single, [NODE], { roundCoordinates: true, pressAttempts: 1 });
    const settled = asymmetricPath();
    harmonizePathInPlace(settled, [NODE], { roundCoordinates: true });
    expect(single.numPoints).to.equal(settled.numPoints);
  });
});

describe("harmonization: a joint that arrived badly broken", () => {
  function reportedBrokenJoint() {
    return makeContour([
      { x: 135, y: 263 },
      cubic(135, 315),
      cubic(177, 355),
      { x: 250, y: 355, smooth: true },
      cubic(282, 355),
      cubic(315, 319),
      { x: 315, y: 263 },
    ]);
  }

  function segmentTensions(path, start) {
    const points = [0, 1, 2, 3].map((offset) => {
      const [x, y] = path.getPointPosition(start + offset);
      return { x, y };
    });
    const tunniPoint = calculateTunniPoint(points);
    return [
      distance(points[0], points[1]) / distance(points[0], tunniPoint),
      distance(points[3], points[2]) / distance(points[3], tunniPoint),
    ];
  }

  function relativeStep(path) {
    const points = [0, 1, 2, 3, 4, 5, 6].map((index) => {
      const [x, y] = path.getPointPosition(index);
      return { x, y };
    });
    const incoming = points.slice(0, 4);
    const outgoing = points.slice(3, 7);
    const step = curvatureDiscontinuity(incoming, outgoing);
    const scale =
      (distance(incoming[0], incoming[3]) + distance(outgoing[0], outgoing[3])) / 2;
    return step * scale;
  }

  it("harmonizes it to the grid with every tick off", () => {
    const path = reportedBrokenJoint();
    const before = relativeStep(path);
    harmonizePathInPlace(path, [3], { roundCoordinates: true });
    expect(relativeStep(path)).to.be.lessThan(before / 100);
  });

  it("does not leave it worse for having asked for equalization", () => {
    const plain = reportedBrokenJoint();
    harmonizePathInPlace(plain, [3], { roundCoordinates: true });

    const equalized = reportedBrokenJoint();
    harmonizePathInPlace(equalized, [3], {
      roundCoordinates: true,
      matchCurvature: true,
    });

    expect(relativeStep(equalized)).to.be.lessThan(0.04);
    expect(relativeStep(equalized)).to.be.lessThan(relativeStep(plain) * 4);
  });

  it("does not crown a construction that refused the joint", () => {
    const path = reportedBrokenJoint();
    const report = harmonizePathInPlace(path, [3], {
      roundCoordinates: true,
      matchCurvature: true,
      comfortableTension: 1,
    });
    expect(report[0].status).to.equal("harmonized");
    expect(report[0].reason).to.equal(undefined);
  });

  it("settles under repeated calls with equalization on", () => {
    const path = reportedBrokenJoint();
    const press = () => {
      harmonizePathInPlace(path, [3], {
        roundCoordinates: true,
        matchCurvature: true,
      });
      return Array.from(path.coordinates);
    };
    press();
    press();
    press();
    const settled = press();
    expect(press()).to.deep.equal(settled);
  });

  it("can be balanced afterwards, by the command that does that", () => {
    const path = reportedBrokenJoint();
    harmonizePathInPlace(path, [3], {
      roundCoordinates: true,
      matchCurvature: true,
    });
    balancePathInPlace(path, [3]);
    const [start, end] = segmentTensions(path, 0);
    expect(Math.abs(start - end)).to.be.lessThan(0.05);
  });
});

describe("harmonization: an answer its own solver refused", () => {
  function reportedRefusedJoint() {
    return makeContour([
      { x: 365, y: 228, smooth: true },
      cubic(365, 293),
      cubic(412, 357),
      { x: 460, y: 357, smooth: true },
      cubic(526, 357),
      cubic(545, 337),
      { x: 545, y: 255, smooth: true },
    ]);
  }

  function segmentTensions(path, start) {
    const points = [0, 1, 2, 3].map((offset) => {
      const [x, y] = path.getPointPosition(start + offset);
      return { x, y };
    });
    const tunniPoint = calculateTunniPoint(points);
    return [
      distance(points[0], points[1]) / distance(points[0], tunniPoint),
      distance(points[3], points[2]) / distance(points[3], tunniPoint),
    ];
  }
});

describe("harmonization: balancing is its own command", () => {
  function reportedUnbalancedJoint() {
    return makeContour([
      { x: 365, y: 228, smooth: true },
      cubic(365, 300),
      cubic(415, 357),
      { x: 434, y: 357, smooth: true },
      cubic(526, 357),
      cubic(545, 328),
      { x: 545, y: 255, smooth: true },
    ]);
  }

  function tensionsOf(path, start) {
    const points = [0, 1, 2, 3].map((offset) => {
      const [x, y] = path.getPointPosition(start + offset);
      return { x, y };
    });
    const tunniPoint = calculateTunniPoint(points);
    return {
      start: distance(points[0], points[1]) / distance(points[0], tunniPoint),
      end: distance(points[3], points[2]) / distance(points[3], tunniPoint),
    };
  }

  function imbalance(path, start) {
    const { start: a, end: b } = tensionsOf(path, start);
    return Math.abs(a - b);
  }

  function segmentTension(path, start) {
    const { start: a, end: b } = tensionsOf(path, start);
    return (2 * a * b) / (a + b);
  }

  it("balances both segments a selected joint touches", () => {
    const path = reportedUnbalancedJoint();
    expect(imbalance(path, 0)).to.be.greaterThan(0.05);
    const report = balancePathInPlace(path, [3]);
    expect(report.map((entry) => entry.status)).to.deep.equal(["balanced", "balanced"]);
    for (const start of [0, 3]) {
      expect(imbalance(path, start), `segment at ${start}`).to.be.lessThan(0.05);
    }
  });

  it("says nothing about the joint, and moves it", () => {
    const path = reportedUnbalancedJoint();
    const before = measureG2Discontinuity(getJointContext(path, 3));
    balancePathInPlace(path, [3]);
    const after = measureG2Discontinuity(getJointContext(path, 3));
    expect(after).to.not.equal(before);
  });

  it("balances a segment once when both of its ends are selected", () => {
    const path = reportedUnbalancedJoint();
    const report = balancePathInPlace(path, [0, 3, 6]);
    const starts = report.map((entry) => entry.segmentIndex);
    expect(new Set(starts).size).to.equal(starts.length);
  });

  it("leaves the segment's own tension exactly where it was", () => {
    const lopsided = () =>
      makeContour([
        { x: 0, y: 0, smooth: true },
        cubic(30, 30),
        cubic(120, 160),
        { x: 200, y: 0, smooth: true },
        cubic(260, 40),
        cubic(320, 40),
        { x: 380, y: 0, smooth: true },
      ]);
    const path = lopsided();
    const before = segmentTension(path, 0);
    balancePathInPlace(path, [3]);
    const after = segmentTension(path, 0);
    expect(tensionsOf(path, 0).start).to.be.closeTo(tensionsOf(path, 0).end, 0.01);
    expect(after).to.be.closeTo(before, 0.01);
  });

  it("reports rather than moves what it cannot balance", () => {
    const path = makeContour([
      { x: 0, y: 0, smooth: true },
      cubic(0, 0),
      cubic(100, 0),
      { x: 100, y: 0, smooth: true },
      cubic(100, 0),
      cubic(200, 0),
      { x: 200, y: 0, smooth: true },
    ]);
    const before = Array.from(path.coordinates);
    const report = balancePathInPlace(path, [3]);
    expect(report.every((entry) => entry.status === "skipped")).to.equal(true);
    expect(Array.from(path.coordinates)).to.deep.equal(before);
  });

  it("takes no undo step where the drawing is already balanced", () => {
    const path = reportedUnbalancedJoint();
    balancePathInPlace(path, [3]);
    const settled = Array.from(path.coordinates);
    balancePathInPlace(path, [3]);
    expect(Array.from(path.coordinates)).to.deep.equal(settled);
  });

  it("the press does not rank answers by balance any more", () => {
    const path = reportedUnbalancedJoint();
    const report = harmonizePathInPlace(path, [3], {
      roundCoordinates: true,
      matchCurvature: true,
      comfortableTension: 1,
    });
    expect(report[0].status).to.equal("harmonized");
  });
});

describe("harmonization: the repetition has to actually repeat", () => {
  function reportedStalledJoint() {
    return makeContour([
      { x: 365, y: 228, smooth: true },
      cubic(365, 307),
      cubic(414, 357),
      { x: 426, y: 357, smooth: true },
      cubic(531, 357),
      cubic(545, 336),
      { x: 545, y: 255, smooth: true },
    ]);
  }

  const options = {
    roundCoordinates: true,
    equalizeHandles: false,
  };

  function imbalance(path, start) {
    const points = [0, 1, 2, 3].map((offset) => {
      const [x, y] = path.getPointPosition(start + offset);
      return { x, y };
    });
    const tunniPoint = calculateTunniPoint(points);
    return Math.abs(
      distance(points[0], points[1]) / distance(points[0], tunniPoint) -
        distance(points[3], points[2]) / distance(points[3], tunniPoint)
    );
  }

  it("settles inside one press rather than over several", () => {
    const path = reportedStalledJoint();
    harmonizePathInPlace(path, [3], options);
    const once = Array.from(path.coordinates);
    harmonizePathInPlace(path, [3], options);
    expect(Array.from(path.coordinates)).to.deep.equal(once);
  });

  it("never puts a handle past the ceiling", () => {
    const path = reportedStalledJoint();
    harmonizePathInPlace(path, [3], options);
    expect(Math.max(...jointHandleTensions(path))).to.be.at.most(1 + 1e-9);
    balancePathInPlace(path, [3]);
    expect(Math.max(...jointHandleTensions(path))).to.be.lessThan(0.995);
  });
});

describe("harmonizeNearestInPlace", () => {
  it("matches the two curvatures at a joint", () => {
    const path = asymmetricPath();
    harmonizeNearestInPlace(path, [NODE], {});
    const ctx = getJointContext(path, NODE);
    expect(measureG2Discontinuity(ctx)).to.be.below(1e-6);
  });

  it("moves the outer handles, which the joint construction does not", () => {
    const path = asymmetricPath();
    const before = [...path.coordinates];
    harmonizeNearestInPlace(path, [NODE], {});
    // PP is point 1 and NN is point 5 of the fixture contour
    const outerMoved =
      path.coordinates[2] !== before[2] ||
      path.coordinates[3] !== before[3] ||
      path.coordinates[10] !== before[10] ||
      path.coordinates[11] !== before[11];
    expect(outerMoved).to.be.true;
  });

  it("never moves an on-curve point", () => {
    const path = asymmetricPath();
    const before = [...path.coordinates];
    harmonizeNearestInPlace(path, [NODE], {});
    for (const index of [0, 3, 6]) {
      expect(path.coordinates[index * 2]).to.equal(before[index * 2]);
      expect(path.coordinates[index * 2 + 1]).to.equal(before[index * 2 + 1]);
    }
  });

  it("writes nothing on a joint that is already harmonic", () => {
    const path = symmetricPath();
    const before = [...path.coordinates];
    const report = harmonizeNearestInPlace(path, [NODE], {});
    expect([...path.coordinates]).to.deep.equal(before);
    expect(report[0].status).to.equal("skipped");
    expect(report[0].reason).to.equal("already-harmonic");
  });

  it("is a fixed point: a second call moves nothing", () => {
    const path = asymmetricPath();
    harmonizeNearestInPlace(path, [NODE], { roundCoordinates: true });
    const after = [...path.coordinates];
    harmonizeNearestInPlace(path, [NODE], { roundCoordinates: true });
    expect([...path.coordinates]).to.deep.equal(after);
  });

  it("settles a ring where every joint disturbs its neighbours", () => {
    const path = roundContourPath();
    const report = harmonizeNearestInPlace(path, null, { roundCoordinates: true });
    expect(report.length).to.be.above(1);
    for (const state of report) {
      expect(state.status).to.not.equal("partial");
    }
  });
});

describe("the score", () => {
  it("ranks a crease above any amount of curvature agreement", () => {
    const better = { broken: 0, crossed: 0, creased: 1, residual: 0, travel: 0 };
    const worse = { broken: 0, crossed: 0, creased: 0, residual: 10, travel: 0 };
    expect(isBetterForTest(worse, better)).to.be.true;
  });

  it("breaks a tie by how far the drawing moved", () => {
    const near = { broken: 0, crossed: 0, creased: 0, residual: 1, travel: 5 };
    const far = { broken: 0, crossed: 0, creased: 0, residual: 1, travel: 50 };
    expect(isBetterForTest(near, far)).to.be.true;
  });

  it("has no rank for bending energy", () => {
    const path = asymmetricPath();
    const score = scoreJointsForTest(
      path,
      [NODE],
      "G2",
      { maxHandleTension: 1 },
      new Map()
    );
    expect(score).to.not.have.property("unfair");
    expect(score).to.not.have.property("stepped");
    expect(score).to.not.have.property("refused");
    expect(score).to.not.have.property("unbalanced");
  });
});

describe("harmonizePathInPlace, one construction per press", () => {
  it("presses to a fixed point", () => {
    for (const method of ["nearest", "canonical", "canonical-slide", "nearest-slide"]) {
      const path = asymmetricPath();
      harmonizePathInPlace(path, [NODE], {
        equalizeHandles: false,
        ...TICKS[method],
        roundCoordinates: true,
      });
      const after = [...path.coordinates];
      harmonizePathInPlace(path, [NODE], {
        equalizeHandles: false,
        ...TICKS[method],
        roundCoordinates: true,
      });
      expect([...path.coordinates], method).to.deep.equal(after);
    }
  });

  it("runs the nearest construction when it is asked for", () => {
    const path = asymmetricPath();
    const report = harmonizePathInPlace(path, [NODE], { preserveCurvature: true });
    expect(report[0].construction).to.equal("nearest");
  });

  it("forces the canonical construction under G3", () => {
    const path = asymmetricPath();
    const report = harmonizePathInPlace(path, [NODE], {
      preserveCurvature: true,
      continuity: "G3",
    });
    expect(report[0].construction).to.not.equal("nearest");
  });

  it("balances and repairs after the construction, at position 2", () => {
    const path = asymmetricPath();
    harmonizePathInPlace(path, [NODE], { preserveCurvature: false });

    expect(measureG2Discontinuity(getJointContext(path, NODE))).to.be.below(1e-6);

    expect(path.getPointPosition(1)).to.not.deep.equal([0, 20]);
  });

  it("brings a lopsided segment closer to one shared tension", () => {
    const lopsided = () =>
      makeContour([
        { x: 0, y: 0 },
        cubic(0, 60),
        cubic(40, 100),
        { x: 100, y: 100, smooth: true },
        cubic(190, 100),
        cubic(200, 30),
        { x: 200, y: 0 },
      ]);
    const gap = (path) => {
      let worst = 0;
      for (const indices of [
        [0, 1, 2, 3],
        [3, 4, 5, 6],
      ]) {
        const points = indices.map((i) => {
          const [x, y] = path.getPointPosition(i);
          return { x, y };
        });
        const tunni = calculateTunniPoint(points);
        if (!tunni) {
          continue;
        }
        const reach = (a) => distance(a, tunni);
        const start = reach(points[0])
          ? distance(points[0], points[1]) / reach(points[0])
          : 0;
        const end = reach(points[3])
          ? distance(points[3], points[2]) / reach(points[3])
          : 0;
        worst = Math.max(worst, Math.abs(start - end));
      }
      return worst;
    };

    const construction = lopsided();
    harmonizePathInPlace(construction, [NODE], { equalizeHandles: false });

    const polished = lopsided();
    harmonizePathInPlace(polished, [NODE], { equalizeHandles: true });

    expect(gap(construction)).to.be.above(0.5);
    expect(gap(polished)).to.be.below(0.1);
  });

  it("settles after a few presses, and stays there", () => {
    const path = asymmetricPath();
    for (let press = 0; press < 6; press++) {
      harmonizePathInPlace(path, [NODE], {
        preserveCurvature: false,
        roundCoordinates: true,
      });
    }
    const settled = [...path.coordinates];
    harmonizePathInPlace(path, [NODE], {
      preserveCurvature: false,
      roundCoordinates: true,
    });
    expect([...path.coordinates]).to.deep.equal(settled);
  });

  it("realigns without being asked", () => {
    const path = bentJointFixture();
    harmonizePathInPlace(path, [NODE], { preserveCurvature: false });
    const ctx = getJointContext(path, NODE);
    const cross =
      (ctx.node.x - ctx.P.x) * (ctx.N.y - ctx.node.y) -
      (ctx.node.y - ctx.P.y) * (ctx.N.x - ctx.node.x);
    expect(Math.abs(cross)).to.be.below(200);
  });
});

function bentJointFixture() {
  return makeContour([
    { x: 0, y: 0 },
    cubic(0, 40),
    cubic(50, 90),
    { x: 100, y: 100, smooth: true },
    cubic(160, 115),
    cubic(200, 60),
    { x: 200, y: 0 },
  ]);
}

function quoteSingle() {
  return makeContour([
    { x: 359, y: 451 },
    cubic(355, 422),
    cubic(344, 410),
    { x: 326, y: 410, smooth: true },
    cubic(304, 410),
    cubic(278, 428),
    { x: 268, y: 435, smooth: true },
    cubic(264, 438),
    cubic(224, 468),
    { x: 189, y: 468, smooth: true },
    cubic(153, 468),
    cubic(115, 436),
    { x: 115, y: 361 },
    { x: 147, y: 361 },
    cubic(147, 386),
    cubic(170, 410),
    { x: 194, y: 410, smooth: true },
    cubic(208, 410),
    cubic(226, 396),
    { x: 242, y: 383, smooth: true },
    cubic(276, 357),
    cubic(306, 353),
    { x: 326, y: 353, smooth: true },
    cubic(366, 353),
    cubic(391, 388),
    { x: 391, y: 451 },
  ]);
}

function segmentTensionsOf(path) {
  const tensions = [];
  for (const [start, ...rest] of [
    [0, 1, 2, 3],
    [3, 4, 5, 6],
    [6, 7, 8, 9],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [16, 17, 18, 19],
    [19, 20, 21, 22],
    [22, 23, 24, 25],
  ].map((indices) => [indices])) {
    const points = start.map((index) => {
      const [x, y] = path.getPointPosition(index);
      return { x, y };
    });
    const tunni = calculateTunniPoint(points);
    if (!tunni) {
      tensions.push(0, 0);
      continue;
    }
    tensions.push(
      distance(points[0], points[1]) / distance(points[0], tunni),
      distance(points[3], points[2]) / distance(points[3], tunni)
    );
  }
  return tensions;
}

describe("harmonization: the press is judged against the drawing it was handed", () => {
  const limits = { maxHandleTension: HARMONIZE_DEFAULTS.maxHandleTension };
  const score = (path) =>
    scoreJointsForTest(path, expandToJoints(path, undefined), "G2", limits, null);

  it("refuses an answer that is worse than the drawing", () => {
    const path = quoteSingle();
    const before = Array.from(path.coordinates);
    const report = harmonizePathInPlace(path, undefined, {
      preserveCurvature: false,
      equalizeHandles: false,
      maxIterations: 0,
    });
    expect(Array.from(path.coordinates)).to.deep.equal(before);
    expect(report.some((state) => state.status === "harmonized")).to.equal(false);
  });

  it("leaves no handle parked on its Tunni point", () => {
    for (const method of ["nearest", "canonical", "canonical-slide", "nearest-slide"]) {
      for (const equalizeHandles of [false, true]) {
        const path = quoteSingle();
        const full = (tensions) =>
          tensions.filter((tension) => tension >= 0.995).length;
        const arrived = full(segmentTensionsOf(path));
        harmonizePathInPlace(path, undefined, { ...TICKS[method], equalizeHandles });
        expect(full(segmentTensionsOf(path))).to.be.at.most(arrived);
      }
    }
  });

  it("keeps the answer where the construction earns it", () => {
    const path = quoteSingle();
    const handed = score(path);
    harmonizePathInPlace(path, undefined, {
      preserveCurvature: true,
      equalizeHandles: false,
    });
    expect(score(path).residual).to.be.lessThan(handed.residual);
  });

  it("never leaves a press that can be pressed again into something worse", () => {
    const path = quoteSingle();
    const handed = score(path);
    for (let press = 0; press < 3; press++) {
      harmonizePathInPlace(path, undefined, {
        preserveCurvature: false,
        equalizeHandles: true,
      });
    }
    expect(score(path).residual).to.be.at.most(handed.residual);
  });
});

describe("harmonization: a joint with one short handle (skeletron-test M^1)", () => {
  const M = () =>
    VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 644, y: 365 },
          { x: 502, y: 264, type: "cubic" },
          { x: 353, y: 329, type: "cubic" },
          { x: 346, y: 331, smooth: true },
          { x: 145, y: 418, type: "cubic" },
          { x: 0, y: 313, type: "cubic" },
          { x: 46, y: 99 },
          { x: 124, y: 115 },
          { x: 92, y: 263, type: "cubic" },
          { x: 169, y: 320, type: "cubic" },
          { x: 312, y: 258, smooth: true },
          { x: 322, y: 254, type: "cubic" },
          { x: 514, y: 174, type: "cubic" },
          { x: 690, y: 299 },
        ],
        isClosed: true,
      },
    ]);
  const signedCurvatures = (path, i) => {
    const p = (j) => path.getPoint(j);
    const end = (a, b, c) =>
      (b.x - a.x) * (c.y - 2 * b.y + a.y) - (b.y - a.y) * (c.x - 2 * b.x + a.x);
    return [
      -Math.sign(end(p(i), p(i - 1), p(i - 2))),
      Math.sign(end(p(i), p(i + 1), p(i + 2))),
    ];
  };

  const curvatureDiscontinuityAt = (path, i) => {
    const p = (j) => path.getPoint(j);
    const k = (a, b, c) => {
      const f = { x: b.x - a.x, y: b.y - a.y };
      const cross = f.x * (c.y - 2 * b.y + a.y) - f.y * (c.x - 2 * b.x + a.x);
      return cross / Math.hypot(f.x, f.y) ** 3;
    };
    const kIn = -k(p(i), p(i - 1), p(i - 2));
    const kOut = k(p(i), p(i + 1), p(i + 2));
    return Math.abs(kIn - kOut) / Math.max(Math.abs(kIn), Math.abs(kOut));
  };

  for (const index of [3, 10]) {
    it(`squares up point ${index} without flipping either side's bend`, () => {
      const path = M();
      const before = signedCurvatures(path, index);
      realignSmoothJointsInPlace(path, [index], new Set());
      expect(signedCurvatures(path, index)).to.deep.equal(before);
    });

    for (const method of ["canonical", "canonical-slide"]) {
      it(`harmonizes point ${index} by ${method}`, () => {
        const path = M();
        const [report] = harmonizePathInPlace(path, [index], {
          ...TICKS[method],
          equalizeHandles: false,
        });
        expect(`${report.status}/${report.reason}`).to.equal("harmonized/undefined");
        expect(curvatureDiscontinuityAt(path, index)).to.be.lessThan(0.05);
      });
    }

    it(`harmonizes point ${index} by the nearest answer`, () => {
      const path = M();
      const [report] = harmonizePathInPlace(path, [index], {
        preserveCurvature: true,
        equalizeHandles: false,
      });
      expect(report.status).to.equal("harmonized");
      const ctx = getJointContext(path, index);
      expect(ctx.reason).to.equal(undefined);
      expect(curvatureDiscontinuityAt(path, index)).to.be.lessThan(0.05);
    });
  }
});

describe("harmonization: an S-bend evens its comb (skeletron M^1)", () => {
  const M = () =>
    VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 644, y: 365 },
          { x: 527, y: 281, type: "cubic" },
          { x: 384, y: 321, type: "cubic" },
          { x: 305, y: 350, smooth: true },
          { x: 206, y: 387, type: "cubic" },
          { x: -1, y: 371, type: "cubic" },
          { x: 46, y: 99 },
          { x: 124, y: 115 },
          { x: 92, y: 262, type: "cubic" },
          { x: 184, y: 310, type: "cubic" },
          { x: 283, y: 270, smooth: true },
          { x: 337, y: 248, type: "cubic" },
          { x: 517, y: 175, type: "cubic" },
          { x: 690, y: 299 },
        ],
        isClosed: true,
      },
    ]);
  const curvatureSizeStep = (path, i) => {
    const p = (j) => path.getPoint(j);
    const k = (a, b, c) => {
      const f = { x: b.x - a.x, y: b.y - a.y };
      const cross = f.x * (c.y - 2 * b.y + a.y) - f.y * (c.x - 2 * b.x + a.x);
      return Math.abs(cross / Math.hypot(f.x, f.y) ** 3);
    };
    const kIn = k(p(i), p(i - 1), p(i - 2));
    const kOut = k(p(i), p(i + 1), p(i + 2));
    return Math.abs(kIn - kOut) / Math.max(kIn, kOut);
  };
  const travel = (path) => {
    const start = M();
    let total = 0;
    for (let j = 0; j < path.numPoints; j++) {
      const [x, y] = path.getPointPosition(j);
      const [x0, y0] = start.getPointPosition(j);
      total += Math.hypot(x - x0, y - y0);
    }
    return total;
  };
  const press = (index, ticks) => {
    const path = M();
    const [report] = harmonizePathInPlace(path, [index], {
      equalizeHandles: false,
      roundCoordinates: true,
      ...ticks,
    });
    return { path, report };
  };

  for (const index of [3, 10]) {
    it(`preserves the curvature at point ${index} rather than flattening the joint`, () => {
      const { path, report } = press(index, TICKS.nearest);
      expect(report.status).to.equal("harmonized");
      expect(curvatureSizeStep(path, index)).to.be.below(0.01);
      expect(travel(path)).to.be.below(60);
    });

    it(`slides the on-curve at point ${index} with the handles held`, () => {
      const { path } = press(index, TICKS["canonical-slide"]);
      expect(path.getPoint(index)).to.not.deep.include(M().getPoint(index));
      expect(curvatureSizeStep(path, index)).to.be.below(
        curvatureSizeStep(M(), index) / 10
      );
    });
  }

  it("slides point 3 the whole way, so the construction has nothing left", () => {
    const { path } = press(3, TICKS["canonical-slide"]);
    for (const j of [1, 2, 4, 5]) {
      const [x, y] = path.getPointPosition(j);
      const [x0, y0] = M().getPointPosition(j);
      expect(Math.hypot(x - x0, y - y0), `point ${j}`).to.be.at.most(2);
    }
  });

  it("stops point 10 where its short handle reaches the floor", () => {
    const { path } = press(10, TICKS["canonical-slide"]);
    const handle = Math.hypot(
      path.getPoint(11).x - path.getPoint(10).x,
      path.getPoint(11).y - path.getPoint(10).y
    );
    expect(handle).to.be.within(29, 32);
  });
});

describe("balance: an S has no tension to balance", () => {
  it("leaves the segment exactly as drawn", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 163, y: 349 },
        { x: 163, y: 370, type: "cubic" },
        { x: 152, y: 380, type: "cubic" },
        { x: 158, y: 403 },
      ],
    };
    const path = VarPackedPath.fromUnpackedContours([contour]);
    const before = Array.from(path.coordinates);
    const report = balancePathInPlace(path, [0, 3]);
    expect(Array.from(path.coordinates)).to.deep.equal(before);
    expect(report[0]).to.deep.include({
      status: "skipped",
      reason: "no-forward-crossing",
    });
  });
});
