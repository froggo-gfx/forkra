import { cubicPointAt } from "@fontra/core/offset-contour.js";
import {
  canSlideTogether,
  chooseSlideInterval,
  getAdjacentSegments,
  getSlidableSegments,
  makeSlideCandidate,
  projectPointToSegment,
  roundSlideCandidate,
  slideIntervalsCompatible,
  slidePointOnContour,
  splitSegmentAt,
} from "@fontra/core/point-slide.js";
import { Bezier } from "bezier-js";
import { expect } from "chai";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { createPointSlideTargetEntries } from "../../views-editor/src/point-slide-editing.js";
import { applyChange } from "@fontra/core/changes.js";

const onCurve = (x, y, smooth = false) => ({ x, y, smooth });
const control = (x, y) => ({ x, y, type: "cubic" });

function bowedContour() {
  return {
    points: [
      onCurve(0, 100),
      onCurve(0, 0),
      control(30, 20),
      control(70, 20),
      onCurve(100, 0),
      control(130, 20),
      control(170, 20),
      onCurve(200, 0),
      onCurve(200, 100),
    ],
    isClosed: false,
  };
}

function closedContour() {
  return {
    points: [
      onCurve(100, 0),
      control(130, 20),
      control(170, 20),
      onCurve(200, 0),
      control(200, -30),
      control(150, -60),
      onCurve(100, -60),
      control(50, -60),
      control(0, -30),
      onCurve(0, 0),
      control(30, 20),
      control(70, 20),
    ],
    isClosed: true,
  };
}

function evalPiece(piece, t) {
  if (piece.length === 2) {
    return {
      x: piece[0].x + (piece[1].x - piece[0].x) * t,
      y: piece[0].y + (piece[1].y - piece[0].y) * t,
    };
  }
  return cubicPointAt(piece, t);
}

// Max distance between the piece and the original on [t0, t1] at matched parameters (piece at u = original at t0 + (t1 - t0) * u).
function pieceDeviation(originalSeg, t0, t1, piece) {
  let worst = 0;
  for (let i = 0; i <= 200; i++) {
    const u = i / 200;
    const a = evalPiece(piece, u);
    const b = evalPiece(originalSeg, t0 + (t1 - t0) * u);
    worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
  }
  return worst;
}

function splitDeviation(originalSeg, t, left, right) {
  return Math.max(
    pieceDeviation(originalSeg, 0, t, left),
    pieceDeviation(originalSeg, t, 1, right)
  );
}

function expectSamePiece(actual, expected) {
  expect(actual.length).to.equal(expected.length);
  actual.forEach((point, i) => {
    expect(point.x).to.be.closeTo(expected[i].x, 1e-9);
    expect(point.y).to.be.closeTo(expected[i].y, 1e-9);
    expect(!!point.type).to.equal(!!expected[i].type);
  });
}

const angleOfVectors = (a, b) =>
  Math.abs((Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y) * 180) / Math.PI);

function expectFarSegmentAdapted(
  contour,
  candidate,
  pointIndex,
  nearIndex,
  farIndex,
  anchorIndex,
  traveledHandleIndex
) {
  const anchor = contour.points[anchorIndex];
  expect(candidate.points[anchorIndex]).to.deep.include({ x: anchor.x, y: anchor.y });
  const oldFarVec = {
    x: contour.points[farIndex].x - anchor.x,
    y: contour.points[farIndex].y - anchor.y,
  };
  const newFarVec = {
    x: candidate.points[farIndex].x - anchor.x,
    y: candidate.points[farIndex].y - anchor.y,
  };
  const cross = oldFarVec.x * newFarVec.y - oldFarVec.y * newFarVec.x;
  const dot = oldFarVec.x * newFarVec.x + oldFarVec.y * newFarVec.y;
  expect(Math.abs((Math.atan2(cross, dot) * 180) / Math.PI)).to.be.closeTo(0, 1e-6);
  const oldPoint = contour.points[pointIndex];
  const oldNear = contour.points[nearIndex];
  const wasCorner =
    angleBetween(contour.points[traveledHandleIndex], oldPoint, oldNear) < 179.4;
  const moved = candidate.points[pointIndex];
  const near = candidate.points[nearIndex];
  if (wasCorner) {
    expect(
      angleOfVectors(
        { x: oldNear.x - oldPoint.x, y: oldNear.y - oldPoint.y },
        { x: near.x - moved.x, y: near.y - moved.y }
      )
    ).to.be.closeTo(0, 1e-6);
    return;
  }
  const traveled = candidate.points[traveledHandleIndex];
  if (Math.hypot(traveled.x - moved.x, traveled.y - moved.y) > 1e-6) {
    expect(angleBetween(traveled, moved, near)).to.be.closeTo(180, 1e-6);
  }
}

