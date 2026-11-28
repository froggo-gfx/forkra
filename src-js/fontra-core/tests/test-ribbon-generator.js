import {
  canonicalToGeneratorInput,
  generateContoursFromRibbon,
  generateFromRibbon,
  generateOutlineFromRibbonContour,
  outlineContourToPackedPath,
  removeCollapsedOutlinePoints,
  solveRibbonContourSides,
} from "@fontra/core/ribbon-generator.js";
import {
  SERIF_HALF_FIELDS,
  calculateGeneratedCurvatureEdits,
  findGeneratedOutputPosition,
  getRibbonEdgePointPosition,
  normalizeRibbonData,
} from "@fontra/core/ribbon-model.js";
import { gridKinkAllowance } from "@fontra/core/harmonization.js";
import { calculateSegmentTension } from "@fontra/core/tunni-calculations.js";
import { packContour } from "@fontra/core/var-path.js";
import { Bezier } from "bezier-js";
import { expect } from "chai";

import { readRepoPathAsJSON } from "./test-support.js";

const fixtures = readRepoPathAsJSON("tests/data/ribbon-generator/fixtures.json");

describe("ribbon-generator golden master", () => {
  for (const fixture of fixtures) {
    it(`matches the recorded outline for ${fixture.name}`, () => {
      const result = generateFromRibbon(fixture.canonical);
      expect(roundContours(result.contours)).to.deep.equal(
        roundContours(fixture.expectedContours)
      );
    });
  }

  it("emits ordinary generated points on whole units", () => {
    for (const fixture of fixtures) {
      for (const contour of generateFromRibbon(fixture.canonical).contours) {
        for (const point of contour.points) {
          expect(Number.isInteger(point.x) && Number.isInteger(point.y)).to.equal(true);
        }
      }
    }
  });

  it("outlineContourToPackedPath matches packContour", () => {
    const contour = fixtures[0].expectedContours[0];
    expect(outlineContourToPackedPath(contour)).to.deep.equal(packContour(contour));
  });
});

function smoothFlagViolations(contour) {
  const points = contour.points;
  const count = points.length;
  const violations = [];
  for (let i = 0; i < count; i++) {
    const point = points[i];
    if (point.type || !point.smooth) {
      continue;
    }
    const before = points[(i - 1 + count) % count];
    const after = points[(i + 1) % count];
    const into = { x: point.x - before.x, y: point.y - before.y };
    const out = { x: after.x - point.x, y: after.y - point.y };
    const lengthIn = Math.hypot(into.x, into.y);
    const lengthOut = Math.hypot(out.x, out.y);
    if (!(lengthIn > 1e-6) || !(lengthOut > 1e-6)) {
      violations.push(`${i} has no direction on one side`);
      continue;
    }
    const kink = Math.acos(
      Math.min(
        1,
        Math.max(-1, (into.x * out.x + into.y * out.y) / (lengthIn * lengthOut))
      )
    );
    if (kink > gridKinkAllowance(before, point, after) + 1e-9) {
      violations.push(`${i} bends ${((kink * 180) / Math.PI).toFixed(1)} degrees`);
    }
  }
  return violations;
}

const serifedStem = () =>
  normalizeRibbonData({
    contours: [
      {
        id: 4,
        defaultWidth: 80,
        capStyle: "butt",
        points: [
          {
            id: 8,
            x: 278,
            y: 472,
            capStyle: "serif",
            serif: {
              axisMode: "perpendicular",
              left: { concavity: -1, tipThickness: 20, wingLength: 20, wingSlope: 29 },
              right: { concavity: -1, tipThickness: 20, wingLength: 20, wingSlope: 29 },
            },
          },
          { id: 9, x: 157, y: 572, type: "cubic" },
          { id: 10, x: 91, y: 503, type: "cubic" },
          { id: 7, x: 91, y: 435, smooth: true },
          { id: 6, x: 91, y: 377 },
          {
            id: 5,
            x: 94,
            y: 0,
            capStyle: "serif",
            serif: {
              axisMode: "perpendicular",
              left: {
                concavity: 1,
                reach: 31,
                tension: 0.81,
                tipThickness: 20,
                wingLength: 20,
              },
              right: {
                concavity: 1,
                reach: 31,
                tension: 0.81,
                tipThickness: 20,
                wingLength: 20,
              },
            },
          },
        ],
      },
    ],
  });

describe("a smooth flag is a claim the drawing can keep", () => {
  it("holds on every recorded outline", () => {
    for (const fixture of fixtures) {
      for (const contour of generateFromRibbon(fixture.canonical).contours) {
        expect(smoothFlagViolations(contour), fixture.name).to.deep.equal([]);
      }
    }
  });

  it("holds on a serif, on a straight stem and on a curved one", () => {
    for (const contour of generateFromRibbon(serifedStem()).contours) {
      expect(smoothFlagViolations(contour)).to.deep.equal([]);
    }
  });

  it("keeps the flag where the drawing is smooth", () => {
    const contour = generateFromRibbon(serifedStem()).contours[0];
    const smoothOnStem = contour.points.filter(
      (point) => !point.type && point.smooth && (point.x === 51 || point.x === 131)
    );
    expect(smoothOnStem.length).to.be.greaterThan(0);
  });
});

describe("ribbon-generator provenance", () => {
  it("emits contour-level provenance keyed by ribbon contour id", () => {
    const fixture = fixtures.find((item) => item.name === "open-line-butt-cap");
    const result = generateFromRibbon(fixture.canonical);
    expect(result.provenance).to.have.length(result.contours.length);
    expect(result.provenance[0]).to.include({
      ribbonContourId: 1,
      generatedContourIndex: 0,
    });
    expect(result.provenance[0].pointMap).to.have.length(
      result.contours[0].points.length
    );
  });

  it("maps generated points to stable ribbon point ids and roles", () => {
    const fixture = fixtures.find((item) => item.name === "open-cubic-round-cap");
    const result = generateFromRibbon(fixture.canonical);
    const pointMaps = result.provenance.flatMap((entry) => entry.pointMap);
    expect(pointMaps.some((entry) => entry?.ribbonPointId === 2)).to.equal(true);
    expect(pointMaps.some((entry) => entry?.ribbonPointId === 5)).to.equal(true);
    expect(pointMaps.some((entry) => entry?.role === "onCurve")).to.equal(true);
    expect(pointMaps.some((entry) => entry?.role === "in")).to.equal(true);
    expect(pointMaps.some((entry) => entry?.role === "out")).to.equal(true);
  });

  it("does not persist private provenance on output contour points", () => {
    const fixture = fixtures.find((item) => item.name === "open-line-butt-cap");
    const result = generateFromRibbon(fixture.canonical);
    expect(
      result.contours.some((contour) =>
        contour.points.some((point) => Object.hasOwn(point, "_provenance"))
      )
    ).to.equal(false);
  });

  it("keeps the smooth-junction handle axis independent of edgePoint width", () => {
    const axesByWidth = [];
    for (const halfWidth of [5, 6, 7, 12, 20, 28, 35]) {
      axesByWidth.push(smoothJunctionAxes(smoothJunctionRibbon(halfWidth)));
    }
    for (const axes of axesByWidth) {
      expect(axes, "a smooth junction with two handles on each side").to.have.length(2);
    }
    for (const axes of axesByWidth.slice(1)) {
      for (const [index, axis] of axes.entries()) {
        expect(axis.angle, `axis ${index} angle`).to.be.closeTo(
          axesByWidth[0][index].angle,
          axis.gridDegrees + axesByWidth[0][index].gridDegrees
        );
      }
    }
  });

  it("keeps generated handles colinear across a smooth junction", () => {
    for (const halfWidth of [5, 12, 20, 35]) {
      for (const axis of smoothJunctionAxes(smoothJunctionRibbon(halfWidth))) {
        expect(axis.misalignmentDegrees, `half-width ${halfWidth}`).to.be.at.most(
          axis.kinkGridDegrees
        );
      }
    }
  });

  it("leaves a generated handle fixed when its edgePoint point is nudged", () => {
    const base = nudgedEdgePointGeometry(0);
    for (const nudge of [5, 10, 17]) {
      const moved = nudgedEdgePointGeometry(nudge);
      expect(moved.handle, `nudge ${nudge}`).to.deep.equal(base.handle);
    }
  });

  it("leaves both generated handles fixed when a smooth edgePoint point is nudged", () => {
    const base = smoothJunctionPositions(0);
    for (const nudge of [5, 10, 17]) {
      const moved = smoothJunctionPositions(nudge);
      expect(moved.in, `incoming handle at nudge ${nudge}`).to.deep.equal(base.in);
      expect(moved.out, `outgoing handle at nudge ${nudge}`).to.deep.equal(base.out);
    }
  });

  it("publishes the on-curve nudge vector in provenance", () => {
    const base = nudgedEdgePointGeometry(0);
    const moved = nudgedEdgePointGeometry(17);
    expect(base.onCurveProvenance).to.not.have.property("nudge");
    expect(moved.onCurveProvenance.nudge.x).to.be.closeTo(
      moved.onCurve.x - base.onCurve.x,
      1
    );
    expect(moved.onCurveProvenance.nudge.y).to.be.closeTo(
      moved.onCurve.y - base.onCurve.y,
      1
    );
  });

  it("holds a construction-space pin through nudge and handle adjustments", () => {
    const options = {
      pin: 0.55,
      startHandleOffsets: { leftOut: { x: 7, y: -3, detached: false } },
      endHandleOffsets: { leftIn: { x: -5, y: 4, detached: false } },
    };
    const base = nudgedEdgePointGeometry(0, options);
    const moved = nudgedEdgePointGeometry(17, options);
    expect(moved.segmentPoints[1]).to.deep.equal(base.segmentPoints[1]);
    expect(moved.segmentPoints[2]).to.deep.equal(base.segmentPoints[2]);
    for (const geometry of [base, moved]) {
      const constructionPoints = geometry.segmentPoints.map((point, index) =>
        index === 0 || index === 3
          ? {
              x: point.x - (geometry.provenance[index].nudge?.x ?? 0),
              y: point.y - (geometry.provenance[index].nudge?.y ?? 0),
            }
          : point
      );
      expect(
        calculateSegmentTension(
          constructionPoints[1],
          constructionPoints[0],
          constructionPoints[2],
          constructionPoints[3]
        )
      ).to.be.closeTo(0.55, 0.02);
    }
  });

  it("keeps handles fixed when width changes across a mutually-controlled straight", () => {
    const straightAngle = (Math.atan2(100 - 60, 140 - 60) * 180) / Math.PI;
    for (const halfWidth of [8, 12, 20, 27, 34]) {
      const handles = straightControlledHandles(halfWidth);
      expect(handles, "one handle per side at the smooth point").to.have.length(2);
      for (const handle of handles) {
        expect(handle.angle, `half-width ${halfWidth} ${handle.side}`).to.be.closeTo(
          straightAngle - 180,
          handle.gridDegrees
        );
      }
    }
  });

  it("keeps handles fixed when only one end of the straight is controlled", () => {
    const straightAngle = (Math.atan2(100 - 60, 140 - 60) * 180) / Math.PI;
    for (const halfWidth of [8, 12, 20, 27, 34]) {
      const handles = straightControlledHandles(
        halfWidth,
        straightControlledRibbon(halfWidth, { farEnd: "corner" })
      );
      expect(handles, "one handle per side at the smooth point").to.have.length(2);
      for (const handle of handles) {
        expect(handle.angle, `half-width ${halfWidth} ${handle.side}`).to.be.closeTo(
          straightAngle - 180,
          0.6
        );
      }
    }
  });

  it("ties the far edgePoint of the straight even when it owns its direction", () => {
    const tiedOffsets = straightControlledEdgePointOffsets(30, true, {
      farEnd: "corner",
    });
    const freeOffsets = straightControlledEdgePointOffsets(30, false, {
      farEnd: "corner",
    });
    for (const offset of tiedOffsets) {
      expect(offset, "mean of 30 and 20").to.be.closeTo(25, 1);
    }
    expect(freeOffsets[0], "stored at point 5").to.be.closeTo(30, 1);
    expect(freeOffsets[1], "stored at point 6").to.be.closeTo(20, 1);
  });

  it("frees the edgePoints when either point unticks tied edgePoints", () => {
    const angles = [8, 20, 34].map((halfWidth) => {
      const ribbon = straightControlledRibbon(halfWidth);
      ribbon.contours[0].points[3].width.tied = false;
      return straightControlledHandles(halfWidth, ribbon)[0].angle;
    });
    expect(
      new Set(angles.map((a) => a.toFixed(3))).size,
      "handle angles differ"
    ).to.equal(3);
  });

  it("keeps edgePoints untied out of the generated width of the other point", () => {
    const tiedOffsets = straightControlledEdgePointOffsets(30, true);
    const freeOffsets = straightControlledEdgePointOffsets(30, false);
    expect(tiedOffsets[0]).to.be.closeTo(tiedOffsets[1], 1e-6);
    expect(freeOffsets[0]).to.be.above(freeOffsets[1] + 5);
  });

  it("emits side-bearing on-curve provenance for every edgePoint point", () => {
    const fixture = fixtures.find((item) => item.name === "open-line-butt-cap");
    const result = generateFromRibbon(fixture.canonical);
    const pointMaps = result.provenance.flatMap((entry) => entry.pointMap);
    for (const ribbonPointId of [2, 3]) {
      for (const side of ["left", "right"]) {
        expect(
          pointMaps.some(
            (entry) =>
              entry?.ribbonPointId === ribbonPointId &&
              entry.side === side &&
              entry.role === "onCurve"
          ),
          `onCurve ${ribbonPointId}/${side}`
        ).to.equal(true);
      }
    }
  });

  it("emits side-bearing handle provenance adjacent to ribbon on-curves", () => {
    const fixture = fixtures.find((item) => item.name === "open-cubic-butt-cap");
    const result = generateFromRibbon(fixture.canonical);
    const pointMaps = result.provenance.flatMap((entry) => entry.pointMap);
    for (const side of ["left", "right"]) {
      expect(
        pointMaps.some(
          (entry) =>
            entry?.ribbonPointId === 2 && entry.side === side && entry.role === "out"
        ),
        `out handle 2/${side}`
      ).to.equal(true);
      expect(
        pointMaps.some(
          (entry) =>
            entry?.ribbonPointId === 5 && entry.side === side && entry.role === "in"
        ),
        `in handle 5/${side}`
      ).to.equal(true);
    }
  });
});

describe("ribbon-generator terminal handle angle", () => {
  const startHandleRise = (options) => {
    const result = generateFromRibbon(boundaryCubicRibbon(), options);
    const handle = generatedPointFor(result, 2, "left", "out");
    return handle.y - generatedPointFor(result, 2, "left", "onCurve").y;
  };

  it("turns a tapering terminal's handle by default", () => {
    expect(startHandleRise({})).to.not.equal(0);
  });

  it("keeps the ribbon's angle when the option is off", () => {
    expect(startHandleRise({ terminalAutoTurn: false })).to.equal(0);
  });

  it("still applies a turn placed by hand when the option is off", () => {
    const ribbon = boundaryCubicRibbon();
    ribbon.contours[0].points[0].handleOffsets.leftOut = { x: 0, y: 0, turn: 5 };
    const result = generateFromRibbon(ribbon, { terminalAutoTurn: false });
    const handle = generatedPointFor(result, 2, "left", "out");
    expect(handle.y).to.not.equal(generatedPointFor(result, 2, "left", "onCurve").y);
  });
});

