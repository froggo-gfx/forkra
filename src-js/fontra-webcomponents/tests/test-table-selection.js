import { expect } from "chai";
import {
  deselectAll,
  pressReset,
  retainVisible,
  selectRange,
  selectRow,
} from "../src/table-selection.js";

describe("table-selection", () => {
  it("ordinary click selects alone; ctrl-click toggles individually", () => {
    let s = { selected: new Set() };
    s = selectRow(s, "a", false);
    expect([...s.selected]).to.deep.equal(["a"]);
    s = selectRow(s, "c", true);
    expect([...s.selected]).to.deep.equal(["a", "c"]);
    s = selectRow(s, "a", true);
    expect([...s.selected]).to.deep.equal(["c"]);
    s = selectRow(s, "b", false);
    expect([...s.selected]).to.deep.equal(["b"]);
  });

  it("shift-click chains the run from the anchor, in draw order", () => {
    const order = ["a", "b", "c", "d"];
    let s = selectRow({ selected: new Set() }, "b", false);
    s = selectRange(s, "b", "d", order);
    expect([...s.selected]).to.deep.equal(["b", "c", "d"]);
    s = selectRange(s, "b", "c", order);
    expect([...s.selected]).to.deep.equal(["b", "c"]);
    s = selectRange(s, "c", "a", order);
    expect([...s.selected]).to.deep.equal(["a", "b", "c"]);
    s = selectRange(s, "z", "a", order);
    expect([...s.selected]).to.deep.equal(["a", "b", "c"]);
  });

  it("retainVisible drops selection for rows no longer displayed", () => {
    let s = { selected: new Set(["a", "c"]) };
    s = retainVisible(s, new Set(["c"]));
    expect([...s.selected]).to.deep.equal(["c"]);
  });

  it("deselectAll clears the selection", () => {
    const s = deselectAll();
    expect(s.selected.size).to.equal(0);
  });

  it("pressReset needs two presses on the same unordered target set", () => {
    const a = pressReset(null, ["a", "b"]);
    expect(a.commit).to.equal(false);
    expect(pressReset(a.armedKey, ["b", "a"]).commit).to.equal(true);
  });

  it("pressReset disarms when the target set changes between presses", () => {
    const a = pressReset(null, ["a", "b"]);
    expect(pressReset(a.armedKey, ["a"]).commit).to.equal(false);
  });

  it("pressReset never commits with no targets", () => {
    expect(pressReset(null, []).commit).to.equal(false);
  });
});
