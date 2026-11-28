import {
  buildHalfSerif,
  buildSerifTerminal,
  computeSerifFrame,
  makeSerifWall,
} from "@fontra/core/serif-geometry.js";
import { expect } from "chai";

const CLOSE = 1e-9;

const wallAt = (u) =>
  makeSerifWall([
    { u, v: 0 },
    { u, v: 1000 },
  ]);

function expectClose(actual, expected, message, tolerance = 1e-6) {
  expect(Math.abs(actual - expected), message).to.be.below(tolerance);
}

describe("serif frame", () => {
  const downTerminal = {
    endpoint: { x: 0, y: 0 },
    tangent: { x: 0, y: -1 },
    normal: { x: 1, y: 0 },
  };

  it("puts the axis perpendicular to the tangent by default", () => {
    const frame = computeSerifFrame({ ...downTerminal, axisMode: "perpendicular" });
    expectClose(frame.axis.x, 1);
    expectClose(frame.axis.y, 0);
  });

  it("points the depth back into the stroke", () => {
    const frame = computeSerifFrame({ ...downTerminal, axisMode: "perpendicular" });
    expectClose(frame.depth.x, 0);
    expectClose(frame.depth.y, 1);
  });

  it("orients the axis toward the left side", () => {
    const frame = computeSerifFrame({ ...downTerminal, axisMode: "perpendicular" });
    expect(
      frame.axis.x * downTerminal.normal.x + frame.axis.y * downTerminal.normal.y
    ).to.be.above(0);
  });

  it("holds a horizontal axis while the tangent rotates", () => {
    for (const degrees of [-60, -30, 30, 60]) {
      const radians = (degrees * Math.PI) / 180;
      const tangent = { x: Math.sin(radians), y: -Math.cos(radians) };
      const frame = computeSerifFrame({
        endpoint: { x: 0, y: 0 },
        tangent,
        normal: { x: Math.cos(radians), y: Math.sin(radians) },
        axisMode: "horizontal",
      });
      expectClose(Math.abs(frame.axis.y), 0, `axis stayed horizontal at ${degrees}`);
    }
  });

  it("runs the perpendicular axis along the edgePoint, not square to the tangent", () => {
    for (const degrees of [-60, -30, 30, 60]) {
      const radians = (degrees * Math.PI) / 180;
      const tangent = { x: Math.sin(radians), y: -Math.cos(radians) };
      const frame = computeSerifFrame({
        endpoint: { x: 0, y: 0 },
        tangent,
        normal: { x: 1, y: 0 },
        axisMode: "perpendicular",
      });
      expectClose(
        Math.abs(frame.axis.y),
        0,
        `foot stayed on the edgePoint at ${degrees}`
      );
    }
  });

  it("uses the absolute angle when asked", () => {
    const frame = computeSerifFrame({
      ...downTerminal,
      axisMode: "absolute",
      axisAngle: 30,
    });
    expectClose(frame.axis.x, Math.cos(Math.PI / 6));
    expectClose(frame.axis.y, Math.sin(Math.PI / 6));
  });

  it("keeps a free axis at least 15 degrees off the tangent", () => {
    const frame = computeSerifFrame({
      endpoint: { x: 0, y: 0 },
      tangent: { x: 1, y: 0 },
      normal: { x: 0, y: -1 },
      axisMode: "tilt",
      axisTilt: 90,
    });
    const cross = Math.abs(frame.axis.x * 0 - frame.axis.y * 1);
    expectClose(cross, Math.sin((15 * Math.PI) / 180));
  });

  it("keeps axis and depth orthonormal in every mode", () => {
    for (const axisMode of [
      "perpendicular",
      "horizontal",
      "vertical",
      "absolute",
      "tilt",
    ]) {
      const frame = computeSerifFrame({
        ...downTerminal,
        axisMode,
        axisAngle: 20,
        axisTilt: 20,
      });
      expectClose(
        Math.hypot(frame.axis.x, frame.axis.y),
        1,
        `axis unit in ${axisMode}`
      );
      expectClose(
        Math.hypot(frame.depth.x, frame.depth.y),
        1,
        `depth unit in ${axisMode}`
      );
      expectClose(
        frame.axis.x * frame.depth.x + frame.axis.y * frame.depth.y,
        0,
        `orthogonal in ${axisMode}`
      );
    }
  });

  it("round-trips a point through frame and glyph coordinates", () => {
    const frame = computeSerifFrame({
      ...downTerminal,
      axisMode: "absolute",
      axisAngle: 37,
    });
    const original = { x: 12.5, y: -8.25 };
    const back = frame.toGlyph(frame.toFrame(original));
    expectClose(back.x, original.x);
    expectClose(back.y, original.y);
  });
});