describe("ribbon-generator outline boundary invariants", () => {
  it("copies the collapsed side exactly beside a straight", () => {
    const ribbon = boundaryCubicRibbon({
      singleSided: "left",
      startWidth: 79,
      endWidth: 37,
    });
    const contour = ribbon.contours[0];
    const [start, , , end] = contour.points;
    const smoothPoint = (id, x, y) => ({ ...start, id, x, y, smooth: true });
    const handle = (id, x, y) => ({ id, x, y, type: "cubic", smooth: false });
    contour.points = [
      { ...start, x: 387, y: 500 },
      handle(3, 387, 436),
      handle(4, 334, 402),
      smoothPoint(6, 288, 394),
      smoothPoint(7, 225, 384),
      handle(8, 129, 368),
      handle(9, 117, 351),
      { ...end, x: 117, y: 221 },
    ];
    ribbon.nextId = 10;
    const generated = generateFromRibbon(ribbon).contours[0].points;
    expect(
      generated
        .slice(8)
        .reverse()
        .map(({ x, y }) => [x, y])
    ).to.eql(contour.points.map(({ x, y }) => [x, y]));
  });

  it("copies the collapsed side exactly from the ribbon cubic", () => {
    const ribbon = boundaryCubicRibbon({ singleSided: "left" });
    const result = generateFromRibbon(ribbon);
    for (const [id, point] of [
      [2, ribbon.contours[0].points[0]],
      [5, ribbon.contours[0].points[3]],
    ]) {
      expect(
        generatedPointFor(result, id, "right", "onCurve"),
        `${id}/right/onCurve`
      ).to.include({ x: point.x, y: point.y });
    }
    const generatedPoints = result.contours.flatMap((contour) => contour.points);
    for (const control of ribbon.contours[0].points.slice(1, 3)) {
      expect(
        generatedPoints.some(
          (point) =>
            point.type === "cubic" && point.x === control.x && point.y === control.y
        ),
        `collapsed control ${control.id}`
      ).to.equal(true);
    }
  });

  it("keeps generated point count stable across the four U1 width modes", () => {
    const variants = [
      boundaryCubicRibbon({ startWidth: 40, endWidth: 145 }),
      boundaryCubicRibbon({
        startWidth: 40,
        endWidth: 145,
        singleSided: "left",
      }),
      boundaryCubicRibbon({
        startWidth: 40,
        endWidth: 145,
        singleSided: "right",
      }),
      boundaryCubicRibbon({
        startWidth: 20,
        endWidth: 110,
        rightStartWidth: 60,
        rightEndWidth: 180,
      }),
    ].map((ribbon) => generateFromRibbon(ribbon));
    const signature = (result) =>
      result.contours.map((contour) => ({
        closed: contour.isClosed,
        types: contour.points.map((point) => point.type ?? null),
      }));
    for (const variant of variants.slice(1)) {
      expect(signature(variant)).to.deep.equal(signature(variants[0]));
    }
  });

  it("is mirror-equivalent by provenance role", () => {
    const original = generateFromRibbon(boundaryCubicRibbon());
    const mirrored = generateFromRibbon(boundaryCubicRibbon({ mirrorX: true }));
    const mirroredPoints = provenancePointMap(mirrored);
    let compared = 0;
    for (const [key, point] of provenancePointMap(original)) {
      const [id, side, role] = key.split("/");
      const mirrorKey = `${id}/${side === "left" ? "right" : "left"}/${role}`;
      const mirrorPoint = mirroredPoints.get(mirrorKey);
      if (!mirrorPoint) {
        continue;
      }
      expect(mirrorPoint.x, mirrorKey).to.equal(-point.x);
      expect(mirrorPoint.y, mirrorKey).to.equal(point.y);
      compared++;
    }
    expect(compared).to.be.at.least(8);
  });

  it("is reversal-equivalent by provenance role", () => {
    const forward = provenancePointMap(generateFromRibbon(boundaryCubicRibbon()));
    const reversed = provenancePointMap(
      generateFromRibbon(boundaryCubicRibbon({ reversed: true }))
    );
    expect([...reversed.keys()].sort()).to.deep.equal([...forward.keys()].sort());
    for (const [key, point] of forward) {
      expect(reversed.get(key), key).to.deep.equal(point);
    }
  });

  it("emits finite output for coincident points and retracted handles", () => {
    for (const ribbon of [
      boundaryCubicRibbon({
        points: [
          { x: 10, y: 10 },
          { x: 10, y: 10 },
          { x: 10, y: 10 },
          { x: 10, y: 10 },
        ],
      }),
      boundaryCubicRibbon({
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 180, y: 20 },
          { x: 180, y: 20 },
        ],
      }),
    ]) {
      const result = generateFromRibbon(ribbon);
      expect(result.contours.length).to.be.greaterThan(0);
      expect(allGeneratedCoordinatesFinite(result)).to.equal(true);
    }
  });

  it("keeps emitted cubic handles on the axes it publishes", () => {
    const result = generateFromRibbon(boundaryCubicRibbon());
    let compared = 0;
    for (const [contourIndex, provenance] of result.provenance.entries()) {
      const points = result.contours[contourIndex].points;
      provenance.pointMap.forEach((entry, index) => {
        if (!entry?.constructionAxis || !entry.side) return;
        const anchor = generatedPointFor(
          result,
          entry.ribbonPointId,
          entry.side,
          "onCurve"
        );
        const handle = points[index];
        const axis = entry.constructionAxis;
        const vector = { x: handle.x - anchor.x, y: handle.y - anchor.y };
        const key = `${entry.ribbonPointId}/${entry.side}/${entry.role}`;
        expect(Math.abs(vector.x * axis.y - vector.y * axis.x), key).to.be.at.most(
          Math.SQRT1_2 + 1e-9
        );
        compared++;
      });
    }
    expect(compared).to.be.at.least(4);
  });

  it("keeps a constant-width stroke's handles on the ribbon's own axes", () => {
    const ribbon = boundaryCubicRibbon({ startWidth: 40, endWidth: 40 });
    const result = generateFromRibbon(ribbon);
    const points = ribbon.contours[0].points;
    const expected = [
      [2, "out", unitVector(points[0], points[1])],
      [5, "in", unitVector(points[3], points[2])],
    ];
    for (const side of ["left", "right"]) {
      for (const [id, role, axis] of expected) {
        const anchor = generatedPointFor(result, id, side, "onCurve");
        const handle = generatedPointFor(result, id, side, role);
        const vector = { x: handle.x - anchor.x, y: handle.y - anchor.y };
        const cross = vector.x * axis.y - vector.y * axis.x;
        const dot = vector.x * axis.x + vector.y * axis.y;
        expect(Math.abs(cross), `${id}/${side}/${role}`).to.be.at.most(
          Math.SQRT1_2 + 1e-9
        );
        expect(dot, `${id}/${side}/${role} forward`).to.be.above(0);
      }
    }
  });

  it("keeps line segments as direct edge-point-to-edge-point projections", () => {
    const fixture = fixtures.find((item) => item.name === "open-line-butt-cap");
    const result = generateFromRibbon(fixture.canonical);
    const pointMap = result.provenance[0].pointMap;
    const count = result.contours[0].points.length;
    for (const side of ["left", "right"]) {
      const indices = [2, 3].map((id) =>
        pointMap.findIndex(
          (entry) =>
            entry?.ribbonPointId === id &&
            entry.side === side &&
            entry.role === "onCurve"
        )
      );
      expect(
        indices.every((index) => index >= 0),
        side
      ).to.equal(true);
      const cyclicDistance = Math.min(
        Math.abs(indices[0] - indices[1]),
        count - Math.abs(indices[0] - indices[1])
      );
      expect(cyclicDistance, side).to.equal(1);
      expect(result.contours[0].points[indices[0]].type).to.equal(undefined);
      expect(result.contours[0].points[indices[1]].type).to.equal(undefined);
    }
  });

  it("leaves the natural solve unchanged by an on-curve nudge", () => {
    const base = nudgedEdgePointGeometry(0);
    const moved = nudgedEdgePointGeometry(17);
    expect(moved.segmentPoints[1]).to.deep.equal(base.segmentPoints[1]);
    expect(moved.segmentPoints[2]).to.deep.equal(base.segmentPoints[2]);
  });

  it("keeps detached handles absolute across width and taper changes", () => {
    const narrow = detachedHandleGeometry({
      startWidth: 20,
      endWidth: 20,
    });
    const tapered = detachedHandleGeometry({
      startWidth: 20,
      endWidth: 80,
    });
    expect(tapered.leftStartHandle).to.deep.equal(narrow.leftStartHandle);
  });

  it("publishes the part of a handle offset it honored", () => {
    const asked = nudgedEdgePointGeometry(0, {
      startHandleOffsets: { leftOut: { x: 400, y: 0, detached: false } },
    });
    const honored = asked.provenance[1].honoredAdjustment;
    expect(honored).to.not.equal(undefined);
    expect(Math.hypot(honored.x, honored.y)).to.be.lessThan(400);
    const restated = nudgedEdgePointGeometry(0, {
      startHandleOffsets: { leftOut: { x: honored.x, y: honored.y, detached: false } },
    });
    expect(restated.handle.x).to.equal(asked.handle.x);
    expect(restated.handle.y).to.equal(asked.handle.y);
  });

  it("lets an authored offset collapse a handle onto its point", () => {
    const collapsed = nudgedEdgePointGeometry(0, {
      startHandleOffsets: { leftOut: { x: -400, y: 0, detached: false } },
    });
    expect(collapsed.handle.x).to.equal(collapsed.onCurve.x);
    expect(collapsed.handle.y).to.equal(collapsed.onCurve.y);
  });

  it("keeps the floor on the generator's own answer", () => {
    const natural = nudgedEdgePointGeometry(0);
    expect(
      Math.hypot(
        natural.handle.x - natural.onCurve.x,
        natural.handle.y - natural.onCurve.y
      )
    ).to.be.greaterThan(0);
  });

  it("publishes the emission slide it gave a handle", () => {
    const slid = nudgedEdgePointGeometry(0, { handleNudge: 25 });
    const still = nudgedEdgePointGeometry(0);
    const published = slid.provenance[1].handleNudge;
    expect(published).to.not.equal(undefined);
    expect(slid.handle.x - published.x).to.equal(still.handle.x);
    expect(slid.handle.y - published.y).to.equal(still.handle.y);
  });

  it("publishes no emission slide for a handle that did not move", () => {
    expect(nudgedEdgePointGeometry(0).provenance[1].handleNudge).to.equal(undefined);
  });

  it("takes the handle's emission slide off the ceiling", () => {
    const asked = { leftOut: { x: 400, y: 0, detached: false } };
    const still = nudgedEdgePointGeometry(0, { startHandleOffsets: asked });
    const constructed = (result) =>
      Math.hypot(
        result.handle.x - (result.provenance[1].handleNudge?.x ?? 0) - result.onCurve.x,
        result.handle.y - (result.provenance[1].handleNudge?.y ?? 0) - result.onCurve.y
      );
    const base = constructed(still);
    const forward = nudgedEdgePointGeometry(0, {
      handleNudge: 40,
      startHandleOffsets: asked,
    });
    expect(constructed(forward)).to.be.closeTo(base - 40, 1);
    expect(forward.handle.x).to.be.closeTo(still.handle.x, 1);
  });

  it("publishes no honored offset for a detached handle", () => {
    const detached = nudgedEdgePointGeometry(0, {
      startHandleOffsets: { leftOut: { x: 400, y: 0, detached: true } },
    });
    expect(detached.provenance[1].honoredAdjustment).to.equal(undefined);
  });
});

