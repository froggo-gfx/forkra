import assert from "node:assert/strict";
import { aggregateStale, countMedianContributors } from "../src/results-model.js";
import { medianDroppingOutliers, medianOfValues } from "@fontra/core/autokern-cache.js";
import { classSpread } from "@fontra/core/autokern-classes.js";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as inputTokens from "../src/input-tokens.js";
import { PairTable } from "../src/pair-table.js";
import {
  retainVisible,
  selectRange,
  selectRow,
} from "@fontra/web-components/table-selection.js";
import { layoutPairPreview, normalizePairsPerRow } from "../src/pair-preview-layout.js";
import {
  deltaBoundsForTab,
  splitZeroWrites,
  tableEntries,
  explicitPairExists,
  hiddenFromCacheEntry,
  passesNumericFilters,
  pairMatchesGlyphset,
  rowMatchesRelationships,
  rowVisibleForHiddenState,
  valuesForDisplay,
} from "../src/results-model.js";

const source = readFileSync(
  process.env.KERNING_CONTROLLER_SOURCE ||
    new URL("../src/kerning.js", import.meta.url),
  "utf8"
);
const classSource = source
  .slice(
    source.indexOf("export class KerningViewController"),
    source.indexOf("const GLYPH_LIST_TRUNCATE_AT")
  )
  .replace("export class", "class")
  .replaceAll("import.meta.url", JSON.stringify(import.meta.url));
const tableIconButtonSource = source.slice(
  source.indexOf("function tableIconButton()"),
  source.indexOf("function actionSlotSpacer()")
);
const controllerSource = `${tableIconButtonSource}\n${classSource}\nKerningViewController;`;
const tbody = {
  _textContent: "",
  children: [],
  get textContent() {
    return this._textContent;
  },
  set textContent(value) {
    this._textContent = value;
    if (value === "") {
      this.children = [];
    }
  },
  appendChild(row) {
    this.children.push(row);
  },
};
const frames = [];
const Controller = vm.runInNewContext(controllerSource, {
  ViewController: class {},
  performance,
  console,
  PairTable,
  translate: (key) => key,
  ...inputTokens,
  retainVisible,
  aggregateStale,
  classSpread,
  countMedianContributors,
  medianDroppingOutliers,
  medianOfValues,
  explicitPairExists,
  hiddenFromCacheEntry,
  selectRange,
  selectRow,
  passesNumericFilters,
  deltaBoundsForTab,
  splitZeroWrites,
  tableEntries,
  pairMatchesGlyphset,
  rowMatchesRelationships,
  rowVisibleForHiddenState,
  valuesForDisplay,
  rowId: (source, left, right) => JSON.stringify([source, left, right]),
  AUTOKERN_PREVIEW_EXCLUDED_CUSTOM_DATA_KEY: "fontra.autokernPreviewExcluded",
  pairKey: (left, right) => `${left}/${right}`,
  layoutPairPreview,
  normalizePairsPerRow,
  requestAnimationFrame: (callback) => {
    frames.push(callback);
    return frames.length;
  },
  document: {
    querySelector: (selector) =>
      selector === "#kerning-pairtable-body" ? tbody : null,
    querySelectorAll: () => [],
    createElement: (tagName) => ({
      tagName,
      attributes: {},
      children: [],
      style: {},
      classList: { toggle() {} },
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
      appendChild(child) {
        this.children.push(child);
      },
    }),
  },
});

test("table and preview callbacks remain methods of the actual controller", () => {
  for (const name of [
    "renderPairTable",
    "handlePreviewPairModifierClick",
    "previewFilterPairs",
    "pairMatchesInputScope",
    "isLeftClassed",
    "isRightClassed",
    "bucketForPair",
    "wouldShadowClassCell",
    "describeShadowedClassCell",
    "overrideDivergence",
    "isOverrideCandidate",
    "updateNonUnicodeNote",
  ]) {
    assert.equal(typeof Controller.prototype[name], "function", name);
  }
});

