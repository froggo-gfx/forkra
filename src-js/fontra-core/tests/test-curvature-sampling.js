import {
  adjustStepsForCurve,
  calculateSegmentBudget,
  computeSpeedPunkSamples,
  countCurveSegments,
  estimateCurveLength,
  softCeilingRatio,
} from "@fontra/core/curvature.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

describe("curvature sampling helpers", () => {
  it("calculateSegmentBudget divides budget across curves, respecting the minimum", () => {
    expect(calculateSegmentBudget(4, 1, 400, 5)).to.equal(100);
    expect(calculateSegmentBudget(1000, 1, 400, 5)).to.equal(5);
  });

  it("estimateCurveLength sums the control polygon (cubic and quadratic)", () => {
    expect(estimateCurveLength([0, 0], [0, 10], [10, 10], [10, 0])).to.equal(30);
    expect(estimateCurveLength([0, 0], [5, 10], [10, 0])).to.be.closeTo(22.3607, 1e-3);
  });

  it("adjustStepsForCurve scales by length ratio, clamped to maxAdjustment", () => {
    expect(adjustStepsForCurve(100, 30, 30)).to.equal(100);
    expect(adjustStepsForCurve(100, 60, 30, 2)).to.equal(200);
    expect(adjustStepsForCurve(100, 10, 30, 2)).to.equal(50);
    expect(adjustStepsForCurve(100, 30, 0)).to.equal(100);
  });

  it("countCurveSegments counts cubic and quadratic on/off-curve runs", () => {
    const empty = new VarPackedPath();
    expect(countCurveSegments(empty)).to.equal(0);

    const oneCubic = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 30, type: "cubic" },
          { x: 20, y: 30, type: "cubic" },
          { x: 30, y: 0 },
        ],
        isClosed: true,
      },
    ]);
    expect(countCurveSegments(oneCubic)).to.equal(1);
  });
});