describe("ribbon-generator corner rounding input", () => {
  function makeAnglePointRibbon(cornerFields = {}) {
    return {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false },
            { id: 3, x: 100, y: 0, type: null, smooth: false, ...cornerFields },
            { id: 4, x: 100, y: 100, type: null, smooth: false },
          ],
        },
      ],
      generated: [],
    };
  }

  function cornerBlock(values = {}) {
    const { linked = false, left = {}, right = {} } = values;
    return {
      corner: {
        linked,
        left: { distance: 0, curvature: 0.55, ...left },
        right: { distance: 0, curvature: 0.55, ...right },
      },
    };
  }

  function onCurves(result) {
    return result.contours.flatMap((contour) =>
      contour.points.filter((point) => !point.type)
    );
  }

  const roundKey = (point) => `${Math.round(point.x)},${Math.round(point.y)}`;

  function cornerDiff(plain, rounded) {
    const plainKeys = new Set(onCurves(plain).map(roundKey));
    const roundedKeys = new Set(onCurves(rounded).map(roundKey));
    return {
      gone: onCurves(plain).filter((point) => !roundedKeys.has(roundKey(point))),
      added: onCurves(rounded).filter((point) => !plainKeys.has(roundKey(point))),
    };
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function arcRuns(result, plain = null) {
    const added = plain ? new Set(cornerDiff(plain, result).added.map(roundKey)) : null;
    const isArcEnd = (point) => (added ? added.has(roundKey(point)) : point.smooth);
    const runs = [];
    for (const contour of result.contours) {
      const points = contour.points;
      for (let i = 0; i + 3 < points.length; i++) {
        if (
          !points[i].type &&
          points[i + 1].type &&
          points[i + 2].type &&
          !points[i + 3].type &&
          isArcEnd(points[i]) &&
          isArcEnd(points[i + 3])
        ) {
          runs.push({
            start: points[i],
            handleIn: points[i + 1],
            handleOut: points[i + 2],
            end: points[i + 3],
          });
        }
      }
    }
    return runs;
  }

  describe("a curved arm keeps its shape", () => {
    function makeCurvedArmRibbon(distance) {
      return {
        version: 1,
        nextId: 6,
        contours: [
          {
            id: 1,
            closed: false,
            defaultWidth: 60,
            singleSided: null,
            points: [
              { id: 4, x: 79, y: 359, type: null, smooth: false },
              {
                id: 3,
                x: 76,
                y: 500,
                type: null,
                smooth: false,
                corner: {
                  linked: false,
                  left: { distance, curvature: 0.56 },
                  right: { distance, curvature: 0.81 },
                },
              },
              { id: 12, x: 196, y: 653, type: "cubic" },
              { id: 13, x: 426, y: 608, type: "cubic" },
              { id: 2, x: 418, y: 425, type: null, smooth: false },
            ],
          },
        ],
        generated: [],
      };
    }

    function armLeavingCorner(result, side) {
      for (const [contourIndex, entry] of result.provenance.entries()) {
        const points = result.contours[contourIndex].points;
        const pointMap = entry.pointMap || [];
        for (let i = 0; i + 3 < points.length; i++) {
          const quad = [i, i + 1, i + 2, i + 3];
          if (points[quad[0]].type || points[quad[3]].type) continue;
          if (!points[quad[1]].type || !points[quad[2]].type) continue;
          const ends = [pointMap[quad[0]], pointMap[quad[3]]];
          if (ends.some((end) => end?.ribbonPointId === 2 && end.side === side)) {
            return quad.map((k) => ({ x: points[k].x, y: points[k].y }));
          }
        }
      }
      return null;
    }

    function greatestDeparture(shorter, longer) {
      const a = new Bezier(shorter);
      const b = new Bezier(longer);
      let worst = 0;
      for (let i = 0; i <= 400; i++) {
        const p = a.get(i / 400);
        let nearest = Infinity;
        for (let j = 0; j <= 1200; j++) {
          const q = b.get(j / 1200);
          nearest = Math.min(nearest, Math.hypot(p.x - q.x, p.y - q.y));
        }
        worst = Math.max(worst, nearest);
      }
      return worst;
    }

    function cornerPoint(result, side) {
      for (const [contourIndex, entry] of result.provenance.entries()) {
        const points = result.contours[contourIndex].points;
        const pointMap = entry.pointMap || [];
        for (let i = 0; i < points.length; i++) {
          const at = pointMap[i];
          if (!points[i].type && at?.ribbonPointId === 3 && at.side === side) {
            return { x: points[i].x, y: points[i].y };
          }
        }
      }
      return null;
    }

    function arcNear(result, corner) {
      let best = null;
      for (const contour of result.contours) {
        const points = contour.points;
        for (let i = 0; i + 3 < points.length; i++) {
          const run = points.slice(i, i + 4);
          if (run[0].type || run[3].type || !run[1].type || !run[2].type) continue;
          if (!run[0].smooth || !run[3].smooth) continue;
          const reach = Math.max(
            Math.hypot(run[0].x - corner.x, run[0].y - corner.y),
            Math.hypot(run[3].x - corner.x, run[3].y - corner.y)
          );
          if (!best || reach < best.reach) {
            best = { reach, run: run.map((point) => ({ x: point.x, y: point.y })) };
          }
        }
      }
      return best?.run ?? null;
    }

    for (const side of ["left", "right"]) {
      it(`on the ${side} side`, () => {
        const sharp = generateFromRibbon(makeCurvedArmRibbon(0));
        const rounded = generateFromRibbon(makeCurvedArmRibbon(36));
        const before = armLeavingCorner(sharp, side);
        const after = armLeavingCorner(rounded, side);
        expect(before, "sharp arm").to.not.equal(null);
        expect(after, "rounded arm").to.not.equal(null);
        expect(greatestDeparture(after, before)).to.be.lessThan(1.5);
      });

      it(`starts and ends on the arms it joins, on the ${side} side`, () => {
        const sharp = generateFromRibbon(makeCurvedArmRibbon(0));
        const corner = cornerPoint(sharp, side);
        const curved = armLeavingCorner(sharp, side);
        expect(corner, "sharp corner").to.not.equal(null);
        const straightEnd = (() => {
          for (const [contourIndex, entry] of sharp.provenance.entries()) {
            const points = sharp.contours[contourIndex].points;
            const pointMap = entry.pointMap || [];
            for (let i = 0; i < points.length; i++) {
              const at = pointMap[i];
              if (!points[i].type && at?.ribbonPointId === 4 && at.side === side) {
                return { x: points[i].x, y: points[i].y };
              }
            }
          }
          return null;
        })();
        expect(straightEnd, "straight arm end").to.not.equal(null);
        const onStraight = (point) => {
          const dx = corner.x - straightEnd.x;
          const dy = corner.y - straightEnd.y;
          const length = Math.hypot(dx, dy);
          const along =
            ((point.x - straightEnd.x) * dx + (point.y - straightEnd.y) * dy) / length;
          const foot = {
            x: straightEnd.x + (dx / length) * along,
            y: straightEnd.y + (dy / length) * along,
          };
          return Math.hypot(point.x - foot.x, point.y - foot.y);
        };
        const onCurved = (point) => {
          const bezier = new Bezier(curved);
          let nearest = Infinity;
          for (let j = 0; j <= 2000; j++) {
            const q = bezier.get(j / 2000);
            nearest = Math.min(nearest, Math.hypot(point.x - q.x, point.y - q.y));
          }
          return nearest;
        };
        for (const distance of [10, 36, 80]) {
          const arc = arcNear(
            generateFromRibbon(makeCurvedArmRibbon(distance)),
            corner
          );
          expect(arc, `arc at distance ${distance}`).to.not.equal(null);
          for (const end of [arc[0], arc[3]]) {
            expect(
              Math.min(onStraight(end), onCurved(end)),
              `arc end off both arms at distance ${distance}`
            ).to.be.lessThan(1);
          }
        }
      });

      it(`bows toward the corner on the ${side} side`, () => {
        const corner = cornerPoint(generateFromRibbon(makeCurvedArmRibbon(0)), side);
        expect(corner, "sharp corner").to.not.equal(null);
        for (const distance of [10, 36, 80]) {
          const arc = arcNear(
            generateFromRibbon(makeCurvedArmRibbon(distance)),
            corner
          );
          expect(arc, `arc at distance ${distance}`).to.not.equal(null);
          const middle = new Bezier(arc).get(0.5);
          const chordMiddle = {
            x: (arc[0].x + arc[3].x) / 2,
            y: (arc[0].y + arc[3].y) / 2,
          };
          const toCorner = (point) =>
            Math.hypot(point.x - corner.x, point.y - corner.y);
          expect(
            toCorner(middle),
            `arc at distance ${distance} bows away from its corner`
          ).to.be.lessThan(toCorner(chordMiddle));
        }
      });
    }
  });

  it("a distance of zero leaves the corner sharp", () => {
    const plain = generateFromRibbon(makeAnglePointRibbon());
    const off = generateFromRibbon(makeAnglePointRibbon(cornerBlock()));
    expect(off.contours).to.deep.equal(plain.contours);
  });

  it("trims each arm back by the distance, on both sides", () => {
    const plain = generateFromRibbon(makeAnglePointRibbon());
    const rounded = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({ left: { distance: 20 }, right: { distance: 20 } })
      )
    );
    const { gone, added } = cornerDiff(plain, rounded);
    expect(gone).to.have.length(2);
    expect(added).to.have.length(4);
    for (const corner of gone) {
      const near = added.filter((point) => Math.abs(distance(point, corner) - 20) <= 1);
      expect(near).to.have.length(2);
    }
  });

  it("draws a straight chamfer at curvature zero", () => {
    const plain = generateFromRibbon(makeAnglePointRibbon());
    const rounded = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({
          left: { distance: 20, curvature: 0 },
          right: { distance: 20, curvature: 0 },
        })
      )
    );
    const runs = arcRuns(rounded, plain);
    expect(runs).to.have.length(2);
    for (const run of runs) {
      expect(distance(run.handleIn, run.start)).to.be.at.most(1);
      expect(distance(run.handleOut, run.end)).to.be.at.most(1);
      expect(run.start.smooth, "chamfer start").to.not.equal(true);
      expect(run.end.smooth, "chamfer end").to.not.equal(true);
    }
  });

  it("puts both handles on the corner at curvature one", () => {
    const plain = generateFromRibbon(makeAnglePointRibbon());
    const rounded = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({
          left: { distance: 20, curvature: 1 },
          right: { distance: 20, curvature: 1 },
        })
      )
    );
    const { gone } = cornerDiff(plain, rounded);
    const runs = arcRuns(rounded);
    expect(runs).to.have.length(2);
    for (const run of runs) {
      const corner = gone.find((point) => distance(point, run.start) <= 21);
      expect(corner).to.not.equal(undefined);
      expect(distance(run.handleIn, corner)).to.be.at.most(1);
      expect(distance(run.handleOut, corner)).to.be.at.most(1);
    }
  });

  it("rounds one side only when the two sides are unlinked", () => {
    const plain = generateFromRibbon(makeAnglePointRibbon());
    const rounded = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({ linked: false, left: { distance: 20 }, right: { distance: 0 } })
      )
    );
    const { gone, added } = cornerDiff(plain, rounded);
    expect(gone).to.have.length(1);
    expect(added).to.have.length(2);
  });

  it("clamps a distance longer than the arm it runs along", () => {
    const far = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({ left: { distance: 1000 }, right: { distance: 1000 } })
      )
    );
    const farther = generateFromRibbon(
      makeAnglePointRibbon(
        cornerBlock({ left: { distance: 10000 }, right: { distance: 10000 } })
      )
    );
    for (const point of onCurves(far)) {
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).to.equal(true);
    }
    expect(farther.contours).to.deep.equal(far.contours);
  });

  it("keeps a collapsed side sharp", () => {
    const withCollapsedSide = (cornerFields) => {
      const ribbon = makeAnglePointRibbon(cornerFields);
      ribbon.contours[0].points[1].width = { left: 40, right: 0.2 };
      return generateFromRibbon(ribbon);
    };
    const { gone, added } = cornerDiff(
      withCollapsedSide(),
      withCollapsedSide(
        cornerBlock({ left: { distance: 20 }, right: { distance: 20 } })
      )
    );
    expect(gone).to.have.length(1);
    expect(added).to.have.length(2);
  });
});

describe("ribbon-generator round caps", () => {
  it("generates round caps on straight-line terminal segments", () => {
    const ribbon = {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 60,
          singleSided: null,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              type: null,
              smooth: false,
              capStyle: "round",
              capRadiusRatio: 1 / 8,
              capTension: 0.55,
            },
            { id: 3, x: 200, y: 0, type: null, smooth: false },
            { id: 4, x: 400, y: 50, type: null, smooth: false },
          ],
        },
      ],
      generated: [],
    };
    const generated = generateFromRibbon(ribbon);
    expect(generated.contours.length).to.equal(1);
  });

  it("keeps provenance on handles next to a round-capped endpoint", () => {
    const ribbon = {
      version: 1,
      nextId: 20,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 60,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false },
            { id: 3, x: 60, y: 10, type: "cubic" },
            { id: 4, x: 140, y: 30, type: "cubic" },
            { id: 5, x: 200, y: 50, type: null, smooth: true },
            { id: 6, x: 260, y: 70, type: "cubic" },
            { id: 7, x: 340, y: 90, type: "cubic" },
            {
              id: 8,
              x: 400,
              y: 100,
              type: null,
              smooth: false,
              capStyle: "round",
              capRadiusRatio: 1 / 8,
              capTension: 0.55,
            },
          ],
        },
      ],
      generated: [],
    };
    const { provenance } = generateFromRibbon(ribbon);
    const pointMap = provenance[0].pointMap;
    for (const side of ["left", "right"]) {
      const entry = pointMap.find(
        (item) => item?.ribbonPointId === 5 && item.side === side && item.role === "out"
      );
      expect(entry, `point 5 ${side} out`).to.not.equal(undefined);
    }
  });
});

describe("ribbon-generator near-zero handle stabilization", () => {
  it("does not flip near-zero handles across the anchor", () => {
    const ribbon = {
      version: 1,
      nextId: 6,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              type: null,
              smooth: false,
              width: { left: 40, right: 40, linked: true },
              nudge: { left: 0, right: 0 },
              editable: { left: false, right: false },
              handleOffsets: {},
            },
            { id: 3, x: 0.00001, y: 0, type: "cubic", smooth: false },
            { id: 4, x: 120, y: 40, type: "cubic", smooth: false },
            {
              id: 5,
              x: 160,
              y: 0,
              type: null,
              smooth: false,
              width: { left: 40, right: 40, linked: true },
              nudge: { left: 0, right: 0 },
              editable: { left: false, right: false },
              handleOffsets: {},
            },
          ],
        },
      ],
      generated: [],
    };

    const result = generateFromRibbon(ribbon);
    const allPoints = result.contours.flatMap((contour) => contour.points);
    for (const point of allPoints) {
      expect(Number.isFinite(point.x)).to.equal(true);
      expect(Number.isFinite(point.y)).to.equal(true);
    }
  });
});

function boundaryCubicRibbon({
  startWidth = 40,
  endWidth = 145,
  rightStartWidth = startWidth,
  rightEndWidth = endWidth,
  singleSided = null,
  mirrorX = false,
  reversed = false,
  points = null,
} = {}) {
  const sourcePoints = points ?? [
    { x: 408, y: 105 },
    { x: 745, y: 105 },
    { x: 906, y: 176 },
    { x: 936, y: 338 },
  ];
  const position = (point) => ({
    x: mirrorX ? -point.x : point.x,
    y: point.y,
  });
  const onCurve = (id, point, left, right) => ({
    id,
    ...position(point),
    type: null,
    smooth: false,
    width: { left, right, linked: left === right },
    nudge: { left: 0, right: 0 },
    editable: { left: true, right: true },
    handleOffsets: {},
  });
  return {
    version: 1,
    nextId: 6,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 80,
        singleSided,
        capStyle: "butt",
        reversed,
        points: [
          onCurve(2, sourcePoints[0], startWidth, rightStartWidth),
          {
            id: 3,
            ...position(sourcePoints[1]),
            type: "cubic",
            smooth: false,
          },
          {
            id: 4,
            ...position(sourcePoints[2]),
            type: "cubic",
            smooth: false,
          },
          onCurve(5, sourcePoints[3], endWidth, rightEndWidth),
        ],
      },
    ],
    generated: [],
  };
}

function generatedPointFor(result, ribbonPointId, side, role) {
  for (const [contourIndex, provenance] of result.provenance.entries()) {
    const pointIndex = provenance.pointMap.findIndex(
      (entry) =>
        entry?.ribbonPointId === ribbonPointId &&
        entry.side === side &&
        entry.role === role
    );
    if (pointIndex >= 0) {
      return result.contours[contourIndex].points[pointIndex];
    }
  }
  return undefined;
}

function provenancePointMap(result) {
  const mapped = new Map();
  for (const [contourIndex, provenance] of result.provenance.entries()) {
    for (const [pointIndex, entry] of provenance.pointMap.entries()) {
      if (!entry) {
        continue;
      }
      mapped.set(
        `${entry.ribbonPointId}/${entry.side}/${entry.role}`,
        result.contours[contourIndex].points[pointIndex]
      );
    }
  }
  return mapped;
}

function allGeneratedCoordinatesFinite(result) {
  return result.contours.every((contour) =>
    contour.points.every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y)
    )
  );
}

function unitVector(from, to) {
  const x = to.x - from.x;
  const y = to.y - from.y;
  const length = Math.hypot(x, y);
  return { x: x / length, y: y / length };
}

function detachedHandleGeometry({ startWidth, endWidth }) {
  const ribbon = boundaryCubicRibbon({ startWidth, endWidth });
  ribbon.contours[0].points[0].handleOffsets.leftOut = {
    x: 24,
    y: 0,
    detached: true,
  };
  const result = generateFromRibbon(ribbon);
  return {
    leftStartHandle: generatedPointFor(result, 2, "left", "out"),
  };
}

function nudgedEdgePointGeometry(
  nudge,
  { pin = null, startHandleOffsets = {}, endHandleOffsets = {}, handleNudge = 0 } = {}
) {
  const ribbon = {
    version: 1,
    nextId: 6,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 40,
        singleSided: null,
        points: [
          {
            id: 2,
            x: 0,
            y: 0,
            type: null,
            smooth: false,
            width: { left: 20, right: 20, linked: true },
            nudge: { left: nudge, right: 0 },
            handleNudge: { left: handleNudge, right: 0 },
            segmentCurvature: { left: pin, right: null },
            editable: { left: true, right: true },
            handleOffsets: startHandleOffsets,
          },
          { id: 3, x: 40, y: 60, type: "cubic", smooth: false },
          { id: 4, x: 120, y: 60, type: "cubic", smooth: false },
          {
            id: 5,
            x: 160,
            y: 0,
            type: null,
            smooth: false,
            width: { left: 20, right: 20, linked: true },
            nudge: { left: 0, right: 0 },
            editable: { left: true, right: true },
            handleOffsets: endHandleOffsets,
          },
        ],
      },
    ],
    generated: [],
  };
  const result = generateFromRibbon(ribbon);
  const points = result.contours[0].points;
  const pointMap = result.provenance[0].pointMap;
  const findEntry = (ribbonPointId, role) => {
    const index = pointMap.findIndex(
      (entry) =>
        entry &&
        entry.ribbonPointId === ribbonPointId &&
        entry.side === "left" &&
        entry.role === role
    );
    return index < 0 ? null : { point: points[index], provenance: pointMap[index] };
  };
  const entries = [
    findEntry(2, "onCurve"),
    findEntry(2, "out"),
    findEntry(5, "in"),
    findEntry(5, "onCurve"),
  ];
  return {
    onCurve: entries[0].point,
    onCurveProvenance: entries[0].provenance,
    handle: entries[1].point,
    segmentPoints: entries.map((entry) => entry.point),
    provenance: entries.map((entry) => entry.provenance),
  };
}

function straightControlledRibbon(halfWidthAtFive, { farEnd = "smooth" } = {}) {
  const a = { x: 60, y: 60 };
  const b = { x: 140, y: 100 };
  const along = Math.atan2(b.y - a.y, b.x - a.x);
  const reach = 45;
  const onCurve = (id, x, y, smooth, halfWidth) => ({
    id,
    x,
    y,
    type: null,
    smooth,
    width: { left: halfWidth, right: halfWidth, linked: true },
    nudge: { left: 0, right: 0 },
    editable: { left: false, right: false },
    handleOffsets: {},
  });
  const offCurve = (id, x, y) => ({ id, x, y, type: "cubic", smooth: false });
  const smoothFarEnd = farEnd === "smooth";
  return {
    version: 1,
    nextId: 10,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 40,
        singleSided: null,
        points: [
          onCurve(2, 0, 0, false, 20),
          offCurve(3, 10, 50),
          offCurve(
            4,
            Math.round(a.x - Math.cos(along) * reach),
            Math.round(a.y - Math.sin(along) * reach)
          ),
          onCurve(5, a.x, a.y, true, halfWidthAtFive),
          onCurve(6, b.x, b.y, smoothFarEnd, 20),
          smoothFarEnd
            ? offCurve(
                7,
                Math.round(b.x + Math.cos(along) * reach),
                Math.round(b.y + Math.sin(along) * reach)
              )
            : offCurve(7, 200, 160),
          smoothFarEnd ? offCurve(8, 190, 60) : offCurve(8, 240, 60),
          onCurve(9, 200, 0, false, 20),
        ],
      },
    ],
    generated: [],
  };
}

