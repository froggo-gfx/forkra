// kerning.js cannot load under plain Node, so the functions under test are copied here verbatim.
import { FontSourcesInstancer } from "@fontra/core/font-sources-instancer.js";
import {
  createCache,
  medianDroppingOutliers,
  medianOfValues,
  pairKey,
  setPairValue,
} from "@fontra/core/autokern-cache.js";
import { KerningController } from "@fontra/core/kerning-controller.js";
import { deepCopyObject } from "@fontra/core/utils.ts";
import { expect } from "chai";
import { aggregateStale, countMedianContributors } from "../src/results-model.js";

class AggregateProbe {
  isLeftClassed(glyphName) {
    return !!this.kerningController.leftPairGroupMapping[glyphName];
  }

  isRightClassed(glyphName) {
    return !!this.kerningController.rightPairGroupMapping[glyphName];
  }

  wouldShadowClassCell(left, right) {
    if (!this.isLeftClassed(left) && !this.isRightClassed(right)) {
      return false;
    }
    return this.kerningController.getPairValues(left, right) === undefined;
  }

  overrideDivergence(left, right, suggestedValue) {
    const groupResolved =
      this.kerningController.getGlyphPairValueForSource(
        left,
        right,
        this.autokernSource
      ) ?? 0;
    return suggestedValue - groupResolved;
  }

  isOverrideCandidate(left, right, suggestedValue) {
    if (!this.wouldShadowClassCell(left, right)) {
      return false;
    }
    const groupThreshold = this.autokernParamsController.model.groupThreshold;
    return (
      Math.abs(this.overrideDivergence(left, right, suggestedValue)) >= groupThreshold
    );
  }

  computeFoldGroupStats(group, groupThreshold) {
    const kernData = this.kerningController.kernData;
    const leftMembers = kernData.groupsSide1[group.leftClassName] || [];
    const rightMembers = kernData.groupsSide2[group.rightClassName] || [];
    const leftSet = new Set(leftMembers);
    const rightSet = new Set(rightMembers);

    const entries = [];
    for (const entry of this.autokernCache.values()) {
      if (leftSet.has(entry.left) && rightSet.has(entry.right)) {
        entries.push(entry);
      }
    }

    const centre = medianOfValues(entries.map((entry) => entry.value));
    const samples = entries.map((entry) => ({
      value: entry.value,
      divergence: entry.value - centre,
    }));
    const rawMedian = entries.length
      ? medianDroppingOutliers(samples, groupThreshold)
      : medianOfValues(group.rows.map((row) => row.suggestion));
    const median = Number.isNaN(rawMedian) ? null : rawMedian;
    const { includedCount, excludedCount } = entries.length
      ? countMedianContributors(samples, groupThreshold)
      : { includedCount: 0, excludedCount: 0 };
    const stale = aggregateStale(entries);
    return {
      leftMembers,
      rightMembers,
      entries,
      median,
      includedCount,
      excludedCount,
      stale,
    };
  }
}

