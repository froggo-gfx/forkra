import { FONTRA_INTERNAL_KEY } from "@fontra/core/fontra-internal-schema.js";
import {
  DEFAULT_SERIF_PRESET,
  DEFAULT_RIBBON_WIDTH,
  SERIF_PRESETS,
  RIBBON_SOURCE_DEFAULT_FALLBACKS,
  RIBBON_SOURCE_DEFAULT_KEYS,
  applyRibbonWidthPreset,
  applyTerminalPreset,
  defaultSerifPresetList,
  hasRibbonSerifShape,
  getRibbonBaseWidthForCase,
  getRibbonGlyphCase,
  getSourceRibbonDefaultsValue,
  getTerminalPresetFields,
  getTerminalPresetSourceKey,
  normalizeRibbonSourceDefaults,
  normalizeTerminalPreset,
  setSourceRibbonDefaultsValues,
} from "@fontra/core/ribbon-model.js";
import { expect } from "chai";

function makeSource(defaults) {
  const source = {};
  if (defaults !== undefined) {
    source.customData = {
      [FONTRA_INTERNAL_KEY]: {
        schemaVersion: 1,
        ribbonDefaults: defaults,
      },
    };
  }
  return source;
}

describe("ribbon-source-defaults", () => {
  it("returns an empty preset list for an unknown / empty source", () => {
    const source = makeSource();
    expect(
      getSourceRibbonDefaultsValue(
        source,
        RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS,
        "fallback"
      )
    ).to.deep.equal([]);
  });

  it("returns the stored value for a known key", () => {
    const source = makeSource({
      widthPresets: [{ name: "Base", width: 77, side: "both", case: "uppercase" }],
    });
    expect(
      getSourceRibbonDefaultsValue(source, RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS, [])
    ).to.deep.equal([{ name: "Base", width: 77, side: "both", case: "uppercase" }]);
  });

  it("creates fontra.internal with schemaVersion and ribbonDefaults on set", () => {
    const source = makeSource();
    const presets = [{ name: "Base", width: 90, side: "both", case: "uppercase" }];
    const changed = setSourceRibbonDefaultsValues(source, {
      [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]: presets,
    });
    expect(changed).to.equal(true);
    const internal = source.customData[FONTRA_INTERNAL_KEY];
    expect(internal.schemaVersion).to.equal(1);
    expect(internal.ribbonDefaults.widthPresets).to.deep.equal(presets);
  });

  it("returns false and does not mutate when only unknown keys are set", () => {
    const source = makeSource();
    const changed = setSourceRibbonDefaultsValues(source, {
      notAKnownKey: 5,
    });
    expect(changed).to.equal(false);
    expect(source.customData).to.equal(undefined);
  });

  it("normalization preserves custom cap profile arrays", () => {
    const normalized = normalizeRibbonSourceDefaults({
      capProfiles: { sharp: [{ name: "a", angle: 10 }] },
    });
    expect(normalized.capProfiles.sharp).to.deep.equal([{ name: "a", angle: 10 }]);
  });

  it("normalization creates capProfiles containers and an empty width preset list", () => {
    const normalized = normalizeRibbonSourceDefaults(undefined);
    expect(normalized.capProfiles.sharp).to.deep.equal([]);
    expect(normalized.capProfiles.round).to.deep.equal([]);
    expect(normalized.widthPresets).to.deep.equal([]);
  });

  it("resolves glyph case: lowercase -> lowercase", () => {
    expect(getRibbonGlyphCase("a")).to.equal("lowercase");
  });

  it("resolves glyph case: uppercase -> uppercase", () => {
    expect(getRibbonGlyphCase("A")).to.equal("uppercase");
  });

  it("resolves glyph case with suffix via base glyph name", () => {
    expect(getRibbonGlyphCase("a.alt")).to.equal("lowercase");
  });

  it("falls back to uppercase for an unknown glyph", () => {
    expect(getRibbonGlyphCase("nonexistentglyph123")).to.equal("uppercase");
  });

  it("exposes a fallback for every default key", () => {
    for (const key of Object.values(RIBBON_SOURCE_DEFAULT_KEYS)) {
      expect(RIBBON_SOURCE_DEFAULT_FALLBACKS).to.have.property(key);
    }
  });
});

