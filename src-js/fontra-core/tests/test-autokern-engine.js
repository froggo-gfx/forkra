import {
  applyStrength,
  AutokernEngine,
  calibrateBand,
  distanceFieldEnvelope,
  gaussianKernel1D,
  gaussianKernelWidth,
  gaussianKernelWidthFromBias,
  kernPixelsToUnits,
  measureOverlap,
  overlapRaster,
  reduceMax,
  reduceSumOfSquares,
  searchKern,
  separableGaussianBlur,
  squaredDistanceTransform2D,
} from "@fontra/core/autokern-engine.js";
import { expect } from "chai";

describe("squaredDistanceTransform2D (Felzenszwalb-Huttenlocher)", () => {
  it("gives known squared distances outward from a single dot", () => {
    const width = 5;
    const height = 5;
    const f = new Float64Array(width * height).fill(Infinity);
    f[2 * width + 2] = 0;
    const d = squaredDistanceTransform2D(f, width, height);
    expect(d[0 * width + 0]).to.be.closeTo(8, 1e-9);
    expect(d[2 * width + 2]).to.equal(0);
    expect(d[2 * width + 0]).to.be.closeTo(4, 1e-9);
    expect(d[0 * width + 2]).to.be.closeTo(4, 1e-9);
  });

  it("gives known squared distances outward from a horizontal bar", () => {
    const width = 5;
    const height = 5;
    const f = new Float64Array(width * height).fill(Infinity);
    for (let x = 0; x < width; x++) {
      f[2 * width + x] = 0;
    }
    const d = squaredDistanceTransform2D(f, width, height);
    expect(d[0 * width + 2]).to.be.closeTo(4, 1e-9);
    expect(d[1 * width + 2]).to.be.closeTo(1, 1e-9);
    expect(d[2 * width + 2]).to.equal(0);
    expect(d[4 * width + 2]).to.be.closeTo(4, 1e-9);
  });
});

describe("distanceFieldEnvelope", () => {
  const width = 9;
  const height = 1;
  const bias = 4;

  it("is full intensity (1) deep inside the glyph", () => {
    const coverage = new Float64Array([1, 1, 1, 1, 0.5, 0, 0, 0, 0]);
    const env = distanceFieldEnvelope(coverage, width, height, bias);
    expect(env[0]).to.equal(1);
    expect(env[3]).to.equal(1);
  });

  it("is exactly half intensity right at the edge (distance 0)", () => {
    const coverage = new Float64Array([1, 1, 1, 1, 0.5, 0, 0, 0, 0]);
    const env = distanceFieldEnvelope(coverage, width, height, bias);
    expect(env[4]).to.be.closeTo(0.5, 1e-9);
  });

  it("reaches zero at the bias distance from the edge", () => {
    const coverage = new Float64Array([1, 1, 1, 1, 0.5, 0, 0, 0, 0]);
    const env = distanceFieldEnvelope(coverage, width, height, bias);
    expect(env[4 + bias]).to.be.closeTo(0, 1e-9);
  });

  it("folds the sub-pixel seed in: a less-covered edge pixel starts lower", () => {
    const halfCovered = new Float64Array([1, 1, 1, 1, 0.5, 0, 0, 0, 0]);
    const lessCovered = new Float64Array([1, 1, 1, 1, 0.3, 0, 0, 0, 0]);
    const envHalf = distanceFieldEnvelope(halfCovered, width, height, bias);
    const envLess = distanceFieldEnvelope(lessCovered, width, height, bias);
    expect(envLess[4]).to.be.lessThan(envHalf[4]);
    expect(envHalf[4]).to.be.closeTo(0.5, 1e-9);
  });

  it("never goes negative", () => {
    const coverage = new Float64Array([1, 1, 1, 1, 0.5, 0, 0, 0, 0]);
    const env = distanceFieldEnvelope(coverage, width, height, bias);
    for (const v of env) {
      expect(v).to.be.at.least(0);
    }
  });
});

