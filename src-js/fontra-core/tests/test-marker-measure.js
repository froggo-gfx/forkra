import {
  AIM_FALLBACK_LENGTH,
  aimCollapsedRay,
  markerGeometry,
  measureDimension,
  measureRay,
  measureRibbonAnchor,
  walkRayIntersections,
} from "@fontra/core/marker-measure.js";
import {
  aimedCast,
  aimedRayOnPoint,
  computeMarkerSignature,
  unaimedRay,
} from "@fontra/core/marker-model.js";
import { PathHitTester } from "@fontra/core/path-hit-tester.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

function rectContour(x1, y1, x2, y2, clockwise = false) {
  const points = [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
  return { points: clockwise ? points.reverse() : points, isClosed: true };
}

function pathOf(...contours) {
  const path = new VarPackedPath();
  for (const contour of contours) {
    path.appendUnpackedContour(contour);
  }
  return path;
}

function hitTesterFor(path) {
  return new PathHitTester(path, path.getControlBounds());
}

describe("marker-measure — the winding walk", () => {
  it("crosses the interior edge of an overlapping contour", () => {
    const path = pathOf(rectContour(0, 0, 100, 100), rectContour(50, 0, 200, 100));
    const measured = measureRay(hitTesterFor(path), { x: 0, y: 50 }, { x: 1, y: 0 });
    expect(measured.distance).to.be.closeTo(200, 0.001);
    expect(measured.farPoint.x).to.be.closeTo(200, 0.001);
  });

  it("stops on entering a counter", () => {
    const path = pathOf(
      rectContour(0, 0, 200, 100),
      rectContour(50, 20, 150, 80, true)
    );
    const measured = measureRay(hitTesterFor(path), { x: 0, y: 50 }, { x: 1, y: 0 });
    expect(measured.distance).to.be.closeTo(50, 0.001);
  });

  it("reports null where the ray never leaves the black", () => {
    const path = pathOf({
      points: [
        { x: 0, y: 300 },
        { x: 100, y: 300 },
      ],
      isClosed: false,
    });
    expect(measureRay(hitTesterFor(path), { x: 0, y: 50 }, { x: 1, y: 0 })).to.equal(
      null
    );
  });

  it("accumulates winding across a hand-built crossing list", () => {
    const spans = walkRayIntersections([
      { x: 0, y: 0, winding: 1 },
      { x: 10, y: 0, winding: 1 },
      { x: 20, y: 0, winding: -1 },
      { x: 30, y: 0, winding: -1 },
    ]);
    expect(spans.map((span) => span.inside)).to.deep.equal([true, true, true]);
    expect(spans.map((span) => span.distance)).to.deep.equal([10, 10, 10]);
  });

  it("measures a dimension as the plain hypotenuse", () => {
    expect(measureDimension({ x: 0, y: 0 }, { x: 3, y: 4 })).to.equal(5);
  });
});

function straightRibbon(singleSided = null) {
  return {
    contours: [
      {
        id: "c1",
        closed: false,
        singleSided,
        points: [
          { id: "p1", x: 0, y: 50 },
          { id: "p2", x: 100, y: 50 },
        ],
      },
    ],
  };
}

const centerlineEnd = { kind: "ribbonPoint", contourId: "c1", pointId: "p1", t: 0.5 };

describe("marker-measure — the ribbon cases", () => {
  it("reports the full stroke width from a double-sided centerline", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const measured = measureRibbonAnchor(
      hitTesterFor(path),
      centerlineEnd,
      straightRibbon()
    );
    expect(measured.distance).to.be.closeTo(100, 0.001);
  });

  it("reports one side from a single-sided centerline", () => {
    const path = pathOf(rectContour(0, 0, 100, 50));
    const measured = measureRibbonAnchor(
      hitTesterFor(path),
      centerlineEnd,
      straightRibbon("left")
    );
    expect(measured.distance).to.be.closeTo(50, 0.001);
  });

  it("measures an anchor on a generated contour as an ordinary ray", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const measured = measureRibbonAnchor(
      hitTesterFor(path),
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 0, t: 0.5 },
      straightRibbon(),
      path
    );
    expect(measured.distance).to.be.closeTo(100, 0.001);
  });

  it("reports null for an anchor that no longer resolves", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const measured = measureRibbonAnchor(
      hitTesterFor(path),
      { kind: "ribbonPoint", contourId: "gone", pointId: "p1", t: 0.5 },
      straightRibbon()
    );
    expect(measured).to.equal(null);
  });
});

