import {
  KIND,
  MIN_CROSSING_ANGLE_DEG,
  SNAP_PARAMETERS,
  candidatePull,
  collectCandidates,
  crossLines,
  distanceToCandidate,
  makeCurveCandidate,
  makeLineCandidate,
  makePointCandidate,
  projectOntoCurve,
  projectOntoLine,
  resetSnapParameters,
  setSnapParameter,
  resolveSnap,
  resolveSnapForPoints,
  roundSnapped,
  dragSnapPolicy,
  dragSuppressesSnapping,
} from "@fontra/core/snapping.js";
import { expect } from "chai";

beforeEach(() => setSnapParameter("noSnapPull", 0.15));

describe("predictable targets at the shipped release floor", () => {
  const opts = { pixelUnit: 1 };
  beforeEach(() => resetSnapParameters());
  afterEach(() => resetSnapParameters());

  it("acquires a perpendicular guide while the first guide holds away from the cursor", () => {
    const horizontal = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const vertical = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 90,
      kind: KIND.ORTHOGONAL,
    });
    const result = resolveSnap(
      [horizontal, vertical],
      { x: 1, y: 5 },
      {
        pixelUnit: 1,
        held: horizontal,
      }
    );
    expect(result.held).to.have.length(2);
    expect(result.position.x).to.be.closeTo(0, 1e-9);
    expect(result.position.y).to.be.closeTo(0, 1e-9);
  });

  it("captures two orthogonal alignments when each correction is within reach", () => {
    const horizontal = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const vertical = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 90,
      kind: KIND.ORTHOGONAL,
    });
    for (const candidates of [
      [horizontal, vertical],
      [vertical, horizontal],
    ]) {
      const result = resolveSnap(candidates, { x: 1.5, y: 1.5 }, { pixelUnit: 1 });
      expect(result.held).to.have.length(2);
    }
  });

  it("keeps both nearby alignments on the same side until resolution", () => {
    const scene = {
      points: [
        { x: 20, y: 1.5 },
        { x: 300, y: 0.5 },
      ],
    };
    const found = collectCandidates(scene, { x: 0, y: 0 }, opts);
    expect(
      found.filter((c) => c.type === "line" && Math.abs(c.dy) < 1e-9).map((c) => c.y)
    ).to.have.members([1.5, 0.5]);
  });

  it("keeps a visible alignment regardless of distance along its guide", () => {
    const cursor = { x: 0, y: 0 };
    const found = collectCandidates({ points: [{ x: 1000, y: 1 }] }, cursor, opts);
    const result = resolveSnap(found, cursor, opts);
    expect(result.position).to.deep.equal({ x: 0, y: 1 });
    expect(result.held).to.have.length(1);
  });

  it("merges equivalent guides and explains them with the nearest source", () => {
    const near = { x: 20, y: 0, id: "near" };
    const far = { x: 300, y: 0, id: "far" };
    for (const points of [
      [far, near],
      [near, far],
    ]) {
      const found = collectCandidates({ points }, { x: 0, y: 0 }, opts);
      const horizontal = found.filter(
        (c) => c.type === "line" && Math.abs(c.dy) < 1e-9
      );
      expect(horizontal).to.have.length(1);
      expect(horizontal[0].source.id).to.equal("near");
      expect(horizontal[0].references.map((p) => p.id)).to.have.members([
        "near",
        "far",
      ]);
    }
  });

  it("chooses the same equidistant alignment after source reordering", () => {
    const points = [
      { x: 30, y: 1 },
      { x: 30, y: -1 },
    ];
    const snap = (sources) =>
      resolveSnap(
        collectCandidates({ points: sources }, { x: 0, y: 0 }, opts),
        { x: 0, y: 0 },
        opts
      );
    expect(snap(points).position).to.deep.equal(snap([...points].reverse()).position);
  });

  it("prefers an actual node over an incidental crossing", () => {
    const scene = {
      points: [
        { x: 30, y: 0 },
        { x: 0, y: 30 },
        { x: 1, y: 1, id: "node" },
      ],
    };
    const cursor = { x: 0, y: 0 };
    const result = resolveSnap(collectCandidates(scene, cursor, opts), cursor, opts);
    expect(result.position).to.deep.equal({ x: 1, y: 1 });
    expect(result.held[0].type).to.equal("point");
    expect(result.held[0].source.id).to.equal("node");
  });

  it("keeps the chosen guide while an actual node comes within capture distance", () => {
    const held = makeLineCandidate({ x: 0, y: 0, angle: 0, kind: KIND.ORTHOGONAL });
    const cursor = { x: 20, y: 1 };
    const found = collectCandidates({ points: [{ x: 21, y: 1 }] }, cursor, opts);
    const result = resolveSnap(found, cursor, { ...opts, held });
    expect(result.held[0]).to.equal(held);
    expect(result.position.y).to.equal(0);
  });

  it("retains source information for an alignment before capture", () => {
    const cursor = { x: 0, y: 5 };
    const found = collectCandidates(
      { points: [{ x: 30, y: 0, id: "source" }] },
      cursor,
      opts
    );
    const result = resolveSnap(found, cursor, opts);
    expect(result.held).to.have.length(0);
    expect(result.near.candidate.source.id).to.equal("source");
  });

  it("does not let duplicate guides consume a limit and hide another target", () => {
    const guides = Array.from({ length: 250 }, () => ({ x: 0, y: 1, angle: 0 }));
    guides.push({ x: 1, y: 0, angle: 90 });
    const cursor = { x: 0, y: 0 };
    const result = resolveSnap(
      collectCandidates({ guides }, cursor, opts),
      cursor,
      opts
    );
    expect(result.freedom).to.equal("point");
    expect(result.position.x).to.be.closeTo(1, 1e-9);
    expect(result.position.y).to.be.closeTo(1, 1e-9);
  });

  it("preserves the capture and release distances at different zoom levels", () => {
    for (const pixelUnit of [0.5, 1, 4]) {
      const line = makeLineCandidate({ x: 0, y: 0, angle: 0, kind: KIND.ORTHOGONAL });
      for (const [distance, held, expected] of [
        [2, null, 1],
        [2.2, null, 0],
        [6, line, 1],
        [6.1, line, 0],
      ]) {
        const cursor = { x: 20 * pixelUnit, y: distance * pixelUnit };
        const result = resolveSnap([line], cursor, { pixelUnit, held });
        expect(result.held).to.have.length(expected);
      }
    }
  });

  it("discovers targets beside each mover, including far from the cursor", () => {
    const scene = {
      points: [
        { x: 1020, y: 1001 },
        { x: 50, y: 5 },
      ],
    };
    const points = [
      { x: 0, y: 0 },
      { x: 1000, y: 1000 },
    ];
    const result = resolveSnapForPoints(
      (point) => collectCandidates(scene, point, opts),
      points,
      points[0],
      opts
    );
    expect(result.pointIndex).to.equal(1);
    expect(result.delta).to.deep.equal({ x: 0, y: 1 });
  });

  it("compares constrained crossings by their final correction", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const lines = [
      makeLineCandidate({
        x: 0,
        y: 0.3 / Math.cos(Math.PI / 9),
        angle: 20,
        kind: KIND.DIAGONAL,
      }),
      makeLineCandidate({ x: 0, y: 0.8, angle: 60, kind: KIND.DIAGONAL }),
    ];
    for (const candidates of [lines, [...lines].reverse()]) {
      const result = resolveSnap(candidates, { x: 0, y: 0 }, { ...opts, constraint });
      expect(result.position.x).to.be.closeTo(-0.461880215, 1e-8);
      expect(result.position.y).to.equal(0);
    }
  });

  it("uses a parallel constraint through each moving anchor", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const scene = { points: [{ x: 101, y: 140 }] };
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    const result = resolveSnapForPoints(
      (point) => collectCandidates(scene, point, opts),
      points,
      points[0],
      { ...opts, constraint }
    );
    expect(result.pointIndex).to.equal(1);
    expect(result.delta.x).to.be.closeTo(1, 1e-9);
    expect(result.delta.y).to.equal(0);
  });

  it("prefers a real node on the constraint over an inferred crossing", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const scene = {
      points: [
        { x: 0, y: 40 },
        { x: 1, y: 0 },
      ],
    };
    const cursor = { x: 0, y: 0 };
    const result = resolveSnap(collectCandidates(scene, cursor, opts), cursor, {
      ...opts,
      constraint,
    });
    expect(result.position).to.deep.equal({ x: 1, y: 0 });
    expect(result.held[0].type).to.equal("point");
  });

  it("previews the source and crossing before a constrained snap acquires", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 0,
      kind: KIND.ORTHOGONAL,
    });
    const candidate = makeLineCandidate({
      x: 5,
      y: 40,
      angle: 90,
      kind: KIND.ORTHOGONAL,
    });
    const result = resolveSnap([candidate], { x: 0, y: 0 }, { ...opts, constraint });
    expect(result.held).to.have.length(0);
    expect(result.near?.candidate).to.equal(candidate);
    expect(result.near.position.x).to.be.closeTo(5, 1e-9);
    expect(result.near.position.y).to.equal(0);
  });
});