test("Shift-click rerenders through the restored table renderer and toggles he/el", () => {
  const view = Object.create(Controller.prototype);
  let previews = 0;
  Object.assign(view, {
    _chipMode: "phrase",
    _previewPairSelections: new Map(),
    _previewPairsChip: {},
    _previewPairsChipLabel: {},
    autokernCache: new Map(),
    hiddenClassRuleIds: new Set(),
    autokernAppliedPairs: new Set(),
    kerningController: {
      kernData: {},
      leftPairGroupMapping: {},
      rightPairGroupMapping: {},
    },
    fontController: { glyphMap: { h: [104], e: [101], l: [108] }, characterMap: {} },
    autokernFiltersController: {
      model: {
        glyphName: "h, e, l",
        side: "both",
        unicodeTypes: ["lowercase"],
        relationships: ["unique-unique"],
      },
    },
    autokernParamsController: { model: { threshold: 0, groupThreshold: 0 } },
    resultSelection: { selected: new Set() },
    sceneModel: {
      positionedLines: [{ glyphs: [..."hello"].map((glyphName) => ({ glyphName })) }],
    },
    canvasController: { requestUpdate() {} },
    renderAutokernStatus() {},
    renderStaleSection() {},
    renderAnalyticsSection() {},
    activeSourceIdentifier: () => "source",
    syncSelectAllCheckboxes() {},
    refreshResetArmState() {},
    updatePairPreview: () => {
      previews++;
    },
  });
  const hit = { lineIndex: 0, glyphIndex: 1 };
  view.handlePreviewPairModifierClick(hit);
  assert.equal(JSON.stringify(view.previewFilterPairs()), '[["h","e"],["e","l"]]');
  assert.equal(view.pairMatchesInputScope("h", "e"), true);
  assert.equal(view.pairMatchesInputScope("e", "h"), false);
  assert.equal(view.pairMatchesInputScope("l", "l"), false);
  assert.equal(view._previewPairsChip.hidden, false);
  view.handlePreviewPairModifierClick(hit);
  assert.equal(view.previewFilterPairs().length, 0);
  assert.equal(view._previewPairsChip.hidden, true);
  assert.equal(view.pairMatchesInputScope("e", "h"), true);
  assert.equal(previews, 2);
  view.handlePreviewPairModifierClick(hit);
  assert.equal(view._previewPairSelections.size, 1);
  view.clearPreviewPairSelection();
  assert.equal(view._previewPairSelections.size, 0);
});

function makeFakePairTable() {
  const table = { calls: [], rows: [] };
  table.setRows = (items, renderRow, options) => {
    table.calls.push({ items, options });
    table.rows = items.map((item, index) => renderRow(item, index));
  };
  return table;
}

test("ticket 20: the table's window gets every item, its row ID and its row builder", () => {
  const view = Object.create(Controller.prototype);
  const table = makeFakePairTable();
  Object.assign(view, {
    pairTableItemAt: (item) => item,
    pairTableRowIdAt: (item) => item.sortId,
    _pairTable: table,
    _pairTableItems: Array.from({ length: 235 }, (_, id) => ({
      sortId: String(id),
      renderKind: id % 2 ? "pair" : "class-rule",
      row: { id, kind: "pair" },
      group: { id, kind: "class" },
    })),
    _pairTableResetWindow: true,
    _pairTableLoadStatus: {},
    buildPairRowElement: (row) => row,
    buildClassSummaryRowElement: (group) => group,
    syncSelectAllCheckboxes() {},
  });

  view.renderPairTableWindow();
  assert.equal(table.calls.length, 1);
  assert.equal(table.calls[0].items.length, 235);
  assert.equal(table.calls[0].options.rowId(view._pairTableItems[7]), "7");
  assert.equal(table.rows[0].kind, "class");
  assert.equal(table.rows[1].kind, "pair");
  assert.equal(table.calls[0].options.resetWindow, true);
  view.renderPairTableWindow();
  assert.equal(table.calls[1].options.resetWindow, false);
  assert.equal(view._pairTableLoadStatus.textContent, "235 of 235 pairs");
});