describe("serif axis tilt", () => {
  const startTerminal = {
    endpoint: { x: 0, y: 0 },
    tangent: { x: 0, y: -1 },
    normal: { x: 1, y: 0 },
  };
  const endTerminal = {
    endpoint: { x: 0, y: 500 },
    tangent: { x: 0, y: 1 },
    normal: { x: 1, y: 0 },
  };

  const dot = (a, b) => a.x * b.x + a.y * b.y;

  it("turns the axis off the edgePoint by the stated angle", () => {
    const base = computeSerifFrame({ ...startTerminal, axisMode: "perpendicular" });
    for (const degrees of [-40, -12, 12, 40]) {
      const radians = (degrees * Math.PI) / 180;
      const frame = computeSerifFrame({
        ...startTerminal,
        axisMode: "tilt",
        axisTilt: degrees,
      });
      expectClose(
        dot(frame.axis, base.axis),
        Math.cos(radians),
        `tilt along the axis at ${degrees}`
      );
      expectClose(
        dot(frame.axis, base.depth),
        Math.sin(radians),
        `tilt toward the depth at ${degrees}`
      );
    }
  });

  it("reads the same at both ends of one stroke", () => {
    for (const degrees of [-30, 30]) {
      const radians = (degrees * Math.PI) / 180;
      for (const terminal of [startTerminal, endTerminal]) {
        const base = computeSerifFrame({ ...terminal, axisMode: "perpendicular" });
        const frame = computeSerifFrame({
          ...terminal,
          axisMode: "tilt",
          axisTilt: degrees,
        });
        expectClose(dot(frame.axis, base.axis), Math.cos(radians));
        expectClose(dot(frame.axis, base.depth), Math.sin(radians));
      }
    }
  });

  it("draws the perpendicular at a tilt of zero", () => {
    for (const degrees of [-40, 0, 25]) {
      const radians = (degrees * Math.PI) / 180;
      const terminal = {
        endpoint: { x: 0, y: 0 },
        tangent: { x: Math.sin(radians), y: -Math.cos(radians) },
        normal: { x: Math.cos(radians), y: Math.sin(radians) },
      };
      const base = computeSerifFrame({ ...terminal, axisMode: "perpendicular" });
      const frame = computeSerifFrame({ ...terminal, axisMode: "tilt", axisTilt: 0 });
      expectClose(frame.axis.x, base.axis.x, `axis x at lean ${degrees}`);
      expectClose(frame.axis.y, base.axis.y, `axis y at lean ${degrees}`);
      expectClose(frame.depth.x, base.depth.x, `depth x at lean ${degrees}`);
      expectClose(frame.depth.y, base.depth.y, `depth y at lean ${degrees}`);
    }
  });

  it("follows the stroke, which is the whole difference from an absolute angle", () => {
    for (const lean of [-40, -15, 15, 40]) {
      const radians = (lean * Math.PI) / 180;
      const terminal = {
        endpoint: { x: 0, y: 0 },
        tangent: { x: Math.sin(radians), y: -Math.cos(radians) },
        normal: { x: Math.cos(radians), y: Math.sin(radians) },
      };
      const base = computeSerifFrame({ ...terminal, axisMode: "perpendicular" });
      const frame = computeSerifFrame({
        ...terminal,
        axisMode: "tilt",
        axisTilt: 20,
      });
      expectClose(
        dot(frame.axis, base.axis),
        Math.cos((20 * Math.PI) / 180),
        `tilt held against the edgePoint at lean ${lean}`
      );
    }
  });

  it("is held off the tangent by the guard that was already there", () => {
    const frame = computeSerifFrame({
      ...startTerminal,
      axisMode: "tilt",
      axisTilt: 89,
    });
    const tangent = startTerminal.tangent;
    expectClose(
      Math.abs(frame.axis.x * tangent.y - frame.axis.y * tangent.x),
      Math.sin((15 * Math.PI) / 180)
    );
    expect(dot(frame.axis, startTerminal.normal)).to.be.above(0);
  });

  it("clamps to the near side of the tangent, not across it", () => {
    const tangent = startTerminal.tangent;
    const crossWithTangent = (axis) => axis.x * tangent.y - axis.y * tangent.x;
    const arriving = computeSerifFrame({
      ...startTerminal,
      axisMode: "tilt",
      axisTilt: 70,
    });
    for (const axisTilt of [80, 85, 89]) {
      const frame = computeSerifFrame({ ...startTerminal, axisMode: "tilt", axisTilt });
      expectClose(
        Math.abs(crossWithTangent(frame.axis)),
        Math.sin((15 * Math.PI) / 180),
        `separation at tilt ${axisTilt}`
      );
      expect(
        Math.sign(crossWithTangent(frame.axis)),
        `side at tilt ${axisTilt}`
      ).to.equal(Math.sign(crossWithTangent(arriving.axis)));
    }
  });

  it("ignores the tilt in every other mode", () => {
    for (const axisMode of ["perpendicular", "horizontal", "vertical", "absolute"]) {
      const without = computeSerifFrame({ ...startTerminal, axisMode, axisAngle: 20 });
      const with_ = computeSerifFrame({
        ...startTerminal,
        axisMode,
        axisAngle: 20,
        axisTilt: 35,
      });
      expectClose(with_.axis.x, without.axis.x, `axis x in ${axisMode}`);
      expectClose(with_.axis.y, without.axis.y, `axis y in ${axisMode}`);
    }
  });

  it("moves the terminal continuously across the range it is offered", () => {
    const params = {
      wingLength: 40,
      tipThickness: 20,
      wingSlope: 20,
      tipCutAngle: 0,
      reach: 30,
      tension: 0.5,
      concavity: 0.5,
      easeDistance: 0.05,
      easeCurvature: 0.5,
    };
    const leftWallPoints = [
      { x: 50, y: 0 },
      { x: 50, y: 200 },
      { x: 70, y: 400 },
      { x: 90, y: 600 },
    ];
    const rightWallPoints = leftWallPoints.map((point) => ({
      x: -point.x,
      y: point.y,
    }));
    const terminalAt = (axisTilt) => {
      const frame = computeSerifFrame({
        ...startTerminal,
        axisMode: "tilt",
        axisTilt,
      });
      const wall = (points) => makeSerifWall(points.map((p) => frame.toFrame(p)));
      return buildSerifTerminal({
        frame,
        leftWall: wall(leftWallPoints),
        rightWall: wall(rightWallPoints),
        left: params,
        right: params,
        undersideCup: 10,
        undersideCupBalance: 0,
      }).points;
    };

    const step = 0.5;
    let worst = 0;
    let worstAt = 0;
    let previous = terminalAt(-37);
    for (let tilt = -37 + step; tilt <= 37 + 1e-9; tilt += step) {
      const current = terminalAt(tilt);
      expect(current.length).to.equal(previous.length);
      for (let i = 0; i < current.length; i++) {
        const moved = Math.hypot(
          current[i].x - previous[i].x,
          current[i].y - previous[i].y
        );
        if (moved > worst) {
          worst = moved;
          worstAt = tilt;
        }
      }
      previous = current;
    }
    expect(worst, `worst step ${worst.toFixed(2)} at tilt ${worstAt}`).to.be.below(1.3);
  });
});

