import { expect } from "chai";
import { readFileSync } from "node:fs";
import { defaultShortCuts } from "@fontra/core/default-shortcuts.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function savedActions(model) {
  const source = read("../../fontra-core/src/actions.js")
    .replace(/import[\s\S]*?from "[^"]+";/g, "")
    .replace(/export /g, "");
  class ObservableController {
    constructor() {
      this.model = structuredClone(model);
      this.saved = structuredClone(model);
    }
    synchronizeWithLocalStorage() {}
    synchronizeItemWithLocalStorage(id, info) {
      this.model[id] = structuredClone(this.saved[id] ?? info);
    }
    addListener() {}
  }
  return new Function(
    "ObservableController",
    "isMac",
    "defaultShortCuts",
    "assert",
    "isActiveElementTypeable",
    "window",
    `${source}; return {
    actionsCanCollide, getActionIdentifierFromKeyEvent, registerActionCallbacks,
    getActionIdentifiers, getActionInfo, getShortCuts, registerActionInfo,
    snapshot: () => structuredClone(actionInfoController.model),
    loadKeys: () => { loadActionsByBaseKey(); return actionsByBaseKey; }
  };`
  )(
    ObservableController,
    false,
    defaultShortCuts,
    () => {},
    () => false,
    { getSelection: () => "" }
  );
}