test("ticket 21: select-all covers every admitted row, in and out of the window", () => {
  const view = Object.create(Controller.prototype);
  const table = makeFakePairTable();
  Object.assign(view, {
    pairTableItemAt: (item) => item,
    pairTableRowIdAt: (item) => item.sortId,
    _pairTable: table,
    _pairTableItems: Array.from({ length: 300 }, (_, i) => ({
      sortId: String(i),
      renderKind: "pair",
      row: { id: i },
    })),
    _pairTableLoadStatus: {},
    resultSelection: { selected: new Set() },
    buildPairRowElement: (row) => row,
    syncSelectAllCheckboxes() {},
  });
  const ids = view.admittedPairTableRowIds();
  assert.equal(ids.length, 300);
  view.resultSelection = { selected: new Set(ids) };
  view.renderPairTableWindow();
  assert.equal(table.calls[0].items.length, 300);
  assert.equal(view.resultSelection.selected.size, 300);
});

test("highlighted individual rows cannot produce more than 100 canvas pairs", () => {
  const view = Object.create(Controller.prototype);
  view._pairTableItems = Array.from({ length: 1000 }, (_, i) => ({
    sortId: String(i),
    renderKind: "pair",
    left: "h",
    right: String(i),
  }));
  view.selectedPairTableRows = () => view._pairTableItems;
  assert.equal(view.expandHighlightedRowsToPairs().length, 100);
  assert.ok(view._classSummaryTruncationCount);
});

test("live table refresh coalesces edits and reads the updated value on the next frame", () => {
  frames.length = 0;
  const view = Object.create(Controller.prototype);
  let current = 0;
  const displayed = [];
  view.renderPairTable = () => displayed.push(current);
  view.schedulePairTableRefresh();
  current = -40;
  view.schedulePairTableRefresh();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(displayed, [-40]);
  current = 0;
  view.schedulePairTableRefresh();
  frames.shift()();
  assert.deepEqual(displayed, [-40, 0]);
});

function makePairScene(count, kern = -40) {
  return {
    positionedLines: Array.from({ length: count }, (_, index) => {
      const y = -index * 1100;
      return {
        origin: { x: 0, y },
        endPoint: { x: 1200 + kern, y },
        bounds: { xMin: 0, xMax: 1200 + kern, yMin: y - 200, yMax: y + 800 },
        glyphs: [0, 1].map((glyphIndex) => {
          const x = glyphIndex ? 600 + kern : 0;
          return {
            x,
            y,
            glyph: { xAdvance: 600 },
            bounds: { xMin: x, xMax: x + 600, yMin: y - 200, yMax: y + 800 },
          };
        }),
      };
    }),
  };
}

test("pair preview lays out six across then down, moving hit bounds with glyphs", () => {
  const scene = layoutPairPreview(makePairScene(8), undefined, 1000);
  assert.deepEqual(scene.positionedLines[5].origin, { x: 8500, y: 0 });
  assert.deepEqual(scene.positionedLines[6].origin, { x: 0, y: -1100 });
  assert.equal(scene.positionedLines[6].glyphs[0].bounds.yMin, -1300);
  assert.equal(scene.positionedLines[5].glyphs[0].bounds.xMin, 8500);
  assert.equal(scene.longestLineLength, 9660);
  assert.equal(scene.positionedLines[6].glyphs.length, 2);
});

test("pair columns are configurable and kerning edits do not move other cells", () => {
  const before = layoutPairPreview(makePairScene(8, -40), 3, 1000);
  const after = layoutPairPreview(makePairScene(8, 80), 3, 1000);
  assert.deepEqual(
    before.positionedLines.map((line) => line.origin),
    after.positionedLines.map((line) => line.origin)
  );
  assert.deepEqual(after.positionedLines[3].origin, { x: 0, y: -1100 });
  for (const bad of [0, -1, 1.5, "", "bad", 101])
    assert.equal(normalizePairsPerRow(bad), 6);
  assert.equal(normalizePairsPerRow("8"), 8);
});

test("ticket 20: a result set smaller than one window renders every row", () => {
  const view = Object.create(Controller.prototype);
  const table = makeFakePairTable();
  Object.assign(view, {
    pairTableItemAt: (item) => item,
    pairTableRowIdAt: (item) => item.sortId,
    _pairTable: table,
    _pairTableLoadStatus: {},
    _pairTableItems: Array.from({ length: 4 }, (_, id) => ({
      sortId: String(id),
      renderKind: "pair",
      row: { id },
    })),
    buildPairRowElement: (row) => row,
    syncSelectAllCheckboxes() {},
  });
  view.renderPairTableWindow();
  assert.equal(table.rows.length, 4);
  assert.equal(view._pairTableLoadStatus.textContent, "4 of 4 pairs");
});

