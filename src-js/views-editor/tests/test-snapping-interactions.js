import {
  resetSnapParameters,
  setSnapParameter,
  makeLineCandidate,
  makePointCandidate,
  KIND,
} from "@fontra/core/snapping.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { setRibbonData } from "@fontra/core/ribbon-model.js";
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

const { SnappingSession, buildSnapScene } =
  await import("../src/snapping-interactions.js");
const { visualizationLayerDefinitions } =
  await import("../src/visualization-layer-definitions.js");
await import("../src/visualization-layer-snapping.js");

function controllerFor(points) {
  const glyph = {
    path: VarPackedPath.fromUnpackedContours(
      points.map((point) => ({ points: [point], isClosed: false }))
    ),
    guidelines: [],
  };
  return {
    onePixelUnit: 1,
    selection: new Set(),
    sceneSettings: { snappingEnabled: true },
    sceneModel: {
      getSelectedPositionedGlyph: () => ({ glyph, x: 0, y: 0 }),
      fontSourceInstance: {},
    },
  };
}

describe("snapping session targets and feedback", () => {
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

  it("publishes the source guide before capture", () => {
    const controller = controllerFor([{ x: 30, y: 0 }]);
    const session = new SnappingSession(controller);
    expect(session.resolve({ x: 0, y: 5 })).to.deep.equal({ x: 0, y: 5 });
    expect(controller.sceneModel.snapHeldCandidates).to.have.length(0);
    expect(controller.sceneModel.snapSuggestion?.source).to.include({ x: 30, y: 0 });
    expect(controller.sceneModel.snapIndicator.snapped).to.equal(false);
  });

  it("captures a real node and identifies the outline source", () => {
    const controller = controllerFor([{ x: 10, y: 10 }]);
    const session = new SnappingSession(controller);
    expect(session.resolve({ x: 11, y: 11 })).to.deep.equal({ x: 10, y: 10 });
    expect(controller.sceneModel.snapHeldCandidates[0].type).to.equal("point");
    expect(controller.sceneModel.snapHeldCandidates[0].source.id).to.equal("point/0");
    expect(controller.sceneModel.snapDebugReadout.source).to.equal("point/0");
  });

  it("snaps a group by a distant moving anchor and reports that anchor", () => {
    setSnapParameter("startTravelPixels", 0);
    const controller = controllerFor([
      { x: 1020, y: 1001 },
      { x: 50, y: 5 },
    ]);
    const session = new SnappingSession(controller);
    const delta = session.resolveSet(
      [
        { x: 0, y: 0 },
        { x: 1000, y: 1000 },
      ],
      { x: 0, y: 0 }
    );
    expect(delta).to.deep.equal({ x: 0, y: 1 });
    expect(controller.sceneModel.snapIndicator).to.include({
      x: 1000,
      y: 1001,
      snapped: true,
    });
    expect(controller.sceneModel.snapDebugReadout.byKind.orthogonal).to.be.above(0.97);
  });

  it("keeps the initial free travel before a group can acquire", () => {
    const controller = controllerFor([{ x: 30, y: 0 }]);
    const session = new SnappingSession(controller);
    expect(session.resolveSet([{ x: 0, y: 1 }], { x: 0, y: 1 })).to.deep.equal({
      x: 0,
      y: 0,
    });
    expect(controller.sceneModel.snapIndicator).to.equal(null);
    expect(session.resolveSet([{ x: 13, y: 1 }], { x: 13, y: 1 })).to.deep.equal({
      x: 0,
      y: -1,
    });
  });

  it("clears suggestions and holds when snapping is suppressed", () => {
    const controller = controllerFor([{ x: 30, y: 0 }]);
    const session = new SnappingSession(controller);
    session.resolve({ x: 0, y: 5 });
    session.suppressed = true;
    expect(session.resolve({ x: 0, y: 1 })).to.deep.equal({ x: 0, y: 1 });
    expect(controller.sceneModel.snapSuggestion).to.equal(null);
    expect(controller.sceneModel.snapIndicator).to.equal(null);
    expect(controller.sceneModel.snapHeldCandidates).to.deep.equal([]);
  });

  it("excludes moved indices without excluding another point at the same position", () => {
    const controller = controllerFor([
      { x: 10, y: 10 },
      { x: 10, y: 10 },
    ]);
    const scene = buildSnapScene(controller, [0]);
    expect(scene.points).to.have.length(1);
    expect(scene.points[0].id).to.equal("point/1");
  });

  it("keeps stationary ribbon sources and excludes the moved point and its edgePoints", () => {
    const controller = controllerFor([]);
    const glyph = controller.sceneModel.getSelectedPositionedGlyph().glyph;
    setRibbonData(glyph, {
      version: 1,
      nextId: 4,
      generated: [],
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 40,
          capStyle: "butt",
          points: [
            { id: 2, x: 0, y: 0, width: { left: 20, right: 20, linked: true } },
            { id: 3, x: 100, y: 0, width: { left: 20, right: 20, linked: true } },
          ],
        },
      ],
    });
    controller.selection.add("ribbonPoint/1/2");
    const scene = buildSnapScene(controller, []);
    expect(scene.points.map((point) => point.id)).to.have.members([
      "ribbonPoint/1/3",
      "leftEdgePoint/1/3",
      "rightEdgePoint/1/3",
    ]);
  });

  describe("while the drag carries geometry off", () => {
    const stroke = (startY, extraContours = []) => ({
      version: 1,
      nextId: 20,
      generated: [],
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 40,
          capStyle: "butt",
          points: [
            { id: 2, x: 0, y: startY, width: { left: 20, right: 20, linked: true } },
            { id: 3, x: 100, y: 0, width: { left: 20, right: 20, linked: true } },
          ],
        },
        ...extraContours,
      ],
    });
    const otherStroke = {
      id: 6,
      closed: false,
      defaultWidth: 40,
      capStyle: "butt",
      points: [
        { id: 7, x: 500, y: 0, width: { left: 20, right: 20, linked: true } },
        { id: 8, x: 600, y: 0, width: { left: 20, right: 20, linked: true } },
      ],
    };

    function dragStroke(extraContours) {
      setSnapParameter("startTravelPixels", 0);
      const controller = controllerFor([]);
      const glyph = controller.sceneModel.getSelectedPositionedGlyph().glyph;
      setRibbonData(glyph, stroke(0, extraContours));
      controller.selection.add("ribbonPoint/1/2");
      const session = new SnappingSession(controller);
      setRibbonData(glyph, stroke(100, extraContours));
      const point = { x: 250, y: 21 };
      return { controller, correction: session.resolveSet([point], point) };
    }

    it("takes no guide from where a neighbour's edge end was", () => {
      const { controller, correction } = dragStroke([]);
      expect(correction).to.deep.equal({ x: 0, y: 0 });
      expect(controller.sceneModel.snapSuggestion).to.equal(null);
    });

    it("still takes a guide from geometry that stayed put", () => {
      const { controller, correction } = dragStroke([otherStroke]);
      expect(correction).to.deep.equal({ x: 0, y: -1 });
      expect(controller.sceneModel.snapHeldCandidates[0].source.id).to.match(
        /EdgePoint\/6\//
      );
    });

    it("keeps a dragged cubic's own projection", () => {
      setSnapParameter("startTravelPixels", 0);
      const path = VarPackedPath.fromUnpackedContours([
        {
          points: [
            { x: 0, y: 0 },
            { x: 0, y: 30, type: "cubic" },
            { x: 30, y: 60, type: "cubic" },
            { x: 30, y: 90 },
          ],
          isClosed: false,
        },
      ]);
      const controller = controllerFor([]);
      controller.sceneModel.getSelectedPositionedGlyph().glyph.path = path;
      controller.sceneModel.snapCurvatureOnly = true;
      const session = new SnappingSession(controller, { excludePointIndices: [3] });
      path.setPointPosition(3, 30, 120);
      const point = { x: 26.5, y: 108 };
      session.resolveSet([point], point);
      expect(controller.sceneModel.snapHeldCandidates[0].type).to.equal("curve");
    });
  });
});

