import {
  buildIndexedSegments,
  recollinearizeStraightHandles,
  restoreSegmentTensions,
  segmentTensions,
} from "@fontra/core/tension-aware-edit.js";
import { expect } from "chai";

const onCurve = (x, y, smooth = false) => ({ x, y, smooth });
const control = (x, y) => ({ x, y, type: "cubic" });
const copy = (points) => points.map((point) => ({ ...point }));

const quarter = () => [
  onCurve(0, -100),
  control(0, -44.77),
  control(44.77, 0),
  onCurve(100, 0),
];

describe("tension-aware edit — segments and tensions", () => {
  it("walks an open contour into one segment per on-curve pair", () => {
    const segments = buildIndexedSegments(quarter(), false);
    expect(segments.length).to.equal(1);
    expect(segments[0]).to.deep.equal({
      startIndex: 0,
      endIndex: 3,
      controlIndices: [1, 2],
    });
  });

  it("closes the loop on a closed contour", () => {
    const points = [onCurve(0, 0), onCurve(100, 0), onCurve(100, 100)];
    const segments = buildIndexedSegments(points, true);
    expect(segments.length).to.equal(3);
    expect(segments[2]).to.deep.equal({
      startIndex: 2,
      endIndex: 0,
      controlIndices: [],
    });
  });

  it("reads both handle tensions off the tangent crossing", () => {
    const points = quarter();
    const tensions = segmentTensions(points, buildIndexedSegments(points, false)[0]);
    expect(tensions.start).to.be.closeTo(0.5523, 0.001);
    expect(tensions.end).to.be.closeTo(0.5523, 0.001);
  });
});

describe("tension-aware edit — the restore", () => {
  it("stretches a quarter circle into a quarter ellipse", () => {
    const before = quarter();
    const after = copy(before);
    after[3] = onCurve(200, 0);
    restoreSegmentTensions(before, after, false);
    expect(after[1].x).to.equal(0);
    expect(after[1].y).to.equal(-45);
    expect(after[2].x).to.equal(90);
    expect(after[2].y).to.equal(0);
  });

  it("leaves a segment alone when both ends take the same delta", () => {
    const before = quarter();
    const after = copy(before).map((point) => ({ ...point, x: point.x + 30 }));
    const changed = restoreSegmentTensions(before, after, false);
    expect(changed).to.equal(false);
    expect(after[1].y).to.equal(-44.77);
    expect(after[2].x).to.be.closeTo(74.77, 1e-9);
  });

  it("falls back to the chord ratio where the tangents are parallel", () => {
    const before = [onCurve(0, 0), control(0, 40), control(100, 40), onCurve(100, 0)];
    const after = copy(before);
    after[2] = control(200, 40);
    after[3] = onCurve(200, 0);
    restoreSegmentTensions(before, after, false);
    expect(after[1].y).to.equal(80);
    expect(after[2].y).to.equal(80);
  });

  it("falls back where the crossing sits behind an end", () => {
    const before = [onCurve(0, 0), control(-30, 0), control(70, 40), onCurve(100, 0)];
    const after = copy(before);
    after[3] = onCurve(150, 0);
    restoreSegmentTensions(before, after, false);
    expect(after[1].x).to.equal(-45);
  });

  it("leaves a segment whose two ends land on the same place", () => {
    const before = quarter();
    const after = copy(before);
    after[3] = onCurve(0, -100);
    const changed = restoreSegmentTensions(before, after, false);
    expect(changed).to.equal(false);
  });
});

import {
  applyTensionAwareEdit,
  carryCoupledStraights,
  slideTensionPoints,
} from "@fontra/core/tension-aware-edit.js";

const archContour = () => [
  onCurve(60, 0),
  onCurve(60, 385, true),
  control(60, 432),
  control(86, 463),
  onCurve(125, 463, true),
];

