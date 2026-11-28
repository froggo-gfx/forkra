import { expect } from "chai";
import { applyChange } from "@fontra/core/changes.js";
import { VarPackedPath } from "@fontra/core/var-path.js";

class StubElement {}
const noop = () => {};
const stubGlobals = {
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  HTMLElement: StubElement,
  SVGElement: StubElement,
  HTMLTextAreaElement: StubElement,
  CSSStyleSheet: class {
    replaceSync() {}
  },
  customElements: { define: noop, get: noop },
  document: {
    activeElement: null,
    addEventListener: noop,
    createElement: () => ({
      style: {},
      dataset: {},
      classList: { add: noop },
      setAttribute: noop,
      appendChild: noop,
      append: noop,
      addEventListener: noop,
    }),
    documentElement: { style: {} },
    head: { appendChild: noop },
    body: { appendChild: noop },
    adoptedStyleSheets: [],
  },
  window: {
    addEventListener: noop,
    getSelection: () => ({ toString: () => "" }),
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    location: { search: "", pathname: "/", href: "http://localhost/" },
  },
};
for (const [name, value] of Object.entries(stubGlobals)) {
  globalThis[name] ??= value;
}

const { default: TransformationPanel } = await import("../src/panel-transformation.js");
const { EditBehaviorFactory } = await import("../src/edit-behavior.js");
const { doPerformAction, getActionIdentifierFromKeyEvent } =
  await import("@fontra/core/actions.js");

function notdefPath() {
  const path = new VarPackedPath();
  path.appendUnpackedContour({
    isClosed: true,
    points: [
      { x: 32, y: 700 },
      { x: 32, y: 1 },
      { x: 359, y: 1 },
      { x: 359, y: 700 },
    ],
  });
  path.appendUnpackedContour({
    isClosed: true,
    points: [
      { x: 72, y: 660 },
      { x: 319, y: 660 },
      { x: 319, y: 41 },
      { x: 72, y: 41 },
    ],
  });
  return path;
}

function makePanel() {
  const path = notdefPath();
  const layerGlyph = {
    path,
    components: [],
    anchors: [],
    guidelines: [],
    customData: {},
  };
  const controller = { instance: { path, components: [], anchors: [] } };
  const panel = Object.create(TransformationPanel.prototype);
  panel.pathOperations = {};
  panel.transformParameters = { customDistributionSpacing: null };
  panel.fontController = { getBackgroundImageBoundsFunc: noop };
  panel.sceneController = {
    selection: new Set(["point/0", "point/3", "point/6"]),
    sceneSettings: { editLayerName: "default" },
    selectedTool: { scalingEditBehavior: false },
    sceneModel: { getSelectedStaticGlyphController: async () => controller },
    getStaticGlyphControllers: async () => ({ default: controller }),
    getEditingLayerFromGlyphLayers: (layers) => layers,
    editGlyph: async (editFunc) => editFunc(noop, { layers: { default: layerGlyph } }),
  };
  panel.registerActions();
  return { panel, path };
}

const xValues = (path) => [0, 3, 6].map((index) => path.getPoint(index).x);

afterEach(() => {
  delete window.event;
  delete window.coarseGridSpacing;
  delete window._fontraMouseTracker;
});

describe("distribute horizontally on the .notdef glyph", () => {
  it("gives 32, 359, 196 from the panel button", async () => {
    const { panel, path } = makePanel();
    await panel.moveObjects(distributeDescriptor(panel));
    expect(xValues(path)).to.deep.equal([32, 359, 196]);
  });

  it("gives the same result from Ctrl+Shift+Alt+T with the coarse grid on", async () => {
    const { panel, path } = makePanel();
    const keyDown = {
      type: "keydown",
      key: "T",
      code: "KeyT",
      keyCode: 84,
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
      metaKey: false,
      repeat: false,
    };
    const identifier = getActionIdentifierFromKeyEvent(keyDown);
    expect(identifier).to.equal(
      "action.selection-transformation.distribute.horizontally"
    );
    let finished;
    const original = panel.moveObjects;
    panel.moveObjects = (...args) => (finished = original.apply(panel, args));
    window.coarseGridSpacing = 10;
    window.event = keyDown;
    doPerformAction(identifier, {});
    await finished;
    expect(xValues(path)).to.deep.equal([32, 359, 196]);
    expect(path.getPoint(6).y).to.equal(41);
  });
});

describe("Ctrl during a mouse drag", () => {
  function dragFrame(event, { tracking = true } = {}) {
    window.coarseGridSpacing = 10;
    window.event = event;
    if (tracking) {
      window._fontraMouseTracker = {};
    }
    const path = notdefPath();
    const glyph = { path, components: [], anchors: [], guidelines: [], customData: {} };
    const behavior = new EditBehaviorFactory(glyph, new Set(["point/0"]), false, {
      targetEntries: [],
    }).getBehavior("default");
    applyChange(glyph, behavior.makeChangeForDelta({ x: 1, y: 0 }));
    return path.getPoint(0).x;
  }

  it("snaps to the grid on a mouse move", () => {
    expect(dragFrame({ type: "mousemove", ctrlKey: true })).to.equal(30);
  });

  it("snaps as soon as Ctrl goes down, before the mouse moves", () => {
    expect(dragFrame({ type: "keydown", key: "Control", ctrlKey: true })).to.equal(30);
  });

  it("stays on the grid on the release, after the tracker has let go", () => {
    const release = { type: "mouseup", ctrlKey: true };
    expect(dragFrame(release, { tracking: false })).to.equal(30);
  });

  it("leaves the grid when Ctrl comes up", () => {
    expect(dragFrame({ type: "keyup", key: "Control", ctrlKey: false })).to.equal(33);
  });
});

function distributeDescriptor(panel) {
  let descriptor;
  const original = panel.moveObjects;
  panel.moveObjects = (d) => (descriptor = d);
  doPerformAction("action.selection-transformation.distribute.horizontally", {});
  panel.moveObjects = original;
  return descriptor;
}
