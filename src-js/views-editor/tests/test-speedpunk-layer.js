import { expect } from "chai";
import {
  cachedSpeedPunkSamples,
  computeSpeedPunkSamples,
  calculateSegmentBudget,
  speedPunkStepRung,
} from "@fontra/core/curvature.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { mulScalar } from "@fontra/core/var-funcs.js";
import { labelOverComb } from "@fontra/core/canvas-labels.js";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= {};
window.addEventListener ??= () => {};
window.removeEventListener ??= () => {};
globalThis.Path2D ??= class {};

const { visualizationLayerDefinitions } =
  await import("../src/visualization-layer-definitions.js");

describe("Speedpunk layer sampling during zoom", () => {
  it("preserves the established sample density and comb across zoom levels", () => {
    const definition = visualizationLayerDefinitions.find(
      (d) => d.identifier === "fontra.curvature"
    );
    const path = VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 100, type: "cubic" },
          { x: 100, y: 100, type: "cubic" },
          { x: 100, y: 0 },
        ],
        isClosed: true,
      },
    ]);
    const owner = {};
    function sample(zoomFactor, holdRung) {
      const parameters = {
        ...mulScalar(definition.screenParameters || {}, 1 / zoomFactor),
        ...definition.glyphParameters,
      };
      return cachedSpeedPunkSamples(
        owner,
        () => path,
        { ...parameters, zoomFactor },
        "",
        { holdRung }
      );
    }
    for (const zoomFactor of [0.25, 1, 4, 16, 64, 100, 200]) {
      const legacy = {
        ...definition.screenParameters,
        baseSegmentBudget: 600 / zoomFactor,
        minSegmentsPerCurve: 5 / zoomFactor,
        zoomFactor,
      };
      const expected = computeSpeedPunkSamples(path, {
        ...legacy,
        contourSegmentBudget: speedPunkStepRung(
          calculateSegmentBudget(1, zoomFactor, legacy.baseSegmentBudget, 1)
        ),
      });
      expect(
        sample(zoomFactor, false),
        `settled density at ${zoomFactor}`
      ).to.deep.equal(expected);
    }
  });

  it("reuses drawn paths when panning and moves their label bounds with them", async () => {
    const originalPath2D = globalThis.Path2D;
    globalThis.Path2D = class {
      points = [];
      moveTo(x, y) {
        this.points.push({ x, y });
      }
      lineTo(x, y) {
        this.points.push({ x, y });
      }
      closePath() {}
      addPath(path) {
        this.points.push(...path.points);
      }
    };
    try {
      const definition = visualizationLayerDefinitions.find(
        (d) => d.identifier === "fontra.curvature"
      );
      const glyph = {
        path: VarPackedPath.fromUnpackedContours([
          {
            points: [
              { x: 0, y: 0 },
              { x: 0, y: 100, type: "cubic" },
              { x: 100, y: 100, type: "cubic" },
              { x: 100, y: 0 },
            ],
            isClosed: true,
          },
        ]),
      };
      let pan = 0;
      let scale = 0.5;
      let hits = 0;
      let filled = [];
      const stack = [];
      const ctx = {
        getTransform: () => ({
          a: scale,
          b: 0,
          c: 0,
          d: scale,
          e: pan,
          f: 0,
          transformPoint: ({ x, y }) => ({ x: x * scale + pan, y: y * scale }),
        }),
        save() {
          stack.push(pan);
        },
        restore() {
          pan = stack.pop();
        },
        setTransform(m) {
          pan = m.e;
        },
        fill(path) {
          filled.push(path);
        },
        isPointInPath() {
          hits++;
          return true;
        },
      };
      const draw = () =>
        definition.draw({
          context: ctx,
          positionedGlyph: { glyph },
          parameters: {
            ...definition.screenParameters,
            colorStops: ["#000000", "#ffffff"],
          },
          model: { sceneSettings: {} },
          controller: { magnification: 1 },
        });
      draw();
      const first = filled;
      expect(first.length).to.be.greaterThan(0);
      const point = first[0].points[0];
      expect(labelOverComb(ctx, point.x, point.y, 1, 1)).to.equal(true);
      filled = [];
      scale = 1;
      draw();
      expect(filled.length).to.be.greaterThan(first.length);
      const closePaths = filled;
      filled = [];
      pan += 10;
      draw();
      expect(filled.length).to.equal(closePaths.length);
      filled.forEach((path, i) => expect(path).to.equal(closePaths[i]));
      scale = 0.5;
      await Promise.resolve();
      pan = 10000;
      filled = [];
      draw();
      expect(filled.length).to.equal(first.length);
      filled.forEach((path, i) => expect(path).to.equal(first[i]));
      hits = 0;
      expect(labelOverComb(ctx, point.x - pan, point.y, 1, 1)).to.equal(false);
      expect(hits).to.equal(0);
      expect(labelOverComb(ctx, point.x, point.y, 1, 1)).to.equal(true);
    } finally {
      globalThis.Path2D = originalPath2D;
    }
  });

  it("tests a label only against the comb piece under it", async () => {
    const originalPath2D = globalThis.Path2D;
    globalThis.Path2D = class {
      points = [];
      moveTo(x, y) {
        this.points.push({ x, y });
      }
      lineTo(x, y) {
        this.points.push({ x, y });
      }
      closePath() {}
      addPath(path) {
        this.points.push(...path.points);
      }
    };
    try {
      const definition = visualizationLayerDefinitions.find(
        (d) => d.identifier === "fontra.curvature"
      );
      const contourAt = (x) => ({
        points: [
          { x, y: 0 },
          { x, y: 100, type: "cubic" },
          { x: x + 100, y: 100, type: "cubic" },
          { x: x + 100, y: 0 },
        ],
        isClosed: true,
      });
      const glyph = {
        path: VarPackedPath.fromUnpackedContours([contourAt(0), contourAt(5000)]),
      };
      const transform = {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: 0,
        transformPoint: ({ x, y }) => ({ x, y }),
      };
      const tested = [];
      const ctx = {
        getTransform: () => transform,
        save() {},
        restore() {},
        setTransform() {},
        fill() {},
        isPointInPath(path) {
          tested.push(path);
          return true;
        },
      };
      definition.draw({
        context: ctx,
        positionedGlyph: { glyph },
        parameters: {
          ...definition.screenParameters,
          colorStops: ["#000000", "#ffffff"],
        },
        model: { sceneSettings: {} },
        controller: { magnification: 1 },
      });
      expect(labelOverComb(ctx, 2500, 50, 1, 1)).to.equal(false);
      expect(tested).to.have.length(0);
      expect(labelOverComb(ctx, 50, 50, 1, 1)).to.equal(true);
      expect(tested.length).to.be.greaterThan(0);
      for (const path of tested) {
        expect(path.points.every(({ x }) => x < 1000)).to.equal(true);
      }
      await Promise.resolve();
    } finally {
      globalThis.Path2D = originalPath2D;
    }
  });
});
