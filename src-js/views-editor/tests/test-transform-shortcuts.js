import { expect } from "chai";
import { readFileSync } from "node:fs";
import { Transform } from "@fontra/core/transform.js";
import { strings } from "@fontra/core/assets/lang/en.js";

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

describe("transform shortcuts", () => {
  it("registers independent G2 and G3 commands with explicit continuity", () => {
    const source = read("scene-controller.js");
    const registrations = source.slice(
      source.indexOf('    registerAction("action.harmonize",'),
      source.lastIndexOf("  }", source.indexOf("  setAutoViewBox("))
    );
    const actions = {};
    const calls = [];
    new Function("registerAction", "topic", registrations).call(
      { doHarmonize: (options) => calls.push(options) },
      (id, info, callback) => {
        actions[id] = { info, callback };
      },
      "0030-action-topics.menu.edit"
    );
    for (const [id, useG3] of [
      ["action.harmonize-g2", false],
      ["action.harmonize-g3", true],
    ]) {
      expect(actions, id).to.have.property(id);
      actions[id].callback();
      expect(calls.at(-1)).to.deep.equal({ useG3 });
      expect(strings[actions[id].info.titleKey || id]).to.be.a("string");
    }
  });

  it("exposes both flips under Selection Transformations with the correct axes", () => {
    const source = read("panel-transformation.js");
    const method = source.slice(
      source.indexOf("  registerActions() {"),
      source.indexOf("  _rowIcon(")
    );
    const actions = {};
    const dependencies = {
      registerAction: (id, info, callback) => {
        actions[id] = { info, callback };
      },
      Transform,
      translate: (key) => strings[key] || key,
      ...Object.fromEntries(
        [
          "alignLeft",
          "alignCenter",
          "alignRight",
          "alignTop",
          "alignMiddle",
          "alignBottom",
          "distributeHorizontally",
          "distributeVertically",
        ].map((name) => [name, () => {}])
      ),
    };
    const panel = {
      pathOperations: {},
      transformSelection: (factory) => factory().transformPoint(10, 20),
    };
    new Function(...Object.keys(dependencies), `return ({${method}}).registerActions;`)(
      ...Object.values(dependencies)
    ).call(panel);
    for (const [direction, expected] of [
      ["horizontally", [-10, 20]],
      ["vertically", [10, -20]],
    ]) {
      const id = `action.selection-transformation.flip.${direction}`;
      expect(actions, id).to.have.property(id);
      expect(actions[id].callback()).to.deep.equal(expected);
      expect(actions[id].info.topic).to.equal(
        "0070-action-topics.selection-transformations"
      );
      expect(strings[actions[id].info.titleKey]).to.be.a("string");
    }
  });

  it("uses ordinary marquee transforms while X is held", async () => {
    const source = read("edit-tools-pointer.js");
    const method = source.slice(
      source.indexOf("  async handleBoundsTransformSelection("),
      source.indexOf("  getRotationHandle(")
    );
    const selectedEntries = [];
    const behaviors = [];
    const ribbonEntry = {};
    class EditBehaviorFactory {
      constructor(layer, selection, scaling, { targetEntries }) {
        selectedEntries.push(targetEntries);
      }
      getTransformBehavior(name) {
        behaviors.push(name);
        return {};
      }
    }
    const dependencies = {
      EditBehaviorFactory,
      getRibbonData: () => null,
      makeRibbonPointTargetEntry: () => ribbonEntry,
      makeRibbonModifierOptions: () => ({}),
      getPinPoint: () => ({ x: 0, y: 0 }),
      ChangeCollector: { fromChanges() {} },
      consolidateChanges() {},
      translate: (key) => key,
      makeRibbonTensionAwareTransformEntry: () => ({ legacy: true }),
      createTensionAwareTransformEntries: () => [{ legacy: true }],
      TENSION_AWARE_SCALE_BEHAVIOR_NAME: "tension-aware-scale",
    };
    const transform = new Function(
      ...Object.keys(dependencies),
      `return ({${method}}).handleBoundsTransformSelection`
    )(...Object.values(dependencies));
    const layer = {};
    const bounds = { xMin: 0, yMin: 0, xMax: 100, yMax: 100 };
    const sceneController = {
      sceneSettings: { editLayerName: "a" },
      sceneModel: {
        clickedTransformSelectionHandle: "middle-right",
        getSelectedStaticGlyphController: async () => ({
          getSelectionBounds: () => bounds,
        }),
      },
      getStaticGlyphControllers: async () => ({}),
      getEditingLayerFromGlyphLayers: () => ({ a: layer }),
      selectedGlyphPoint: () => ({ x: 100, y: 50 }),
      editGlyph: (callback) => callback(() => {}, { layers: { a: { glyph: layer } } }),
    };
    for (const tensionAwareMode of [false, true]) {
      await transform.call(
        { sceneController, tensionAwareMode, editor: { fontController: {} } },
        new Set(),
        (async function* () {})(),
        {}
      );
    }
    expect(selectedEntries).to.deep.equal([[ribbonEntry], [ribbonEntry]]);
    expect(behaviors).to.deep.equal(["default", "default"]);
  });
});