function drawTargets(model) {
  const arcs = [];
  const strokes = [];
  const stack = [];
  let path = [];
  const context = {
    globalAlpha: 1,
    save() {
      stack.push(this.globalAlpha);
    },
    restore() {
      this.globalAlpha = stack.pop();
    },
    beginPath() {
      path = [];
    },
    moveTo(x, y) {
      path.push([x, y]);
    },
    lineTo(x, y) {
      path.push([x, y]);
    },
    arc(x, y, radius) {
      arcs.push({ x, y, radius, alpha: this.globalAlpha });
    },
    stroke() {
      strokes.push([...path]);
    },
    getTransform() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    },
    setTransform() {},
    setLineDash() {},
  };
  const layer = visualizationLayerDefinitions.find(
    (def) => def.identifier === "fontra.snapping.guides"
  );
  layer.draw({
    context,
    model,
    parameters: { ...layer.screenParameters, ...layer.colors },
    controller: { getViewBox: () => ({ xMin: 0, yMin: 0, xMax: 100, yMax: 100 }) },
  });
  return { arcs, strokes };
}

describe("snap source markers", () => {
  it("draws a faint source marker with a preview guide", () => {
    const candidate = makeLineCandidate({
      x: 30,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const drawing = drawTargets({ snapSuggestion: candidate });
    expect(drawing.arcs).to.have.length(1);
    expect(drawing.arcs[0]).to.include({ x: 30, y: 0, alpha: 0.35 });
    expect(drawing.strokes.some((path) => path.length === 2)).to.equal(true);
  });

  it("draws a captured node marker without inventing a guide line", () => {
    const candidate = makePointCandidate({ x: 10, y: 20, kind: KIND.ORTHOGONAL });
    const drawing = drawTargets({ snapHeldCandidates: [candidate] });
    expect(drawing.arcs).to.have.length(1);
    expect(drawing.arcs[0]).to.include({ x: 10, y: 20, alpha: 1 });
    expect(drawing.strokes.some((path) => path.length === 2)).to.equal(false);
  });
});
