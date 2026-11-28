import {
  boxDistanceMeasures,
  calculateHandleMeasure,
  calculateProjectedDistanceComponents,
  handleGizmoLines,
  handleLabelGoesUp,
  drawHandleLabel,
  labelContourPieces,
  registerLabelArm,
  registerLabelContours,
} from "@fontra/core/distance-angle.js";
import { calculateSegmentTension } from "@fontra/core/tunni-calculations.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

describe("distance-angle measure helpers", () => {
  it("calculateProjectedDistanceComponents returns absolute deltas", () => {
    expect(
      calculateProjectedDistanceComponents({ x: 10, y: 20 }, { x: 13, y: 16 })
    ).deep.equals({
      dx: 3,
      dy: 4,
    });
    expect(
      calculateProjectedDistanceComponents({ x: 13, y: 16 }, { x: 10, y: 20 })
    ).deep.equals({
      dx: 3,
      dy: 4,
    });
  });

  it("calculateHandleMeasure returns distance/angle/tension for the start handle", () => {
    const seg = [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 200 },
      { x: 200, y: 200 },
    ];
    const m = calculateHandleMeasure(seg, "start");
    expect(m).to.not.equal(null);
    expect(m.distance).to.be.closeTo(100, 1e-6);
    expect(m.angle).to.be.closeTo(90, 1e-6);
    expect(m.tension).to.be.a("number");
  });

  it("calculateHandleMeasure reports per-handle tension, distinct from segment tension on an unbalanced curve", () => {
    // Start handle 50, end handle 100; both anchors 200 from the Tunni point (0, 200).
    const seg = [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 100, y: 200 },
      { x: 200, y: 200 },
    ];
    const start = calculateHandleMeasure(seg, "start");
    const end = calculateHandleMeasure(seg, "end");
    // Per-handle tension = handle length / (anchor -> Tunni point distance).
    expect(start.tension).to.be.closeTo(50 / 200, 1e-9);
    expect(end.tension).to.be.closeTo(100 / 200, 1e-9);
    expect(start.tension).to.not.be.closeTo(end.tension, 1e-6);
    const segmentTension = calculateSegmentTension(seg[1], seg[0], seg[2], seg[3]);
    expect(start.tension).to.not.be.closeTo(segmentTension, 1e-6);
  });

  it("calculateHandleMeasure measures the end handle from the end anchor", () => {
    const seg = [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 200 },
      { x: 200, y: 200 },
    ];
    const m = calculateHandleMeasure(seg, "end");
    expect(m.distance).to.be.closeTo(100, 1e-6);
  });

  it("calculateHandleMeasure rejects malformed input", () => {
    expect(calculateHandleMeasure(null, "start")).to.equal(null);
    expect(calculateHandleMeasure([{ x: 0, y: 0 }], "start")).to.equal(null);
    expect(
      calculateHandleMeasure(
        [
          { x: 0, y: 0 },
          { x: 0, y: 1 },
          { x: 1, y: 1 },
          { x: 1, y: 0 },
        ],
        "middle"
      )
    ).to.equal(null);
  });
});

describe("distance-angle — the distance from a selection to what is hovered", () => {
  const box = (xMin, yMin, xMax, yMax) => ({ xMin, yMin, xMax, yMax });
  const plain = (measures) =>
    measures.map(({ p1, p2, value, guide }) =>
      guide ? { p1, p2, value, guide } : { p1, p2, value }
    );

  it("measures one gap between boxes side by side, across their shared height", () => {
    expect(
      plain(boxDistanceMeasures(box(0, 0, 10, 10), box(30, 5, 40, 20)))
    ).to.deep.equal([{ p1: { x: 10, y: 7.5 }, p2: { x: 30, y: 7.5 }, value: 20 }]);
  });

  it("measures both gaps between diagonal boxes, with guides to the far box", () => {
    expect(
      plain(boxDistanceMeasures(box(0, 0, 10, 10), box(30, 40, 40, 50)))
    ).to.deep.equal([
      {
        p1: { x: 10, y: 5 },
        p2: { x: 30, y: 5 },
        value: 20,
        guide: { p1: { x: 30, y: 5 }, p2: { x: 30, y: 40 } },
      },
      {
        p1: { x: 5, y: 10 },
        p2: { x: 5, y: 40 },
        value: 30,
        guide: { p1: { x: 5, y: 40 }, p2: { x: 30, y: 40 } },
      },
    ]);
  });

  it("measures to each edge of a box the selection sits inside", () => {
    expect(
      plain(boxDistanceMeasures(box(10, 10, 20, 20), box(0, 0, 40, 40))).map(
        (measure) => measure.value
      )
    ).to.deep.equal([10, 20, 10, 20]);
  });

  it("leaves out an edge the two boxes share", () => {
    expect(
      plain(boxDistanceMeasures(box(0, 10, 20, 20), box(0, 0, 40, 40))).map(
        (measure) => measure.value
      )
    ).to.deep.equal([20, 10, 20]);
  });

  it("measures point to point as x and y", () => {
    expect(
      plain(boxDistanceMeasures(box(0, 0, 0, 0), box(30, 40, 30, 40))).map(
        (measure) => measure.value
      )
    ).to.deep.equal([30, 40]);
  });

  it("measures the same whichever way round the boxes are", () => {
    const a = box(0, 0, 10, 10);
    const b = box(30, 40, 40, 50);
    expect(boxDistanceMeasures(b, a).map((measure) => measure.value)).to.deep.equal(
      boxDistanceMeasures(a, b).map((measure) => measure.value)
    );
  });
});