describe("marker-measure — sweeps", () => {
  it("the anchor rides a moving neighbour without jumping", () => {
    const STEP = 1;
    const STEPS = 200;
    let previous = null;
    let worst = 0;
    for (let i = 0; i < STEPS; i++) {
      const right = 120 + i * STEP;
      const path = pathOf(rectContour(0, 0, right, 100));
      const measured = measureRay(hitTesterFor(path), { x: 0, y: 50 }, { x: 1, y: 0 });
      expect(measured).to.not.equal(null);
      if (previous !== null) {
        worst = Math.max(worst, Math.abs(measured.distance - previous - STEP));
      }
      previous = measured.distance;
    }
    expect(worst).to.be.lessThan(1e-6);
  });

  it("a dragged anchor crosses a segment joint without jumping", () => {
    const path = pathOf(rectContour(0, 0, 300, 100));
    const hitTester = hitTesterFor(path);
    const STEP = 1;
    let previous = null;
    let worst = 0;
    for (let x = 20; x <= 280; x += STEP) {
      const measured = measureRay(hitTester, { x, y: 0 }, { x: 0, y: 1 });
      expect(measured).to.not.equal(null);
      if (previous !== null) {
        worst = Math.max(worst, Math.abs(measured.distance - previous));
      }
      previous = measured.distance;
    }
    expect(worst).to.be.lessThan(1e-6);
  });

  it("a ray on a slanted edge follows its anchor smoothly", () => {
    const path = pathOf({
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 200 },
      ],
      isClosed: true,
    });
    const hitTester = hitTesterFor(path);
    const STEP = 1;
    let previous = null;
    let worst = 0;
    for (let x = 20; x <= 380; x += STEP) {
      const measured = measureRay(hitTester, { x, y: 0 }, { x: 0, y: 1 });
      expect(measured).to.not.equal(null);
      if (previous !== null) {
        worst = Math.max(worst, Math.abs(measured.distance - previous));
      }
      previous = measured.distance;
    }
    expect(worst).to.be.lessThan(0.51);
  });
});

describe("marker-measure — a freshly placed marker", () => {
  it("is not stale, and reports its measurement", () => {
    const path = pathOf(rectContour(0, 0, 100, 200));
    const glyphController = {
      flattenedPath: path,
      flattenedPathHitTester: hitTesterFor(path),
    };
    const marker = {
      id: "m1",
      ends: [
        {
          kind: "pathSegment",
          contourIndex: 0,
          segmentIndex: 0,
          t: 0.5,
          at: { x: 50, y: 0 },
        },
        { kind: "cast" },
      ],
      signature: computeMarkerSignature(path),
    };
    const geometry = markerGeometry(glyphController, marker, null);
    expect(geometry.stale).to.equal(false);
    expect(geometry.distance).to.be.closeTo(200, 0.001);
  });

  it("is stale when it is free of the outline entirely", () => {
    const path = pathOf(rectContour(0, 0, 100, 200));
    const glyphController = {
      flattenedPath: path,
      flattenedPathHitTester: hitTesterFor(path),
    };
    const marker = {
      id: "m1",
      ends: [{ kind: "free", x: 400, y: 400 }, { kind: "cast" }],
      signature: computeMarkerSignature(path),
    };
    const geometry = markerGeometry(glyphController, marker, null);
    expect(geometry.stale).to.equal(true);
    expect(geometry.distance).to.equal(null);
  });
});

