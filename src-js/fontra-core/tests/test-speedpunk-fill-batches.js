import { expect } from "chai";
import { groupSpeedPunkContours } from "@fontra/core/curvature.js";

const rectangle = (x0, y0, x1, y1) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

describe("Speedpunk spatial fill batches", () => {
  it("separates distant regions without changing their vertices", () => {
    const a = rectangle(0, 0, 10, 10),
      b = rectangle(100, 0, 110, 10);
    const groups = groupSpeedPunkContours([a, b]);
    expect(groups).to.have.length(2);
    expect(groups[0].contours[0]).to.equal(a);
    expect(groups[1].contours[0]).to.equal(b);
    expect(groups[1].bounds).to.deep.equal({ xMin: 100, yMin: 0, xMax: 110, yMax: 10 });
  });
  it("keeps overlapping and nested paths in one fill to preserve winding and alpha", () => {
    const contours = [
      rectangle(0, 0, 10, 10),
      rectangle(5, 5, 15, 15),
      rectangle(1, 1, 2, 2),
    ];
    const groups = groupSpeedPunkContours(contours);
    expect(groups).to.have.length(1);
    expect(groups[0].contours).to.have.members(contours);
  });
  it("merges earlier batches when a later contour bridges their bounds", () => {
    const contours = [
      rectangle(0, 0, 10, 10),
      rectangle(100, 0, 110, 10),
      rectangle(5, 0, 105, 10),
    ];
    const groups = groupSpeedPunkContours(contours);
    expect(groups).to.have.length(1);
    expect(groups[0].contours).to.have.members(contours);
  });
  it("keeps a two-unit gap together for antialiasing at scales of at least one", () => {
    expect(
      groupSpeedPunkContours([rectangle(0, 0, 10, 10), rectangle(12, 0, 20, 10)])
    ).to.have.length(1);
    expect(
      groupSpeedPunkContours([rectangle(0, 0, 10, 10), rectangle(12.01, 0, 20, 10)])
    ).to.have.length(2);
  });
  it("returns no batches for no contours", () => {
    expect(groupSpeedPunkContours([])).to.deep.equal([]);
  });
});
