import { expect } from "chai";

import {
  buildSimplifyRuns,
  classifySimplifyContour,
  contourToCubicPieces,
  cubicDerivative,
  cubicExtremaParameters,
  cubicPoint,
  insertExtremaPoints,
  splitCubic,
} from "@fontra/core/path-simplification.js";

const EPSILON = 1e-9;

function expectPointClose(point, x, y, tolerance = EPSILON) {
  expect(point.x).to.be.closeTo(x, tolerance);
  expect(point.y).to.be.closeTo(y, tolerance);
}

describe("cubicPoint", () => {
  const points = [
    { x: 10, y: 20 },
    { x: 40, y: 80 },
    { x: 90, y: 60 },
    { x: 130, y: 5 },
  ];

  it("returns the start point at t=0 and the end point at t=1", () => {
    expectPointClose(cubicPoint(points, 0), 10, 20);
    expectPointClose(cubicPoint(points, 1), 130, 5);
  });
});

describe("cubicDerivative", () => {
  it("is constant for a line-like cubic (collinear, evenly spaced handles)", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 60, y: 0 },
      { x: 90, y: 0 },
    ];
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const d = cubicDerivative(points, t);
      expect(d.x).to.be.closeTo(90, EPSILON);
      expect(d.y).to.be.closeTo(0, EPSILON);
    }
  });
});

describe("cubicExtremaParameters", () => {
  it("returns one interior root for a cubic with one x extremum", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 50, y: 10 },
      { x: 50, y: 20 },
      { x: 0, y: 30 },
    ];
    const roots = cubicExtremaParameters(points);
    expect(roots.length).to.equal(1);
    expect(roots[0]).to.be.closeTo(0.5, EPSILON);
  });

  it("returns one interior root for a cubic with one y extremum", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 50 },
      { x: 20, y: 50 },
      { x: 30, y: 0 },
    ];
    const roots = cubicExtremaParameters(points);
    expect(roots.length).to.equal(1);
    expect(roots[0]).to.be.closeTo(0.5, EPSILON);
  });

  it("excludes roots at t=0 and t=1", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 90, y: 0 },
      { x: 90, y: 0 },
    ];
    const roots = cubicExtremaParameters(points);
    expect(roots).to.deep.equal([]);
  });

  it("returns sorted roots for a cubic with both x and y extrema", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: 100, y: 0 },
    ];
    const roots = cubicExtremaParameters(points);
    expect(roots.length).to.be.greaterThan(0);
    for (let i = 1; i < roots.length; i++) {
      expect(roots[i]).to.be.greaterThan(roots[i - 1]);
    }
    for (const t of roots) {
      expect(t).to.be.greaterThan(0);
      expect(t).to.be.lessThan(1);
    }
  });
});

describe("splitCubic", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 30, y: 90 },
    { x: 100, y: 90 },
    { x: 130, y: 0 },
  ];

  it("reconstructs the original curve at fixed sample parameters", () => {
    for (const splitT of [0.25, 0.5, 0.8]) {
      const { left, right } = splitCubic(points, splitT);
      const onCurve = cubicPoint(points, splitT);
      expectPointClose(left[3], onCurve.x, onCurve.y);
      expectPointClose(right[0], onCurve.x, onCurve.y);
      for (const sampleT of [0.125, 0.5, 0.875]) {
        const expected = cubicPoint(points, splitT * sampleT);
        expectPointClose(cubicPoint(left, sampleT), expected.x, expected.y, 1e-7);
        const expectedRight = cubicPoint(points, splitT + (1 - splitT) * sampleT);
        expectPointClose(
          cubicPoint(right, sampleT),
          expectedRight.x,
          expectedRight.y,
          1e-7
        );
      }
    }
  });
});

