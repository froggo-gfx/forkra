import {
  drawLabel,
  drawPlaque,
  LABEL_COLORS,
  LABEL_TUNING,
  measureLabelAlpha,
  LABEL_SCREEN_PARAMETERS,
  PLAQUE_SCREEN_PARAMETERS,
} from "@fontra/core/canvas-labels.js";
import { drawPointStyleLabel } from "@fontra/core/distance-angle.js";
import { expect } from "chai";

// Records every font set: a new font string per zoom step is slow.
function recordingContext(scale) {
  let m = { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 };
  const stack = [];
  const fonts = [];
  const context = {
    fonts,
    set font(value) {
      fonts.push(value);
    },
    get font() {
      return fonts.at(-1);
    },
    save: () => stack.push({ ...m }),
    restore: () => (m = stack.pop()),
    scale: (x, y) => (m = { ...m, a: m.a * x, b: m.b * x, c: m.c * y, d: m.d * y }),
    translate: (x, y) =>
      (m = { ...m, e: m.e + m.a * x + m.c * y, f: m.f + m.b * x + m.d * y }),
    setTransform: (a, b, c, d, e, f) => (m = { a, b, c, d, e, f }),
    getTransform: () => ({ ...m }),
    measureText: (text) => ({ width: String(text).length * 5 }),
    fillText() {},
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    drawImage() {},
  };
  return context;
}

function atZoom(parameters, scale) {
  return Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => [key, value / scale])
  );
}

describe("canvas labels keep one font across zoom", () => {
  it("a pill sets the same fonts at every zoom", () => {
    const fontsAt = (scale) => {
      const context = recordingContext(scale);
      drawLabel(
        context,
        { ...atZoom(LABEL_SCREEN_PARAMETERS, scale), ...LABEL_COLORS },
        { x: 10, y: 20 },
        ["12", "34"]
      );
      return context.fonts;
    };
    expect(fontsAt(0.37)).to.deep.equal(fontsAt(1));
    expect(fontsAt(2.9)).to.deep.equal(fontsAt(1));
  });

  it("a plaque sets the same fonts at every zoom", () => {
    const fontsAt = (scale) => {
      const context = recordingContext(scale);
      drawPlaque(
        context,
        atZoom(PLAQUE_SCREEN_PARAMETERS, scale),
        { x: 0, y: 0 },
        {
          header: { left: "#3", right: ["10", "20"] },
          rows: [{ icon: "width", value: "40", sub: ["20", "20"] }],
        }
      );
      return context.fonts;
    };
    expect(fontsAt(0.37)).to.deep.equal(fontsAt(1));
  });

  it("a measurement label held at its screen minimum sets the same font at every zoom", () => {
    const fontAt = (scale) => {
      const context = recordingContext(scale);
      drawPointStyleLabel(context, 0, 0, "12", "black");
      return context.fonts;
    };
    expect(fontAt(0.05)).to.deep.equal(fontAt(0.08));
  });
});

describe("measurement labels fade below the screen minimum", () => {
  const at = (scale) => ({ getTransform: () => ({ a: scale, b: 0 }) });
  const cutoff = LABEL_TUNING.measureMinScreenSize / LABEL_TUNING.measureSize;

  it("is opaque where the label still zooms", () => {
    expect(measureLabelAlpha(at(cutoff))).to.equal(1);
    expect(measureLabelAlpha(at(cutoff * 3))).to.equal(1);
  });

  it("fades eased past the cutoff: slowly at first, quickly towards the end", () => {
    const saved = { ...LABEL_TUNING };
    LABEL_TUNING.measureMaxFade = 100;
    LABEL_TUNING.measureFullFadeSize = 0;
    try {
      const half = measureLabelAlpha(at(cutoff / 2));
      expect(half).to.be.closeTo(1 - 1 / 8, 1e-9);
      expect(measureLabelAlpha(at(cutoff / 1e6))).to.be.closeTo(0, 1e-3);
      expect(measureLabelAlpha(at(cutoff * 0.9))).to.be.above(half);
    } finally {
      Object.assign(LABEL_TUNING, saved);
    }
  });

  it("reaches the maximum fade at the tuned zoomed size and holds it below", () => {
    const saved = { ...LABEL_TUNING };
    LABEL_TUNING.measureMaxFade = 100;
    LABEL_TUNING.measureFullFadeSize = LABEL_TUNING.measureMinScreenSize / 2;
    try {
      expect(measureLabelAlpha(at(cutoff / 2))).to.be.closeTo(0, 1e-9);
      expect(measureLabelAlpha(at(cutoff / 4))).to.be.closeTo(0, 1e-9);
      expect(measureLabelAlpha(at(cutoff * 0.75))).to.be.closeTo(1 - 1 / 8, 1e-9);
    } finally {
      Object.assign(LABEL_TUNING, saved);
    }
  });
});

describe("canvas labels never read the canvas back", () => {
  function watchingContext() {
    const context = recordingContext(1);
    context.canvas = { width: 1000, height: 1000 };
    context.filter = "none";
    context.readBacks = 0;
    context.drawImage = (image) => {
      if (image === context.canvas) {
        context.readBacks++;
      }
    };
    return context;
  }

  it("a pill draws without reading the canvas", () => {
    const context = watchingContext();
    drawLabel(
      context,
      { ...LABEL_SCREEN_PARAMETERS, ...LABEL_COLORS },
      { x: 0, y: 0 },
      ["12"]
    );
    expect(context.readBacks).to.equal(0);
    expect(context.filter).to.equal("none");
  });

  it("a plaque draws without reading the canvas", () => {
    const context = watchingContext();
    drawPlaque(
      context,
      PLAQUE_SCREEN_PARAMETERS,
      { x: 0, y: 0 },
      {
        rows: [{ icon: "width", value: "40" }],
      }
    );
    expect(context.readBacks).to.equal(0);
    expect(context.filter).to.equal("none");
  });
});