describe("gaussian kernel", () => {
  it("gaussianKernelWidth mirrors halfkern's round(0.2*renderSize), forced odd", () => {
    expect(gaussianKernelWidth(100)).to.equal(21); // round(20) is even -> +1
    expect(gaussianKernelWidth(105)).to.equal(21); // round(21) already odd
  });

  it("gaussianKernelWidthFromBias is the exact inverse of floor(width/2)", () => {
    expect(gaussianKernelWidthFromBias(4)).to.equal(9);
    expect(Math.floor(gaussianKernelWidthFromBias(4) / 2)).to.equal(4);
    expect(gaussianKernelWidthFromBias(10)).to.equal(21);
    expect(gaussianKernelWidthFromBias(10) % 2).to.equal(1);
  });

  it("gaussianKernel1D sums to 1 and is symmetric", () => {
    const width = gaussianKernelWidth(100);
    const kernel = gaussianKernel1D(width);
    let sum = 0;
    for (const v of kernel) sum += v;
    expect(sum).to.be.closeTo(1, 1e-9);
    for (let i = 0; i < width; i++) {
      expect(kernel[i]).to.be.closeTo(kernel[width - 1 - i], 1e-12);
    }
  });
});

describe("separableGaussianBlur", () => {
  it("blurs an impulse into the outer product of the 1D kernel with itself", () => {
    const width = 5;
    const height = 5;
    const kernel = gaussianKernel1D(3);
    const data = new Float64Array(width * height);
    data[2 * width + 2] = 1;
    const blurred = separableGaussianBlur(data, width, height, kernel);
    const mid = 1;
    expect(blurred[2 * width + 2]).to.be.closeTo(kernel[mid] * kernel[mid], 1e-9);
    expect(blurred[2 * width + 3]).to.be.closeTo(kernel[mid] * kernel[2], 1e-9);
    expect(blurred[3 * width + 2]).to.be.closeTo(kernel[2] * kernel[mid], 1e-9);
  });
});

function makeRaster(data, width, height, originX, originY, advance) {
  return { data: new Float64Array(data), width, height, originX, originY, advance };
}

describe("overlapRaster + reductions", () => {
  it("computes the per-pixel product raster at the halfkern placement formula", () => {
    const left = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    const right = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    // kern=0 -> l_offset = -(2+0)+0-0 = -2 -> width = max(0,min(2-2,2)) = 0
    const disjoint = overlapRaster(left, right, 0);
    expect(disjoint.width).to.equal(0);

    // kern=-2 -> l_offset = -(2+0)+0-(-2) = 0 -> width = max(0,min(2+0,2))=2 (full overlap)
    const full = overlapRaster(left, right, -2);
    expect(full.width).to.equal(2);
    expect(Array.from(full.data)).to.deep.equal([1, 1, 1, 1]);
  });

  it("reduceSumOfSquares sums squared products; reduceMax takes the largest", () => {
    const data = new Float64Array([0.5, 0.5, 1, 0]);
    expect(reduceSumOfSquares(data)).to.be.closeTo(0.25 + 0.25 + 1 + 0, 1e-9);
    expect(reduceMax(data)).to.be.closeTo(1, 1e-9);
  });

  it("measureOverlap equals reducing overlapRaster at fractional offsets", () => {
    const raster = (width, advance, originX, seed) => ({
      data: Float64Array.from({ length: width * 6 }, (_, i) =>
        (i * seed) % 5 === 0 ? 0 : ((i * seed) % 7) / 7
      ),
      width,
      height: 6,
      originX,
      advance,
    });
    const left = raster(9, 5.4, 2, 3);
    const right = raster(7, 6.2, 1, 11);
    for (let kern = -12; kern <= 12; kern += 0.5) {
      const overlap = overlapRaster(left, right, kern).data;
      expect(measureOverlap(left, right, kern, "sum")).to.equal(
        overlap.reduce((sum, value) => sum + value * value, 0)
      );
      expect(measureOverlap(left, right, kern, "max")).to.equal(
        overlap.reduce((max, value) => Math.max(max, value * value), 0)
      );
    }
  });

  it("measureOverlap on disjoint rasters is 0 for both reductions", () => {
    const left = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    const right = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    expect(measureOverlap(left, right, 0, "sum")).to.equal(0);
    expect(measureOverlap(left, right, 0, "max")).to.equal(0);
  });

  it("measureOverlap on fully overlapping identical rasters is positive", () => {
    const left = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    const right = makeRaster([1, 1, 1, 1], 2, 2, 0, 0, 2);
    expect(measureOverlap(left, right, -2, "sum")).to.be.closeTo(4, 1e-9);
    expect(measureOverlap(left, right, -2, "max")).to.be.closeTo(1, 1e-9);
  });
});