describe("half serif in frame coordinates", () => {
  const base = {
    wingLength: 60,
    tipThickness: 30,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 80,
    tension: 0.7,
    concavity: 0.8,
  };
  const build = (overrides = {}, side = 1) =>
    buildHalfSerif({
      side,
      wall: wallAt(side * 50),
      params: { ...base, ...overrides },
    });

  it("puts the tip bottom on the foot line, out past the flank", () => {
    const half = build();
    expectClose(half.tipBottom.v, 0);
    expectClose(half.tipBottom.u, 110);
  });

  it("raises the tip top by the tip thickness", () => {
    const half = build();
    expectClose(half.tipTop.u, 110);
    expectClose(half.tipTop.v, 30);
  });

  it("splays the tip with a positive cut angle", () => {
    const half = build({ tipCutAngle: 45 });
    expectClose(half.tipBottom.u, 140);
    expectClose(half.tipTop.u, 110);
  });

  it("mirrors every u for the right half", () => {
    const left = build();
    const right = build({}, -1);
    expectClose(right.tipBottom.u, -left.tipBottom.u);
    expectClose(right.tipTop.v, left.tipTop.v);
  });

  it("puts the junction reach above the wing inner corner, on the flank", () => {
    const half = build({ wingSlope: 12 });
    expectClose(half.corner.v, 42);
    expectClose(half.junction.v, 122);
    expectClose(half.junction.u, 50);
  });

  const belly = (half) => {
    const p = [half.tipTop, half.control1, half.control2, half.junction];
    return {
      u: (p[0].u + 3 * p[1].u + 3 * p[2].u + p[3].u) / 8,
      v: (p[0].v + 3 * p[1].v + 3 * p[2].v + p[3].v) / 8,
    };
  };

  const chordVAt = (half, u) =>
    half.tipTop.v +
    ((u - half.tipTop.u) / (half.junction.u - half.tipTop.u)) *
      (half.junction.v - half.tipTop.v);

  it("collapses the transition to the chord at concavity zero", () => {
    for (const tension of [0, 0.5, 1]) {
      const half = build({ tension, concavity: 0 });
      expectClose(half.control1.v, chordVAt(half, half.control1.u));
      expectClose(half.control2.v, chordVAt(half, half.control2.u));
    }
  });

  it("collapses the transition to the chord at tension zero", () => {
    for (const concavity of [-1, 0.5, 1]) {
      const half = build({ tension: 0, concavity });
      expectClose(half.control1.u, half.tipTop.u);
      expectClose(half.control1.v, half.tipTop.v);
      expectClose(half.control2.u, half.junction.u);
      expectClose(half.control2.v, half.junction.v);
    }
  });

  it("puts both handles on the wing's inner corner at full tension and concavity", () => {
    const half = build({ tension: 1, concavity: 1 });
    expectClose(half.control1.u, half.corner.u);
    expectClose(half.control1.v, half.corner.v);
    expectClose(half.control2.u, half.corner.u);
    expectClose(half.control2.v, half.corner.v);
  });

  it("leaves the junction tangent to the flank at full concavity", () => {
    for (const tension of [0.2, 0.6, 1]) {
      const half = build({ tension, concavity: 1 });
      expectClose(half.control2.u, half.junction.u, `tension ${tension}`);
    }
  });

  it("deepens the bracket with concavity", () => {
    const flat = belly(build({ concavity: 0 })).v;
    const shallow = belly(build({ concavity: 0.25 })).v;
    const deep = belly(build({ concavity: 1 })).v;
    expect(deep).to.be.below(shallow);
    expect(shallow).to.be.below(flat);
  });

  it("bulges the transition convex at negative concavity", () => {
    const bulged = belly(build({ concavity: -0.8 })).v;
    const flat = belly(build({ concavity: 0 })).v;
    expect(bulged).to.be.above(flat);
  });

  it("deepens the bracket with tension, at one attractor", () => {
    const slack = belly(build({ tension: 0.2, concavity: 0.8 })).v;
    const taut = belly(build({ tension: 0.9, concavity: 0.8 })).v;
    expect(taut).to.be.below(slack);
  });

  it("does not let wing slope and reach stand in for each other", () => {
    const bySlope = build({ wingSlope: 40, reach: 0, concavity: 0.8 });
    const byReach = build({ wingSlope: 0, reach: 40, concavity: 0.8 });
    expectClose(bySlope.junction.v, byReach.junction.v);
    expect(Math.abs(bySlope.control1.v - byReach.control1.v)).to.be.above(1);
  });

  it("keeps a wingless half flat on the flank without a special case", () => {
    const half = build({ wingLength: 0, concavity: 1, tension: 1 });
    for (const point of [
      half.tipTop,
      half.tipBottom,
      half.corner,
      half.junction,
      half.control1,
      half.control2,
    ]) {
      expectClose(point.u, 50);
    }
  });

  it("returns the same key set at every value", () => {
    const keys = (params) => Object.keys(build(params)).sort().join(",");
    expect(keys({})).to.equal(keys({ wingLength: 0, reach: 0, concavity: -1 }));
  });

  const inUnits = (params) => {
    const { junction } = build({ ...params, easeDistance: 0 });
    return { ...params, easeDistance: params.easeDistance / (1000 - junction.v) };
  };
  const eased = (overrides = {}) =>
    build(
      inUnits({ concavity: -0.4, easeDistance: 20, easeCurvature: 0.6, ...overrides })
    );

  it("puts the release back along the flank by the ease distance", () => {
    const half = eased();
    expectClose(half.release.u, half.junction.u);
    expectClose(half.release.v - half.junction.v, 20);
  });

  it("states the ease distance as a share of the wall above the junction", () => {
    const params = { concavity: -0.4, easeCurvature: 0.6 };
    const none = build({ ...params, easeDistance: 0 });
    expectClose(none.release.v, none.junction.v);
    const half = build({ ...params, easeDistance: 0.5 });
    expectClose(half.release.v, (half.junction.v + 1000) / 2, "halfway", 1e-3);
    const all = build({ ...params, easeDistance: 1 });
    expectClose(all.release.v, 1000, "the next on-curve", 1e-3);
    const past = build({ ...params, easeDistance: 3 });
    expectClose(past.release.v, 1000, "clamped", 1e-3);
  });

  const curveLength = (points) => {
    const point = (t) => {
      const s = 1 - t;
      const weights = [s ** 3, 3 * s * s * t, 3 * s * t * t, t ** 3];
      return ["u", "v"].map((axis) =>
        points.reduce((sum, p, i) => sum + weights[i] * p[axis], 0)
      );
    };
    let previous = point(0),
      length = 0;
    for (let i = 1; i <= 4096; i++) {
      const current = point(i / 4096);
      length += Math.hypot(current[0] - previous[0], current[1] - previous[1]);
      previous = current;
    }
    return length;
  };
  const bracketLength = (half) =>
    curveLength([half.tipTop, half.control1, half.control2, half.easeOnBracket]);

  it("cuts equal arc lengths from the wall and the bowed bracket", () => {
    for (const concavity of [-1, -0.4, 1]) {
      const full = eased({ concavity, easeDistance: 0 });
      for (const easeDistance of [5, 20, 40]) {
        const half = eased({ concavity, easeDistance });
        expectClose(
          bracketLength(full) - bracketLength(half),
          half.release.v - half.junction.v,
          `arc distance ${easeDistance}, concavity ${concavity}`,
          0.002
        );
      }
    }
  });

  it("stops the bracket end at the tip top and runs the release on up the wall", () => {
    const full = eased({ easeDistance: 0 });
    const past = eased({ easeDistance: bracketLength(full) + 100 });
    expectClose(past.easeOnBracket.u, past.tipTop.u);
    expectClose(past.easeOnBracket.v, past.tipTop.v);
    expectClose(
      past.release.v - past.junction.v,
      bracketLength(full) + 100,
      "past the arc",
      0.002
    );
    expect(past.easeAtLimit).to.equal(true);
  });

  it("keeps near-parallel easing handles local and continuous", () => {
    const wall = makeSerifWall([
      { u: 0, v: 0 },
      { u: -100, v: 7 },
      { u: 130, v: 92 },
      { u: -124, v: 232 },
    ]);
    let previous;
    for (let i = 0; i <= 800; i++) {
      const half = buildHalfSerif({
        side: 1,
        wall,
        params: {
          wingLength: 20,
          tipThickness: 15,
          reach: 29,
          concavity: -0.88,
          tension: 0.48,
          easeDistance: 0.1 + i / 40000,
          easeCurvature: 0.6,
        },
      });
      const gap = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);
      const chord = gap(half.release, half.easeOnBracket);
      for (const [start, handle] of [
        [half.release, half.easeFlankHandle],
        [half.easeOnBracket, half.easeBracketHandle],
      ])
        expect(gap(start, handle)).to.be.at.most(2 * chord);
      if (previous) {
        expect(gap(half.easeFlankHandle, previous.easeFlankHandle)).to.be.below(1);
        expect(gap(half.easeBracketHandle, previous.easeBracketHandle)).to.be.below(1);
      }
      previous = half;
    }
  });

  it("stops the easing at the bracket as drawn, on a leaning wall", () => {
    const wall = makeSerifWall([
      { u: -90, v: 0 },
      { u: 30, v: 400 },
    ]);
    const params = { wingLength: 0, tipThickness: 20, wingSlope: 10, reach: 0 };
    const unlimited = buildHalfSerif({
      side: -1,
      wall,
      params: { ...params, easeDistance: 1 },
    });
    const bracket = Math.hypot(
      unlimited.tipTop.u - unlimited.junction.u,
      unlimited.tipTop.v - unlimited.junction.v
    );
    expect(bracket, "the bracket this wall draws").to.be.above(10);
    const asked = Math.min(bracket, 30);
    const aboveJunction =
      wall.maxLength - Math.hypot(unlimited.junction.u + 90, unlimited.junction.v);
    const eased = buildHalfSerif({
      side: -1,
      wall,
      params: { ...params, easeDistance: asked / aboveJunction },
    });
    expectClose(
      Math.hypot(
        eased.easeOnBracket.u - eased.junction.u,
        eased.easeOnBracket.v - eased.junction.v
      ),
      asked,
      "easing along the bracket",
      1e-3
    );
  });

  it("collapses the rounding onto the junction at ease distance zero", () => {
    const half = eased({ easeDistance: 0 });
    for (const point of [
      half.release,
      half.easeFlankHandle,
      half.easeOnBracket,
      half.easeBracketHandle,
    ]) {
      expectClose(point.u, half.junction.u);
      expectClose(point.v, half.junction.v);
    }
  });

  const legs = (half) => ({
    flank: Math.hypot(
      half.easeFlankHandle.u - half.release.u,
      half.easeFlankHandle.v - half.release.v
    ),
    bracket: Math.hypot(
      half.easeBracketHandle.u - half.easeOnBracket.u,
      half.easeBracketHandle.v - half.easeOnBracket.v
    ),
  });

  it("fits the handles to the piece replaced, and scales them with the curvature", () => {
    const corner = (half) => {
      const flank = {
        u: half.easeFlankHandle.u - half.release.u,
        v: half.easeFlankHandle.v - half.release.v,
      };
      const bracket = {
        u: half.easeBracketHandle.u - half.easeOnBracket.u,
        v: half.easeBracketHandle.v - half.easeOnBracket.v,
      };
      const denominator = flank.u * bracket.v - flank.v * bracket.u;
      const t =
        ((half.easeOnBracket.u - half.release.u) * bracket.v -
          (half.easeOnBracket.v - half.release.v) * bracket.u) /
        denominator;
      return { u: half.release.u + flank.u * t, v: half.release.v + flank.v * t };
    };
    for (const concavity of [-0.4, 0, 0.5]) {
      const full = eased({ concavity, easeCurvature: 1 });
      const meeting = corner(full);
      const fullLegs = legs(full);
      expect(fullLegs.flank, `concavity ${concavity}`).to.be.above(0);
      expect(fullLegs.flank).to.be.at.most(
        Math.hypot(full.release.u - meeting.u, full.release.v - meeting.v) + 1e-6
      );
      expect(fullLegs.bracket).to.be.at.most(
        Math.hypot(full.easeOnBracket.u - meeting.u, full.easeOnBracket.v - meeting.v) +
          1e-6
      );
      const partial = legs(eased({ concavity, easeCurvature: 0.4 }));
      expectClose(partial.flank, 0.4 * fullLegs.flank, `flank at ${concavity}`, 1e-6);
      expectClose(
        partial.bracket,
        0.4 * fullLegs.bracket,
        `bracket at ${concavity}`,
        1e-6
      );
    }
  });

  it("runs the flank handle along the flank and the other along the bracket", () => {
    const half = eased();
    expectClose(half.easeFlankHandle.u, half.release.u);
    expect(half.easeFlankHandle.v).to.be.below(half.release.v);
    const tangent = {
      u: half.easeOnBracket.u - half.control2.u,
      v: half.easeOnBracket.v - half.control2.v,
    };
    const leg = {
      u: half.easeBracketHandle.u - half.easeOnBracket.u,
      v: half.easeBracketHandle.v - half.easeOnBracket.v,
    };
    expectClose(tangent.u * leg.v - tangent.v * leg.u, 0);
  });

  it("collapses both handles onto their own ends at zero curvature", () => {
    const half = eased({ easeCurvature: 0 });
    const { flank, bracket } = legs(half);
    expectClose(flank, 0);
    expectClose(bracket, 0);
  });

  it("keeps the rounding on a hollow bracket", () => {
    const half = build(
      inUnits({ concavity: 0.4, easeDistance: 20, easeCurvature: 0.6 })
    );
    expectClose(half.release.v - half.junction.v, 20);
    expect(legs(half).flank).to.be.above(0);
  });

  it("rounds at full concavity too", () => {
    const half = build(inUnits({ concavity: 1, easeDistance: 20, easeCurvature: 0.6 }));
    expectClose(half.release.v - half.junction.v, 20);
    expect(legs(half).flank).to.be.above(0);
  });
});