describe("computeSpeedPunkSamples", () => {
  const cubicPath = VarPackedPath.fromUnpackedContours([
    {
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 100, type: "cubic" },
        { x: 100, y: 100, type: "cubic" },
        { x: 100, y: 0 },
      ],
      isClosed: true,
    },
  ]);

  it("returns drawable quads for a curved segment", () => {
    const quads = computeSpeedPunkSamples(cubicPath, {
      peakHeightGlyphUnits: 24,
      sharpness: 1,
      baseSegmentBudget: 40,
      minSegmentsPerCurve: 5,
      zoomFactor: 1,
    });
    expect(quads.length).to.be.greaterThan(0);
    for (const quad of quads) {
      expect(quad.points).to.have.lengthOf(4);
      for (const [x, y] of quad.points) {
        expect(Number.isFinite(x)).to.equal(true);
        expect(Number.isFinite(y)).to.equal(true);
      }
      expect(quad.color).to.match(/^rgba?\(/);
    }
  });

  it("scales comb height with peakHeightGlyphUnits", () => {
    const small = computeSpeedPunkSamples(cubicPath, {
      peakHeightGlyphUnits: 10,
      baseSegmentBudget: 40,
      zoomFactor: 1,
    });
    const big = computeSpeedPunkSamples(cubicPath, {
      peakHeightGlyphUnits: 100,
      baseSegmentBudget: 40,
      zoomFactor: 1,
    });
    const outsideGlyphBox = (quads) =>
      Math.max(
        ...quads.flatMap((q) =>
          q.points.map(([x, y]) => Math.max(0 - x, x - 100, 0 - y, y - 100, 0))
        )
      );
    expect(outsideGlyphBox(big)).to.be.greaterThan(outsideGlyphBox(small));
  });

  const ringOfRadius = (radius, pull = 1) => {
    const k = 0.5523 * radius;
    return VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: -radius, smooth: true },
          { x: k, y: -radius, type: "cubic" },
          { x: radius, y: -k, type: "cubic" },
          { x: radius, y: 0, smooth: true },
          { x: radius, y: k * pull, type: "cubic" },
          { x: k * pull, y: radius, type: "cubic" },
          { x: 0, y: radius, smooth: true },
          { x: -k, y: radius, type: "cubic" },
          { x: -radius, y: k, type: "cubic" },
          { x: -radius, y: 0, smooth: true },
          { x: -radius, y: -k, type: "cubic" },
          { x: -k, y: -radius, type: "cubic" },
        ],
        isClosed: true,
      },
    ]);
  };

  // A ring of `count` equal cubic arcs: each turns 360/count degrees at any radius.
  const ringInSegments = (count, radius = 100) => {
    const step = (2 * Math.PI) / count;
    const k = ((4 / 3) * Math.tan(step / 4)) / 1;
    const points = [];
    for (let i = 0; i < count; i++) {
      const a = i * step;
      const b = a + step;
      const at = (angle) => [radius * Math.cos(angle), radius * Math.sin(angle)];
      const tangent = (angle) => [
        -radius * Math.sin(angle) * k,
        radius * Math.cos(angle) * k,
      ];
      const [ax, ay] = at(a);
      const [atx, aty] = tangent(a);
      const [bx, by] = at(b);
      const [btx, bty] = tangent(b);
      points.push({ x: ax, y: ay, smooth: true });
      points.push({ x: ax + atx, y: ay + aty, type: "cubic" });
      points.push({ x: bx - btx, y: by - bty, type: "cubic" });
    }
    return VarPackedPath.fromUnpackedContours([{ points, isClosed: true }]);
  };

  const fringeHeights = (quads) =>
    quads.map((q) =>
      Math.hypot(q.points[3][0] - q.points[0][0], q.points[3][1] - q.points[0][1])
    );

  const HEIGHT = {
    peakHeightGlyphUnits: 24,
    referenceTurnDegrees: 90,
    sharpness: 1,
    baseSegmentBudget: 400,
    zoomFactor: 1,
  };

  it("draws the peak height on a circle drawn in quadrants", () => {
    for (const height of fringeHeights(
      computeSpeedPunkSamples(ringOfRadius(100), HEIGHT)
    )) {
      expect(height).to.be.closeTo(24, 24 * 0.03);
    }
  });

  it("shortens a fringe past the anchor and leaves the rest where it was", () => {
    const uncapped = fringeHeights(
      computeSpeedPunkSamples(ringInSegments(2), {
        ...HEIGHT,
        heightCeilingRatio: Infinity,
      })
    );
    const capped = fringeHeights(computeSpeedPunkSamples(ringInSegments(2), HEIGHT));
    expect(Math.max(...uncapped)).to.be.greaterThan(24);
    expect(capped).to.have.lengthOf(uncapped.length);
    for (let i = 0; i < capped.length; i++) {
      if (uncapped[i] > 24) {
        expect(capped[i]).to.be.lessThan(uncapped[i]);
        expect(capped[i]).to.be.greaterThan(24);
      } else {
        expect(capped[i]).to.be.closeTo(uncapped[i], 1e-9);
      }
      expect(capped[i]).to.be.at.most(48 + 1e-6);
    }
  });

  it("caps a near-cusp instead of spiking off the glyph", () => {
    const spike = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 0, type: "cubic" },
          { x: 60, y: 4, type: "cubic" },
          { x: 0, y: 4 },
        ],
        isClosed: true,
      },
    ]);
    const heights = fringeHeights(computeSpeedPunkSamples(spike, HEIGHT));
    expect(Math.max(...heights)).to.be.greaterThan(24);
    for (const height of heights) {
      expect(height).to.be.at.most(48 + 1e-6);
    }
  });

  it("draws the same fringe at every radius, because a circle is a circle", () => {
    const small = fringeHeights(computeSpeedPunkSamples(ringOfRadius(50), HEIGHT));
    const large = fringeHeights(computeSpeedPunkSamples(ringOfRadius(800), HEIGHT));
    expect(small).to.have.lengthOf(large.length);
    for (let i = 0; i < small.length; i++) {
      expect(large[i]).to.be.closeTo(small[i], 1e-6);
    }
  });

  it("leaves a segment's fringe alone beyond its immediate neighbours", () => {
    const oppositeQuadrant = (path) =>
      fringeHeights(
        computeSpeedPunkSamples(path, HEIGHT).filter(
          (q) => q.points[0][0] < -1e-9 && q.points[0][1] < -1e-9
        )
      );

    const asDrawn = oppositeQuadrant(ringOfRadius(100));
    const neighbourTightened = oppositeQuadrant(ringOfRadius(100, 0.5));

    expect(asDrawn.length).to.be.greaterThan(10);
    expect(neighbourTightened).to.have.lengthOf(asDrawn.length);
    for (let i = 0; i < asDrawn.length; i++) {
      expect(neighbourTightened[i]).to.be.closeTo(asDrawn[i], 1e-9);
    }
  });

  const STOPS = ["#8b939c", "#f29400", "#e3004f"];
  const channelsOf = (quads) =>
    quads.map((q) => q.color.match(/\d+/g).slice(0, 3).map(Number));
  const expectAllNear = (quads, hex) => {
    const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (const got of channelsOf(quads)) {
      for (let i = 0; i < 3; i++) {
        expect(got[i]).to.be.closeTo(want[i], 6);
      }
    }
  };

  const COLOUR_RAMP = {
    colorFlatTurnDegrees: 22.5,
    colorTightTurnDegrees: 360,
    colorStops: STOPS,
    baseSegmentBudget: 400,
    zoomFactor: 1,
  };

  const STOPS_RAMP = {
    ...COLOUR_RAMP,
    colorFlatTurnDegrees: 22.5,
    colorTightTurnDegrees: 90,
  };

  it("paints the colour stops at the named turns", () => {
    expectAllNear(computeSpeedPunkSamples(ringInSegments(16), STOPS_RAMP), STOPS[0]);
    expectAllNear(computeSpeedPunkSamples(ringInSegments(8), STOPS_RAMP), STOPS[1]);
    expectAllNear(computeSpeedPunkSamples(ringInSegments(4), STOPS_RAMP), STOPS[2]);
  });

  it("pins the colour past either end of the ramp", () => {
    expectAllNear(computeSpeedPunkSamples(ringInSegments(32), STOPS_RAMP), STOPS[0]);
    expectAllNear(
      computeSpeedPunkSamples(ringInSegments(4), {
        ...STOPS_RAMP,
        colorFlatTurnDegrees: 5,
        colorTightTurnDegrees: 20,
      }),
      STOPS[2]
    );
  });

  it("does not move the colour with the size of the drawing", () => {
    const small = channelsOf(computeSpeedPunkSamples(ringOfRadius(40), COLOUR_RAMP));
    const large = channelsOf(computeSpeedPunkSamples(ringOfRadius(900), COLOUR_RAMP));
    expect(large).to.deep.equal(small);
  });

  it("does not move the colour ramp when the height anchor changes", () => {
    const ring = ringOfRadius(200);
    const near = computeSpeedPunkSamples(ring, {
      ...COLOUR_RAMP,
      referenceTurnDegrees: 20,
    });
    const far = computeSpeedPunkSamples(ring, {
      ...COLOUR_RAMP,
      referenceTurnDegrees: 300,
    });
    expect(channelsOf(far)).to.deep.equal(channelsOf(near));
  });

  it("leaves a segment's colour alone beyond its immediate neighbours", () => {
    const options = COLOUR_RAMP;
    const untouchedQuadrant = (path) =>
      channelsOf(
        computeSpeedPunkSamples(path, options).filter(
          (q) => q.points[0][0] < -1e-9 && q.points[0][1] < -1e-9
        )
      );

    const asDrawn = untouchedQuadrant(ringOfRadius(100));
    const neighbourTightened = untouchedQuadrant(ringOfRadius(100, 0.5));

    expect(asDrawn.length).to.be.greaterThan(10);
    expect(neighbourTightened).to.deep.equal(asDrawn);
  });

  it("draws one height for one curvature across a smooth joint", () => {
    const twoCubics = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 60, type: "cubic" },
          { x: 60, y: 100, type: "cubic" },
          { x: 160, y: 100, smooth: true },
          { x: 200, y: 100, type: "cubic" },
          { x: 240, y: 93.6, type: "cubic" },
          { x: 250, y: 40 },
        ],
        isClosed: false,
      },
    ]);
    const quads = computeSpeedPunkSamples(twoCubics, {
      peakHeightGlyphUnits: 24,
      sharpness: 1,
      baseSegmentBudget: 40,
      minSegmentsPerCurve: 5,
      zoomFactor: 1,
    });

    const atJoint = (quad) =>
      quad.points.findIndex(([x, y]) => Math.abs(x - 160) < 1e-6 && y === 100);
    const heights = [];
    for (const quad of quads) {
      const onCurveIndex = atJoint(quad);
      if (onCurveIndex < 0 || onCurveIndex > 1) {
        continue;
      }
      const [x0, y0] = quad.points[onCurveIndex];
      const [x1, y1] = quad.points[3 - onCurveIndex];
      heights.push(Math.hypot(x1 - x0, y1 - y0));
    }

    expect(heights).to.have.lengthOf(2);
    expect(heights[0]).to.be.greaterThan(0);
    expect(heights[1]).to.be.closeTo(heights[0], 1e-9);
  });

  it("draws one colour for one curvature across a smooth joint", () => {
    const twoCubics = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 680, y: 410 },
          { x: 680, y: 579, type: "cubic" },
          { x: 526, y: 706, type: "cubic" },
          { x: 350, y: 706, smooth: true },
          { x: 159, y: 706, type: "cubic" },
          { x: 32, y: 556, type: "cubic" },
          { x: 32, y: 367 },
        ],
        isClosed: false,
      },
    ]);
    const quads = computeSpeedPunkSamples(twoCubics, {
      baseSegmentBudget: 40,
      minSegmentsPerCurve: 5,
      zoomFactor: 1,
    });

    const channels = quads
      .filter((quad) => {
        const index = quad.points.findIndex(
          ([x, y]) => Math.abs(x - 350) < 1e-6 && y === 706
        );
        return index === 0 || index === 1;
      })
      .map((quad) => quad.color.match(/\d+/g).slice(0, 3).map(Number));

    expect(channels).to.have.lengthOf(2);
    for (let i = 0; i < 3; i++) {
      expect(channels[1][i]).to.be.closeTo(channels[0][i], 4);
    }
  });

  it("returns an empty array for a path with no curves", () => {
    const lineOnly = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        isClosed: true,
      },
    ]);
    expect(computeSpeedPunkSamples(lineOnly, {})).to.deep.equal([]);
  });
});