describe("tension-aware edit — the slide", () => {
  it("slides the tension point to keep the corner in proportion", () => {
    const before = archContour();
    const after = copy(before);
    after[4] = onCurve(115, 463, true);
    slideTensionPoints(before, after, false);
    expect(after[1].x).to.equal(60);
    expect(after[1].y).to.equal(397);
  });

  it("leaves a tension point that is itself in the edit", () => {
    const before = archContour();
    const after = copy(before);
    after[4] = onCurve(115, 463, true);
    after[1] = onCurve(60, 390, true);
    slideTensionPoints(before, after, false);
    expect(after[1].y).to.equal(390);
  });

  it("slides a corner point too, along its own straight", () => {
    const before = archContour();
    before[1] = onCurve(60, 385);
    const after = copy(before);
    after[3] = control(76, 463);
    after[4] = onCurve(115, 463, true);
    slideTensionPoints(before, after, false);
    expect(after[1].x).to.equal(60);
    expect(after[1].y).to.equal(397);
  });

  it("slides a tension point the edit moved across its own straight", () => {
    const before = [
      onCurve(173, 464, true),
      control(207, 464),
      control(228, 433),
      onCurve(228, 389, true),
      onCurve(228, 1),
    ];
    const after = copy(before);
    for (const index of [2, 3, 4]) {
      after[index] = { ...after[index], x: after[index].x - 20 };
    }
    slideTensionPoints(before, after, false);
    expect(after[3].x).to.equal(208);
    expect(after[3].y).to.equal(416);
  });

  it("leaves a tension point the edit moved along its own straight", () => {
    const before = archContour();
    const after = copy(before);
    after[3] = control(76, 463);
    after[4] = onCurve(115, 463, true);
    after[1] = onCurve(60, 390, true);
    after[2] = control(60, 437);
    slideTensionPoints(before, after, false);
    expect(after[1].y).to.equal(390);
  });

  it("does not slide past the far end of its own straight", () => {
    const before = archContour();
    const after = copy(before);
    after[4] = onCurve(1000, 463, true);
    slideTensionPoints(before, after, false);
    expect(after[1].y).to.be.at.least(1);
  });

  it("slides first and restores the handles after", () => {
    const before = archContour();
    const after = copy(before);
    after[4] = onCurve(115, 463, true);
    applyTensionAwareEdit(before, after, false);
    // Scaled by 0.846: handles 47 * 0.846 and 39 * 0.846.
    expect(after[1].y).to.equal(397);
    expect(after[2].y).to.equal(397 + 40);
    expect(after[3].x).to.equal(115 - 33);
  });
});

describe("tension-aware edit — continuity", () => {
  it("moves no point by more than the step that drove it, over a 200-step sweep", () => {
    let worst = 0;
    let previous = null;
    for (let step = 0; step <= 200; step++) {
      const apexX = 125 - step * 0.25;
      const before = archContour();
      const after = copy(before);
      after[3] = control(86 - step * 0.25, 463);
      after[4] = onCurve(apexX, 463, true);
      applyTensionAwareEdit(before, after, false);
      if (previous) {
        for (let i = 0; i < after.length; i++) {
          const moved = Math.hypot(
            after[i].x - previous[i].x,
            after[i].y - previous[i].y
          );
          worst = Math.max(worst, moved);
        }
      }
      previous = after;
    }
    expect(worst).to.be.at.most(2);
  });
});

import {
  solvePlainAxisScale,
  solveRigidLinkScale,
} from "@fontra/core/tension-aware-edit.js";

const nContour = () => ({
  points: [
    onCurve(0, 500),
    onCurve(0, 0),
    onCurve(60, 0),
    onCurve(60, 385, true),
    control(60, 432),
    control(86, 463),
    onCurve(125, 463, true),
    control(164, 463),
    control(190, 429),
    onCurve(190, 378, true),
    onCurve(190, 0),
    onCurve(250, 0),
    onCurve(250, 407, true),
    control(250, 471),
    control(210, 516),
    onCurve(152, 516, true),
    control(108, 516),
    control(75, 491),
    onCurve(60, 455),
    onCurve(60, 500),
  ],
  isClosed: true,
});

