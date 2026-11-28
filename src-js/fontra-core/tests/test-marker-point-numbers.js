import { expect } from "chai";
import { ribbonPointNumber } from "../src/marker-model.js";

describe("ribbonPointNumber", () => {
  const ribbonData = {
    contours: [
      { id: "a", points: [{ id: "a0" }, { id: "a1" }, { id: "a2" }] },
      { id: "empty", points: [] },
      { id: "b", points: [{ id: "b0" }, { id: "b1" }] },
    ],
  };

  it("counts the ribbon's points in one run across its contours", () => {
    expect(ribbonPointNumber(ribbonData, "a", "a0")).to.equal(0);
    expect(ribbonPointNumber(ribbonData, "a", "a2")).to.equal(2);
    expect(ribbonPointNumber(ribbonData, "b", "b0")).to.equal(3);
    expect(ribbonPointNumber(ribbonData, "b", "b1")).to.equal(4);
  });

  it("names nothing for a point that is gone", () => {
    expect(ribbonPointNumber(ribbonData, "b", "zz")).to.equal(null);
    expect(ribbonPointNumber(ribbonData, "zz", "a0")).to.equal(null);
    expect(ribbonPointNumber(null, "a", "a0")).to.equal(null);
  });
});
