import {
  classSpread,
  deriveKernRowClusters,
  inheritCompositeClasses,
} from "@fontra/core/autokern-classes.js";
import { expect } from "chai";

describe("inheritCompositeClasses", () => {
  it("a composite with no class inherits its base's class", () => {
    const existing = new Map([["a", "classA"]]);
    const bases = new Map([["aacute", "a"]]);
    const result = inheritCompositeClasses(existing, bases);
    expect(result.get("aacute")).to.equal("classA");
    expect(result.get("a")).to.equal("classA");
  });

  it("a composite that already has an explicit class keeps it", () => {
    const existing = new Map([
      ["a", "classA"],
      ["aacute", "classOwn"],
    ]);
    const bases = new Map([["aacute", "a"]]);
    const result = inheritCompositeClasses(existing, bases);
    expect(result.get("aacute")).to.equal("classOwn");
  });

  it("a base glyph with no class propagates 'no class' (nothing to inherit)", () => {
    const existing = new Map();
    const bases = new Map([["aacute", "a"]]);
    const result = inheritCompositeClasses(existing, bases);
    expect(result.get("aacute") ?? null).to.equal(null);
  });

  it("resolves a chain transitively (composite of a composite)", () => {
    const existing = new Map([["a", "classA"]]);
    const bases = new Map([
      ["b", "a"],
      ["c", "b"],
    ]);
    const result = inheritCompositeClasses(existing, bases);
    expect(result.get("b")).to.equal("classA");
    expect(result.get("c")).to.equal("classA");
  });

  it("does not overwrite an explicit class partway down a chain", () => {
    const existing = new Map([
      ["a", "classA"],
      ["b", "classB"],
    ]);
    const bases = new Map([
      ["b", "a"],
      ["c", "b"],
    ]);
    const result = inheritCompositeClasses(existing, bases);
    expect(result.get("b")).to.equal("classB");
    expect(result.get("c")).to.equal("classB");
  });

  it("does not mutate its inputs", () => {
    const existing = new Map([["a", "classA"]]);
    const bases = new Map([["aacute", "a"]]);
    inheritCompositeClasses(existing, bases);
    expect(existing.has("aacute")).to.equal(false);
  });
});

function makeScripts(pairs) {
  return new Map(pairs);
}