describe("Task 16: aggregate class-median and candidate-detection contract, real KerningController + real cache primitives, verbatim kerning.js method copies", () => {
  const testFontController = {
    editIncremental: () => {},
    editFinal: () => {},
    fontAxesSourceSpace: [],
    sources: { a: { location: {} } },
  };
  testFontController.fontSourcesInstancer = new FontSourcesInstancer(
    testFontController.fontAxesSourceSpace,
    testFontController.sources
  );

  const testKerning = {
    kern: {
      groupsSide1: { A: ["A", "Adieresis", "Aacute"] },
      groupsSide2: { V: ["V", "W"] },
      sourceIdentifiers: ["a"],
      values: {
        "@A": { "@V": [-80] },
        "Aacute": { W: [-30] },
      },
    },
  };

  function freshController() {
    const editedFont = { kerning: deepCopyObject(testKerning) };
    return new KerningController("kern", editedFont.kerning, testFontController);
  }

  function freshCache() {
    let cache = createCache();
    cache = setPairValue(cache, "A", "V", -82);
    cache = setPairValue(cache, "A", "W", -150);
    cache = setPairValue(cache, "Adieresis", "V", -79);
    cache = new Map(cache);
    cache.set(pairKey("Adieresis", "W"), {
      left: "Adieresis",
      right: "W",
      value: -83,
      junk: false,
      stale: true,
      override: false,
    });
    cache = setPairValue(cache, "Aacute", "W", -28);
    const hiddenEntry = cache.get(pairKey("Adieresis", "V"));
    cache = new Map(cache);
    cache.set(pairKey("Adieresis", "V"), { ...hiddenEntry, junk: true });
    return cache;
  }

  function freshProbe(groupThreshold) {
    const probe = new AggregateProbe();
    probe.kerningController = freshController();
    probe.autokernCache = freshCache();
    probe.autokernSource = "a";
    probe.autokernParamsController = { model: { groupThreshold } };
    return probe;
  }

  it("current baseline resolves through the cascade -- explicit exception wins over the class value, exactly like an ordinary read", () => {
    const probe = freshProbe(10);
    expect(probe.overrideDivergence("A", "V", -82)).to.equal(-2);
    expect(probe.overrideDivergence("A", "W", -150)).to.equal(-70);
    expect(probe.overrideDivergence("Aacute", "W", -28)).to.equal(2);
  });

  it("isOverrideCandidate: a pair with an existing saved exception can NEVER be a candidate, regardless of divergence", () => {
    const probe = freshProbe(10);
    expect(probe.isOverrideCandidate("Aacute", "W", -28)).to.equal(false);
  });

  it("isOverrideCandidate evaluates hidden and stale entries at face value -- neither flag gates candidacy", () => {
    const probe = freshProbe(10);
    expect(probe.isOverrideCandidate("A", "W", -150)).to.equal(true);
    expect(probe.isOverrideCandidate("A", "V", -82)).to.equal(false);
    expect(probe.isOverrideCandidate("Adieresis", "V", -79)).to.equal(false);
    expect(probe.isOverrideCandidate("Adieresis", "W", -83)).to.equal(false);
  });

  it("computeFoldGroupStats: median contributors include hidden and stale entries, exclude only genuinely MISSING pairs", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      10
    );
    expect(stats.entries.length).to.equal(5);
    const entryFor = (l, r) => stats.entries.find((e) => e.left === l && e.right === r);
    expect(entryFor("Adieresis", "V")).to.exist;
    expect(entryFor("Adieresis", "V").junk).to.equal(true);
    expect(entryFor("Adieresis", "W")).to.exist;
    expect(entryFor("Adieresis", "W").stale).to.equal(true);
    expect(entryFor("Aacute", "V")).to.equal(undefined);
  });

  it("computeFoldGroupStats: outlier-dropped median, groupThreshold=10 -- the member far from the others is dropped", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      10
    );
    expect(stats.median).to.equal(-82);
  });

  it("computeFoldGroupStats: a tolerance under every divergence keeps only the middle member itself", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      0.5
    );
    expect(stats.median).to.equal(-82);
    expect(stats.includedCount).to.equal(1);
    expect(stats.excludedCount).to.equal(4);
  });

  it("computeFoldGroupStats: zero cache coverage falls back to medianOf(group.rows), and Task 17's own guard turns the resulting NaN into null", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "NoSuchClass", rightClassName: "NoSuchClass", rows: [] },
      10
    );
    expect(stats.entries.length).to.equal(0);
    expect(stats.median).to.equal(null);
    expect(stats.includedCount).to.equal(0);
    expect(stats.excludedCount).to.equal(0);
  });

  it("computeFoldGroupStats: includedCount/excludedCount mirror the median's own outlier drop", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      10
    );
    expect(stats.includedCount).to.equal(3);
    expect(stats.excludedCount).to.equal(2);
  });

  it("computeFoldGroupStats: with no member inside the tolerance, every sample counts (the median's own fallback)", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      0
    );
    expect(stats.median).to.equal(-82);
    expect(stats.includedCount).to.equal(5);
    expect(stats.excludedCount).to.equal(0);
  });

  it("computeFoldGroupStats: stale is true because the fixture's Adieresis x W contributor is stale, even though every other contributor is current", () => {
    const probe = freshProbe(10);
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      10
    );
    expect(stats.stale).to.equal(true);
  });

  it("computeFoldGroupStats: stale is false when no contributor is stale", () => {
    const probe = freshProbe(10);
    const cleared = new Map(probe.autokernCache);
    cleared.set(pairKey("Adieresis", "W"), {
      ...cleared.get(pairKey("Adieresis", "W")),
      stale: false,
    });
    probe.autokernCache = cleared;
    const stats = probe.computeFoldGroupStats(
      { leftClassName: "A", rightClassName: "V", rows: [] },
      10
    );
    expect(stats.stale).to.equal(false);
  });
});