describe("serif terminal assembly", () => {
  const half = {
    wingLength: 60,
    tipThickness: 30,
    wingSlope: 0,
    tipCutAngle: 0,
    reach: 80,
    tension: 0.7,
    concavity: 0.8,
  };

  function terminal(overrides = {}) {
    const frame = computeSerifFrame({
      endpoint: { x: 0, y: 0 },
      tangent: { x: 0, y: -1 },
      normal: { x: 1, y: 0 },
      axisMode: "perpendicular",
    });
    return buildSerifTerminal({
      frame,
      leftWall: wallAt(50),
      rightWall: wallAt(-50),
      left: half,
      right: half,
      undersideCup: 0,
      ...overrides,
    });
  }

  it("emits exactly seven on-curve points", () => {
    const { points } = terminal();
    expect(points.filter((point) => !point.type)).to.have.length(7);
  });

  it("keeps seven on-curve points at every degenerate value", () => {
    const flat = {
      wingLength: 0,
      tipThickness: 0,
      wingSlope: 0,
      tipCutAngle: 0,
      reach: 0,
      tension: 0,
      concavity: 0,
    };
    const { points } = terminal({ left: flat, right: flat, undersideCup: 0 });
    expect(points.filter((point) => !point.type)).to.have.length(7);
  });

  it("keeps seven on-curve points with the rounding switched on", () => {
    const rounded = {
      ...half,
      concavity: -0.4,
      easeDistance: 0.05,
      easeCurvature: 0.6,
    };
    const { points } = terminal({ left: rounded, right: rounded });
    expect(points.filter((point) => !point.type)).to.have.length(7);
  });

  describe("foot centre on a leaning stroke", () => {
    const leaningTerminal = (height, balance = 0, rightWing = 60) => {
      const frame = computeSerifFrame({
        endpoint: { x: 0, y: 0 },
        tangent: { x: 0, y: -1 },
        normal: { x: 1, y: 0 },
        axisMode: "perpendicular",
      });
      return buildSerifTerminal({
        frame,
        leftWall: makeSerifWall([
          { u: 50, v: 0 },
          { u: 150, v: 1000 },
        ]),
        rightWall: makeSerifWall([
          { u: -50, v: 0 },
          { u: 50, v: 1000 },
        ]),
        left: { ...half, tipThickness: height },
        right: { ...half, tipThickness: height, wingLength: rightWing },
        undersideCup: 0,
        undersideCupBalance: balance,
      });
    };
    const centreOf = (terminal) => terminal.points.filter((p) => !p.type)[3];

    it("stays where the stroke meets the foot line, whatever the height", () => {
      for (const height of [0, 30, 90, 150]) {
        expectClose(centreOf(leaningTerminal(height)).x, 0, `height ${height}`);
      }
    });

    it("sits between the wings where they differ", () => {
      expectClose(centreOf(leaningTerminal(90, 0, 20)).x, 20);
    });

    it("still lands on a tip at either end of the balance", () => {
      const terminal = leaningTerminal(90, 1);
      const onCurve = terminal.points.filter((p) => !p.type);
      expectClose(onCurve[3].x, onCurve[2].x);
      const other = leaningTerminal(90, -1).points.filter((p) => !p.type);
      expectClose(other[3].x, other[4].x);
    });
  });

  describe("negative height", () => {
    const onCurves = (overrides) =>
      terminal(overrides).points.filter((point) => !point.type);

    it("puts the shoulder on the foot line and grows the platform outward", () => {
      const { halves } = terminal({
        left: { ...half, tipThickness: -12, wingSlope: 10 },
        right: { ...half, tipThickness: -12, wingSlope: 10 },
      });
      expectClose(halves.left.tipTop.v, 0);
      expectClose(halves.left.tipBottom.v, -12);
      expectClose(halves.left.corner.v, 10);
    });

    it("moves the cup with the platform", () => {
      const flat = { ...half, tipThickness: -12 };
      const centre = terminal({
        left: flat,
        right: flat,
        undersideCup: 5,
      }).points.filter((point) => !point.type)[3];
      expectClose(centre.y, -7);
    });

    it("keeps seven on-curves and does not step through zero", () => {
      let previous = null;
      for (let step = -80; step <= 80; step++) {
        const height = step / 4;
        const shaped = {
          ...half,
          tipThickness: height,
          wingSlope: 10,
          tipCutAngle: 20,
        };
        const points = onCurves({ left: shaped, right: shaped, undersideCup: 4 });
        expect(points).to.have.length(7);
        if (previous) {
          const worst = Math.max(
            ...points.map((p, i) =>
              Math.hypot(p.x - previous[i].x, p.y - previous[i].y)
            )
          );
          expect(worst, `step at height ${height}`).to.be.below(1);
        }
        previous = points;
      }
    });
  });

  it("starts and ends with a handle, not an on-curve", () => {
    const { points } = terminal();
    expect(points[0].type).to.equal("cubic");
    expect(points[points.length - 1].type).to.equal("cubic");
  });

  it("puts the foot centre midway between the two tips with no cup", () => {
    const { points } = terminal();
    const onCurve = points.filter((point) => !point.type);
    const centre = onCurve[3];
    expectClose(centre.x, (onCurve[2].x + onCurve[4].x) / 2);
    expect(Math.abs(centre.y)).to.be.below(1e-9);
  });

  it("lifts the foot centre by the cup amount, along the depth", () => {
    const { points } = terminal({ undersideCup: 18 });
    const centre = points.filter((point) => !point.type)[3];
    expectClose(centre.y, 18);
  });

  describe("underside cup tension", () => {
    const cupControls = (overrides) =>
      terminal(overrides)
        .points.slice(7, 9)
        .concat(terminal(overrides).points.slice(10, 12));

    it("defaults to the shape it drew before the control existed", () => {
      const [first] = cupControls({ undersideCup: 18 });
      const tipBottom = terminal({ undersideCup: 18 }).points.filter(
        (point) => !point.type
      )[2];
      expectClose(first.x, tipBottom.x - (tipBottom.x - 0) * (1 / 3));
    });

    it("collapses every handle onto its own end at tension 0", () => {
      const points = terminal({ undersideCup: 18, undersideCupTension: 0 }).points;
      const onCurve = points.filter((point) => !point.type);
      expectClose(points[7].x, onCurve[2].x);
      expectClose(points[8].x, onCurve[3].x);
      expectClose(points[10].x, onCurve[3].x);
      expectClose(points[11].x, onCurve[4].x);
    });

    it("puts both handles of a half on its midpoint at tension 1", () => {
      const points = terminal({ undersideCup: 18, undersideCupTension: 1 }).points;
      const onCurve = points.filter((point) => !point.type);
      const midpoint = (onCurve[2].x + onCurve[3].x) / 2;
      expectClose(points[7].x, midpoint);
      expectClose(points[8].x, midpoint);
    });

    it("keeps each handle at its own end's depth, whatever the tension", () => {
      const points = terminal({ undersideCup: 18, undersideCupTension: 0.8 }).points;
      const onCurve = points.filter((point) => !point.type);
      expectClose(points[7].y, onCurve[2].y);
      expectClose(points[8].y, onCurve[3].y);
    });

    it("still emits seven on-curve points at either extreme", () => {
      for (const undersideCupTension of [0, 1]) {
        const { points } = terminal({ undersideCup: 18, undersideCupTension });
        expect(points.filter((point) => !point.type)).to.have.length(7);
      }
    });
  });

  it("moves the foot centre with the tips when the halves are unequal", () => {
    const { points } = terminal({
      left: { ...half, wingLength: 20 },
      right: { ...half, wingLength: 120 },
    });
    const onCurve = points.filter((point) => !point.type);
    const centre = onCurve[3];
    expectClose(centre.x, (onCurve[2].x + onCurve[4].x) / 2);
    // Tips at 50 + 20 and -50 - 120: the foot's middle sits off the ribbon.
    expectClose(centre.x, -50);
  });

  it("centres the cup on the one wing a collapsed half leaves", () => {
    const zeros = {
      wingLength: 0,
      tipThickness: 0,
      wingSlope: 0,
      tipCutAngle: 0,
      reach: 0,
      tension: 0,
      concavity: 0,
    };
    const { points } = terminal({
      leftWall: wallAt(100),
      rightWall: wallAt(0),
      right: zeros,
      undersideCup: 18,
    });
    const onCurve = points.filter((point) => !point.type);
    expectClose(onCurve[3].x, (onCurve[2].x + onCurve[4].x) / 2);
    expectClose(onCurve[3].x, 80);
  });

  it("keeps seven on-curve points with one half collapsed", () => {
    const zeros = {
      wingLength: 0,
      tipThickness: 0,
      wingSlope: 0,
      tipCutAngle: 0,
      reach: 0,
      tension: 0,
      concavity: 0,
    };
    const { points } = terminal({
      leftWall: wallAt(100),
      rightWall: wallAt(0),
      right: zeros,
    });
    expect(points.filter((point) => !point.type)).to.have.length(7);
  });

  describe("underside cup balance", () => {
    const centreOf = (overrides) =>
      terminal(overrides).points.filter((point) => !point.type)[3];

    it("draws the midpoint at zero", () => {
      expectClose(centreOf({ undersideCupBalance: 0 }).x, centreOf({}).x);
    });

    it("carries the centre onto a tip at either extreme", () => {
      const onCurve = terminal().points.filter((point) => !point.type);
      expectClose(centreOf({ undersideCupBalance: 1 }).x, onCurve[2].x);
      expectClose(centreOf({ undersideCupBalance: -1 }).x, onCurve[4].x);
    });

    it("moves it a fraction of the half-span in between", () => {
      const onCurve = terminal().points.filter((point) => !point.type);
      const middle = (onCurve[2].x + onCurve[4].x) / 2;
      const halfSpan = (onCurve[2].x - onCurve[4].x) / 2;
      expectClose(centreOf({ undersideCupBalance: 0.5 }).x, middle + halfSpan / 2);
    });

    it("stops at the tips rather than running past them", () => {
      const onCurve = terminal().points.filter((point) => !point.type);
      expectClose(centreOf({ undersideCupBalance: 4 }).x, onCurve[2].x);
      expectClose(centreOf({ undersideCupBalance: -4 }).x, onCurve[4].x);
    });

    it("keeps the centre's depth whatever the balance", () => {
      for (const undersideCupBalance of [-1, -0.3, 0, 0.6, 1]) {
        expectClose(centreOf({ undersideCup: 18, undersideCupBalance }).y, 18);
      }
    });

    it("keeps seven on-curve points at either extreme", () => {
      for (const undersideCupBalance of [-1, 1]) {
        const { points } = terminal({ undersideCup: 18, undersideCupBalance });
        expect(points.filter((point) => !point.type)).to.have.length(7);
      }
    });

    it("keeps each cup handle at its own end's depth off centre", () => {
      const points = terminal({
        undersideCup: 18,
        undersideCupBalance: 0.8,
      }).points;
      const onCurve = points.filter((point) => !point.type);
      expectClose(points[7].y, onCurve[2].y);
      expectClose(points[8].y, onCurve[3].y);
      expectClose(points[10].y, onCurve[3].y);
      expectClose(points[11].y, onCurve[4].y);
    });
  });

  it("runs from the left release to the right release", () => {
    const { points } = terminal();
    const onCurve = points.filter((point) => !point.type);
    expect(onCurve[0].x).to.be.above(0);
    expect(onCurve[6].x).to.be.below(0);
  });

  it("emits one cup curve across the whole foot, not one per half", () => {
    const { points } = terminal({ undersideCup: 18 });
    const centreIndex = points.findIndex(
      (point) => !point.type && Math.abs(point.y - 18) < 1e-9
    );
    expect(points[centreIndex - 1].type).to.equal("cubic");
    expect(points[centreIndex + 1].type).to.equal("cubic");
  });

  it("leaves the foot tangent to the baseline at the tips and flat at the centre", () => {
    const { points } = terminal({ undersideCup: 18 });
    const centreIndex = points.findIndex(
      (point) => !point.type && Math.abs(point.y - 18) < 1e-9
    );
    expectClose(points[centreIndex - 2].y, 0);
    expectClose(points[centreIndex - 1].y, 18);
  });

  it("returns the frame-space halves for the caller's trimming maths", () => {
    const { halves } = terminal();
    expectClose(halves.left.junction.u, 50);
    expectClose(halves.right.junction.u, -50);
  });
});