function expectPreviousSlide(contour, candidate, t) {
  expect(candidate.points).to.have.length(contour.points.length);
  expect(candidate.movedPointIndex).to.equal(4);
  expectSamePiece(candidate.points.slice(0, 2), contour.points.slice(0, 2));
  expect(
    pieceDeviation(contour.points.slice(1, 5), 0, t, candidate.points.slice(1, 5))
  ).to.be.lessThan(1e-6);
  expectFarSegmentAdapted(contour, candidate, 4, 5, 6, 7, 3);
  expectSamePiece(candidate.points.slice(7, 9), contour.points.slice(7, 9));
}

function expectNextSlide(contour, candidate, t) {
  expect(candidate.points).to.have.length(contour.points.length);
  expect(candidate.movedPointIndex).to.equal(4);
  expectSamePiece(candidate.points.slice(0, 2), contour.points.slice(0, 2));
  expectFarSegmentAdapted(contour, candidate, 4, 3, 2, 1, 5);
  expect(
    pieceDeviation(contour.points.slice(4, 8), t, 1, candidate.points.slice(4, 8))
  ).to.be.lessThan(1e-6);
  expectSamePiece(candidate.points.slice(7, 9), contour.points.slice(7, 9));
}

function angleBetween(p, q, r) {
  const u = { x: p.x - q.x, y: p.y - q.y };
  const v = { x: r.x - q.x, y: r.y - q.y };
  const cross = u.x * v.y - u.y * v.x;
  const dot = u.x * v.x + u.y * v.y;
  return Math.abs((Math.atan2(cross, dot) * 180) / Math.PI);
}