describe("snapping primitives", () => {
  it("builds a horizontal line candidate with a unit direction", () => {
    const c = makeLineCandidate({
      x: 100,
      y: 50,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 100, y: 50 },
    });
    expect(c.type).to.equal("line");
    expect(c.dx).to.be.closeTo(1, 1e-12);
    expect(c.dy).to.be.closeTo(0, 1e-12);
  });

  it("projects onto a horizontal line by dropping y", () => {
    const c = makeLineCandidate({
      x: 0,
      y: 50,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y: 50 },
    });
    const p = projectOntoLine(c, { x: 33, y: 71 });
    expect(p.x).to.be.closeTo(33, 1e-12);
    expect(p.y).to.be.closeTo(50, 1e-12);
  });

  it("projects onto a 45 degree line exactly", () => {
    const c = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 45,
      kind: KIND.DIAGONAL,
      source: { x: 0, y: 0 },
    });
    const p = projectOntoLine(c, { x: 10, y: 0 });
    expect(p.x).to.be.closeTo(5, 1e-12);
    expect(p.y).to.be.closeTo(5, 1e-12);
  });

  it("measures the perpendicular distance to a line and the plain distance to a point", () => {
    const line = makeLineCandidate({
      x: 0,
      y: 50,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y: 50 },
    });
    expect(distanceToCandidate(line, { x: 999, y: 58 })).to.be.closeTo(8, 1e-12);
    const point = makePointCandidate({
      x: 3,
      y: 4,
      kind: KIND.INTERSECTION,
      source: { x: 3, y: 4 },
    });
    expect(distanceToCandidate(point, { x: 0, y: 0 })).to.be.closeTo(5, 1e-12);
  });
});

describe("snapping crossings", () => {
  const horizontal = (y, kind = KIND.ORTHOGONAL) =>
    makeLineCandidate({ x: 0, y, angle: 0, kind, source: { x: 0, y } });
  const vertical = (x, kind = KIND.OTHER) =>
    makeLineCandidate({ x, y: 0, angle: 90, kind, source: { x, y: 0 } });

  it("crosses a horizontal and a vertical", () => {
    const c = crossLines(horizontal(50), vertical(30));
    expect(c.type).to.equal("point");
    expect(c.x).to.be.closeTo(30, 1e-9);
    expect(c.y).to.be.closeTo(50, 1e-9);
    expect(c.sources).to.have.length(2);
  });

  it("refuses two parallel lines", () => {
    expect(crossLines(horizontal(50), horizontal(80))).to.equal(null);
  });

  it("refuses a crossing shallower than the stated angle", () => {
    const shallow = makeLineCandidate({
      x: 0,
      y: 0,
      angle: MIN_CROSSING_ANGLE_DEG - 1,
      kind: KIND.DIAGONAL,
      source: { x: 0, y: 0 },
    });
    expect(crossLines(horizontal(0), shallow)).to.equal(null);
  });

  it("calls every crossing one kind, whatever the two lines were", () => {
    expect(crossLines(horizontal(50, KIND.OTHER), vertical(30)).kind).to.equal(
      KIND.INTERSECTION
    );
    const slanted = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 40,
      kind: KIND.DIAGONAL,
      source: { x: 0, y: 0 },
    });
    expect(crossLines(horizontal(50, KIND.OTHER), slanted).kind).to.equal(
      KIND.INTERSECTION
    );
  });
});

