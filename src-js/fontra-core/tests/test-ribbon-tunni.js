import {
  areRibbonTensionsEqualized,
  buildGeneratedTunniSegments,
  buildRibbonTunniSegments,
  calculateGeneratedCurvatureEdits,
  calculateGeneratedOnCurveEdits,
  calculateGeneratedOnCurveGizmoPoint,
  calculateRibbonControlPointsFromTunniDelta,
  calculateRibbonEqualizedControlPoints,
  calculateRibbonOnCurveFromTunni,
  calculateRibbonTrueTunniPoint,
  calculateRibbonTunniPoint,
  generatedSegmentHandleAxes,
  generatedTunniHitTest,
  getGeneratedPathContourIndices,
  getGeneratedSegmentCurvature,
  getRibbonData,
  getRibbonPointNudge,
  makeRibbonContour,
  makeRibbonPoint,
  findGeneratedPathAddress,
  normalizeRibbonData,
  resolveEditableGeneratedTarget,
  setRibbonCapBallEdit,
  segmentToTunniPoints,
  setRibbonData,
  setRibbonPointSideNudge,
  ribbonTunniHitTest,
} from "@fontra/core/ribbon-model.js";
import {
  calculateControlPointsFromCurvatureDelta,
  calculateCurvatureGizmoAxis,
  calculateCurvatureGizmoPoint,
  calculateSegmentTension,
  calculateTunniPoint,
} from "@fontra/core/tunni-calculations.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";
import { applyChange } from "@fontra/core/changes.js";
import {
  createEditableGeneratedHandleTargetEntries,
  createEditableGeneratedPointTargetEntries,
  editRibbon,
} from "../../views-editor/src/ribbon-editing.js";

before(() => {
  globalThis.window = { coarseGridSpacing: 1, event: null };
});

describe("ribbon Tunni segment helpers", () => {
  it("builds stable cubic segments for open contours without wrapping", () => {
    const contour = makeOpenContour();
    const segments = buildRibbonTunniSegments(contour);

    expect(segments).to.have.length(1);
    expect(segments[0]).to.include({
      contourId: 10,
      startPointId: 1,
      endPointId: 4,
      startIndex: 0,
      endIndex: 3,
      segmentIndex: 0,
    });
    expect(segments[0].controlPointIds).to.deep.equal([2, 3]);
    expect(segments[0].controlIndices).to.deep.equal([1, 2]);
    expect(segments[0].startPoint).to.equal(contour.points[0]);
  });

  it("wraps closed contours from the final on-curve to the first on-curve", () => {
    const contour = {
      ...makeOpenContour(),
      closed: true,
      points: [
        ...makeOpenContour().points,
        { id: 5, x: 130, y: 100, type: "cubic" },
        { id: 6, x: -30, y: 0, type: "cubic" },
      ],
    };

    const segments = buildRibbonTunniSegments(contour);

    expect(segments).to.have.length(2);
    expect(segments[1]).to.include({
      startPointId: 4,
      endPointId: 1,
      startIndex: 3,
      endIndex: 0,
      segmentIndex: 1,
    });
    expect(segments[1].controlPointIds).to.deep.equal([5, 6]);
    expect(segments[1].controlIndices).to.deep.equal([4, 5]);
  });

  it("returns non-cubic segments while Tunni point conversion rejects them", () => {
    const contour = {
      id: 20,
      closed: false,
      points: [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 100, y: 0 },
      ],
    };

    const segments = buildRibbonTunniSegments(contour);

    expect(segments).to.have.length(1);
    expect(segments[0].controlPointIds).to.deep.equal([]);
    expect(segmentToTunniPoints(segments[0])).to.equal(null);
    expect(calculateRibbonTunniPoint(segments[0])).to.equal(null);
    expect(calculateRibbonTrueTunniPoint(segments[0])).to.equal(null);
  });
});

describe("ribbon Tunni geometry helpers", () => {
  it("calculates midpoint and true Tunni points for a cubic ribbon segment", () => {
    const segment = buildRibbonTunniSegments(makeIntersectingContour())[0];

    expect(calculateRibbonTunniPoint(segment)).to.deep.equal({ x: 50, y: 37.5 });
    expect(roundPoint(calculateRibbonTrueTunniPoint(segment))).to.deep.equal({
      x: 50,
      y: 100,
    });
  });

  it("moves controls from midpoint delta with preserved and independent tensions", () => {
    const segment = buildRibbonTunniSegments(makeIntersectingContour())[0];

    expect(
      roundPoints(
        calculateRibbonControlPointsFromTunniDelta({ x: 0, y: 20 }, segment, true)
      )
    ).to.deep.equal([
      { x: 34, y: 68 },
      { x: 66, y: 68 },
    ]);
    expect(
      roundPoints(
        calculateRibbonControlPointsFromTunniDelta({ x: 0, y: 20 }, segment, false)
      )
    ).to.deep.equal([
      { x: 33, y: 66 },
      { x: 67, y: 66 },
    ]);
  });

  it("moves on-curve points from true Tunni with coupled and independent distances", () => {
    const segment = buildRibbonTunniSegments(makeIntersectingContour())[0];

    expect(
      roundPoints(calculateRibbonOnCurveFromTunni({ x: 50, y: 120 }, segment, true))
    ).to.deep.equal([
      { x: 8, y: 16 },
      { x: 92, y: 16 },
    ]);
    expect(
      roundPoints(calculateRibbonOnCurveFromTunni({ x: 60, y: 120 }, segment, false))
    ).to.deep.equal([
      { x: 10, y: 20 },
      { x: 94, y: 12 },
    ]);
  });

  it("equalizes ribbon control tensions and reports equalized state", () => {
    const segment = buildRibbonTunniSegments(makeUnequalTensionContour())[0];

    expect(areRibbonTensionsEqualized(segment)).to.equal(false);
    const [control1, control2] = calculateRibbonEqualizedControlPoints(segment);

    expect(roundPoint(control1)).to.deep.equal({ x: 38, y: 75 });
    expect(roundPoint(control2)).to.deep.equal({ x: 81, y: 44 });
    expect(
      areRibbonTensionsEqualized({
        ...segment,
        controlPoints: [control1, control2],
      })
    ).to.equal(true);
  });

  it("guards parallel handle rays without throwing", () => {
    const segment = buildRibbonTunniSegments({
      id: 40,
      closed: false,
      points: [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 50, y: 0, type: "cubic" },
        { id: 3, x: 50, y: 100, type: "cubic" },
        { id: 4, x: 0, y: 100 },
      ],
    })[0];

    expect(calculateRibbonTrueTunniPoint(segment)).to.equal(null);
    expect(calculateRibbonEqualizedControlPoints(segment)).to.deep.equal([
      segment.controlPoints[0],
      segment.controlPoints[1],
    ]);
    expect(areRibbonTensionsEqualized(segment)).to.equal(true);
  });
});