test("manual kerning starts from the preview and the ribbon shows the remaining suggestion", async () => {
  const view = Object.create(Controller.prototype);
  let saved = 0;
  const proposal = { value: -40 };
  const unrelated = { value: -80 };
  const live = [];
  const tool = {
    selectedHandles: [{ selector: {} }],
    getGlyphNamesFromSelector: () => ({ leftGlyph: "r", rightGlyph: "o" }),
    getSourceIdentifier: () => "s1",
    getEditContext: () => ({
      values: [saved],
      editContext: {
        async editContinuous(values) {
          assert.equal(view.sceneController.autoViewBox, false);
          for await (const step of values) {
            saved = step.values[0];
            live.push(view.getSuggestionPreviewValue("r", "o", proposal));
          }
        },
        edit(values) {
          return this.editContinuous([{ values }]);
        },
        delete() {
          saved = 0;
        },
      },
    }),
  };
  Object.assign(view, {
    tools: { "kerning-tool": tool },
    _chipMode: "phrase",
    suggestionPreviewSettings: { model: { enabled: true } },
    _autokernSourceIdentifier: "s1",
    autokernCache: new Map([
      ["r/o", proposal],
      ["o/r", unrelated],
    ]),
    kerningController: {
      getGlyphPairValueForSource: () => saved,
      getPairValues: () => undefined,
      leftPairGroupMapping: {},
      rightPairGroupMapping: {},
    },
    fontController: { customData: {}, async performEdit(name, key, mutate) {} },
    sceneController: { autoViewBox: true },
    canvasController: { requestUpdate() {} },
  });
  view.installManualKerningPreviewBehavior();
  const first = tool.getEditContext();
  assert.equal(first.values[0], -40);
  assert.equal(saved, 0);
  await first.editContext.editContinuous([
    { values: [first.values[0] + 10] },
    { values: [first.values[0] + 20] },
  ]);
  assert.deepEqual(live, [-30, -20]);
  assert.equal(view.getSuggestionPreviewValue("o", "r", unrelated), -80);
  assert.equal(view.getSuggestionPreviewValue("r", "o", proposal, "s2"), -40);
  const second = tool.getEditContext();
  assert.equal(second.values[0], -20);
  await second.editContext.edit([second.values[0] + 10]);
  assert.equal(saved, -10);
  assert.equal(view.getSuggestionPreviewValue("r", "o", proposal), -10);
  const glyphs = [
    { glyphName: "r", x: 0, kernValue: 0 },
    { glyphName: "o", x: 590, kernValue: saved },
  ];
  view._previewOriginalX = new WeakMap();
  view._previewPairValue = new WeakMap();
  view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
  assert.equal(glyphs[1].x, 590);
  assert.equal(view._previewPairValue.get(glyphs[1]), undefined);
  view._liveManualPreviewPairs.add(JSON.stringify(["s1", "r", "o"]));
  view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
  assert.equal(view._previewPairValue.get(glyphs[1]), -30);
  // Positive proposal with negative manual kerning: 12 - (-4) = 16.
  proposal.value = 12;
  saved = -4;
  glyphs[1].kernValue = saved;
  view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
  assert.equal(view._previewPairValue.get(glyphs[1]), 16);
  assert.equal(glyphs[1].x, 590);
  saved = 12;
  glyphs[1].kernValue = saved;
  view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
  assert.equal(view._previewPairValue.get(glyphs[1]), 0);
  view._liveManualPreviewPairs.clear();
  saved = 0;
  assert.equal(view.getSuggestionPreviewValue("r", "o", proposal), 0);
  assert.equal(view.getSuggestionPreviewValue("r", "o", { value: -35 }), undefined);
  assert.equal(view.getSuggestionPreviewValue("o", "r", unrelated), -80);
  assert.equal(view.getSuggestionPreviewValue("r", "o", { value: -35 }, "s2"), -35);
  await view.setPairExcludedFromPreview("r", "o", false, "s1");
  assert.equal(view.getSuggestionPreviewValue("r", "o", { value: -35 }), -35);
  glyphs[1].kernValue = 0;
  view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
  assert.equal(glyphs[1].x, 602);
  assert.equal(view._previewPairValue.get(glyphs[1]), 12);
  view.suggestionPreviewSettings.model.enabled = false;
  assert.equal(tool.getEditContext().values[0], 0);
});