describe("the pull model", () => {
  const opts = { pixelUnit: 1, held: null };
  const metric = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y },
    });
  const smart = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.OTHER,
      source: { x: 0, y },
    });

  it("gives a heavier candidate the stronger pull at equal distance", () => {
    const cursor = { x: 0, y: 52 };
    expect(candidatePull(metric(50), cursor, opts)).to.be.greaterThan(
      candidatePull(smart(50), cursor, opts)
    );
  });

  it("lets a near light candidate beat a far heavy one", () => {
    const result = resolveSnap([metric(40), smart(50)], { x: 0, y: 50.5 }, opts);
    expect(result.held[0].kind).to.equal(KIND.OTHER);
  });

  it("returns the cursor unchanged when nothing is in reach", () => {
    const result = resolveSnap([metric(0)], { x: 0, y: 500 }, opts);
    expect(result.freedom).to.equal("free");
    expect(result.held).to.have.length(0);
    expect(result.position.y).to.equal(500);
  });

  it("projects onto one line and reports one degree of freedom", () => {
    const result = resolveSnap([metric(50)], { x: 20, y: 52 }, opts);
    expect(result.freedom).to.equal("line");
    expect(result.position.x).to.equal(20);
    expect(result.position.y).to.be.closeTo(50, 1e-9);
  });

  it("holds the crossing of two lines already in reach", () => {
    const vertical = makeLineCandidate({
      x: 30,
      y: 0,
      angle: 90,
      kind: KIND.OTHER,
      source: { x: 30, y: 0 },
    });
    const result = resolveSnap([metric(50), vertical], { x: 32, y: 52 }, opts);
    expect(result.freedom).to.equal("point");
    expect(result.held).to.have.length(2);
    expect(result.position.x).to.be.closeTo(30, 1e-9);
    expect(result.position.y).to.be.closeTo(50, 1e-9);
  });

  it("is a function of the cursor alone, apart from the declared hold bonus", () => {
    const cursor = { x: 20, y: 53 };
    const a = resolveSnap([metric(50)], cursor, opts);
    const b = resolveSnap([metric(50)], cursor, opts);
    expect(a.position).to.deep.equal(b.position);
    const withHold = resolveSnap([metric(50)], cursor, {
      pixelUnit: 1,
      held: metric(50),
    });
    expect(
      candidatePull(metric(50), cursor, { pixelUnit: 1, held: metric(50) })
    ).to.be.closeTo(
      candidatePull(metric(50), cursor, opts) * SNAP_PARAMETERS.holdBonus,
      1e-12
    );
    expect(withHold.freedom).to.equal("line");
  });

  it("lets one kind reach further than another without changing who wins ties", () => {
    const before = SNAP_PARAMETERS.reaches[KIND.ORTHOGONAL];
    try {
      expect(resolveSnap([metric(50)], { x: 0, y: 70 }, opts).freedom).to.equal("free");
      SNAP_PARAMETERS.reaches[KIND.ORTHOGONAL] = 3;
      expect(resolveSnap([metric(50)], { x: 0, y: 70 }, opts).freedom).to.equal("line");
      expect(resolveSnap([smart(50)], { x: 0, y: 70 }, opts).freedom).to.equal("free");
      const cursor = { x: 0, y: 52 };
      expect(candidatePull(metric(50), cursor, opts)).to.be.greaterThan(
        candidatePull(smart(50), cursor, opts)
      );
    } finally {
      SNAP_PARAMETERS.reaches[KIND.ORTHOGONAL] = before;
    }
  });

  it("collapses duplicate candidates at one position to one held entry", () => {
    const result = resolveSnap([metric(50), metric(50)], { x: 0, y: 51 }, opts);
    expect(result.held).to.have.length(1);
  });

  it("measures reach in pixels, so a zoomed-out view reaches further in glyph units", () => {
    const far = { x: 0, y: 70 };
    expect(
      resolveSnap([metric(50)], far, { pixelUnit: 1, held: null }).freedom
    ).to.equal("free");
    expect(
      resolveSnap([metric(50)], far, { pixelUnit: 4, held: null }).freedom
    ).to.equal("line");
  });

  it("stays on the constraint and snaps to where a candidate crosses it", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 90,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y: 0 },
    });
    const result = resolveSnap([metric(50)], { x: 4, y: 52 }, { ...opts, constraint });
    expect(result.freedom).to.equal("point");
    expect(result.position.x).to.be.closeTo(0, 1e-9);
    expect(result.position.y).to.be.closeTo(50, 1e-9);
  });

  it("never leaves the constraint, even where nothing is in reach", () => {
    const constraint = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 90,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y: 0 },
    });
    const result = resolveSnap([metric(50)], { x: 4, y: 300 }, { ...opts, constraint });
    expect(result.position.x).to.be.closeTo(0, 1e-9);
    expect(result.position.y).to.be.closeTo(300, 1e-9);
  });

  it("moves the point no faster than the cursor, away from the snap itself", () => {
    const line = metric(50);
    let held = null;
    let previous = null;
    let worstExtra = 0;
    let jumps = 0;
    for (let i = 0; i <= 2000; i++) {
      const cursor = { x: 0, y: 20 + i * 0.05 };
      const result = resolveSnap([line], cursor, { ...opts, held });
      held = result.held[0] || null;
      if (previous !== null) {
        const step = Math.abs(result.position.y - previous);
        if (step > 0.05 + 1e-9) {
          jumps++;
          worstExtra = Math.max(worstExtra, step - 0.05);
        }
      }
      previous = result.position.y;
    }
    expect(jumps).to.equal(2);
    expect(worstExtra).to.be.lessThan(SNAP_PARAMETERS.reachPixels);
  });
});

