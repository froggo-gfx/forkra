import { expect } from "chai";
import { labelOverComb, registerLabelComb } from "@fontra/core/canvas-labels.js";

function matrix(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
  return {
    a,
    b,
    c,
    d,
    e,
    f,
    transformPoint: ({ x, y }) => ({
      x: a * x + c * y + e,
      y: b * x + d * y + f,
    }),
  };
}

function context() {
  const stack = [];
  return {
    transform: matrix(),
    calls: [],
    getTransform() {
      return this.transform;
    },
    setTransform(value) {
      this.transform = value;
    },
    save() {
      stack.push(this.transform);
    },
    restore() {
      this.transform = stack.pop();
    },
    isPointInPath(path, x, y) {
      this.calls.push({ path, x, y, transform: this.transform });
      return path.hit;
    },
  };
}

describe("label overlap with the Speedpunk comb", () => {
  const bounds = { xMin: 0, yMin: 0, xMax: 10, yMax: 10 };

  it("does no path tests for a distant label, even with all 33 colours", () => {
    const ctx = context();
    for (let i = 0; i < 33; i++) registerLabelComb(ctx, { hit: false }, bounds);
    expect(labelOverComb(ctx, 1000, 1000, 30, 20)).to.equal(false);
    expect(ctx.calls).to.have.length(0);
  });

  it("rejects individual sample points outside a path's bounds", () => {
    const ctx = context();
    registerLabelComb(ctx, { hit: false }, bounds);
    expect(labelOverComb(ctx, 5, 5, 20, 20)).to.equal(false);
    expect(ctx.calls).to.have.length(1);
    expect(ctx.calls[0]).to.include({ x: 5, y: 5 });
  });

  it("keeps exact path testing inside the bounds, including their edge", () => {
    const ctx = context();
    registerLabelComb(ctx, { hit: true }, bounds);
    expect(labelOverComb(ctx, 10, 10, 20, 20)).to.equal(true);
    expect(ctx.calls).to.have.length(1);
  });

  it("does not reject a boundary rounded by native path storage", () => {
    const ctx = context();
    registerLabelComb(
      ctx,
      { hit: true },
      { xMin: 100.000001, yMin: 0, xMax: 110, yMax: 10 }
    );
    expect(labelOverComb(ctx, 100, 5, 0, 0)).to.equal(true);
  });

  it("uses the drawn transform through pan, scale, reflection, rotation and shear", () => {
    for (const transform of [
      matrix(2, 0, 0, -2, 100, 200),
      matrix(0, 2, -3, 0, 100, 200),
      matrix(1, 2, 3, 4, 100, 200),
    ]) {
      const ctx = context();
      ctx.transform = transform;
      const path = { hit: true };
      registerLabelComb(ctx, path, bounds);
      const labelTransform = matrix(1, 0, 0, 1, 20, 30);
      ctx.transform = labelTransform;
      const centre = transform.transformPoint({ x: 5, y: 5 });
      expect(labelOverComb(ctx, centre.x - 20, centre.y - 30, 1, 1)).to.equal(true);
      expect(ctx.calls[0].transform).to.equal(transform);
      expect(ctx.transform).to.equal(labelTransform);
      ctx.calls = [];
      expect(labelOverComb(ctx, 10000, 10000, 1, 1)).to.equal(false);
      expect(ctx.calls).to.have.length(0);
    }
  });

  it("takes a shared transform and places bounds without a matrix call per corner", () => {
    const ctx = context();
    const shared = {
      ...matrix(2, 0, 0, -2, 100, 200),
      transformPoint() {
        throw new Error("a matrix call per corner");
      },
    };
    const path = { hit: true };
    registerLabelComb(ctx, path, bounds, shared);
    expect(labelOverComb(ctx, 110, 190, 1, 1)).to.equal(true);
    expect(ctx.calls[0].transform).to.equal(shared);
    ctx.calls = [];
    expect(labelOverComb(ctx, 5, 5, 1, 1)).to.equal(false);
    expect(ctx.calls).to.have.length(0);
  });

  it("retains unbounded callers and clears the record after the drawing task", async () => {
    const ctx = context();
    registerLabelComb(ctx, { hit: true });
    expect(labelOverComb(ctx, 1000, 1000, 1, 1)).to.equal(true);
    await Promise.resolve();
    ctx.calls = [];
    expect(labelOverComb(ctx, 1000, 1000, 1, 1)).to.equal(false);
    expect(ctx.calls).to.have.length(0);
  });
});