describe("contourToCubicPieces", () => {
  it("marks line segments as non-mergeable", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 130, y: 0, type: "cubic" },
        { x: 170, y: 40, type: "cubic" },
        { x: 200, y: 100 },
      ],
    };
    const pieces = contourToCubicPieces(contour);
    expect(pieces.length).to.equal(2);
    expect(pieces[0].kind).to.equal("line");
    expect(pieces[0].mergeable).to.equal(false);
    expect(pieces[1].kind).to.equal("cubic");
    expect(pieces[1].points.length).to.equal(4);
  });

  it("includes the closing segment for a closed contour", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0, type: "cubic" },
        { x: 60, y: 30, type: "cubic" },
        { x: 60, y: 60 },
        { x: 30, y: 60, type: "cubic" },
        { x: 0, y: 30, type: "cubic" },
      ],
    };
    const pieces = contourToCubicPieces(contour);
    expect(pieces.length).to.equal(2);
    expect(pieces.every((piece) => piece.kind === "cubic")).to.be.true;
    expect(pieces[1].startPointIndex).to.equal(3);
    expect(pieces[1].endPointIndex).to.equal(0);
  });

  it("preserves original contour point indices on pieces", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0, type: "cubic" },
        { x: 20, y: 0, type: "cubic" },
        { x: 30, y: 0 },
      ],
    };
    const pieces = contourToCubicPieces(contour);
    expect(pieces[0].startPointIndex).to.equal(0);
    expect(pieces[0].endPointIndex).to.equal(3);
  });
});

describe("classifySimplifyContour", () => {
  it("protects a corner (non-smooth on-curve point)", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0, type: "cubic" },
        { x: 60, y: 30, type: "cubic" },
        { x: 60, y: 60 },
        { x: 90, y: 60, type: "cubic" },
        { x: 120, y: 90, type: "cubic" },
        { x: 150, y: 90 },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    expect(analysis.protectedPointKeys.has(3)).to.be.true;
  });

  it("does not protect an interior smooth point", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 0, y: 0, smooth: true },
        { x: 30, y: 30, type: "cubic" },
        { x: 70, y: 30, type: "cubic" },
        { x: 100, y: 0, smooth: true },
        { x: 70, y: -30, type: "cubic" },
        { x: 30, y: -30, type: "cubic" },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    expect(analysis.protectedPointKeys.has(0)).to.be.false;
    expect(analysis.protectedPointKeys.has(3)).to.be.false;
  });

  it("inserts and protects an extrema point", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 100, type: "cubic" },
        { x: 70, y: 100, type: "cubic" },
        { x: 100, y: 0 },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    expect(analysis.pieces.length).to.equal(2);
    const insertedKeys = [...analysis.sourcePointMap.keys()];
    expect(insertedKeys.length).to.equal(1);
    expect(analysis.protectedPointKeys.has(insertedKeys[0])).to.be.true;
    const inserted = analysis.sourcePointMap.get(insertedKeys[0]);
    expect(inserted.sourceSegmentIndex).to.equal(0);
    expect(inserted.t).to.be.closeTo(0.5, 1e-9);
  });

  it("protects a point with non-empty attrs", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 0, y: 0, smooth: true, attrs: { name: "keepme" } },
        { x: 30, y: 30, type: "cubic" },
        { x: 70, y: 30, type: "cubic" },
        { x: 100, y: 0, smooth: true },
        { x: 70, y: -30, type: "cubic" },
        { x: 30, y: -30, type: "cubic" },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    expect(analysis.protectedPointKeys.has(0)).to.be.true;
  });

  it("protects both endpoints of an open contour", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0, smooth: true },
        { x: 30, y: 0, type: "cubic" },
        { x: 70, y: 0, type: "cubic" },
        { x: 100, y: 0, smooth: true },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    expect(analysis.protectedPointKeys.has(0)).to.be.true;
    expect(analysis.protectedPointKeys.has(3)).to.be.true;
  });
});