describe("tension-aware edit — the rigid-link scale", () => {
  it("narrows the n to 230 and keeps both stems at 60", () => {
    const contour = nContour();
    const [coordinates] = solveRigidLinkScale([contour], "x", 230 / 250, 0);
    expect(coordinates.get(1)).to.equal(0);
    expect(coordinates.get(2)).to.equal(60);
    expect(coordinates.get(9)).to.equal(170);
    expect(coordinates.get(11)).to.equal(230);
  });

  it("gives each run its own factor", () => {
    const contour = nContour();
    const [coordinates] = solveRigidLinkScale([contour], "x", 230 / 250, 0);
    expect(coordinates.get(6)).to.be.closeTo(115, 0.5);
    expect(coordinates.get(15)).to.be.closeTo(142.3, 0.5);
  });

  it("stands down where a contour has no elastic run", () => {
    const rectangle = {
      points: [onCurve(0, 0), onCurve(100, 0), onCurve(100, 50), onCurve(0, 50)],
      isClosed: true,
    };
    expect(solveRigidLinkScale([rectangle], "x", 0.5, 0)).to.equal(null);
  });

  it("plain-scales a contour that has no straight anywhere", () => {
    const allCurves = {
      points: [
        onCurve(0, 0),
        control(0, 100),
        control(100, 200),
        onCurve(200, 200),
        control(300, 200),
        control(400, 100),
        onCurve(400, 0),
      ],
      isClosed: false,
    };
    const [coordinates] = solveRigidLinkScale([allCurves], "x", 0.5, 0);
    expect(coordinates.get(0)).to.be.closeTo(0, 1e-6);
    expect(coordinates.get(3)).to.be.closeTo(100, 1e-6);
    expect(coordinates.get(6)).to.be.closeTo(200, 1e-6);
  });

  it("plain-scales where the only straight runs across the axis", () => {
    const oneVerticalStraight = {
      points: [
        onCurve(0, 0),
        onCurve(0, 200),
        control(100, 300),
        control(300, 300),
        onCurve(400, 200),
        control(400, 100),
        control(300, 0),
        onCurve(200, 0),
      ],
      isClosed: false,
    };
    const [coordinates] = solveRigidLinkScale([oneVerticalStraight], "x", 0.5, 0);
    expect(coordinates.get(0)).to.be.closeTo(coordinates.get(1), 1e-6);
    expect(coordinates.get(4)).to.be.closeTo(200, 1e-6);
  });

  it("stands down where every run returns to its own body", () => {
    const bowl = {
      points: [
        onCurve(0, 0),
        onCurve(0, 500),
        onCurve(60, 500),
        control(200, 500),
        control(200, 0),
        onCurve(60, 0),
      ],
      isClosed: true,
    };
    expect(solveRigidLinkScale([bowl], "x", 0.5, 0)).to.equal(null);
  });
});

describe("tension-aware edit — a straight across the scaled axis", () => {
  const stemBetweenTwoCurves = () => ({
    points: [
      control(-100, -100),
      control(-100, 100),
      onCurve(0, 200),
      onCurve(0, 400),
      control(0, 500),
      control(200, 600),
      onCurve(300, 600),
      control(400, 600),
      control(500, 500),
      onCurve(500, 400),
      control(500, 100),
      control(300, -100),
      onCurve(100, -100),
    ],
    isClosed: true,
  });

  it("does not slide either end of it under a scale on that axis", () => {
    const before = stemBetweenTwoCurves();
    const after = {
      points: before.points.map((point) => ({ ...point, x: point.x * 0.6 })),
      isClosed: true,
    };
    const heights = after.points.map((point) => point.y);
    slideTensionPoints(before.points, after.points, after.isClosed, { axis: "x" });
    expect(after.points.map((point) => point.y)).to.deep.equal(heights);
  });

  it("slides both of its ends when the designer asks for it", () => {
    const before = stemBetweenTwoCurves();
    const after = {
      points: before.points.map((point) => ({ ...point, x: point.x * 0.6 })),
      isClosed: true,
    };
    slideTensionPoints(before.points, after.points, after.isClosed, {
      axis: "x",
      slideBothTensionPoints: true,
    });
    expect(after.points[2].y).to.not.equal(200);
    expect(after.points[3].y).to.not.equal(400);
  });

  it("slides both ends of a slanted straight whatever the option says", () => {
    const oeLeftSide = () => ({
      points: [
        onCurve(216, 30),
        onCurve(158, 30, true),
        control(37, 30),
        control(-2, 80),
        onCurve(-2, 201, true),
        onCurve(-1, 547, true),
        control(-1, 640),
        control(57, 670),
        onCurve(144, 670, true),
        onCurve(217, 670),
      ],
      isClosed: false,
    });
    for (const slideBothTensionPoints of [false, true]) {
      const contour = oeLeftSide();
      const [solved] = solveRigidLinkScale([contour], "x", 0.8, 0);
      const before = contour.points;
      const after = before.map((point) => ({ ...point }));
      for (const [index, coordinate] of solved) {
        after[index].x = Math.round(coordinate);
      }
      scaleSegmentHandles(before, after, contour.isClosed, "x");
      applyTensionAwareEdit(before, after, contour.isClosed, {
        axis: "x",
        slideBothTensionPoints,
      });
      expect(after[4].y).to.not.equal(201);
      expect(after[5].y).to.not.equal(547);
    }
  });

  it("still slides on it when no axis is named", () => {
    const before = stemBetweenTwoCurves();
    const after = {
      points: before.points.map((point) => ({ ...point, x: point.x * 0.6 })),
      isClosed: true,
    };
    const moved = slideTensionPoints(before.points, after.points, after.isClosed, {});
    expect(moved).to.equal(true);
  });
});

