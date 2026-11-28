import { expect } from "chai";
import { drawGizmo } from "../src/gizmo.js";

function draw(alpha, hot, hint = true) {
  const operations = [];
  const stack = [];
  let radius;
  const context = {
    globalAlpha: 1,
    save() {
      stack.push({ globalAlpha: this.globalAlpha });
    },
    restore() {
      Object.assign(this, stack.pop());
    },
    beginPath() {},
    arc(x, y, value) {
      radius = value;
    },
    fill() {
      operations.push({
        kind: "fill",
        radius,
        color: this.fillStyle,
        alpha: this.globalAlpha,
      });
    },
    stroke() {
      operations.push({
        kind: "stroke",
        radius,
        color: this.strokeStyle,
        alpha: this.globalAlpha,
      });
    },
  };
  drawGizmo(
    context,
    { alpha: () => alpha, hotness: () => hot },
    "gizmo",
    { x: 0, y: 0 },
    {
      gizmoSize: 10,
      pixel: 1,
      gizmoColor: "#ff00ff",
      gizmoRestColor: "rgba(51, 51, 51, 0.1)",
    },
    { hint }
  );
  return { operations, context };
}

describe("gizmo rendering", () => {
  it("grows on hover and keeps the resting outline on its fill", () => {
    const { operations, context } = draw(0, 0);
    const [fill, outline] = operations;
    const hovered = draw(1, 1).operations[0];
    expect(fill.kind).to.equal("fill");
    expect(outline.kind).to.equal("stroke");
    expect(outline.radius).to.equal(fill.radius);
    expect(hovered.radius).to.be.greaterThan(fill.radius);
    expect(hovered.color).to.equal("#ff00ff");
    expect(context.globalAlpha).to.equal(1);
  });

  it("fades the resting hint as the hovered control appears", () => {
    expect(draw(0.5, 0).operations[0]).to.include({ kind: "fill", alpha: 0.5 });
    expect(draw(0, 0, false).operations).to.deep.equal([]);
  });
});