describe("buildSimplifyRuns", () => {
  it("merges consecutive cubic pieces between protected points into one run", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10, type: "cubic" },
        { x: 20, y: 15, type: "cubic" },
        { x: 30, y: 20, smooth: true },
        { x: 40, y: 25, type: "cubic" },
        { x: 50, y: 30, type: "cubic" },
        { x: 60, y: 40 },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    const runs = buildSimplifyRuns(analysis);
    expect(runs.length).to.equal(1);
    expect(runs[0].pieces.length).to.equal(2);
  });

  it("stops a run at a corner", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10, type: "cubic" },
        { x: 20, y: 10, type: "cubic" },
        { x: 30, y: 10 },
        { x: 40, y: 10, type: "cubic" },
        { x: 50, y: 10, type: "cubic" },
        { x: 60, y: 0 },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    const runs = buildSimplifyRuns(analysis);
    expect(runs.length).to.equal(0);
  });

  it("stops a run at a line segment", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 40, y: 10, type: "cubic" },
        { x: 50, y: 10, type: "cubic" },
        { x: 60, y: 0 },
      ],
    };
    const analysis = classifySimplifyContour(contour);
    const runs = buildSimplifyRuns(analysis);
    expect(runs.length).to.equal(0);
  });
});

import {
  canMergeCubicPieces,
  fitCubicToSpan,
  maxCubicDeviation,
  simplifyRun,
} from "@fontra/core/path-simplification.js";

describe("fitCubicToSpan", () => {
  it("returns null for a zero-length tangent", () => {
    const pieces = [
      {
        kind: "cubic",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 50, y: 50 },
          { x: 100, y: 100 },
        ],
      },
      {
        kind: "cubic",
        points: [
          { x: 100, y: 100 },
          { x: 150, y: 150 },
          { x: 200, y: 200 },
          { x: 300, y: 200 },
        ],
      },
    ];
    const candidate = fitCubicToSpan(pieces, { x: 0, y: 0 }, { x: 1, y: 0 });
    expect(candidate).to.equal(null);
  });
});

describe("maxCubicDeviation", () => {
  it("is zero when the candidate reproduces the original run exactly", () => {
    const original = [
      { x: 0, y: 0 },
      { x: 30, y: 90 },
      { x: 100, y: 90 },
      { x: 130, y: 0 },
    ];
    const { left, right } = splitCubic(original, 0.5);
    const pieces = [
      { kind: "cubic", points: left },
      { kind: "cubic", points: right },
    ];
    const deviation = maxCubicDeviation(pieces, original);
    expect(deviation).to.be.closeTo(0, 1e-7);
  });
});

describe("canMergeCubicPieces / simplifyRun", () => {
  const arc = [
    { x: 0, y: 0 },
    { x: 10, y: 55 },
    { x: 45, y: 90 },
    { x: 90, y: 100 },
  ];
  const { left, right } = splitCubic(arc, 0.5);
  const smoothPieces = [
    { kind: "cubic", points: left },
    { kind: "cubic", points: right },
  ];

  it("a smooth cubic run merges when tolerance is generous", () => {
    expect(canMergeCubicPieces(smoothPieces, 1.0)).to.be.true;
    const simplified = simplifyRun({ pieces: smoothPieces }, { tolerance: 1.0 });
    expect(simplified.length).to.equal(1);
    expect(simplified[0].kind).to.equal("cubic");
    const deviation = maxCubicDeviation(smoothPieces, simplified[0].points);
    expect(deviation).to.be.lessThan(1.0);
  });

  it("the same run does not merge when tolerance is tiny", () => {
    const kinkPieces = [
      {
        kind: "cubic",
        points: [
          { x: 0, y: 0 },
          { x: 30, y: 0 },
          { x: 60, y: 0 },
          { x: 90, y: 0 },
        ],
      },
      {
        kind: "cubic",
        points: [
          { x: 90, y: 0 },
          { x: 90, y: 30 },
          { x: 90, y: 60 },
          { x: 90, y: 90 },
        ],
      },
    ];
    expect(canMergeCubicPieces(kinkPieces, 0.01)).to.be.false;
    const simplified = simplifyRun({ pieces: kinkPieces }, { tolerance: 0.01 });
    expect(simplified.length).to.equal(2);
  });
});

import {
  rebuildSimplifiedContour,
  simplifyContour,
} from "@fontra/core/path-simplification.js";

