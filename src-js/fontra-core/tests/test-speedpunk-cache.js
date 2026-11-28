import {
  cachedSpeedPunkSamples,
  computeSpeedPunkSamples,
  SpeedPunkSegmentCache,
  speedPunkFillContours,
  speedPunkFillGroups,
  speedPunkStepRung,
} from "@fontra/core/curvature.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

function quarterPath() {
  return VarPackedPath.fromUnpackedContours([
    {
      points: [
        { x: 0, y: 0 },
        { x: 55, y: 0, type: "cubic" },
        { x: 100, y: 45, type: "cubic" },
        { x: 100, y: 100 },
      ],
      isClosed: false,
    },
  ]);
}

describe("SpeedPunk step rungs", () => {
  it("rounds a step count up to the next rung, a square root of two apart", () => {
    expect(speedPunkStepRung(16)).to.equal(16);
    expect(speedPunkStepRung(17)).to.equal(23);
    expect(speedPunkStepRung(23)).to.equal(23);
    expect(speedPunkStepRung(24)).to.equal(32);
    expect(speedPunkStepRung(5)).to.equal(6);
  });
});

describe("cachedSpeedPunkSamples", () => {
  const params = { baseSegmentBudget: 600, minSegmentsPerCurve: 5 };

  it("hands back the same samples for zooms on one rung, without recomputing", () => {
    const owner = {};
    let built = 0;
    const makePath = () => {
      built++;
      return quarterPath();
    };
    // 600 * sqrt(1.0) = 600 and 600 * sqrt(1.1) = 630 steps: both on the 724 rung.
    const a = cachedSpeedPunkSamples(owner, makePath, { ...params, zoomFactor: 1 });
    const b = cachedSpeedPunkSamples(owner, makePath, { ...params, zoomFactor: 1.1 });
    expect(b).to.equal(a);
    expect(built).to.equal(1);
  });

  it("computes afresh on another rung, and for another owner", () => {
    const owner = {};
    const a = cachedSpeedPunkSamples(owner, quarterPath, { ...params, zoomFactor: 1 });
    const far = cachedSpeedPunkSamples(owner, quarterPath, {
      ...params,
      zoomFactor: 4,
    });
    expect(far).to.not.equal(a);
    const other = cachedSpeedPunkSamples({}, quarterPath, { ...params, zoomFactor: 1 });
    expect(other).to.not.equal(a);
  });

  it("holds the last comb while the zoom moves, across rungs", () => {
    const owner = {};
    let built = 0;
    const makePath = () => {
      built++;
      return quarterPath();
    };
    const a = cachedSpeedPunkSamples(owner, makePath, { ...params, zoomFactor: 1 });
    const held = cachedSpeedPunkSamples(
      owner,
      makePath,
      { ...params, zoomFactor: 16 },
      "",
      { holdRung: true }
    );
    expect(held).to.equal(a);
    expect(built).to.equal(1);
    const settled = cachedSpeedPunkSamples(owner, makePath, {
      ...params,
      zoomFactor: 16,
    });
    expect(settled).to.not.equal(a);
    expect(settled.length).to.be.above(a.length);
  });

  const scaled = (zoomFactor) => ({
    baseSegmentBudget: 600 / zoomFactor,
    minSegmentsPerCurve: 5 / zoomFactor,
    zoomFactor,
  });

  it("holds the comb while the zoom scales the layer's budget", () => {
    const owner = {};
    const a = cachedSpeedPunkSamples(owner, quarterPath, scaled(1));
    const held = cachedSpeedPunkSamples(owner, quarterPath, scaled(3), "", {
      holdRung: true,
    });
    expect(held).to.equal(a);
  });

  it("shares one comb between zooms on a rung when the zoom scales the budget", () => {
    const owner = {};
    // 600 / sqrt(1.0) = 600 and 600 / sqrt(1.1) = 572 steps: both on the 724 rung.
    const a = cachedSpeedPunkSamples(owner, quarterPath, scaled(1));
    const b = cachedSpeedPunkSamples(owner, quarterPath, scaled(1.1));
    expect(b).to.equal(a);
  });

  it("does not hold a comb drawn with other settings, or for another owner", () => {
    const owner = {};
    const a = cachedSpeedPunkSamples(owner, quarterPath, { ...params, zoomFactor: 1 });
    const otherSettings = cachedSpeedPunkSamples(
      owner,
      quarterPath,
      { ...params, zoomFactor: 16, sharpness: 2 },
      "",
      { holdRung: true }
    );
    expect(otherSettings).to.not.equal(a);
    const otherOwner = cachedSpeedPunkSamples(
      {},
      quarterPath,
      { ...params, zoomFactor: 16 },
      "",
      { holdRung: true }
    );
    expect(otherOwner.length).to.be.above(0);
  });

  it("draws the samples computeSpeedPunkSamples draws at the rung's step count", () => {
    const samples = cachedSpeedPunkSamples({}, quarterPath, {
      ...params,
      zoomFactor: 1,
    });
    const direct = computeSpeedPunkSamples(quarterPath(), {
      ...params,
      contourSegmentBudget: speedPunkStepRung(600),
    });
    expect(samples).to.deep.equal(direct);
  });
});

