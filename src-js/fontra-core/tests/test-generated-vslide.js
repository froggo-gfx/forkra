import { Bezier } from "bezier-js";
import { expect } from "chai";
import { generateFromRibbon } from "../src/ribbon-generator.js";
import { normalizeRibbonData } from "../src/ribbon-model.js";

// A V-slide keeps the outline: every sample of the slid outline lies on the unslid one.
function ribbon(middle = {}, end = {}) {
  return normalizeRibbonData({
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 60,
        points: [
          { id: 2, x: 0, y: 0 },
          { id: 3, x: 60, y: 120, type: "cubic" },
          { id: 4, x: 180, y: 160, type: "cubic" },
          { id: 5, x: 260, y: 160, smooth: true, ...middle },
          { id: 6, x: 340, y: 160, type: "cubic" },
          { id: 7, x: 440, y: 120, type: "cubic" },
          { id: 8, x: 500, y: 0, ...end },
        ],
      },
    ],
  });
}

function curves(points) {
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const segment = [0, 1, 2, 3].map((k) => points[(i + k) % points.length]);
    if (!segment[0].type && segment[1].type && segment[2].type && !segment[3].type)
      result.push(new Bezier(segment));
  }
  return result;
}

function departure(slid, plain) {
  const reference = curves(plain);
  let worst = 0;
  for (const curve of curves(slid))
    for (let j = 0; j <= 40; j++) {
      const p = curve.get(j / 40);
      worst = Math.max(worst, Math.min(...reference.map((c) => c.project(p).d)));
    }
  return worst;
}

function onCurve(result, predicate) {
  const map = result.provenance[0].pointMap;
  return result.contours[0].points.find((p, i) => !p.type && predicate(map[i]));
}

describe("V-slide of generated points", () => {
  it("slides a edgePoint's generated on-curve along its own outline", () => {
    const plain = generateFromRibbon(ribbon());
    for (const side of ["left", "right"])
      for (const value of [-0.4, 0.3]) {
        const slid = generateFromRibbon(ribbon({ vSlide: { [side]: value } }));
        expect(slid.contours[0].points).to.have.length(plain.contours[0].points.length);
        const at = (result) =>
          onCurve(
            result,
            (m) => m?.ribbonPointId === 5 && m.side === side && m.role === "onCurve"
          );
        const moved = Math.hypot(at(slid).x - at(plain).x, at(slid).y - at(plain).y);
        expect(moved, `${side} ${value}`).to.be.greaterThan(10);
        expect(
          departure(slid.contours[0].points, plain.contours[0].points),
          `${side} ${value}`
        ).to.be.below(1.5);
      }
  });

  it("lands every point it moves on whole units, like a drawn V-slide", () => {
    const cases = [
      [{}, {}, { vSlide: { left: 0.337 } }, {}],
      [{}, {}, { vSlide: { right: -0.413 } }, {}],
    ];
    for (const [plainMiddle, plainEnd, slidMiddle, slidEnd] of cases) {
      const plain = generateFromRibbon(ribbon(plainMiddle, plainEnd)).contours[0];
      const slid = generateFromRibbon(ribbon(slidMiddle, slidEnd)).contours[0];
      let movedCount = 0;
      let offGrid = 0;
      slid.points.forEach((point, i) => {
        const before = plain.points[i];
        if (point.x === before.x && point.y === before.y) return;
        movedCount++;
        if (Number.isInteger(point.x) && Number.isInteger(point.y)) return;
        expect(point.type, `${i}`).to.equal("cubic");
        offGrid++;
      });
      expect(movedCount).to.be.greaterThan(0);
      expect(offGrid).to.be.at.most(1);
    }
  });

  it("slides the same way along the ribbon on both sides", () => {
    const plain = generateFromRibbon(ribbon());
    const at = (result, side) =>
      onCurve(
        result,
        (m) => m?.ribbonPointId === 5 && m.side === side && m.role === "onCurve"
      );
    for (const side of ["left", "right"]) {
      const slid = generateFromRibbon(ribbon({ vSlide: { [side]: 0.3 } }));
      expect(at(slid, side).x, side).to.be.greaterThan(at(plain, side).x);
    }
  });

  it("V-slides no bulb point: the fillet follows the easing slider alone", () => {
    const cap = { capStyle: "drop", capBallEasing: 0.5, capBallSide: "right" };
    const plain = generateFromRibbon(ribbon({}, cap));
    expect(
      plain.provenance[0].pointMap.filter((m) => m?.bulbSlot === "onCurve")
    ).to.have.length(6);
    for (const role of ["entry", "bottom", "side", "neck"]) {
      const ignored = generateFromRibbon(
        ribbon({}, { ...cap, capBallEdits: { [role]: { vslide: 0.3 } } })
      );
      expect(ignored.contours).to.deep.equal(plain.contours);
    }
  });
});