const lensContour = {
  isClosed: true,
  points: [
    { x: 0, y: 0, smooth: true },
    { x: 30, y: 40, type: "cubic" },
    { x: 65, y: 60, type: "cubic" },
    { x: 100, y: 60, smooth: true },
    { x: 135, y: 60, type: "cubic" },
    { x: 170, y: 40, type: "cubic" },
    { x: 200, y: 0, smooth: true },
    { x: 170, y: -40, type: "cubic" },
    { x: 135, y: -60, type: "cubic" },
    { x: 100, y: -60, smooth: true },
    { x: 65, y: -60, type: "cubic" },
    { x: 30, y: -40, type: "cubic" },
  ],
};

function oversplit(contour, t = 0.4) {
  const points = [];
  for (const piece of contourToCubicPieces(contour)) {
    points.push(contour.points[piece.startPointIndex]);
    if (piece.kind !== "cubic") {
      continue;
    }
    const { left, right } = splitCubic(piece.points, t);
    points.push(
      { ...left[1], type: "cubic" },
      { ...left[2], type: "cubic" },
      { x: left[3].x, y: left[3].y, smooth: true },
      { ...right[1], type: "cubic" },
      { ...right[2], type: "cubic" }
    );
  }
  if (!contour.isClosed) {
    points.push(contour.points.at(-1));
  }
  return { points, isClosed: contour.isClosed };
}

function circleContour() {
  const radius = 100;
  const handle = 0.5522847498 * radius;
  const onCurves = [
    [radius, 0],
    [0, radius],
    [-radius, 0],
    [0, -radius],
  ];
  const points = [];
  for (const [i, [x, y]] of onCurves.entries()) {
    const [nextX, nextY] = onCurves[(i + 1) % onCurves.length];
    const round = (value) => Math.round(value);
    points.push(
      { x, y, smooth: true },
      {
        x: round(x - (y / radius) * handle),
        y: round(y + (x / radius) * handle),
        type: "cubic",
      },
      {
        x: round(nextX + (nextY / radius) * handle),
        y: round(nextY - (nextX / radius) * handle),
        type: "cubic",
      }
    );
  }
  return { points, isClosed: true };
}

