// Pure helpers for result rows: identity, display, provenance, filters.

import {
  getCodePointFromGlyphName,
  getGlyphInfoFromGlyphName,
} from "@fontra/core/glyph-data.js";
import {
  candidatePairs,
  pairEnvelopesCanTouch,
  pairKey,
  pairsForRerun,
} from "@fontra/core/autokern-cache.js";

// Identity includes the source and names as addressed; "@A" differs from the literal pair it may shadow.
export function rowId(sourceId, leftName, rightName) {
  return JSON.stringify([sourceId, leftName, rightName]);
}

// Stale suggestions show in red; `current` is never changed.
export function valuesForDisplay(current, proposed, stale) {
  const available = Number.isFinite(proposed);
  return {
    current,
    proposed: available ? proposed : null,
    delta: available ? proposed - current : null,
    stale: !!stale,
  };
}

// Via KerningController.getPairValues: a stored zero differs from no entry.
export function explicitPairExists(controller, leftName, rightName) {
  return controller.getPairValues(leftName, rightName) !== undefined;
}

// Delta bounds are inclusive; rows without a delta always pass. Only a grouped glyph's own pair row hides by default;
// class summaries, unique pairs and saved exceptions always show.
export function rowVisibleInDefault(row, exposedNames, showIndividualMembers) {
  if (row.kind !== "member-pair") {
    return true;
  }
  return (
    showIndividualMembers || exposedNames.has(row.left) || exposedNames.has(row.right)
  );
}

// Potential: members outside class tolerance (row.isCandidate). Tabs overlap.
export function rowVisibleInPotential(row) {
  return !!row.isCandidate;
}

// From the font's glyph map; null without a code point.
export function glyphMatchesCategory(glyphName, category, glyphMap) {
  const codePoints = glyphMap
    ? glyphMap[glyphName] || []
    : [getCodePointFromGlyphName(glyphName)].filter((cp) => cp != null);
  if (category === "non-unicode") return !codePoints.length;
  if (glyphMap) {
    const expressions = {
      uppercase: /\p{Lu}/u,
      lowercase: /\p{Ll}/u,
      punctuation: /\p{P}/u,
      symbols: /\p{S}/u,
      marks: /\p{M}/u,
      numbers: /\p{N}/u,
    };
    return codePoints.some((cp) =>
      expressions[category]?.test(String.fromCodePoint(cp))
    );
  }
  const info = getGlyphInfoFromGlyphName(glyphName);
  switch (category) {
    case "uppercase":
      return info?.case === "upper" || info?.case === "smallCaps";
    case "lowercase":
      return info?.case === "lower";
    case "punctuation":
      return info?.category === "Punctuation";
    case "symbols":
      return info?.category === "Symbol";
    case "marks":
      return info?.category === "Mark";
    case "numbers":
      return info?.category === "Number";
    default:
      return false;
  }
}

// Matches if any member is in the category; side All checks both.
export function pairMatchesCategory(leftNames, rightNames, side, category) {
  const matchesAny = (names) =>
    names.some((name) => glyphMatchesCategory(name, category));
  if (side === "left") {
    return matchesAny(leftNames);
  }
  if (side === "right") {
    return matchesAny(rightNames);
  }
  return matchesAny(leftNames) || matchesAny(rightNames);
}

// Categories are alternatives; none checked matches nothing.
export function pairMatchesUnicodeTypes(leftNames, rightNames, side, categories) {
  if (!categories || categories.size === 0) {
    return false;
  }
  for (const category of categories) {
    if (pairMatchesCategory(leftNames, rightNames, side, category)) {
      return true;
    }
  }
  return false;
}

// A stored literal pair with at least one classed side.
export function rowRelationship(row, leftClassed, rightClassed) {
  if (row.explicitPairExists && (leftClassed || rightClassed)) {
    return "exceptions";
  }
  if (leftClassed && rightClassed) {
    return "class-class";
  }
  if (leftClassed || rightClassed) {
    return "class-unique";
  }
  return "unique-unique";
}

export function rowMatchesRelationships(row, leftClassed, rightClassed, relationships) {
  if (!relationships || relationships.size === 0) {
    return false;
  }
  return relationships.has(rowRelationship(row, leftClassed, rightClassed));
}

export function pairMatchesGlyphset(leftNames, rightNames, memberNames) {
  if (!memberNames) {
    return true;
  }
  return (
    leftNames.some((name) => memberNames.has(name)) ||
    rightNames.some((name) => memberNames.has(name))
  );
}

// Stored as `junk`, shown as `hidden`.
export function hiddenFromCacheEntry(entry) {
  return !!entry?.junk;
}

export function rowVisibleForHiddenState(hidden, showHidden) {
  return !hidden || showHidden;
}

// Rejects reads that resolve after a revision or source change.
export function isStaleAsyncResult(
  revisionAtStart,
  currentRevision,
  sourceIdentifierAtStart,
  currentSourceIdentifier
) {
  return (
    revisionAtStart !== currentRevision ||
    sourceIdentifierAtStart !== currentSourceIdentifier
  );
}

