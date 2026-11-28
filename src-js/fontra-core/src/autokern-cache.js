// Autokern cache and prefilter: pure data, no DOM. Functions return new data, except settlePairMeasurement.
// Envelope: { xMin, xMax, advance } in autokern-engine pixel space; xMin/xMax are ink extents in the glyph frame (advance box 0..advance).
// Cache entry: { left, right, value, junk, stale, override? }, keyed by pairKey(left, right), never by class.

// Skips pairs whose envelopes cannot touch at any kern in range. Right sits at left.advance + k, envelopes extend `bias` past the ink:
// kLow = left.xMin - right.xMax - left.advance - 2*bias, kHigh = left.xMax - right.xMin - left.advance + 2*bias.
export function pairEnvelopesCanTouch(left, right, bias, maxKernMagnitude) {
  const kLow = left.xMin - right.xMax - left.advance - 2 * bias;
  const kHigh = left.xMax - right.xMin - left.advance + 2 * bias;
  return kLow <= maxKernMagnitude && kHigh >= -maxKernMagnitude;
}

// A character no glyph name contains, so "ab"+"c" and "a"+"bc" differ.
const PAIR_KEY_SEPARATOR = "\u0000";

export function pairKey(left, right) {
  return `${left}${PAIR_KEY_SEPARATOR}${right}`;
}

export function createCache() {
  return new Map();
}

// Clears `stale`, keeps `junk`: a remeasure never un-junks a pair.
export function setPairValue(cache, left, right, value) {
  const result = new Map(cache);
  writePairValue(result, left, right, value);
  return result;
}

function writePairValue(cache, left, right, value) {
  const key = pairKey(left, right);
  const existing = cache.get(key);
  cache.set(key, {
    left,
    right,
    value,
    junk: existing ? existing.junk : false,
    stale: false,
    // Overrides are the designer's decision; a remeasure keeps them.
    override: existing ? !!existing.override : false,
  });
}

// Mutates `cache`: copying per pair is far too slow for a whole run. A null value drops the entry but keeps a junk mark.
export function settlePairMeasurement(cache, left, right, value) {
  if (value !== null && value !== undefined) {
    writePairValue(cache, left, right, value);
    return;
  }
  const key = pairKey(left, right);
  const existing = cache.get(key);
  if (existing?.junk) {
    cache.set(key, { ...existing, stale: false });
  } else {
    cache.delete(key);
  }
}

// Creates a value-0 entry if missing, so the mark is not lost.
export function markPairJunk(cache, left, right, junk = true) {
  const key = pairKey(left, right);
  const existing = cache.get(key);
  const result = new Map(cache);
  result.set(key, {
    left,
    right,
    value: existing ? existing.value : 0,
    junk,
    stale: existing ? existing.stale : false,
    override: existing ? !!existing.override : false,
  });
  return result;
}

export function markPairOverride(cache, left, right, override = true) {
  const key = pairKey(left, right);
  const existing = cache.get(key);
  const result = new Map(cache);
  result.set(key, {
    left,
    right,
    value: existing ? existing.value : 0,
    junk: existing ? existing.junk : false,
    stale: existing ? existing.stale : false,
    override,
  });
  return result;
}

export function medianOfValues(values) {
  if (!values.length) {
    return NaN;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  );
}

// Median of member values, excluding samples diverging by groupThreshold from the members (not from the stored class value).
// Falls back to the unfiltered median when every sample is excluded.
export function medianDroppingOutliers(samples, groupThreshold) {
  const inliers = samples.filter(
    (sample) => Math.abs(sample.divergence) < groupThreshold
  );
  const source = inliers.length ? inliers : samples;
  const sorted = source.map((sample) => sample.value).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(median);
}

// Glyphs whose geometry (layers, outline, components, advance, ribbon customData) a change touched. Returns sorted names.
export function glyphNamesWithGeometryChange(change) {
  const glyphNames = new Set();
  collectGeometryChangedGlyphNames(change, [], glyphNames);
  return [...glyphNames].sort();
}

function collectGeometryChangedGlyphNames(change, prefix, glyphNames) {
  if (!change) {
    return;
  }
  const path = prefix.concat(change.p || []);
  if (change.f) {
    if (path[0] !== "glyphs") {
      return;
    }
    if (path.length === 1) {
      // A whole glyph written at once counts as a geometry change.
      if (change.a?.length) {
        glyphNames.add(change.a[0]);
      }
      return;
    }
    // `layers` can sit at any position in the change path.
    if (path[2] === "layers" || (path.length === 2 && change.a?.[0] === "layers")) {
      glyphNames.add(path[1]);
    }
    return;
  }
  for (const childChange of change.c || []) {
    collectGeometryChangedGlyphNames(childChange, path, glyphNames);
  }
}

// Marks every row with glyphName on either side stale. Junk rows too: the flags are independent.
export function markGlyphStale(cache, glyphName) {
  const result = new Map(cache);
  for (const [key, entry] of cache) {
    if (entry.left === glyphName || entry.right === glyphName) {
      result.set(key, { ...entry, stale: true });
    }
  }
  return result;
}