function straightControlledEdgePointOffsets(halfWidthAtFive, tied, options = {}) {
  const ribbon = straightControlledRibbon(halfWidthAtFive, options);
  ribbon.contours[0].points[3].width.tied = tied;
  ribbon.contours[0].points[4].width.tied = tied;
  const result = generateFromRibbon(ribbon);
  const points = result.contours[0].points;
  const pointMap = result.provenance[0].pointMap;
  return [
    [5, { x: 60, y: 60 }],
    [6, { x: 140, y: 100 }],
  ].map(([id, ribbonPoint]) => {
    const index = pointMap.findIndex(
      (entry) =>
        entry &&
        entry.ribbonPointId === id &&
        entry.side === "left" &&
        entry.role === "onCurve"
    );
    const edgePoint = points[index];
    return Math.hypot(edgePoint.x - ribbonPoint.x, edgePoint.y - ribbonPoint.y);
  });
}

function straightControlledHandles(halfWidthAtFive, ribbonOverride = null) {
  const result = generateFromRibbon(
    ribbonOverride ?? straightControlledRibbon(halfWidthAtFive)
  );
  const points = result.contours[0].points;
  const pointMap = result.provenance[0].pointMap;
  const find = (side, role) => {
    const index = pointMap.findIndex(
      (entry) =>
        entry && entry.ribbonPointId === 5 && entry.side === side && entry.role === role
    );
    return index < 0 ? null : points[index];
  };
  const handles = [];
  for (const side of ["left", "right"]) {
    const anchor = find(side, "onCurve");
    const handle = find(side, "in");
    if (!anchor || !handle) continue;
    handles.push({
      side,
      angle: (Math.atan2(handle.y - anchor.y, handle.x - anchor.x) * 180) / Math.PI,
      gridDegrees: handleGridDegrees(anchor, handle),
    });
  }
  return handles;
}

function smoothJunctionRibbon(halfWidth) {
  const onCurve = (id, x, y, smooth) => ({
    id,
    x,
    y,
    type: null,
    smooth,
    width: { left: halfWidth, right: halfWidth, linked: true },
    nudge: { left: 0, right: 0 },
    editable: { left: false, right: false },
    handleOffsets: {},
  });
  const offCurve = (id, x, y) => ({ id, x, y, type: "cubic", smooth: false });
  return {
    version: 1,
    nextId: 9,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: halfWidth * 2,
        singleSided: null,
        points: [
          onCurve(2, 0, 0, false),
          offCurve(3, 20, 40),
          offCurve(4, 50, 40),
          onCurve(5, 60, 60, true),
          offCurve(6, 70, 80),
          offCurve(7, 100, 100),
          onCurve(8, 120, 60, false),
        ],
      },
    ],
    generated: [],
  };
}

function smoothJunctionPositions(nudge) {
  const ribbon = smoothJunctionRibbon(20);
  const smoothPoint = ribbon.contours[0].points.find((point) => point.id === 5);
  smoothPoint.nudge.left = nudge;
  smoothPoint.editable.left = true;
  const generated = generateFromRibbon(ribbon);
  const positions = {};
  for (const [contourIndex, entry] of generated.provenance.entries()) {
    for (const [pointIndex, provenance] of entry.pointMap.entries()) {
      if (
        provenance?.ribbonPointId === 5 &&
        provenance.side === "left" &&
        ["onCurve", "in", "out"].includes(provenance.role)
      ) {
        positions[provenance.role] =
          generated.contours[contourIndex].points[pointIndex];
      }
    }
  }
  return positions;
}

function smoothJunctionAxes(ribbon) {
  const axes = [];
  for (const contour of generateFromRibbon(ribbon).contours) {
    const points = contour.points;
    for (let i = 1; i < points.length - 1; i++) {
      const point = points[i];
      if (point.type || !point.smooth) continue;
      const previous = points[i - 1];
      const next = points[i + 1];
      if (!previous.type || !next.type) continue;
      const angleIn = Math.atan2(previous.y - point.y, previous.x - point.x);
      const angleOut = Math.atan2(next.y - point.y, next.x - point.x);
      axes.push({
        angle: (angleIn * 180) / Math.PI,
        misalignmentDegrees: Math.abs(
          (Math.abs(angleIn - angleOut) * 180) / Math.PI - 180
        ),
        gridDegrees: handleGridDegrees(point, previous),
        kinkGridDegrees: (gridKinkAllowance(previous, point, next) * 180) / Math.PI,
      });
    }
  }
  return axes;
}

// Rounding bends a handle by up to atan(sqrt(2) / length).
function handleGridDegrees(anchor, handle) {
  const length = Math.hypot(handle.x - anchor.x, handle.y - anchor.y);
  return (Math.atan(Math.SQRT2 / Math.max(length, Math.SQRT2)) * 180) / Math.PI;
}

function roundContours(contours) {
  return contours.map((contour) => ({
    isClosed: contour.isClosed === true,
    points: contour.points.map((point) => {
      const rounded = {
        x: round(point.x),
        y: round(point.y),
      };
      if (point.type) rounded.type = point.type;
      if (point.smooth) rounded.smooth = true;
      return rounded;
    }),
  }));
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

describe("ribbon-generator edgePoint angle lock", () => {
  function diagonalRibbon(
    edgePointAngleLock,
    capStyle = "butt",
    edgePointAngleLockMode
  ) {
    return {
      version: 1,
      nextId: 4,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          capStyle,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false },
            {
              id: 3,
              x: 100,
              y: 100,
              type: null,
              smooth: false,
              edgePointAngleLock,
              edgePointAngleLockMode,
            },
          ],
        },
      ],
      generated: [],
    };
  }

  function terminalOnCurves(result) {
    const points = result.contours[0].points;
    const pointMap = result.provenance[0].pointMap;
    return points.filter(
      (point, index) =>
        pointMap[index]?.ribbonPointId === 3 && pointMap[index].role === "onCurve"
    );
  }

  it("leaves the edgePoint on the geometric normal without a lock", () => {
    const ends = terminalOnCurves(generateFromRibbon(diagonalRibbon(null)));
    expect(ends).to.have.length(2);
    expect(ends[0].x).to.not.equal(ends[1].x);
    expect(ends[0].y).to.not.equal(ends[1].y);
  });

  it("locks the terminal edgePoint vertical", () => {
    const ends = terminalOnCurves(generateFromRibbon(diagonalRibbon("vertical")));
    expect(ends).to.have.length(2);
    expect(ends[0].x).to.equal(100);
    expect(ends[1].x).to.equal(100);
    expect(Math.abs(ends[0].y - ends[1].y)).to.be.closeTo(80 * Math.SQRT2, 1);
  });

  it("locks the terminal edgePoint horizontal", () => {
    const ends = terminalOnCurves(generateFromRibbon(diagonalRibbon("horizontal")));
    expect(ends).to.have.length(2);
    expect(ends[0].y).to.equal(100);
    expect(ends[1].y).to.equal(100);
    expect(Math.abs(ends[0].x - ends[1].x)).to.be.closeTo(80 * Math.SQRT2, 1);
  });

  it("keeps the stroke 80 wide across the centerline under a lock", () => {
    for (const lock of [null, "horizontal", "vertical"]) {
      const ends = terminalOnCurves(generateFromRibbon(diagonalRibbon(lock)));
      const across = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
      const width = Math.abs(
        (ends[0].x - ends[1].x) * across.x + (ends[0].y - ends[1].y) * across.y
      );
      expect(width, `lock ${lock}`).to.be.closeTo(80, 1);
    }
  });

  it("keeps the edgePoint 80 long, and the stroke thinner, in edgePoint mode", () => {
    const ends = terminalOnCurves(
      generateFromRibbon(diagonalRibbon("vertical", "butt", "edgePoint"))
    );
    expect(ends).to.have.length(2);
    expect(Math.abs(ends[0].y - ends[1].y)).to.equal(80);
    const across = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
    expect(
      Math.abs((ends[0].x - ends[1].x) * across.x + (ends[0].y - ends[1].y) * across.y)
    ).to.be.closeTo(80 * Math.SQRT1_2, 1);
  });

  it("defaults to keeping the stroke width", () => {
    const stated = terminalOnCurves(
      generateFromRibbon(diagonalRibbon("vertical", "butt", "stroke"))
    );
    const bare = terminalOnCurves(generateFromRibbon(diagonalRibbon("vertical")));
    expect(bare.map((point) => [point.x, point.y])).to.deep.equal(
      stated.map((point) => [point.x, point.y])
    );
  });

  it("applies under every cap style", () => {
    for (const capStyle of ["butt", "sharp", "round", "drop"]) {
      const locked = generateFromRibbon(diagonalRibbon("vertical", capStyle));
      const plain = generateFromRibbon(diagonalRibbon(null, capStyle));
      expect(locked.contours, capStyle).to.not.deep.equal(plain.contours);
      if (capStyle === "butt" || capStyle === "sharp") {
        const ends = terminalOnCurves(locked);
        expect(ends.length, capStyle).to.be.greaterThan(0);
        for (const end of ends) {
          expect(end.x, capStyle).to.equal(100);
        }
      }
    }
  });
});

describe("ribbon-generator serif field translation", () => {
  function serifStem({ serif = undefined, contourSerif = undefined } = {}) {
    return {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle: "serif",
          ...(contourSerif ? { serif: contourSerif } : {}),
          points: [
            { id: 2, x: 0, y: 0, ...(serif ? { serif } : {}) },
            { id: 3, x: 0, y: 400 },
          ],
        },
      ],
      generated: [],
    };
  }

  const ALL_NULL_HALF = Object.fromEntries(
    SERIF_HALF_FIELDS.map((field) => [field, null])
  );

  it("keeps a null-valued serif terminal at its recorded shape", () => {
    const result = generateFromRibbon(
      serifStem({ serif: { left: ALL_NULL_HALF, right: ALL_NULL_HALF } })
    );
    const terminal = result.contours[0].points.slice(0, 7);
    expect(terminal).to.deep.equal([
      { x: 40, y: 0, smooth: false },
      { x: 40, y: 400, smooth: false },
      { x: 40, y: 400, type: "cubic" },
      { x: 40, y: 400, type: "cubic" },
      { x: 40, y: 400, smooth: false },
      { x: 40, y: 400, type: "cubic" },
      { x: 40, y: 400, type: "cubic" },
    ]);
  });

  it("normalizes every serif field to a number", () => {
    const point = normalizeRibbonData(
      serifStem({
        serif: {
          left: ALL_NULL_HALF,
          right: ALL_NULL_HALF,
          undersideCup: null,
        },
      })
    ).contours[0].points[0];

    for (const side of ["left", "right"]) {
      for (const field of SERIF_HALF_FIELDS) {
        expect(point.serif[side][field], `${side}.${field}`).to.be.a("number");
      }
    }
    expect(point.serif.undersideCup).to.be.a("number");
  });

  it("does not read a contour serif after normalization", () => {
    const serif = { left: ALL_NULL_HALF, right: ALL_NULL_HALF };
    const contourSerif = {
      left: { wingLength: 80 },
      right: { wingLength: 80 },
    };
    const baseline = generateFromRibbon(serifStem({ serif }));
    const withContourSerif = generateFromRibbon(serifStem({ serif, contourSerif }));

    expect(withContourSerif.contours).to.deep.equal(baseline.contours);
  });

  it("carries per-point serif values through to generation", () => {
    const canonical = {
      version: 1,
      nextId: 3,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle: "serif",
          points: [
            { id: 1, x: 0, y: 0, serif: { left: { wingLength: 80 } } },
            { id: 2, x: 0, y: 300 },
          ],
        },
      ],
      generated: [],
    };
    const result = generateFromRibbon(canonical);
    const xs = result.contours[0].points.map((point) => point.x);
    expect(Math.max(...xs)).to.be.above(100);
  });
});

describe("ribbon-generator serif reach clamping", () => {
  function shortStem(reach) {
    const half = {
      wingLength: 80,
      tipThickness: 30,
      wingSlope: 0,
      tipCutAngle: 0,
      reach,
      tension: 0.7,
      concavity: 0.8,
    };
    return {
      version: 1,
      nextId: 4,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle: "serif",
          points: [
            {
              id: 1,
              x: 0,
              y: 0,
              serif: {
                left: half,
                right: half,
                axisMode: "perpendicular",
                axisAngle: 0,
                undersideCup: 0,
              },
            },
            { id: 2, x: 0, y: 40 },
            { id: 3, x: 0, y: 400 },
          ],
        },
      ],
      generated: [],
    };
  }

  it("never consumes more than the terminal segment", () => {
    const result = generateFromRibbon(shortStem(400));
    const ys = result.contours[0].points.map((point) => point.y);
    expect(Math.max(...ys)).to.be.closeTo(400, 2);
  });

  it("keeps the emitted point count stable at the clamped terminal", () => {
    const clamped = generateFromRibbon(shortStem(400));
    const roomy = generateFromRibbon(shortStem(20));
    expect(clamped.contours[0].points.length).to.equal(roomy.contours[0].points.length);
  });

  it("produces a finite outline when reach far exceeds the segment", () => {
    const result = generateFromRibbon(shortStem(10000));
    for (const point of result.contours[0].points) {
      expect(Number.isFinite(point.x)).to.equal(true);
      expect(Number.isFinite(point.y)).to.equal(true);
    }
  });
});

describe("ribbon-generator serif units mode", () => {
  const ratios = {
    wingLength: 0.8,
    tipThickness: 0.3,
    wingSlope: 0,
    tipCutAngle: 10,
    reach: 0.6,
    tension: 0.7,
    concavity: 0.8,
  };
  const stem = (width) => ({
    version: 1,
    nextId: 3,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: width,
        capStyle: "serif",
        points: [
          {
            id: 1,
            x: 0,
            y: 0,
            width: { left: width / 2, right: width / 2 },
            serif: {
              left: ratios,
              right: ratios,
              axisMode: "perpendicular",
              axisAngle: 0,
              undersideCup: 0,
            },
          },
          { id: 2, x: 0, y: 400, width: { left: width / 2, right: width / 2 } },
        ],
      },
    ],
    generated: [],
  });
  const widthOf = (result) => {
    const xs = result.contours[0].points.map((point) => point.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  it("scales serif lengths with stroke width in normalized mode", () => {
    const thin = generateFromRibbon(stem(100), { serifUnitsMode: "normalized" });
    const thick = generateFromRibbon(stem(200), { serifUnitsMode: "normalized" });
    expect(widthOf(thick)).to.be.closeTo(widthOf(thin) * 2, 2);
  });
  it("defaults to absolute units", () => {
    expect(widthOf(generateFromRibbon(stem(150)))).to.be.closeTo(
      widthOf(generateFromRibbon(stem(150), { serifUnitsMode: "absolute" })),
      1e-6
    );
  });
});