describe("ribbon Tunni hit testing", () => {
  it("prefers true Tunni hits when true and midpoint are both in range", () => {
    const ribbonData = { contours: [makeIntersectingContour()] };

    const hit = ribbonTunniHitTest({ x: 50, y: 75 }, 30, ribbonData);

    expect(hit).to.include({
      type: "true-tunni",
      contourId: 30,
      contourIndex: 0,
      segmentIndex: 0,
    });
    expect(hit.segment.startPointId).to.equal(1);
    expect(hit.segment.endPointId).to.equal(4);
    expect(hit.segment.controlPointIds).to.deep.equal([2, 3]);
    expect(roundPoint(hit.tunniPoint)).to.deep.equal({ x: 50, y: 100 });
  });

  it("returns midpoint hits for midpoint-only mode and ignores true Tunni points", () => {
    const ribbonData = { contours: [makeIntersectingContour()] };

    const hit = ribbonTunniHitTest({ x: 50, y: 37.5 }, 5, ribbonData, {
      midpointOnly: true,
    });
    const trueHit = ribbonTunniHitTest({ x: 50, y: 100 }, 5, ribbonData, {
      midpointOnly: true,
    });

    expect(hit).to.include({
      type: "tunni",
      contourId: 30,
      contourIndex: 0,
      segmentIndex: 0,
    });
    expect(hit.tunniPoint).to.deep.equal({ x: 50, y: 37.5 });
    expect(trueHit).to.equal(null);
  });

  it("can exclude true Tunni hits without midpoint-only targeting", () => {
    const ribbonData = { contours: [makeIntersectingContour()] };

    const hit = ribbonTunniHitTest({ x: 50, y: 100 }, 5, ribbonData, {
      includeTrueTunni: false,
    });

    expect(hit).to.equal(null);
  });

  it("returns null for misses and missing ribbon contours", () => {
    expect(ribbonTunniHitTest({ x: 500, y: 500 }, 5, { contours: [] })).to.equal(null);
    expect(ribbonTunniHitTest({ x: 50, y: 50 }, 5, null)).to.equal(null);
  });
});

function makeOpenContour() {
  return {
    id: 10,
    closed: false,
    points: [
      { id: 1, x: 0, y: 0 },
      { id: 2, type: "cubic", x: 50, y: 0 },
      { id: 3, type: "cubic", x: 50, y: 100 },
      { id: 4, x: 100, y: 100 },
    ],
  };
}

function makeIntersectingContour() {
  return {
    id: 30,
    closed: false,
    points: [
      { id: 1, x: 0, y: 0 },
      { id: 2, type: "cubic", x: 25, y: 50 },
      { id: 3, type: "cubic", x: 75, y: 50 },
      { id: 4, x: 100, y: 0 },
    ],
  };
}

function makeUnequalTensionContour() {
  return {
    id: 30,
    closed: false,
    points: [
      { id: 1, x: 0, y: 0 },
      { id: 2, type: "cubic", x: 25, y: 50 },
      { id: 3, type: "cubic", x: 75, y: 25 },
      { id: 4, x: 100, y: 100 },
    ],
  };
}

function roundPoint(point) {
  return point
    ? {
        x: Math.round(point.x),
        y: Math.round(point.y),
      }
    : point;
}

function roundPoints(points) {
  return points.map((point) => ({
    x: Math.round(point.x),
    y: Math.round(point.y),
  }));
}

