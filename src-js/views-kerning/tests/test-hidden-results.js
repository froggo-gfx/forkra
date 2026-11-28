import { expect } from "chai";
import {
  hiddenFromCacheEntry,
  rowVisibleForHiddenState,
  rowId,
} from "../src/results-model.js";
import { retainVisible } from "@fontra/web-components/table-selection.js";

describe("hidden results (Task 11)", () => {
  it("hiddenFromCacheEntry reads the cache's own `junk` field without renaming it in storage", () => {
    expect(hiddenFromCacheEntry({ junk: true })).to.equal(true);
    expect(hiddenFromCacheEntry({ junk: false })).to.equal(false);
    expect(hiddenFromCacheEntry({})).to.equal(false);
    expect(hiddenFromCacheEntry(undefined)).to.equal(false);
  });

  it("rowVisibleForHiddenState: hidden rows are suppressed unless Show hidden is on", () => {
    expect(rowVisibleForHiddenState(false, false)).to.equal(true);
    expect(rowVisibleForHiddenState(true, false)).to.equal(false);
    expect(rowVisibleForHiddenState(true, true)).to.equal(true);
    expect(rowVisibleForHiddenState(false, true)).to.equal(true);
  });

  it("hiding a selected row removes it from the visible set, which prunes its highlight/tick (F10 + F25)", () => {
    const id = rowId("s1", "A", "V");
    let selection = { selected: new Set([id]) };
    const visibleIdsAfterHiding = new Set();
    selection = retainVisible(selection, visibleIdsAfterHiding);
    expect(selection.selected.size).to.equal(0);
  });

  it("restoring a hidden row (Show hidden + eye action) does not require re-selecting it automatically", () => {
    const id = rowId("s1", "A", "V");
    let selection = { selected: new Set() };
    const visibleIdsAfterRestore = new Set([id]);
    selection = retainVisible(selection, visibleIdsAfterRestore);
    expect(selection.selected.has(id)).to.equal(false);
  });
});
