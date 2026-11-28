import { expect } from "chai";
import {
  activePointerMode,
  applyLatchedPointerMode,
  clampPanelPosition,
  parsePanelPosition,
} from "../src/pointer-modes.js";

describe("pointer modes", () => {
  it("leaves a latched mode on while nothing takes over", () => {
    const tool = { tensionAwareMode: false };
    applyLatchedPointerMode(tool, "tensionAwareMode", []);
    expect(tool.tensionAwareMode).to.equal(true);
  });

  it("gives way to a held mode, and comes back when it is released", () => {
    const tool = { tensionAwareMode: true, pointSlideMode: true };
    applyLatchedPointerMode(tool, "tensionAwareMode", ["pointSlideMode"]);
    expect(tool.tensionAwareMode).to.equal(false);
    applyLatchedPointerMode(tool, "tensionAwareMode", []);
    expect(tool.tensionAwareMode).to.equal(true);
  });

  it("stays on when its own key is one of those held", () => {
    const tool = { tensionAwareMode: true };
    applyLatchedPointerMode(tool, "tensionAwareMode", [
      "pointSlideMode",
      "tensionAwareMode",
    ]);
    expect(tool.tensionAwareMode).to.equal(true);
  });

  it("combines with a held modifier that has no chip", () => {
    const tool = { tensionAwareMode: true };
    applyLatchedPointerMode(tool, "tensionAwareMode", ["independentEdgePointMode"]);
    expect(tool.tensionAwareMode).to.equal(true);
  });

  it("touches nothing with no latched mode", () => {
    const tool = { pointSlideMode: true };
    applyLatchedPointerMode(tool, null, []);
    expect(tool).to.deep.equal({ pointSlideMode: true });
  });

  it("names the chip in force, or null for the plain pointer", () => {
    expect(activePointerMode({ tangentEdgePointMode: true })).to.equal(null);
    expect(activePointerMode({ handleLengthMode: true })).to.equal("handleLengthMode");
  });

  it("keeps the panel whole inside its parent", () => {
    const panel = { width: 100, height: 24 };
    const parent = { width: 500, height: 400 };
    const place = (left, top) => clampPanelPosition({ left, top }, panel, parent);
    expect(place(50, 60)).to.deep.equal({ left: 50, top: 60 });
    expect(place(-10, -5)).to.deep.equal({ left: 0, top: 0 });
    expect(place(900, 900)).to.deep.equal({ left: 400, top: 376 });
    expect(
      clampPanelPosition({ left: 9, top: 9 }, panel, { width: 50, height: 10 })
    ).to.deep.equal({ left: 0, top: 0 });
  });

  it("rejects a stored position that is not one", () => {
    expect(parsePanelPosition('{"left":1,"top":2}')).to.deep.equal({ left: 1, top: 2 });
    for (const stored of [null, "", "nonsense", '{"left":"1","top":2}', "[]"]) {
      expect(parsePanelPosition(stored)).to.equal(null);
    }
  });
});