describe("generated curvature gizmo edits", () => {
  const segmentPoints = [
    { x: 0, y: 0 },
    { x: 20, y: 80 },
    { x: 160, y: 60 },
    { x: 200, y: 0 },
  ];
  const provenance = [
    { ribbonPointId: 2, side: "left", role: "onCurve" },
    { ribbonPointId: 2, side: "left", role: "out" },
    { ribbonPointId: 5, side: "left", role: "in" },
    { ribbonPointId: 5, side: "left", role: "onCurve" },
  ];
  const axis = () => calculateCurvatureGizmoAxis(segmentPoints);
  const drag = (amount, overrides = {}) =>
    calculateGeneratedCurvatureEdits({
      segmentPoints,
      provenance,
      delta: { x: axis().x * amount, y: axis().y * amount },
      ...overrides,
    });

  it("addresses the ribbon segment's start point, from provenance", () => {
    expect(drag(10)).to.include({
      segmentPointIndex: 0,
      ribbonPointId: 2,
      side: "left",
    });
  });

  it("reports the segment tension the drag arrives at", () => {
    const moved = calculateControlPointsFromCurvatureDelta(
      { x: axis().x * 10, y: axis().y * 10 },
      segmentPoints
    );
    expect(drag(10).tension).to.be.closeTo(
      calculateSegmentTension(moved[0], segmentPoints[0], moved[1], segmentPoints[3]),
      1e-9
    );
  });

  it("reports the segment's current tension for a drag that goes nowhere", () => {
    expect(drag(0).tension).to.be.closeTo(
      calculateSegmentTension(
        segmentPoints[1],
        segmentPoints[0],
        segmentPoints[2],
        segmentPoints[3]
      ),
      1e-9
    );
  });

  it("stores construction-space tension when rendered ends carry nudges", () => {
    const constructionPoints = segmentPoints;
    const nudgedProvenance = provenance.map((entry, index) =>
      index === 0
        ? { ...entry, nudge: { x: 12, y: -4 } }
        : index === 3
          ? { ...entry, nudge: { x: -7, y: 5 } }
          : entry
    );
    const renderedPoints = constructionPoints.map((point, index) => ({
      x: point.x + (nudgedProvenance[index].nudge?.x ?? 0),
      y: point.y + (nudgedProvenance[index].nudge?.y ?? 0),
    }));
    const edit = calculateGeneratedCurvatureEdits({
      segmentPoints: renderedPoints,
      provenance: nudgedProvenance,
      delta: { x: 0, y: 0 },
    });
    expect(edit.tension).to.be.closeTo(
      calculateSegmentTension(
        constructionPoints[1],
        constructionPoints[0],
        constructionPoints[2],
        constructionPoints[3]
      ),
      1e-9
    );
  });

  it("stores construction-space tension when the handles carry their own nudge", () => {
    const constructionPoints = segmentPoints;
    const nudgedProvenance = provenance.map((entry, index) =>
      index === 1
        ? { ...entry, handleNudge: { x: 9, y: -3 } }
        : index === 2
          ? { ...entry, handleNudge: { x: -11, y: 6 } }
          : entry
    );
    const renderedPoints = constructionPoints.map((point, index) => ({
      x: point.x + (nudgedProvenance[index].handleNudge?.x ?? 0),
      y: point.y + (nudgedProvenance[index].handleNudge?.y ?? 0),
    }));
    const edit = calculateGeneratedCurvatureEdits({
      segmentPoints: renderedPoints,
      provenance: nudgedProvenance,
      delta: { x: 0, y: 0 },
    });
    expect(edit.tension).to.be.closeTo(
      calculateSegmentTension(
        constructionPoints[1],
        constructionPoints[0],
        constructionPoints[2],
        constructionPoints[3]
      ),
      1e-9
    );
  });

  it("pins a fuller curve for a drag toward the Tunni point", () => {
    expect(drag(10).tension).to.be.above(drag(0).tension);
  });

  describe("a beveled segment", () => {
    const unit = (from, to) => {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
    };
    const beveled = [
      segmentPoints[0],
      { ...segmentPoints[0] },
      { ...segmentPoints[3] },
      segmentPoints[3],
    ];
    const beveledProvenance = [
      provenance[0],
      { ...provenance[1], constructionAxis: unit(segmentPoints[0], segmentPoints[1]) },
      { ...provenance[2], constructionAxis: unit(segmentPoints[3], segmentPoints[2]) },
      provenance[3],
    ];
    const bevelAxis = () =>
      calculateCurvatureGizmoAxis(
        beveled,
        generatedSegmentHandleAxes(beveledProvenance)
      );
    const bevelDrag = (amount) =>
      calculateGeneratedCurvatureEdits({
        segmentPoints: beveled,
        provenance: beveledProvenance,
        delta: { x: bevelAxis().x * amount, y: bevelAxis().y * amount },
      });

    it("has no axis of its own", () => {
      expect(calculateCurvatureGizmoAxis(beveled)).to.equal(null);
    });

    it("takes its axis from the published construction axes", () => {
      expect(bevelAxis()).to.not.equal(null);
    });

    it("reads a tension of zero where it stands", () => {
      expect(bevelDrag(0).tension).to.equal(0);
    });

    it("answers a drag away from the bevel", () => {
      expect(bevelDrag(10).tension).to.be.above(0);
      expect(bevelDrag(40).tension).to.be.above(bevelDrag(10).tension);
    });

    it("stays at zero for a drag deeper into it", () => {
      expect(bevelDrag(-40).tension).to.equal(0);
    });

    it("releases the collapse it stored once the pin can describe the segment", () => {
      expect(bevelDrag(10).releaseCollapse).to.equal(true);
      expect(bevelDrag(-40).releaseCollapse).to.equal(false);
    });

    it("is just as stuck with only one handle down", () => {
      const half = [
        segmentPoints[0],
        { ...segmentPoints[0] },
        ...segmentPoints.slice(2),
      ];
      expect(calculateCurvatureGizmoAxis(half)).to.equal(null);
      expect(
        calculateCurvatureGizmoAxis(half, generatedSegmentHandleAxes(beveledProvenance))
      ).to.not.equal(null);
    });
  });

  it("declines the drag when the segment has no Tunni point", () => {
    expect(
      calculateGeneratedCurvatureEdits({
        segmentPoints: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 150, y: 0 },
          { x: 200, y: 0 },
        ],
        provenance,
        delta: { x: 5, y: 5 },
      })
    ).to.equal(null);
  });

  it("declines rather than guessing when a handle has no provenance", () => {
    expect(
      calculateGeneratedCurvatureEdits({
        segmentPoints,
        provenance: [provenance[0], null, provenance[2], provenance[3]],
        delta: { x: 5, y: 5 },
      })
    ).to.equal(null);
  });

  it("works on a contour that runs backwards, where the roles swap", () => {
    const reversed = [
      { ribbonPointId: 2, side: "right", role: "onCurve" },
      { ribbonPointId: 2, side: "right", role: "in" },
      { ribbonPointId: 5, side: "right", role: "out" },
      { ribbonPointId: 5, side: "right", role: "onCurve" },
    ];
    const edit = calculateGeneratedCurvatureEdits({
      segmentPoints,
      provenance: reversed,
      delta: { x: axis().x * 10, y: axis().y * 10 },
    });
    expect(edit).to.include({
      segmentPointIndex: 3,
      ribbonPointId: 5,
      side: "right",
    });
    expect(edit.tension).to.be.above(0);
  });

  it("declines when a handle's provenance is not a handle role", () => {
    expect(
      calculateGeneratedCurvatureEdits({
        segmentPoints,
        provenance: [
          provenance[0],
          { ribbonPointId: 2, side: "left", role: "onCurve" },
          provenance[2],
          provenance[3],
        ],
        delta: { x: 5, y: 5 },
      })
    ).to.equal(null);
  });

  it("carries the tension ceiling through", () => {
    expect(drag(5000).tension).to.be.at.most(1 + 1e-9);
  });
});