describe("deriveKernRowClusters", () => {
  const scriptsAllLatin = makeScripts([
    ["A", "Latin"],
    ["B", "Latin"],
    ["C", "Latin"],
    ["bracketleft", "Latin"],
  ]);
  const categoriesAllLetter = makeScripts([
    ["A", "Letter"],
    ["B", "Letter"],
    ["C", "Letter"],
    ["bracketleft", "Punctuation"],
  ]);

  it("merges two glyphs whose rows fully agree within tolerance", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "A", right: "v", value: -20 },
      { left: "B", right: "o", value: -10.4 },
      { left: "B", right: "v", value: -19.6 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(1);
    expect(clusters[0].sort()).to.deep.equal(["A", "B"]);
  });

  it("does not merge two glyphs with a disagreeing column", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "A", right: "v", value: -20 },
      { left: "B", right: "o", value: -10 },
      { left: "B", right: "v", value: -50 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(0);
  });

  it("does not merge two glyphs sharing zero columns (no evidence)", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "v", value: -10 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(0);
  });

  it("resolves the non-transitive edge case: A~B, B~C, A NOT~C, principled clique growth", () => {
    // A~B on "o", B~C on "v", A and C disagree on "x". Union-find would merge all three; cliques in name order leave C alone (no proposal).
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10.2 },
      { left: "B", right: "v", value: -20 },
      { left: "C", right: "v", value: -20.1 },
      { left: "A", right: "x", value: -5 },
      { left: "C", right: "x", value: -50 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(1);
    expect(clusters[0].sort()).to.deep.equal(["A", "B"]);
  });

  it("never merges across scripts, even with identical rows", () => {
    const scriptsMixed = makeScripts([
      ["A", "Latin"],
      ["B", "Cyrillic"],
    ]);
    const categories = makeScripts([
      ["A", "Letter"],
      ["B", "Letter"],
    ]);
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10 },
    ];
    const clusters = deriveKernRowClusters(cache, "left", 1, scriptsMixed, categories);
    expect(clusters).to.have.lengthOf(0);
  });

  it("never merges two glyphs absent from the script/category maps (unknown is not 'same')", () => {
    const emptyMap = makeScripts([]);
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10 },
    ];
    const clusters = deriveKernRowClusters(cache, "left", 1, emptyMap, emptyMap);
    expect(clusters).to.have.lengthOf(0);
  });

  it("never merges when only one of the pair has a known script/category", () => {
    const partialScripts = makeScripts([["A", "Latin"]]);
    const partialCategories = makeScripts([
      ["A", "Letter"],
      ["B", "Letter"],
    ]);
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      partialScripts,
      partialCategories
    );
    expect(clusters).to.have.lengthOf(0);
  });

  it("never merges across Unicode categories, even with identical rows", () => {
    const scripts = makeScripts([
      ["A", "Latin"],
      ["bracketleft", "Latin"],
    ]);
    const categories = makeScripts([
      ["A", "Letter"],
      ["bracketleft", "Punctuation"],
    ]);
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "bracketleft", right: "o", value: -10 },
    ];
    const clusters = deriveKernRowClusters(cache, "left", 1, scripts, categories);
    expect(clusters).to.have.lengthOf(0);
  });

  it("treats a difference exactly at the tolerance as within (inclusive boundary)", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -11 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(1);
    expect(clusters[0].sort()).to.deep.equal(["A", "B"]);
  });

  it("treats a difference just past the tolerance as not within", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -11.001 },
    ];
    const clusters = deriveKernRowClusters(
      cache,
      "left",
      1,
      scriptsAllLatin,
      categoriesAllLetter
    );
    expect(clusters).to.have.lengthOf(0);
  });

  it("operates on side 'right' independently of side 'left'", () => {
    const cache = [
      { left: "A", right: "x", value: -10 },
      { left: "B", right: "x", value: -50 },
      { left: "p", right: "A", value: -8 },
      { left: "p", right: "B", value: -8.2 },
    ];
    const scripts = makeScripts([
      ["A", "Latin"],
      ["B", "Latin"],
      ["p", "Latin"],
      ["x", "Latin"],
    ]);
    const categories = makeScripts([
      ["A", "Letter"],
      ["B", "Letter"],
      ["p", "Letter"],
      ["x", "Letter"],
    ]);
    const leftClusters = deriveKernRowClusters(cache, "left", 1, scripts, categories);
    const rightClusters = deriveKernRowClusters(cache, "right", 1, scripts, categories);
    expect(leftClusters).to.have.lengthOf(0);
    expect(rightClusters).to.have.lengthOf(1);
    expect(rightClusters[0].sort()).to.deep.equal(["A", "B"]);
  });

  it("does not mutate the cache array it is given", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10 },
    ];
    const before = JSON.stringify(cache);
    deriveKernRowClusters(cache, "left", 1, scriptsAllLatin, categoriesAllLetter);
    expect(JSON.stringify(cache)).to.equal(before);
  });
});

describe("classSpread", () => {
  it("computes a small spread for a tight class", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -10.4 },
      { left: "A", right: "v", value: -20 },
      { left: "B", right: "v", value: -19.8 },
    ];
    const result = classSpread(["A", "B"], cache, "left");
    expect(result.overall).to.be.closeTo(0.4, 1e-9);
    expect(result.perColumn.get("o")).to.be.closeTo(0.4, 1e-9);
    expect(result.perColumn.get("v")).to.be.closeTo(0.2, 1e-9);
  });

  it("computes a large spread for a wide (wrong) class", () => {
    const cache = [
      { left: "A", right: "o", value: -10 },
      { left: "B", right: "o", value: -60 },
    ];
    const result = classSpread(["A", "B"], cache, "left");
    expect(result.overall).to.be.closeTo(50, 1e-9);
  });

  it("a class of one member has zero spread", () => {
    const cache = [{ left: "A", right: "o", value: -10 }];
    const result = classSpread(["A"], cache, "left");
    expect(result.overall).to.equal(0);
    expect(result.perColumn.get("o")).to.equal(0);
  });
});
