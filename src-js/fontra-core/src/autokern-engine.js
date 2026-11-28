// Autokern measurement: pure math on typed arrays. Raster: { data, width, height, originX, originY, advance }, row-major coverage 0..1. Follows halfkern's kern_pair.py.

// Felzenszwalb-Huttenlocher 1D distance transform. NO_VALUE stands in for Infinity, which would give NaN in Infinity - Infinity.
const NO_VALUE = 1e9;

function distanceTransform1D(f) {
  const n = f.length;
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
  return d;
}

export function squaredDistanceTransform2D(f, width, height) {
  const afterColumns = new Float64Array(width * height);
  const colBuf = new Float64Array(height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const v = f[y * width + x];
      colBuf[y] = v === Infinity ? NO_VALUE : v;
    }
    const dcol = distanceTransform1D(colBuf);
    for (let y = 0; y < height; y++) {
      afterColumns[y * width + x] = dcol[y];
    }
  }

  const out = new Float64Array(width * height);
  const rowBuf = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rowBuf[x] = afterColumns[y * width + x];
    }
    const drow = distanceTransform1D(rowBuf);
    for (let x = 0; x < width; x++) {
      out[y * width + x] = drow[x];
    }
  }
  return out;
}

// Full inside; outside it ramps from 0.5 at the edge to 0 at `bias` px. Boundary pixels are seeded with sub-pixel distance.
export function distanceFieldEnvelope(coverage, width, height, bias) {
  const n = width * height;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    inside[i] = coverage[i] > 0.5 ? 1 : 0;
  }

  const f = new Float64Array(n).fill(Infinity);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (inside[idx]) continue;
      let isBoundary = false;
      if (x > 0 && inside[idx - 1]) isBoundary = true;
      if (x < width - 1 && inside[idx + 1]) isBoundary = true;
      if (y > 0 && inside[idx - width]) isBoundary = true;
      if (y < height - 1 && inside[idx + width]) isBoundary = true;
      if (isBoundary) {
        const seed = 0.5 - coverage[idx];
        f[idx] = seed * seed;
      }
    }
  }

  const dist2 = squaredDistanceTransform2D(f, width, height);
  const envelope = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (inside[i]) {
      envelope[i] = 1;
    } else {
      const d = Math.sqrt(dist2[i]);
      envelope[i] = Math.max(0, 0.5 - (0.5 / bias) * d);
    }
  }
  return envelope;
}

function gaussian(x, a, b, c) {
  return a * Math.exp(-((x - b) ** 2) / (2 * c * c));
}

// round(0.2 * renderSize), forced odd. The working width comes from the calibrated bias.
export function gaussianKernelWidth(renderSize) {
  let width = Math.round(0.2 * renderSize);
  if (width % 2 === 0) width += 1;
  return width;
}

export function gaussianKernelWidthFromBias(bias) {
  return 2 * bias + 1;
}

// halfkern's kernel(width): gaussian(x, 1, width//2, width/4) for x in 0..width, normalized.
export function gaussianKernel1D(width) {
  const mean = Math.floor(width / 2);
  const sigma = width / 4;
  const kernel = new Float64Array(width);
  let sum = 0;
  for (let x = 0; x < width; x++) {
    kernel[x] = gaussian(x, 1, mean, sigma);
    sum += kernel[x];
  }
  for (let x = 0; x < width; x++) {
    kernel[x] /= sum;
  }
  return kernel;
}

function convolve1DSameZeroPad(values, n, kernel) {
  const kw = kernel.length;
  const half = Math.floor(kw / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k < kw; k++) {
      const j = i + k - half;
      if (j >= 0 && j < n) {
        acc += values[j] * kernel[k];
      }
    }
    out[i] = acc;
  }
  return out;
}

export function separableGaussianBlur(data, width, height, kernel) {
  const afterRows = new Float64Array(width * height);
  const rowBuf = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rowBuf[x] = data[y * width + x];
    }
    const blurred = convolve1DSameZeroPad(rowBuf, width, kernel);
    for (let x = 0; x < width; x++) {
      afterRows[y * width + x] = blurred[x];
    }
  }

  const out = new Float64Array(width * height);
  const colBuf = new Float64Array(height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      colBuf[y] = afterRows[y * width + x];
    }
    const blurred = convolve1DSameZeroPad(colBuf, height, kernel);
    for (let y = 0; y < height; y++) {
      out[y * width + x] = blurred[y];
    }
  }
  return out;
}

// halfkern overlap(): `l` placed at l_offset, multiplied into `r` per pixel.
export function overlapRaster(left, right, kern) {
  if (left.height !== right.height) {
    throw new Error("overlapRaster: left and right rasters must have equal height");
  }
  const height = left.height;
  const lOffset = -(left.advance + left.originX) + right.originX - kern;
  const width = Math.max(0, Math.min(left.width + lOffset, right.width));
  const widthInt = Math.max(0, Math.floor(width));
  const data = new Float64Array(widthInt * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < widthInt; x++) {
      const rVal = right.data[y * right.width + x];
      const lx = x - lOffset;
      let lVal = 0;
      if (lx >= 0 && lx < left.width) {
        lVal = left.data[y * left.width + Math.round(lx)];
      }
      data[y * widthInt + x] = rVal * lVal;
    }
  }
  return { data, width: widthInt, height };
}

export function reduceSumOfSquares(data) {
  let s = 0;
  for (let i = 0; i < data.length; i++) {
    s += data[i] * data[i];
  }
  return s;
}

export function reduceMax(data) {
  let m = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] * data[i];
    if (v > m) m = v;
  }
  return m;
}