describe("calibrateBand", () => {
  it("settles immediately when the three control measurements already agree", () => {
    const measureFn = (bias) => [10, 11, 12];
    const result = calibrateBand(measureFn, 4, 100);
    expect(result.bias).to.equal(4);
    expect(result.widened).to.equal(false);
    expect(result.band).to.deep.equal({ min: 10, max: 12 });
  });

  it("widens the bias when the three control measurements disagree, then settles", () => {
    const measureFn = (bias) => (bias === 4 ? [1, 1, 100] : [40, 41, 42]);
    const result = calibrateBand(measureFn, 4, 100);
    expect(result.bias).to.equal(6);
    expect(result.widened).to.equal(true);
    expect(result.band).to.deep.equal({ min: 40, max: 42 });
  });

  it("finishes unsettled at the first overlapping bias when they never agree", () => {
    const measureFn = (bias) => (bias < 8 ? [0, 0, 0] : [1, 1, 100]);
    const result = calibrateBand(measureFn, 4, 100);
    expect(result.settled).to.equal(false);
    expect(result.bias).to.equal(8);
    expect(result.band).to.deep.equal({ min: 1, max: 100 });
  });

  it("widens past all-zero measurements instead of settling on them", () => {
    const measureFn = (bias) => (bias < 8 ? [0, 0, 0] : [5, 6, 7]);
    const result = calibrateBand(measureFn, 4, 100);
    expect(result.settled).to.equal(true);
    expect(result.bias).to.equal(8);
  });

  it("finishes unsettled when nothing ever overlaps", () => {
    const result = calibrateBand(() => [0, 0, 0], 199, 100);
    expect(result.settled).to.equal(false);
    expect(result.band).to.deep.equal({ min: 0, max: 0 });
  });

  it("settles (does not widen) when the smallest is EXACTLY half the largest", () => {
    const measureFn = (bias) => [5, 8, 10];
    const result = calibrateBand(measureFn, 4, 100);
    expect(result.bias).to.equal(4);
    expect(result.widened).to.equal(false);
  });
});

describe("searchKern", () => {
  it("returns 0 directly when kern=0 is already inside the band", () => {
    const measureFn = (kern) => 5;
    expect(searchKern(measureFn, { min: 4, max: 6 }, 8)).to.equal(0);
  });

  it("steps negative and interpolates when starting below the band", () => {
    const measureFn = (kern) => -kern;
    // s(-3) = 3 < 3.5 <= s(-4) = 4, so t = 0.5 and kern = -3.5
    const result = searchKern(measureFn, { min: 3.5, max: 100 }, 8);
    expect(result).to.be.closeTo(-3.5, 1e-9);
  });

  it("steps positive and interpolates when starting above the band", () => {
    const measureFn = (kern) => 10 - kern;
    // s(3) = 7 > 6.5 >= s(4) = 6, so t = 0.5 and kern = 3.5
    const result = searchKern(measureFn, { min: -100, max: 6.5 }, 8);
    expect(result).to.be.closeTo(3.5, 1e-9);
  });

  it("returns null when the band is never reached within +/-2*bias", () => {
    const measureFn = (kern) => 0;
    expect(searchKern(measureFn, { min: 4, max: 6 }, 2)).to.equal(null);
  });

  it("two identical measure functions land on the exact same kern (no off-by-step)", () => {
    const measureFnA = (kern) => -kern;
    const measureFnB = (kern) => -kern;
    const a = searchKern(measureFnA, { min: 3.5, max: 100 }, 8);
    const b = searchKern(measureFnB, { min: 3.5, max: 100 }, 8);
    expect(a).to.equal(b);
  });
});

describe("pixel -> units conversion and strength", () => {
  it("kernPixelsToUnits scales by unitsPerEm/renderSize", () => {
    expect(kernPixelsToUnits(-5, 100, 1000)).to.be.closeTo(-50, 1e-9);
    expect(kernPixelsToUnits(5, 100, 1000)).to.be.closeTo(50, 1e-9);
  });

  it("applyStrength is a single multiplier applied to either sign", () => {
    expect(applyStrength(-50, 0.5)).to.be.closeTo(-25, 1e-9);
    expect(applyStrength(50, 0.5)).to.be.closeTo(25, 1e-9);
    expect(applyStrength(-50, 1)).to.be.closeTo(-50, 1e-9);
  });
});