describe("ribbon width presets", () => {
  it("turns a legacy base/horizontal/contrast/custom block into four presets", () => {
    const normalized = normalizeRibbonSourceDefaults({
      widthDefaults: { uppercase: { base: 60, horizontal: 50, contrast: 40 } },
      widthProfiles: { uppercase: [{ name: "Stem", value: 35 }] },
    });
    const uppercasePresets = normalized.widthPresets.filter(
      (preset) => preset.case === "uppercase"
    );
    expect(uppercasePresets).to.have.lengthOf(4);
    expect(
      uppercasePresets.map((preset) => preset.width).sort((a, b) => a - b)
    ).to.deep.equal([35, 40, 50, 60]);
    expect(uppercasePresets.every((preset) => preset.side === "both")).to.equal(true);
  });

  it("drops the legacy distribution default entirely", () => {
    const normalized = normalizeRibbonSourceDefaults({
      widthDefaults: { uppercase: { base: 60, distribution: 25 } },
    });
    expect(normalized).to.not.have.property("widthDefaults");
    for (const preset of normalized.widthPresets) {
      expect(preset).to.not.have.property("distribution");
    }
    for (const key of Object.keys(RIBBON_SOURCE_DEFAULT_KEYS)) {
      expect(key.toLowerCase()).to.not.include("distribution");
    }
  });

  it("leaves an already-migrated preset list alone, even if empty", () => {
    const normalized = normalizeRibbonSourceDefaults({ widthPresets: [] });
    expect(normalized.widthPresets).to.deep.equal([]);
  });

  it("applies a both-side preset to the point's total width", () => {
    const point = { width: { left: 10, right: 10 } };
    applyRibbonWidthPreset(point, DEFAULT_RIBBON_WIDTH, {
      name: "Base",
      width: 60,
      side: "both",
      case: "uppercase",
    });
    expect(point.width.left + point.width.right).to.equal(60);
  });

  it("applies a left-projection preset to the point's total width", () => {
    const point = { width: { left: 10, right: 40 } };
    applyRibbonWidthPreset(point, DEFAULT_RIBBON_WIDTH, {
      name: "Stem",
      width: 70,
      side: "left",
      case: "uppercase",
    });
    expect(point.width.left + point.width.right).to.equal(70);
  });

  it("resolves the base width for a case from its named preset", () => {
    const source = makeSource({
      widthPresets: [
        { name: "Base", width: 77, side: "both", case: "uppercase" },
        { name: "Base", width: 55, side: "both", case: "lowercase" },
      ],
    });
    expect(getRibbonBaseWidthForCase(source, "uppercase")).to.equal(77);
    expect(getRibbonBaseWidthForCase(source, "lowercase")).to.equal(55);
  });

  it("falls back to the module default width when no Base preset is stored", () => {
    const source = makeSource({ widthPresets: [] });
    expect(getRibbonBaseWidthForCase(source, "uppercase")).to.equal(
      DEFAULT_RIBBON_WIDTH
    );
  });
});

describe("ribbon source defaults for serifs", () => {
  it("reads the serif seed fallbacks from an empty source", () => {
    const source = makeSource();
    for (const [key, expected] of [["CUSTOM_SERIFS", defaultSerifPresetList()]]) {
      expect(
        getSourceRibbonDefaultsValue(
          source,
          RIBBON_SOURCE_DEFAULT_KEYS[key],
          RIBBON_SOURCE_DEFAULT_FALLBACKS[RIBBON_SOURCE_DEFAULT_KEYS[key]]
        )
      ).to.deep.equal(expected);
    }
  });

  it("writes and deep-clones serif presets", () => {
    const source = makeSource();
    const customSerifs = [{ name: "Slab foot", wingLength: 30 }];
    setSourceRibbonDefaultsValues(source, {
      [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS]: customSerifs,
    });
    customSerifs[0].wingLength = 99;

    expect(
      getSourceRibbonDefaultsValue(source, RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS, [])
    ).to.deep.equal([
      ...defaultSerifPresetList(),
      { name: "Slab foot", wingLength: 30 },
    ]);
  });

  it("defaults to absolute units", () => {
    const normalized = normalizeRibbonSourceDefaults({});
    expect(normalized.serifDefaults.unitsMode).to.equal("absolute");
  });

  it("keeps a stored units mode", () => {
    const normalized = normalizeRibbonSourceDefaults({
      serifDefaults: { unitsMode: "normalized" },
    });
    expect(normalized.serifDefaults.unitsMode).to.equal("normalized");
  });

  it("rejects an unknown units mode", () => {
    const normalized = normalizeRibbonSourceDefaults({
      serifDefaults: { unitsMode: "percent" },
    });
    expect(normalized.serifDefaults.unitsMode).to.equal("absolute");
  });
});