describe("generated Tunni segments", () => {
  function makeGlyph() {
    const layer = {
      path: new VarPackedPath(),
      components: [],
      anchors: [],
      guidelines: [],
      customData: {},
    };
    setRibbonData(
      layer,
      normalizeRibbonData({
        contours: [
          makeRibbonContour({
            id: 80,
            defaultWidth: 80,
            points: [
              makeRibbonPoint({ id: 1, x: 0, y: 0 }),
              makeRibbonPoint({ id: 2, x: 30, y: 40, type: "cubic" }),
              makeRibbonPoint({ id: 3, x: 70, y: 40, type: "cubic" }),
              makeRibbonPoint({ id: 4, x: 100, y: 0, smooth: true }),
              makeRibbonPoint({ id: 5, x: 130, y: -40, type: "cubic" }),
              makeRibbonPoint({ id: 6, x: 170, y: -40, type: "cubic" }),
              makeRibbonPoint({ id: 7, x: 200, y: 0 }),
            ],
          }),
        ],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  }

  it("finds the cubic segments of the generated contours", () => {
    const layer = makeGlyph();
    const segments = buildGeneratedTunniSegments(getRibbonData(layer), layer.path);
    expect(segments.length).to.be.above(0);
    for (const segment of segments) {
      expect(segment.points).to.have.length(4);
      expect(segment.pointIndices).to.have.length(4);
      expect(segment.provenance).to.have.length(4);
    }
  });

  it("reuses its answer while nothing changed, and matches a fresh build", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const first = buildGeneratedTunniSegments(ribbonData, layer.path);
    expect(buildGeneratedTunniSegments(ribbonData, layer.path)).to.equal(first);
    const fresh = buildGeneratedTunniSegments({ ...ribbonData }, layer.path);
    expect(fresh).to.deep.equal(first);
  });

  it("builds again when a segment's point moves in place", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const first = buildGeneratedTunniSegments(ribbonData, layer.path);
    const index = first[0].parentPointIndices[1];
    const point = layer.path.getPoint(index);
    layer.path.setPointPosition(index, point.x + 7, point.y);
    const second = buildGeneratedTunniSegments(ribbonData, layer.path);
    expect(second).to.not.equal(first);
    expect(second[0].points[1].x).to.equal(point.x + 7);
  });

  it("reports segment tension from the canonical control-point order", () => {
    const curvature = getGeneratedSegmentCurvature(
      {},
      {
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 80 },
          { x: 160, y: 80 },
          { x: 200, y: 0 },
        ],
      }
    );

    expect(curvature.tension).to.be.closeTo(0.4, 1e-9);
  });

  it("reports the drawn tension when the slid-back curve has no Tunni point", () => {
    const curvature = getGeneratedSegmentCurvature(
      {},
      {
        points: [
          { x: 289, y: 72 },
          { x: 263, y: 72 },
          { x: 254, y: 89 },
          { x: 254, y: 134 },
        ],
        provenance: [
          { role: "onCurve", side: "left", nudge: { x: 44, y: 0 } },
          { role: "out", side: "left", handleNudge: { x: 23, y: 0 } },
          { role: "in", side: "left" },
          { role: "onCurve", side: "left" },
        ],
      }
    );

    expect(curvature.tension).to.be.closeTo(0.7342, 1e-4);
  });

  it("carries each point's own provenance, in segment order", () => {
    const layer = makeGlyph();
    const segments = buildGeneratedTunniSegments(getRibbonData(layer), layer.path);
    const roles = segments.map((segment) =>
      segment.provenance.map((entry) => entry?.role)
    );
    expect(
      roles.some((r) => r[0] === "onCurve" && r[1] === "out" && r[2] === "in")
    ).to.equal(true);
    for (const segment of segments) {
      const sides = new Set(segment.provenance.map((entry) => entry?.side));
      expect(sides.size).to.equal(1);
    }
  });

  it("skips contours that are not generated", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const generatedIndices = getGeneratedPathContourIndices(ribbonData);
    for (const segment of buildGeneratedTunniSegments(ribbonData, layer.path)) {
      expect(generatedIndices.has(segment.pathContourIndex)).to.equal(true);
    }
  });

  it("hits the curvature gizmo where the curve's centre is", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const [segment] = buildGeneratedTunniSegments(ribbonData, layer.path);
    const anchor = calculateCurvatureGizmoPoint(segment.points);
    const hit = generatedTunniHitTest(anchor, 4, ribbonData, layer.path, {
      includeOnCurve: false,
    });
    expect(hit?.type).to.equal("generated-curvature");
    expect(hit.gizmoPoint.x).to.be.closeTo(anchor.x, 1e-9);
    expect(hit.gizmoPoint.y).to.be.closeTo(anchor.y, 1e-9);
  });

  it("hits the on-curve gizmo at its outside placement", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const [segment] = buildGeneratedTunniSegments(ribbonData, layer.path);
    const gizmoPoint = calculateGeneratedOnCurveGizmoPoint(segment, 24);
    const hit = generatedTunniHitTest(gizmoPoint, 4, ribbonData, layer.path, {
      onCurveOffset: 24,
    });
    expect(hit?.type).to.equal("generated-on-curve");
  });

  it("places the on-curve gizmo away from the curve by its supplied offset", () => {
    const layer = makeGlyph();
    const ribbonData = getRibbonData(layer);
    const [segment] = buildGeneratedTunniSegments(ribbonData, layer.path);
    const midpoint = calculateCurvatureGizmoPoint(segment.points);
    const hit = generatedTunniHitTest(midpoint, 100, ribbonData, layer.path, {
      includeCurvature: false,
      onCurveOffset: 24,
    });
    expect(hit?.type).to.equal("generated-on-curve");
    expect(
      Math.hypot(hit.gizmoPoint.x - midpoint.x, hit.gizmoPoint.y - midpoint.y)
    ).to.be.closeTo(24, 1e-9);
  });

  it("misses when nothing is near", () => {
    const layer = makeGlyph();
    expect(
      generatedTunniHitTest({ x: -5000, y: -5000 }, 4, getRibbonData(layer), layer.path)
    ).to.equal(null);
  });
});