function signedArea(contour) {
  const samples = [];
  for (const piece of contourToCubicPieces(contour)) {
    const ts = piece.kind === "cubic" ? [0, 0.25, 0.5, 0.75] : [0];
    for (const t of ts) {
      samples.push(
        piece.kind === "cubic" ? cubicPoint(piece.points, t) : piece.points[0]
      );
    }
  }
  let area = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

describe("fitCubicToSpan on a long piece and a sliver", () => {
  const pieces = [
    {
      points: [
        { x: 167, y: 248 },
        { x: 167, y: 186 },
        { x: 205, y: 149 },
        { x: 256, y: 144 },
      ],
    },
    {
      points: [
        { x: 256, y: 144 },
        { x: 260.695, y: 143.448 },
        { x: 265.399, y: 143.175 },
        { x: 270.082, y: 143.175 },
      ],
    },
  ];

  it("finds the even-handled fit, not the lopsided one", () => {
    const first = pieces[0].points;
    const last = pieces.at(-1).points;
    const fitted = fitCubicToSpan(
      pieces,
      { x: first[1].x - first[0].x, y: first[1].y - first[0].y },
      { x: last[3].x - last[2].x, y: last[3].y - last[2].y }
    );
    const start = Math.hypot(fitted[1].x - first[0].x, fitted[1].y - first[0].y);
    const end = Math.hypot(fitted[2].x - last[3].x, fitted[2].y - last[3].y);
    expect(Math.max(start, end) / Math.min(start, end)).to.be.lessThan(1.5);
    expect(maxCubicDeviation(pieces, fitted)).to.be.lessThan(0.2);
  });
});

describe("simplifyContour / rebuildSimplifiedContour", () => {
  it("keeps both endpoints of an open contour unchanged", () => {
    const openContour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 40, type: "cubic" },
        { x: 65, y: 60, type: "cubic" },
        { x: 100, y: 60, smooth: true },
        { x: 135, y: 60, type: "cubic" },
        { x: 170, y: 40, type: "cubic" },
        { x: 200, y: 0 },
      ],
    };
    const simplified = simplifyContour(oversplit(openContour), { tolerance: 1.0 });
    expect(simplified).to.not.equal(null);
    expect(simplified.isClosed).to.be.false;
    expectPointClose(simplified.points[0], 0, 0);
    expectPointClose(simplified.points.at(-1), 200, 0);
    const onCurves = simplified.points.filter((p) => !p.type);
    expect(onCurves.length).to.equal(3);
    expectPointClose(onCurves[1], 100, 60, 0.05);
  });

  it("preserves closed state and winding direction", () => {
    const simplified = simplifyContour(oversplit(lensContour), { tolerance: 1.0 });
    expect(simplified).to.not.equal(null);
    expect(simplified.isClosed).to.be.true;
    expect(Math.sign(signedArea(simplified))).to.equal(
      Math.sign(signedArea(oversplit(lensContour)))
    );
    const onCurves = simplified.points.filter((p) => !p.type);
    expect(onCurves.length).to.equal(4);
  });

  it("keeps attrs on a surviving protected point", () => {
    const contour = {
      isClosed: true,
      points: oversplit(lensContour).points.map((p, i) =>
        p.x === 200 && p.y === 0 ? { ...p, attrs: { note: "keep" } } : { ...p }
      ),
    };
    const simplified = simplifyContour(contour, { tolerance: 1.0 });
    const withAttrs = simplified.points.filter((p) => p.attrs?.note === "keep");
    expect(withAttrs.length).to.equal(1);
    expectPointClose(withAttrs[0], 200, 0);
  });

  it("repeating simplify produces no additional change", () => {
    const once = simplifyContour(oversplit(lensContour), { tolerance: 1.0 });
    expect(simplifyContour(once, { tolerance: 1.0 })).to.equal(null);
  });

  it("leaves an on-curve point on every extremum of the result", () => {
    const simplified = simplifyContour(oversplit(lensContour), { tolerance: 1.0 });
    expect(insertExtremaPoints([simplified])[0]).to.deep.equal(simplified);
  });

  it("brings an over-pointed circle back to four points, one per extremum", () => {
    const circle = circleContour();
    expect(simplifyContour(circle, { tolerance: 1.0 })).to.equal(null);
    const simplified = simplifyContour(oversplit(circle), { tolerance: 1.0 });
    expect(simplified.points.length).to.equal(circle.points.length);
    const onCurves = simplified.points.filter((p) => !p.type);
    expect(onCurves.length).to.equal(4);
    for (const [i, expected] of [
      [100, 0],
      [0, 100],
      [-100, 0],
      [0, -100],
    ].entries()) {
      expectPointClose(onCurves[i], expected[0], expected[1], 0.05);
    }
  });

  it("drops a point sitting in the middle of a straight", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 250 },
        { x: 0, y: 500 },
        { x: 80, y: 500 },
        { x: 80, y: 0 },
      ],
    };
    const simplified = simplifyContour(contour, { tolerance: 1.0 });
    expect(simplified.points.length).to.equal(4);
    expect(simplified.points.some((p) => p.y === 250)).to.be.false;
    expectPointClose(simplified.points[0], 0, 0);
  });

  it("keeps a point that only looks collinear", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 250 },
        { x: 0, y: 500 },
        { x: 80, y: 500 },
        { x: 80, y: 0 },
      ],
    };
    expect(simplifyContour(contour, { tolerance: 1.0 })).to.equal(null);
  });

  it("simplifies a closed contour that starts on a removable point", () => {
    const split = oversplit(circleContour());
    const rotated = {
      isClosed: true,
      points: [...split.points.slice(3), ...split.points.slice(0, 3)],
    };
    const simplified = simplifyContour(rotated, { tolerance: 1.0 });
    const onCurves = simplified.points.filter((p) => !p.type);
    expect(onCurves.length).to.equal(4);
    for (const point of onCurves) {
      expect(Math.min(Math.abs(point.x), Math.abs(point.y))).to.be.closeTo(0, 0.05);
    }
  });

  it("returns null when nothing can be simplified", () => {
    const cornered = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0, type: "cubic" },
        { x: 60, y: 30, type: "cubic" },
        { x: 60, y: 60 },
        { x: 90, y: 60, type: "cubic" },
        { x: 120, y: 90, type: "cubic" },
        { x: 150, y: 90 },
      ],
    };
    expect(simplifyContour(cornered, { tolerance: 1.0 })).to.equal(null);
  });
});

