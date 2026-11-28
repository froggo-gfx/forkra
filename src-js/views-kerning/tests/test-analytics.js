import { expect } from "chai";
import {
  countHiddenClassRules,
  countHiddenPairs,
  countSavedPairExceptions,
  flattenPairAddresses,
  rowId,
} from "../src/results-model.js";

describe("kerning analytics counts (Task 18)", () => {
  const values = {
    "A": { V: [-10] },
    "Adieresis": { W: [-30] },
    "@A": { "@V": [-80] },
    "@A2": { W: [-50] },
  };
  const isLeftClassed = (name) => name === "Adieresis";
  const isRightClassed = (name) => false;

  it("flattenPairAddresses excludes any address with a class-token side", () => {
    const addresses = flattenPairAddresses(values);
    expect(addresses).to.deep.equal([
      { left: "A", right: "V" },
      { left: "Adieresis", right: "W" },
    ]);
  });

  it("countSavedPairExceptions counts only literal pairs with a classed side", () => {
    const addresses = flattenPairAddresses(values);
    expect(countSavedPairExceptions(addresses, isLeftClassed, isRightClassed)).to.equal(
      1
    );
  });

  it("countSavedPairExceptions is 0 when no address has any classed side", () => {
    const addresses = flattenPairAddresses(values);
    expect(
      countSavedPairExceptions(
        addresses,
        () => false,
        () => false
      )
    ).to.equal(0);
  });

  it("countSavedPairExceptions never sees a class-rule address at all", () => {
    const alwaysClassed = () => true;
    const addresses = flattenPairAddresses({ "@A": { "@V": [-80] } });
    expect(addresses).to.deep.equal([]);
    expect(countSavedPairExceptions(addresses, alwaysClassed, alwaysClassed)).to.equal(
      0
    );
  });

  it("countHiddenPairs reads the cache's own junk field, not a render-time filtered list", () => {
    const cacheEntries = [
      { left: "A", right: "V", junk: true },
      { left: "B", right: "W", junk: false },
      { left: "C", right: "X" },
    ];
    expect(countHiddenPairs(cacheEntries)).to.equal(1);
  });

  it("countHiddenClassRules scopes to one source and ignores another source's hidden rows", () => {
    const hiddenIds = new Set([
      rowId("s1", "@A", "@V"),
      rowId("s1", "@B", "@W"),
      rowId("s2", "@A", "@V"),
    ]);
    expect(countHiddenClassRules(hiddenIds, "s1")).to.equal(2);
    expect(countHiddenClassRules(hiddenIds, "s2")).to.equal(1);
    expect(countHiddenClassRules(hiddenIds, "s3")).to.equal(0);
  });
});