describe("V-slide of generated points, through the editor's entry", () => {
  before(() => {
    globalThis.window = globalThis.window ?? { coarseGridSpacing: 1, event: null };
  });

  async function layerWith(data) {
    const { VarPackedPath } = await import("../src/var-path.js");
    const { setRibbonData } = await import("../src/ribbon-model.js");
    const { editRibbon } = await import("../../views-editor/src/ribbon-editing.js");
    const layer = {
      path: new VarPackedPath(),
      components: [],
      anchors: [],
      guidelines: [],
      customData: {},
    };
    setRibbonData(layer, data);
    editRibbon(layer, () => {});
    return layer;
  }

  async function drag(layer, key, from, to) {
    const { applyChange } = await import("../src/changes.js");
    const { getRibbonData } = await import("../src/ribbon-model.js");
    const { createPointSlideTargetEntries, getPointSlideBehaviorName } =
      await import("../../views-editor/src/point-slide-editing.js");
    const selection = new Set([key]);
    expect(
      getPointSlideBehaviorName({ pointSlideMode: true }, new Set(), selection, layer)
    ).to.be.a("string");
    const entries = createPointSlideTargetEntries(layer, selection, {
      referenceRibbonData: getRibbonData(layer),
      initialPointer: from,
      isPrimary: true,
      session: {},
    });
    expect(entries).to.have.length(1);
    applyChange(
      layer,
      entries[0].makeChangeForDelta({ x: to.x - from.x, y: to.y - from.y })
    );
  }

  function pathPoint(layer, predicate) {
    const { getRibbonData } = globalThis.__model;
    const entry = getRibbonData(layer).generated[0];
    const index = entry.pointMap.findIndex(predicate);
    return layer.path.getPoint(
      layer.path.getAbsolutePointIndex(entry.pathContourIndex, index)
    );
  }

  before(async () => {
    globalThis.__model = await import("../src/ribbon-model.js");
  });

  it("Alt-slides W, the wall point at the bulb's neck, without its bulb-side handle", async () => {
    const { editRibbon } = await import("../../views-editor/src/ribbon-editing.js");
    const end = { capStyle: "drop", capBallEasing: 0.5, capBallSide: "left" };
    const isW = (m) =>
      m?.ribbonPointId === 5 && m.side === "right" && m.role === "onCurve";
    const wAndHandle = (contour, map) => {
      const n = contour.length;
      const i = map.findIndex(isW);
      const j = [(i + 1) % n, (i - 1 + n) % n].find((k) => map[k]?.ribbonPointId === 8);
      return [contour[i], contour[j]];
    };
    const fromPath = (layer) => {
      const entry = globalThis.__model.getRibbonData(layer).generated[0];
      const contour = layer.path.getUnpackedContour(entry.pathContourIndex).points;
      return wAndHandle(contour, entry.pointMap);
    };
    const layer = await layerWith(ribbon({}, end));
    const [w0, h0] = fromPath(layer);
    editRibbon(layer, (ribbon) => {
      ribbon.contours[0].points.find((p) => p.id === 5).nudge = {
        left: 0,
        right: 15,
      };
    });
    const [w1, h1] = fromPath(layer);
    expect(Math.hypot(w1.x - w0.x, w1.y - w0.y)).to.be.greaterThan(10);
    expect(h1).to.deep.equal(h0);
    const fresh = generateFromRibbon(ribbon({ nudge: { left: 0, right: 15 } }, end));
    const [w2, h2] = wAndHandle(fresh.contours[0].points, fresh.provenance[0].pointMap);
    expect([w2.x, w2.y]).to.deep.equal([w1.x, w1.y]);
    expect([h2.x, h2.y]).to.deep.equal([h0.x, h0.y]);
  });

  it("slides a edgePoint's generated on-curve to where the pointer projects", async () => {
    const layer = await layerWith(ribbon());
    const outline = curves(generateFromRibbon(ribbon()).contours[0].points);
    const isLeft = (m) =>
      m?.ribbonPointId === 5 && m.side === "left" && m.role === "onCurve";
    const start = pathPoint(layer, isLeft);
    const pointer = { x: start.x + 40, y: start.y + 3 };
    await drag(layer, "editableGeneratedPoint/1/5/left", start, pointer);
    const end = pathPoint(layer, isLeft);
    expect(end.x).to.be.greaterThan(start.x + 25);
    const projected = Math.min(...outline.map((curve) => curve.project(pointer).d));
    expect(Math.hypot(end.x - pointer.x, end.y - pointer.y)).to.be.below(projected + 1);
    const point = globalThis.__model
      .getRibbonData(layer)
      .contours[0].points.find((p) => p.id === 5);
    expect(point.vSlide.left).to.be.greaterThan(0);
  });

  it("does not slide the fillet's ends", async () => {
    const { getRibbonData } = globalThis.__model;
    const { createPointSlideTargetEntries, getPointSlideBehaviorName } =
      await import("../../views-editor/src/point-slide-editing.js");
    for (const capBallEasing of [0, 0.5]) {
      const layer = await layerWith(
        ribbon({}, { capStyle: "drop", capBallEasing, capBallSide: "left" })
      );
      for (const role of ["apex", "neck", "inner-wall"]) {
        const selection = new Set([`editableGeneratedPoint/1/8/bulb-${role}`]);
        expect(
          getPointSlideBehaviorName(
            { pointSlideMode: true },
            new Set(),
            selection,
            layer
          ),
          role
        ).to.equal(null);
        expect(
          createPointSlideTargetEntries(layer, selection, {
            referenceRibbonData: getRibbonData(layer),
            initialPointer: { x: 0, y: 0 },
            isPrimary: true,
            session: {},
          }),
          role
        ).to.have.length(0);
      }
    }
  });
});