describe("point-slide geometry", () => {
  it("finds the two segments beside an on-curve", () => {
    const contour = bowedContour();
    const adjacent = getAdjacentSegments(contour, 4);
    expect(adjacent.previous.points.map((p) => [p.x, p.y])).to.deep.equal([
      [0, 0],
      [30, 20],
      [70, 20],
      [100, 0],
    ]);
    expect(adjacent.next.points.map((p) => [p.x, p.y])).to.deep.equal([
      [100, 0],
      [130, 20],
      [170, 20],
      [200, 0],
    ]);
    expect(adjacent.previous.kind).to.equal("cubic");
    expect(adjacent.next.kind).to.equal("cubic");
  });

  it("returns only the available side at an open contour's endpoint", () => {
    const contour = bowedContour();
    const first = getAdjacentSegments(contour, 0);
    expect(first.previous).to.equal(null);
    expect(first.next.kind).to.equal("line");
    const last = getAdjacentSegments(contour, 8);
    expect(last.next).to.equal(null);
    expect(last.previous.kind).to.equal("line");
  });

  it("projects a pointer onto a cubic", () => {
    const contour = bowedContour();
    const adjacent = getAdjacentSegments(contour, 4);
    const { t, point } = projectPointToSegment(adjacent.previous, { x: 50, y: 60 });
    expect(t).to.be.greaterThan(0).and.lessThan(1);
    const onCurvePoint = cubicPointAt(adjacent.previous.points, t);
    expect(point.x).to.be.closeTo(onCurvePoint.x, 1e-6);
    expect(point.y).to.be.closeTo(onCurvePoint.y, 1e-6);
  });

  it("projects a pointer onto a straight and clamps to it", () => {
    const contour = bowedContour();
    const first = getAdjacentSegments(contour, 0);
    const beyond = projectPointToSegment(first.next, { x: 0, y: 150 });
    expect(beyond.t).to.equal(0);
    const within = projectPointToSegment(first.next, { x: 0, y: 40 });
    expect(within.t).to.be.closeTo(0.6, 1e-9);
  });

  it("chooses the nearer side for the destination", () => {
    const contour = bowedContour();
    const adjacent = getAdjacentSegments(contour, 4);
    const nearA = chooseSlideInterval(adjacent, { x: 30, y: 40 }, contour.points[4]);
    expect(nearA.side).to.equal("previous");
    const nearB = chooseSlideInterval(adjacent, { x: 170, y: 40 }, contour.points[4]);
    expect(nearB.side).to.equal("next");
  });

  for (const t of [0, 0.5, 1]) {
    it(`splits a cubic at t = ${t} and draws the same curve`, () => {
      const contour = bowedContour();
      const adjacent = getAdjacentSegments(contour, 4);
      const { replacement, point } = splitSegmentAt(adjacent.previous.points, t);
      expect(replacement).to.have.length(5);
      expect(replacement[2].type).to.equal(undefined);
      const expected = cubicPointAt(adjacent.previous.points, t);
      expect(point.x).to.be.closeTo(expected.x, 1e-9);
      expect(point.y).to.be.closeTo(expected.y, 1e-9);
      const left = [adjacent.previous.points[0], ...replacement.slice(0, 3)];
      const right = [
        replacement[2],
        ...replacement.slice(3),
        adjacent.previous.points[3],
      ];
      expect(splitDeviation(adjacent.previous.points, t, left, right)).to.be.lessThan(
        1e-6
      );
    });
  }

  it("splits a straight into two straights", () => {
    const { replacement, point } = splitSegmentAt(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      0.3
    );
    expect(replacement).to.have.length(1);
    expect(point.x).to.be.closeTo(30, 1e-9);
    expect(point.y).to.be.closeTo(0, 1e-9);
  });

  it("slides an open contour's endpoint along its one segment", () => {
    const contour = {
      points: [onCurve(0, 0), onCurve(100, 0), onCurve(100, 100)],
      isClosed: false,
    };
    const candidate = slidePointOnContour(contour, 0, { x: 40, y: 5 });
    expect(candidate.side).to.equal("next");
    expect(candidate.points).to.have.length(3);
    expect(candidate.points[0].x).to.be.closeTo(40, 1e-9);
    expect(candidate.points[0].y).to.be.closeTo(0, 1e-9);
    const last = slidePointOnContour(contour, 2, { x: 95, y: 30 });
    expect(last.side).to.equal("previous");
    expect(last.points[2].y).to.be.closeTo(30, 1e-9);
  });

  it("slides the dragged point itself along a straight, count unchanged", () => {
    const contour = {
      points: [onCurve(0, 0), onCurve(100, 0), onCurve(100, 100)],
      isClosed: false,
    };
    const candidate = slidePointOnContour(contour, 1, { x: 30, y: 5 });
    expect(candidate.points).to.have.length(3);
    expect(candidate.movedPointIndex).to.equal(1);
    const moved = candidate.points[1];
    expect(moved.x).to.be.closeTo(30, 1e-9);
    expect(moved.y).to.be.closeTo(0, 1e-9);
    expectSamePiece([candidate.points[0]], [contour.points[0]]);
    expectSamePiece([candidate.points[2]], [contour.points[2]]);
  });

  it("keeps the traveled segment exact on a cubic, both sides", () => {
    const contour = bowedContour();
    for (let t = 0.02; t <= 0.98; t += 0.02) {
      expectPreviousSlide(contour, makeSlideCandidate(contour, 4, "previous", t), t);
    }
    for (let t = 0.02; t <= 0.98; t += 0.02) {
      expectNextSlide(contour, makeSlideCandidate(contour, 4, "next", t), t);
    }
  });

  function arcContour() {
    return {
      points: [
        onCurve(0, 0),
        control(0, 55.23),
        control(44.77, 100),
        onCurve(100, 100, true),
        control(155.23, 100),
        control(200, 55.23),
        onCurve(200, 0),
      ],
      isClosed: false,
    };
  }

  function farDeviation(oldPieces, farSegment) {
    const bezier = new Bezier(farSegment);
    let worst = 0;
    for (const [piece, t0, t1] of oldPieces) {
      for (let i = 0; i <= 100; i++) {
        const p = evalPiece(piece, t0 + ((t1 - t0) * i) / 100);
        const q = bezier.project(p);
        worst = Math.max(worst, Math.hypot(q.x - p.x, q.y - p.y));
      }
    }
    return worst;
  }

  it("refits the far segment to keep drawing the old path", () => {
    const contour = arcContour();
    const ap = contour.points.slice(0, 4);
    const pb = contour.points.slice(3, 7);
    for (let t = 0.1; t <= 0.9; t += 0.1) {
      const toA = makeSlideCandidate(contour, 3, "previous", t);
      expect(
        farDeviation(
          [
            [ap, t, 1],
            [pb, 0, 1],
          ],
          toA.points.slice(3, 7)
        )
      ).to.be.lessThan(1.5);
      const toB = makeSlideCandidate(contour, 3, "next", t);
      expect(
        farDeviation(
          [
            [ap, 0, 1],
            [pb, 0, t],
          ],
          toB.points.slice(0, 4)
        )
      ).to.be.lessThan(1.5);
      expect(pieceDeviation(ap, 0, t, toA.points.slice(0, 4))).to.be.lessThan(1e-6);
      expect(angleBetween(toA.points[2], toA.points[3], toA.points[4])).to.be.closeTo(
        180,
        1e-6
      );
    }
  });

  it("leaves the far segment as it was when the point does not move", () => {
    const contour = arcContour();
    const candidate = makeSlideCandidate(contour, 3, "previous", 1);
    for (const i of [4, 5]) {
      expect(candidate.points[i].x).to.be.closeTo(contour.points[i].x, 1e-3);
      expect(candidate.points[i].y).to.be.closeTo(contour.points[i].y, 1e-3);
    }
  });

  it("carries the dragged point's attributes to the new position", () => {
    const contour = bowedContour();
    contour.points[4] = { ...contour.points[4], name: "kept" };
    const candidate = makeSlideCandidate(contour, 4, "previous", 0.4);
    expect(candidate.points[4].name).to.equal("kept");
    expect(candidate.points).to.have.length(contour.points.length);
  });

  it("slides across a closed contour's seam", () => {
    const contour = closedContour();
    const adjacent = getAdjacentSegments(contour, 0);
    expect(adjacent.previous.kind).to.equal("cubic");
    expect(adjacent.previous.points[0]).to.deep.include({ x: 0, y: 0 });
    expect(adjacent.previous.points.at(-1)).to.deep.include({ x: 100, y: 0 });
    const t = 0.5;
    const candidate = makeSlideCandidate(contour, 0, "previous", t);
    expect(candidate.isClosed).to.equal(true);
    expect(candidate.points).to.have.length(contour.points.length);
    expect(candidate.movedPointIndex).to.equal(0);
    expect(
      pieceDeviation(
        [contour.points[9], contour.points[10], contour.points[11], contour.points[0]],
        0,
        t,
        [
          candidate.points[9],
          candidate.points[10],
          candidate.points[11],
          candidate.points[0],
        ]
      )
    ).to.be.lessThan(1e-6);
    expectFarSegmentAdapted(contour, candidate, 0, 1, 2, 3, 11);
    expectSamePiece(candidate.points.slice(3, 9), contour.points.slice(3, 9));
  });

  it("slides a closed contour's last on-curve forward over the seam", () => {
    const contour = closedContour();
    const t = 0.5;
    const candidate = makeSlideCandidate(contour, 9, "next", t);
    expect(candidate.isClosed).to.equal(true);
    expect(candidate.points).to.have.length(contour.points.length);
    expect(candidate.movedPointIndex).to.equal(9);
    expect(
      pieceDeviation(
        [contour.points[9], contour.points[10], contour.points[11], contour.points[0]],
        t,
        1,
        [
          candidate.points[9],
          candidate.points[10],
          candidate.points[11],
          candidate.points[0],
        ]
      )
    ).to.be.lessThan(1e-6);
    expectFarSegmentAdapted(contour, candidate, 9, 8, 7, 6, 10);
    expectSamePiece(candidate.points.slice(0, 6), contour.points.slice(0, 6));
  });

  it("accepts the same slide on two compatible contours", () => {
    const first = bowedContour();
    const second = bowedContour();
    second.points = second.points.map((p) => ({ ...p, x: p.x + 7, y: p.y + 3 }));
    const adjacentA = getAdjacentSegments(first, 4);
    const adjacentB = getAdjacentSegments(second, 4);
    expect(slideIntervalsCompatible(adjacentA, adjacentB)).to.equal(true);
    expectPreviousSlide(first, makeSlideCandidate(first, 4, "previous", 0.4), 0.4);
    expectPreviousSlide(second, makeSlideCandidate(second, 4, "previous", 0.4), 0.4);
  });

  it("refuses when two contours disagree on the interval", () => {
    const first = bowedContour();
    const second = bowedContour();
    second.points = second.points.filter((_, index) => index !== 2 && index !== 3);
    const adjacentA = getAdjacentSegments(first, 4);
    const adjacentB = getAdjacentSegments(second, 2);
    expect(slideIntervalsCompatible(adjacentA, adjacentB)).to.equal(false);
  });

  it("clamps the destination to the neighboring on-curves", () => {
    const contour = bowedContour();
    const atA = makeSlideCandidate(contour, 4, "previous", 0);
    expect(atA.points[atA.movedPointIndex].x).to.be.closeTo(0, 1e-9);
    expect(atA.points).to.have.length(contour.points.length);
    const atB = makeSlideCandidate(contour, 4, "next", 1);
    expect(atB.points[atB.movedPointIndex].x).to.be.closeTo(200, 1e-9);
    expect(atB.points).to.have.length(contour.points.length);
    expectPreviousSlide(contour, atA, 0);
    expectNextSlide(contour, atB, 1);
  });

  it("never mutates the input contour", () => {
    const contour = bowedContour();
    contour.points[4].smooth = true;
    const snapshot = JSON.parse(JSON.stringify(contour));
    slidePointOnContour(contour, 4, { x: 60, y: 40 });
    makeSlideCandidate(contour, 4, "next", 0.3);
    expect(contour).to.deep.equal(snapshot);
  });

  it("keeps a corner's curve handle direction while it slides along a straight", () => {
    const contour = {
      points: [
        onCurve(472, 364),
        control(291, 395),
        control(227, 250),
        onCurve(282, -14),
        onCurve(348, -14),
        control(330, 242),
        control(383, 292),
        onCurve(456.170751591, 270.517260874),
      ],
      isClosed: true,
    };
    const unit = (h, p) => {
      const length = Math.hypot(h.x - p.x, h.y - p.y);
      return { x: (h.x - p.x) / length, y: (h.y - p.y) / length };
    };
    const before6 = unit(contour.points[6], contour.points[7]);
    const before5 = unit(contour.points[5], contour.points[4]);
    for (let t = 0.1; t <= 0.9; t += 0.1) {
      const candidate = makeSlideCandidate(contour, 7, "next", t);
      const after6 = unit(candidate.points[6], candidate.points[7]);
      const after5 = unit(candidate.points[5], candidate.points[4]);
      expect(after6.x).to.be.closeTo(before6.x, 1e-9);
      expect(after6.y).to.be.closeTo(before6.y, 1e-9);
      expect(after5.x).to.be.closeTo(before5.x, 1e-9);
      expect(after5.y).to.be.closeTo(before5.y, 1e-9);
    }
    const still = makeSlideCandidate(contour, 7, "next", 0);
    for (const i of [5, 6]) {
      expect(still.points[i].x).to.be.closeTo(contour.points[i].x, 1e-9);
      expect(still.points[i].y).to.be.closeTo(contour.points[i].y, 1e-9);
    }
  });

  it("answers a full slide from a pointer position", () => {
    const contour = bowedContour();
    const candidate = slidePointOnContour(contour, 4, { x: 50, y: 50 });
    expect(candidate).to.not.equal(null);
    expect(candidate.side).to.equal("previous");
    expect(candidate.t).to.be.greaterThan(0).and.lessThan(1);
    expectPreviousSlide(contour, candidate, candidate.t);
  });
});