// A pure spacing change shifts kerns by the same amount: gap = advance(left) + k + xMin(right) - xMax(left),
// so k' = k - (dAdvance(left) - dxMax(left) + dxMin(right)).

// Width, height, vertical position and coordinate count are unchanged by a pure spacing change.
// shortcut: a fingerprint, not a proof; use a coordinate checksum if a real font gives a false match.
export function glyphShapeUnchanged(before, after) {
  if (!before || !after) {
    return false;
  }
  return (
    before.numCoordinates === after.numCoordinates &&
    near(before.xMax - before.xMin, after.xMax - after.xMin) &&
    near(before.yMin, after.yMin) &&
    near(before.yMax, after.yMax)
  );
}

function near(a, b) {
  return Math.abs(a - b) < 0.001;
}

export function pairValueAfterMetricsChange(
  value,
  leftBefore,
  leftAfter,
  rightBefore,
  rightAfter
) {
  const leftRightSidebearing =
    leftAfter.advance - leftAfter.xMax - (leftBefore.advance - leftBefore.xMax);
  const rightLeftSidebearing = rightAfter.xMin - rightBefore.xMin;
  return Math.round(value - (leftRightSidebearing + rightLeftSidebearing));
}

export function recalculateMetricsOnly(cache, before, after) {
  const verdicts = new Map();
  const shapeKept = (glyphName) => {
    if (!verdicts.has(glyphName)) {
      verdicts.set(
        glyphName,
        glyphShapeUnchanged(before?.[glyphName], after?.[glyphName])
      );
    }
    return verdicts.get(glyphName);
  };

  const result = new Map(cache);
  let recalculated = 0;
  const remaining = new Set();
  for (const [key, entry] of cache) {
    const keptLeft = shapeKept(entry.left);
    const keptRight = shapeKept(entry.right);
    if (!keptLeft) {
      remaining.add(entry.left);
    }
    if (!keptRight) {
      remaining.add(entry.right);
    }
    if (!keptLeft || !keptRight || entry.junk) {
      continue;
    }
    const value = pairValueAfterMetricsChange(
      entry.value,
      before[entry.left],
      after[entry.left],
      before[entry.right],
      after[entry.right]
    );
    if (value === entry.value && !entry.stale) {
      continue;
    }
    result.set(key, { ...entry, value, stale: false });
    recalculated++;
  }
  return { cache: result, recalculated, remaining: [...remaining].sort() };
}

// Pairs to (re)measure, skipping junk. 'marked': stale entries. 'marked-and-new': plus candidates not yet cached. 'everything': all entries plus candidates.
export function pairsForRerun(cache, mode, candidatePairsList = null) {
  if (mode === "marked") {
    const result = [];
    for (const entry of cache.values()) {
      if (entry.junk) continue;
      if (entry.stale) {
        result.push({ left: entry.left, right: entry.right });
      }
    }
    return result;
  }

  if (mode === "marked-and-new") {
    const result = [];
    const seen = new Set();
    for (const entry of cache.values()) {
      if (entry.junk) continue;
      if (entry.stale) {
        seen.add(pairKey(entry.left, entry.right));
        result.push({ left: entry.left, right: entry.right });
      }
    }
    if (candidatePairsList) {
      for (const { left, right } of candidatePairsList) {
        const key = pairKey(left, right);
        if (seen.has(key) || cache.has(key)) continue;
        seen.add(key);
        result.push({ left, right });
      }
    }
    return result;
  }

  if (mode === "everything") {
    const seen = new Set();
    const result = [];
    for (const entry of cache.values()) {
      if (entry.junk) continue;
      seen.add(pairKey(entry.left, entry.right));
      result.push({ left: entry.left, right: entry.right });
    }
    if (candidatePairsList) {
      for (const { left, right } of candidatePairsList) {
        const key = pairKey(left, right);
        if (seen.has(key)) continue;
        const existing = cache.get(key);
        if (existing && existing.junk) continue;
        seen.add(key);
        result.push({ left, right });
      }
    }
    return result;
  }

  throw new Error(`pairsForRerun: unknown mode "${mode}"`);
}

export function glyphNamesNotInCache(cache, glyphNames) {
  const seen = new Set();
  for (const entry of cache.values()) {
    seen.add(entry.left);
    seen.add(entry.right);
  }
  return glyphNames.filter((name) => !seen.has(name)).sort();
}

// canTouchFn is injected, so no raster is needed. Self-pairs ("oo") are kept.
export function candidatePairs(glyphNames, excludedGlyphNames, canTouchFn) {
  const excluded = new Set(excludedGlyphNames);
  const included = glyphNames.filter((name) => !excluded.has(name));
  const result = [];
  for (const left of included) {
    for (const right of included) {
      if (canTouchFn(left, right)) {
        result.push({ left, right });
      }
    }
  }
  return result;
}

export function pruneMissingGlyphs(cache, glyphNames) {
  const present = new Set(glyphNames);
  let result = null;
  for (const [key, entry] of cache) {
    if (present.has(entry.left) && present.has(entry.right)) {
      continue;
    }
    result ??= new Map(cache);
    result.delete(key);
  }
  return result ?? cache;
}