describe("SpeedPunk per-contour sampling", () => {
  it("adding another curved contour leaves an existing contour's comb untouched", () => {
    const quarter = quarterPath().unpackedContours()[0];
    const ring = {
      points: [
        { x: 300, y: 0 },
        { x: 355, y: 0, type: "cubic" },
        { x: 400, y: 45, type: "cubic" },
        { x: 400, y: 100 },
        { x: 400, y: 155, type: "cubic" },
        { x: 355, y: 200, type: "cubic" },
        { x: 300, y: 200 },
        { x: 245, y: 200, type: "cubic" },
        { x: 200, y: 155, type: "cubic" },
        { x: 200, y: 100 },
      ],
      isClosed: true,
    };
    const params = { contourSegmentBudget: 64, minSegmentsPerCurve: 5 };
    const alone = computeSpeedPunkSamples(
      VarPackedPath.fromUnpackedContours([quarter]),
      params
    );
    const withRing = computeSpeedPunkSamples(
      VarPackedPath.fromUnpackedContours([quarter, ring]),
      params
    );
    expect(withRing.slice(0, alone.length)).to.deep.equal(alone);
  });
});

function hexRing(pull = 0) {
  const points = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const b = ((i + 1) * Math.PI) / 3;
    const k = 0.36;
    const on = [100 * Math.cos(a), 100 * Math.sin(a)];
    points.push({ x: on[0], y: on[1] });
    points.push({
      x: on[0] - k * 100 * Math.sin(a) + (i === 0 ? pull : 0),
      y: on[1] + k * 100 * Math.cos(a),
      type: "cubic",
    });
    points.push({
      x: 100 * Math.cos(b) + k * 100 * Math.sin(b),
      y: 100 * Math.sin(b) - k * 100 * Math.cos(b),
      type: "cubic",
    });
  }
  return VarPackedPath.fromUnpackedContours([{ points, isClosed: true }]);
}

describe("SpeedPunk per-segment cache", () => {
  const params = { contourSegmentBudget: 64, minSegmentsPerCurve: 5 };

  it("draws exactly what an uncached computation draws", () => {
    const cache = new SpeedPunkSegmentCache();
    computeSpeedPunkSamples(hexRing(), params, cache);
    const cached = computeSpeedPunkSamples(hexRing(30), params, cache);
    expect(cached).to.deep.equal(computeSpeedPunkSamples(hexRing(30), params));
  });

  it("recomputes only the edited segment and the two beside it", () => {
    const cache = new SpeedPunkSegmentCache();
    computeSpeedPunkSamples(hexRing(), params, cache);
    expect(cache.misses).to.equal(6);
    computeSpeedPunkSamples(hexRing(30), params, cache);
    expect(cache.misses).to.equal(6 + 3);
  });

  it("recomputes nothing when nothing changed", () => {
    const cache = new SpeedPunkSegmentCache();
    computeSpeedPunkSamples(hexRing(), params, cache);
    computeSpeedPunkSamples(hexRing(), params, cache);
    expect(cache.misses).to.equal(6);
  });

  it("recomputes every segment when a comb setting changes", () => {
    const cache = new SpeedPunkSegmentCache();
    computeSpeedPunkSamples(hexRing(), params, cache);
    computeSpeedPunkSamples(hexRing(), { ...params, sharpness: 2 }, cache);
    expect(cache.misses).to.equal(12);
  });

  it("lets the oldest entries go past its limit", () => {
    const cache = new SpeedPunkSegmentCache(6);
    computeSpeedPunkSamples(hexRing(), params, cache);
    computeSpeedPunkSamples(hexRing(30), params, cache);
    computeSpeedPunkSamples(hexRing(), params, cache);
    expect(cache.misses).to.equal(6 + 3 + 3);
  });

  it("holds its quads under a budget, whatever the entry count", () => {
    const cache = new SpeedPunkSegmentCache(20000, 500);
    for (let i = 0; i < 50; i++) {
      computeSpeedPunkSamples(hexRing(i), params, cache);
    }
    expect(cache.quadCount).to.be.at.most(500);
    const counted = [...cache.entries.values()].reduce((n, q) => n + q.length, 0);
    expect(cache.quadCount).to.equal(counted);
  });

  it("keeps unchanged segments under the budget", () => {
    const cache = new SpeedPunkSegmentCache(20000, 500);
    computeSpeedPunkSamples(hexRing(), params, cache);
    const misses = cache.misses;
    computeSpeedPunkSamples(hexRing(), params, cache);
    expect(cache.misses).to.equal(misses);
  });
});