describe("generated on-curve gizmo eligibility", () => {
  it("does not expose a control when both far ribbon segments are curves", () => {
    const path = new VarPackedPath();
    path.moveTo(0, 0);
    path.cubicCurveTo(20, 80, 80, 80, 100, 0);
    path.cubicCurveTo(120, -80, 180, -80, 200, 0);
    path.cubicCurveTo(220, 80, 280, 80, 300, 0);

    const ids = [1, 2, 3, 4];
    const ribbonData = {
      contours: [
        {
          id: 71,
          closed: false,
          points: [
            { id: ids[0], x: 0, y: 0 },
            { id: 11, x: 20, y: 80, type: "cubic" },
            { id: 12, x: 80, y: 80, type: "cubic" },
            { id: ids[1], x: 100, y: 0 },
            { id: 13, x: 120, y: -80, type: "cubic" },
            { id: 14, x: 180, y: -80, type: "cubic" },
            { id: ids[2], x: 200, y: 0 },
            { id: 15, x: 220, y: 80, type: "cubic" },
            { id: 16, x: 280, y: 80, type: "cubic" },
            { id: ids[3], x: 300, y: 0 },
          ],
        },
      ],
      generated: [
        {
          ribbonContourId: 71,
          pathContourIndex: 0,
          pointMap: [
            {
              ribbonContourId: 71,
              ribbonPointId: 1,
              side: "left",
              role: "onCurve",
            },
            { ribbonContourId: 71, ribbonPointId: 1, side: "left", role: "out" },
            { ribbonContourId: 71, ribbonPointId: 2, side: "left", role: "in" },
            {
              ribbonContourId: 71,
              ribbonPointId: 2,
              side: "left",
              role: "onCurve",
            },
            { ribbonContourId: 71, ribbonPointId: 2, side: "left", role: "out" },
            { ribbonContourId: 71, ribbonPointId: 3, side: "left", role: "in" },
            {
              ribbonContourId: 71,
              ribbonPointId: 3,
              side: "left",
              role: "onCurve",
            },
            { ribbonContourId: 71, ribbonPointId: 3, side: "left", role: "out" },
            { ribbonContourId: 71, ribbonPointId: 4, side: "left", role: "in" },
            {
              ribbonContourId: 71,
              ribbonPointId: 4,
              side: "left",
              role: "onCurve",
            },
          ],
        },
      ],
    };
    const segment = buildGeneratedTunniSegments(ribbonData, path)[1];
    const truePoint = calculateTunniPoint(segment.points);

    expect(generatedTunniHitTest(truePoint, 0.1, ribbonData, path)).to.equal(null);
  });
});