describe("multi-point resolution", () => {
  const opts = { pixelUnit: 1, held: null };
  const metric = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y },
    });

  it("lets a point other than the one under the cursor take the snap", () => {
    const points = [
      { x: 0, y: 20 },
      { x: 0, y: 51 },
    ];
    const result = resolveSnapForPoints(
      () => [metric(50)],
      points,
      { x: 0, y: 20 },
      opts
    );
    expect(result.pointIndex).to.equal(1);
    expect(result.delta.y).to.be.closeTo(-1, 1e-9);
  });

  it("moves every point by one delta, so the shape is not deformed", () => {
    const points = [
      { x: 0, y: 20 },
      { x: 0, y: 51 },
    ];
    const result = resolveSnapForPoints(
      () => [metric(50)],
      points,
      { x: 0, y: 20 },
      opts
    );
    const moved = points.map((p) => ({
      x: p.x + result.delta.x,
      y: p.y + result.delta.y,
    }));
    expect(moved[1].y - moved[0].y).to.be.closeTo(points[1].y - points[0].y, 1e-9);
  });

  it("prefers the point under the cursor when two alignments are equally close", () => {
    const points = [
      { x: 0, y: 51 },
      { x: 0, y: 301 },
    ];
    const result = resolveSnapForPoints(
      () => [metric(50), metric(300)],
      points,
      { x: 0, y: 51 },
      opts
    );
    expect(result.pointIndex).to.equal(0);
  });

  it("still lets a much closer alignment elsewhere win", () => {
    const points = [
      { x: 0, y: 59 },
      { x: 0, y: 300.1 },
    ];
    const result = resolveSnapForPoints(
      () => [metric(50), metric(300)],
      points,
      { x: 0, y: 59 },
      opts
    );
    expect(result.pointIndex).to.equal(1);
  });

  it("asks every point at a balance of zero, and only the anchor at one", () => {
    const points = [
      { x: 0, y: 20 },
      { x: 0, y: 51 },
    ];
    const cursor = { x: 0, y: 20 };
    const before = SNAP_PARAMETERS.pointerWeight;
    try {
      SNAP_PARAMETERS.pointerWeight = 0;
      expect(
        resolveSnapForPoints(() => [metric(50)], points, cursor, opts).pointIndex
      ).to.equal(1);
      SNAP_PARAMETERS.pointerWeight = 1;
      const anchorOnly = resolveSnapForPoints(() => [metric(50)], points, cursor, opts);
      expect(anchorOnly.pointIndex).to.equal(-1);
    } finally {
      SNAP_PARAMETERS.pointerWeight = before;
    }
  });

  it("returns a zero delta where no point wins", () => {
    const result = resolveSnapForPoints(
      () => [metric(50)],
      [{ x: 0, y: 400 }],
      { x: 0, y: 400 },
      opts
    );
    expect(result.delta).to.deep.equal({ x: 0, y: 0 });
    expect(result.held).to.have.length(0);
  });

  it("gives the hold bonus only where the same point holds the same candidate", () => {
    const points = [
      { x: 0, y: 55 },
      { x: 0, y: 52 },
    ];
    const held = { pointIndex: 0, candidate: metric(50) };
    const result = resolveSnapForPoints(
      () => [metric(50)],
      points,
      { x: 0, y: 55 },
      {
        ...opts,
        held,
      }
    );
    expect(result.pointIndex).to.be.oneOf([0, 1]);
    const again = resolveSnapForPoints(
      () => [metric(50)],
      points,
      { x: 0, y: 55 },
      {
        ...opts,
        held: { pointIndex: result.pointIndex, candidate: result.held[0] },
      }
    );
    expect(again.pointIndex).to.equal(result.pointIndex);
  });
});