describe("a serif frame the stroke is not square to", () => {
  function tilted(degrees) {
    const radians = (degrees * Math.PI) / 180;
    return {
      inward: { x: Math.sin(radians), y: Math.cos(radians) },
      frame: computeSerifFrame({
        endpoint: { x: 0, y: 0 },
        tangent: { x: -Math.sin(radians), y: -Math.cos(radians) },
        normal: { x: 1, y: 0 },
        axisMode: "perpendicular",
      }),
    };
  }

  const params = {
    wingLength: 40,
    tipThickness: 20,
    wingSlope: 20,
    tipCutAngle: 0,
    reach: 30,
    tension: 0.5,
    concavity: 0.5,
    easeDistance: 0.05,
    easeCurvature: 0.5,
  };
  const tilts = [-40, -20, 20, 40];
  const half = (frame, inward, side) => {
    const edgePointEnd = frame.toGlyph({ u: side * 50, v: 0 });
    const far = {
      x: edgePointEnd.x + inward.x * 1000,
      y: edgePointEnd.y + inward.y * 1000,
    };
    const wall = makeSerifWall([frame.toFrame(edgePointEnd), frame.toFrame(far)]);
    return buildHalfSerif({ side, wall, params });
  };

  it("keeps the junction, corner and release on the wall", () => {
    for (const degrees of tilts) {
      const { frame, inward } = tilted(degrees);
      for (const side of [1, -1]) {
        const edgePointEnd = frame.toGlyph({ u: side * 50, v: 0 });
        const built = half(frame, inward, side);
        for (const name of ["corner", "junction", "release"]) {
          const point = frame.toGlyph(built[name]);
          expectClose(
            (point.x - edgePointEnd.x) * inward.y -
              (point.y - edgePointEnd.y) * inward.x,
            0,
            `${name} off the wall at ${degrees}, side ${side}`
          );
        }
      }
    }
  });

  it("keeps the wing square to the foot at every lean", () => {
    for (const degrees of [0, ...tilts]) {
      const { frame, inward } = tilted(degrees);
      const along = (point, other) =>
        (point.x - other.x) * frame.axis.x + (point.y - other.y) * frame.axis.y;
      for (const side of [1, -1]) {
        const built = half(frame, inward, side);
        const bottom = frame.toGlyph(built.tipBottom);
        const top = frame.toGlyph(built.tipTop);
        expectClose(along(top, bottom), 0, `tip edge leaned at ${degrees}, ${side}`);
        const edgePointEnd = frame.toGlyph({ u: side * 50, v: 0 });
        expectClose(
          along(top, edgePointEnd),
          side * params.wingLength,
          `wing length moved at ${degrees}, ${side}`
        );
      }
    }
  });
});