test("undo reaches this view's own stack when the active tool has nothing to undo", () => {
  const view = Object.create(Controller.prototype);
  const called = [];
  Object.assign(view, {
    selectedToolIdentifier: "kerning-tool",
    tools: {
      "kerning-tool": {
        canUndoRedo: (isRedo) => toolHasRecord,
        doUndoRedo: (isRedo) => called.push(["tool", isRedo]),
      },
    },
    doUndoRedo: (isRedo) => called.push(["view", isRedo]),
  });
  let toolHasRecord = false;
  view.callDelegateMethod("doUndoRedo", false);
  toolHasRecord = true;
  view.callDelegateMethod("doUndoRedo", false);
  assert.deepEqual(called, [
    ["view", false],
    ["tool", false],
  ]);
});

test("leaving a pair out of the preview is one undo step", async () => {
  const view = Object.create(Controller.prototype);
  const pushed = [];
  let customData = {};
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    _previewExcludedPairs: new Set(),
    fontController: {
      get customData() {
        return customData;
      },
      async performEdit(label, key, mutate) {
        const before = JSON.parse(JSON.stringify(customData));
        mutate({ customData });
        return { hasChange: true, change: { customData }, rollbackChange: before };
      },
    },
    autokernUndoStack: { pushUndoRecord: (record) => pushed.push(record) },
  });
  await view.setPairExcludedFromPreview("r", "o", true);
  assert.equal(view.isPairExcludedFromPreview("r", "o"), true);
  assert.equal(view.isPairExcludedFromPreview("r", "o", "s2"), false);
  assert.equal(
    JSON.stringify(customData["fontra.autokernPreviewExcluded"]),
    JSON.stringify([{ source: "s1", left: "r", right: "o" }])
  );
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].info.kind, "pairValues");

  await view.setPairExcludedFromPreview("r", "o", false);
  assert.equal(view.isPairExcludedFromPreview("r", "o"), false);
  assert.equal(customData["fontra.autokernPreviewExcluded"], undefined);
  assert.equal(pushed.length, 2);

  await view.setPairExcludedFromPreview("r", "o", false);
  assert.equal(pushed.length, 2);
});

test("every pair row carries a check that writes its own proposal", async () => {
  const view = Object.create(Controller.prototype);
  const written = [];
  Object.assign(view, {
    resultSelection: { selected: new Set() },
    activeSourceIdentifier: () => "s1",
    async writePairValues(pairs, valueFn, markApplied, confirmShadow) {
      written.push({
        pairs: pairs.map(({ left, right }) => ({ left, right })),
        value: valueFn({ value: -42 }),
        markApplied,
        confirmShadow,
      });
    },
  });

  const button = view.buildApplyProposalButton({
    left: "A",
    right: "V",
    suggestion: -42.4,
  });
  assert.equal(button.src, "check");
  assert.equal(button.size, "S");
  assert.equal(button.disabled, undefined);
  button.onclick({ stopPropagation() {} });
  assert.equal(written.length, 1);
  assert.equal(written[0].value, -42);
  assert.equal(written[0].markApplied, true);
  assert.equal(written[0].confirmShadow, true);
  assert.equal(
    JSON.stringify(written[0].pairs),
    JSON.stringify([{ left: "A", right: "V" }])
  );

  const stale = view.buildApplyProposalButton({
    left: "A",
    right: "V",
    suggestion: -42,
    stale: true,
  });
  assert.equal(stale.disabled, true);
  assert.equal(stale.onclick, undefined);
});