describe("ribbon-generator serif on a stroke the axis is not square to", () => {
  const halfSerif = {
    wingLength: 40,
    tipThickness: 20,
    wingSlope: 20,
    tipCutAngle: 0,
    reach: 0,
    tension: 0.5,
    concavity: 0.5,
    easeDistance: 0,
    easeCurvature: 0,
  };
  const stem = (tiltDegrees, { serif = true } = {}) => {
    const radians = (tiltDegrees * Math.PI) / 180;
    const width = { left: 40, right: 40, linked: true, tied: true };
    return {
      version: 1,
      nextId: 3,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          capStyle: "butt",
          points: [
            {
              id: 1,
              x: 0,
              y: 0,
              width,
              capStyle: serif ? "serif" : null,
              serif: {
                left: halfSerif,
                right: halfSerif,
                axisMode: "horizontal",
                axisAngle: 0,
                undersideCup: 0,
              },
            },
            {
              id: 2,
              x: Math.sin(radians) * 400,
              y: Math.cos(radians) * 400,
              width,
              edgePointAngleLock: "horizontal",
            },
          ],
        },
      ],
      generated: [],
    };
  };

  function wallDistances(data) {
    const result = generateFromRibbon(data);
    const points = result.contours[0].points;
    const [start, end] = data.contours[0].points;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const perpendicular = {
      x: (end.y - start.y) / length,
      y: -(end.x - start.x) / length,
    };
    return result.provenance[0].pointMap
      .map((entry, index) => ({ entry, point: points[index] }))
      .filter(({ entry }) => entry.role === "onCurve" && entry.side)
      .map(({ point }) =>
        Math.abs(
          (point.x - start.x) * perpendicular.x + (point.y - start.y) * perpendicular.y
        )
      );
  }

  it("leaves both walls where the stroke alone put them", () => {
    for (const tilt of [0, 10, 20, 30, 40]) {
      const plain = wallDistances(stem(tilt, { serif: false }));
      const serifed = wallDistances(stem(tilt));
      expect(serifed.length, `tilt ${tilt}`).to.equal(plain.length);
      serifed.forEach((distance, index) => {
        expect(Math.abs(distance - plain[index]), `tilt ${tilt}`).to.be.below(0.51);
      });
    }
  });
});

describe("ribbon-generator collapsed serif points", () => {
  const half = {
    wingLength: 0,
    tipThickness: 0,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 0,
    tension: 0,
    concavity: 0,
  };
  const data = () => ({
    version: 1,
    nextId: 3,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 100,
        capStyle: "serif",
        points: [
          {
            id: 1,
            x: 0,
            y: 0,
            serif: {
              left: half,
              right: half,
              axisMode: "perpendicular",
              axisAngle: 0,
              undersideCup: 0,
            },
          },
          { id: 2, x: 0, y: 300 },
        ],
      },
    ],
    generated: [],
  });
  it("drops coincident points only when requested", () => {
    const kept = generateFromRibbon(data());
    const dropped = generateFromRibbon(data(), { removeCollapsedPoints: true });
    expect(dropped.contours[0].points.length).to.be.below(
      kept.contours[0].points.length
    );
  });

  const straightBracket = {
    wingLength: 40,
    tipThickness: 30,
    wingSlope: 10,
    tipCutAngle: 0,
    reach: 60,
    tension: 0,
    concavity: 0,
    easeDistance: 0,
    easeCurvature: 0,
  };
  const bracketData = () => {
    const ribbon = data();
    const serif = ribbon.contours[0].points[0].serif;
    serif.left = { ...straightBracket };
    serif.right = { ...straightBracket };
    return ribbon;
  };
  const curveSegments = (points) => {
    const segments = [];
    for (let index = 0; index < points.length; index++) {
      const window = [0, 1, 2, 3].map((step) => points[(index + step) % points.length]);
      if (window[0].type || !window[1].type || !window[2].type || window[3].type)
        continue;
      segments.push(window);
    }
    return segments;
  };
  const isFlat = ([start, first, second, end]) =>
    Math.abs(first.x - start.x) <= 0.5 &&
    Math.abs(first.y - start.y) <= 0.5 &&
    Math.abs(second.x - end.x) <= 0.5 &&
    Math.abs(second.y - end.y) <= 0.5;

  it("keeps the handles of a straight curve segment by default", () => {
    const points = generateFromRibbon(bracketData()).contours[0].points;
    expect(curveSegments(points).filter(isFlat).length).to.be.above(0);
  });

  it("drops the handles of a straight curve segment when requested", () => {
    const points = generateFromRibbon(bracketData(), {
      removeCollapsedPoints: true,
    }).contours[0].points;
    expect(curveSegments(points).filter(isFlat).length).to.equal(0);
  });

  it("leaves a curve with only one collapsed handle alone", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [on(0, 0), off(0, 0), off(50, 40), on(100, 0)];
    expect(removeCollapsedOutlinePoints(points).length).to.equal(4);
  });

  it("drops both handles of a straight curve segment", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [on(0, 0), off(0, 0), off(100, 0), on(100, 0), on(100, 200)];
    expect(removeCollapsedOutlinePoints(points).map((point) => point.type)).to.eql([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("drops handles spread along the chord, not only ones on their on-curve", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [on(0, 0), off(33, 0), off(67, 0), on(100, 0), on(100, 200)];
    expect(removeCollapsedOutlinePoints(points).map((point) => point.type)).to.eql([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("drops a stacked on-curve across the contour's start", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [
      on(0, 0),
      off(50, 80),
      off(150, 80),
      on(200, 0),
      on(200, -100),
      on(0, -100),
      off(-30, -50),
      off(-20, -20),
      on(0, 0),
      off(0, 0),
      off(0, 0),
    ];
    const kept = removeCollapsedOutlinePoints(points);
    const onCurves = kept.filter((point) => !point.type);
    expect(onCurves).to.have.length(4);
    expect(kept.slice(-2)).to.eql([off(-30, -50), off(-20, -20)]);
  });

  it("keeps a handle that leaves the chord", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [on(0, 0), off(33, 0), off(67, 9), on(100, 0), on(100, 200)];
    expect(removeCollapsedOutlinePoints(points).length).to.equal(5);
  });

  it("drops handles that overshoot the chord along its own direction", () => {
    const on = (x, y) => ({ x, y });
    const off = (x, y) => ({ x, y, type: "cubic" });
    const points = [on(0, 0), off(-40, 0), off(67, 0), on(100, 0), on(100, 200)];
    expect(removeCollapsedOutlinePoints(points).map((point) => point.type)).to.eql([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("ribbon-generator single-sided serif", () => {
  const half = {
    wingLength: 20,
    tipThickness: 20,
    wingSlope: 20,
    tipCutAngle: 0,
    reach: 0,
    tension: 0,
    concavity: 0,
    easeDistance: 0,
    easeCurvature: 0,
  };
  const data = (singleSided) => ({
    version: 1,
    nextId: 3,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 80,
        singleSided,
        capStyle: "serif",
        points: [
          {
            id: 1,
            x: 400,
            y: 100,
            serif: {
              left: { ...half },
              right: { ...half },
              axisMode: "perpendicular",
              axisAngle: 0,
              undersideCup: 0,
            },
          },
          { id: 2, x: 400, y: 600 },
        ],
      },
    ],
    generated: [],
  });
  it("emits the same points single-sided as it does two-sided", () => {
    const signature = (ribbon) =>
      generateFromRibbon(ribbon).contours.map((contour) =>
        contour.points.map((point) => point.type ?? null)
      );
    expect(signature(data("left"))).to.deep.equal(signature(data(null)));
    expect(signature(data("right"))).to.deep.equal(signature(data(null)));
  });
});

describe("ribbon-generator serif stability", () => {
  const base = {
    wingLength: 80,
    tipThickness: 30,
    wingSlope: 10,
    tipCutAngle: 5,
    reach: 60,
    tension: 0.7,
    concavity: 0.6,
  };
  const outlineFor = (overrides) =>
    generateFromRibbon({
      version: 1,
      nextId: 3,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle: "serif",
          points: [
            {
              id: 1,
              x: 0,
              y: 0,
              serif: {
                left: { ...base, ...overrides },
                right: { ...base, ...overrides },
                axisMode: "perpendicular",
                axisAngle: 0,
                undersideCup: 0,
              },
            },
            { id: 2, x: 0, y: 400 },
          ],
        },
      ],
      generated: [],
    }).contours[0].points;
  for (const [field, from, to] of [
    ["wingLength", 20, 140],
    ["tipThickness", 10, 90],
    ["wingSlope", -20, 60],
    ["tipCutAngle", -30, 30],
    ["reach", 20, 200],
    ["tension", 0.05, 0.95],
    ["concavity", -0.9, 0.9],
  ]) {
    it(`keeps point count stable while ${field} sweeps`, () => {
      const counts = new Set();
      for (let step = 0; step <= 40; step++)
        counts.add(outlineFor({ [field]: from + ((to - from) * step) / 40 }).length);
      expect([...counts]).to.have.length(1);
    });
  }
});

describe("ribbon-generator serif terminal handles", () => {
  const SERIF_HALF = {
    wingLength: 120,
    tipThickness: 30,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 60,
    tension: 0.7,
    concavity: 0.8,
  };

  function serifStem({ capStyle = "serif", offsets = {}, width = 100 } = {}) {
    const point = (id, extra) => ({ id, ...extra, handleOffsets: offsets[id] ?? {} });
    return {
      version: 1,
      nextId: 9,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: width,
          capStyle,
          points: [
            point(2, {
              x: 0,
              y: 0,
              editable: { left: true, right: true },
              serif: {
                left: SERIF_HALF,
                right: SERIF_HALF,
                axisMode: "perpendicular",
                axisAngle: 0,
                undersideCup: 0,
              },
            }),
            { id: 3, x: 120, y: 200, type: "cubic" },
            { id: 4, x: 180, y: 340, type: "cubic" },
            point(5, {
              x: 160,
              y: 400,
              smooth: true,
              editable: { left: true, right: true },
            }),
            { id: 6, x: 260, y: 460, type: "cubic" },
            { id: 7, x: 320, y: 600, type: "cubic" },
            { id: 8, x: 320, y: 800, capStyle: "butt" },
          ],
        },
      ],
      generated: [],
    };
  }

  function emitted(result, pointId, side, role) {
    for (const entry of result.provenance) {
      const index = entry.pointMap.findIndex(
        (point) =>
          point?.ribbonPointId === pointId && point.side === side && point.role === role
      );
      if (index >= 0) return result.contours[entry.generatedContourIndex].points[index];
    }
    return null;
  }

  function moved(before, after) {
    return Math.hypot(after.x - before.x, after.y - before.y);
  }

  it("measures the serif trim along the edge, not across its chord", () => {
    const result = generateFromRibbon(serifStem());
    const release = emitted(result, 2, "left", "onCurve");
    const serifSide = emitted(result, 2, "left", "out");
    const far = emitted(result, 5, "left", "in");
    expect(release).to.not.equal(null);
    expect(serifSide).to.not.equal(null);
    expect(far).to.not.equal(null);
    expect(serifSide.x).to.be.closeTo(171.75999148079742, 0.5);
    expect(serifSide.y).to.be.closeTo(220.00472762674588, 0.5);
  });

  it("leaves the next segment's handle alone when a trimmed handle changes", () => {
    const adjustment = { 5: { leftIn: { x: 9.49, y: -28.46 } } };
    for (const capStyle of ["butt", "serif"]) {
      const before = generateFromRibbon(serifStem({ capStyle }));
      const after = generateFromRibbon(serifStem({ capStyle, offsets: adjustment }));
      const dragged = {
        before: emitted(before, 5, "left", "in"),
        after: emitted(after, 5, "left", "in"),
      };
      const neighbour = {
        before: emitted(before, 5, "left", "out"),
        after: emitted(after, 5, "left", "out"),
      };
      expect(moved(dragged.before, dragged.after), `${capStyle} dragged`).to.be.above(
        1
      );
      expect(
        moved(neighbour.before, neighbour.after),
        `${capStyle} neighbour`
      ).to.be.at.most(0.01);
    }
  });

  it("keeps the joint's handle axis independent of stroke width under a serif", () => {
    const angleAt = (width) => {
      const result = generateFromRibbon(serifStem({ width }));
      const on = emitted(result, 5, "left", "onCurve");
      const out = emitted(result, 5, "left", "out");
      return (Math.atan2(out.y - on.y, out.x - on.x) * 180) / Math.PI;
    };
    let worstStep = 0;
    let previous = null;
    for (let width = 60; width <= 140; width += 1) {
      const angle = angleAt(width);
      if (previous !== null)
        worstStep = Math.max(worstStep, Math.abs(angle - previous));
      previous = angle;
    }
    expect(worstStep).to.be.at.most(0.05);
    expect(Math.abs(angleAt(140) - angleAt(60))).to.be.at.most(0.05);
  });

  it("moves a trimmed handle one-for-one with its adjustment", () => {
    const before = generateFromRibbon(serifStem());
    const on = emitted(before, 5, "left", "onCurve");
    const handle = emitted(before, 5, "left", "in");
    const axisLength = Math.hypot(handle.x - on.x, handle.y - on.y);
    const axis = {
      x: (handle.x - on.x) / axisLength,
      y: (handle.y - on.y) / axisLength,
    };
    const wanted = 20;
    const after = generateFromRibbon(
      serifStem({
        offsets: { 5: { leftIn: { x: axis.x * wanted, y: axis.y * wanted } } },
      })
    );
    expect(moved(handle, emitted(after, 5, "left", "in"))).to.be.closeTo(wanted, 1.5);
  });

  it("leaves the other handle of a trimmed segment alone, in both directions", () => {
    const cases = [
      {
        offsets: { 5: { leftIn: { x: 9.49, y: -28.46 } } },
        dragged: [5, "in"],
        still: [2, "out"],
      },
      {
        offsets: { 2: { leftOut: { x: 0, y: 30 } } },
        dragged: [2, "out"],
        still: [5, "in"],
      },
    ];
    for (const { offsets, dragged, still } of cases) {
      const before = generateFromRibbon(serifStem());
      const after = generateFromRibbon(serifStem({ offsets }));
      expect(
        moved(
          emitted(before, dragged[0], "left", dragged[1]),
          emitted(after, dragged[0], "left", dragged[1])
        ),
        "dragged"
      ).to.be.above(1);
      expect(
        moved(
          emitted(before, still[0], "left", still[1]),
          emitted(after, still[0], "left", still[1])
        ),
        "still"
      ).to.be.at.most(0.01);
    }
  });

  it("keeps the release and the straight run fixed under any adjustment", () => {
    const before = generateFromRibbon(serifStem());
    const releaseBefore = emitted(before, 2, "left", "onCurve");
    for (const offsets of [
      { 2: { leftOut: { x: 0, y: 40 } } },
      { 5: { leftIn: { x: 20, y: -60 } } },
      { 2: { leftOut: { x: 0, y: -40 } }, 5: { leftIn: { x: -20, y: 60 } } },
    ]) {
      const after = generateFromRibbon(serifStem({ offsets }));
      expect(moved(releaseBefore, emitted(after, 2, "left", "onCurve"))).to.be.at.most(
        0.01
      );
      expect(after.contours[0].points.length).to.equal(
        before.contours[0].points.length
      );
    }
  });

  it("clamps an authored handle to the emitted segment's own reach", () => {
    const huge = generateFromRibbon(
      serifStem({ offsets: { 5: { leftIn: { x: 300, y: -900 } } } })
    );
    const bigger = generateFromRibbon(
      serifStem({ offsets: { 5: { leftIn: { x: 600, y: -1800 } } } })
    );
    expect(
      moved(emitted(huge, 5, "left", "in"), emitted(bigger, 5, "left", "in"))
    ).to.be.at.most(0.01);
  });

  it("publishes the axis an authored handle's length is measured along", () => {
    const result = generateFromRibbon(serifStem());
    const find = (pointId, role) =>
      result.provenance
        .flatMap((entry) => entry.pointMap)
        .find(
          (item) =>
            item?.ribbonPointId === pointId &&
            item.side === "left" &&
            item.role === role
        );
    for (const role of ["out", "in"]) {
      const pointId = role === "out" ? 2 : 5;
      const axis = find(pointId, role)?.authoredAxis;
      expect(axis, `${pointId}/${role}`).to.not.equal(undefined);
      expect(Math.hypot(axis.x, axis.y)).to.be.closeTo(1, 0.001);
    }
    expect(find(8, "in")?.authoredAxis).to.equal(undefined);
  });

  it("moves an authored handle continuously across its whole range", () => {
    const base = generateFromRibbon(serifStem());
    const on = emitted(base, 5, "left", "onCurve");
    const handle = emitted(base, 5, "left", "in");
    const length = Math.hypot(handle.x - on.x, handle.y - on.y);
    const axis = { x: (handle.x - on.x) / length, y: (handle.y - on.y) / length };
    let previous = null;
    let worstStep = 0;
    for (let amount = -40; amount <= 120; amount += 1) {
      const point = emitted(
        generateFromRibbon(
          serifStem({
            offsets: { 5: { leftIn: { x: axis.x * amount, y: axis.y * amount } } },
          })
        ),
        5,
        "left",
        "in"
      );
      if (previous) worstStep = Math.max(worstStep, moved(previous, point));
      previous = point;
    }
    expect(worstStep).to.be.at.most(2.5);
  });

  it("moves no on-curve when only the curvature pin changes, with a serif", () => {
    const withPin = (pin) => {
      const ribbon = serifStem({
        offsets: { 5: { leftIn: { x: 9.49, y: -28.46 } } },
      });
      ribbon.contours[0].points[0].leftSegmentCurvature = pin;
      return generateFromRibbon(ribbon);
    };
    const base = withPin(0.4);
    const onCurves = (result) =>
      result.contours[0].points.filter((point) => !point.type);
    for (let pin = 0.4; pin <= 0.95; pin += 0.01) {
      const a = onCurves(base);
      const b = onCurves(withPin(pin));
      expect(b.length).to.equal(a.length);
      expect(
        a.reduce((sum, point, index) => sum + moved(point, b[index]), 0),
        `pin ${pin.toFixed(2)}`
      ).to.equal(0);
    }
  });

  it("keeps the point count across degenerate serif values with an adjustment", () => {
    const counts = new Set();
    for (const half of [
      { ...SERIF_HALF, wingLength: 0 },
      { ...SERIF_HALF, tipThickness: 0 },
      { ...SERIF_HALF, reach: 0 },
      { ...SERIF_HALF, tension: 0, concavity: 0 },
      SERIF_HALF,
    ]) {
      const ribbon = serifStem({
        offsets: {
          2: { leftOut: { x: 0, y: 30 } },
          5: { leftIn: { x: 9.49, y: -28.46 } },
        },
      });
      ribbon.contours[0].points[0].serif.left = half;
      ribbon.contours[0].points[0].serif.right = half;
      counts.add(generateFromRibbon(ribbon).contours[0].points.length);
    }
    expect(counts.size).to.equal(1);
  });

  it("hands the gizmo no second curve when a serif handle is authored", () => {
    const constructionSegments = (result) =>
      result.provenance.flatMap((entry) =>
        entry.pointMap.filter((point) => point?.constructionSegment)
      );
    expect(
      constructionSegments(
        generateFromRibbon(
          serifStem({ offsets: { 5: { leftIn: { x: 9.49, y: -28.46 } } } })
        )
      )
    ).to.have.length(0);
  });
});

describe("ribbon-generator curvature pin round trip", () => {
  const SERIF_HALF = {
    wingLength: 120,
    tipThickness: 30,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 60,
    tension: 0.7,
    concavity: 0.8,
  };

  function stem({ capStyle = "butt", pin = null, offsets = {} } = {}) {
    return {
      version: 1,
      nextId: 9,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 100,
          capStyle,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              editable: { left: true, right: true },
              segmentCurvature: { left: pin, right: null },
              handleOffsets: offsets[2] ?? {},
              serif:
                capStyle === "serif"
                  ? {
                      left: SERIF_HALF,
                      right: SERIF_HALF,
                      axisMode: "perpendicular",
                      axisAngle: 0,
                      undersideCup: 0,
                    }
                  : undefined,
            },
            { id: 3, x: 120, y: 200, type: "cubic" },
            { id: 4, x: 180, y: 340, type: "cubic" },
            {
              id: 5,
              x: 160,
              y: 400,
              smooth: true,
              editable: { left: true, right: true },
              handleOffsets: offsets[5] ?? {},
            },
            { id: 6, x: 260, y: 460, type: "cubic" },
            { id: 7, x: 320, y: 600, type: "cubic" },
            { id: 8, x: 320, y: 800, capStyle: "butt" },
          ],
        },
      ],
      generated: [],
    };
  }

  function segment(ribbon) {
    const result = generateFromRibbon(ribbon);
    const at = (pointId, role) => {
      for (const entry of result.provenance) {
        const index = entry.pointMap.findIndex(
          (point) =>
            point?.ribbonPointId === pointId &&
            point.side === "left" &&
            point.role === role
        );
        if (index >= 0) {
          return {
            point: result.contours[entry.generatedContourIndex].points[index],
            provenance: entry.pointMap[index],
          };
        }
      }
      throw new Error(`no ${pointId}/left/${role}`);
    };
    const entries = [at(2, "onCurve"), at(2, "out"), at(5, "in"), at(5, "onCurve")];
    return {
      points: entries.map((entry) => entry.point),
      provenance: entries.map((entry) => entry.provenance),
    };
  }

  const grabMovement = (options) => {
    const before = segment(stem(options));
    const edit = calculateGeneratedCurvatureEdits({
      segmentPoints: before.points,
      provenance: before.provenance,
      delta: { x: 0, y: 0 },
    });
    const after = segment(stem({ ...options, pin: edit.tension }));
    return Math.max(
      ...[1, 2].map((index) =>
        Math.hypot(
          after.points[index].x - before.points[index].x,
          after.points[index].y - before.points[index].y
        )
      )
    );
  };

  const adjusted = { 5: { leftIn: { x: 9.49, y: -28.46 } } };

  for (const capStyle of ["butt", "serif"]) {
    it(`stays put when the gizmo is grabbed and not moved, ${capStyle} cap`, () => {
      expect(grabMovement({ capStyle })).to.be.at.most(Math.SQRT2);
    });

    it(`stays put when a handle was dragged first, ${capStyle} cap`, () => {
      expect(grabMovement({ capStyle, offsets: adjusted })).to.be.at.most(Math.SQRT2);
    });
  }
});