describe("half serif on a wall", () => {
  const params = {
    wingLength: 48,
    tipThickness: 63,
    wingSlope: 12,
    tipCutAngle: 0,
    reach: 10,
    tension: 0.5,
    concavity: 0.5,
    easeDistance: 0,
    easeCurvature: 0,
  };
  const straightWall = () =>
    makeSerifWall([
      { u: 30, v: 0 },
      { u: 30, v: 600 },
    ]);
  const curvedWall = () =>
    makeSerifWall([
      { u: 30, v: 0 },
      { u: 24, v: 120 },
      { u: 4, v: 240 },
      { u: -40, v: 360 },
    ]);

  it("places the corner where the old straight model placed it", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: straightWall(),
      params,
    });
    expect(Math.abs(half.corner.u - 30)).to.be.lessThan(0.01);
    expect(Math.abs(half.corner.v - 75)).to.be.lessThan(0.01);
  });

  it("puts the corner, junction and release on a curved wall", () => {
    const wall = curvedWall();
    const half = buildHalfSerif({ side: 1, wall, params });
    for (const point of [half.corner, half.junction, half.release]) {
      const onWall = wall.pointAt(wall.parameterAtDepth(point.v));
      expect(Math.abs(onWall.u - point.u)).to.be.lessThan(0.05);
    }
    expect(half.release.u).to.be.lessThan(28);
  });

  it("reports the release's own parameter on the wall", () => {
    const wall = curvedWall();
    const half = buildHalfSerif({ side: 1, wall, params });
    const at = wall.pointAt(half.releaseParameter);
    expect(Math.abs(at.u - half.release.u)).to.be.lessThan(0.05);
    expect(Math.abs(at.v - half.release.v)).to.be.lessThan(0.05);
  });

  it("clamps reach and ease against the wall it may consume", () => {
    const wall = makeSerifWall([
      { u: 30, v: 0 },
      { u: 30, v: 200 },
    ]);
    const half = buildHalfSerif({
      side: 1,
      wall,
      params: { ...params, reach: 900, easeDistance: 1 },
    });
    expect(half.release.v).to.be.at.most(wall.maxDepth + 0.01);
    expect(half.depthClamped).to.equal(true);
  });

  it("emits every point with a wingless half", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: curvedWall(),
      params: { ...params, wingLength: 0, tipThickness: 0, wingSlope: 0 },
    });
    for (const key of [
      "junction",
      "corner",
      "release",
      "easeFlankHandle",
      "easeOnBracket",
      "easeBracketHandle",
      "control1",
      "control2",
      "tipTop",
      "tipBottom",
    ]) {
      expect(half[key], key).to.be.an("object");
      expect(Number.isFinite(half[key].u), key).to.equal(true);
      expect(Number.isFinite(half[key].v), key).to.equal(true);
    }
  });
});

describe("a wingless tip against the wall", () => {
  it("keeps its thickness, because a collapsed wing is not a notch", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: wallAt(30),
      params: {
        wingLength: 0,
        tipThickness: 30,
        wingSlope: 0,
        tipCutAngle: 0,
        reach: 20,
        tension: 0.5,
        concavity: 0.5,
      },
    });
    expect(half.tipTop.v).to.be.closeTo(30, 1e-6);
    expect(half.depthClamped).to.equal(false);
  });
});

const straightWallSample = () =>
  makeSerifWall([
    { u: 50, v: 0 },
    { u: 50, v: 400 },
  ]);
const curvedWallSample = () =>
  makeSerifWall([
    { u: 50, v: 0 },
    { u: 40, v: 100 },
    { u: 10, v: 200 },
    { u: -60, v: 300 },
  ]);

describe("a wing corner past the edgePoint end", () => {
  const params = { wingLength: 60, tipThickness: 0, tipCutAngle: 0, reach: 0 };
  const upright = makeSerifWall([
    { u: 50, v: 20 },
    { u: 50, v: 1000 },
  ]);

  it("meets the stem's edge continued, at a flat wing", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: upright,
      params: { ...params, wingSlope: 0 },
    });
    expectClose(half.corner.u, 50);
    expectClose(half.corner.v, 0);
  });

  it("follows a negative slope down the continued edge", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: upright,
      params: { ...params, wingSlope: -10 },
    });
    expectClose(half.corner.u, 50);
    expectClose(half.corner.v, -10);
  });

  it("goes straight across from the edgePoint end whichever way the edge leans", () => {
    for (const farU of [30, 70]) {
      const half = buildHalfSerif({
        side: 1,
        wall: makeSerifWall([
          { u: 50, v: 20 },
          { u: farU, v: 1020 },
        ]),
        params: { ...params, wingSlope: -30 },
      });
      expectClose(half.corner.u, 50, `lean to ${farU}`);
      expectClose(half.corner.v, -30, `lean to ${farU}`);
    }
  });

  it("does not step where the corner crosses the edgePoint end", () => {
    let previous = null;
    for (let step = -160; step <= 160; step++) {
      const wingSlope = step / 4;
      const { corner } = buildHalfSerif({
        side: 1,
        wall: upright,
        params: { ...params, wingSlope },
      });
      if (previous) {
        expect(Math.hypot(corner.u - previous.u, corner.v - previous.v)).to.be.below(1);
      }
      previous = corner;
    }
  });

  it("takes the bracket's stem end down to the corner", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: upright,
      params: { ...params, wingSlope: -10, tension: 0, concavity: 0 },
    });
    expectClose(half.junction.u, 50);
    expectClose(half.junction.v, -10);
    expectClose(half.release.v, 20);
    expect(half.releaseParameter).to.equal(0);
    expectClose(half.control2.v, half.junction.v);
    expectClose(half.control1.v, half.tipTop.v);
  });

  it("stays at the wing's own end where the continued edge runs along the axis", () => {
    const alongAxis = makeSerifWall([
      { u: 50, v: 60 },
      { u: -400, v: 60.2 },
    ]);
    const half = buildHalfSerif({
      side: 1,
      wall: alongAxis,
      params: { ...params, tipThickness: 10, wingSlope: 0, easeDistance: 0.02 },
    });
    expectClose(half.corner.u, 50);
    expectClose(half.corner.v, 10);
    expectClose(half.junction.u, 50);
    expectClose(half.junction.v, 10);
    expectClose(half.release.u, 50);
    expectClose(half.release.v, 60);
  });

  it("grows the easing out of the straight run without a step at the edgePoint end", () => {
    const leaning = makeSerifWall([
      { u: 50, v: 60 },
      { u: -400, v: 200 },
    ]);
    let previous = null;
    for (let step = 0; step <= 400; step++) {
      const half = buildHalfSerif({
        side: 1,
        wall: leaning,
        params: {
          ...params,
          tipThickness: 10,
          wingSlope: 0,
          easeDistance: step / 400,
          easeCurvature: 1,
          concavity: 1,
          tension: 0.5,
        },
      });
      const points = [half.release, half.easeFlankHandle, half.easeBracketHandle];
      if (step === 0) {
        expectClose(half.easeFlankHandle.u, half.release.u);
        expectClose(half.easeFlankHandle.v, half.release.v);
      }
      if (previous) {
        const moved = Math.max(
          ...points.map((p, i) => Math.hypot(p.u - previous[i].u, p.v - previous[i].v))
        );
        expect(moved, `ease ${step / 4}`).to.be.below(2.5);
      }
      previous = points;
    }
  });

  it("measures the reach up the continued edge and onto the wall", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: upright,
      params: { ...params, wingSlope: -10, reach: 50 },
    });
    expectClose(half.junction.v, 40);
    expect(half.releaseParameter).to.be.above(0);
  });
});