describe("roundSlideCandidate", () => {
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const contour = {
    points: [
      onCurve(0, 0, true),
      control(40, -13),
      control(97, 21),
      onCurve(131, 60, true),
      control(170, 104),
      control(233, 137),
      onCurve(300, 131, true),
      control(367, 125),
      control(-40, 13),
    ],
    isClosed: true,
  };

  const GRID_REACH = Math.SQRT1_2 + 1e-9;
  const offLine = (pts, h0, o, h1) => {
    const shorter =
      Math.hypot(pts[h0].x - pts[o].x, pts[h0].y - pts[o].y) <
      Math.hypot(pts[h1].x - pts[o].x, pts[h1].y - pts[o].y)
        ? [h1, h0]
        : [h0, h1];
    const [keep, moved] = shorter;
    const length = Math.hypot(pts[keep].x - pts[o].x, pts[keep].y - pts[o].y);
    return Math.abs(cross(pts[o], pts[keep], pts[moved])) / length;
  };

  it("keeps every smooth point's handles on one line, on whole units", () => {
    for (const t of [0.137, 0.41, 0.73]) {
      for (const side of ["previous", "next"]) {
        const slid = makeSlideCandidate(contour, 3, side, t);
        const rounded = roundSlideCandidate(contour, slid);
        const pts = rounded.points;
        for (const [h0, o, h1] of [
          [2, 3, 4],
          [5, 6, 7],
          [8, 0, 1],
        ]) {
          expect(offLine(pts, h0, o, h1)).to.be.at.most(GRID_REACH);
        }
        pts.forEach((p, i) => {
          if (p.x !== contour.points[i].x || p.y !== contour.points[i].y)
            expect(Number.isInteger(p.x) && Number.isInteger(p.y)).to.be.true;
        });
      }
    }
  });

  it("straightens a point flagged smooth whose handles were already apart", () => {
    const bent = structuredClone(contour);
    bent.points[8] = control(-40, 11.5);
    const slid = makeSlideCandidate(bent, 3, "previous", 0.4);
    const pts = roundSlideCandidate(bent, slid).points;
    expect(offLine(pts, 8, 0, 1)).to.be.at.most(GRID_REACH);
  });

  it("leaves points the slide did not move untouched", () => {
    const slid = makeSlideCandidate(contour, 3, "next", 0.3);
    const rounded = roundSlideCandidate(contour, slid);
    expect(rounded.points[0]).to.deep.equal(contour.points[0]);
    expect(rounded.points[7]).to.deep.equal(contour.points[7]);
  });
});