describe("tension-aware edit — the vertical scale", () => {
  it("squashes every on-curve point in height and nothing in width", () => {
    const contour = nContour();
    const [coordinates] = solvePlainAxisScale([contour], "y", 0.8, 0);
    expect(coordinates.get(6)).to.be.closeTo(463 * 0.8, 0.001);
    expect(coordinates.get(15)).to.be.closeTo(516 * 0.8, 0.001);
    expect(coordinates.get(1)).to.be.closeTo(0, 0.001);
    expect(coordinates.has(4)).to.equal(false);
  });

  it("holds each curve's tension through the squash", () => {
    const contour = nContour();
    const [coordinates] = solvePlainAxisScale([contour], "y", 0.8, 0);
    const before = contour.points;
    const after = before.map((point) => ({ ...point }));
    for (const [index, y] of coordinates) {
      after[index].y = Math.round(y);
    }
    after[4].y = before[4].y + (after[3].y - before[3].y);
    after[5].y = before[5].y + (after[6].y - before[6].y);
    applyTensionAwareEdit(before, after, true);
    const tensionBefore = segmentTensions(
      before,
      buildIndexedSegments(before, true)[3]
    );
    const tensionAfter = segmentTensions(after, buildIndexedSegments(after, true)[3]);
    expect(tensionAfter.start).to.be.closeTo(tensionBefore.start, 0.02);
    expect(tensionAfter.end).to.be.closeTo(tensionBefore.end, 0.02);
  });
});

describe("tension-aware edit — the coupled straight", () => {
  const stemContour = () => [
    onCurve(117, 0),
    onCurve(117, 396, true),
    control(117, 437),
    control(138, 464),
    onCurve(173, 464, true),
  ];

  it("carries the whole straight when its tension point moves across it", () => {
    const before = stemContour();
    const after = copy(before);
    after[1] = onCurve(97, 396, true);
    after[2] = control(97, 437);
    carryCoupledStraights(before, after, false);
    expect(after[0].x).to.equal(97);
    expect(after[0].y).to.equal(0);
  });

  it("leaves the straight alone when its tension point moves along it", () => {
    const before = stemContour();
    const after = copy(before);
    after[1] = onCurve(117, 376, true);
    after[2] = control(117, 417);
    carryCoupledStraights(before, after, false);
    expect(after[0].x).to.equal(117);
    expect(after[0].y).to.equal(0);
  });

  it("couples no straight that has no tension point on it", () => {
    const rectangle = [
      onCurve(0, 0),
      onCurve(100, 0),
      onCurve(100, 50),
      onCurve(0, 50),
    ];
    const after = copy(rectangle);
    after[1] = onCurve(120, 0);
    expect(carryCoupledStraights(rectangle, after, true)).to.equal(false);
  });
});

describe("tension-aware edit — the handle on a straight", () => {
  const stemContour = () => [
    onCurve(347, 1),
    onCurve(347, 377, true),
    control(347, 446),
    control(296, 516),
    onCurve(210, 516, true),
  ];

  const kink = (points) => {
    const straight = Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x);
    const handle = Math.atan2(points[2].y - points[1].y, points[2].x - points[1].x);
    let degrees = ((handle - straight) * 180) / Math.PI;
    while (degrees > 180) degrees -= 360;
    while (degrees < -180) degrees += 360;
    return degrees;
  };

  it("puts the handle back on a straight the coupling un-tilted", () => {
    const before = stemContour();
    const after = copy(before);
    after[0] = onCurve(377, 1);
    after[1] = onCurve(377, 377, true);
    after[2] = control(382, 446);
    expect(Math.abs(kink(after))).to.be.greaterThan(3);
    expect(recollinearizeStraightHandles(before, after, false)).to.equal(true);
    expect(Math.abs(kink(after))).to.be.lessThan(0.01);
  });

  it("keeps the handle's length while it squares it", () => {
    const before = stemContour();
    const after = copy(before);
    after[0] = onCurve(377, 1);
    after[1] = onCurve(377, 377, true);
    after[2] = control(382, 446);
    const length = Math.hypot(after[2].x - after[1].x, after[2].y - after[1].y);
    recollinearizeStraightHandles(before, after, false);
    const squared = Math.hypot(after[2].x - after[1].x, after[2].y - after[1].y);
    expect(Math.abs(squared - length)).to.be.lessThan(1);
  });

  it("leaves a corner point's handle alone", () => {
    const before = stemContour();
    before[1] = onCurve(347, 377);
    const after = copy(before);
    after[0] = onCurve(377, 1);
    after[1] = onCurve(377, 377);
    after[2] = control(382, 446);
    expect(recollinearizeStraightHandles(before, after, false)).to.equal(false);
  });

  it("leaves a handle alone where both sides of its point are curves", () => {
    const before = [
      onCurve(0, 0),
      control(0, 55),
      control(45, 100),
      onCurve(100, 100, true),
      control(155, 100),
      control(200, 55),
      onCurve(200, 0),
    ];
    const after = copy(before);
    after[3] = onCurve(100, 120, true);
    expect(recollinearizeStraightHandles(before, after, false)).to.equal(false);
  });
});

