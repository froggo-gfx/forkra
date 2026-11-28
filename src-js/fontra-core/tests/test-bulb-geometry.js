import { Bezier } from "bezier-js";
import { expect } from "chai";
import { bulbEntry, buildBulb, makeBulbBall } from "../src/bulb-geometry.js";
import { bulbEndCurvature } from "../src/bulb-harmonization.js";
import { cubicPointAt, splitCubicAt } from "../src/offset-contour.js";
import { generateFromRibbon } from "../src/ribbon-generator.js";
import { normalizeRibbonData } from "../src/ribbon-model.js";
import reportedS from "./data/bulb-S.json" with { type: "json" };

function specimen({ cap = {}, start = false, mirror = false, single = true } = {}) {
  let points = [
    { x: 0, y: 200 },
    { x: 300, y: 200, type: "cubic" },
    { x: 360, y: 100, type: "cubic" },
    { x: 340, y: 0 },
  ];
  if (start) points.reverse();
  const side = start !== mirror ? "left" : "right";
  const inner = side === "left" ? "right" : "left";
  return {
    contours: [
      {
        id: 1,
        defaultWidth: 80,
        singleSided: single ? inner : null,
        points: points.map((p, i) => ({
          ...p,
          id: i + 2,
          x: mirror ? -p.x : p.x,
          ...(i === (start ? 0 : 3)
            ? { capStyle: "drop", capBallSide: side, capBallEasing: 0.5, ...cap }
            : {}),
        })),
      },
    ],
  };
}
function bulb(result) {
  const points = result.contours[0].points,
    map = result.provenance[0].pointMap;
  const roles = ["entry", "bottom", "side", "apex", "neck", "inner-wall"];
  const indices = roles.map((role) =>
    map.findIndex((p) => p?.bulbRole === role && p.bulbSlot === "onCurve")
  );
  expect(indices.every((i) => i >= 0)).to.equal(true);
  const direction = (indices[0] + 3) % points.length === indices[1] ? 1 : -1;
  const at = (j) =>
    points[(indices[0] + direction * j + 3 * points.length) % points.length];
  return {
    points,
    map,
    indices,
    origin: map[indices[0]],
    run: Array.from({ length: 22 }, (_, i) => at(i - 3)),
  };
}
// Compares the drawn curves: refitting changes parameter speed without moving the outline.
function curveMovement(a, b) {
  const samples = (points) => {
    const curve = new Bezier(points);
    return Array.from({ length: 41 }, (_, i) => curve.get(i / 40));
  };
  const departure = (points, reference) =>
    Math.max(
      ...points.map((p) => {
        let distance = Infinity;
        for (let i = 1; i < reference.length; i++) {
          const a = reference[i - 1],
            b = reference[i];
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
            )
          );
          distance = Math.min(
            distance,
            Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
          );
        }
        return distance;
      })
    );
  const sampleRun = (run) => {
    const result = [];
    for (let i = 0; i + 3 < run.length; i += 3)
      result.push(...samples(run.slice(i, i + 4)));
    return result;
  };
  const p = sampleRun(a),
    q = sampleRun(b);
  return Math.max(departure(p, q), departure(q, p));
}
const cubic = (coordinates) =>
  coordinates.map(([x, y], i) => ({
    x,
    y,
    ...(i === 1 || i === 2 ? { type: "cubic" } : {}),
  }));
const DRAWN = {
  Q: {
    wall: cubic([
      [24, 477],
      [141, 477],
      [223, 417],
      [186, 233],
    ]),
    inner: cubic([
      [127, 245],
      [159, 400],
      [107, 438],
      [24, 438],
    ]),
  },
  R: {
    wall: cubic([
      [24, 477],
      [141, 477],
      [223, 417],
      [146, 281],
    ]),
    inner: cubic([
      [94, 311],
      [155, 417],
      [91, 438],
      [24, 438],
    ]),
  },
  S: {
    wall: cubic([
      [24, 477],
      [141, 477],
      [223, 417],
      [204, 284],
    ]),
    inner: cubic([
      [145, 292],
      [161, 402],
      [99, 438],
      [24, 438],
    ]),
  },
};
const drawn = (name, easing, extra = {}) =>
  buildBulb({ ...DRAWN[name], radius: 51, shape: 0, easing, ...extra });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const samples = (curve, n = 60) =>
  Array.from({ length: n + 1 }, (_, i) => cubicPointAt(curve, i / n));