describe("AutokernEngine", () => {
  function paddedRectCoverage(shapeWidth, shapeHeight, bias, advance) {
    const width = shapeWidth + 2 * bias;
    const height = shapeHeight + 2 * bias;
    const data = new Float64Array(width * height);
    for (let y = bias; y < bias + shapeHeight; y++) {
      for (let x = bias; x < bias + shapeWidth; x++) {
        data[y * width + x] = 1;
      }
    }
    return { data, width, height, originX: bias, originY: bias, advance };
  }

  it("calibrates a band from control rasters and finds a kern for a pair", () => {
    const engine = new AutokernEngine({
      renderSize: 100,
      reach: 4,
      reduce: "sum",
      strength: 1,
      unitsPerEm: 1000,
    });

    const l = paddedRectCoverage(8, 8, 4, 8);
    const n = paddedRectCoverage(8, 8, 4, 8);
    const o = paddedRectCoverage(8, 8, 4, 8);
    const calibration = engine.calibrate([l, n, o]);
    expect(calibration.band.min).to.be.at.most(calibration.band.max);
    expect(calibration.band.max).to.be.greaterThan(0);

    const left = paddedRectCoverage(12, 8, engine.bias, 12);
    const right = paddedRectCoverage(12, 8, engine.bias, 12);
    const kern = engine.kernPair(left, right);
    expect(kern === null || typeof kern === "number").to.equal(true);
  });

  it("builds each glyph's envelope once, and again after calibration", () => {
    const engine = new AutokernEngine({
      renderSize: 100,
      reach: 4,
      reduce: "sum",
      strength: 1,
      unitsPerEm: 1000,
    });
    const control = paddedRectCoverage(8, 8, 4, 8);
    const left = paddedRectCoverage(12, 8, 4, 12);
    const right = paddedRectCoverage(10, 8, 4, 10);
    engine.calibrate([control, control, control]);

    let builds = 0;
    const buildEnvelope = engine.buildEnvelope.bind(engine);
    engine.buildEnvelope = (raster) => {
      builds++;
      return buildEnvelope(raster);
    };
    const first = engine.kernPair(left, right);
    expect(engine.kernPair(left, right)).to.equal(first);
    engine.kernPair(right, left);
    expect(builds).to.equal(2);

    engine.calibrate([control, control, control]);
    expect(engine.envelopes.size).to.equal(0);
  });

  it("gaussian envelope output changes when bias changes (coupled to calibration widening)", () => {
    const engine = new AutokernEngine({
      renderSize: 100,
      reach: 4,
      envelope: "gaussian",
      unitsPerEm: 1000,
    });
    const raster = paddedRectCoverage(8, 8, 16, 8);

    engine.bias = 4;
    const envA = Array.from(engine.buildEnvelope(raster).data);
    engine.bias = 10;
    const envB = Array.from(engine.buildEnvelope(raster).data);

    expect(envA).to.not.deep.equal(envB);
  });

  it("calibrates a band and finds a kern for a pair under envelope: gaussian", () => {
    const engine = new AutokernEngine({
      renderSize: 100,
      reach: 4,
      reduce: "sum",
      strength: 1,
      unitsPerEm: 1000,
      envelope: "gaussian",
    });

    const l = paddedRectCoverage(8, 8, 16, 8);
    const n = paddedRectCoverage(8, 8, 16, 8);
    const o = paddedRectCoverage(8, 8, 16, 8);
    const calibration = engine.calibrate([l, n, o]);
    expect(calibration.band.min).to.be.at.most(calibration.band.max);
    expect(calibration.band.max).to.be.greaterThan(0);

    const left = paddedRectCoverage(12, 8, engine.bias, 12);
    const right = paddedRectCoverage(12, 8, engine.bias, 12);
    const kern = engine.kernPair(left, right);
    expect(kern === null || typeof kern === "number").to.equal(true);
  });
});