describe("marker-measure — an aimed ray", () => {
  function glyphFor(path) {
    return { flattenedPath: path, flattenedPathHitTester: hitTesterFor(path) };
  }

  function rayOn(path, segmentIndex, t, cast) {
    return {
      id: "m1",
      ends: [{ kind: "pathSegment", contourIndex: 0, segmentIndex, t }, cast],
      signature: computeMarkerSignature(path),
    };
  }

  it("measures along its angle, not along the normal", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, 3, 0.5, aimedCast({ x: 1, y: 1 })),
      null
    );
    expect(geometry.distance).to.be.closeTo(Math.hypot(50, 50), 1e-6);
    expect(geometry.farPoint.x).to.be.closeTo(50, 1e-6);
    expect(geometry.farPoint.y).to.be.closeTo(100, 1e-6);
  });

  it("offers its arrow as a grip on the cast end", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, 3, 0.5, aimedCast({ x: 1, y: 0 })),
      null
    );
    expect(geometry.grips).to.have.length(2);
    expect(geometry.grips[0].endIndex).to.equal(undefined);
    expect(geometry.grips[1]).to.deep.include({ endIndex: 1 });
    expect(geometry.grips[1].point.x).to.be.closeTo(100, 1e-6);
  });

  it("keeps a grabbable arrow where it measures nothing", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, 3, 0.5, aimedCast({ x: -1, y: 0 })),
      null
    );
    expect(geometry.stale).to.equal(false);
    expect(geometry.distance).to.equal(null);
    expect(geometry.grips[1].endIndex).to.equal(1);
    expect(geometry.grips[1].point.x).to.be.closeTo(-AIM_FALLBACK_LENGTH, 1e-6);
  });

  it("leaves a plain ray with no grip on its cast end", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, 3, 0.5, { kind: "cast" }),
      null
    );
    expect(geometry.grips.every((grip) => grip.endIndex === undefined)).to.equal(true);
  });
});

describe("marker-measure — a collapsed ray", () => {
  function acuteCornerPath() {
    return pathOf({
      points: [
        { x: 100, y: 2 },
        { x: 0, y: 0 },
        { x: 1, y: -26 },
        { x: 100, y: -26 },
      ],
      isClosed: true,
    });
  }

  it("is aimed at the nearest on-curve point, and measures to it", () => {
    const path = acuteCornerPath();
    const hitTester = hitTesterFor(path);
    const ends = [
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 1, t: 0 },
      { kind: "cast" },
    ];
    const aimed = aimCollapsedRay(ends, path, hitTester);
    expect(aimed).to.not.equal(null);
    expect(aimed[0]).to.deep.include({
      kind: "pathPoint",
      contourIndex: 0,
      pointIndex: 1,
    });
    expect(aimed[1].kind).to.equal("cast");
    expect(aimed[1].angle).to.be.a("number");
    const geometry = markerGeometry(
      { flattenedPath: path, flattenedPathHitTester: hitTester },
      { id: "m1", ends: aimed, signature: computeMarkerSignature(path) },
      null
    );
    expect(geometry.anchorPoint.x).to.be.closeTo(0, 1e-9);
    expect(geometry.anchorPoint.y).to.be.closeTo(0, 1e-9);
    expect(geometry.farPoint.x).to.be.closeTo(1, 1e-6);
    expect(geometry.farPoint.y).to.be.closeTo(-26, 1e-6);
    expect(geometry.distance).to.be.closeTo(Math.hypot(1, 26), 1e-6);
  });

  it("leaves a ray that measures alone", () => {
    const path = acuteCornerPath();
    const ends = [
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 0.5 },
      { kind: "cast" },
    ];
    expect(aimCollapsedRay(ends, path, hitTesterFor(path))).to.equal(null);
  });

  it("leaves an aimed ray alone, whatever it measures", () => {
    const path = acuteCornerPath();
    const ends = [
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 1, t: 0 },
      aimedCast({ x: -1, y: 0 }),
    ];
    expect(aimCollapsedRay(ends, path, hitTesterFor(path))).to.equal(null);
  });
});

describe("marker-measure — the angle", () => {
  function glyphFor(path) {
    return { flattenedPath: path, flattenedPathHitTester: hitTesterFor(path) };
  }

  function rayOn(path, cast) {
    return {
      id: "m1",
      ends: [{ kind: "pathSegment", contourIndex: 0, segmentIndex: 3, t: 0.5 }, cast],
      signature: computeMarkerSignature(path),
    };
  }

  it("reads a plain ray's normal", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, { kind: "cast" }),
      null
    );
    expect(geometry.angle).to.be.closeTo(0, 1e-9);
  });

  it("reads an aimed ray's aim, from 0 to 360", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const at = (direction) =>
      markerGeometry(glyphFor(path), rayOn(path, aimedCast(direction)), null).angle;
    expect(at({ x: 1, y: 1 })).to.be.closeTo(45, 1e-9);
    expect(at({ x: 0, y: -1 })).to.be.closeTo(270, 1e-9);
  });

  it("reads the angle where the ray measures nothing", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = markerGeometry(
      glyphFor(path),
      rayOn(path, aimedCast({ x: -1, y: 0 })),
      null
    );
    expect(geometry.distance).to.equal(null);
    expect(geometry.angle).to.be.closeTo(180, 1e-9);
  });

  it("reads a dimension's line, from 0 to 180", () => {
    const path = pathOf({
      points: [
        { x: 30, y: 40 },
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      isClosed: true,
    });
    const geometry = markerGeometry(
      glyphFor(path),
      {
        id: "m1",
        ends: [
          { kind: "pathPoint", contourIndex: 0, pointIndex: 0 },
          { kind: "pathPoint", contourIndex: 0, pointIndex: 1 },
        ],
        signature: computeMarkerSignature(path),
      },
      null
    );
    expect(geometry.angle).to.be.closeTo((Math.atan2(4, 3) * 180) / Math.PI, 1e-9);
  });
});

