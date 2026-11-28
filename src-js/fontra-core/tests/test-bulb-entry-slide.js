import { expect } from "chai";
import { slideBulbEntryForCurvature } from "../src/bulb-entry-slide.js";
import { bulbEndCurvature } from "../src/bulb-harmonization.js";
import { splitCubicAt } from "../src/offset-contour.js";

describe("bulb entry V-slide fallback", () => {
  it("reduces the entry curvature step without moving the remaining bulb controls", () => {
    const wall = [
      { x: 244, y: 471, smooth: true },
      { x: 369, y: 471, type: "cubic" },
      { x: 451, y: 417, type: "cubic" },
      { x: 451, y: 292, smooth: true },
    ];
    const points = [
      { x: 451, y: 292, smooth: true },
      { x: 451, y: 248.8650495258047, type: "cubic" },
      { x: 423.07919459759415, y: 224.66, type: "cubic" },
      { x: 388.81467594826023, y: 224.66, smooth: true },
      { x: 344.93202749287747, y: 224.66, type: "cubic" },
      { x: 316.31999999999994, y: 254.39985681560856, type: "cubic" },
      { x: 316.31999999999994, y: 291.6585977098151, smooth: true },
      { x: 316.31999999999994, y: 324.7909780567659, type: "cubic" },
      { x: 338.80473050620003, y: 351.8073211008684, type: "cubic" },
      { x: 370.6632499921291, y: 358.0738986986075 },
      { x: 355.35725965189533, y: 411.79235663117277, type: "cubic" },
      { x: 309.1388476876018, y: 434, type: "cubic" },
      { x: 238, y: 434, smooth: true },
    ];
    const original = structuredClone({ wall, points });
    const result = slideBulbEntryForCurvature({ wall, points });
    expect(result).not.to.equal(null);
    expect(result.direction).to.equal("previous");
    expect(result.parameter).to.be.at.least(0.5).and.below(1);
    expect({ wall, points }).to.deep.equal(original);
    expect(result.points.slice(3)).to.deep.equal(points.slice(3));
    expect(result.points.length).to.equal(13);
    const retainedWall = splitCubicAt(wall, result.parameter).first;
    expect(result.wall.map(({ x, y }) => ({ x, y }))).to.deep.equal(
      retainedWall.map(({ x, y }) => ({ x, y }))
    );
    const step = (wall, span) => {
      const a = bulbEndCurvature(wall, true),
        b = bulbEndCurvature(span);
      return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
    };
    expect(result.step).to.be.closeTo(
      step(result.wall, result.points.slice(0, 4)),
      1e-12
    );
    expect(result.step).to.be.below(step(wall, points.slice(0, 4)));
    expect(result.points[0]).to.deep.equal(result.wall[3]);
  });
  it("leaves an already matched join alone", () => {
    const wall = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
    const points = [3, 4, 5, 6].map((x) => ({ x, y: 0 }));
    expect(slideBulbEntryForCurvature({ wall, points })).to.equal(null);
  });
});