describe("generated on-curve gizmo edits", () => {
  const segmentPoints = [
    { x: 0, y: 0 },
    { x: 20, y: 80 },
    { x: 160, y: 60 },
    { x: 200, y: 0 },
  ];
  const provenance = [
    { ribbonPointId: 2, side: "left", role: "onCurve" },
    { ribbonPointId: 2, side: "left", role: "out" },
    { ribbonPointId: 5, side: "left", role: "in" },
    { ribbonPointId: 5, side: "left", role: "onCurve" },
  ];
  const reversedProvenance = [
    { ribbonPointId: 2, side: "right", role: "onCurve" },
    { ribbonPointId: 2, side: "right", role: "in" },
    { ribbonPointId: 5, side: "right", role: "out" },
    { ribbonPointId: 5, side: "right", role: "onCurve" },
  ];
  const drag = (delta, prov = provenance, points = segmentPoints) =>
    calculateGeneratedOnCurveEdits({ segmentPoints: points, provenance: prov, delta });
  const spread = (edits, prov = provenance) => {
    const orientation = prov[1].role === "out" ? 1 : -1;
    return [-edits[0].nudgeDelta * orientation, edits[1].nudgeDelta * orientation];
  };

  it("addresses both edgePoint ends by their own provenance", () => {
    const edits = drag({ x: 0, y: 20 });
    expect(edits).to.have.length(2);
    expect(edits[0]).to.include({ ribbonPointId: 2, side: "left", role: "onCurve" });
    expect(edits[1]).to.include({ ribbonPointId: 5, side: "left", role: "onCurve" });
  });

  it("reports a scalar nudge, never a free displacement", () => {
    for (const edit of drag({ x: 7, y: 13 })) {
      expect(edit.nudgeDelta).to.be.a("number");
      expect(Number.isFinite(edit.nudgeDelta)).to.equal(true);
      expect(edit).to.not.have.property("displacement");
      expect(edit).to.not.have.property("handleCompensation");
    }
  });

  it("spreads the points apart when the cursor goes right", () => {
    const [start, end] = spread(drag({ x: 20, y: 0 }));
    expect(start).to.be.above(0);
    expect(end).to.be.above(0);
  });

  it("spreads them apart when the cursor goes up", () => {
    const [start, end] = spread(drag({ x: 0, y: 20 }));
    expect(start).to.be.above(0);
    expect(end).to.be.above(0);
  });

  it("draws them together when the cursor goes left or down", () => {
    for (const delta of [
      { x: -20, y: 0 },
      { x: 0, y: -20 },
    ]) {
      const [start, end] = spread(drag(delta));
      expect(start).to.be.below(0);
      expect(end).to.be.below(0);
    }
  });

  it("adds up and right rather than letting them cancel", () => {
    const right = spread(drag({ x: 20, y: 0 }))[0];
    const both = spread(drag({ x: 20, y: 20 }))[0];
    expect(both).to.be.above(right);
  });

  it("reads the drag in absolute coordinates, not the segment's frame", () => {
    const rotated = segmentPoints.map((p) => ({ x: -p.y, y: p.x }));
    const flat = spread(drag({ x: 15, y: 15 }));
    const turned = spread(drag({ x: 15, y: 15 }, provenance, rotated));
    expect(turned[0]).to.be.closeTo(flat[0], 1e-9);
    expect(turned[1]).to.be.closeTo(flat[1], 1e-9);
  });

  it("spreads the same way on a contour that runs backwards", () => {
    const forward = spread(drag({ x: 20, y: 20 }));
    const backward = spread(
      drag({ x: 20, y: 20 }, reversedProvenance),
      reversedProvenance
    );
    expect(backward[0]).to.be.closeTo(forward[0], 1e-9);
    expect(backward[1]).to.be.closeTo(forward[1], 1e-9);
  });

  it("stays put for a drag that goes nowhere", () => {
    for (const edit of drag({ x: 0, y: 0 })) {
      expect(edit.nudgeDelta).to.be.closeTo(0, 1e-9);
    }
  });

  it("moves only the eligible end when the other end holds", () => {
    const edits = calculateGeneratedOnCurveEdits({
      segmentPoints,
      provenance,
      delta: { x: 20, y: 20 },
      movable: [false, true],
    });
    expect(edits[0].nudgeDelta).to.equal(0);
    expect(spread(edits)[1]).to.be.above(0);
  });

  it("declines the drag when neither end is eligible", () => {
    expect(
      calculateGeneratedOnCurveEdits({
        segmentPoints,
        provenance,
        delta: { x: 20, y: 20 },
        movable: [false, false],
      })
    ).to.equal(null);
  });

  it("declines rather than guessing when a edgePoint end has no provenance", () => {
    expect(
      calculateGeneratedOnCurveEdits({
        segmentPoints,
        provenance: [null, provenance[1], provenance[2], provenance[3]],
        delta: { x: 5, y: 5 },
      })
    ).to.equal(null);
  });
});