function curvedSerifRibbon(tipThickness) {
  const halfParams = {
    wingLength: 48,
    tipThickness,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 0,
    tension: 0,
    concavity: 0,
    easeDistance: 0,
    easeCurvature: 0,
  };
  return {
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 60,
        points: [
          {
            id: 4,
            x: 372,
            y: 331,
            capStyle: "serif",
            width: { left: 30, right: 30, linked: true, tied: true },
            serif: {
              axisMode: "perpendicular",
              axisAngle: 0,
              sides: "right",
              linked: false,
              undersideCup: 0,
              undersideCupTension: 2 / 3,
              undersideCupBalance: 0,
              left: { ...halfParams },
              right: { ...halfParams },
            },
          },
          { id: 9, x: 317, y: 457, type: "cubic" },
          { id: 10, x: 252, y: 492, type: "cubic" },
          {
            id: 2,
            x: 63,
            y: 492,
            width: { left: 40, right: 40, linked: true, tied: true },
          },
        ],
      },
    ],
  };
}

function emittedStemWall(result, side) {
  const points = result.contours[0].points;
  const map = result.provenance[0].pointMap;
  for (let i = 0; i < points.length; i++) {
    const p = map[i];
    if (!p || p.role !== "onCurve" || p.ribbonPointId !== 4 || p.side !== side)
      continue;
    for (const step of [1, -1]) {
      const at = (k) => (k + points.length * 4) % points.length;
      const c1 = points[at(i + step)];
      const c2 = points[at(i + 2 * step)];
      const far = points[at(i + 3 * step)];
      const farProvenance = map[at(i + 3 * step)];
      if (!c1?.type || !c2?.type || far?.type) continue;
      if (farProvenance?.ribbonPointId !== 2 || farProvenance?.side !== side) continue;
      return [points[i], c1, c2, far].map((q) => ({ x: q.x, y: q.y }));
    }
  }
  return null;
}

function cubicPoint(p, t) {
  const s = 1 - t;
  return {
    x:
      s ** 3 * p[0].x +
      3 * s * s * t * p[1].x +
      3 * s * t * t * p[2].x +
      t ** 3 * p[3].x,
    y:
      s ** 3 * p[0].y +
      3 * s * s * t * p[1].y +
      3 * s * t * t * p[2].y +
      t ** 3 * p[3].y,
  };
}

function maxDeviation(a, b) {
  let worst = 0;
  for (let i = 0; i <= 100; i++) {
    const q = cubicPoint(a, i / 100);
    let nearest = Infinity;
    for (let j = 0; j <= 2000; j++) {
      const r = cubicPoint(b, j / 2000);
      nearest = Math.min(nearest, Math.hypot(r.x - q.x, r.y - q.y));
    }
    worst = Math.max(worst, nearest);
  }
  return worst;
}

describe("a serif on a curved stem", () => {
  it("does not reshape the stem as the tip thickens", () => {
    const reference = emittedStemWall(
      generateFromRibbon(curvedSerifRibbon(0)),
      "right"
    );
    for (const tip of [20, 40, 63, 80, 100]) {
      const wall = emittedStemWall(generateFromRibbon(curvedSerifRibbon(tip)), "right");
      expect(maxDeviation(wall, reference), `tip ${tip}`).to.be.lessThan(2);
    }
  });

  it("keeps its point count as the tip thickens", () => {
    const counts = [0, 20, 63, 100].map(
      (tip) => generateFromRibbon(curvedSerifRibbon(tip)).contours[0].points.length
    );
    expect(new Set(counts).size).to.equal(1);
  });
});

describe("a curvature pin on a serifed terminal", () => {
  function withPin(tension) {
    const ribbon = curvedSerifRibbon(63);
    ribbon.contours[0].points[0].segmentCurvature = {
      left: null,
      right: tension,
    };
    return ribbon;
  }

  function onCurvePositions(result) {
    return result.contours[0].points
      .filter((point) => !point.type)
      .map((point) => ({ x: point.x, y: point.y }));
  }

  it("moves no on-curve point over its whole range", () => {
    const reference = onCurvePositions(generateFromRibbon(withPin(0.1)));
    let travel = 0;
    for (let step = 1; step <= 40; step++) {
      const positions = onCurvePositions(
        generateFromRibbon(withPin(0.1 + step * 0.02))
      );
      expect(positions.length).to.equal(reference.length);
      for (let i = 0; i < positions.length; i++) {
        travel += Math.hypot(
          positions[i].x - reference[i].x,
          positions[i].y - reference[i].y
        );
      }
    }
    expect(travel).to.equal(0);
  });

  it("still changes the handles it is supposed to change", () => {
    const low = generateFromRibbon(withPin(0.2)).contours[0].points;
    const high = generateFromRibbon(withPin(0.9)).contours[0].points;
    const moved = low.filter(
      (point, i) => point.type && (point.x !== high[i].x || point.y !== high[i].y)
    );
    expect(moved.length).to.be.greaterThan(0);
  });

  it("hands the gizmo no second curve to measure", () => {
    const result = generateFromRibbon(curvedSerifRibbon(63));
    const published = result.provenance[0].pointMap.filter(
      (entry) => entry?.constructionSegment
    );
    expect(published.length).to.equal(0);
  });
});

describe("ribbon-generator corner meeting place", () => {
  function rightAngleRibbon(halfWidth = 40) {
    const width = { left: halfWidth, right: halfWidth };
    return {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: halfWidth * 2,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            { id: 4, x: 100, y: 100, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    };
  }

  function onCurvesOf(result) {
    return result.contours.flatMap((contour) =>
      contour.points.filter((point) => !point.type)
    );
  }

  function hasPoint(points, x, y) {
    return points.some(
      (point) => Math.abs(point.x - x) <= 1 && Math.abs(point.y - y) <= 1
    );
  }

  it("puts the outer side of a right-angle corner where its two edges cross", () => {
    const points = onCurvesOf(generateFromRibbon(rightAngleRibbon()));
    expect(hasPoint(points, 140, -40), "outer corner at (140, -40)").to.be.true;
  });

  it("moves the outer corner in proportion to the stroke width", () => {
    const points = onCurvesOf(generateFromRibbon(rightAngleRibbon(20)));
    expect(hasPoint(points, 120, -20), "outer corner at (120, -20)").to.be.true;
  });

  function cornerOnCurves(result, ribbonPointId, side) {
    const found = [];
    result.contours.forEach((contour, contourIndex) => {
      const pointMap =
        result.provenance.find((item) => item.generatedContourIndex === contourIndex)
          ?.pointMap ?? [];
      contour.points.forEach((point, pointIndex) => {
        const provenance = pointMap[pointIndex];
        if (
          !point.type &&
          provenance?.ribbonPointId === ribbonPointId &&
          provenance?.side === side
        ) {
          found.push({ ...point, provenance });
        }
      });
    });
    return found;
  }

  function gentleCornerRibbon() {
    const width = { left: 40, right: 40 };
    return {
      version: 1,
      nextId: 9,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            { id: 5, x: 35, y: 0, type: "cubic" },
            { id: 6, x: 70, y: 0, type: "cubic" },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            { id: 7, x: 100, y: 30, type: "cubic" },
            { id: 8, x: 100, y: 70, type: "cubic" },
            { id: 4, x: 100, y: 100, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    };
  }

  function bowedCornerRibbon() {
    const width = { left: 40, right: 40 };
    return {
      version: 1,
      nextId: 9,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 40, type: null, smooth: false, width },
            { id: 5, x: 40, y: 40, type: "cubic" },
            { id: 6, x: 70, y: 0, type: "cubic" },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            { id: 7, x: 100, y: 40, type: "cubic" },
            { id: 8, x: 60, y: 100, type: "cubic" },
            { id: 4, x: 40, y: 100, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    };
  }

  it("gives every side of a corner exactly one on-curve point", () => {
    const result = generateFromRibbon(gentleCornerRibbon());
    expect(cornerOnCurves(result, 3, "left")).to.have.lengthOf(1);
    expect(cornerOnCurves(result, 3, "right")).to.have.lengthOf(1);
  });

  it("cuts the inner side back to where its two edges really cross", () => {
    const inner = cornerOnCurves(generateFromRibbon(gentleCornerRibbon()), 3, "right");
    expect(inner).to.have.lengthOf(1);
    expect(inner[0].x).to.be.closeTo(60, 1);
    expect(inner[0].y).to.be.closeTo(40, 1);
  });

  it("keeps both edge ends where the inner edges never cross", () => {
    const inner = cornerOnCurves(generateFromRibbon(bowedCornerRibbon()), 3, "right");
    expect(inner).to.have.lengthOf(2);
    expect(inner.map((point) => point.provenance.arm).sort()).to.deep.equal([
      "in",
      "out",
    ]);
  });

  function foldingRibbon() {
    const width = { left: 40, right: 40 };
    return {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            { id: 4, x: 0, y: 10, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    };
  }

  it("holds the corner at two stroke widths", () => {
    const result = generateFromRibbon(foldingRibbon());
    const points = cornerOnCurves(result, 3, "left").concat(
      cornerOnCurves(result, 3, "right")
    );
    expect(points.length).to.be.greaterThan(0);
    for (const point of points) {
      const reach = Math.hypot(point.x - 100, point.y - 0);
      expect(reach, `point at (${point.x}, ${point.y})`).to.be.at.most(2 * 80 + 1);
    }
  });

  it("gives a held side two on-curve points, one per arm", () => {
    const result = generateFromRibbon(foldingRibbon());
    for (const side of ["left", "right"]) {
      const points = cornerOnCurves(result, 3, side);
      expect(points, side).to.have.lengthOf(2);
      expect(points.map((point) => point.provenance.arm).sort(), side).to.deep.equal([
        "in",
        "out",
      ]);
    }
  });

  it("puts a locked corner on its forced edgePoint, out at the edge it belongs to", () => {
    const width = { left: 40, right: 40 };
    const result = generateFromRibbon({
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            {
              id: 3,
              x: 100,
              y: 0,
              type: null,
              smooth: false,
              width,
              edgePointAngleLock: "vertical",
            },
            { id: 4, x: 0, y: 100, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    });
    const gapped = cornerOnCurves(result, 3, "left");
    expect(gapped).to.have.lengthOf(2);
    expect(gapped.map((point) => point.x)).to.deep.equal([100, 100]);
    expect(gapped.map((point) => Math.round(Math.abs(point.y))).sort()).to.deep.equal([
      40, 57,
    ]);
    expect(cornerOnCurves(result, 3, "right")).to.have.lengthOf(1);
  });

  it("gives a locked corner a flat face one edgePoint wide where it folds", () => {
    const width = { left: 40, right: 40 };
    const result = generateFromRibbon({
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            {
              id: 3,
              x: 0,
              y: 100,
              type: null,
              smooth: false,
              width,
              edgePointAngleLock: "horizontal",
            },
            { id: 4, x: 10, y: 0, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    });
    for (const side of ["left", "right"]) {
      const points = cornerOnCurves(result, 3, side);
      expect(points, side).to.have.lengthOf(2);
      expect(
        points.map((point) => [point.x, point.y]).sort((a, b) => a[0] - b[0]),
        side
      ).to.deep.equal([
        [-40, 100],
        [40, 100],
      ]);
    }
  });

  it("decides a held corner by the turn alone, not by the width split", () => {
    const cornerAt = (angleDegrees, left, right) => {
      const radians = (angleDegrees * Math.PI) / 180;
      const width = { left, right, linked: left === right };
      const even = { left: 40, right: 40, linked: true };
      return {
        version: 1,
        nextId: 5,
        contours: [
          {
            id: 1,
            closed: false,
            defaultWidth: 80,
            singleSided: null,
            points: [
              { id: 2, x: 0, y: 0, type: null, smooth: false, width: even },
              { id: 3, x: 100, y: 0, type: null, smooth: false, width },
              {
                id: 4,
                x: 100 + 100 * Math.cos(radians),
                y: 100 * Math.sin(radians),
                type: null,
                smooth: false,
                width: even,
              },
            ],
          },
        ],
        generated: [],
      };
    };
    for (const [angle, expected] of [
      [155, 2],
      [90, 1],
    ]) {
      for (const [left, right] of [
        [40, 40],
        [10, 70],
        [70, 10],
      ]) {
        const result = generateFromRibbon(cornerAt(angle, left, right));
        for (const side of ["left", "right"]) {
          expect(
            cornerOnCurves(result, 3, side).length,
            `${angle} degrees, ${left}/${right}, ${side}`
          ).to.equal(expected);
        }
      }
    }
  });
});

describe("ribbon-generator corner sweeps", () => {
  function worstStep(makeRibbon, from, to, steps) {
    let worst = 0;
    let previous = null;
    for (let i = 0; i <= steps; i++) {
      const value = from + ((to - from) * i) / steps;
      const points = generateFromRibbon(makeRibbon(value)).contours.flatMap((contour) =>
        contour.points.filter((point) => !point.type)
      );
      if (previous && previous.length === points.length) {
        for (let j = 0; j < points.length; j++) {
          worst = Math.max(
            worst,
            Math.hypot(points[j].x - previous[j].x, points[j].y - previous[j].y)
          );
        }
      }
      previous = points;
    }
    return worst;
  }

  function cornerAt(angleDegrees, halfWidth = 40) {
    const radians = (angleDegrees * Math.PI) / 180;
    const width = { left: halfWidth, right: halfWidth };
    return {
      version: 1,
      nextId: 5,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: halfWidth * 2,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: 0, type: null, smooth: false, width },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            {
              id: 4,
              x: 100 + 100 * Math.cos(radians),
              y: 100 * Math.sin(radians),
              type: null,
              smooth: false,
              width,
            },
          ],
        },
      ],
      generated: [],
    };
  }

  it("moves smoothly as the corner turns, up to the limit", () => {
    expect(worstStep((angle) => cornerAt(angle), 20, 140, 240)).to.be.below(4);
  });

  it("moves smoothly as the stroke widens", () => {
    expect(worstStep((halfWidth) => cornerAt(90, halfWidth), 10, 100, 180)).to.be.below(
      4
    );
  });

  it("moves in proportion to the stroke width", () => {
    const reachAt = (halfWidth) => {
      const result = generateFromRibbon(cornerAt(90, halfWidth));
      const reaches = [];
      result.contours.forEach((contour, contourIndex) => {
        const pointMap =
          result.provenance.find((item) => item.generatedContourIndex === contourIndex)
            ?.pointMap ?? [];
        contour.points.forEach((point, pointIndex) => {
          if (!point.type && pointMap[pointIndex]?.ribbonPointId === 3) {
            reaches.push(Math.hypot(point.x - 100, point.y));
          }
        });
      });
      return Math.max(...reaches);
    };
    expect(reachAt(80) / reachAt(40)).to.be.closeTo(2, 0.05);
  });

  it("moves smoothly as the inner crossing appears and goes", () => {
    const width = { left: 40, right: 40 };
    const bowed = (bow) => ({
      version: 1,
      nextId: 9,
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: null,
          points: [
            { id: 2, x: 0, y: bow, type: null, smooth: false, width },
            { id: 5, x: 40, y: bow, type: "cubic" },
            { id: 6, x: 70, y: 0, type: "cubic" },
            { id: 3, x: 100, y: 0, type: null, smooth: false, width },
            { id: 7, x: 100, y: 40, type: "cubic" },
            { id: 8, x: 60, y: 100, type: "cubic" },
            { id: 4, x: 40, y: 100, type: null, smooth: false, width },
          ],
        },
      ],
      generated: [],
    });
    expect(worstStep(bowed, 0, 40, 160)).to.be.below(6);
  });
});