describe("candidate generation", () => {
  const opts = { pixelUnit: 1 };
  afterEach(() => resetSnapParameters());

  it("makes one line per metric, and a band ranks lowest", () => {
    const scene = {
      metrics: [
        { name: "xHeight", value: 500, kind: "metric" },
        { name: "overshoot", value: 510, kind: "band" },
      ],
      guides: [],
      points: [],
      segments: [],
    };
    const found = collectCandidates(scene, { x: 0, y: 505 }, opts);
    expect(found.map((c) => c.kind)).to.have.members([KIND.ORTHOGONAL, KIND.OTHER]);
  });

  it("ranks a right-angle guide above a slanted one", () => {
    SNAP_PARAMETERS.diagonalsEnabled = 1;
    const scene = {
      metrics: [],
      guides: [
        { x: 10, y: 0, angle: 90 },
        { x: 10, y: 0, angle: 30 },
      ],
      points: [],
      segments: [],
    };
    const kinds = collectCandidates(scene, { x: 10, y: 0 }, opts).map((c) => c.kind);
    expect(kinds).to.include(KIND.ORTHOGONAL);
    expect(kinds).to.include(KIND.DIAGONAL);
  });

  it("gives an on-curve point a direct target and two alignment rays", () => {
    const scene = { metrics: [], guides: [], points: [{ x: 40, y: 60 }], segments: [] };
    const found = collectCandidates(scene, { x: 41, y: 61 }, opts);
    expect(found.map((c) => c.type)).to.have.members(["point", "line", "line"]);
    expect(found.every((c) => c.kind === KIND.ORTHOGONAL)).to.equal(true);
  });

  it("drops targets outside both alignment strips", () => {
    const far = 500;
    const scene = {
      metrics: [],
      guides: [],
      points: [{ x: far, y: far }],
      segments: [],
    };
    expect(collectCandidates(scene, { x: 0, y: 0 }, opts)).to.have.length(0);
  });

  it("drops a horizontal target beyond reach while keeping alignments on both sides", () => {
    const scene = {
      metrics: [],
      guides: [],
      points: [
        { x: 0, y: 103 },
        { x: 0, y: 180 },
        { x: 0, y: 97 },
      ],
      segments: [],
    };
    const horizontals = collectCandidates(scene, { x: 0, y: 100 }, opts).filter(
      (c) => Math.abs(c.dy) < 1e-9
    );
    expect(horizontals).to.have.length(2);
    expect(horizontals.map((c) => c.y).sort((a, b) => a - b)).to.deep.equal([97, 103]);
  });

  it("keeps every metric within reach", () => {
    const scene = {
      metrics: [
        { name: "baseline", value: 15, kind: "metric" },
        { name: "xHeight", value: 20, kind: "metric" },
        { name: "capHeight", value: 25, kind: "metric" },
      ],
      guides: [],
      points: [],
      segments: [],
    };
    expect(collectCandidates(scene, { x: 0, y: 21 }, opts)).to.have.length(3);
  });

  it("extends a straight segment and a curve end tangent along their own angle", () => {
    SNAP_PARAMETERS.diagonalsEnabled = 1;
    const scene = {
      metrics: [],
      guides: [],
      points: [],
      segments: [
        { type: "line", x: 0, y: 0, angle: 0 },
        { type: "tangent", x: 0, y: 0, angle: 30 },
      ],
    };
    const kinds = collectCandidates(scene, { x: 0, y: 0 }, opts).map((c) => c.kind);
    expect(kinds).to.deep.equal([KIND.ORTHOGONAL, KIND.DIAGONAL]);
  });

  it("keeps distinct alignments in a dense group", () => {
    const points = [];
    for (let i = 0; i < 500; i++) {
      points.push({ x: 100, y: i / 100 });
    }
    const scene = { metrics: [], guides: [], points, segments: [] };
    expect(collectCandidates(scene, { x: 0, y: 0 }, opts)).to.have.length(500);
  });
});

describe("the grid rounds what is left", () => {
  const round = (v) => Math.round(v);

  it("rounds both axes when free", () => {
    const out = roundSnapped(
      { position: { x: 10.4, y: 20.6 }, held: [], freedom: "free" },
      round
    );
    expect(out).to.deep.equal({ x: 10, y: 21 });
  });

  it("rounds along a horizontal line and leaves the line's own coordinate alone", () => {
    const line = makeLineCandidate({
      x: 0,
      y: 50.5,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y: 50.5 },
    });
    const out = roundSnapped(
      { position: { x: 10.4, y: 50.5 }, held: [line], freedom: "line" },
      round
    );
    expect(out.x).to.equal(10);
    expect(out.y).to.equal(50.5);
  });

  it("rounds nothing at a crossing", () => {
    const out = roundSnapped(
      { position: { x: 10.4, y: 20.6 }, held: [], freedom: "point" },
      round
    );
    expect(out).to.deep.equal({ x: 10.4, y: 20.6 });
  });

  it("rounds along a slant, so the point stays on the line before emission", () => {
    const line = makeLineCandidate({
      x: 0,
      y: 0,
      angle: 45,
      kind: KIND.DIAGONAL,
      source: { x: 0, y: 0 },
    });
    const out = roundSnapped(
      { position: { x: 7.1, y: 7.1 }, held: [line], freedom: "line" },
      round
    );
    expect(out.x).to.be.closeTo(out.y, 1e-9);
  });
});

describe("a chosen guide is not given up lightly", () => {
  const opts = { pixelUnit: 1, held: null };
  const metric = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y },
    });
  const smart = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.OTHER,
      source: { x: 0, y },
    });

  it("keeps a held candidate that the culls dropped from the list", () => {
    const held = metric(50);
    const result = resolveSnap([], { x: 5000, y: 50.2 }, { ...opts, held });
    expect(result.freedom).to.equal("line");
    expect(result.position.y).to.be.closeTo(50, 1e-9);
  });

  it("reports a rival as a suggestion rather than handing it the snap", () => {
    const held = smart(50);
    const result = resolveSnap(
      [smart(50), metric(51)],
      { x: 0, y: 50.9 },
      {
        ...opts,
        held,
      }
    );
    expect(result.held[0].kind).to.equal(KIND.OTHER);
    expect(result.suggestion.kind).to.equal(KIND.ORTHOGONAL);
  });

  it("keeps the held guide while the designer slides along it", () => {
    const held = smart(50);
    const candidates = [smart(50), metric(51)];
    let overrule = null;
    let result;
    for (let i = 0; i < 20; i++) {
      result = resolveSnap(
        candidates,
        { x: i * 10, y: 50 },
        { ...opts, held, overrule }
      );
      overrule = result.overrule;
    }
    expect(result.held[0].kind).to.equal(KIND.OTHER);
    expect(result.suggestion.kind).to.equal(KIND.ORTHOGONAL);
  });

  it("hands the snap over once the designer moves away for a run of frames", () => {
    const held = smart(50);
    const candidates = [smart(50), metric(51)];
    let overrule = null;
    let result;
    for (let i = 0; i <= SNAP_PARAMETERS.overruleFrames; i++) {
      result = resolveSnap(
        candidates,
        { x: 0, y: 50 + i * 0.15 },
        { ...opts, held, overrule }
      );
      overrule = result.overrule;
    }
    expect(result.held[0].kind).to.equal(KIND.ORTHOGONAL);
    expect(result.suggestion).to.equal(null);
  });

  it("forgets the run when the designer comes back to the held guide", () => {
    const held = smart(50);
    const candidates = [smart(50), metric(51)];
    let overrule = null;
    for (let i = 1; i <= 2; i++) {
      overrule = resolveSnap(
        candidates,
        { x: 0, y: 50 + i * 0.15 },
        { ...opts, held, overrule }
      ).overrule;
    }
    expect(overrule.count).to.equal(1);
    const back = resolveSnap(candidates, { x: 0, y: 50 }, { ...opts, held, overrule });
    expect(back.overrule.count).to.equal(0);
    expect(back.held[0].kind).to.equal(KIND.OTHER);
  });

  it("still releases entirely when the held candidate falls below the floor", () => {
    const held = metric(50);
    const result = resolveSnap([], { x: 0, y: 200 }, { ...opts, held });
    expect(result.freedom).to.equal("free");
    expect(result.held).to.have.length(0);
  });
});

