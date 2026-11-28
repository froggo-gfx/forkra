import { generateFromRibbon } from "@fontra/core/ribbon-generator.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";
import { describePointInfo } from "../src/point-info.js";

function pathOf(points, isClosed = false) {
  return VarPackedPath.fromUnpackedContours([{ points, isClosed }]);
}

const basicPath = pathOf([
  { x: 0, y: 0 },
  { x: 100, y: 0, smooth: true },
  { x: 155, y: 0, type: "cubic" },
  { x: 200, y: 45, type: "cubic" },
  { x: 200, y: 100 },
]);

function describeBasic(selection, extra = {}) {
  return describePointInfo({ path: basicPath }, null, {
    selection: new Set(selection),
    hoverSelection: new Set(),
    ...extra,
  });
}

const parameter = (info, label) =>
  info.parameters.find((item) => item.label === label)?.value;

function makeRibbon(point0 = {}, point1 = {}) {
  const ribbonData = {
    version: 1,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 80,
        capStyle: "round",
        points: [
          { id: 10, x: 0, y: 0, ...point0 },
          { id: 11, x: 40, y: 0, type: "cubic" },
          { id: 12, x: 80, y: 40, type: "cubic" },
          { id: 13, x: 80, y: 100, ...point1 },
        ],
      },
    ],
  };
  const { contours, provenance } = generateFromRibbon(ribbonData);
  ribbonData.generated = provenance.map((entry, pathContourIndex) => ({
    ...entry,
    pathContourIndex,
  }));
  return { ribbonData, path: VarPackedPath.fromUnpackedContours(contours) };
}