describe("terminal presets", () => {
  it("routes each of the other three types to its own source-defaults key", () => {
    expect(getTerminalPresetSourceKey("sharp")).to.equal(
      RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_SHARP
    );
    expect(getTerminalPresetSourceKey("round")).to.equal(
      RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_ROUNDED
    );
    expect(getTerminalPresetSourceKey("drop")).to.equal(
      RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP
    );
    expect(getTerminalPresetSourceKey("serif")).to.equal(
      RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS
    );
    expect(getTerminalPresetSourceKey("flat")).to.equal(null);
  });

  it("names the shape fields each of the other three types stores", () => {
    expect(getTerminalPresetFields("sharp")).to.deep.equal(["capAngle", "capDistance"]);
    expect(getTerminalPresetFields("round")).to.deep.equal([
      "capRadiusRatio",
      "capTension",
    ]);
    expect(getTerminalPresetFields("drop")).to.deep.equal([
      "capBallRatio",
      "capBallShape",
      "capBallEasing",
      "capBallEaseCurvature",
    ]);
    expect(getTerminalPresetFields("flat")).to.equal(null);
  });

  it("reads an existing serif preset as type serif, unchanged", () => {
    const normalized = normalizeTerminalPreset("serif", DEFAULT_SERIF_PRESET);
    expect(normalized.type).to.equal("serif");
    for (const field of Object.keys(DEFAULT_SERIF_PRESET)) {
      if (field === "name") continue;
      expect(normalized[field]).to.deep.equal(DEFAULT_SERIF_PRESET[field]);
    }
  });

  it("stores and applies a sharp preset", () => {
    const point = { capStyle: "round" };
    applyTerminalPreset(
      point,
      "sharp",
      normalizeTerminalPreset("sharp", { name: "Cut", capAngle: 12, capDistance: 8 })
    );
    expect(point.capStyle).to.equal("sharp");
    expect(point.capAngle).to.equal(12);
    expect(point.capDistance).to.equal(8);
  });

  it("stores and applies a round preset", () => {
    const point = { capStyle: "flat" };
    applyTerminalPreset(
      point,
      "round",
      normalizeTerminalPreset("round", {
        name: "Soft",
        capRadiusRatio: 0.3,
        capTension: 0.6,
      })
    );
    expect(point.capStyle).to.equal("round");
    expect(point.capRadiusRatio).to.equal(0.3);
    expect(point.capTension).to.equal(0.6);
  });

  it("stores and applies a drop preset", () => {
    const point = { capStyle: "sharp" };
    applyTerminalPreset(
      point,
      "drop",
      normalizeTerminalPreset("drop", {
        name: "Ball",
        capBallRatio: 1.5,
        capBallShape: 0.4,
        capBallEasing: 0.2,
        capBallEaseCurvature: 0.7,
      })
    );
    expect(point.capStyle).to.equal("drop");
    expect(point.capBallRatio).to.equal(1.5);
    expect(point.capBallShape).to.equal(0.4);
    expect(point.capBallEasing).to.equal(0.2);
    expect(point.capBallEaseCurvature).to.equal(0.7);
  });

  it("changes a point's kind to the preset's type when it was something else", () => {
    const point = { capStyle: "round", capRadiusRatio: 0.5, capTension: 0.5 };
    applyTerminalPreset(
      point,
      "serif",
      normalizeTerminalPreset("serif", SERIF_PRESETS[0])
    );
    expect(point.capStyle).to.equal("serif");
  });

  it("never writes a edgePoint angle lock or lock mode from a sharp preset", () => {
    const point = {
      capStyle: "flat",
      edgePointAngleLock: "vertical",
      edgePointAngleLockMode: "edgePoint",
    };
    applyTerminalPreset(
      point,
      "sharp",
      normalizeTerminalPreset("sharp", { name: "Cut", capAngle: 5, capDistance: 5 })
    );
    expect(point.edgePointAngleLock).to.equal("vertical");
    expect(point.edgePointAngleLockMode).to.equal("edgePoint");
  });

  it("round-trips a drop preset list through source defaults", () => {
    const source = {};
    const presets = [
      normalizeTerminalPreset("drop", {
        name: "Ball",
        capBallRatio: 1.4,
        case: "lowercase",
      }),
    ];
    setSourceRibbonDefaultsValues(source, {
      [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP]: presets,
    });
    expect(
      getSourceRibbonDefaultsValue(
        source,
        RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_CAP_DROP,
        []
      )
    ).to.deep.equal(presets);
  });
});

describe("the Default serif preset", () => {
  const serifList = (source) =>
    getSourceRibbonDefaultsValue(source, RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS);

  it("is in every master's list, once per case, whatever the master stored", () => {
    const own = { name: "Mine", case: "uppercase", wingLength: 5 };
    for (const stored of [undefined, [], [own]]) {
      const source = {};
      if (stored) {
        setSourceRibbonDefaultsValues(source, {
          [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS]: stored,
        });
      }
      const list = serifList(source);
      for (const glyphCase of ["uppercase", "lowercase"]) {
        const named = list.filter(
          (preset) => preset.case === glyphCase && preset.name === "Default"
        );
        expect(named).to.have.length(1);
        expect(normalizeTerminalPreset("serif", named[0]).left.wingLength).to.equal(20);
      }
      expect(list.some((preset) => preset.name === "Mine")).to.equal(!!stored?.length);
    }
  });

  it("keeps a Default the master has changed", () => {
    const source = {};
    setSourceRibbonDefaultsValues(source, {
      [RIBBON_SOURCE_DEFAULT_KEYS.CUSTOM_SERIFS]: [
        { name: "Default", case: "uppercase", wingLength: 7 },
      ],
    });
    const upper = serifList(source).find(
      (preset) => preset.case === "uppercase" && preset.name === "Default"
    );
    expect(upper.wingLength).to.equal(7);
  });
});

describe("hasRibbonSerifShape", () => {
  it("is false for a point that never held a serif, and true once it did", () => {
    const point = { x: 0, y: 0, capStyle: "butt" };
    expect(hasRibbonSerifShape(point)).to.equal(false);
    applyTerminalPreset(point, "serif", SERIF_PRESETS[0]);
    point.capStyle = "round";
    expect(hasRibbonSerifShape(point)).to.equal(true);
  });
});