describe("serif wall", () => {
  it("finds a point at a requested depth on a straight wall", () => {
    const wall = straightWallSample();
    const point = wall.pointAt(wall.parameterAtDepth(120));
    expectClose(point.v, 120, undefined, 1e-4);
    expectClose(point.u, 50, undefined, 1e-4);
  });

  it("finds a point at a requested depth on a curved wall", () => {
    const wall = curvedWallSample();
    const point = wall.pointAt(wall.parameterAtDepth(120));
    expectClose(point.v, 120, undefined, 1e-3);
    expect(point.u).to.be.lessThan(45);
  });

  it("clamps a depth request past its own reach to its maximum", () => {
    const wall = curvedWallSample();
    expect(wall.parameterAtDepth(100000)).to.equal(wall.maxParameter);
  });

  it("meets a ray that crosses it", () => {
    const wall = curvedWallSample();
    const t = wall.meetRay({ u: 200, v: 60 }, { u: -1, v: 0.2 });
    expect(t).to.be.a("number");
    const hit = wall.pointAt(t);
    expectClose((hit.u - 200) * 0.2 - (hit.v - 60) * -1, 0, undefined, 1e-3);
  });

  it("returns null for a ray that runs away from it", () => {
    const wall = curvedWallSample();
    expect(wall.meetRay({ u: 200, v: 60 }, { u: 1, v: 0 })).to.equal(null);
  });

  it("points its tangent into the stroke", () => {
    const wall = curvedWallSample();
    expect(wall.tangentAt(0.3).v).to.be.greaterThan(0);
  });

  it("may be consumed up to its own far end", () => {
    const wall = straightWallSample();
    expect(wall.maxParameter).to.equal(1);
    expectClose(wall.maxDepth, 400, undefined, 1e-3);
  });
});

describe("serif wall arc length", () => {
  it("advances by true distance along a straight wall", () => {
    const wall = straightWallSample();
    const from = wall.parameterAtDepth(100);
    const to = wall.parameterAtDistance(from, 40);
    expectClose(wall.pointAt(to).v, 140, undefined, 1e-3);
  });

  it("advances by true distance along a curved wall", () => {
    const wall = curvedWallSample();
    const from = wall.parameterAtDepth(100);
    const a = wall.pointAt(from);
    const b = wall.pointAt(wall.parameterAtDistance(from, 40));
    expect(Math.hypot(b.u - a.u, b.v - a.v)).to.be.greaterThan(39);
    expect(Math.hypot(b.u - a.u, b.v - a.v)).to.be.at.most(40.001);
    expect(b.v - a.v).to.be.lessThan(39);
  });

  it("stops at its own limit", () => {
    const wall = curvedWallSample();
    expect(wall.parameterAtDistance(0, 100000)).to.equal(wall.maxParameter);
  });

  it("reports the length it may be consumed for", () => {
    const wall = straightWallSample();
    expectClose(wall.maxLength, 400, undefined, 1e-3);
    expectClose(wall.lengthAt(wall.parameterAtDepth(100)), 100, undefined, 1e-3);
  });
});

describe("serif wall that turns back", () => {
  const turningWall = () =>
    makeSerifWall([
      { u: 25.016, v: 16.068 },
      { u: -87.281, v: 189.779 },
      { u: -243.537, v: 201.66 },
      { u: -345.38, v: 18.799 },
    ]);

  it("finds a depth the wall reaches before it turns back", () => {
    const wall = turningWall();
    const at = wall.pointAt(wall.parameterAtDepth(40));
    expectClose(at.v, 40, "reaches the depth asked for", 0.05);
    expect(at.u).to.be.greaterThan(0);
  });

  it("keeps the requested depth continuous across the wall's last depth", () => {
    const wall = turningWall();
    let previous = wall.pointAt(wall.parameterAtDepth(10));
    let worst = 0;
    for (let depth = 10.5; depth <= 60; depth += 0.5) {
      const current = wall.pointAt(wall.parameterAtDepth(depth));
      worst = Math.max(
        worst,
        Math.hypot(current.u - previous.u, current.v - previous.v)
      );
      previous = current;
    }
    expect(worst).to.be.lessThan(5);
  });

  it("holds at its deepest point once the request passes it", () => {
    const wall = turningWall();
    const peak = wall.parameterAtDepth(1e6);
    expect(wall.pointAt(peak).v).to.be.greaterThan(150);
    expect(wall.parameterAtDepth(1e9)).to.equal(peak);
  });
});