describe("describePointInfo", () => {
  it("shows nothing when no point is involved", () => {
    expect(describeBasic([])).to.equal(null);
    expect(describeBasic(["component/0"])).to.equal(null);
  });

  it("names a basic on-curve's character and gives it no parameters", () => {
    const corner = describeBasic(["point/0"]);
    expect(corner.title).to.equal("point");
    expect(corner.coordinates).to.deep.equal([{ number: 0, x: 0, y: 0 }]);
    expect(corner.tags).to.deep.equal(["on-curve", "corner"]);
    expect(corner.parameters).to.deep.equal([]);
    expect(describeBasic(["point/1"]).tags).to.deep.equal(["on-curve", "tension"]);
  });

  it("measures a basic off-curve without deltas", () => {
    const info = describeBasic(["point/2"]);
    expect(info.tags).to.deep.equal(["off-curve"]);
    expect(parameter(info, "distance")).to.equal("55");
    expect(parameter(info, "tension")).to.equal("0.55");
    expect(parameter(info, "angle")).to.equal("0°");
  });

  it("reads two adjacent on-curves as a segment", () => {
    const line = describeBasic(["point/0", "point/1"]);
    expect(line.title).to.equal("segment");
    expect(line.tags).to.deep.equal(["straight"]);
    expect(parameter(line, "length")).to.equal("100");
    expect(parameter(line, "angle")).to.equal("0°");

    const curve = describeBasic(["point/1", "point/4"]);
    expect(curve.tags).to.deep.equal(["curved"]);
    expect(parameter(curve, "curvature")).to.equal("0.55");
  });

  it("disables everything else with several points", () => {
    for (const selection of [
      ["point/0", "point/4"],
      ["point/0", "point/1", "point/4"],
      ["point/1", "point/2"],
    ]) {
      const info = describeBasic(selection);
      expect(info.disabled).to.equal(true);
      expect(info.title).to.equal("multiple");
      expect(info.coordinates).to.have.length(2);
    }
  });

  it("prefers the hover over the selection", () => {
    const info = describeBasic(["point/0", "point/1"], {
      hoverSelection: new Set(["point/2"]),
    });
    expect(info.tags).to.deep.equal(["off-curve"]);
  });

  it("disables quadratic segments and handles", () => {
    const path = pathOf([
      { x: 0, y: 0 },
      { x: 50, y: 50, type: "quad" },
      { x: 100, y: 0 },
    ]);
    const describe = (selection) =>
      describePointInfo({ path }, null, {
        selection: new Set(selection),
        hoverSelection: new Set(),
      });
    for (const [selection, title] of [
      [["point/1"], "point"],
      [["point/0", "point/2"], "segment"],
    ]) {
      const info = describe(selection);
      expect(info.disabled).to.equal(true);
      expect(info.title).to.equal(title);
      expect(info.message).to.equal("quadratic");
    }
  });

  it("gives a ribbon on-curve its total and side widths, and a terminal its style", () => {
    const { ribbonData, path } = makeRibbon({ width: { left: 50, right: 40 } });
    const info = describePointInfo({ path }, ribbonData, {
      selection: new Set(["ribbonPoint/1/10"]),
      hoverSelection: new Set(),
    });
    expect(info.tags).to.deep.equal(["on-curve", "ribbon", "corner"]);
    expect(parameter(info, "width")).to.equal("90 [50/40]");
    expect(info.parameters.find(({ label }) => label === "terminal").terminal).to.equal(
      "round"
    );
  });

  it("reads a ribbon segment from its two points", () => {
    const { ribbonData, path } = makeRibbon();
    const info = describePointInfo({ path }, ribbonData, {
      selection: new Set(["ribbonPoint/1/10", "ribbonPoint/1/13"]),
      hoverSelection: new Set(),
    });
    expect(info.title).to.equal("segment");
    expect(info.tags).to.deep.equal(["curved", "ribbon"]);
    expect(info.coordinates.map(({ number }) => number)).to.deep.equal([0, 3]);
  });

  it("shows a generated on-curve's side width, and its adjustments only when set", () => {
    const plain = makeRibbon({ width: { left: 50, right: 40 } });
    const select = (selection) => new Set(selection);
    const info = describePointInfo({ path: plain.path }, plain.ribbonData, {
      selection: select(["ribbonEdgePoint/1/10/left"]),
      hoverSelection: new Set(),
    });
    expect(info.tags).to.include("generated");
    expect(info.tags).not.to.include("adjusted");
    expect(parameter(info, "width")).to.equal("50");
    expect(parameter(info, "interpolation")).to.equal(undefined);
    expect(parameter(info, "slide")).to.equal(undefined);

    const adjusted = makeRibbon({
      width: { left: 50, right: 40 },
      nudge: { left: 12, right: 0 },
      vSlide: { left: 0.25, right: 0 },
    });
    const adjustedInfo = describePointInfo(
      { path: adjusted.path },
      adjusted.ribbonData,
      {
        selection: select(["ribbonEdgePoint/1/10/left"]),
        hoverSelection: new Set(),
      }
    );
    expect(adjustedInfo.tags).to.include("adjusted");
    expect(parameter(adjustedInfo, "interpolation")).to.equal("12");
    expect(parameter(adjustedInfo, "slide")).to.equal("25%");
  });

  describe("generated handle deltas", () => {
    const key = "editableGeneratedHandle/1/13/left/out";
    function describeHandle(handleOffset) {
      const ribbonData = {
        version: 1,
        contours: [
          {
            id: 1,
            closed: false,
            defaultWidth: 80,
            capStyle: "butt",
            points: [
              { id: 10, x: 0, y: 0 },
              { id: 11, x: 40, y: 0, type: "cubic" },
              { id: 12, x: 80, y: 40, type: "cubic" },
              {
                id: 13,
                x: 80,
                y: 100,
                ...(handleOffset ? { handleOffsets: { leftOut: handleOffset } } : {}),
              },
              { id: 14, x: 80, y: 160, type: "cubic" },
              { id: 15, x: 120, y: 200, type: "cubic" },
              { id: 16, x: 200, y: 200 },
            ],
          },
        ],
      };
      const { contours, provenance } = generateFromRibbon(ribbonData);
      ribbonData.generated = provenance.map((entry, pathContourIndex) => ({
        ...entry,
        pathContourIndex,
      }));
      return describePointInfo(
        { path: VarPackedPath.fromUnpackedContours(contours) },
        ribbonData,
        { selection: new Set([key]), hoverSelection: new Set() }
      );
    }

    it("shows no delta on an unadjusted handle", () => {
      const info = describeHandle();
      expect(info.tags).to.deep.equal(["off-curve", "generated"]);
      expect(parameter(info, "distance")).to.equal("39");
      expect(parameter(info, "angle")).to.equal("90°");
    });

    it("reads an attached handle's delta from its offset", () => {
      const info = describeHandle({ x: 0, y: 20 });
      expect(info.tags).to.deep.equal(["off-curve", "generated", "adjusted"]);
      expect(parameter(info, "distance")).to.equal("59 (+20)");
      expect(parameter(info, "angle")).to.equal("90°");
      expect(parameter(describeHandle({ x: 0, y: -20 }), "distance")).to.equal(
        "19 (-20)"
      );
    });

    it("reads a turn as an angle delta", () => {
      const info = describeHandle({ x: 0, y: 0, turn: 10, turnKeepsLength: true });
      expect(parameter(info, "distance")).not.to.contain("(");
      expect(parameter(info, "angle")).to.match(/\(\+10°\)$/);
    });

    it("gives a detached handle its absolute values and no delta", () => {
      const info = describeHandle({ x: 0, y: 30, detached: true });
      expect(info.tags).to.include("adjusted");
      expect(parameter(info, "distance")).to.equal("30");
      expect(parameter(info, "angle")).to.equal("90°");
    });
  });

  it("drops a hovered or selected point the regenerated path no longer has", () => {
    expect(describeBasic(["point/99"])).to.equal(null);
    expect(describeBasic([], { hoveredSegment: [98, 99] })).to.equal(null);
  });

  it("reads a hovered generated segment from its path indices", () => {
    const { ribbonData, path } = makeRibbon();
    const segment = [...path.iterContourDecomposedSegments(0)].find(
      ({ points }) => points.length === 4
    );
    const info = describePointInfo({ path }, ribbonData, {
      selection: new Set(),
      hoverSelection: new Set(),
      hoveredSegment: [
        segment.parentPointIndices[0],
        segment.parentPointIndices.at(-1),
      ],
    });
    expect(info.title).to.equal("segment");
    expect(info.tags).to.deep.equal(["curved", "generated"]);
    expect(parameter(info, "curvature")).to.match(/^\d\.\d\d$/);
  });
});