// Every glyph touching a stale pair (pairsForRerun); all need rasters.
export function getStaleGlyphNames(cache) {
  const names = new Set();
  for (const { left, right } of pairsForRerun(cache, "marked")) {
    names.add(left);
    names.add(right);
  }
  return [...names].sort();
}

// Recomputed after every outcome.
export function diffRerunTargets(targetGlyphNames, stillOwedNames) {
  const stillOwed = new Set(stillOwedNames);
  return {
    completedGlyphs: targetGlyphNames.filter((name) => !stillOwed.has(name)),
    remainingGlyphs: targetGlyphNames.filter((name) => stillOwed.has(name)),
  };
}

// Mirrors medianDroppingOutliers' filter, kept separate to preserve its return shape.
export function countMedianContributors(samples, groupThreshold) {
  const inlierCount = samples.filter(
    (sample) => Math.abs(sample.divergence) < groupThreshold
  ).length;
  const includedCount = inlierCount ? inlierCount : samples.length;
  return { includedCount, excludedCount: samples.length - includedCount };
}

// Stale if any contributing pair is.
export function aggregateStale(entries) {
  return entries.some((entry) => entry.stale);
}

// From raw provenance (manual exceptions may lack suggestions); '@' class keys excluded.
export function flattenPairAddresses(values) {
  const addresses = [];
  for (const leftName of Object.keys(values || {})) {
    if (leftName.startsWith("@")) {
      continue;
    }
    for (const rightName of Object.keys(values[leftName] || {})) {
      if (rightName.startsWith("@")) {
        continue;
      }
      addresses.push({ left: leftName, right: rightName });
    }
  }
  return addresses;
}

export function countSavedPairExceptions(addresses, isLeftClassed, isRightClassed) {
  return addresses.filter(
    ({ left, right }) => isLeftClassed(left) || isRightClassed(right)
  ).length;
}

// From the cache, so it does not read 0 while hidden rows are hidden.
export function countHiddenPairs(cacheEntries) {
  return cacheEntries.filter(hiddenFromCacheEntry).length;
}

// Class hiding does not cascade, so counted separately.
export function countHiddenClassRules(hiddenClassRuleIds, sourceIdentifier) {
  let count = 0;
  for (const id of hiddenClassRuleIds) {
    const [sourceId] = JSON.parse(id);
    if (sourceId === sourceIdentifier) {
      count++;
    }
  }
  return count;
}

export function passesNumericFilters(row, filters) {
  if (filters.hideZeroCurrentSuggestions && row.current === 0) {
    return false;
  }
  // Rows with a stored value ignore the delta bounds.
  if (row.current !== 0) {
    return true;
  }
  if (row.stale || !Number.isFinite(row.delta)) {
    return true;
  }
  const magnitude = Math.abs(row.delta);
  if (magnitude < filters.minDelta) {
    return false;
  }
  if (filters.maxDelta != null && magnitude > filters.maxDelta) {
    return false;
  }
  return true;
}

// Components only, no own outline (e.g. acircumflex); missing instances are not composed.
export function isComposedGlyph(instance) {
  return (
    !!instance &&
    (instance.components?.length ?? 0) > 0 &&
    (instance.path?.numContours ?? 0) === 0
  );
}

export function glyphTypeMatches(glyphName, types, glyphMap, composedNames) {
  if (composedNames?.has(glyphName)) {
    return types.includes("composed");
  }
  return types.some(
    (category) =>
      category !== "composed" && glyphMatchesCategory(glyphName, category, glyphMap)
  );
}

export function deltaBoundsForTab(tab, minDelta, maxDelta) {
  if (tab === "all") {
    return { minDelta: 0, maxDelta: null };
  }
  return { minDelta, maxDelta };
}

// Pairs whose outlines could touch, using the run's prefilter; glyphs without envelopes excluded.
export function fontPairs(glyphNames, envelopes, bias) {
  const named = glyphNames.filter((name) => envelopes[name]);
  return candidatePairs(named, [], (left, right) =>
    pairEnvelopesCanTouch(envelopes[left], envelopes[right], bias, 2 * bias)
  );
}

export function* tableEntries(cache, pairs) {
  yield* cache.values();
  for (const { left, right } of pairs || []) {
    if (!cache.has(pairKey(left, right))) {
      yield { left, right, value: null, unmeasured: true };
    }
  }
}

export function splitZeroWrites(selectors, values, inheritedValue) {
  const writes = { selectors: [], values: [] };
  const deletes = [];
  selectors.forEach((selector, i) => {
    if (values[i] === 0 && !inheritedValue(selector)) {
      deletes.push(selector);
    } else {
      writes.selectors.push(selector);
      writes.values.push(values[i]);
    }
  });
  return { writes, deletes };
}