test("a row's icon acts on every selected row, and alone when the row is not selected", () => {
  const view = Object.create(Controller.prototype);
  const rowAV = { left: "A", right: "V", suggestion: -40 };
  const rowAW = { left: "A", right: "W", suggestion: -30 };
  const rowTo = { left: "T", right: "o", suggestion: -50 };
  const idOf = (row) => JSON.stringify(["s1", row.left, row.right]);
  Object.assign(view, {
    activeSourceIdentifier: () => "s1",
    _pairRowByRowId: new Map([
      [idOf(rowAV), rowAV],
      [idOf(rowAW), rowAW],
      [idOf(rowTo), rowTo],
    ]),
    resultSelection: { selected: new Set([idOf(rowAV), idOf(rowAW)]) },
  });

  const rights = (row) =>
    JSON.stringify(view.rowActionTargets(row).map((target) => target.right));
  assert.equal(rights(rowAV), JSON.stringify(["V", "W"]));
  assert.equal(rights(rowTo), JSON.stringify(["o"]));
  view.resultSelection = { selected: new Set([idOf(rowAV)]) };
  assert.equal(rights(rowAV), JSON.stringify(["V"]));
});

test("skip-all mode inverts what a mark means and each mode keeps its own marks", async () => {
  const view = Object.create(Controller.prototype);
  let customData = {};
  const settings = { skipAll: false };
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    _previewExcludedPairs: new Set(),
    _previewIncludedPairs: new Set(),
    suggestionPreviewSettings: { model: settings },
    fontController: {
      get customData() {
        return customData;
      },
      async performEdit(label, key, mutate) {
        mutate({ customData });
        return { hasChange: false };
      },
    },
  });

  await view.setPairExcludedFromPreview("r", "o", true);
  assert.equal(view.isPairExcludedFromPreview("r", "o"), true);
  assert.equal(view.isPairExcludedFromPreview("A", "V"), false);

  settings.skipAll = true;
  assert.equal(view.isPairExcludedFromPreview("A", "V"), true);
  assert.equal(view.isPairExcludedFromPreview("r", "o"), true);
  await view.setPairExcludedFromPreview("A", "V", false);
  assert.equal(view.isPairExcludedFromPreview("A", "V"), false);
  assert.equal(view.isPairMarkedForPreview("A", "V"), true);
  assert.equal(
    JSON.stringify(customData["fontra.autokernPreviewExcluded"]),
    JSON.stringify([
      { source: "s1", left: "r", right: "o" },
      { source: "s1", left: "A", right: "V", mode: "skip" },
    ])
  );

  settings.skipAll = false;
  assert.equal(view.isPairExcludedFromPreview("r", "o"), true);
  assert.equal(view.isPairExcludedFromPreview("A", "V"), false);
});

test("a pair left out of the preview draws no band and no number", () => {
  const view = Object.create(Controller.prototype);
  const key = "r/o";
  const id = JSON.stringify(["s1", "r", "o"]);
  Object.assign(view, {
    _chipMode: "phrase",
    _autokernSourceIdentifier: "s1",
    suggestionPreviewSettings: { model: { enabled: true, skipAll: false } },
    autokernCache: new Map([[key, { left: "r", right: "o", value: -40 }]]),
    kerningController: {
      getGlyphPairValueForSource: () => 0,
      getPairValues: () => undefined,
      leftPairGroupMapping: {},
      rightPairGroupMapping: {},
    },
    _previewExcludedPairs: new Set(),
    _previewIncludedPairs: new Set(),
    _manualPreviewPairs: new Map(),
    _previewOriginalX: new WeakMap(),
    _previewPairValue: new WeakMap(),
  });
  const line = () => [
    { glyphName: "r", x: 0, kernValue: 0 },
    { glyphName: "o", x: 590, kernValue: 0 },
  ];
  const reposition = () => {
    const glyphs = line();
    view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
    return glyphs[1];
  };

  let glyph = reposition();
  assert.equal(view._previewPairValue.get(glyph), -40);
  assert.equal(glyph.x, 550);

  view._previewExcludedPairs.add(id);
  glyph = reposition();
  assert.equal(view._previewPairValue.get(glyph), undefined);
  assert.equal(glyph.x, 590);

  view.suggestionPreviewSettings.model.skipAll = true;
  glyph = reposition();
  assert.equal(view._previewPairValue.get(glyph), undefined);
  view._previewIncludedPairs.add(id);
  glyph = reposition();
  assert.equal(view._previewPairValue.get(glyph), -40);
  assert.equal(glyph.x, 550);
});