describe("speedPunkFillGroups", () => {
  it("puts every quad in the one group of its colour", () => {
    const quads = computeSpeedPunkSamples(hexRing(30), {
      contourSegmentBudget: 64,
      minSegmentsPerCurve: 5,
    });
    const groups = speedPunkFillGroups(quads);
    const colours = new Set(quads.map((q) => q.color));
    expect(groups.map((g) => g.color)).to.have.members([...colours]);
    expect(groups.flatMap((g) => g.quads)).to.have.members(quads);
  });

  it("takes the colours in steps, so a dense comb is a few fills", () => {
    const quads = computeSpeedPunkSamples(hexRing(30), {
      contourSegmentBudget: 4000,
      minSegmentsPerCurve: 5,
    });
    expect(quads.length).to.be.above(1000);
    expect(speedPunkFillGroups(quads).length).to.be.at.most(33);
  });
});

describe("speedPunkFillContours", () => {
  const quad = (points) => ({ points, color: "#f00" });

  it("removes shared interior edges without dropping boundary samples", () => {
    const quads = [
      quad([
        [0, 0],
        [1, 0],
        [1, 2],
        [0, 1],
      ]),
      quad([
        [1, 0],
        [2, 0],
        [2, 3],
        [1, 2],
      ]),
      quad([
        [2, 0],
        [3, 0],
        [3, 1],
        [2, 3],
      ]),
    ];
    expect([...speedPunkFillContours(quads)]).to.deep.equal([
      [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
        [3, 1],
        [2, 3],
        [1, 2],
        [0, 1],
      ],
    ]);
  });

  it("keeps disconnected strips separate, including joints with different normals", () => {
    const quads = [
      quad([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]),
      quad([
        [1, 0],
        [2, 0],
        [2, 2],
        [1, 2],
      ]),
      quad([
        [5, 0],
        [6, 0],
        [6, 1],
        [5, 1],
      ]),
    ];
    expect([...speedPunkFillContours(quads)]).to.deep.equal(quads.map((q) => q.points));
  });

  it("handles an empty comb", () => {
    expect([...speedPunkFillContours([])]).to.deep.equal([]);
  });

  it("preserves winding when a tight comb folds back across itself", () => {
    const quads = [
      quad([
        [0, 0],
        [2, 0],
        [1, 3],
        [0, 2],
      ]),
      quad([
        [2, 0],
        [3, 1],
        [0, 1],
        [1, 3],
      ]),
      quad([
        [3, 1],
        [3, 3],
        [1, 0],
        [0, 1],
      ]),
    ];
    const contours = [...speedPunkFillContours(quads)];
    const winding = (polygon, x, y) => {
      let result = 0;
      for (let i = 0; i < polygon.length; i++) {
        const [ax, ay] = polygon[i];
        const [bx, by] = polygon[(i + 1) % polygon.length];
        const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
        if (ay <= y && by > y && side > 0) result++;
        if (ay > y && by <= y && side < 0) result--;
      }
      return result;
    };
    for (let x = -0.13; x < 4; x += 0.25) {
      for (let y = -0.17; y < 4; y += 0.25) {
        expect(contours.reduce((n, p) => n + winding(p, x, y), 0)).to.equal(
          quads.reduce((n, q) => n + winding(q.points, x, y), 0)
        );
      }
    }
  });
});