describe("the curvature gizmo at a bulb terminal", () => {
  function makeBulbGlyph(capFields) {
    const layer = {
      path: new VarPackedPath(),
      components: [],
      anchors: [],
      guidelines: [],
      customData: {},
    };
    setRibbonData(
      layer,
      normalizeRibbonData({
        contours: [
          makeRibbonContour({
            id: 80,
            defaultWidth: 80,
            points: [
              makeRibbonPoint({ id: 1, x: 0, y: 200 }),
              makeRibbonPoint({ id: 2, x: 300, y: 200, type: "cubic" }),
              makeRibbonPoint({ id: 3, x: 360, y: 100, type: "cubic" }),
              makeRibbonPoint({
                id: 4,
                x: 340,
                y: 0,
                capStyle: "drop",
                capBallSide: "right",
                ...capFields,
              }),
            ],
          }),
        ],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  }

  const FILLET_ROLES = ["apex", "neck", "inner-wall"];

  it("offers no gizmo on the fillet or the curves either side of it", () => {
    for (const capBallEasing of [0, 0.5, 1]) {
      const layer = makeBulbGlyph({ capBallEasing });
      const segments = buildGeneratedTunniSegments(getRibbonData(layer), layer.path);
      for (const segment of segments)
        expect(
          segment.provenance.some((entry) => FILLET_ROLES.includes(entry?.bulbRole)),
          `easing ${capBallEasing}`
        ).to.equal(false);
    }
  });

  it("addresses the ball's points to the cap and leaves the fillet unaddressed", () => {
    const layer = makeBulbGlyph({ capBallEasing: 0.5 });
    const ribbonData = getRibbonData(layer);
    const found = new Set();
    let fillet = 0;
    for (let index = 0; index < layer.path.numPoints; index++) {
      const provenance = ribbonData.generated[0].pointMap[index];
      if (!provenance?.bulbRole) continue;
      const target = resolveEditableGeneratedTarget(ribbonData, layer.path, index);
      if (FILLET_ROLES.includes(provenance.bulbRole)) {
        expect(target, `point ${index}`).to.equal(null);
        fillet++;
        continue;
      }
      expect(target.side, `point ${index}`).to.equal(`bulb-${provenance.bulbRole}`);
      expect(target.pointId).to.equal(4);
      found.add(`${target.side}/${target.role}`);
    }
    expect(fillet).to.be.at.least(4);
    for (const role of ["entry", "bottom", "side"])
      for (const slot of ["onCurve", "in", "out"])
        expect(found.has(`bulb-${role}/${slot}`), `${role} ${slot}`).to.equal(true);
  });

  function bulbPosition(layer, role, slot) {
    const address = findGeneratedPathAddress(
      getRibbonData(layer),
      80,
      4,
      `bulb-${role}`,
      slot
    );
    return layer.path.getPoint(address.pathPointIndex);
  }

  function editedBulbGlyph(role, values) {
    const layer = makeBulbGlyph({ capBallEasing: 0.5 });
    editRibbon(layer, (ribbon) => {
      const point = ribbon.contours[0].points.find((p) => p.id === 4);
      setRibbonCapBallEdit(point, role, values);
    });
    return layer;
  }

  it("applies point and handle edits along each fitted tangent", () => {
    const plain = makeBulbGlyph({ capBallEasing: 0.5 });
    for (const role of ["bottom", "side"]) {
      for (const values of [{ slide: 6, carry: 6 }, { in: 5 }, { out: 5 }]) {
        const edited = editedBulbGlyph(role, values);
        expect(edited.path.coordinates).to.not.deep.equal(plain.path.coordinates);
        for (const slot of ["onCurve", "in"]) {
          const before = bulbPosition(plain, "entry", slot);
          const after = bulbPosition(edited, "entry", slot);
          expect(Math.abs(after.x - before.x)).to.be.at.most(1);
          expect(Math.abs(after.y - before.y)).to.be.at.most(1);
        }
        for (const apex of ["entry", "bottom", "side"]) {
          const point = bulbPosition(edited, apex, "onCurve");
          const tangent = getRibbonData(plain).generated[0].pointMap.find(
            (p) => p?.bulbRole === apex && p.bulbSlot === "onCurve"
          ).bulbTangent;
          const { x: dx, y: dy } = tangent;
          for (const slot of ["in", "out"]) {
            const h = bulbPosition(edited, apex, slot);
            expect(
              Math.abs((h.x - point.x) * dy - (h.y - point.y) * dx) / Math.hypot(dx, dy)
            ).to.be.below(2 * Math.SQRT2);
          }
        }
      }
    }
  });

  it("keeps E and its incoming handle coupled to the fitted wall", () => {
    const plain = makeBulbGlyph({ capBallEasing: 0.5 });
    const edited = editedBulbGlyph("entry", { slide: 6, carry: 6, in: 5 });
    expect(edited.path.coordinates).to.deep.equal(plain.path.coordinates);
    for (const [create, key, behavior] of [
      [
        createEditableGeneratedPointTargetEntries,
        "editableGeneratedPoint/80/4/bulb-entry",
        "edge-point-tangent",
      ],
      [
        createEditableGeneratedHandleTargetEntries,
        "editableGeneratedHandle/80/4/bulb-entry/in",
        "generated-handle-move",
      ],
    ])
      expect(
        create(plain, new Set([key]), behavior, {
          referenceRibbonData: getRibbonData(plain),
        })
      ).to.have.length(0);
  });

  it("drags bulb points and handles through the editor's own entries", () => {
    const edits = (layer) =>
      getRibbonData(layer).contours[0].points.find((p) => p.id === 4).capBallEdits;
    const drag = (create, key, name, delta) => {
      const layer = makeBulbGlyph({ capBallEasing: 0.5 });
      const entries = create(layer, new Set([key]), name, {
        referenceRibbonData: getRibbonData(layer),
      });
      for (const entry of entries) applyChange(layer, entry.makeChangeForDelta(delta));
      return { layer, entries };
    };
    const point = "editableGeneratedPoint/80/4/bulb-bottom";
    const handle = "editableGeneratedHandle/80/4/bulb-bottom/out";
    const plain = makeBulbGlyph({ capBallEasing: 0.5 });
    const tangent = (() => {
      const a = bulbPosition(plain, "bottom", "in"),
        b = bulbPosition(plain, "bottom", "out");
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    })();
    const along = { x: tangent.x * 12, y: tangent.y * 12 };

    const z = drag(
      createEditableGeneratedPointTargetEntries,
      point,
      "edge-point-tangent",
      along
    );
    expect(edits(z.layer).bottom).to.deep.include({ slide: 12, carry: 12 });
    const zAlt = drag(
      createEditableGeneratedPointTargetEntries,
      point,
      "edge-point-tangent-interpolate",
      along
    );
    expect(edits(zAlt.layer).bottom).to.deep.include({ slide: 12, carry: 0 });
    const alt = drag(
      createEditableGeneratedPointTargetEntries,
      point,
      "edge-point-interpolate",
      along
    );
    expect(edits(alt.layer).bottom).to.deep.include({ slide: 12, carry: 0 });
    const still = drag(
      createEditableGeneratedPointTargetEntries,
      point,
      "edge-point-default",
      along
    );
    expect(still.entries).to.have.length(0);

    const pull = { x: tangent.x * 7, y: tangent.y * 7 };
    const move = drag(
      createEditableGeneratedHandleTargetEntries,
      handle,
      "generated-handle-move",
      pull
    );
    expect(edits(move.layer).bottom).to.deep.include({ in: 0, out: 7 });
    applyChange(z.layer, z.entries[0].rollbackChange);
    expect(z.layer.path.coordinates).to.deep.equal(plain.path.coordinates);
  });

  it("offers a curvature gizmo on each ball segment, and a still grab moves nothing", () => {
    for (const capBallEasing of [0, 0.5]) {
      const layer = makeBulbGlyph({ capBallEasing });
      const balls = buildGeneratedTunniSegments(
        getRibbonData(layer),
        layer.path
      ).filter((segment) => segment.bulb);
      expect(balls.length, `easing ${capBallEasing}`).to.be.at.least(2);
      for (const segment of balls) {
        expect(segment.onCurveMovable).to.deep.equal([false, false]);
        const curvature = getGeneratedSegmentCurvature(getRibbonData(layer), segment);
        expect(curvature.pinned).to.equal(false);
        const edit = calculateGeneratedCurvatureEdits({
          segmentPoints: segment.points,
          provenance: segment.provenance,
          delta: { x: 0, y: 0 },
        });
        expect(edit.bulb).to.equal(true);
        expect(edit.controls[0].x).to.be.closeTo(segment.points[1].x, 1e-6);
        expect(edit.controls[0].y).to.be.closeTo(segment.points[1].y, 1e-6);
        expect(edit.controls[1].x).to.be.closeTo(segment.points[2].x, 1e-6);
        expect(edit.controls[1].y).to.be.closeTo(segment.points[2].y, 1e-6);
      }
    }
  });

  it("keeps the outer wall gizmo and none on the inner wall", () => {
    for (const capBallEasing of [0, 0.5, 0.9, 1]) {
      const layer = makeBulbGlyph({ capBallEasing, capBallSide: "left" });
      const walls = buildGeneratedTunniSegments(
        getRibbonData(layer),
        layer.path
      ).filter((segment) => !segment.bulb);
      expect(walls.filter((segment) => segment.side === "left")).to.have.length(1);
      expect(walls.filter((segment) => segment.side === "right")).to.have.length(0);
      const snapshots = walls.filter((segment) =>
        segment.provenance.some((entry) => entry?.constructionSegment)
      );
      expect(snapshots).to.have.length(1);
      expect(snapshots.some((segment) => segment.side === "left")).to.equal(true);
    }
  });

  it("reads the outer wall's original tension after its entry slides", () => {
    const layer = makeBulbGlyph({ capBallSide: "left", capBallEasing: 0.5 });
    const outer = buildGeneratedTunniSegments(getRibbonData(layer), layer.path).find(
      (segment) => segment.side === "left" && !segment.bulb
    );
    const original = outer.provenance.find(
      (p) => p?.constructionSegment
    ).constructionSegment;
    const expected = calculateSegmentTension(
      original[1],
      original[0],
      original[2],
      original[3]
    );
    const edit = calculateGeneratedCurvatureEdits({
      segmentPoints: outer.points,
      provenance: outer.provenance,
      delta: { x: 0, y: 0 },
    });
    expect(edit.tension).to.be.closeTo(expected, 1e-3);
  });
});

describe("generated on-curve gizmo, through the generator", () => {
  const points = [
    makeRibbonPoint({ id: 1, x: 0, y: 0 }),
    makeRibbonPoint({ id: 2, x: 30, y: 40, type: "cubic" }),
    makeRibbonPoint({ id: 3, x: 70, y: 40, type: "cubic" }),
    makeRibbonPoint({ id: 4, x: 100, y: 0, smooth: true }),
    makeRibbonPoint({ id: 5, x: 130, y: -40, type: "cubic" }),
    makeRibbonPoint({ id: 6, x: 170, y: -40, type: "cubic" }),
    makeRibbonPoint({ id: 7, x: 200, y: 0 }),
  ];

  function makeGlyph() {
    const layer = {
      path: new VarPackedPath(),
      components: [],
      anchors: [],
      guidelines: [],
      customData: {},
    };
    setRibbonData(
      layer,
      normalizeRibbonData({
        contours: [makeRibbonContour({ id: 80, defaultWidth: 80, points })],
      })
    );
    editRibbon(layer, () => {});
    return layer;
  }

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function dragFirstSegment(delta) {
    const layer = makeGlyph();
    const before = buildGeneratedTunniSegments(getRibbonData(layer), layer.path)[0];
    const snapshot = before.points.map((p) => ({ x: p.x, y: p.y }));
    const edits = calculateGeneratedOnCurveEdits({
      segmentPoints: before.points,
      provenance: before.provenance,
      delta,
    });
    editRibbon(layer, (working) => {
      const contour = working.contours[0];
      for (const edit of edits) {
        const point = contour.points.find((p) => p.id === edit.ribbonPointId);
        setRibbonPointSideNudge(
          point,
          edit.side,
          getRibbonPointNudge(point, edit.side, contour.defaultWidth) + edit.nudgeDelta,
          { round: (v) => v }
        );
      }
    });
    const after = buildGeneratedTunniSegments(getRibbonData(layer), layer.path).find(
      (s) =>
        s.pathContourIndex === before.pathContourIndex &&
        s.segmentIndex === before.segmentIndex
    );
    return { snapshot, after: after.points };
  }

  it("moves the edgePoint ends", () => {
    const { snapshot, after } = dragFirstSegment({ x: 20, y: 20 });
    expect(dist(snapshot[0], after[0])).to.be.above(5);
    expect(dist(snapshot[3], after[3])).to.be.above(5);
  });

  it("leaves the handles where they were", () => {
    const { snapshot, after } = dragFirstSegment({ x: 20, y: 20 });
    expect({ x: after[1].x, y: after[1].y }).to.deep.equal(snapshot[1]);
    expect({ x: after[2].x, y: after[2].y }).to.deep.equal(snapshot[2]);
  });

  it("holds the handles still in the other direction too", () => {
    const { snapshot, after } = dragFirstSegment({ x: -20, y: -20 });
    expect({ x: after[1].x, y: after[1].y }).to.deep.equal(snapshot[1]);
    expect({ x: after[2].x, y: after[2].y }).to.deep.equal(snapshot[2]);
  });
});