// overlapRaster reduced without allocating: this runs many times per pair.
export function measureOverlap(left, right, kern, reduce = "sum") {
  if (left.height !== right.height) {
    throw new Error("measureOverlap: left and right rasters must have equal height");
  }
  const { height, data: leftData, width: leftWidth } = left;
  const { data: rightData, width: rightWidth } = right;
  const lOffset = -(left.advance + left.originX) + right.originX - kern;
  const width = Math.floor(Math.min(leftWidth + lOffset, rightWidth));
  let sum = 0;
  let max = 0;
  for (let y = 0; y < height; y++) {
    const leftRow = y * leftWidth;
    const rightRow = y * rightWidth;
    for (let x = 0; x < width; x++) {
      const rVal = rightData[rightRow + x];
      const lx = x - lOffset;
      if (rVal === 0 || lx < 0 || lx >= leftWidth) {
        continue;
      }
      const value = rVal * leftData[leftRow + Math.round(lx)];
      const square = value * value;
      sum += square;
      if (square > max) max = square;
    }
  }
  return reduce === "max" ? max : sum;
}

// Widens bias by 2 while the three self-overlaps disagree or are all 0, up to 2 * renderSize.
// Without agreement it uses the first bias showing overlap, with `settled` false.
export function calibrateBand(measureFn, initialBias, renderSize) {
  let bias = initialBias;
  let widened = false;
  let fallback = null;
  for (;;) {
    const measurements = measureFn(bias);
    const min = Math.min(...measurements);
    const max = Math.max(...measurements);
    const result = { bias, measurements, widened, band: { min, max } };
    // All 0 says nothing about the font's spacing, so it never settles.
    if (max > 0 && min >= max / 2) {
      return { ...result, settled: true };
    }
    if (max > 0 && !fallback) {
      fallback = result;
    }
    widened = true;
    bias += 2;
    if (bias > 2 * renderSize) {
      return { ...(fallback ?? result), settled: false };
    }
  }
}

// Steps 1px from 0 until the measure enters the band, then interpolates. Null when not bracketed.
export function searchKern(measureFn, band, bias) {
  const s0 = measureFn(0);
  if (s0 >= band.min && s0 <= band.max) {
    return 0;
  }

  if (s0 < band.min) {
    let prevKern = 0;
    let prevS = s0;
    for (let kern = -1; kern >= -2 * bias; kern--) {
      const s = measureFn(kern);
      if (s >= band.min) {
        const t = (band.min - prevS) / (s - prevS);
        return prevKern + t * (kern - prevKern);
      }
      prevKern = kern;
      prevS = s;
    }
    return null;
  }

  let prevKern = 0;
  let prevS = s0;
  for (let kern = 1; kern <= 2 * bias; kern++) {
    const s = measureFn(kern);
    if (s <= band.max) {
      const t = (band.max - prevS) / (s - prevS);
      return prevKern + t * (kern - prevKern);
    }
    prevKern = kern;
    prevS = s;
  }
  return null;
}

export function kernPixelsToUnits(kernPixels, renderSize, unitsPerEm) {
  return (kernPixels / renderSize) * unitsPerEm;
}

// Same multiplier for both signs (halfkern's asymmetric `half` is not used).
export function applyStrength(valueInUnits, strength) {
  return valueInUnits * strength;
}

export class AutokernEngine {
  constructor(params) {
    this.renderSize = params.renderSize;
    this.reach = params.reach;
    this.bias = params.reach;
    this.reduce = params.reduce || "sum";
    this.strength = params.strength ?? 1;
    this.unitsPerEm = params.unitsPerEm;
    this.envelopeType = params.envelope || "distanceField";
    this.band = null;
    this.envelopes = new Map();
  }

  buildEnvelope(raster) {
    let data;
    if (this.envelopeType === "gaussian") {
      const width = gaussianKernelWidthFromBias(this.bias);
      const kernel = gaussianKernel1D(width);
      data = separableGaussianBlur(raster.data, raster.width, raster.height, kernel);
    } else {
      data = distanceFieldEnvelope(raster.data, raster.width, raster.height, this.bias);
    }
    return { ...raster, data };
  }

  measure(leftEnvelope, rightEnvelope, kern) {
    return measureOverlap(leftEnvelope, rightEnvelope, kern, this.reduce);
  }

  // Three raw, unblurred rasters, usually [l, n, o].
  calibrate(controlRasters) {
    const measureFn = (bias) => {
      this.bias = bias;
      return controlRasters.map((raster) => {
        const env = this.buildEnvelope(raster);
        return this.measure(env, env, 0);
      });
    };
    const result = calibrateBand(measureFn, this.reach, this.renderSize);
    this.bias = result.bias;
    this.band = result.band;
    this.envelopes.clear();
    return result;
  }

  // An envelope depends on the raster and the bias, and only calibrate() changes the bias during a run.
  cachedEnvelope(raster) {
    let envelope = this.envelopes.get(raster);
    if (!envelope) {
      envelope = this.buildEnvelope(raster);
      this.envelopes.set(raster, envelope);
    }
    return envelope;
  }

  kernPair(leftRaster, rightRaster) {
    if (!this.band) {
      throw new Error("AutokernEngine.kernPair: calibrate() must be called first");
    }
    const left = this.cachedEnvelope(leftRaster);
    const right = this.cachedEnvelope(rightRaster);
    const measureFn = (kern) => this.measure(left, right, kern);
    const kernPixels = searchKern(measureFn, this.band, this.bias);
    if (kernPixels === null) {
      return null;
    }
    const units = kernPixelsToUnits(kernPixels, this.renderSize, this.unitsPerEm);
    // The only place the answer becomes font units; everything downstream reads the rounded value.
    return Math.round(applyStrength(units, this.strength));
  }
}