import {
  keepBalancedWithinTolerance,
  simplifyContourCompatible,
} from "@fontra/core/path-simplification.js";

function scaleContour(contour, factor) {
  return {
    ...contour,
    points: contour.points.map((p) => ({
      ...p,
      x: p.x * factor,
      y: p.y * factor,
    })),
  };
}

describe("simplifyContourCompatible (multi-master)", () => {
  it("two compatible masters receive identical merge boundaries", () => {
    const masterA = oversplit(lensContour);
    const masterB = oversplit(scaleContour(lensContour, 0.8));
    const results = simplifyContourCompatible([masterA, masterB], {
      tolerance: 1.0,
    });
    expect(results).to.not.equal(null);
    expect(results.length).to.equal(2);
    for (const result of results) {
      const onCurves = result.points.filter((p) => !p.type);
      expect(onCurves.length).to.equal(4);
    }
    const types = results.map((r) => r.points.map((p) => p.type ?? "on"));
    expect(types[0]).to.deep.equal(types[1]);
  });

  it("incompatible masters remain unchanged for the disagreeing run", () => {
    const kinked = {
      isClosed: true,
      points: [
        { x: 0, y: 0, smooth: true },
        { x: 30, y: 0, type: "cubic" },
        { x: 70, y: 0, type: "cubic" },
        { x: 100, y: 60, smooth: true },
        { x: 135, y: 60, type: "cubic" },
        { x: 170, y: 40, type: "cubic" },
        { x: 200, y: 0, smooth: true },
        { x: 170, y: -40, type: "cubic" },
        { x: 135, y: -60, type: "cubic" },
        { x: 100, y: -60, smooth: true },
        { x: 65, y: -60, type: "cubic" },
        { x: 30, y: -40, type: "cubic" },
      ],
    };
    const results = simplifyContourCompatible([oversplit(lensContour), kinked], {
      tolerance: 1.0,
    });
    expect(results).to.equal(null);
  });
});

const W_POINTS = [[283,333,0],[313,333,0],[321,397,1],[299,449,1],[262,475,2],[233,496,1],[194,501,1],[153,484,2],[131,475,1],[111,459,1],[95,438,2],[84,422,1],[76,404,1],[71,384,2],[65.60023836242985,360.08676989076076,1],[68.29670951924832,338.5549357211275,1],[78,324,2],[94,300,1],[127,299,1],[147,314,2],[156,322,1],[163,334,1],[163,349,2],[163,369,1],[141,412,1],[182,437,2],[191.2352176718614,442.63123028772037,1],[202,446,1],[214,446,2],[237,446,1],[258,439,1],[271,420,2],[283,402,1],[288,374,1]]; // prettier-ignore

function wContour() {
  return {
    isClosed: true,
    points: W_POINTS.map(([x, y, kind]) =>
      kind === 1
        ? { x, y, type: "cubic" }
        : kind === 2
          ? { x, y, smooth: true }
          : { x, y }
    ),
  };
}

function simplifyLikeTheEditor(contour) {
  let gentlest = null;
  for (let tolerance = 1; tolerance <= 10; tolerance++) {
    const results = simplifyContourCompatible([contour], { tolerance });
    if (!results) {
      continue;
    }
    if (results[0].points.length < contour.points.length) {
      return results[0];
    }
    gentlest ??= results[0];
  }
  return gentlest;
}

function curvatureAt(points, t) {
  const [p0, p1, p2, p3] = points;
  const d = cubicDerivative(points, t);
  const u = 1 - t;
  const dd = {
    x: 6 * u * (p2.x - 2 * p1.x + p0.x) + 6 * t * (p3.x - 2 * p2.x + p1.x),
    y: 6 * u * (p2.y - 2 * p1.y + p0.y) + 6 * t * (p3.y - 2 * p2.y + p1.y),
  };
  return (d.x * dd.y - d.y * dd.x) / Math.hypot(d.x, d.y) ** 3;
}

