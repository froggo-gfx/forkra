import {
  applyManualReference,
  calculateSidebearing,
  closeCountersAt45,
  closePolygon,
  compensateComponentsForBaseShift,
  computeParamAreaFromTargetArea,
  computeTargetAreaFromSidebearing,
  LetterspacerEngine,
  planSpacingWrite,
  polygonArea,
  setDepth,
} from "@fontra/core/letterspacer-engine.js";
import { getDecomposedIdentity } from "@fontra/core/transform.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("letterspacer-engine geometry", () => {
  it("polygonArea (shoelace) of a 10x10 square is 100", () => {
    expect(polygonArea(square)).to.be.closeTo(100, 1e-9);
  });

  it("setDepth clips left margins inward with min(x, extreme+maxDepth)", () => {
    const out = setDepth(
      [
        { x: 0, y: 0 },
        { x: 50, y: 10 },
      ],
      0,
      20,
      true
    );
    expect(out).to.deep.equal([
      { x: 0, y: 0 },
      { x: 20, y: 10 },
    ]);
  });

  it("setDepth clips right margins inward with max(x, extreme-maxDepth)", () => {
    const out = setDepth(
      [
        { x: 100, y: 0 },
        { x: 50, y: 10 },
      ],
      100,
      20,
      false
    );
    expect(out).to.deep.equal([
      { x: 100, y: 0 },
      { x: 80, y: 10 },
    ]);
  });

  it("closePolygon appends the two extreme corners", () => {
    const out = closePolygon(
      [
        { x: 0, y: 0 },
        { x: 0, y: 10 },
      ],
      0,
      0,
      10
    );
    expect(out).to.deep.equal([
      { x: 0, y: 0 },
      { x: 0, y: 10 },
      { x: 0, y: 10 },
      { x: 0, y: 0 },
    ]);
  });

  it("calculateSidebearing = (targetArea - polygonArea) / amplitudeY", () => {
    expect(calculateSidebearing(square, 300, 10)).to.be.closeTo(20, 1e-9);
  });

  it("computeTargetAreaFromSidebearing is the inverse of calculateSidebearing", () => {
    const sb = calculateSidebearing(square, 300, 10);
    expect(computeTargetAreaFromSidebearing(polygonArea(square), sb, 10)).to.be.closeTo(
      300,
      1e-9
    );
  });

  it("computeParamAreaFromTargetArea scales by xHeight/(amp*100*upmScale*factor)", () => {
    expect(
      computeParamAreaFromTargetArea(1000, { upm: 1000, xHeight: 500 }, 500, 1)
    ).to.be.closeTo(10, 1e-9);
    expect(
      computeParamAreaFromTargetArea(1000, { upm: 1000, xHeight: 500 }, 0, 1)
    ).to.equal(0);
  });
});

const METRICS = { upm: 1000, xHeight: 500, italicAngle: 0 };

function rect(xMin, yMin, xMax, yMax, shear = 0) {
  const at = (x, y) => ({ x: x + shear * (y - METRICS.xHeight / 2), y });
  return {
    points: [at(xMin, yMin), at(xMax, yMin), at(xMax, yMax), at(xMin, yMax)],
    isClosed: true,
  };
}

function pathOf(...contours) {
  return VarPackedPath.fromUnpackedContours(contours);
}

function space(path, { area = 400, depth = 15, angle = 0, factor = 1 } = {}) {
  const engine = new LetterspacerEngine(
    { area, depth },
    { ...METRICS, italicAngle: angle }
  );
  return { engine, result: engine.computeSpacing(path, 0, 500, factor) };
}