describe("marker-model — where an aimed ray is addressed", () => {
  const path = pathOf(rectContour(0, 0, 100, 100));

  it("addresses an aimed ray at a segment's end as the point", () => {
    const ends = aimedRayOnPoint(
      [
        { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 1 },
        aimedCast({ x: 1, y: 0 }),
      ],
      path
    );
    expect(ends[0]).to.deep.include({
      kind: "pathPoint",
      contourIndex: 0,
      pointIndex: 3,
    });
    expect(ends[0].at).to.deep.equal({ x: 0, y: 100 });
  });

  it("leaves an aimed ray along a segment, and a plain ray, as they are", () => {
    const along = [
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 0.5 },
      aimedCast({ x: 1, y: 0 }),
    ];
    const plain = [
      { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 0 },
      { kind: "cast" },
    ];
    expect(aimedRayOnPoint(along, path)).to.equal(along);
    expect(aimedRayOnPoint(plain, path)).to.equal(plain);
  });
});

describe("marker-model — a ray returned to the normal", () => {
  const path = pathOf(rectContour(0, 0, 100, 100));

  it("drops the aim and readdresses a point on its segment", () => {
    const ends = unaimedRay(
      [
        { kind: "pathPoint", contourIndex: 0, pointIndex: 3 },
        aimedCast({ x: 1, y: 0 }),
      ],
      path
    );
    expect(ends[1]).to.deep.equal({ kind: "cast" });
    expect(ends[0]).to.deep.include({
      kind: "pathSegment",
      contourIndex: 0,
      segmentIndex: 3,
      t: 0,
    });
  });

  it("keeps the place of a ray along a segment", () => {
    const anchor = { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 0.5 };
    const ends = unaimedRay([anchor, aimedCast({ x: 1, y: 0 })], path);
    expect(ends[0]).to.equal(anchor);
    expect(ends[1]).to.deep.equal({ kind: "cast" });
  });

  it("returns null for a ray that is not aimed", () => {
    expect(
      unaimedRay(
        [
          { kind: "pathSegment", contourIndex: 0, segmentIndex: 2, t: 0.5 },
          { kind: "cast" },
        ],
        path
      )
    ).to.equal(null);
  });
});

describe("marker-measure — a ray along an edge", () => {
  function geometryOf(path, cast) {
    return markerGeometry(
      { flattenedPath: path, flattenedPathHitTester: hitTesterFor(path) },
      {
        id: "m1",
        ends: [{ kind: "pathPoint", contourIndex: 0, pointIndex: 0 }, cast],
        signature: computeMarkerSignature(path),
      },
      null
    );
  }

  it("measures to where the edge turns", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    const geometry = geometryOf(path, aimedCast({ x: 1, y: 0 }));
    expect(geometry.distance).to.be.closeTo(100, 1e-6);
    expect(geometry.farPoint.x).to.be.closeTo(100, 1e-6);
  });

  it("holds within the rounding of a stored angle", () => {
    const path = pathOf(rectContour(0, 0, 100, 100));
    for (const angle of [-0.005, 0.005]) {
      const geometry = geometryOf(path, { kind: "cast", angle });
      expect(geometry.distance).to.be.closeTo(100, 1e-3);
    }
  });

  it("runs on across two straights that continue each other", () => {
    const path = pathOf({
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
      isClosed: true,
    });
    expect(geometryOf(path, aimedCast({ x: 1, y: 0 })).distance).to.be.closeTo(
      100,
      1e-6
    );
  });
});