describe("sweep: continuity and monotonicity of the search (spec section 8)", () => {
  function buildEnvelope(shapeWidth, shapeHeight, bias, advance) {
    const width = shapeWidth + 2 * bias;
    const height = shapeHeight + 2 * bias;
    const coverage = new Float64Array(width * height);
    for (let y = bias; y < bias + shapeHeight; y++) {
      for (let x = bias; x < bias + shapeWidth; x++) {
        coverage[y * width + x] = 1;
      }
    }
    const data = distanceFieldEnvelope(coverage, width, height, bias);
    return { data, width, height, originX: bias, originY: bias, advance };
  }

  it("raw overlap measure is monotone as kern walks across the search range", () => {
    const bias = 4;
    const left = buildEnvelope(12, 8, bias, 12);
    const right = buildEnvelope(12, 8, bias, 12);
    let prev = measureOverlap(left, right, -2 * bias, "sum");
    for (let kern = -2 * bias + 1; kern <= 2 * bias; kern++) {
      const s = measureOverlap(left, right, kern, "sum");
      expect(s).to.be.at.most(prev + 1e-9);
      prev = s;
    }
  });

  it("walking the left-glyph width in fine steps moves the returned kern smoothly", () => {
    const bias = 4;
    const control = buildEnvelope(8, 8, bias, 8);
    const s0 = measureOverlap(control, control, 0, "sum");
    const band = { min: s0 * 0.2, max: s0 * 0.6 };

    const right = buildEnvelope(12, 8, bias, 12);
    const kerns = [];
    for (let width = 8; width <= 20; width++) {
      const left = buildEnvelope(width, 8, bias, 12);
      const measureFn = (kern) => measureOverlap(left, right, kern, "sum");
      const kern = searchKern(measureFn, band, bias);
      kerns.push(kern);
    }
    let worstStep = 0;
    for (let i = 1; i < kerns.length; i++) {
      if (kerns[i] === null || kerns[i - 1] === null) continue;
      worstStep = Math.max(worstStep, Math.abs(kerns[i] - kerns[i - 1]));
    }
    // eslint-disable-next-line no-console
    console.log("sweep worst single-step kern movement:", worstStep);
    expect(worstStep).to.be.lessThan(2.5);
  });

  it("walking the envelope reach (bias) in fine steps moves the returned kern smoothly", () => {
    const kerns = [];
    for (let bias = 3; bias <= 8; bias++) {
      const control = buildEnvelope(8, 8, bias, 8);
      const s0 = measureOverlap(control, control, 0, "sum");
      const band = { min: s0 * 0.2, max: s0 * 0.6 };
      const l = buildEnvelope(12, 8, bias, 12);
      const r = buildEnvelope(14, 8, bias, 14);
      const measureFn = (kern) => measureOverlap(l, r, kern, "sum");
      kerns.push(searchKern(measureFn, band, bias));
    }
    let worstStep = 0;
    for (let i = 1; i < kerns.length; i++) {
      if (kerns[i] === null || kerns[i - 1] === null) continue;
      worstStep = Math.max(worstStep, Math.abs(kerns[i] - kerns[i - 1]));
    }
    console.log("sweep (bias) worst single-step kern movement:", worstStep);
    expect(worstStep).to.be.lessThan(3);
  });

  it("two geometrically identical rasters do not land a kern-step apart", () => {
    const bias = 4;
    const left = buildEnvelope(12, 8, bias, 12);
    const rightA = buildEnvelope(12, 8, bias, 12);
    const rightB = buildEnvelope(12, 8, bias, 12);
    const control = buildEnvelope(8, 8, bias, 8);
    const s0 = measureOverlap(control, control, 0, "sum");
    const band = { min: s0 * 0.2, max: s0 * 0.6 };
    const kernA = searchKern(
      (kern) => measureOverlap(left, rightA, kern, "sum"),
      band,
      bias
    );
    const kernB = searchKern(
      (kern) => measureOverlap(left, rightB, kern, "sum"),
      band,
      bias
    );
    expect(kernA).to.equal(kernB);
  });
});

describe("whole-number answers (issue 1)", () => {
  function paddedRectCoverage(shapeWidth, shapeHeight, bias, advance) {
    const width = shapeWidth + 2 * bias;
    const height = shapeHeight + 2 * bias;
    const data = new Float64Array(width * height);
    for (let y = bias; y < bias + shapeHeight; y++) {
      for (let x = bias; x < bias + shapeWidth; x++) {
        data[y * width + x] = 1;
      }
    }
    return { data, width, height, originX: bias, originY: bias, advance };
  }

  it("kernPair returns a whole number of font units at every strength", () => {
    for (const strength of [1, 0.5, 0.37, 1.618]) {
      const engine = new AutokernEngine({
        renderSize: 100,
        reach: 4,
        reduce: "sum",
        strength,
        unitsPerEm: 1000,
      });
      const control = paddedRectCoverage(8, 8, 4, 8);
      engine.calibrate([control, control, control]);
      const left = paddedRectCoverage(12, 8, engine.bias, 20);
      const right = paddedRectCoverage(9, 8, engine.bias, 14);
      const kern = engine.kernPair(left, right);
      expect(kern).to.not.equal(null);
      expect(kern).to.equal(Math.round(kern));
    }
  });
});
