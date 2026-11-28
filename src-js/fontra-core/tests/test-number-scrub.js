import {
  SCRUB_CANCELLED,
  SCRUB_COARSE_FACTOR,
  SCRUB_FINE_FACTOR,
  clampScrubValue,
  isScrubCancelled,
  keyStepScrubValue,
  parseFieldEntry,
  roundScrubValue,
  scrubFactor,
  scrubAmountSinceStart,
  scrubIncrement,
  stepExpressionText,
} from "@fontra/core/number-scrub.js";
import { expect } from "chai";

describe("number scrub factor", () => {
  it("moves one step per pixel with no modifier held", () => {
    expect(scrubFactor({})).to.equal(1);
    expect(scrubFactor()).to.equal(1);
  });

  it("slows down on shift and speeds up on control", () => {
    expect(scrubFactor({ shiftKey: true })).to.equal(SCRUB_FINE_FACTOR);
    expect(scrubFactor({ ctrlKey: true })).to.equal(SCRUB_COARSE_FACTOR);
    expect(scrubFactor({ metaKey: true })).to.equal(SCRUB_COARSE_FACTOR);
  });

  it("takes the fine factor when both are held", () => {
    expect(scrubFactor({ shiftKey: true, ctrlKey: true })).to.equal(SCRUB_FINE_FACTOR);
  });
});

describe("number scrub increment", () => {
  it("is linear in the distance moved", () => {
    expect(scrubIncrement(10)).to.equal(10);
    expect(scrubIncrement(20)).to.equal(20);
    expect(scrubIncrement(-10)).to.equal(-10);
  });

  it("scales by the field's own step", () => {
    expect(scrubIncrement(10, { step: 0.5 })).to.equal(5);
    expect(scrubIncrement(10, { step: 5 })).to.equal(50);
  });

  it("combines the step and the modifier", () => {
    expect(scrubIncrement(10, { step: 0.5, ctrlKey: true })).to.equal(50);
    expect(scrubIncrement(10, { step: 2, shiftKey: true })).to.be.closeTo(2, 1e-9);
  });

  it("treats a missing or zero step as one", () => {
    expect(scrubIncrement(7, { step: 0 })).to.equal(7);
    expect(scrubIncrement(7, {})).to.equal(7);
  });

  it("charges for each move separately, not for the whole travel", () => {
    let travel = 0;
    travel += scrubIncrement(10, {});
    travel += scrubIncrement(10, { ctrlKey: true });
    expect(travel).to.equal(110);
  });
});

describe("number scrub clamping", () => {
  it("passes a value through when the field has no bounds", () => {
    expect(clampScrubValue(42.5, {})).to.equal(42.5);
    expect(clampScrubValue(42.5)).to.equal(42.5);
  });

  it("holds the field's minimum and maximum", () => {
    expect(clampScrubValue(-5, { minValue: 0 })).to.equal(0);
    expect(clampScrubValue(500, { maxValue: 300 })).to.equal(300);
    expect(clampScrubValue(150, { minValue: 0, maxValue: 300 })).to.equal(150);
  });

  it("does not round, so the caller can fold the clamp back on its own", () => {
    expect(clampScrubValue(42.4, {})).to.equal(42.4);
    expect(clampScrubValue(42.4, { minValue: 0, maxValue: 100 })).to.equal(42.4);
  });
});

describe("number scrub rounding", () => {
  it("gives whole numbers unless a field asks otherwise", () => {
    expect(roundScrubValue(42.4)).to.equal(42);
    expect(roundScrubValue(42.6)).to.equal(43);
    expect(roundScrubValue(-42.6)).to.equal(-43);
    expect(roundScrubValue(42.4, { integer: false })).to.equal(42.4);
  });

  it("snaps a non-integer field with a step to that step, without float noise", () => {
    expect(roundScrubValue(12.34918, { integer: false, step: 0.1 })).to.equal(12.3);
    expect(roundScrubValue(12.37, { integer: false, step: 0.1 })).to.equal(12.4);
    expect(roundScrubValue(0.1 + 0.2, { integer: false, step: 0.1 })).to.equal(0.3);
    expect(roundScrubValue(12.34918, { integer: false })).to.equal(12.34918);
  });

  it("keeps a fine drag from vanishing", () => {
    let travel = 0;
    for (let i = 0; i < 10; i++) {
      travel += scrubIncrement(1, { shiftKey: true });
    }
    expect(roundScrubValue(travel)).to.equal(1);
  });

  it("does not let a fine drag stall against a clamp fold-back", () => {
    let travel = 0;
    const start = 40;
    for (let i = 0; i < 10; i++) {
      travel += scrubIncrement(1, { shiftKey: true });
      travel = clampScrubValue(start + travel, { minValue: 0 }) - start;
    }
    expect(roundScrubValue(start + travel)).to.equal(41);
  });
});

