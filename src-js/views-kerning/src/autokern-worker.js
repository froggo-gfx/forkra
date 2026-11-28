"use strict";

// Runs the autokern measurement off the main thread; the main thread posts rasters as plain data.

import {
  candidatePairs,
  createCache,
  pairEnvelopesCanTouch,
  pairsForRerun,
  settlePairMeasurement,
} from "@fontra/core/autokern-cache.js";
import { AutokernEngine } from "@fontra/core/autokern-engine.js";

// The loop never yields; cancel terminates the worker.
onmessage = async (event) => {
  try {
    await runJob(event.data.job);
  } catch (error) {
    postMessage({ type: "error", error: error.toString() });
  }
};

// rasters and envelopes keyed by glyph name; existingCache as serialized Map entries; mode "everything" or "marked".
async function runJob(job) {
  const {
    source,
    renderSize,
    unitsPerEm,
    params,
    rasters,
    envelopes,
    controlGlyphNames,
    glyphNames,
    mode,
    existingCache,
  } = job;

  const engine = new AutokernEngine({
    renderSize,
    reach: params.reach,
    reduce: params.reduce,
    strength: params.strength,
    envelope: params.envelope,
    unitsPerEm,
  });

  const raster = (name) => reviveRaster(rasters[name]);

  const controlRasters = controlGlyphNames.map((name) => raster(name));
  const calibration = engine.calibrate(controlRasters);
  postMessage({ type: "calibration", source, calibration });

  const maxKernMagnitude = 2 * engine.bias;
  const canTouchFn = (left, right) =>
    pairEnvelopesCanTouch(
      envelopes[left],
      envelopes[right],
      engine.bias,
      maxKernMagnitude
    );
  const candidates = candidatePairs(glyphNames, [], canTouchFn);

  const cache = createCache();
  for (const [key, entry] of existingCache) {
    cache.set(key, entry);
  }

  const pairsToRun = pairsForRerun(cache, mode, candidates);
  const total = pairsToRun.length;

  for (let i = 0; i < total; i++) {
    const { left, right } = pairsToRun[i];
    const leftRaster = raster(left);
    const rightRaster = raster(right);
    // Settle every requested pair, even without a raster or kern.
    const value =
      leftRaster && rightRaster ? engine.kernPair(leftRaster, rightRaster) : null;
    settlePairMeasurement(cache, left, right, value);
    if (i % 1000 === 0 || i === total - 1) {
      postMessage({ type: "progress", source, done: i + 1, total });
    }
  }

  postMessage({
    type: "done",
    source,
    cache: [...cache.entries()],
    calibration,
  });
}

// Rebuild the typed array once, not per access in the hot loop.
const revived = new Map();
function reviveRaster(plain) {
  if (!plain) {
    return null;
  }
  if (revived.has(plain)) {
    return revived.get(plain);
  }
  const out = { ...plain, data: Float64Array.from(plain.data) };
  revived.set(plain, out);
  return out;
}
