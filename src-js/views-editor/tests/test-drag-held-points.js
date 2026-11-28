import { resetSnapParameters } from "@fontra/core/snapping.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

globalThis.localStorage ??= {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
globalThis.window ??= {};
globalThis.window.addEventListener ??= () => {};
globalThis.window.removeEventListener ??= () => {};
globalThis.Path2D ??= class {};

const { EditBehaviorFactory } = await import("../src/edit-behavior.js");
const { SnappingSession, draggedSnapPositions, landedSnapAnchors } =
  await import("../src/snapping-interactions.js");
const { SceneModel } = await import("../src/scene-model.js");

function makeSetup() {
  const path = VarPackedPath.fromUnpackedContours([
    {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100, smooth: true },
        { x: 150, y: 150, type: "cubic" },
        { x: 200, y: 220, type: "cubic" },
        { x: 300, y: 300 },
      ],
      isClosed: false,
    },
    { points: [{ x: 171, y: 400 }], isClosed: false },
  ]);
  const glyph = { path, guidelines: [], components: [], anchors: [] };
  const selection = new Set(["point/2"]);
  const controller = {
    onePixelUnit: 1,
    selection,
    sceneSettings: { snappingEnabled: true },
    sceneModel: {
      getSelectedPositionedGlyph: () => ({ glyph, x: 0, y: 0 }),
      fontSourceInstance: {},
    },
  };
  const behavior = new EditBehaviorFactory(glyph, selection).getBehavior("default");
  const anchorsFor = (delta) =>
    landedSnapAnchors(draggedSnapPositions(controller, glyph), delta, (probe) =>
      behavior.pointPositionsForDelta(probe)
    );
  return { controller, behavior, anchorsFor };
}

describe("snapping a point the rules hold back", () => {
  const realNow = Date.now;
  beforeEach(() => {
    resetSnapParameters();
    let now = 1000;
    Date.now = () => (now += 100);
  });
  afterEach(() => {
    Date.now = realNow;
    resetSnapParameters();
  });

  it("reads the anchor where the handle lands, on the line it can travel", () => {
    const [anchor] = makeSetup().anchorsFor({ x: 0, y: 40 });
    expect(anchor.x).to.be.closeTo(170, 1e-9);
    expect(anchor.y).to.be.closeTo(170, 1e-9);
    expect(anchor.constraint.dx).to.be.closeTo(Math.SQRT1_2, 1e-9);
    expect(anchor.constraint.dy).to.be.closeTo(Math.SQRT1_2, 1e-9);
  });

  it("lands the handle on the target the correction aims at", () => {
    const { controller, behavior, anchorsFor } = makeSetup();
    const session = new SnappingSession(controller, { excludePointIndices: [2] });
    session.resolveSet(anchorsFor({ x: 0, y: 0 }), { x: 150, y: 150 });
    const delta = { x: 0, y: 40 };
    const correction = session.resolveSet(anchorsFor(delta), { x: 150, y: 190 });
    expect(session.held?.candidate.source.id).to.equal("point/5");
    const landed = behavior
      .pointPositionsForDelta({ x: delta.x + correction.x, y: delta.y + correction.y })
      .get(2);
    expect(landed.x).to.be.closeTo(171, 1e-9);
    expect(landed.y).to.be.closeTo(171, 1e-9);
  });

  it("follows the pointer where the rules do not place the point", () => {
    const anchors = landedSnapAnchors(
      [{ x: 10, y: 20, key: "1/2" }],
      { x: 5, y: 5 },
      () => new Map()
    );
    expect(anchors).to.deep.equal([{ x: 15, y: 25 }]);
  });

  it("marks a point the rules do not move as fixed", () => {
    const still = new Map([[0, { x: 1, y: 2 }]]);
    const [anchor] = landedSnapAnchors(
      [{ x: 1, y: 2, key: 0 }],
      { x: 5, y: 5 },
      () => still
    );
    expect(anchor.fixed).to.equal(true);
  });
});

describe("handles during a drag", () => {
  const hidden = (name) =>
    Object.getOwnPropertyDescriptor(
      SceneModel.prototype,
      "handlesHiddenForDrag"
    ).get.call({ ribbonDragBehaviorName: name });

  it("hides them under A, S and D, on the ribbon and on basic geometry", () => {
    for (const name of [
      "fixed-edge-point",
      "fixed-edge-point-compress",
      "fixed-edge-point-independent",
      "fixed-edge-point-compress-independent",
      "edge-point-independent",
      "ribbon-distribute",
      "base-expand",
    ]) {
      expect(hidden(name), name).to.equal(true);
    }
  });

  it("keeps them for every other drag and with no drag", () => {
    for (const name of [
      "default",
      "edge-point-default",
      "edge-point-tangent",
      undefined,
    ]) {
      expect(hidden(name), name).to.equal(false);
    }
  });
});