describe("ribbon-generator serif axis tilt", () => {
  const half = {
    wingLength: 40,
    tipThickness: 20,
    wingSlope: 20,
    tipCutAngle: 0,
    reach: 30,
    tension: 0.7,
    concavity: 0.8,
    easeDistance: 0,
    easeCurvature: 0,
  };
  const stem = (serif) => ({
    version: 1,
    nextId: 4,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 100,
        capStyle: "serif",
        points: [
          { id: 1, x: 0, y: 0, serif: { left: half, right: half, ...serif } },
          { id: 2, x: 0, y: 200 },
          { id: 3, x: 0, y: 500 },
        ],
      },
    ],
    generated: [],
  });
  const points = (data) => generateFromRibbon(data).contours[0].points;

  it("reaches the generator at all", () => {
    const upright = points(stem({ axisMode: "tilt", axisTilt: 0 }));
    const tilted = points(stem({ axisMode: "tilt", axisTilt: 20 }));
    const moved = Math.max(
      ...upright.map((point, i) =>
        Math.hypot(point.x - tilted[i].x, point.y - tilted[i].y)
      )
    );
    expect(moved).to.be.above(10);
  });

  it("draws the perpendicular at a tilt of zero", () => {
    const perpendicular = points(stem({ axisMode: "perpendicular" }));
    const zero = points(stem({ axisMode: "tilt", axisTilt: 0 }));
    expect(zero).to.deep.equal(perpendicular);
  });

  it("ignores the tilt in every other mode", () => {
    for (const axisMode of ["perpendicular", "horizontal", "vertical", "absolute"]) {
      const without = points(stem({ axisMode, axisAngle: 10 }));
      const with_ = points(stem({ axisMode, axisAngle: 10, axisTilt: 25 }));
      expect(with_, axisMode).to.deep.equal(without);
    }
  });

  it("keeps the point count across the tilt's whole range", () => {
    const counts = new Set();
    for (let tilt = -40; tilt <= 40; tilt += 2) {
      counts.add(points(stem({ axisMode: "tilt", axisTilt: tilt })).length);
    }
    expect(counts.size).to.equal(1);
  });
});

describe("the edgePoint bar's ends and the outline's corner", () => {
  const ribbon = normalizeRibbonData({
    version: 1,
    contours: [
      {
        id: 1,
        closed: false,
        defaultWidth: 80,
        points: [
          { id: 2, x: 0, y: 0 },
          { id: 3, x: 100, y: 0 },
          { id: 4, x: 100, y: 100 },
        ],
      },
    ],
  });

  it("agree, on both sides", () => {
    const contour = ribbon.contours[0];
    const point = contour.points[1];
    const result = generateFromRibbon(ribbon);
    const map = result.provenance[0].pointMap;
    const outlineFor = (side) => {
      const index = map.findIndex(
        (entry) =>
          entry?.ribbonPointId === point.id &&
          entry.side === side &&
          entry.role === "onCurve"
      );
      return result.contours[0].points[index];
    };
    for (const side of ["left", "right"]) {
      const edgePoint = getRibbonEdgePointPosition(contour, point, side);
      const outline = outlineFor(side);
      expect(Math.abs(edgePoint.x - outline.x), `${side} x`).to.be.at.most(1);
      expect(Math.abs(edgePoint.y - outline.y), `${side} y`).to.be.at.most(1);
    }
  });
});

describe("sharp cap angle on a single-sided stroke", () => {
  function outlineFor(capAngle, singleSidedDirection) {
    const contour = {
      id: 1,
      closed: false,
      defaultWidth: 80,
      capStyle: "sharp",
      capAngle,
      singleSided: true,
      singleSidedDirection,
      points: [
        { id: 1, x: 0, y: 0, type: null, smooth: false, capAngle },
        { id: 2, x: 0, y: 300, type: null, smooth: false, capAngle },
      ],
    };
    const [outline] = generateOutlineFromRibbonContour(contour, {
      singleSided: true,
      singleSidedDirection,
    });
    return outline.points.map((point) => [point.x, point.y]);
  }

  for (const direction of ["left", "right"]) {
    it(`tilts the ${direction}-hand edge both ways`, () => {
      const sharp = outlineFor(0, direction);
      const positive = outlineFor(30, direction);
      const negative = outlineFor(-30, direction);

      expect(positive).to.not.deep.equal(sharp);
      expect(negative).to.not.deep.equal(sharp);
      expect(positive).to.not.deep.equal(negative);

      const corners = (outline) => {
        const edge = Math.max(...outline.map(([x]) => Math.abs(x)));
        const offsets = outline
          .filter(([x]) => Math.abs(Math.abs(x) - edge) < 0.5)
          .map(([, y]) => y)
          .filter((y) => Math.abs(y) > 0.5 && Math.abs(y - 300) > 0.5);
        return {
          top: Math.max(...offsets) - 300,
          bottom: Math.min(...offsets),
        };
      };
      const up = corners(positive);
      const down = corners(negative);
      expect(up.top).to.be.closeTo(-down.top, 0.5);
      expect(up.bottom).to.be.closeTo(-down.bottom, 0.5);
      expect(Math.abs(up.top)).to.be.greaterThan(10);
    });
  }
});

describe("sharp cap on a straight single-sided stroke", () => {
  function outline() {
    const contour = {
      id: 29,
      closed: false,
      defaultWidth: 80,
      capStyle: "butt",
      singleSided: "right",
      points: [
        {
          id: 31,
          x: 64,
          y: 500,
          type: null,
          smooth: false,
          capStyle: "sharp",
          capAngle: 21,
          width: { left: 76.5, linked: true, right: 76.5, tied: true },
        },
        {
          id: 30,
          x: 64,
          y: 0,
          type: null,
          smooth: false,
          width: { left: 40, linked: true, right: 40, tied: true },
        },
      ],
    };
    const [generated] = generateContoursFromRibbon(
      normalizeRibbonData({ contours: [contour] })
    );
    return generated.points.map((point) => [point.x, point.y]);
  }

  it("emits one point per corner and no more", () => {
    const points = outline();
    expect(points.length).to.equal(4);
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[(i - 1 + points.length) % points.length];
      const [bx, by] = points[i];
      const [cx, cy] = points[(i + 1) % points.length];
      const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const span = Math.hypot(cx - ax, cy - ay);
      expect(Math.abs(cross) / span).to.be.greaterThan(1);
    }
  });

  it("puts the leaning corner on the edge it extends", () => {
    const points = outline();
    const corner = points.find(([, y]) => y > 400 && y < 500);
    expect(corner).to.not.equal(undefined);
    const cross = (corner[0] - 144) * (500 - 0) - (corner[1] - 0) * (217 - 144);
    expect(Math.abs(cross) / Math.hypot(217 - 144, 500)).to.be.lessThan(1);
  });
});

describe("ribbon-generator: the edge turns with the width", () => {
  const onCurve = (id, x, y, half, smooth) => ({
    id,
    x,
    y,
    smooth,
    width: { left: half, right: half, linked: true },
  });
  const handle = (id, x, y) => ({ id, x, y, type: "cubic" });
  const makeD = (halves = [5.5, 20.5, 40, 40]) =>
    normalizeRibbonData({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 80,
          singleSided: "right",
          points: [
            onCurve(5, 220, 125, halves[0], false),
            handle(12, 209, 115),
            handle(13, 187, 107),
            onCurve(14, 172, 107, halves[1], true),
            handle(15, 154, 107),
            handle(16, 148, 119),
            onCurve(3, 148, 150, halves[2], true),
            onCurve(2, 148, 474, halves[3], false),
          ],
        },
      ],
    });
  const at = (generated, pointId, role) =>
    findGeneratedOutputPosition(generated, 1, pointId, "right", role);
  const angleOf = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
  const degrees = (radians) => (radians * 180) / Math.PI;

  it("adds a stored turn to a terminal's handle", () => {
    const ribbon = makeD();
    const angle = (generated) => {
      const a = at(generated, 5, "onCurve");
      const out = at(generated, 5, "out");
      return degrees(angleOf(a, out));
    };
    const plain = angle(generateFromRibbon(ribbon));
    const turned = structuredClone(ribbon);
    turned.contours[0].points[0].handleOffsets = { rightOut: { x: 0, y: 0, turn: 8 } };
    let difference = angle(generateFromRibbon(turned)) - plain;
    difference = ((difference + 540) % 360) - 180;
    expect(difference).to.be.closeTo(8, 2);
  });

  it("keeps the handle lengths of a turn that holds its length", () => {
    const ribbon = makeD();
    const lengths = (generated) => {
      const a = at(generated, 5, "onCurve");
      const b = at(generated, 14, "onCurve");
      return [
        Math.hypot(at(generated, 5, "out").x - a.x, at(generated, 5, "out").y - a.y),
        Math.hypot(at(generated, 14, "in").x - b.x, at(generated, 14, "in").y - b.y),
      ];
    };
    const plain = lengths(generateFromRibbon(ribbon));
    const turnedBy = (turnKeepsLength) => {
      const turned = structuredClone(ribbon);
      turned.contours[0].points[0].handleOffsets = {
        rightOut: { x: 0, y: 0, turn: 25, turnKeepsLength },
      };
      return lengths(generateFromRibbon(turned));
    };
    const refit = turnedBy(false);
    expect(Math.abs(refit[0] - plain[0]) + Math.abs(refit[1] - plain[1])).to.be.above(
      2
    );
    const held = turnedBy(true);
    expect(held[0]).to.be.closeTo(plain[0], 1);
    expect(held[1]).to.be.closeTo(plain[1], 1);
  });

  it("turns a terminal's handle by 10 degrees at most", () => {
    const generated = generateFromRibbon(makeD());
    const a = at(generated, 5, "onCurve");
    const out = at(generated, 5, "out");
    const ribbon = degrees(Math.atan2(115 - 125, 209 - 220));
    let off = degrees(angleOf(a, out)) - ribbon;
    off = ((off + 540) % 360) - 180;
    expect(Math.abs(off)).to.be.at.most(12);
  });

  it("turns the generated handles at an open end where the width changes", () => {
    const generated = generateFromRibbon(makeD());
    const a = at(generated, 5, "onCurve");
    const out = at(generated, 5, "out");
    const ribbon = degrees(Math.atan2(115 - 125, 209 - 220));
    let off = degrees(angleOf(a, out)) - ribbon;
    off = ((off + 540) % 360) - 180;
    expect(Math.abs(off)).to.be.above(5);
  });

  it("keeps a smooth on-curve's generated handles on the ribbon's direction", () => {
    const generated = generateFromRibbon(makeD());
    const b = at(generated, 14, "onCurve");
    expect(at(generated, 14, "in").y).to.equal(b.y);
    expect(at(generated, 14, "out").y).to.equal(b.y);
  });

  it("slides a smooth on-curve along its handles' line where the width changes", () => {
    const generated = generateFromRibbon(makeD());
    const b = at(generated, 14, "onCurve");
    expect(b.y).to.equal(66);
    expect(b.x).to.not.equal(172);
  });

  it("leaves a constant-width stroke's handles on the ribbon's direction", () => {
    const generated = generateFromRibbon(makeD([40, 40, 40, 40]));
    const b = at(generated, 14, "onCurve");
    const out = at(generated, 14, "out");
    expect(out.y).to.equal(b.y);
    expect(b.x).to.equal(172);
  });
});