describe("simplify writes curves that fit", () => {
  it("replaces a smooth point beside a fractional apex without adding points", () => {
    const contour = {
      isClosed: true,
      points: [
        { x: 265, y: 106 },
        { x: 265, y: 370, smooth: true },
        { x: 265, y: 398, type: "cubic" },
        { x: 247, y: 414, type: "cubic" },
        { x: 236, y: 410, smooth: true },
        { x: 225, y: 407, type: "cubic" },
        { x: 215, y: 394, type: "cubic" },
        { x: 215, y: 370, smooth: true },
        { x: 215, y: 106 },
      ],
    };
    const result = simplifyLikeTheEditor(contour);
    expect(result.points.filter((point) => !point.type)).to.deep.equal([
      { x: 265, y: 106 },
      { x: 265, y: 370, smooth: true },
      { x: 240, y: 411, smooth: true },
      { x: 215, y: 370, smooth: true },
      { x: 215, y: 106 },
    ]);
    expect(result.points.length).to.equal(9);
    expect(result.points[3].y).to.equal(411);
    expect(result.points[5].y).to.equal(411);
  });

  it("adds no point beside a corner where the grid cannot hold the extremum", () => {
    const result = simplifyLikeTheEditor(wContour());
    expect(result.points[1]).to.deep.include({ x: 313, y: 333 });
    expect(result.points[2].type).to.equal("cubic");
    expect(result.points[3].type).to.equal("cubic");
    expect(result.points[4].y).to.be.above(450);
    expect(result.points.at(-1).type).to.equal("cubic");
    expect(result.points.at(-2).type).to.equal("cubic");
    expect(result.points.at(-3).y).to.be.above(400);
  });

  it("leaves no smooth joint bent the other way or broken", () => {
    const original = wContour();
    const result = simplifyLikeTheEditor(original);
    expect(result.points.length).to.be.below(original.points.length);
    const smoothSteps = (contour) => {
      const pieces = contourToCubicPieces(contour);
      const steps = [];
      for (const [i, piece] of pieces.entries()) {
        const next = pieces[(i + 1) % pieces.length];
        if (
          piece.kind !== "cubic" ||
          next.kind !== "cubic" ||
          !contour.points[piece.endPointIndex].smooth
        ) {
          continue;
        }
        const arriving = curvatureAt(piece.points, 1);
        const leaving = curvatureAt(next.points, 0);
        expect(Math.sign(arriving)).to.equal(Math.sign(leaving));
        steps.push(
          Math.abs(arriving - leaving) / Math.max(Math.abs(arriving), Math.abs(leaving))
        );
      }
      return steps;
    };
    expect(Math.max(...smoothSteps(result))).to.be.at.most(
      Math.max(...smoothSteps(original)) + 0.2
    );
  });

  it("still puts a point on an apex a few units above a far end", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 399, y: 338 },
        { x: 360, y: 432, type: "cubic" },
        { x: 260, y: 458, type: "cubic" },
        { x: 193, y: 445 },
      ],
    };
    const analysis = classifySimplifyContour(contour, { tolerance: 1 });
    expect(analysis.pieces.length).to.equal(2);
    const [inserted] = [...analysis.sourcePointMap.values()];
    expect(inserted.point).to.deep.include({ x: 227, y: 448 });
    expect(analysis.pieces[0].points[2].y).to.equal(448);
    expect(analysis.pieces[1].points[1].y).to.equal(448);
  });
});