describe("letterspacer-engine measuring", () => {
  const stem = () => pathOf(rect(100, -10, 200, 510));
  const tangent = Math.tan((12 * Math.PI) / 180);

  it("spaces a stem that fills the zone from the target area alone", () => {
    const { result } = space(stem());
    expect(result.lsb).to.equal(80);
    expect(result.rsb).to.equal(80);
  });

  it("rounds a sidebearing up", () => {
    // Area 401 asks for 80.2 on each side.
    const { result } = space(stem(), { area: 401 });
    expect(result.lsb).to.equal(81);
    expect(result.rsb).to.equal(81);
  });

  it("gives a slanted stem the spacing of the same stem upright", () => {
    const leaning = pathOf(rect(100, -10, 200, 510, tangent));
    const { result } = space(leaning, { angle: -12 });
    expect(result.lsb).to.equal(80);
    expect(result.rsb).to.equal(80);
  });

  it("measures the current sidebearings in the unslanted shape", () => {
    const leaning = pathOf(rect(100, -10, 200, 510, tangent));
    const { engine } = space(leaning, { angle: -12 });
    const current = engine.currentSidebearings(leaning, 240);
    expect(current.lsb).to.be.closeTo(100, 1e-6);
    expect(current.rsb).to.be.closeTo(40, 1e-6);
  });

  it("puts a position in the unslanted shape back on the slanted glyph", () => {
    const { engine } = space(pathOf(rect(100, -10, 200, 510, tangent)), { angle: -12 });
    expect(engine.slantX(100, 500)).to.be.closeTo(100 + tangent * 250, 1e-9);
    expect(engine.slantX(100, 250)).to.be.closeTo(100, 1e-9);
  });

  it("lets a part above the zone overhang on its own side", () => {
    const { result } = space(
      pathOf(rect(100, -10, 200, 510), rect(200, 600, 250, 700))
    );
    expect(result.lsb).to.equal(80);
    expect(result.rsb).to.equal(30);
  });

  it("lets a part below the zone overhang on its own side", () => {
    const { result } = space(
      pathOf(rect(100, -10, 200, 510), rect(50, -200, 100, -100))
    );
    expect(result.lsb).to.equal(30);
    expect(result.rsb).to.equal(80);
  });

  it("counts an empty row inside the zone as white", () => {
    const { result } = space(
      pathOf(rect(100, -10, 200, 300), rect(100, 400, 200, 510))
    );
    expect(result.lsb).to.equal(75);
    expect(result.rsb).to.equal(75);
  });

  it("counts the rows a short glyph leaves empty in the zone as white", () => {
    const { result } = space(pathOf(rect(100, 197, 200, 303)));
    expect(result.lsb).to.be.within(29, 35);
    expect(result.rsb).to.be.within(29, 35);
  });

  it("reports a glyph with no outline in the zone", () => {
    const { result } = space(pathOf(rect(100, 600, 200, 700)));
    expect(result.noRefIntersections).to.equal(true);
    expect(result.lsb).to.equal(null);
  });

  it("recovers the area that gives the current spacing", () => {
    const path = pathOf(rect(30, -10, 130, 510));
    const engine = new LetterspacerEngine({ area: 400, depth: 15 }, METRICS);
    // Sidebearings of 30 and 40 ask for 150 and 200, and the sides average.
    expect(engine.areaFromCurrentSpacing(path, 170, 0, 500, 1)).to.be.closeTo(
      175,
      1e-6
    );
    expect(engine.areaFromCurrentSpacing(path, 170, 0, 500, 1.25)).to.be.closeTo(
      140,
      1e-6
    );
  });

  it("reads the current spacing back from the zone, not the overhang", () => {
    const path = pathOf(rect(30, -10, 130, 510), rect(130, 600, 180, 700));
    const engine = new LetterspacerEngine({ area: 400, depth: 15 }, METRICS);
    // On the right, 40 from the overhang is 90 from the stem: 150 and 450.
    expect(engine.areaFromCurrentSpacing(path, 220, 0, 500, 1)).to.be.closeTo(
      300,
      1e-6
    );
  });
});

describe("letterspacer-engine closeCountersAt45", () => {
  const xs = (points) => points.map((point) => point.x);
  const row = (...values) => values.map((x, i) => ({ x, y: i * 5 }));

  it("limits a left margin moving inward going up", () => {
    expect(xs(closeCountersAt45(row(0, 20, 20), 5, true))).to.deep.equal([0, 5, 10]);
  });

  it("limits a left margin moving inward going down", () => {
    expect(xs(closeCountersAt45(row(20, 20, 0), 5, true))).to.deep.equal([10, 5, 0]);
  });

  it("limits a right margin moving inward in both directions", () => {
    expect(xs(closeCountersAt45(row(100, 80, 80), 5, false))).to.deep.equal([
      100, 95, 90,
    ]);
    expect(xs(closeCountersAt45(row(80, 80, 100), 5, false))).to.deep.equal([
      90, 95, 100,
    ]);
  });

  it("leaves a margin inside the 45 degree limit alone", () => {
    expect(xs(closeCountersAt45(row(0, 3, 6), 5, true))).to.deep.equal([0, 3, 6]);
  });
});