describe("travelling past a guide, and breaking free of one", () => {
  const opts = { pixelUnit: 1, held: null };
  const metric = (y) =>
    makeLineCandidate({
      x: 0,
      y,
      angle: 0,
      kind: KIND.ORTHOGONAL,
      source: { x: 0, y },
    });

  const fast = SNAP_PARAMETERS.acquireSpeedPixels + 1;
  const flick = SNAP_PARAMETERS.escapeSpeedPixels + 1;

  it("takes no new snap while the pointer is travelling", () => {
    const cursor = { x: 0, y: 50.5 };
    expect(resolveSnap([metric(50)], cursor, opts).freedom).to.equal("line");
    expect(
      resolveSnap([metric(50)], cursor, { ...opts, speed: fast }).freedom
    ).to.equal("free");
  });

  it("keeps a snap it already holds while travelling", () => {
    const held = metric(50);
    const result = resolveSnap(
      [metric(50)],
      { x: 900, y: 50.2 },
      {
        ...opts,
        held,
        speed: fast,
      }
    );
    expect(result.freedom).to.equal("line");
  });

  it("will not break free on speed alone, without settling first", () => {
    const held = metric(50);
    const overrule = { candidate: null, count: 0, heldDistance: 0 };
    const result = resolveSnap(
      [metric(50)],
      { x: 0, y: 50.4 },
      {
        ...opts,
        held,
        speed: flick,
        overrule,
        escape: { armed: false, refused: null },
      }
    );
    expect(result.freedom).to.equal("line");
  });

  it("breaks free when the designer settles and then leaves fast", () => {
    const held = metric(50);
    const candidates = [metric(50)];
    const settled = resolveSnap(
      candidates,
      { x: 0, y: 50 },
      { ...opts, held, speed: 5 }
    );
    expect(settled.escape.armed).to.equal(true);
    const freed = resolveSnap(
      candidates,
      { x: 0, y: 50.6 },
      {
        ...opts,
        held,
        speed: flick,
        overrule: settled.overrule,
        escape: settled.escape,
      }
    );
    expect(freed.freedom).to.equal("free");
    expect(freed.escaped.kind).to.equal(KIND.ORTHOGONAL);
  });

  it("refuses the escaped guide until the cursor has left its reach", () => {
    const escaped = metric(50);
    const candidates = [metric(50)];
    const escape = { armed: false, refused: escaped };
    const inside = resolveSnap(candidates, { x: 0, y: 50.5 }, { ...opts, escape });
    expect(inside.freedom).to.equal("free");
    expect(inside.escape.refused).to.not.equal(null);
    const outside = resolveSnap(candidates, { x: 0, y: 200 }, { ...opts, escape });
    expect(outside.escape.refused).to.equal(null);
  });
});

describe("a weightless kind is offered but never wins", () => {
  afterEach(() => resetSnapParameters());

  const scene = (kind) => ({
    metrics: [],
    guides: [],
    segments: [],
    points: [{ x: 100, y: 100, kind }],
  });
  const cursor = { x: 101, y: 101 };
  const options = { pixelUnit: 1, held: null };

  it("collects the own-generated rays like any other point's", () => {
    const candidates = collectCandidates(scene(KIND.OWN_GENERATED), cursor, {
      pixelUnit: 1,
    });
    const own = candidates.filter((c) => c.kind === KIND.OWN_GENERATED);
    expect(own.map((c) => c.type)).to.have.members(["point", "line", "line"]);
  });

  it("gives them no pull, so the resolver holds nothing", () => {
    const candidates = collectCandidates(scene(KIND.OWN_GENERATED), cursor, {
      pixelUnit: 1,
    });
    for (const candidate of candidates) {
      expect(candidatePull(candidate, cursor, options)).to.equal(0);
    }
    expect(resolveSnap(candidates, cursor, options).held).to.deep.equal([]);
  });

  it("does not let them form an intersection either", () => {
    const horizontal = makeLineCandidate({
      x: 0,
      y: 100,
      angle: 0,
      kind: KIND.OWN_GENERATED,
    });
    const vertical = makeLineCandidate({
      x: 100,
      y: 0,
      angle: 90,
      kind: KIND.ORTHOGONAL,
    });
    expect(crossLines(horizontal, vertical)).to.equal(null);
  });

  it("snaps to them once the designer gives them a weight", () => {
    SNAP_PARAMETERS.weights[KIND.OWN_GENERATED] = 0.5;
    const candidates = collectCandidates(scene(KIND.OWN_GENERATED), cursor, {
      pixelUnit: 1,
    });
    expect(resolveSnap(candidates, cursor, options).held.length).to.be.above(0);
  });
});

describe("rays are chosen per kind", () => {
  afterEach(() => resetSnapParameters());

  it("does not let a nearer kind hide a further one", () => {
    SNAP_PARAMETERS.offCurveSources = 1;
    const candidates = collectCandidates(
      {
        metrics: [],
        guides: [],
        segments: [],
        points: [
          { x: 100, y: 101 },
          { x: 100, y: 140, offCurve: true },
        ],
      },
      { x: 100, y: 100 },
      { pixelUnit: 1 }
    );
    expect(candidates.some((c) => c.kind === KIND.OFF_CURVE)).to.equal(true);
    expect(candidates.some((c) => c.kind === KIND.ORTHOGONAL)).to.equal(true);
  });
});