describe("tension-aware edit — the drag does not slide", () => {
  const stemAndArch = () => [
    onCurve(347, 1),
    onCurve(347, 377, true),
    control(347, 446),
    control(296, 516),
    onCurve(210, 516, true),
    control(143, 516),
    control(77, 473),
    onCurve(77, 358),
  ];

  it("leaves every on-curve where the drag put it", () => {
    const before = stemAndArch();
    const after = copy(before);
    after[1] = onCurve(347, 337, true);
    after[2] = control(347, 406);
    applyTensionAwareEdit(before, after, false, { slide: false });
    for (let i = 0; i < after.length; i++) {
      if (after[i].type) continue;
      if (i === 1) continue;
      expect(after[i].x).to.equal(before[i].x);
      expect(after[i].y).to.equal(before[i].y);
    }
  });

  it("still holds the segment's tension", () => {
    const before = stemAndArch();
    const after = copy(before);
    after[1] = onCurve(347, 337, true);
    after[2] = control(347, 406);
    const segment = buildIndexedSegments(before, false).find(
      (candidate) => candidate.startIndex === 1
    );
    const wanted = segmentTensions(before, segment);
    applyTensionAwareEdit(before, after, false, { slide: false });
    const got = segmentTensions(after, segment);
    expect(Math.abs(got.start - wanted.start)).to.be.lessThan(0.01);
    expect(Math.abs(got.end - wanted.end)).to.be.lessThan(0.01);
  });

  it("still carries the straight when the springing point goes across it", () => {
    const before = stemAndArch();
    const after = copy(before);
    after[1] = onCurve(377, 377, true);
    after[2] = control(382, 446);
    applyTensionAwareEdit(before, after, false, { slide: false });
    expect(after[0].x).to.equal(377);
    expect(after[2].x).to.equal(377);
  });
});

import { scaleSegmentHandles } from "@fontra/core/tension-aware-edit.js";

describe("tension-aware edit — handles under an axis scale", () => {
  const arch = {
    points: [onCurve(0, 0), control(33, 80), control(67, 80), onCurve(100, 0)],
    isClosed: false,
  };

  it("scales a handle's reach with its own segment, not by its point's move", () => {
    const before = arch.points;
    const after = before.map((point) => ({ ...point }));
    after[3].x = 200;
    scaleSegmentHandles(before, after, arch.isClosed, "x");
    expect(after[1].x).to.be.closeTo(66, 1e-6);
    expect(after[2].x).to.be.closeTo(134, 1e-6);
    expect(after[1].y).to.equal(80);
  });

  it("carries a rigidly moved segment with its own point", () => {
    const before = arch.points;
    const after = before.map((point) => ({ ...point, x: point.x + 50 }));
    after[1].x = before[1].x;
    after[2].x = before[2].x;
    scaleSegmentHandles(before, after, arch.isClosed, "x");
    expect(after[1].x).to.be.closeTo(83, 1e-6);
    expect(after[2].x).to.be.closeTo(117, 1e-6);
  });

  it("carries a segment with no width under a horizontal scale", () => {
    const upright = {
      points: [onCurve(0, 0), control(40, 30), control(40, 70), onCurve(0, 100)],
      isClosed: false,
    };
    const after = upright.points.map((point) => ({ ...point, x: point.x + 25 }));
    after[1].x = 40;
    after[2].x = 40;
    scaleSegmentHandles(upright.points, after, upright.isClosed, "x");
    expect(after[1].x).to.be.closeTo(65, 1e-6);
    expect(after[2].x).to.be.closeTo(65, 1e-6);
  });
});