describe("letterspacer-engine planSpacingWrite", () => {
  const base = { xMin: 10, xMax: 110, xAdvance: 130, lsb: 30, rsb: 40 };

  it("moves the outline to the left sidebearing and sets the advance", () => {
    expect(
      planSpacingWrite({ ...base, writeLeft: true, writeRight: true })
    ).to.deep.equal({ deltaX: 20, xAdvance: 170 });
  });

  it("keeps the right margin when only the left side is written", () => {
    expect(
      planSpacingWrite({ ...base, writeLeft: true, writeRight: false })
    ).to.deep.equal({ deltaX: 20, xAdvance: 150 });
  });

  it("does not move the outline when only the right side is written", () => {
    expect(
      planSpacingWrite({ ...base, writeLeft: false, writeRight: true })
    ).to.deep.equal({ deltaX: 0, xAdvance: 150 });
  });

  it("rounds a fractional move and advance up", () => {
    expect(
      planSpacingWrite({
        ...base,
        xMin: 10.4,
        xMax: 110.4,
        writeLeft: true,
        writeRight: true,
      })
    ).to.deep.equal({ deltaX: 20, xAdvance: 171 });
  });

  it("leaves a layer with no advance without one", () => {
    expect(
      planSpacingWrite({
        ...base,
        xAdvance: undefined,
        writeLeft: true,
        writeRight: false,
      })
    ).to.deep.equal({ deltaX: 20, xAdvance: undefined });
  });
});

describe("letterspacer-engine applyManualReference", () => {
  const auto = { referenceGlyph: "H", factor: 1.25 };

  it("keeps the multiplier when a reference is typed", () => {
    expect(applyManualReference(auto, "O")).to.deep.equal({
      referenceGlyph: "O",
      factor: 1.25,
    });
  });

  it("uses the automatic reference when none is typed", () => {
    expect(applyManualReference(auto, "  ")).to.deep.equal(auto);
    expect(applyManualReference(auto, undefined)).to.deep.equal(auto);
  });
});

describe("letterspacer-engine compensateComponentsForBaseShift", () => {
  const component = (name, fields = {}) => ({
    name,
    transformation: { ...getDecomposedIdentity(), ...fields },
  });

  it("moves a component of the base back by the base's shift", () => {
    const layerGlyph = {
      components: [component("a", { translateX: 5 }), component("acute")],
    };
    compensateComponentsForBaseShift(layerGlyph, "a", 10);
    expect(layerGlyph.components[0].transformation.translateX).to.equal(-5);
    expect(layerGlyph.components[1].transformation.translateX).to.equal(0);
  });

  it("scales the move back by a scaled component", () => {
    const layerGlyph = { components: [component("a", { scaleX: 0.5 })] };
    compensateComponentsForBaseShift(layerGlyph, "a", 10);
    expect(layerGlyph.components[0].transformation.translateX).to.equal(-5);
  });

  it("follows a rotated component", () => {
    const layerGlyph = { components: [component("a", { rotation: 90 })] };
    compensateComponentsForBaseShift(layerGlyph, "a", 10);
    const { translateX, translateY } = layerGlyph.components[0].transformation;
    expect(translateX).to.be.closeTo(0, 1e-9);
    expect(translateY).to.be.closeTo(-10, 1e-9);
  });

  it("reports whether it moved anything", () => {
    expect(
      compensateComponentsForBaseShift({ components: [component("acute")] }, "a", 10)
    ).to.equal(false);
    expect(
      compensateComponentsForBaseShift({ components: [component("a")] }, "a", 10)
    ).to.equal(true);
  });
});