// Dense scan then refine; bezier-js projection is only good to about 0.1.
function project(curve, p) {
  let best = 0;
  for (let i = 1; i <= 2000; i++)
    if (
      distance(p, cubicPointAt(curve, i / 2000)) <
      distance(p, cubicPointAt(curve, best))
    )
      best = i / 2000;
  let lo = Math.max(0, best - 1 / 2000),
    hi = Math.min(1, best + 1 / 2000);
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3,
      m2 = hi - (hi - lo) / 3;
    if (distance(p, cubicPointAt(curve, m1)) < distance(p, cubicPointAt(curve, m2)))
      hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) / 2;
  return { t, d: distance(p, cubicPointAt(curve, t)) };
}
const EASINGS = Array.from({ length: 51 }, (_, i) => i / 50);

describe("bulb outline comparison", () => {
  it("ignores a changed cubic split but detects a changed outline", () => {
    const original = DRAWN.Q.inner;
    const { first, second } = splitCubicAt(original, 0.1);
    const split = [...first, ...second.slice(1)];
    expect(curveMovement(original, split)).to.be.below(0.1);
    expect(
      curveMovement(
        original,
        split.map((p) => ({ ...p, x: p.x + 20 }))
      )
    ).to.be.greaterThan(10);
  });
});

describe("bulb construction", () => {
  it("emits E, the three apexes, the neck, the inner wall point and the existing wall point", () => {
    for (const start of [false, true])
      for (const mirror of [false, true]) {
        for (const capBallEasing of [0, 0.01, 0.5, 1]) {
          const input = specimen({ start, mirror, cap: { capBallEasing } });
          const r = bulb(generateFromRibbon(input));
          expect(r.points.filter((p) => !p.type)).to.have.length(8);
          expect(r.points).to.have.length(22);
          const q = r.map[r.points.indexOf(r.run[21])];
          expect(q.bulbRole).to.equal(undefined);
          expect(q.ribbonPointId).to.equal(start ? 5 : 2);
          const plain = structuredClone(input);
          plain.contours[0].points.find((p) => p.capStyle).capStyle = "butt";
          const source = generateFromRibbon(plain);
          const qIndex = source.provenance[0].pointMap.findIndex(
            (p) =>
              p?.ribbonPointId === q.ribbonPointId &&
              p.side === q.side &&
              p.role === "onCurve"
          );
          expect(qIndex).to.be.at.least(0);
          expect(r.run[21].x).to.equal(source.contours[0].points[qIndex].x);
          expect(r.run[21].y).to.equal(source.contours[0].points[qIndex].y);
        }
      }
  });

  it("grows its preferred ball from the edgePoint, including a sheared frame", () => {
    for (const shape of [0, 0.5, 1]) {
      const ball = makeBulbBall({
        outer: { x: 10, y: 20 },
        inner: { x: -70, y: 40 },
        outerDirection: { x: 0, y: -1 },
        radius: 50,
        shape,
      });
      expect(ball.at(-Math.PI / 2).x).to.be.closeTo(10, 1e-10);
      expect(ball.at(-Math.PI / 2).y).to.be.closeTo(20, 1e-10);
      for (let i = 0; i < 20; i++) {
        const theta = (i * Math.PI) / 10,
          local = ball.localOf(ball.at(theta));
        expect(local.u).to.be.closeTo(Math.cos(theta), 1e-10);
        expect(local.v).to.be.closeTo(Math.sin(theta), 1e-10);
      }
      expect(ball.rearRadius).to.equal(50 * (1 + 1.4 * shape));
    }
  });

  it("cuts E exactly at the wall's horizontal extreme", () => {
    const wall = specimen().contours[0].points;
    const entry = bulbEntry(wall);
    expect(entry.orthogonal).to.equal(true);
    expect(entry.t).to.be.below(1);
    const source = new Bezier(wall),
      retained = new Bezier(entry.wall);
    for (let i = 0; i <= 50; i++) {
      const a = source.get((entry.t * i) / 50),
        b = retained.get(i / 50);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).to.be.below(1e-10);
    }
    const a = bulbEntry(splitCubicAt(wall, entry.t).first);
    expect(a.t).to.be.closeTo(1, 1e-9);
  });

  for (const start of [false, true])
    for (const mirror of [false, true]) {
      it(`keeps six roles and reflects the generated outline (${start}, ${mirror})`, () => {
        const { run, map } = bulb(generateFromRibbon(specimen({ start, mirror })));
        expect(
          map
            .filter((p) => p?.bulbSlot === "onCurve")
            .map((p) => p.bulbRole)
            .sort()
        ).to.deep.equal(["apex", "bottom", "entry", "inner-wall", "neck", "side"]);
        const original = bulb(generateFromRibbon(specimen())).run;
        run.forEach((p, i) => {
          expect(p.x).to.equal(mirror ? -original[i].x : original[i].x);
          expect(p.y).to.equal(original[i].y);
        });
      });
    }

  it("keeps the preferred ball anchored at the edgePoint while fitting the entry", () => {
    const wall = DRAWN.Q.wall;
    const result = drawn("Q", 0.5);
    expect(result.ball.at(-Math.PI / 2).x).to.be.closeTo(wall[3].x, 1e-10);
    expect(result.ball.at(-Math.PI / 2).y).to.be.closeTo(wall[3].y, 1e-10);
    expect(distance(result.points[0], wall[3])).to.be.greaterThan(10);
    expect(project(wall, result.points[0]).d).to.be.below(1e-6);
    expect(result.wall[3]).to.deep.equal(result.points[0]);
  });

  it("returns no field of the caller's wall points from the cache", () => {
    const flagged = (smooth) =>
      DRAWN.Q.wall.map((p, i) => (i === 0 ? { ...p, smooth } : p));
    drawn("Q", 0.5, { wall: flagged(true) });
    const result = drawn("Q", 0.5, { wall: flagged(false) });
    expect(result.wall[0]).to.not.have.property("smooth");
  });

  it("fits an entry even when the source wall has no axis extreme", () => {
    const wall = cubic([
      [304, 498],
      [475, 498],
      [536, 427],
      [585, 284],
    ]);
    const inner = cubic([
      [474, 246],
      [440, 392],
      [417, 435],
      [304, 435],
    ]);
    const r = buildBulb({ wall, inner, radius: 94.77, shape: 0, easing: 0.59 });
    expect(r.points).to.have.length(19);
    expect(
      r.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    ).to.equal(true);
    expect(project(wall, r.points[0]).d).to.be.below(1e-6);
    expect(r.points[18]).to.deep.include({ x: inner[3].x, y: inner[3].y });
    expect(r.error).to.be.below(1e-5);
  });

  it("keeps each wall's source identities when identical geometry reuses the fit", () => {
    for (const offset of [0, 100, 200, 0]) {
      const input = specimen({ single: false });
      const contour = input.contours[0];
      contour.id += offset;
      for (const point of contour.points) point.id += offset;
      const r = bulb(generateFromRibbon(input));
      const wallOrigins = r.run.slice(0, 4).map((p) => r.map[r.points.indexOf(p)]);
      for (const origin of wallOrigins) {
        expect(origin.side).to.equal("right");
        expect(origin.ribbonPointId).to.be.oneOf([2 + offset, 5 + offset]);
      }
    }
  });

  it("does not depend on the previous glyph or slider history", () => {
    const input = specimen(),
      expected = generateFromRibbon(input);
    for (const ratio of [3, 1.2, 2, 1.4])
      generateFromRibbon(specimen({ mirror: true, cap: { capBallRatio: ratio } }));
    expect(generateFromRibbon(input)).to.deep.equal(expected);
  });

  it("keeps topology and point travel stable through parameter sweeps", function () {
    this.timeout(90000);
    for (const field of ["capBallRatio", "capBallShape", "capBallEasing"]) {
      let previous;
      const steps = field === "capBallRatio" ? 300 : 100;
      for (let i = 0; i <= steps; i++) {
        const value = field === "capBallRatio" ? 1.1 + (1.9 * i) / steps : i / steps;
        const { points, run } = bulb(
          generateFromRibbon(specimen({ cap: { [field]: value } }))
        );
        expect(
          points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        ).to.equal(true);
        const shown = run.slice(6);
        if (previous) {
          expect(points.length).to.equal(previous.count);
          expect(curveMovement(shown, previous.shown), `${field}=${value}`).to.be.below(
            5
          );
        }
        previous = { count: points.length, shown };
      }
    }
  });

  it("reports an incompatible entry while preserving a diagonal straight wall", () => {
    const wall = [
      { x: 0, y: 100 },
      { x: 30, y: 70 },
      { x: 60, y: 40 },
      { x: 90, y: 10 },
    ];
    const entry = bulbEntry(wall);
    expect(entry.orthogonal).to.equal(false);
    expect(entry.wall).to.deep.equal(wall);
  });
});