describe("one direction, one weight", () => {
  afterEach(() => resetSnapParameters());

  const cursor = { x: 0, y: 52 };
  const line = (kind) =>
    makeLineCandidate({ x: 0, y: 50, angle: 0, kind, source: { x: 0, y: 50 } });

  it("pulls a metric, a guide and a smart ray alike, because they run the same way", () => {
    const scene = {
      metrics: [{ name: "xHeight", value: 50, kind: "metric" }],
      guides: [{ x: 0, y: 50, angle: 0 }],
      points: [{ x: 0, y: 50 }],
      segments: [],
    };
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    const horizontals = found.filter((c) => Math.abs(c.dy) < 1e-9);
    expect(horizontals).to.have.length(1);
    expect(horizontals[0].references).to.have.length(3);
    for (const candidate of horizontals) {
      expect(candidate.kind).to.equal(KIND.ORTHOGONAL);
    }
  });

  it("keeps the drawing's guide-or-smart distinction off the kind", () => {
    const scene = {
      metrics: [{ name: "xHeight", value: 50, kind: "metric" }],
      guides: [],
      points: [{ x: 0, y: 50 }],
      segments: [],
    };
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found.some((c) => c.permanent)).to.equal(true);
    expect(found.some((c) => !c.permanent)).to.equal(true);
  });
});

describe("diagonals are off until asked for", () => {
  afterEach(() => resetSnapParameters());

  const scene = {
    metrics: [],
    guides: [{ x: 0, y: 0, angle: 30 }],
    points: [{ x: 0, y: 2 }],
    segments: [{ type: "line", x: 0, y: 0, angle: 40 }],
  };
  const cursor = { x: 0, y: 0 };

  it("offers no slanted candidate by default", () => {
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found.some((c) => c.kind === KIND.DIAGONAL)).to.equal(false);
    expect(found.some((c) => c.kind === KIND.ORTHOGONAL)).to.equal(true);
  });

  it("offers them once the switch is on", () => {
    SNAP_PARAMETERS.diagonalsEnabled = 1;
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found.some((c) => c.kind === KIND.DIAGONAL)).to.equal(true);
  });

  it("offers nothing but them while the key is held, switch or no switch", () => {
    for (const enabled of [0, 1]) {
      SNAP_PARAMETERS.diagonalsEnabled = enabled;
      const found = collectCandidates(scene, cursor, {
        pixelUnit: 1,
        only: "diagonal",
      });
      expect(found.length).to.be.above(0);
      expect(found.every((c) => c.kind === KIND.DIAGONAL)).to.equal(true);
    }
  });
});

describe("off-curve points as sources", () => {
  afterEach(() => resetSnapParameters());

  const scene = {
    metrics: [],
    guides: [],
    segments: [],
    points: [{ x: 100, y: 100, offCurve: true }],
  };
  const cursor = { x: 101, y: 101 };

  it("casts no ray while the switch is off", () => {
    expect(collectCandidates(scene, cursor, { pixelUnit: 1 })).to.have.length(0);
  });

  it("casts the ordinary pair once it is on, under its own kind", () => {
    SNAP_PARAMETERS.offCurveSources = 1;
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found).to.have.length(2);
    expect(found.every((c) => c.kind === KIND.OFF_CURVE)).to.equal(true);
  });

  it("answers to its own weight", () => {
    SNAP_PARAMETERS.offCurveSources = 1;
    SNAP_PARAMETERS.weights[KIND.OFF_CURVE] = 0;
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(
      resolveSnap(found, cursor, { pixelUnit: 1, held: null }).held
    ).to.have.length(0);
    SNAP_PARAMETERS.weights[KIND.OFF_CURVE] = 0.9;
    expect(
      resolveSnap(found, cursor, { pixelUnit: 1, held: null }).held.length
    ).to.be.above(0);
  });
});

describe("nearby sources share the same collection rule", () => {
  it("keeps a second alignment without a contour-specific exemption", () => {
    const scene = {
      metrics: [],
      guides: [],
      segments: [],
      points: [
        { x: 0, y: 103 },
        { x: 0, y: 108 },
      ],
    };
    const horizontals = collectCandidates(scene, { x: 0, y: 100 }, { pixelUnit: 1 })
      .filter((c) => Math.abs(c.dy) < 1e-9)
      .map((c) => c.y)
      .sort((a, b) => a - b);
    expect(horizontals).to.deep.equal([103, 108]);
  });
});

describe("a curve projected past its own end", () => {
  afterEach(() => resetSnapParameters());

  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 55 },
    { x: 45, y: 100 },
    { x: 100, y: 100 },
  ];
  const curve = () => makeCurveCandidate({ points, kind: KIND.CURVATURE });

  it("carries the curve's own bend past the end, not its tangent", () => {
    const candidate = curve();
    const foot = projectOntoCurve(candidate, { x: 160, y: 90 });
    expect(foot.t).to.be.above(1);
    expect(foot.y).to.be.below(100 - 1);
  });

  it("measures distance to that projection", () => {
    const candidate = curve();
    const foot = projectOntoCurve(candidate, { x: 160, y: 90 });
    expect(distanceToCandidate(candidate, { x: 160, y: 90 })).to.be.closeTo(
      Math.hypot(160 - foot.x, 90 - foot.y),
      1e-6
    );
  });

  it("projects past the start as well as past the end", () => {
    const candidate = curve();
    expect(projectOntoCurve(candidate, { x: -8, y: -30 }).t).to.be.below(0);
  });

  it("offers nothing on the drawn curve itself, which is not a projection", () => {
    const candidate = curve();
    const middle = projectOntoCurve(candidate, { x: 30, y: 70 });
    expect(middle.t <= 1e-6 || middle.t >= 1 - 1e-6).to.equal(true);
  });

  it("takes one degree of freedom, like a line does", () => {
    SNAP_PARAMETERS.curvatureEnabled = 1;
    const candidate = curve();
    const foot = projectOntoCurve(candidate, { x: 160, y: 90 });
    const result = resolveSnap(
      [candidate],
      { x: foot.x, y: foot.y + 1 },
      {
        pixelUnit: 1,
        held: null,
      }
    );
    expect(result.freedom).to.equal("line");
    expect(result.position.x).to.be.closeTo(foot.x, 1);
  });

  it("rounds along the curve, so the snap is not thrown off it", () => {
    const candidate = curve();
    const foot = projectOntoCurve(candidate, { x: 160, y: 90 });
    const rounded = roundSnapped(
      { position: foot, held: [candidate], freedom: "line" },
      (v) => Math.round(v)
    );
    expect(distanceToCandidate(candidate, rounded)).to.be.below(0.5);
  });
});