describe("a wall that leans away from the wing", () => {
  const params = {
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
  const leaningWall = (lean) =>
    makeSerifWall([
      { u: 40, v: 0 },
      { u: 40 - lean * 372, v: 372 },
    ]);
  const cornerAt = (lean) =>
    buildHalfSerif({ side: 1, wall: leaningWall(lean), params }).corner;

  it("keeps the corner above the tip on a stem the wing cannot reach", () => {
    const corner = cornerAt(0.8844);
    expect(corner.v).to.be.closeTo(params.tipThickness + params.wingSlope, 0.05);
  });

  it("moves the corner continuously as the stem leans", () => {
    let previous = cornerAt(0.5);
    let worst = 0;
    for (let lean = 0.502; lean <= 1.2; lean += 0.002) {
      const current = cornerAt(lean);
      worst = Math.max(
        worst,
        Math.hypot(current.u - previous.u, current.v - previous.v)
      );
      previous = current;
    }
    expect(worst).to.be.lessThan(1);
  });
});

describe("serif wing on a leaning wall", () => {
  const leaningWall = (footU, lean) =>
    makeSerifWall([
      { u: footU, v: 0 },
      { u: footU + lean * 400, v: 400 },
    ]);

  for (const side of [1, -1]) {
    for (const lean of [3, -3, 0.5, -0.5]) {
      for (const wingLength of [0, 10, 40]) {
        it(`stands the tip ${wingLength} out from the stem at the foot line (side ${side}, lean ${lean})`, () => {
          const half = buildHalfSerif({
            side,
            wall: leaningWall(-side * 90, lean),
            params: { wingLength, tipThickness: 20, wingSlope: 20 },
          });
          expectClose(side * (half.tipTop.u + side * 90), wingLength, "tip top", 1e-6);
          expectClose(
            side * (half.tipBottom.u + side * 90),
            wingLength,
            "tip bottom",
            1e-6
          );
        });
      }
    }
  }

  it("measures from the edgePoint end where the stem stops short of the foot line", () => {
    const alongAxis = makeSerifWall([
      { u: 0, v: 24 },
      { u: -400, v: 24.2 },
    ]);
    const half = buildHalfSerif({
      side: -1,
      wall: alongAxis,
      params: { wingLength: 16, tipThickness: 21, wingSlope: 6 },
    });
    expectClose(half.tipTop.u, -16);
  });

  it("holds the tips still while the height changes", () => {
    for (const tipThickness of [0, 20, 80, 200]) {
      const half = buildHalfSerif({
        side: 1,
        wall: leaningWall(-90, 1.5),
        params: { wingLength: 30, tipThickness, wingSlope: 20 },
      });
      expectClose(half.tipTop.u, -60, `tip top at height ${tipThickness}`);
    }
  });

  it("stops the height where the tip's edge meets the stem", () => {
    // The wall stands at u = -90 + 1.5 v, so the edge at u = -60 meets it at 20.
    for (const tipThickness of [20, 80, 200]) {
      const half = buildHalfSerif({
        side: 1,
        wall: leaningWall(-90, 1.5),
        params: {
          wingLength: 30,
          tipThickness,
          wingSlope: 20,
          tension: 0.8,
          concavity: 0.6,
        },
      });
      expectClose(half.tipTop.v, 20, `tip top at height ${tipThickness}`);
      for (const name of ["corner", "junction", "release", "control1", "control2"]) {
        expectClose(half[name].u, -60, `${name} u at ${tipThickness}`);
        expectClose(half[name].v, 20, `${name} v at ${tipThickness}`);
      }
    }
  });

  it("does not step as the height reaches the stem", () => {
    let previous = null;
    for (let step = 0; step <= 160; step++) {
      const half = buildHalfSerif({
        side: 1,
        wall: leaningWall(-90, 1.5),
        params: {
          wingLength: 30,
          tipThickness: step / 4,
          wingSlope: 20,
          tension: 0.8,
          concavity: 0.6,
        },
      });
      if (previous) {
        for (const name of ["tipTop", "corner", "junction", "release"]) {
          const moved = Math.hypot(
            half[name].u - previous[name].u,
            half[name].v - previous[name].v
          );
          expect(moved, `${name} at ${step / 4}`).to.be.below(1);
        }
      }
      previous = half;
    }
  });

  it("leaves a wall that stands straight up exactly where it was", () => {
    const half = buildHalfSerif({
      side: 1,
      wall: wallAt(0),
      params: { wingLength: 40, tipThickness: 20, wingSlope: 20 },
    });
    expectClose(half.tipTop.u, 40);
    expectClose(half.tipBottom.u, 40);
  });
});

describe("a serif's forced angle", () => {
  const frameFor = (axisMode, degreesFromVertical) => {
    const radians = (degreesFromVertical * Math.PI) / 180;
    return computeSerifFrame({
      endpoint: { x: 0, y: 0 },
      tangent: { x: -Math.sin(radians), y: -Math.cos(radians) },
      normal: { x: Math.cos(radians), y: -Math.sin(radians) },
      axisMode,
    });
  };

  for (const degrees of [5, 12, 30]) {
    it(`stays vertical with the stroke ${degrees} degrees off vertical`, () => {
      const { axis } = frameFor("vertical", degrees);
      expectClose(axis.x, 0, `axis x at ${degrees}`);
      expectClose(Math.abs(axis.y), 1, `axis y at ${degrees}`);
    });
    it(`stays horizontal with the stroke ${degrees} degrees off horizontal`, () => {
      const { axis } = frameFor("horizontal", 90 - degrees);
      expectClose(Math.abs(axis.x), 1, `axis x at ${degrees}`);
      expectClose(axis.y, 0, `axis y at ${degrees}`);
    });
  }
});

describe("a forced axis almost along its stroke", () => {
  const frameAt = (degrees, bend = 60) => {
    const radians = (degrees * Math.PI) / 180;
    const travel = { x: Math.sin(radians), y: Math.cos(radians) };
    return computeSerifFrame({
      endpoint: { x: 0, y: 0 },
      tangent: { x: -travel.x, y: -travel.y },
      normal: { x: travel.y, y: -travel.x },
      axisMode: "vertical",
      continuation: {
        x: travel.x * 200 + travel.y * bend,
        y: travel.y * 200 - travel.x * bend,
      },
    });
  };

  it("holds its whole frame through vertical", () => {
    const reference = frameAt(0);
    for (const degrees of [-10, -3, -0.1, 0.1, 3, 10]) {
      const frame = frameAt(degrees);
      expectClose(frame.depth.x, reference.depth.x, `depth x at ${degrees}`, 1e-9);
      expectClose(frame.depth.y, reference.depth.y, `depth y at ${degrees}`, 1e-9);
      expectClose(frame.axis.x, reference.axis.x, `axis x at ${degrees}`, 1e-9);
      expectClose(frame.axis.y, reference.axis.y, `axis y at ${degrees}`, 1e-9);
    }
  });

  it("grows toward the next on-curve, at every lean and either bend", () => {
    for (const bend of [60, -60]) {
      for (const degrees of [-40, -16, -10, -0.1, 0, 0.1, 10, 16, 40]) {
        const radians = (degrees * Math.PI) / 180;
        const travel = { x: Math.sin(radians), y: Math.cos(radians) };
        const next = {
          x: travel.x * 200 + travel.y * bend,
          y: travel.y * 200 - travel.x * bend,
        };
        if (Math.abs(next.x) < 0.05 * Math.hypot(next.x, next.y)) continue;
        const { depth } = frameAt(degrees, bend);
        expect(
          depth.x * next.x + depth.y * next.y,
          `depth toward the next on-curve at ${degrees}, bend ${bend}`
        ).to.be.above(0);
      }
    }
  });

  it("keeps a perpendicular foot's frame when the chord stands square to the stroke", () => {
    const frameFor = (chordAngle) =>
      computeSerifFrame({
        endpoint: { x: 0, y: 0 },
        tangent: { x: 0, y: -1 },
        normal: { x: 1, y: 0 },
        axisMode: "perpendicular",
        continuation: {
          x: 200 * Math.cos(chordAngle),
          y: 200 * Math.sin(chordAngle),
        },
      });
    const reference = frameFor(0);
    for (const degrees of [-3, -0.5, 0.5, 3]) {
      const frame = frameFor((degrees * Math.PI) / 180);
      expectClose(frame.depth.x, reference.depth.x, `depth x at ${degrees}`, 1e-9);
      expectClose(frame.depth.y, reference.depth.y, `depth y at ${degrees}`, 1e-9);
      expect(frame.depth.y, `depth into the stroke at ${degrees}`).to.be.above(0.9);
    }
  });

  it("keeps positive u on the contour's left", () => {
    const up = frameAt(0);
    const radians = Math.PI;
    const travel = { x: Math.sin(radians), y: Math.cos(radians) };
    const down = computeSerifFrame({
      endpoint: { x: 0, y: 0 },
      tangent: { x: -travel.x, y: -travel.y },
      normal: { x: travel.y, y: -travel.x },
      axisMode: "vertical",
      continuation: {
        x: travel.x * 200 + travel.y * 60,
        y: travel.y * 200 - travel.x * 60,
      },
    });
    expectClose(up.axis.x, -down.axis.x, "axis x swaps with the heading");
    expectClose(up.axis.y, -down.axis.y, "axis y swaps with the heading");
  });
});