function verifyTangent(points, join) {
  const p = points[join],
    a = points[join - 1],
    b = points[join + 1];
  const u = { x: p.x - a.x, y: p.y - a.y };
  const v = { x: b.x - p.x, y: b.y - p.y };
  const product = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  if (product < 1e-12) return;
  expect((u.x * v.x + u.y * v.y) / product).to.be.closeTo(1, 1e-9);
}

describe("bulb corner rounding", () => {
  for (const name of Object.keys(DRAWN)) {
    it(`keeps the ball round and the outer wall near its source (${name})`, () => {
      for (const easing of [0, 0.25, 0.5, 0.75, 1]) {
        const r = drawn(name, easing);
        for (const point of samples(r.wall))
          expect(project(DRAWN[name].wall, point).d).to.be.below(0.03 * 51);
        for (const point of [
          ...samples(r.points.slice(3, 7)),
          ...samples(r.points.slice(6, 10)),
        ]) {
          const { u, v } = r.ball.localOf(point);
          expect(Math.abs(Math.hypot(u, v) - 1) * 51).to.be.below(0.01 * 51);
        }
      }
    });

    it(`harmonizes the entry and ball without forcing curvature across the rounding (${name})`, () => {
      for (const easing of [0, 0.25, 0.5, 0.75, 1]) {
        const r = drawn(name, easing);
        const run = [...r.wall.slice(0, 3), ...r.points];
        const joined = distance(r.points[9], r.points[12]) < 1e-9;
        for (const join of [3, 6, 9, ...(joined ? [] : [12])])
          expect(
            Math.abs(
              bulbEndCurvature(run.slice(join - 3, join + 1), true) -
                bulbEndCurvature(run.slice(join, join + 4))
            ) * 51
          ).to.be.below(0.01);
      }
    });

    it(`leaves W-Q on the inner wall and keeps Q fixed (${name})`, () => {
      for (const easing of EASINGS) {
        const p = drawn(name, easing).points;
        expect(p[18]).to.deep.include({
          x: DRAWN[name].inner[3].x,
          y: DRAWN[name].inner[3].y,
        });
        for (const point of samples(p.slice(15, 19), 20))
          expect(project(DRAWN[name].inner, point).d, `easing ${easing}`).to.be.below(
            1e-6
          );
      }
    });

    it(`keeps tangent joins, with a corner only at zero easing (${name})`, () => {
      for (const easing of EASINGS) {
        const p = drawn(name, easing).points;
        for (const join of [3, 6, 9, 15, ...(easing ? [12] : [])])
          verifyTangent(p, join);
        expect(p[12].smooth).to.equal(easing > 0);
      }
    });

    it(`moves N back along the ball and W up the wall as easing grows (${name})`, () => {
      const zero = drawn(name, 0),
        full = drawn(name, 1);
      const corner = project(DRAWN[name].inner, zero.points[12]);
      expect(corner.d).to.be.below(1e-6);
      for (const start of [12, 15])
        for (const point of samples(zero.points.slice(start, start + 4)))
          expect(project(DRAWN[name].inner, point).d).to.be.below(1e-6);
      const q = project(DRAWN[name].inner, full.points[18]).t;
      expect(project(DRAWN[name].inner, full.points[15]).t).to.be.above(
        corner.t + 0.5 * (q - corner.t)
      );
      const theta = (p) => zero.ball.thetaOf(p);
      let previous;
      for (const easing of EASINGS.slice(1)) {
        const p = drawn(name, easing).points;
        const w = project(DRAWN[name].inner, p[15]).t;
        expect(theta(p[12]), `easing ${easing}`).to.be.below(theta(zero.points[12]));
        const arc = distance(p[9], p[12]);
        expect(arc < 1e-9 || arc > 15, `easing ${easing}`).to.equal(true);
        if (previous !== undefined)
          expect(w, `easing ${easing}`).to.be.at.least(previous - 1e-8);
        previous = w;
      }
    });

    it(`leaves the ball and meets the wall at one angle to the line between (${name})`, () => {
      for (const easing of EASINGS.slice(1)) {
        const p = drawn(name, easing, { preview: true }).points;
        const [n, hN, hW, w] = p.slice(12, 16);
        expect(distance(n, hN), `easing ${easing}`).to.be.closeTo(
          distance(w, hW),
          1e-3
        );
        expect(distance(n, hN) + distance(w, hW), `easing ${easing}`).to.be.below(
          2 * distance(n, w)
        );
      }
    });

    it(`uses the curvature control for the rounding, keeping its ends fixed (${name})`, () => {
      const flat = drawn(name, 0.5, { easeCurvature: 0 }).points;
      const curved = drawn(name, 0.5, { easeCurvature: 1 }).points;
      for (const i of [12, 15]) expect(flat[i]).to.deep.equal(curved[i]);
      expect(distance(flat[12], flat[13])).to.be.below(1e-9);
      expect(distance(flat[15], flat[14])).to.be.below(1e-9);
      expect(distance(curved[12], curved[13])).to.be.greaterThan(1);
      expect(distance(curved[15], curved[14])).to.be.greaterThan(1);
    });
  }

  for (const name of Object.keys(DRAWN))
    it(`moves a little for a little change of easing or terminal (${name})`, function () {
      this.timeout(15000);
      const neck = (points) => points.slice(6);
      let previous = neck(drawn(name, 0).points);
      for (let i = 1; i <= 200; i++) {
        const points = neck(drawn(name, i / 200).points);
        expect(curveMovement(points, previous), `easing ${i / 200}`).to.be.below(3);
        previous = points;
      }
      const base = DRAWN[name];
      previous = null;
      for (let i = 0; i <= 80; i++) {
        const shift = { x: -i / 4, y: (i / 4) * 1.2 };
        const move = (p) => ({ ...p, x: p.x + shift.x, y: p.y + shift.y });
        const points = neck(
          buildBulb({
            wall: base.wall.map((p, k) => (k === 3 ? move(p) : p)),
            inner: base.inner.map((p, k) => (k === 0 ? move(p) : p)),
            radius: 51,
            shape: 0,
            easing: 0.6,
          }).points
        );
        if (previous)
          expect(curveMovement(points, previous), `shift ${i / 4}`).to.be.below(3);
        previous = points;
      }
    });

  it("gives the same rounding at any stroke angle, until N joins A", () => {
    const turned = (p, angle, back = false) => {
      const c = Math.cos(angle),
        s = Math.sin(back ? -angle : angle);
      return { ...p, x: p.x * c - p.y * s, y: p.x * s + p.y * c };
    };
    for (const easing of [0.3, 1]) {
      const upright = drawn("Q", easing, { preview: true }).points;
      for (let degrees = 5; degrees < 360; degrees += 5) {
        const angle = (degrees * Math.PI) / 180;
        const p = buildBulb({
          wall: DRAWN.Q.wall.map((q) => turned(q, angle)),
          inner: DRAWN.Q.inner.map((q) => turned(q, angle)),
          radius: 51,
          shape: 0,
          easing,
          preview: true,
        }).points.map((q) => turned(q, angle, true));
        const joined = [p, upright].some((q) => distance(q[9], q[12]) < 1e-9);
        for (let i = joined ? 15 : 12; i <= 15; i++)
          expect(distance(p[i], upright[i]), `${degrees} degrees`).to.be.below(1e-3);
        for (const i of [0, 3, 6])
          expect(distance(p[i], p[i + 3]), `${degrees} degrees`).to.be.above(0.15 * 51);
        const arc = distance(p[9], p[12]);
        expect(arc < 1e-9 || arc > 15, `${degrees} degrees`).to.equal(true);
      }
    }
  });

  const quote = (easing) =>
    buildBulb({
      wall: cubic([
        [255, 658],
        [364, 658],
        [425, 618],
        [461, 543],
      ]),
      inner: cubic([
        [410, 518],
        [380, 581],
        [343, 610],
        [255, 610],
      ]),
      radius: 62.13,
      shape: 0,
      easing,
      easeCurvature: 0.69,
    });

  it("joins N to A where the arc between them is too short for the grid", () => {
    const zero = quote(0).points;
    for (const easing of [0.3, 0.66, 1]) {
      const p = quote(easing).points;
      for (const i of [3, 6, 9]) expect(distance(p[i], zero[i])).to.be.below(1e-9);
    }
    const p = quote(0.66).points;
    expect(p).to.have.length(19);
    for (const i of [10, 11, 12]) expect(distance(p[i], p[9])).to.be.below(1e-9);
    expect(Math.abs(p[8].x - p[9].x)).to.be.below(0.1);
    expect(Math.abs(p[13].x - p[9].x)).to.be.below(0.1);
  });

  it("keeps the outline near its place as N joins A", () => {
    let previous;
    for (let i = 60; i <= 140; i++) {
      const r = quote(i / 200);
      const points = [...r.wall.slice(0, 3), ...r.points];
      if (previous)
        expect(curveMovement(points, previous), `easing ${i / 200}`).to.be.below(5);
      previous = points;
    }
  });

  it("gives X the ball's own curvature", () => {
    for (const easing of [0, 0.66]) {
      const r = quote(easing);
      const run = [...r.wall.slice(0, 3), ...r.points];
      for (const join of [6, 9])
        for (const end of [true, false])
          expect(
            Math.abs(
              1 /
                bulbEndCurvature(
                  end ? run.slice(join - 3, join + 1) : run.slice(join, join + 4),
                  end
                )
            ),
            `easing ${easing}, join ${join}`
          ).to.be.closeTo(62.13, 0.03 * 62.13);
    }
  });

  it("gives the same rounding wherever the next wall point is, until W reaches it", () => {
    const whole = drawn("Q", 0.4, { preview: true }).points;
    for (const kept of [0.9, 0.75, 0.6]) {
      const inner = splitCubicAt(DRAWN.Q.inner, kept).first.map((p, i) => ({
        ...DRAWN.Q.inner[i],
        x: p.x,
        y: p.y,
      }));
      const p = drawn("Q", 0.4, { inner, preview: true }).points;
      for (let i = 12; i <= 15; i++)
        expect(distance(p[i], whole[i]), `kept ${kept}`).to.be.below(1e-3);
      const full = drawn("Q", 1, { inner, preview: true }).points;
      if (kept < 0.75) expect(distance(full[15], full[18])).to.be.below(1e-9);
    }
  });

  it("keeps the rounding's handles within its span on a straight stem", () => {
    for (const lean of [0, 12, 40]) {
      const wall = cubic(
        [0, 1, 2, 3].map((i) => [(lean * i) / 3, 400 - (400 * i) / 3])
      );
      const inner = [...wall].reverse().map((p) => ({ ...p, x: p.x + 80 }));
      for (let i = 50; i <= 100; i++) {
        const p = buildBulb({
          wall,
          inner,
          radius: 51,
          shape: 0,
          easing: i / 100,
          preview: true,
        }).points;
        const span = distance(p[12], p[15]);
        for (const [on, off] of [
          [12, 13],
          [15, 14],
        ])
          expect(
            distance(p[on], p[off]),
            `lean ${lean}, easing ${i / 100}`
          ).to.be.at.most(span + 1e-6);
      }
    }
  });

  it("keeps the rounding out of the stem at any easing curvature", () => {
    const cross = (a, b) => a.x * b.y - a.y * b.x;
    for (const name of Object.keys(DRAWN)) {
      const inner = DRAWN[name].inner;
      const along = (t) => {
        const a = cubicPointAt(inner, Math.max(t - 1e-4, 0)),
          b = cubicPointAt(inner, Math.min(t + 1e-4, 1));
        return { x: b.x - a.x, y: b.y - a.y };
      };
      for (const easing of [0.25, 0.5, 0.75, 1])
        for (const easeCurvature of [0.55, 0.8, 1]) {
          const r = drawn(name, easing, { easeCurvature, preview: true });
          const ballSide = Math.sign(cross(along(0), r.ball.ey));
          for (const p of samples(r.points.slice(12, 16), 24).slice(1, -1)) {
            const { t, d } = project(inner, p);
            const on = cubicPointAt(inner, t);
            const side = Math.sign(cross(along(t), { x: p.x - on.x, y: p.y - on.y }));
            expect(
              ballSide * side * d,
              `${name}, easing ${easing}, curvature ${easeCurvature}`
            ).to.be.above(-0.5);
          }
        }
    }
  });

  it("moves a little when the reported S's terminal is nudged", function () {
    this.timeout(15000);
    for (const easing of [0.5, 1])
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ]) {
        let previous = null;
        for (let i = 0; i <= 24; i++) {
          const data = normalizeRibbonData(structuredClone(reportedS));
          const terminal = data.contours[0].points[0];
          terminal.x += (dx * i) / 4;
          terminal.y += (dy * i) / 4;
          terminal.capBallEasing = easing;
          const neck = bulb(generateFromRibbon(data)).run.slice(9);
          if (previous)
            expect(
              curveMovement(neck, previous),
              `easing ${easing}, nudge ${(dx * i) / 4}, ${(dy * i) / 4}`
            ).to.be.below(5);
          previous = neck;
        }
      }
  });
});