describe("cancelled scrub", () => {
  it("is a value the stream can carry and nothing else can be mistaken for", () => {
    expect(isScrubCancelled(SCRUB_CANCELLED)).to.equal(true);
    for (const value of [0, -1, 1e9, NaN, null, undefined, "cancel", {}]) {
      expect(isScrubCancelled(value), String(value)).to.equal(false);
    }
  });
});

describe("scrub amount since start", () => {
  it("offsets by the difference", () => {
    expect(scrubAmountSinceStart(60, 50, "offset")).to.equal(10);
    expect(scrubAmountSinceStart(-5, 0, "offset")).to.equal(-5);
  });

  it("scales by the ratio, and by nothing from zero", () => {
    expect(scrubAmountSinceStart(120, 150, "ratio")).to.be.closeTo(0.8, 1e-12);
    expect(scrubAmountSinceStart(150, 100, "ratio")).to.be.closeTo(1.5, 1e-12);
    expect(scrubAmountSinceStart(50, 0, "ratio")).to.equal(1);
  });

  it("slants by the angle whose tangent is the difference of tangents", () => {
    const deg = Math.PI / 180;
    const since = scrubAmountSinceStart(30, 10, "slant");
    expect(Math.tan(since * deg)).to.be.closeTo(
      Math.tan(30 * deg) - Math.tan(10 * deg),
      1e-12
    );
    expect(scrubAmountSinceStart(20, 0, "slant")).to.be.closeTo(20, 1e-12);
  });
});

describe("key step scrub value", () => {
  it("steps by whole numbers, ten with Shift, whatever the field's step", () => {
    expect(keyStepScrubValue(100, 1, { step: 0.1, integer: false })).to.equal(101);
    expect(
      keyStepScrubValue(100, -1, { step: 0.1, integer: false, shiftKey: true })
    ).to.equal(90);
    expect(keyStepScrubValue(5, 1, { integer: true })).to.equal(6);
  });

  it("rounds to the grid and keeps to the bounds", () => {
    expect(keyStepScrubValue(0.3, 1, { step: 0.1, integer: false })).to.equal(1.3);
    expect(keyStepScrubValue(1, -1, { integer: true, minValue: 1 })).to.equal(1);
  });
});

describe("stepExpressionText", () => {
  it("steps a metrics key by a trailing offset, never as +-", () => {
    expect(stepExpressionText("=H", 1)).to.equal("=H+1");
    expect(stepExpressionText("=H", -1)).to.equal("=H-1");
    expect(stepExpressionText("=H+1", -1)).to.equal("=H");
    expect(stepExpressionText("=H-1", -10)).to.equal("=H-11");
    expect(stepExpressionText("=H*-2", 1)).to.equal("=H*-2+1");
  });

  it("steps a plain number as a number", () => {
    expect(stepExpressionText("120", 1)).to.equal("121");
    expect(stepExpressionText(120, -10)).to.equal("110");
  });
});

describe("typed field entry", () => {
  it("reads a plain number or an expression as the value itself", () => {
    expect(parseFieldEntry("42").apply(80)).to.equal(42);
    expect(parseFieldEntry("50+10").apply(80)).to.equal(60);
    expect(parseFieldEntry("2*(3+4)").apply(80)).to.equal(14);
    expect(parseFieldEntry("50+10").relative).to.equal(false);
  });

  it("reads a leading +, * or / as acting on the value the field holds", () => {
    expect(parseFieldEntry("+10").apply(80)).to.equal(90);
    expect(parseFieldEntry("*2").apply(80)).to.equal(160);
    expect(parseFieldEntry("/2").apply(80)).to.equal(40);
    expect(parseFieldEntry("+-5").apply(80)).to.equal(75);
    expect(parseFieldEntry(" * 2 ").relative).to.equal(true);
  });

  it("reads a leading minus as a negative number, not a subtraction", () => {
    const entry = parseFieldEntry("-5");
    expect(entry.relative).to.equal(false);
    expect(entry.apply(80)).to.equal(-5);
  });

  it("applies a relative entry to each value it is handed", () => {
    const entry = parseFieldEntry("+10");
    expect([20, 35].map(entry.apply)).to.deep.equal([30, 45]);
  });

  it("refuses what is empty, unfinished or not arithmetic", () => {
    expect(parseFieldEntry("")).to.equal(null);
    expect(parseFieldEntry("  ")).to.equal(null);
    expect(parseFieldEntry("5+")).to.equal(null);
    expect(parseFieldEntry("abc")).to.equal(null);
    expect(parseFieldEntry("/0")).to.equal(null);
  });
});
