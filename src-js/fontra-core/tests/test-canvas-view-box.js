import { expect } from "chai";
import { CanvasController } from "@fontra/core/canvas-controller.js";

describe("canvas view box", () => {
  it("reads layout once and maps viewport edges correctly through pan and zoom", () => {
    const controller = Object.create(CanvasController.prototype);
    let reads = 0;
    let rect = { left: 123.5, top: 456.25, width: 800.5, height: 600.25 };
    controller.canvas = {
      parentElement: {
        getBoundingClientRect() {
          reads++;
          return rect;
        },
      },
    };
    for (const magnification of [0.005, 0.75, 4, 200]) {
      controller.magnification = magnification;
      for (const origin of [
        { x: 0, y: 0 },
        { x: 1234.5, y: -567.25 },
      ]) {
        controller.origin = origin;
        reads = 0;
        const box = controller.getViewBox();
        expect(reads).to.equal(1);
        const topLeft = controller.canvasPoint({ x: box.xMin, y: box.yMax });
        const bottomRight = controller.canvasPoint({ x: box.xMax, y: box.yMin });
        expect(topLeft.x).to.be.closeTo(0, 1e-9);
        expect(topLeft.y).to.be.closeTo(0, 1e-9);
        expect(bottomRight.x).to.be.closeTo(rect.width, 1e-9);
        expect(bottomRight.y).to.be.closeTo(rect.height, 1e-9);
        rect = { ...rect, left: rect.left + 40, top: rect.top - 70 };
        expect(controller.getViewBox()).to.deep.equal(box);
      }
    }
    rect = { ...rect, width: 300, height: 200 };
    const box = controller.getViewBox();
    expect((box.xMax - box.xMin) * controller.magnification).to.be.closeTo(300, 1e-9);
    expect((box.yMax - box.yMin) * controller.magnification).to.be.closeTo(200, 1e-9);
  });
});