test("a mark on a class rule answers for every pair the rule covers", async () => {
  const view = Object.create(Controller.prototype);
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    suggestionPreviewSettings: { model: { skipAll: false, enabled: true } },
    _previewExcludedPairs: new Set(),
    _previewIncludedPairs: new Set(),
    kerningController: {
      leftPairGroupMapping: { T: "T_uc" },
      rightPairGroupMapping: { o: "o_lc", e: "o_lc" },
    },
    fontController: { customData: {}, async performEdit() {} },
    sceneModel: { updateScene() {} },
    renderPairTable() {},
  });

  await view.setPairExcludedFromPreview("@T_uc", "@o_lc", true);
  assert.equal(view.isPairExcludedFromPreview("T", "o"), true);
  assert.equal(view.isPairExcludedFromPreview("T", "e"), true);
  assert.equal(view.isPairExcludedFromPreview("A", "o"), false);
  assert.equal(view.isPairExcludedFromPreview("T", "y"), false);
});

test("shift chains rows, ctrl picks them out, a plain click resets the anchor", () => {
  const view = Object.create(Controller.prototype);
  const order = ["r1", "r2", "r3", "r4"];
  Object.assign(view, {
    resultSelection: { selected: new Set() },
    loadedPairTableRowIds: () => order,
    applyResultSelectionToDom() {},
    syncSelectAllCheckboxes() {},
    refreshResetArmState() {},
    updatePairPreview() {},
  });
  const selected = () => [...view.resultSelection.selected].join(",");

  view.selectRowFromClick("r2", {});
  assert.equal(selected(), "r2");
  view.selectRowFromClick("r4", { shiftKey: true });
  assert.equal(selected(), "r2,r3,r4");
  view.selectRowFromClick("r3", { ctrlKey: true });
  assert.equal(selected(), "r2,r4");
  view.selectRowFromClick("r1", { metaKey: true });
  assert.equal(selected(), "r2,r4,r1");
  view.selectRowFromClick("r2", { shiftKey: true });
  assert.equal(selected(), "r1,r2");
  view.selectRowFromClick("r3", {});
  assert.equal(selected(), "r3");
});

test("a class member reads its rule's proposal, candidate or not", () => {
  const view = Object.create(Controller.prototype);
  const entries = [
    { left: "a", right: "z", value: 24 },
    { left: "acircumflex", right: "z", value: 29 },
    { left: "adieresis", right: "z", value: 12 },
  ];
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    autokernParamsController: { model: { groupThreshold: 10 } },
    autokernCache: new Map(entries.map((e) => [`${e.left}/${e.right}`, e])),
    kerningController: {
      kernData: {
        groupsSide1: { a_R: ["a", "acircumflex", "adieresis"] },
        groupsSide2: {},
      },
      getGlyphPairValueForSource: () => 29,
      getPairValues: () => undefined,
      leftPairGroupMapping: { a: "a_R", acircumflex: "a_R", adieresis: "a_R" },
      rightPairGroupMapping: {},
    },
    isLeftClassed: (name) => name in { a: 1, acircumflex: 1, adieresis: 1 },
    isRightClassed: () => false,
    wouldShadowClassCell: () => true,
  });

  assert.equal(view.classProposalForPair("a", "z"), 27);

  for (const entry of entries) {
    const row = view.pairRowData(entry, true);
    assert.equal(row.answeredByClass, true);
    assert.equal(row.suggestion, 27);
    assert.equal(row.ownSuggestion, entry.value);
    assert.equal(view.buildApplyProposalButton(row).disabled, true);
  }

  assert.equal(view.pairRowData(entries[2], true).isCandidate, true);
  assert.equal(view.pairRowData(entries[1], true).isCandidate, false);
});

