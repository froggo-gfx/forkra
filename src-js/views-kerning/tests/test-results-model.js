import { expect } from "chai";
import {
  createCache,
  markGlyphStale,
  markPairJunk,
  setPairValue,
} from "@fontra/core/autokern-cache.js";
import {
  aggregateStale,
  countMedianContributors,
  diffRerunTargets,
  explicitPairExists,
  glyphTypeMatches,
  isComposedGlyph,
  getStaleGlyphNames,
  isStaleAsyncResult,
  passesNumericFilters,
  rowId,
  valuesForDisplay,
} from "../src/results-model.js";

describe("results-model", () => {
  it("rowId includes source and distinguishes class from literal addresses", () => {
    expect(rowId("s1", "@A", "@V")).to.not.equal(rowId("s1", "A", "V"));
    expect(rowId("s1", "A", "V")).to.not.equal(rowId("s2", "A", "V"));
    expect(rowId("s1", "A", "V")).to.equal(rowId("s1", "A", "V"));
  });

  it("valuesForDisplay keeps the numbers when stale and says so", () => {
    expect(valuesForDisplay(-80, -30, true)).to.deep.equal({
      current: -80,
      proposed: -30,
      delta: 50,
      stale: true,
    });
    expect(valuesForDisplay(-80, -30, false)).to.deep.equal({
      current: -80,
      proposed: -30,
      delta: 50,
      stale: false,
    });
  });

  it("valuesForDisplay treats a non-finite proposed as unavailable even when not stale", () => {
    expect(valuesForDisplay(-80, undefined, false)).to.deep.equal({
      current: -80,
      proposed: null,
      delta: null,
      stale: false,
    });
  });

  it("explicitPairExists is true for a stored zero, false for absence", () => {
    const controllerWithZero = { getPairValues: () => [0, null] };
    const controllerWithNothing = { getPairValues: () => undefined };
    expect(explicitPairExists(controllerWithZero, "Adieresis", "W")).to.equal(true);
    expect(explicitPairExists(controllerWithNothing, "Adieresis", "W")).to.equal(false);
  });

  it("passesNumericFilters: the delta bounds leave a row with a stored value alone", () => {
    const f = { minDelta: 5, maxDelta: 20, hideZeroCurrentSuggestions: false };
    expect(
      passesNumericFilters({ current: -80, proposed: -60, delta: 20 }, f)
    ).to.equal(true);
    expect(
      passesNumericFilters({ current: -80, proposed: -84, delta: -4 }, f)
    ).to.equal(true);
    expect(passesNumericFilters({ current: -80, proposed: 0, delta: 80 }, f)).to.equal(
      true
    );
    expect(passesNumericFilters({ current: 0, proposed: -4, delta: -4 }, f)).to.equal(
      false
    );
  });

  it("passesNumericFilters: hide zero current hides every zero-current row", () => {
    const f = { minDelta: 0, maxDelta: null, hideZeroCurrentSuggestions: true };
    expect(passesNumericFilters({ current: 0, proposed: 10, delta: 10 }, f)).to.equal(
      false
    );
    expect(passesNumericFilters({ current: 0, proposed: 0, delta: 0 }, f)).to.equal(
      false
    );
    expect(passesNumericFilters({ current: -5, proposed: 10, delta: 15 }, f)).to.equal(
      true
    );
  });

  it("passesNumericFilters: F18 inclusive bounds -- min and max are both eligible at the boundary", () => {
    const f = { minDelta: 5, maxDelta: 20, hideZeroCurrentSuggestions: false };
    expect(passesNumericFilters({ current: 0, proposed: 5, delta: 5 }, f)).to.equal(
      true
    );
    expect(passesNumericFilters({ current: 0, proposed: -5, delta: -5 }, f)).to.equal(
      true
    );
    expect(passesNumericFilters({ current: 0, proposed: 20, delta: 20 }, f)).to.equal(
      true
    );
    expect(passesNumericFilters({ current: 0, proposed: 21, delta: 21 }, f)).to.equal(
      false
    );
    expect(passesNumericFilters({ current: 0, proposed: 4.9, delta: 4.9 }, f)).to.equal(
      false
    );
  });

  it("passesNumericFilters: an unavailable or stale delta always passes the bounds", () => {
    const f = { minDelta: 50, maxDelta: 60, hideZeroCurrentSuggestions: false };
    expect(
      passesNumericFilters({ current: 0, proposed: null, delta: null }, f)
    ).to.equal(true);
    expect(
      passesNumericFilters({ current: 0, proposed: 1, delta: 1, stale: true }, f)
    ).to.equal(true);
  });

  it("isStaleAsyncResult: a matching revision and source is not stale", () => {
    expect(isStaleAsyncResult(1, 1, "a", "a")).to.equal(false);
  });

  it("isStaleAsyncResult: a revision that has moved on (a newer call started) is stale", () => {
    expect(isStaleAsyncResult(1, 2, "a", "a")).to.equal(true);
  });

  it("isStaleAsyncResult: the same revision but the active source changed mid-flight is stale", () => {
    expect(isStaleAsyncResult(1, 1, "a", "b")).to.equal(true);
  });

  describe("getStaleGlyphNames / diffRerunTargets", () => {
    function threeGlyphCache() {
      let cache = createCache();
      cache = setPairValue(cache, "l", "l", 999);
      cache = setPairValue(cache, "l", "n", 999);
      cache = setPairValue(cache, "n", "l", 999);
      cache = setPairValue(cache, "n", "o", 999);
      cache = setPairValue(cache, "o", "n", 999);
      return cache;
    }

    it("collects every glyph on either side of a non-junk stale pair, not just the marked glyph", () => {
      const cache = markGlyphStale(threeGlyphCache(), "n");
      expect(getStaleGlyphNames(cache)).to.deep.equal(["l", "n", "o"]);
    });

    it("excludes a stale pair that is also marked junk (pairsForRerun's own rule)", () => {
      let cache = markGlyphStale(threeGlyphCache(), "n");
      cache = markPairJunk(cache, "l", "n", true);
      cache = markPairJunk(cache, "n", "l", true);
      expect(getStaleGlyphNames(cache)).to.deep.equal(["n", "o"]);
    });

    it("empty when nothing is stale -- the panel's own empty-state condition", () => {
      expect(getStaleGlyphNames(threeGlyphCache())).to.deep.equal([]);
    });

    it("diffRerunTargets: a fully-recomputed target set has no remaining stale glyphs", () => {
      const before = markGlyphStale(threeGlyphCache(), "n");
      const target = getStaleGlyphNames(before);
      let after = setPairValue(before, "l", "n", 1);
      after = setPairValue(after, "n", "l", 1);
      after = setPairValue(after, "n", "o", 1);
      after = setPairValue(after, "o", "n", 1);
      expect(diffRerunTargets(target, getStaleGlyphNames(after))).to.deep.equal({
        completedGlyphs: ["l", "n", "o"],
        remainingGlyphs: [],
      });
    });

    it("diffRerunTargets: a partner glyph with no raster is left stale -- reported as remaining, not silently dropped", () => {
      const before = markGlyphStale(threeGlyphCache(), "n");
      const target = getStaleGlyphNames(before);
      const after = setPairValue(before, "n", "l", 1);
      expect(diffRerunTargets(target, getStaleGlyphNames(after))).to.deep.equal({
        completedGlyphs: [],
        remainingGlyphs: ["l", "n", "o"],
      });
    });

    it("diffRerunTargets: a cancelled/rejected run whose cache is untouched reports every target still remaining", () => {
      const before = markGlyphStale(threeGlyphCache(), "n");
      const target = getStaleGlyphNames(before);
      expect(diffRerunTargets(target, getStaleGlyphNames(before))).to.deep.equal({
        completedGlyphs: [],
        remainingGlyphs: ["l", "n", "o"],
      });
    });
  });

  describe("countMedianContributors", () => {
    it("counts inliers only, when at least one inlier exists", () => {
      const samples = [{ divergence: 2 }, { divergence: -70 }, { divergence: 4 }];
      expect(countMedianContributors(samples, 10)).to.deep.equal({
        includedCount: 2,
        excludedCount: 1,
      });
    });

    it("when every sample is an outlier, mirrors medianDroppingOutliers's own fallback -- everyone counts as included", () => {
      const samples = [{ divergence: 20 }, { divergence: -30 }];
      expect(countMedianContributors(samples, 10)).to.deep.equal({
        includedCount: 2,
        excludedCount: 0,
      });
    });
  });

  describe("aggregateStale", () => {
    it("stale when at least one contributing entry is stale", () => {
      expect(
        aggregateStale([{ stale: false }, { stale: true }, { stale: false }])
      ).to.equal(true);
    });

    it("not stale when no contributor is stale", () => {
      expect(aggregateStale([{ stale: false }, { stale: false }])).to.equal(false);
    });

    it("not stale for an empty contributor set", () => {
      expect(aggregateStale([])).to.equal(false);
    });
  });
});

describe("composed glyphs as their own type", () => {
  const glyph = (components, contours) => ({
    components: new Array(components).fill({ name: "x" }),
    path: { numContours: contours },
  });

  it("calls a glyph of components and no outline of its own composed", () => {
    expect(isComposedGlyph(glyph(2, 0))).to.equal(true);
    expect(isComposedGlyph(glyph(0, 2))).to.equal(false);
    expect(isComposedGlyph(glyph(1, 1))).to.equal(false);
    expect(isComposedGlyph(null)).to.equal(false);
  });

  it("matches a composed glyph only by the composed type", () => {
    const glyphMap = { acircumflex: [0xe2], a: [0x61] };
    const composed = new Set(["acircumflex"]);
    expect(glyphTypeMatches("acircumflex", ["lowercase"], glyphMap, composed)).to.equal(
      false
    );
    expect(glyphTypeMatches("acircumflex", ["composed"], glyphMap, composed)).to.equal(
      true
    );
    expect(glyphTypeMatches("a", ["lowercase"], glyphMap, composed)).to.equal(true);
    expect(glyphTypeMatches("a", ["composed"], glyphMap, composed)).to.equal(false);
  });
});