describe("bulb reference during an edit", () => {
  for (const name of Object.keys(DRAWN))
    it(`keeps fixed roles and rounding between preview and release (${name})`, () => {
      for (const easing of [0, 0.3, 1]) {
        const reference = drawn(name, easing, { preview: true });
        const final = drawn(name, easing);
        expect(reference.points).to.have.length(19);
        expect(reference.points.slice(12)).to.deep.equal(final.points.slice(12));
        expect(reference.points[9]).to.deep.equal(final.points[9]);
        for (const i of [3, 6]) {
          expect(reference.points[i]).to.deep.equal(final.points[i]);
          verifyTangent(reference.points, i);
          verifyTangent(final.points, i);
        }
        expect(
          curveMovement(reference.points.slice(3), final.points.slice(3))
        ).to.be.below(0.03 * 51);
        expect(reference.preview).to.equal(true);
      }
    });

  it("marks a reference bulb so the editor can fit it on release", () => {
    const marked = (result) =>
      result.provenance[0].pointMap.some((p) => p?.bulbPreview);
    expect(marked(generateFromRibbon(specimen(), { bulbPreview: true }))).to.equal(
      true
    );
    expect(marked(generateFromRibbon(specimen()))).to.equal(false);
  });

  it("hides all bulb controls while retaining the existing wall points", () => {
    const result = generateFromRibbon(specimen(), { bulbPreview: true });
    const map = result.provenance[0].pointMap;
    const hidden = map.filter((p) => p?.bulbPreview);
    expect(hidden).to.have.length(19);
    for (const p of map) expect(!!p?.bulbPreview).to.equal(!!p?.bulbRole);
  });
});