describe("which side of its handle a label goes", () => {
  it("both horizontal handles of a smooth top point go above, whatever their slope", () => {
    const top = { x: 100, y: 700 };
    expect(handleLabelGoesUp({ x: 40, y: 701 }, top, { x: 0, y: 350 })).to.equal(true);
    expect(handleLabelGoesUp({ x: 160, y: 699 }, top, { x: 200, y: 350 })).to.equal(
      true
    );
  });

  it("a mostly vertical handle points the way", () => {
    const side = { x: 0, y: 350 };
    expect(handleLabelGoesUp({ x: 1, y: 420 }, side, { x: 100, y: 700 })).to.equal(
      true
    );
    expect(handleLabelGoesUp({ x: 1, y: 280 }, side, { x: 100, y: 0 })).to.equal(false);
  });
});

describe("handleGizmoLines", () => {
  it("carries the handle's length, then its tension", () => {
    expect(handleGizmoLines({ distance: 55.04, tension: 0.5523 })).to.deep.equal([
      "55.0",
      "0.55",
    ]);
  });

  it("uses an em dash when tension is unavailable", () => {
    for (const tension of [null, undefined])
      expect(handleGizmoLines({ distance: 10, tension })[1]).to.equal("\u2014");
  });
});

describe("registerLabelContours", () => {
  const cubics = (count) =>
    VarPackedPath.fromUnpackedContours(
      Array.from({ length: count }, (_, i) => ({
        points: [
          { x: 200 * i, y: 0 },
          { x: 200 * i, y: 100, type: "cubic" },
          { x: 200 * i + 100, y: 100, type: "cubic" },
          { x: 200 * i + 100, y: 0 },
        ],
        isClosed: false,
      }))
    );
  const contextWith = (matrix) => {
    const context = { reads: 0 };
    context.getTransform = () => {
      context.reads++;
      return matrix;
    };
    return context;
  };
  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
  const shift = { a: 1, b: 0, c: 0, d: 1, e: 10, f: 5 };

  it("reads the transform once per registration, frame after frame", async () => {
    const path = cubics(100);
    const context = contextWith(shift);
    for (let frame = 0; frame < 3; frame++) {
      const before = context.reads;
      registerLabelContours(context, path);
      expect(context.reads - before).to.equal(1);
      await nextFrame();
    }
  });

  it("places the pieces on screen through the transform", () => {
    const pieces = labelContourPieces(contextWith(shift), cubics(1));
    expect(pieces.length).to.equal(8);
    expect(pieces[0][0]).to.deep.equal({ x: 10, y: 5 });
    expect(pieces[7][1]).to.deep.equal({ x: 110, y: 5 });
  });

  it("samples again after the path is edited in place", async () => {
    const path = cubics(1);
    labelContourPieces(contextWith(shift), path);
    await nextFrame();
    path.coordinates[0] = 50;
    const pieces = labelContourPieces(contextWith(shift), path);
    expect(pieces[0][0]).to.deep.equal({ x: 60, y: 5 });
  });
});

describe("drawHandleLabel placement", () => {
  const makeContext = (scale) => {
    let m = { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 };
    const stack = [];
    const context = {
      drawn: [],
      getTransform: () => m,
      save: () => stack.push(m),
      restore: () => (m = stack.pop()),
      scale: (x, y) => (m = { ...m, a: m.a * x, b: m.b * x, c: m.c * y, d: m.d * y }),
      measureText: () => ({ width: 10 }),
      fillText: (text, x, y) => context.drawn.push(Math.round(m.b * x + m.d * y + m.f)),
    };
    return context;
  };
  const line = (y) =>
    VarPackedPath.fromUnpackedContours([
      {
        points: [
          { x: -1000, y },
          { x: 2000, y },
        ],
        isClosed: false,
      },
    ]);
  const handle = { x: 100, y: 100 };
  const onCurve = { x: 100, y: 50 };
  const place = (context, contourY = null) => {
    if (contourY !== null) registerLabelContours(context, line(contourY));
    drawHandleLabel(context, handle, onCurve, ["1"], "#000");
    return context.drawn.at(-1);
  };
  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
  const ZOOMED_OUT = 0.5;

  it("ignores a contour that only the scaled-up position would touch", () => {
    const free = place(makeContext(ZOOMED_OUT));
    expect(place(makeContext(ZOOMED_OUT), handle.y * 3.5 + 50)).to.equal(free);
  });

  it("moves off a contour through the label itself when zoomed out", () => {
    const free = place(makeContext(ZOOMED_OUT));
    expect(place(makeContext(ZOOMED_OUT), handle.y + 20)).to.not.equal(free);
  });

  it("crosses a handle rather than cover another label", () => {
    const context = makeContext(1);
    const start = { x: 100, y: 50 };
    const end = { x: 40, y: 100 };
    registerLabelArm(context, start, handle);
    registerLabelArm(context, end, handle);
    drawHandleLabel(context, handle, start, ["1"], "#000");
    drawHandleLabel(context, handle, end, ["2"], "#000", start);
    expect(context.drawn[0]).to.be.above(handle.y);
    expect(context.drawn[1]).to.be.below(handle.y - 1);
  });

  it("holds a moved label still when another label changes", async () => {
    const context = makeContext(1);
    const free = place(makeContext(1));
    const moved = place(context, handle.y + 8);
    expect(moved).to.not.equal(free);
    await nextFrame();
    place(context, handle.y + 8);
    await nextFrame();
    for (let frame = 0; frame < 2; frame++) {
      drawHandleLabel(context, { x: 900, y: 900 }, { x: 900, y: 850 }, ["2"], "#000");
      expect(place(context)).to.equal(moved);
      await nextFrame();
    }
  });
});