describe("the soft ceiling on fringe height", () => {
  it("changes nothing at or below the anchor", () => {
    expect(softCeilingRatio(0, 2)).to.equal(0);
    expect(softCeilingRatio(0.5, 2)).to.equal(0.5);
    expect(softCeilingRatio(1, 2)).to.equal(1);
  });

  it("leaves the slope unbroken where it takes over", () => {
    const step = 1e-6;
    const slope = (softCeilingRatio(1 + step, 2) - softCeilingRatio(1, 2)) / step;
    expect(slope).to.be.closeTo(1, 1e-3);
  });

  it("rises for every rise in turn, so tighter always draws longer", () => {
    let previous = -Infinity;
    for (let ratio = 0; ratio <= 30; ratio += 0.05) {
      const height = softCeilingRatio(ratio, 2);
      expect(height).to.be.greaterThan(previous);
      previous = height;
    }
  });

  it("never passes the ceiling, however tight the turn", () => {
    expect(softCeilingRatio(30, 2)).to.be.lessThan(2);
    expect(softCeilingRatio(1e6, 2)).to.be.at.most(2);
    expect(softCeilingRatio(Infinity, 2)).to.be.at.most(2);
  });

  it("approaches the ceiling rather than stopping short of it", () => {
    expect(softCeilingRatio(12, 2)).to.be.greaterThan(1.99);
  });

  it("takes the ceiling it is given", () => {
    expect(softCeilingRatio(30, 3)).to.be.lessThan(3);
    expect(softCeilingRatio(30, 3)).to.be.greaterThan(2.99);
    expect(softCeilingRatio(5, 1.5)).to.be.lessThan(1.5);
  });

  it("is the identity where the ceiling is not above the anchor", () => {
    expect(softCeilingRatio(9, 1)).to.equal(9);
    expect(softCeilingRatio(9, 0)).to.equal(9);
  });
});