describe("simplify places a point at an inflection only where an S does not fit", function () {
  this.timeout(30000);
  const cacuteContour = () => ({
    isClosed: false,
    points: [
      { x: 47, y: 357 },
      { x: -24, y: 287, type: "cubic" },
      { x: -156, y: 351, type: "cubic" },
      { x: -106, y: 471, smooth: true },
      { x: -79, y: 537, type: "cubic" },
      { x: -7, y: 595, type: "cubic" },
      { x: 81, y: 565, smooth: true },
      { x: 193, y: 527, type: "cubic" },
      { x: 163, y: 471, type: "cubic" },
      { x: 253, y: 471, smooth: true },
      { x: 350, y: 471, type: "cubic" },
      { x: 301, y: 541, type: "cubic" },
      { x: 385, y: 565, smooth: true },
      { x: 470, y: 589, type: "cubic" },
      { x: 533, y: 423, type: "cubic" },
      { x: 648, y: 520 },
    ],
  });
  const onCurves = (contour) => contour.points.filter((p) => !p.type);
  const hasPointNear = (points, x, y, reach = 1.5) =>
    points.some((p) => Math.hypot(p.x - x, p.y - y) <= reach);

  it("cuts a segment at an extremum that only fits beside its other extremum", () => {
    const analysis = classifySimplifyContour(cacuteContour(), { tolerance: 1 });
    const inserted = [...analysis.sourcePointMap.values()].map((entry) => entry.point);
    expect(hasPointNear(inserted, 402.3, 567.4)).to.equal(true);
  });

  it("merges from an inflection on whole units", () => {
    const result = simplifyContourCompatible([cacuteContour()], { tolerance: 1 })[0];
    const points = onCurves(result);
    expect(hasPointNear(points, 385, 565, 0)).to.equal(false);
    expect(hasPointNear(points, 326.2, 513.6)).to.equal(true);
    expect(result.points.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)))
      .to.be.true;
  });

  it("removes a drawn point between two extrema even past the tolerance", () => {
    const result = simplifyContourCompatible([cacuteContour()], { tolerance: 0.5 })[0];
    const points = onCurves(result);
    expect(hasPointNear(points, 81, 565, 0)).to.equal(false);
    expect(hasPointNear(points, 385, 565, 0)).to.equal(false);
  });

  it("replaces a mid-arc smooth point with the true inflection", () => {
    const result = simplifyLikeTheEditor(cacuteContour());
    const points = onCurves(result);
    expect(hasPointNear(points, 81, 565, 0)).to.equal(false);
    expect(hasPointNear(points, 385, 565, 0)).to.equal(false);
    expect(hasPointNear(points, 173, 506)).to.equal(true);
    expect(hasPointNear(points, 326.2, 513.6)).to.equal(true);
  });

  it("adds no point at an inflection one S-curve already holds", () => {
    const result = simplifyLikeTheEditor(cacuteContour());
    expect(hasPointNear(onCurves(result), 482.8, 530.4, 10)).to.equal(false);
    expect(onCurves(result).length).to.equal(9);
  });

  it("leaves a span untouched when even its halves do not fit", () => {
    const contour = {
      isClosed: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0, type: "cubic" },
        { x: 0, y: 100, type: "cubic" },
        { x: 100, y: 100 },
      ],
    };
    expect(simplifyContourCompatible([contour], { tolerance: 1 })).to.equal(null);
  });

  it("keeps a balanced segment only where it still fits the drawing", () => {
    const original = cacuteContour();
    const simplified = simplifyContourCompatible([original], { tolerance: 1 })[0];
    const balanced = {
      ...simplified,
      points: simplified.points.map((p) => ({ ...p })),
    };
    Object.assign(balanced.points[7], { x: 69, y: 573 });
    Object.assign(balanced.points[8], { x: 144, y: 537 });
    Object.assign(balanced.points[11], { x: balanced.points[11].x + 1 });
    const kept = keepBalancedWithinTolerance(original, simplified, balanced, 1);
    expect(kept.points[7]).to.deep.equal(simplified.points[7]);
    expect(kept.points[8]).to.deep.equal(simplified.points[8]);
    expect(kept.points[7]).to.not.deep.equal(balanced.points[7]);
    expect(kept.points[8]).to.not.deep.equal(balanced.points[8]);
    expect(kept.points[11].x).to.equal(simplified.points[11].x + 1);
  });

  it("measures against a contour that has quadratic segments", () => {
    const original = {
      isClosed: true,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 55, type: "cubic" },
        { x: 45, y: 100, type: "cubic" },
        { x: 100, y: 100, smooth: true },
        { x: 155, y: 100, type: "cubic" },
        { x: 200, y: 55, type: "cubic" },
        { x: 200, y: 0 },
        { x: 100, y: -100, type: "quad" },
      ],
    };
    expect(() =>
      keepBalancedWithinTolerance(original, original, original, 1)
    ).to.not.throw();
  });
});
