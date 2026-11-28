import { expect } from "chai";
import {
  SERIF_PRESETS,
  applyRibbonWidthPreset,
  applyTerminalPreset,
  getRibbonPointPreset,
  getRibbonPointPresetPick,
  getRibbonPointWidth,
  isRibbonSideLocked,
  isRibbonPointPresetStale,
  liftChangedPresetBindings,
  normalizeRibbonData,
  normalizeRibbonPoint,
  setRibbonCapParameters,
  setRibbonPointPreset,
  setRibbonPointPresetPick,
  setRibbonPointTotalWidth,
} from "@fontra/core/ribbon-model.js";

function ribbonWithPoint(point) {
  return normalizeRibbonData({
    contours: [
      {
        id: "c1",
        closed: false,
        defaultWidth: 40,
        points: [
          { id: "p1", x: 0, y: 0, ...point },
          { id: "p2", x: 0, y: 100 },
        ],
      },
    ],
  });
}

describe("ribbon preset binding", () => {
  it("survives normalization, and an unbound point carries no field", () => {
    const bound = normalizeRibbonPoint({ x: 0, y: 0, preset: { width: "Stem" } });
    expect(getRibbonPointPreset(bound, "width")).to.equal("Stem");
    expect(getRibbonPointPreset(bound, "terminal")).to.equal(null);
    expect(normalizeRibbonPoint({ x: 0, y: 0 })).to.not.have.property("preset");
  });

  it("sets and clears one kind without touching the other", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    setRibbonPointPreset(point, "width", "Stem");
    setRibbonPointPreset(point, "terminal", "Egyptian");
    setRibbonPointPreset(point, "width", null);
    expect(getRibbonPointPreset(point, "width")).to.equal(null);
    expect(getRibbonPointPreset(point, "terminal")).to.equal("Egyptian");
    setRibbonPointPreset(point, "terminal", null);
    expect(point).to.not.have.property("preset");
  });

  it("is stale only when the preset states a different width", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    applyRibbonWidthPreset(point, 40, { width: 60 });
    const contour = { defaultWidth: 40, singleSided: null };
    expect(isRibbonPointPresetStale(point, "width", { width: 60 }, contour)).to.equal(
      false
    );
    expect(isRibbonPointPresetStale(point, "width", { width: 70 }, contour)).to.equal(
      true
    );
  });

  it("is stale when the preset states a different projection side", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    applyRibbonWidthPreset(point, 40, { width: 60 });
    const both = { defaultWidth: 40, singleSided: null };
    const left = { defaultWidth: 40, singleSided: "left" };
    expect(
      isRibbonPointPresetStale(point, "width", { width: 60, side: "both" }, both)
    ).to.equal(false);
    expect(
      isRibbonPointPresetStale(point, "width", { width: 60, side: "left" }, both)
    ).to.equal(true);
    expect(
      isRibbonPointPresetStale(point, "width", { width: 60, side: "left" }, left)
    ).to.equal(false);
  });

  it("lifts a width bond when the contour's projection side changes", () => {
    const before = ribbonWithPoint({ preset: { width: "Stem" } });
    const after = structuredClone(before);
    after.contours[0].singleSided = "right";
    liftChangedPresetBindings(before, after);
    expect(getRibbonPointPreset(after.contours[0].points[0], "width")).to.equal(null);
  });

  it("is stale only when the terminal preset states a different shape", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    applyTerminalPreset(point, "serif", SERIF_PRESETS[0]);
    expect(
      isRibbonPointPresetStale(point, "terminal", SERIF_PRESETS[0], {
        defaultWidth: 40,
      })
    ).to.equal(false);
    expect(
      isRibbonPointPresetStale(
        point,
        "terminal",
        { name: "Other", wingLength: 5 },
        {
          defaultWidth: 40,
        }
      )
    ).to.equal(true);
    const sharp = normalizeRibbonPoint({ x: 0, y: 0 });
    applyTerminalPreset(sharp, "sharp", { capAngle: 10, capDistance: 5 });
    expect(
      isRibbonPointPresetStale(
        sharp,
        "terminal",
        { capAngle: 10, capDistance: 5 },
        { defaultWidth: 40 }
      )
    ).to.equal(false);
    expect(
      isRibbonPointPresetStale(
        sharp,
        "terminal",
        { capAngle: 10, capDistance: 6 },
        { defaultWidth: 40 }
      )
    ).to.equal(true);
  });

  it("lifts a width bond when the width changes, and keeps the terminal bond", () => {
    const before = ribbonWithPoint({
      preset: { width: "Stem", terminal: "Egyptian" },
    });
    const after = structuredClone(before);
    after.contours[0].points[0].width = { left: 45, right: 45, linked: true };
    liftChangedPresetBindings(before, after);
    const point = after.contours[0].points[0];
    expect(getRibbonPointPreset(point, "width")).to.equal(null);
    expect(getRibbonPointPreset(point, "terminal")).to.equal("Egyptian");
  });

  it("lifts a terminal bond when the terminal changes", () => {
    const before = ribbonWithPoint({ preset: { terminal: "Wedge" } });
    const after = structuredClone(before);
    setRibbonCapParameters(after.contours[0].points[0], { capStyle: "round" });
    liftChangedPresetBindings(before, after);
    expect(getRibbonPointPreset(after.contours[0].points[0], "terminal")).to.equal(
      null
    );
  });

  it("holds a bound width as a width lock on both sides", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    setRibbonPointTotalWidth(point, 40, 60);
    setRibbonPointPreset(point, "width", "Stem");
    expect(isRibbonSideLocked(point, "left", "width")).to.equal(true);
    expect(isRibbonSideLocked(point, "right", "width")).to.equal(true);
    setRibbonPointTotalWidth(point, 40, 90);
    expect(getRibbonPointWidth(point, 40)).to.equal(60);
    setRibbonPointPreset(point, "width", null);
    expect(isRibbonSideLocked(point, "left", "width")).to.equal(false);
  });

  it("keeps a preset pick through a width edit, and it holds nothing", () => {
    const before = ribbonWithPoint({ presetPick: { width: "Stem" } });
    expect(getRibbonPointPresetPick(before.contours[0].points[0], "width")).to.equal(
      "Stem"
    );
    const after = structuredClone(before);
    const point = after.contours[0].points[0];
    expect(isRibbonSideLocked(point, "left", "width")).to.equal(false);
    setRibbonPointTotalWidth(point, 40, 90);
    liftChangedPresetBindings(before, after);
    expect(getRibbonPointWidth(point, 40)).to.equal(90);
    expect(getRibbonPointPresetPick(point, "width")).to.equal("Stem");
  });

  it("drops a terminal pick when the terminal kind changes", () => {
    const before = ribbonWithPoint({ presetPick: { terminal: "Wedge" } });
    const after = structuredClone(before);
    setRibbonCapParameters(after.contours[0].points[0], { capStyle: "round" });
    liftChangedPresetBindings(before, after);
    expect(getRibbonPointPresetPick(after.contours[0].points[0], "terminal")).to.equal(
      null
    );
  });

  it("sets and clears a pick apart from the bond", () => {
    const point = normalizeRibbonPoint({ x: 0, y: 0 });
    setRibbonPointPresetPick(point, "width", "Stem");
    expect(getRibbonPointPreset(point, "width")).to.equal(null);
    setRibbonPointPresetPick(point, "width", null);
    expect(point).to.not.have.property("presetPick");
  });

  it("keeps every bond when nothing it covers changed", () => {
    const before = ribbonWithPoint({ preset: { width: "Stem" } });
    const after = structuredClone(before);
    after.contours[0].points[0].x = 25;
    liftChangedPresetBindings(before, after);
    expect(getRibbonPointPreset(after.contours[0].points[0], "width")).to.equal("Stem");
  });
});