describe("point slide: which points slide, and where", () => {
  const tension = () => ({
    isClosed: false,
    points: [
      onCurve(0, 0),
      onCurve(100, 0, true),
      control(150, 0),
      control(200, 50),
      onCurve(200, 100),
    ],
  });

  it("keeps a tension point on its straight", () => {
    const adjacent = getSlidableSegments(tension(), 1);
    expect(adjacent.previous?.kind).to.equal("line");
    expect(adjacent.next).to.equal(null);
  });

  it("lets smooth inner points and handle-less corners slide together", () => {
    expect(canSlideTogether(tension(), 1)).to.equal(true);
    expect(canSlideTogether(tension(), 4)).to.equal(false);
    const zigzag = {
      isClosed: false,
      points: [onCurve(0, 0), onCurve(100, 50), onCurve(200, 0), onCurve(300, 50)],
    };
    expect(canSlideTogether(zigzag, 1)).to.equal(true);
    expect(canSlideTogether(zigzag, 0)).to.equal(true);
    const cornered = {
      isClosed: false,
      points: [
        onCurve(0, 0),
        onCurve(100, 0),
        control(100, 50),
        control(150, 100),
        onCurve(200, 100),
      ],
    };
    expect(canSlideTogether(cornered, 1)).to.equal(false);
  });

  it("keeps a flagged smooth point smooth when its handles are not quite in line", () => {
    const contour = {
      isClosed: false,
      points: [
        onCurve(0, -50),
        control(20, -10),
        control(80, 0),
        onCurve(100, 0, true),
        control(120, 1),
        control(180, 10),
        onCurve(200, -50),
      ],
    };
    for (const side of ["previous", "next"]) {
      const points = makeSlideCandidate(contour, 3, side, 0.5).points;
      const [a, p, b] = [points[2], points[3], points[4]];
      const cross = (a.x - p.x) * (b.y - p.y) - (a.y - p.y) * (b.x - p.x);
      expect(Math.abs(cross) / Math.hypot(a.x - p.x, a.y - p.y)).to.be.below(0.01);
    }
  });

  it("slides several corners together, each by the pointer's travel", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      isClosed: false,
      points: [onCurve(0, 0), onCurve(100, 0), onCurve(200, 0), onCurve(300, 0)],
    });
    const layer = { path, components: [], anchors: [], guidelines: [] };
    const entries = createPointSlideTargetEntries(
      layer,
      new Set(["point/1", "point/2"]),
      { initialPointer: { x: 100, y: 0 }, isPrimary: true, session: {} }
    );
    expect(entries).to.have.length(1);
    applyChange(layer, entries[0].makeChangeForDelta({ x: 30, y: 5 }));
    const points = layer.path.getUnpackedContour(0).points;
    expect(points.map(({ x, y }) => [x, y])).to.deep.equal([
      [0, 0],
      [130, 0],
      [230, 0],
      [300, 0],
    ]);
  });
});

describe("point slide: a group slides in travel order", () => {
  it("lets a point pass its neighbour's old place", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      isClosed: false,
      points: [onCurve(0, 0), onCurve(100, 0), onCurve(200, 0), onCurve(400, 0)],
    });
    const layer = { path, components: [], anchors: [], guidelines: [] };
    const entries = createPointSlideTargetEntries(
      layer,
      new Set(["point/1", "point/2"]),
      { initialPointer: { x: 100, y: 0 }, isPrimary: true, session: {} }
    );
    applyChange(layer, entries[0].makeChangeForDelta({ x: 150, y: 0 }));
    const points = layer.path.getUnpackedContour(0).points;
    expect(points.map(({ x }) => x)).to.deep.equal([0, 250, 350, 400]);
  });
});