describe("ribbon-generator: a edgePoint slide at a forced edgePoint angle", () => {
  const makeSeven = (nudge) =>
    normalizeRibbonData({
      contours: [
        {
          id: 12,
          closed: false,
          defaultWidth: 50,
          singleSided: "right",
          points: [
            { id: 17, x: 206, y: 171, width: { left: 24, right: 24, linked: true } },
            { id: 18, x: 203, y: 222, type: "cubic" },
            { id: 19, x: 207.4, y: 263.6, type: "cubic" },
            {
              id: 20,
              x: 221,
              y: 295,
              smooth: true,
              edgePointAngleLock: "horizontal",
              nudge: { left: 0, right: nudge },
              width: { left: 25, right: 25, linked: true },
            },
            { id: 21, x: 235, y: 322, type: "cubic" },
            { id: 22, x: 258, y: 339, type: "cubic" },
            { id: 23, x: 302, y: 339, width: { left: 31, right: 31, linked: true } },
          ],
        },
      ],
    });
  const turnAt = (ribbon) => {
    const generated = generateFromRibbon(ribbon);
    const at = (role) => findGeneratedOutputPosition(generated, 12, 20, "right", role);
    const [a, o, b] = [at("in"), at("onCurve"), at("out")];
    const u = Math.atan2(a.y - o.y, a.x - o.x);
    const v = Math.atan2(b.y - o.y, b.x - o.x);
    const degrees = ((((u - v) * 180) / Math.PI + 540) % 360) - 180;
    return 180 - Math.abs(degrees);
  };

  it("keeps a smooth point smooth: the on-curve slides along its handles' line", () => {
    expect(turnAt(makeSeven(0))).to.be.below(1);
    expect(turnAt(makeSeven(29))).to.be.below(2);
  });
});

describe("the wall a serif cuts off", () => {
  const serifed = () =>
    normalizeRibbonData({
      contours: [
        {
          id: 1,
          defaultWidth: 60,
          capStyle: "butt",
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              capStyle: "serif",
              serif: {
                left: { wingLength: 30, tipThickness: 20, wingSlope: 10, reach: 25 },
                right: { wingLength: 30, tipThickness: 20, wingSlope: 10, reach: 25 },
              },
            },
            { id: 3, x: 40, y: 150, type: "cubic" },
            { id: 4, x: 120, y: 250, type: "cubic" },
            { id: 5, x: 150, y: 400 },
          ],
        },
      ],
    });

  it("publishes, per side, the piece from the stroke's end to the release", () => {
    const plainData = serifed();
    plainData.contours[0].points[0].capStyle = "butt";
    const plainPoints = generateFromRibbon(plainData).contours[0].points;
    const plainEnds = [plainPoints[0], plainPoints[plainPoints.length - 1]];
    const result = generateFromRibbon(serifed());
    const pointMap = result.provenance[0].pointMap;
    const published = pointMap.find((entry) => entry?.serifCutWalls)?.serifCutWalls;
    expect(published, "cut walls published").to.be.an("object");
    const points = result.contours[0].points;
    for (const side of ["left", "right"]) {
      const piece = published[side];
      expect(piece, side).to.have.length(4);
      const end = piece[piece.length - 1];
      const nearest = Math.min(
        ...points
          .filter((p) => !p.type)
          .map((p) => Math.hypot(p.x - end.x, p.y - end.y))
      );
      expect(nearest, `${side} piece ends on the outline`).to.be.below(1);
      const start = piece[0];
      expect(
        Math.min(...plainEnds.map((p) => Math.hypot(p.x - start.x, p.y - start.y))),
        `${side} starts at the stroke's end`
      ).to.be.below(1);
    }
  });

  it("publishes nothing where there is no serif", () => {
    const data = serifed();
    data.contours[0].points[0].capStyle = "butt";
    const result = generateFromRibbon(data);
    expect(
      result.provenance[0].pointMap.some((entry) => entry?.serifCutWalls)
    ).to.equal(false);
  });
});

describe("simplify and harmonize serif easings", () => {
  const stem = ({ easeDistance = 0.75, easeCurvature = 0.8, curved = true } = {}) =>
    normalizeRibbonData({
      contours: [
        {
          id: 1,
          defaultWidth: 40,
          capStyle: "butt",
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              capStyle: "serif",
              serif: {
                axisMode: "vertical",
                left: { wingLength: 20, tipThickness: 20, easeDistance, easeCurvature },
                right: {
                  wingLength: 20,
                  tipThickness: 20,
                  easeDistance,
                  easeCurvature,
                },
              },
            },
            ...(curved
              ? [
                  { id: 3, x: 60, y: 60, type: "cubic" },
                  { id: 4, x: 160, y: 120, type: "cubic" },
                ]
              : []),
            { id: 5, x: 260, y: curved ? 120 : 0 },
            ...(curved
              ? [
                  { id: 7, x: 330, y: 120, type: "cubic" },
                  { id: 8, x: 420, y: 160, type: "cubic" },
                ]
              : []),
            { id: 6, x: 460, y: curved ? 220 : 0 },
          ],
        },
      ],
    });
  const onCurves = (points) => points.filter((point) => !point.type).length;
  const on = (data) =>
    generateFromRibbon(data, { simplifyEasing: true, removeCollapsedPoints: true })
      .contours[0].points;
  const off = (data) =>
    generateFromRibbon(data, { removeCollapsedPoints: true }).contours[0].points;

  it("keeps the original run when harmonization would distort it", () => {
    expect(on(stem())).to.deep.equal(off(stem()));
  });

  it("still merges a forced-angle serif that fits within the shape bound", () => {
    const data = stem({ easeDistance: 0.5 });
    data.contours[0].points.length = 4;
    Object.assign(data.contours[0], { defaultWidth: 10, singleSided: false });
    const serif = data.contours[0].points[0].serif;
    Object.assign(serif, { axisMode: "absolute", axisAngle: 120.65 });
    Object.assign(serif.left, {
      wingLength: 2.68,
      tipThickness: 13.28,
      easeCurvature: 0.666,
    });
    Object.assign(serif.right, {
      wingLength: 0.214,
      tipThickness: 0.575,
      easeCurvature: 0.184,
    });
    expect(on(data).length).to.be.below(off(data).length);
    expect(outlineDistance(on(data), off(data))).to.be.below(2.1);
  });

  const flatten = (points) => {
    const starts = points.flatMap((p, i) => (p.type ? [] : [i]));
    const result = [];
    for (let j = 0; j < starts.length; j++) {
      const start = starts[j],
        end = starts[(j + 1) % starts.length];
      const controls = [points[start]];
      for (let i = (start + 1) % points.length; i !== end; i = (i + 1) % points.length)
        controls.push(points[i]);
      controls.push(points[end]);
      if (controls.length === 2) result.push(controls[0]);
      else {
        const curve = new Bezier(controls);
        for (let i = 0; i < 32; i++) result.push(curve.get(i / 32));
      }
    }
    return result;
  };
  const outlineDistance = (a, b) => {
    const pa = flatten(a),
      pb = flatten(b);
    const directed = (from, to) =>
      Math.max(
        ...from.map((p) => {
          let best = Infinity;
          for (let i = 0; i < to.length; i++) {
            const a = to[i],
              b = to[(i + 1) % to.length];
            const dx = b.x - a.x,
              dy = b.y - a.y;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
              )
            );
            best = Math.min(
              best,
              (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
            );
          }
          return Math.sqrt(best);
        })
      );
    return Math.max(directed(pa, pb), directed(pb, pa));
  };

  const reportedL = () =>
    normalizeRibbonData({
      contours: [
        {
          id: 42,
          defaultWidth: 80,
          singleSided: "right",
          capStyle: "butt",
          points: [
            {
              id: 43,
              x: 286,
              y: 297,
              width: { left: 12.5, right: 12.5 },
              capStyle: "serif",
              serif: {
                axisMode: "vertical",
                left: {
                  concavity: 1,
                  easeCurvature: 0.57,
                  easeDistance: 1,
                  tension: 1,
                  tipThickness: 26,
                  wingLength: 27,
                },
                right: {
                  concavity: 1,
                  easeCurvature: 0.81,
                  easeDistance: 0.3507,
                  tension: 1,
                  tipThickness: 21,
                  wingLength: 16,
                  wingSlope: 6,
                },
              },
            },
            { id: 44, x: 277, y: 389, type: "cubic" },
            { id: 45, x: 211, y: 403, type: "cubic" },
            {
              id: 46,
              x: 168,
              y: 403,
              smooth: true,
              width: { left: 14, right: 14 },
              nudge: { left: 0, right: -5 },
            },
            { id: 47, x: 85, y: 403, type: "cubic" },
            { id: 48, x: 43, y: 336, type: "cubic" },
            { id: 49, x: 43, y: 242, smooth: true, width: { left: 15, right: 15 } },
            { id: 76, x: 43, y: 148, type: "cubic" },
            { id: 77, x: 84, y: 80, type: "cubic" },
            { id: 53, x: 165, y: 80, smooth: true, width: { left: 14, right: 14 } },
            { id: 57, x: 226, y: 80, type: "cubic" },
            { id: 58, x: 277, y: 121, type: "cubic" },
            { id: 56, x: 291, y: 179, width: { left: 15, right: 15 } },
          ],
        },
      ],
    });
  it("retains the reported l when a merged curve cannot preserve its shape and curvature", () => {
    expect(on(reportedL())).to.deep.equal(off(reportedL()));
  });

  it("holds still under a small drag of a point whose stroke leaves vertically", () => {
    const at = (dx) =>
      normalizeRibbonData({
        contours: [
          {
            id: 42,
            defaultWidth: 80,
            singleSided: "right",
            capStyle: "butt",
            points: [
              {
                id: 43,
                x: 253 + dx,
                y: 307,
                width: { left: 12.5, right: 12.5 },
                capStyle: "serif",
                serif: {
                  axisMode: "vertical",
                  left: {
                    concavity: 1,
                    easeCurvature: 0.57,
                    easeDistance: 0.1036,
                    tension: 1,
                    tipThickness: 26,
                    wingLength: 27,
                  },
                  right: {
                    concavity: 1,
                    easeCurvature: 0.4,
                    easeDistance: 0.5408,
                    tension: 1,
                    tipThickness: 21,
                    wingLength: 16,
                    wingSlope: 6,
                  },
                },
              },
              { id: 44, x: 253, y: 391, type: "cubic" },
              { id: 45, x: 195, y: 403, type: "cubic" },
              { id: 46, x: 148, y: 403, smooth: true, width: { left: 14, right: 14 } },
              { id: 47, x: 80, y: 403, type: "cubic" },
              { id: 48, x: 43, y: 336, type: "cubic" },
              { id: 49, x: 43, y: 242, smooth: true, width: { left: 15, right: 15 } },
              { id: 76, x: 43, y: 144, type: "cubic" },
              { id: 77, x: 87, y: 80, type: "cubic" },
              { id: 53, x: 148, y: 80, smooth: true, width: { left: 14, right: 14 } },
              { id: 57, x: 206, y: 80, type: "cubic" },
              { id: 58, x: 253, y: 126, type: "cubic" },
              { id: 56, x: 253, y: 179, width: { left: 15, right: 15 } },
            ],
          },
        ],
      });
    let previous = null;
    let worst = 0;
    for (let k = -16; k <= 16; k++) {
      const data = at(k / 4);
      const points = on(data);
      expect(outlineDistance(points, off(data)), `fit error at ${k / 4}`).to.be.below(
        2.1
      );
      if (previous) worst = Math.max(worst, outlineDistance(points, previous));
      previous = points;
    }
    expect(worst, "visible displacement per quarter-unit drag").to.be.below(5);
  });

  it("keeps every point on the curve the easing leaves", () => {
    const before = off(stem()).filter((point) => !point.type);
    const after = on(stem()).filter((point) => !point.type);
    const key = (point) => `${Math.round(point.x)},${Math.round(point.y)}`;
    const kept = new Set(before.map(key));
    for (const point of after) {
      expect(kept.has(key(point)), `${key(point)} is new`).to.equal(true);
    }
  });

  it("leaves the easing alone below its limit", () => {
    const data = stem({ easeDistance: 0.01 });
    expect(onCurves(on(data))).to.equal(onCurves(off(data)));
  });

  it("leaves a straight stem alone", () => {
    const data = stem({ curved: false });
    expect(onCurves(on(data))).to.equal(onCurves(off(data)));
  });

  it("does nothing unless the master asks", () => {
    expect(off(stem())).to.deep.equal(
      generateFromRibbon(stem(), { removeCollapsedPoints: true }).contours[0].points
    );
  });
});

describe("a one-sided serif with a negative height", () => {
  const stroke = (sides) =>
    generateFromRibbon({
      contours: [
        {
          id: 1,
          closed: false,
          defaultWidth: 60,
          points: [
            {
              id: 2,
              x: 0,
              y: 0,
              capStyle: "serif",
              serif: {
                axisMode: "perpendicular",
                sides,
                undersideCup: 0,
                left: { wingLength: 20, tipThickness: -30 },
                right: { wingLength: 20, tipThickness: -30 },
              },
            },
            { id: 3, x: 0, y: 300 },
          ],
        },
      ],
    });

  it("keeps the underside flat at the platform's depth", () => {
    for (const sides of ["left", "right", "both"]) {
      const points = stroke(sides).contours[0].points.filter((p) => !p.type);
      const below = points.filter((p) => p.y < -1);
      expect(below.length, sides).to.be.at.least(2);
      for (const p of below) expect(p.y, `${sides} ${p.x}`).to.be.closeTo(-30, 0.5);
      const xs = below.map((p) => p.x);
      expect(Math.min(...xs), sides).to.be.at.most(-29.5);
      expect(Math.max(...xs), sides).to.be.at.least(29.5);
    }
  });
});

describe("serif easing on a bending wall", () => {
  const glyph = (easeDistance, tipThickness) => {
    const half = {
      wingLength: 20,
      tipThickness,
      wingSlope: 0,
      reach: 0,
      tension: 0.74,
      concavity: 1,
      easeDistance,
      easeCurvature: 1,
    };
    return generateFromRibbon({
      contours: [
        {
          id: 41,
          closed: false,
          singleSided: "left",
          defaultWidth: 80,
          points: [
            {
              id: 2,
              x: 106,
              y: 179,
              capStyle: "serif",
              width: { left: 37, right: 37, linked: true, tied: true },
              serif: { axisMode: "perpendicular", left: half, right: half },
            },
            { id: 3, x: 105, y: 328, type: "cubic" },
            { id: 4, x: 281, y: 381, type: "cubic" },
            { id: 5, x: 375, y: 252, width: { left: 8, right: 13, linked: false } },
          ],
        },
      ],
    });
  };

  const polygon = (result) => {
    const points = result.contours[0].points;
    const out = [];
    const n = points.length;
    for (let i = 0; i < n; i++) {
      if (points[i].type) continue;
      const a = points[(i + 1) % n],
        b = points[(i + 2) % n],
        c = points[(i + 3) % n];
      if (a.type && b.type) {
        const curve = new Bezier(points[i], a, b, c);
        for (let j = 0; j < 40; j++) out.push(curve.get(j / 40));
      } else out.push(points[i]);
    }
    return out;
  };
  const inside = (p, poly) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i],
        b = poly[j];
      if (
        a.y > p.y !== b.y > p.y &&
        p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
      )
        hit = !hit;
    }
    return hit;
  };
  const edgeDistance = (p, poly) => {
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j],
        b = poly[i];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const t = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))
      );
      best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
    }
    return best;
  };

  it("never cuts into the stroke the easing rounds", () => {
    for (const tipThickness of [-67, 0, 30])
      for (const easeDistance of [0.1, 0.22, 0.5]) {
        const plain = polygon(glyph(0, tipThickness));
        for (const p of polygon(glyph(easeDistance, tipThickness))) {
          if (inside(p, plain)) {
            expect(
              edgeDistance(p, plain),
              `height ${tipThickness} easing ${easeDistance} at ${p.x.toFixed(1)},${p.y.toFixed(1)}`
            ).to.be.below(4.5);
          }
        }
      }
  });
});
