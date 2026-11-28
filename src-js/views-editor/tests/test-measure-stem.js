import { PathHitTester } from "@fontra/core/path-hit-tester.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= {};
window.addEventListener ??= () => {};
window.removeEventListener ??= () => {};

const { MeasureInteraction } = await import("../src/measure-interactions.js");

function stemGlyph() {
  const path = VarPackedPath.fromUnpackedContours([
    {
      isClosed: true,
      points: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 600 },
        { x: 0, y: 600 },
      ],
    },
  ]);
  return {
    x: 100,
    y: 0,
    glyph: { flattenedPathHitTester: new PathHitTester(path, path.getControlBounds()) },
  };
}

describe("Q-measure stem", () => {
  const interaction = new MeasureInteraction({});

  for (const x of [120, 170]) {
    it(`reads the stem square to the nearest outline, in the black (x ${x})`, () => {
      const stem = interaction._findStemForMeasure({ x, y: 300 }, stemGlyph());
      const xs = [stem.p1.x, stem.p2.x].sort((a, b) => a - b);
      expect(xs[0]).to.be.closeTo(0, 1e-6);
      expect(xs[1]).to.be.closeTo(80, 1e-6);
      expect(stem.p1.y).to.be.closeTo(300, 1e-6);
      expect(stem.p2.y).to.be.closeTo(300, 1e-6);
    });
  }

  it("reads nothing in the white", () => {
    expect(interaction._findStemForMeasure({ x: 300, y: 300 }, stemGlyph())).to.equal(
      null
    );
  });
});