test("applying a class rule settles: the median does not move when it is written", () => {
  const view = Object.create(Controller.prototype);
  let stored = 0;
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    autokernParamsController: { model: { groupThreshold: 10 } },
    kerningController: {
      kernData: { groupsSide1: { a_R: ["a", "acircumflex"] }, groupsSide2: {} },
      getGlyphPairValueForSource: () => stored,
      getPairValueForSource: () => stored,
      getPairValues: () => undefined,
      leftPairGroupMapping: { a: "a_R", acircumflex: "a_R" },
      rightPairGroupMapping: {},
    },
    autokernCache: new Map(),
  });
  const group = {
    left: "@a_R",
    right: "x",
    leftClassName: "a_R",
    rightClassName: null,
    entries: [
      { left: "a", right: "x", value: -10 },
      { left: "acircumflex", right: "x", value: -10 },
      { left: "adieresis", right: "x", value: -40 },
    ],
    rows: [],
  };

  const first = view.computeFoldGroupStats(group, 10);
  assert.equal(first.median, -10);

  stored = -10;
  assert.equal(view.computeFoldGroupStats(group, 10).median, -10);
});

test("the canvas and the table propose the same number for a class member", () => {
  const view = Object.create(Controller.prototype);
  const entry = { left: "a", right: "x", value: 12 };
  let stored = 0;
  Object.assign(view, {
    _chipMode: "phrase",
    _autokernSourceIdentifier: "s1",
    suggestionPreviewSettings: { model: { enabled: true, skipAll: false } },
    autokernParamsController: { model: { groupThreshold: 10 } },
    autokernCache: new Map([
      ["a/x", entry],
      ["acircumflex/x", { left: "acircumflex", right: "x", value: 22 }],
      ["adieresis/x", { left: "adieresis", right: "x", value: 22 }],
    ]),
    kerningController: {
      kernData: {
        groupsSide1: { a_R: ["a", "acircumflex", "adieresis"] },
        groupsSide2: {},
      },
      getGlyphPairValueForSource: () => stored,
      getPairValueForSource: () => stored,
      getPairValues: () => undefined,
      leftPairGroupMapping: { a: "a_R", acircumflex: "a_R", adieresis: "a_R" },
      rightPairGroupMapping: {},
    },
    isLeftClassed: (name) => name in { a: 1, acircumflex: 1, adieresis: 1 },
    isRightClassed: () => false,
    wouldShadowClassCell: () => true,
    _previewExcludedPairs: new Set(),
    _previewIncludedPairs: new Set(),
    _manualPreviewPairs: new Map(),
    _previewOriginalX: new WeakMap(),
    _previewPairValue: new WeakMap(),
  });

  assert.equal(view.pairRowData(entry, true).suggestion, 22);
  assert.equal(view.getSuggestionPreviewValue("a", "x", entry), 22);

  const reposition = () => {
    const glyphs = [
      { glyphName: "a", x: 0, kernValue: stored },
      { glyphName: "x", x: 500, kernValue: stored },
    ];
    view._applySuggestionPreviewRepositioning({ positionedLines: [{ glyphs }] });
    return glyphs[1];
  };

  assert.equal(view._previewPairValue.get(reposition()), 22);
  stored = 22;
  assert.equal(view._previewPairValue.get(reposition()), 0);
});

test("an unmeasured pair shows its stored value and no proposal", () => {
  const view = Object.create(Controller.prototype);
  Object.assign(view, {
    _autokernSourceIdentifier: "s1",
    autokernParamsController: { model: { groupThreshold: 10 } },
    autokernCache: new Map(),
    kerningController: {
      kernData: { groupsSide1: {}, groupsSide2: {} },
      getGlyphPairValueForSource: () => -30,
      getPairValues: () => [-30],
      leftPairGroupMapping: {},
      rightPairGroupMapping: {},
    },
    isLeftClassed: () => false,
    isRightClassed: () => false,
    wouldShadowClassCell: () => true,
  });
  const row = view.pairRowData(
    { left: "T", right: "o", value: null, unmeasured: true },
    false
  );
  assert.equal(row.current, -30);
  assert.equal(row.suggestion, null);
  assert.equal(Number.isFinite(row.delta), false);
  assert.equal(row.isCandidate, false);
  assert.equal(view.buildApplyProposalButton(row).disabled, true);
});