describe("curvature candidates answer to their own switch", () => {
  afterEach(() => resetSnapParameters());

  const scene = {
    metrics: [{ name: "xHeight", value: 0, kind: "metric" }],
    guides: [],
    points: [],
    segments: [],
    curves: [
      {
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 55 },
          { x: 45, y: 100 },
          { x: 100, y: 100 },
        ],
      },
    ],
  };
  const cursor = { x: 100, y: 100 };

  it("collects none by default", () => {
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found.some((c) => c.kind === KIND.CURVATURE)).to.equal(false);
  });

  it("collects them once the switch is on", () => {
    SNAP_PARAMETERS.curvatureEnabled = 1;
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    expect(found.some((c) => c.kind === KIND.CURVATURE)).to.equal(true);
  });

  it("offers nothing but them while the key is held, switch or no switch", () => {
    for (const enabled of [0, 1]) {
      SNAP_PARAMETERS.curvatureEnabled = enabled;
      const found = collectCandidates(scene, cursor, {
        pixelUnit: 1,
        only: "curvature",
      });
      expect(found.length).to.be.above(0);
      expect(found.every((c) => c.kind === KIND.CURVATURE)).to.equal(true);
    }
  });

  it("never forms a crossing, because it is not a line", () => {
    SNAP_PARAMETERS.curvatureEnabled = 1;
    const found = collectCandidates(scene, cursor, { pixelUnit: 1 });
    const projection = found.find((c) => c.kind === KIND.CURVATURE);
    const metric = found.find((c) => c.type === "line");
    expect(crossLines(projection, metric)).to.equal(null);
  });
});

describe("drag modes that suppress snapping", () => {
  const none = {};
  it("suppresses under Alt and every mode that states its own geometry", () => {
    expect(dragSuppressesSnapping({ altKey: true }, none)).to.equal(true);
    for (const mode of [
      "tangentEdgePointMode",
      "tensionAwareMode",
      "powerTensionAwareMode",
      "independentEdgePointMode",
      "pointSlideMode",
    ]) {
      expect(dragSuppressesSnapping({}, { [mode]: true }), mode).to.equal(true);
    }
  });

  it("lets a plain drag snap, and D and S only under their switch", () => {
    expect(dragSuppressesSnapping({}, none)).to.equal(false);
    expect(dragSuppressesSnapping({}, { fixedEdgePointMode: true }, false)).to.equal(
      true
    );
    expect(
      dragSuppressesSnapping({}, { fixedEdgePointCompressMode: true }, true)
    ).to.equal(false);
  });
});

describe("the snap policy of a modified drag", () => {
  afterEach(() => resetSnapParameters());

  it("lets an Alt drag of corner points snap", () => {
    expect(dragSnapPolicy({ altKey: true }, {}, { cornersOnly: true })).to.deep.equal({
      suppressed: false,
      only: undefined,
    });
    expect(
      dragSnapPolicy({ altKey: true }, {}, { cornersOnly: false }).suppressed
    ).to.equal(true);
  });

  it("gives each modifier its own switch", () => {
    SNAP_PARAMETERS.snapDuringAlt = 1;
    expect(dragSnapPolicy({ altKey: true }, {})).to.deep.equal({
      suppressed: false,
      only: undefined,
    });
    SNAP_PARAMETERS.snapDuringPointSlide = 1;
    expect(dragSnapPolicy({}, { pointSlideMode: true }).suppressed).to.equal(false);
    expect(dragSnapPolicy({}, { tangentEdgePointMode: true }).suppressed).to.equal(
      true
    );
  });

  it("offers only guides when asked for guides", () => {
    const found = collectCandidates(
      { metrics: [{ value: 10 }], guides: [{ x: 0, y: 20, angle: 0 }] },
      { x: 0, y: 19 },
      { pixelUnit: 1, only: "guides" }
    );
    expect(found).to.have.length(1);
    expect(found[0].y).to.equal(20);
  });
});

describe("the release floor reads distance, not weight", () => {
  beforeEach(() => resetSnapParameters());
  afterEach(() => resetSnapParameters());

  const scene = {
    metrics: [],
    guides: [],
    points: [],
    segments: [{ type: "line", x: 0, y: 0, angle: 45 }],
  };

  it("lets a held-key diagonal snap when the cursor is on it", () => {
    const cursor = { x: 51, y: 49 };
    const candidates = collectCandidates(scene, cursor, {
      pixelUnit: 1,
      only: "diagonal",
    });
    const result = resolveSnap(candidates, cursor, { pixelUnit: 1 });
    expect(result.held.map((c) => c.kind)).to.deep.equal([KIND.DIAGONAL]);
    expect(result.position.x).to.be.closeTo(result.position.y, 1e-9);
  });

  it("still never snaps a weightless kind", () => {
    const line = makeLineCandidate({ x: 0, y: 0, angle: 0, kind: KIND.OWN_GENERATED });
    const result = resolveSnap([line], { x: 5, y: 0 }, { pixelUnit: 1 });
    expect(result.held).to.have.length(0);
  });
});