describe("shortcut settings", () => {
  it("lets kerning and editor actions share a key, each running in its own view", () => {
    const kerning = "action.kerning.toggle-chip";
    const editor = "action.select-none";
    const { actionsCanCollide } = savedActions({});
    expect(actionsCanCollide(kerning, editor)).to.equal(false);
    expect(actionsCanCollide(editor, kerning)).to.equal(false);
    expect(actionsCanCollide("actions.kerning.tools.hand-tool", editor)).to.equal(
      false
    );
    expect(actionsCanCollide(kerning, "action.kerning.mode.pair")).to.equal(true);
    expect(actionsCanCollide(editor, "action.select-all")).to.equal(true);

    const shortCut = { baseKey: "k" };
    const event = { type: "keydown", key: "k", code: "KeyK", keyCode: 75 };
    for (const [own, other] of [
      [kerning, editor],
      [editor, kerning],
    ]) {
      const view = savedActions({
        [kerning]: { customShortCuts: [shortCut] },
        [editor]: { customShortCuts: [shortCut] },
      });
      view.registerActionCallbacks(own, () => {});
      expect(view.getActionIdentifierFromKeyEvent(event)).to.equal(own);
    }
  });

  it("keeps conflicts with every shared action the kerning view runs", () => {
    const kerning = read("../../views-kerning/src/kerning.js");
    const scene = read("../src/scene-controller.js");
    const sceneActions = scene.slice(
      scene.indexOf("  setupContextMenuActions() {"),
      scene.indexOf("  setupGlyphEditingActions() {")
    );
    expect(kerning).to.include("new SceneController(");
    expect(kerning).not.to.include("setupGlyphEditingActions");
    expect(read("../src/editor.js")).to.include("setupGlyphEditingActions()");
    const shared = [
      ...[...kerning.matchAll(/registerActionCallbacks\(\s*"([^"]+)"/g)],
      ...[...sceneActions.matchAll(/registerAction\(\s*"([^"]+)"/g)],
    ].map((match) => match[1]);
    expect(shared).to.include.members(["action.undo", "action.lock-background-images"]);
    const { actionsCanCollide } = savedActions({});
    for (const id of ["action.decrease-coarse-grid", "action.harmonize-g2"]) {
      expect(actionsCanCollide("action.kerning.toggle-chip", id), id).to.equal(false);
    }
    for (const id of [...shared, "action.export-as.ttf"]) {
      expect(actionsCanCollide("action.kerning.toggle-chip", id), id).to.equal(true);
    }
  });

  it("uses the supplied defaults after reset and for saved records from older versions", () => {
    const registry = savedActions({
      "action.harmonize-g2": { defaultShortCuts: [], customShortCuts: null },
      "actions.tools.pen-tool": { defaultShortCuts: [{ baseKey: "4" }] },
      "actions.tools.knife-tool": { defaultShortCuts: [{ baseKey: "k" }] },
      "action.realtime.snap-diagonals-only": { defaultShortCuts: [{ baseKey: "r" }] },
      "action.harmonize-g3": { customShortCuts: [{ baseKey: "b" }] },
      "action.undo": { defaultShortCuts: [{ baseKey: "z", commandKey: true }] },
    });
    expect(registry.getShortCuts("action.harmonize-g2")).to.deep.equal([
      { commandKey: true, shiftKey: true, baseKey: "b" },
    ]);
    expect(registry.getShortCuts("actions.tools.pen-tool")).to.deep.equal([
      { baseKey: "4" },
    ]);
    expect(registry.getShortCuts("actions.tools.knife-tool")).to.deep.equal([]);
    expect(registry.getShortCuts("action.harmonize-g3")).to.deep.equal([
      { baseKey: "b" },
    ]);
    expect(registry.getShortCuts("action.undo")).to.deep.equal([
      { baseKey: "z", commandKey: true },
    ]);
    const keys = registry.loadKeys();
    expect(keys["4"].map((item) => item.actionIdentifier)).to.deep.equal([
      "actions.tools.pen-tool",
    ]);
    expect(keys).not.to.have.property("k");
    expect(keys).not.to.have.property("r");
    expect(keys.y.map((item) => item.actionIdentifier)).to.deep.equal([
      "action.realtime.snap-diagonals-only",
    ]);
  });

  it("ignores retired saved shortcuts without changing supported custom keys", () => {
    const retired = [
      "actions.glyph-editor-appearance.fontra.distance-angle",
      "actions.glyph-editor-appearance.fontra.manhattan-distance",
      "actions.glyph-editor-appearance.fontra.ribbon.width-shading",
      "actions.glyph-editor-appearance.fontra.skeleton.width-shading",
      "action.realtime.width-stop",
      "action.realtime.insertion-point",
    ];
    const customShortCuts = [{ baseKey: "j", shiftKey: true }];
    const registry = savedActions(
      Object.fromEntries([
        ...retired.map((id) => [id, { defaultShortCuts: [{ baseKey: "w" }] }]),
        ["action.realtime.tension-aware", { customShortCuts }],
      ])
    );
    expect(registry.getActionIdentifiers()).to.deep.equal([
      "action.realtime.tension-aware",
    ]);
    for (const id of retired) {
      registry.registerActionInfo(id, { defaultShortCuts: [{ baseKey: "w" }] });
      expect(registry.getActionInfo(id)).to.equal(undefined);
      expect(registry.getShortCuts(id)).to.deep.equal([]);
    }
    expect(registry.getShortCuts("action.realtime.tension-aware")).to.deep.equal(
      customShortCuts
    );
    expect(registry.loadKeys()).not.to.have.property("w");
  });

  it("migrates renamed shortcut records before opening an editor", () => {
    const customShortCuts = [{ baseKey: "p", shiftKey: true }];
    const registry = savedActions({
      "action.realtime.fixed-rib": {
        titleKey: "shortcuts.realtime.fixed-rib",
        customShortCuts,
      },
      "actions.tools.skeleton-pen-tool": {
        titleKey: "editor.skeleton-pen-tool",
        customShortCuts: [],
      },
      "actions.glyph-editor-appearance.fontra.skeleton.rib-points": {
        titleKey: "Skeleton ribs",
      },
      "action.realtime.independent-rib": { customShortCuts },
      "action.realtime.independent-edge-point": { customShortCuts: [] },
      "action.realtime.fixed-rib-compress": { customShortCuts },
      "action.realtime.fixed-edge-point-compress": {
        defaultShortCuts: [{ baseKey: "s" }],
      },
      "action.realtime.rib-tangent": { customShortCuts },
      "action.realtime.edge-point-tangent": {
        customShortCuts: null,
        defaultShortCuts: [{ baseKey: "z" }],
      },
    });
    expect(registry.getActionIdentifiers()).to.have.members([
      "action.realtime.fixed-edge-point",
      "actions.tools.ribbon-pen-tool",
      "actions.glyph-editor-appearance.fontra.ribbon.edge-point-points",
      "action.realtime.independent-edge-point",
      "action.realtime.fixed-edge-point-compress",
      "action.realtime.edge-point-tangent",
    ]);
    expect(registry.getActionInfo("action.realtime.fixed-edge-point")).to.include({
      titleKey: "shortcuts.realtime.fixed-edge-point",
    });
    expect(registry.getShortCuts("action.realtime.fixed-edge-point")).to.deep.equal(
      customShortCuts
    );
    registry.registerActionInfo("action.realtime.fixed-edge-point", {
      titleKey: "shortcuts.realtime.fixed-edge-point",
      topic: "0055-action-topics.realtime-hotkeys",
      defaultShortCuts: [{ baseKey: "d" }],
    });
    expect(registry.getShortCuts("action.realtime.fixed-edge-point")).to.deep.equal(
      customShortCuts
    );
    expect(
      registry.getShortCuts("action.realtime.independent-edge-point")
    ).to.deep.equal([]);
    expect(registry.getShortCuts("actions.tools.ribbon-pen-tool")).to.deep.equal([]);
    expect(
      registry.getShortCuts("action.realtime.fixed-edge-point-compress")
    ).to.deep.equal(customShortCuts);
    expect(registry.getShortCuts("action.realtime.edge-point-tangent")).to.deep.equal([
      { baseKey: "z" },
    ]);
    expect(registry.getActionInfo("actions.tools.ribbon-pen-tool").titleKey).to.equal(
      "editor.ribbon-pen-tool"
    );
    const reset = registry.snapshot();
    reset["action.realtime.fixed-edge-point"].customShortCuts = undefined;
    const reloaded = savedActions(JSON.parse(JSON.stringify(reset)));
    expect(reloaded.getShortCuts("action.realtime.fixed-edge-point")).to.deep.equal([
      { baseKey: "d" },
    ]);
  });
});
