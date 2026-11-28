// Undo: pair-table and class writes use this.autokernUndoStack (junk marks are not undoable). Glyph edits use the tools' stacks; callDelegateMethod routes Ctrl-Z to the active tool first.
import {
  glyphNamesWithGeometryChange,
  markGlyphStale,
  pruneMissingGlyphs,
  markPairJunk,
  markPairOverride,
  glyphNamesNotInCache,
  medianDroppingOutliers,
  medianOfValues,
  pairKey,
  recalculateMetricsOnly,
} from "@fontra/core/autokern-cache.js";
import { classSpread, inheritCompositeClasses } from "@fontra/core/autokern-classes.js";
import {
  doPerformAction,
  getActionIdentifierFromKeyEvent,
  registerAction,
  registerActionCallbacks,
} from "@fontra/core/actions.js";
import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { CanvasController } from "@fontra/core/canvas-controller.js";
import { wildcard } from "@fontra/core/changes.js";
import {
  characterLinesFromString,
  parsePhrasePresets,
} from "@fontra/core/character-lines.js";
import { rasterizeGlyph } from "@fontra/core/glyph-raster.js";
import { GlyphOrganizer } from "@fontra/core/glyph-organizer.js";
import {
  getMyGlyphSets,
  GlyphSetsController,
  readProjectGlyphSets,
  THIS_FONTS_GLYPHSET,
} from "@fontra/core/glyphsets-controller.js";
import * as html from "@fontra/core/html-utils.js";
import { UndoStack, reverseUndoRecord } from "@fontra/core/font-controller.js";
import { translate } from "@fontra/core/localization.js";
import { dumpURLFragment, glyphMapToItemList, round } from "@fontra/core/utils.ts";
import {
  rectAddMargin,
  rectCenter,
  rectScaleAroundCenter,
} from "@fontra/core/rectangle.js";
import { ObservableController } from "@fontra/core/observable-object.ts";
import { getOPFS } from "@fontra/core/opfs.js";
import { SceneView } from "@fontra/core/scene-view.js";
import { difference, union } from "@fontra/core/set-ops.js";
import { themeController } from "@fontra/core/theme-settings.js";
import { ViewController } from "@fontra/core/view-controller.js";
import {
  additionalText,
  DataTable,
  actionsCell,
  editableCell,
  rowAction,
  statusSwatch,
  tableCell,
  tableRow,
} from "@fontra/web-components/data-table.js";
import { disarmOnClickAway } from "@fontra/web-components/armed-tooltip.js";
import "@fontra/web-components/segmented-control.js";
import "@fontra/web-components/text-button.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/radio-buttons.js";
import { makeCheckmark } from "@fontra/web-components/ui-checkmark.js";
import "@fontra/web-components/ui-text-input.js";
import { GlyphCell } from "@fontra/web-components/glyph-cell.js";
import { GlyphCellView } from "@fontra/web-components/glyph-cell-view.js";
import { IconButton } from "@fontra/web-components/icon-button.js";
import "@fontra/web-components/labeled-toggle.js";
import "@fontra/web-components/multi-select-dropdown.js";
import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import { makeFontraMenuBar, rerouteViewPath } from "@fontra/core/fontra-menus.js";
import {
  MenuItemDivider,
  menuItemHeading,
  showMenu,
} from "@fontra/web-components/menu-panel.js";
import { dialogSetup, message } from "@fontra/web-components/modal-dialog.js";
import { Accordion } from "@fontra/web-components/ui-accordion.js";
import { HandTool } from "@fontra/views-editor/edit-tools-hand.js";
import {
  KerningTool,
  SidebearingTool,
} from "@fontra/views-editor/edit-tools-metrics.js";
import { SceneController } from "@fontra/views-editor/scene-controller.js";
import { Sidebar } from "@fontra/views-editor/sidebar.js";
import {
  glyphSelector,
  strokeLine,
  visualizationLayerDefinitions,
} from "@fontra/views-editor/visualization-layer-definitions.js";
import {
  VisualizationContext,
  VisualizationLayers,
} from "@fontra/views-editor/visualization-layers.js";
import { SelectTool } from "./edit-tools-select.js";
import { kerningAddressesFromChange, PairTable } from "./pair-table.js";
import {
  firstPairOfLines,
  layoutPairPreview,
  normalizePairsPerRow,
} from "./pair-preview-layout.js";
import {
  crossProductPairs,
  adjacentPairsForGlyph,
  pairMatchesGlyphFilter,
  resolveGlyphFilter,
  parseTokenList,
  serializeToken,
  replaceGlyphToken,
} from "./input-tokens.js";
import {
  aggregateStale,
  countHiddenClassRules,
  countMedianContributors,
  countSavedPairExceptions,
  diffRerunTargets,
  explicitPairExists,
  flattenPairAddresses,
  getStaleGlyphNames,
  glyphMatchesCategory,
  glyphTypeMatches,
  isComposedGlyph,
  hiddenFromCacheEntry,
  isStaleAsyncResult,
  deltaBoundsForTab,
  splitZeroWrites,
  rowId,
  valuesForDisplay,
} from "./results-model.js";
import {
  deselectAll,
  pressReset,
  retainVisible,
  selectRange,
  selectRow,
} from "@fontra/web-components/table-selection.js";

const CONTROL_GLYPH_NAMES = ["l", "n", "o"];
const AUTOKERN_WRITE_SLICE = 20000;

// The cache is browser-local; decisions (junk marks, class colours) live in the project's customData.
const AUTOKERN_CACHE_OPFS_DIR = ["kerning-autokern-cache"];
const AUTOKERN_JUNK_PAIRS_CUSTOM_DATA_KEY = "fontra.autokernJunkPairs";
// In the project; the pair is only excluded from drawing and apply.
const AUTOKERN_PREVIEW_EXCLUDED_CUSTOM_DATA_KEY = "fontra.autokernPreviewExcluded";
// Shape: { side1: { <className>: <color> }, side2: { ... } }
const AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY = "fontra.autokernClassColors";

let _autokernOPFS;
async function getAutokernOPFS() {
  if (!_autokernOPFS) {
    _autokernOPFS = await getOPFS();
  }
  return _autokernOPFS;
}

// Desktop: the cache is on disk, served by Fontra Pak (browser storage is per port and evictable). One folder per font, one file per source id.
async function desktopAutokernCacheURL(projectIdentifier, source) {
  const project = projectIdentifier || "";
  const name = project.split(/[\\/]/).pop() || "font";
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(project));
  const hash = [...new Uint8Array(digest, 0, 4)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const params = new URLSearchParams({
    font: `${name} (${hash})`,
    source: `${encodeURIComponent(source)}.json`,
  });
  return `/autokern-cache?${params}`;
}

// Keeps path-like identifiers from creating subfolders.
function autokernCacheFileName(projectIdentifier, source) {
  return `${encodeURIComponent(projectIdentifier || "")}--${encodeURIComponent(source)}.json`;
}

// localStorage is shared by all projects, so the key includes the project.
export function kerningPhraseStorageKey(projectIdentifier) {
  return `fontra-kerning-phrase.${encodeURIComponent(projectIdentifier || "")}`;
}

const KERNING_ALIGN_STORAGE_KEY = "fontra-kerning-preview-align";

const UNICODE_TYPE_LABELS = [
  ["uppercase", "Uppercase"],
  ["lowercase", "Lowercase"],
  ["punctuation", "Punctuation"],
  ["symbols", "Symbols"],
  ["marks", "Combining diacritics"],
  ["numbers", "Numbers"],
  ["non-unicode", "Non-Unicode glyphs"],
  ["composed", "Composed glyphs"],
];

// Null when nothing usable is stored; a bare `entries` array means null calibration. Calibration is stored with the numbers it produced.
async function readAutokernCacheFromOPFS(projectIdentifier, source) {
  const opfs = await getAutokernOPFS();
  try {
    let file = window.fontraDesktopHost
      ? await fetch(await desktopAutokernCacheURL(projectIdentifier, source))
      : null;
    if (!file?.ok) {
      // Falls back to OPFS for caches not yet on disk.
      file = await opfs.readFile([
        ...AUTOKERN_CACHE_OPFS_DIR,
        autokernCacheFileName(projectIdentifier, source),
      ]);
    }
    const stored = JSON.parse(await file.text());
    if (Array.isArray(stored)) {
      return {
        entries: stored,
        calibration: null,
        coveredGlyphNames: null,
        glyphMetrics: null,
      };
    }
    return {
      entries: stored?.entries || [],
      calibration: stored?.calibration || null,
      coveredGlyphNames: stored?.coveredGlyphNames || null,
      // The metrics the numbers were measured against, for recalculation.
      glyphMetrics: stored?.glyphMetrics || null,
    };
  } catch (e) {
    return null;
  }
}

// Inkless glyphs (space) get no entry; this list marks them as measured.
async function writeAutokernCacheToOPFS(
  projectIdentifier,
  source,
  cache,
  calibration,
  coveredGlyphNames,
  glyphMetrics
) {
  const blob = await autokernCacheBlob(
    [...cache.values()],
    JSON.stringify({
      calibration: calibration || null,
      coveredGlyphNames: coveredGlyphNames ? [...coveredGlyphNames].sort() : null,
      glyphMetrics: glyphMetrics || null,
    })
  );
  if (window.fontraDesktopHost) {
    const url = await desktopAutokernCacheURL(projectIdentifier, source);
    const response = await fetch(url, { method: "PUT", body: blob });
    if (!response.ok) {
      throw new Error(`could not save the autokern cache: ${response.status}`);
    }
    return;
  }
  const opfs = await getAutokernOPFS();
  await opfs.createDirectory(AUTOKERN_CACHE_OPFS_DIR);
  await opfs.writeFile(
    [...AUTOKERN_CACHE_OPFS_DIR, autokernCacheFileName(projectIdentifier, source)],
    blob
  );
}

// Same output as JSON.stringify, sliced so large fonts do not freeze the page.
async function autokernCacheBlob(entries, restJSON) {
  const parts = ['{"entries":['];
  for (let start = 0; start < entries.length; start += AUTOKERN_WRITE_SLICE) {
    const slice = JSON.stringify(entries.slice(start, start + AUTOKERN_WRITE_SLICE));
    parts.push(start ? "," : "", slice.slice(1, -1));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  parts.push("],", restJSON.slice(1));
  return new Blob(parts, { type: "application/json" });
}

// Font units: advance and xMin/xMax feed kern math; yMin/yMax and coordinate count fingerprint the shape (glyphShapeUnchanged).
function glyphMetricsRecord(glyphInstance) {
  const bounds = glyphInstance.controlBounds;
  return {
    advance: glyphInstance.xAdvance,
    xMin: bounds ? bounds.xMin : 0,
    xMax: bounds ? bounds.xMax : 0,
    yMin: bounds ? bounds.yMin : 0,
    yMax: bounds ? bounds.yMax : 0,
    numCoordinates: glyphInstance.path?.coordinates?.length || 0,
  };
}

export class KerningViewController extends ViewController {
  static titlePattern(displayName) {
    const name = displayName.split(/[\\/]/).pop();
    return `${name.replace(/\.[^.]+$/, "") || name} kerning`;
  }

  constructor(font, projectIdentifier) {
    super(font, projectIdentifier);

    document
      .querySelector(".top-bar-container")
      .appendChild(makeFontraMenuBar(["File", "Edit", "View", "Font"], this));

    // Same order as EditorController, minus sidebars, other tools, undo and double-click.

    const canvas = document.querySelector("#edit-canvas");
    canvas.focus();

    const canvasController = new CanvasController(canvas, (magnification) =>
      this.canvasMagnificationChanged(magnification)
    );
    this.canvasController = canvasController;

    // The middle button lends the hand tool; this runs before the canvas starts the drag.
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 1) {
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      this.claimHandTool("middle-button");
    });
    canvas.addEventListener("pointerup", (event) => {
      if (event.button !== 1 || !this._handClaims.has("middle-button")) {
        return;
      }
      canvas.releasePointerCapture(event.pointerId);
      this.releaseHandTool("middle-button");
    });

    // Appended to a copy, since registerVisualizationLayerDefinition mutates the shared list. Keyed by positioned glyph; the shift applies to the original x.
    this._previewOriginalX = new WeakMap();
    // Undefined (no entry, draw nothing) differs from 0; the shift is recorded in the same pass.
    this._previewPairValue = new WeakMap();

    this.visualizationLayers = new VisualizationLayers(
      [
        ...visualizationLayerDefinitions.map(
          (definition) => GLYPH_UNDERLINE_LAYERS[definition.identifier] || definition
        ),
        this.buildAutokernSuggestionVisualizationLayerDefinition(),
        this.buildCurrentKerningNumbersLayerDefinition(),
      ],
      this.isThemeDark
    );

    this.visualizationLayersSettings = newVisualizationLayersSettings(
      this.visualizationLayers
    );
    this.visualizationLayersSettings.addListener((event) => {
      this.visualizationLayers.toggle(event.key, event.newValue);
      this.canvasController.requestUpdate();
    }, true);

    this.sceneController = new SceneController(
      this.fontController,
      canvasController,
      applicationSettingsController,
      this.visualizationLayersSettings
    );

    this.sceneSettingsController = this.sceneController.sceneSettingsController;
    this.sceneSettings = this.sceneSettingsController.model;
    this.sceneModel = this.sceneController.sceneModel;
    this.installPairPreviewLayout();

    // Re-spacing runs once per frame before drawing; inside a layer it would paint a frame late.
    const sceneView = new SceneView(this.sceneModel, (model, controller) => {
      this._applySuggestionPreviewRepositioning(model);
      this.visualizationLayers.drawVisualizationLayers(
        new VisualizationContext(model, controller)
      );
    });
    canvasController.sceneView = sceneView;
    this.defaultSceneView = sceneView;

    // Keyed by identifier as in editor.js; the sidebearing tool needs its own glyph undo.
    this.tools = {};
    for (const tool of [
      new SelectTool(this),
      new SidebearingTool(this),
      new KerningTool(this),
      new HandTool(this),
    ]) {
      this.tools[tool.identifier] = tool;
    }
    // Keep this view still while kerning changes.
    this.tools["kerning-tool"].getScrollAdjustBehavior = () => null;
    this.installManualKerningPreviewBehavior();
    this.setSelectedTool("pointer-tool");

    // Built here (needs no font data); initUndoActions routes Ctrl-Z to it.
    this.autokernUndoStack = new UndoStack();

    this.initColumnSplitters();
    this.initToolSwitcher();
    this.initChipSection();
    this.initToolShortcuts();
    this.initUndoActions();

    window.addEventListener("keydown", (event) => this.keyDownHandler(event));
    window.addEventListener("keyup", (event) => this.keyUpHandler(event));

    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addListener((event) => this.themeChanged());
    themeController.addListener((event) => {
      this.themeChanged();
    });
  }

  async start() {
    await super.start();
    for (const element of document.querySelectorAll("[data-tooltipkey]")) {
      element.dataset.tooltip = translate(element.dataset.tooltipkey);
    }
    let storedAlign = null;
    try {
      storedAlign = localStorage.getItem(KERNING_ALIGN_STORAGE_KEY);
    } catch (error) {
      storedAlign = null;
    }
    this.sceneSettings.align = ["left", "center", "right"].includes(storedAlign)
      ? storedAlign
      : "left";

    // Must be set before initRunSection loads the cache through it.
    this._autokernSourceIdentifier = this.fontController.defaultSourceIdentifier;

    this.initPhraseSection();
    this.initParametersSection();
    this.initSuggestionPreviewSettingsSection();
    this.initSuggestionPreviewToggle();
    this.initRunSection();
    this.initStaleSection();
    // Awaited: it builds this.kerningController.
    await this.initPairTableSection();
    this.initAutokernStatusSection();
    this.initAnalyticsSection();
    // Needs glyphMap from super.start().
    this.initFontModeSection();
    // Needs this.kerningController.
    this.initClassPanelSection();
  }

  themeChanged() {
    this.visualizationLayers.darkTheme = this.isThemeDark;
    this.canvasController.requestUpdate();
  }

  // Restored before the presets fetch, which cannot then override it.
  async initPhraseSection() {
    const phraseInput = document.querySelector("#kerning-phrase-input");
    const presetSelect = html.createDomElement("multi-select-dropdown", {
      id: "kerning-preset-select",
      label: "Text preset",
      singleChoice: true,
      items: [],
    });
    document.querySelector("#kerning-preset-slot").replaceWith(presetSelect);
    this._presetDropdown = presetSelect;
    this.phraseInputElement = phraseInput;

    this.initAlignmentRow();

    // Pair mode: the chip selector owns the scene text; setChipMode restores the phrase.
    const setText = () => {
      if (this._chipMode === "pair") {
        return;
      }
      this.sceneSettingsController.setItem("text", phraseInput.value);
    };
    this.applyPhraseText = setText;

    const storageKey = kerningPhraseStorageKey(this.projectIdentifier);
    const savePhraseText = () => {
      try {
        setDesktopPreference(storageKey, phraseInput.value);
      } catch (error) {}
    };
    phraseInput.addEventListener("input", setText);
    phraseInput.addEventListener("change", setText);
    phraseInput.addEventListener("input", savePhraseText);
    phraseInput.addEventListener("change", savePhraseText);

    // An empty stored value is valid.
    let restoredText = null;
    try {
      restoredText = localStorage.getItem(storageKey);
    } catch (error) {
      restoredText = null;
    }
    if (restoredText !== null) {
      phraseInput.value = restoredText;
      setText();
    }
    this.setInitialPreviewPair(phraseInput.value);

    presetSelect.addEventListener("change", (event) => {
      const preset = this.phrasePresets[event.detail.checked[0]];
      if (!preset) {
        return;
      }
      phraseInput.value = preset.text;
      setText();
      savePhraseText();
    });

    const response = await fetch("./assets/phrase-presets.txt");
    const presetsText = await response.text();
    this.phrasePresets = parsePhrasePresets(presetsText);
    this.appendPresetOptions(this.phrasePresets);

    const presetAddButton = html.createDomElement("icon-button", {
      "id": "kerning-preset-add-button",
      "src": "notes",
      "data-tooltip": translate("kerning.tooltip.load-presets"),
      "data-tooltipposition": "bottom",
    });
    document.querySelector("#kerning-preset-add-slot").replaceWith(presetAddButton);
    const presetFileInput = document.querySelector("#kerning-preset-file-input");
    // icon-button stops its click; use `onclick`.
    presetAddButton.onclick = () => presetFileInput.click();
    presetFileInput.addEventListener("change", async () => {
      const file = presetFileInput.files[0];
      presetFileInput.value = null;
      if (!file) {
        return;
      }
      const addedText = await file.text();
      const addedPresets = parsePhrasePresets(addedText);
      this.phrasePresets = [...this.phrasePresets, ...addedPresets];
      this.appendPresetOptions(addedPresets);
    });
  }

  // The preset's index; the list only grows.
  appendPresetOptions(presets) {
    const dropdown = this._presetDropdown;
    const start = dropdown.items.length;
    dropdown.items = [
      ...dropdown.items,
      ...presets.map((preset, index) => ({
        value: start + index,
        label: preset.name,
        checked: false,
      })),
    ];
  }

  initAlignmentRow() {
    const align = html.createDomElement("segmented-control", {
      id: "kerning-align-control",
      options: ["left", "center", "right"].map((value) => ({
        value,
        label: `Align ${value}`,
        icon: `text-align-${value}`,
      })),
      value: this.sceneSettings.align,
    });
    align.setAttribute("small", "");
    align.addEventListener("change", (event) => {
      const value = event.detail.value;
      this.sceneSettings.align = value;
      try {
        setDesktopPreference(KERNING_ALIGN_STORAGE_KEY, value);
      } catch (error) {}
    });
    document.querySelector("#kerning-align-row").appendChild(align);
  }

  // reach is a placeholder until calibration; threshold is display-only.
  initParametersSection() {
    this.autokernParamsController = new ObservableController({
      threshold: 5,
      maxThreshold: null,
      // Display only: cutoff for "Potential overrides" and the class median (isOverrideCandidate).
      groupThreshold: 10,
      reach: 10,
      envelope: "distanceField",
      reduce: "sum",
      strength: 1,
    });
    this.autokernParamsController.synchronizeWithLocalStorage(
      "fontra-kerning-autokern-params."
    );
    const params = this.autokernParamsController.model;

    const numberField = (id, label, value) => {
      const field = html.createDomElement("input-field-large", { id, label });
      field.type = "number";
      field.integer = true;
      field.minValue = 0;
      field.value = value;
      document.querySelector(`#${id}-slot`).replaceWith(field);
      return field;
    };
    const minField = numberField("kerning-param-threshold", "Min", params.threshold);
    minField.addEventListener("change", (event) => {
      this.autokernParamsController.setItem("threshold", event.detail.value);
    });
    const toleranceField = numberField(
      "kerning-param-group-threshold",
      "",
      params.groupThreshold
    );
    toleranceField.addEventListener("change", (event) => {
      this.autokernParamsController.setItem("groupThreshold", event.detail.value);
    });

    const runButton = html.createDomElement("icon-button", {
      id: "kerning-run-button",
      label: "Run autokern",
    });
    const parametersButton = html.createDomElement("icon-button", {
      "id": "kerning-parameters-button",
      "src": "arrows-horizontal",
      "data-tooltip": translate("kerning.tooltip.autokern-settings"),
      "data-tooltipposition": "bottom",
    });
    parametersButton.dropdown = this._buildAutokernParamsDialogFields();
    document.querySelector("#kerning-run-row").append(runButton, parametersButton);

    // 0 means no maximum; max below min is refused.
    const maxField = numberField(
      "kerning-param-max-threshold",
      "Max",
      params.maxThreshold ?? null
    );
    maxField.addEventListener("change", (event) => {
      const newMax = event.detail.value > 0 ? event.detail.value : null;
      if (newMax != null && newMax < this.autokernParamsController.model.threshold) {
        message("Max can't be less than Min.");
        maxField.value = this.autokernParamsController.model.maxThreshold ?? null;
        return;
      }
      maxField.value = newMax;
      this.autokernParamsController.setItem("maxThreshold", newMax);
    });

    this.autokernParamsController.addKeyListener("threshold", () => {
      this.renderPairTable();
    });
    this.autokernParamsController.addKeyListener("maxThreshold", () => {
      this.renderPairTable();
    });

    this.autokernParamsController.addKeyListener("groupThreshold", () => {
      this.renderPairTable();
    });
  }

  _buildAutokernParamsDialogFields() {
    const params = this.autokernParamsController.model;
    const setItem = (key, value) => this.autokernParamsController.setItem(key, value);
    const labeled = (label, control) =>
      html.div({ class: "field-group" }, [
        html.span({ class: "field-label" }, [label]),
        control,
      ]);
    const field = (id, key, { integer, minValue, step }) => {
      const element = html.createDomElement("input-field-large", { id });
      element.type = "number";
      element.integer = integer;
      element.minValue = minValue;
      if (step) {
        element.step = step;
      }
      element.value = params[key];
      element.addEventListener("change", (event) => setItem(key, event.detail.value));
      return element;
    };
    const choice = (id, key, label, options) => {
      const element = html.createDomElement("radio-buttons", {
        id,
        options: options.map(([value, optionLabel]) => ({ value, label: optionLabel })),
        value: params[key],
      });
      element.addEventListener("change", (event) => setItem(key, event.detail.value));
      return labeled(label, element);
    };
    return html.div({ id: "kerning-parameters-dialog-fields" }, [
      labeled(
        "Reach (px)",
        field("kerning-param-reach", "reach", { integer: true, minValue: 1 })
      ),
      choice("kerning-param-envelope", "envelope", "Falloff", [
        ["distanceField", "Linear"],
        ["gaussian", "Gaussian"],
      ]),
      choice("kerning-param-reduce", "reduce", "Overlap score", [
        ["sum", "Total"],
        ["max", "Peak"],
      ]),
      labeled(
        "strength",
        field("kerning-param-strength", "strength", {
          integer: false,
          minValue: 0,
          step: 0.05,
        })
      ),
    ]);
  }

  // enabled gates re-spacing in pair and phrase mode; opacity applies to band and label, not the glyph fill.
  initSuggestionPreviewSettingsSection() {
    this.suggestionPreviewSettings = new ObservableController({
      enabled: true,
      opacity: 1,
      showNumbers: true,
      showBand: true,
      pairsPerRow: 6,
      // Font units; null is half an em.
      pairDistance: null,
      // Off: every pair previews and a mark removes one. On: none preview and a mark adds one. The stored mark is the same.
      skipAll: false,
    });
    this.suggestionPreviewSettings.synchronizeWithLocalStorage(
      "fontra-kerning-suggestion-preview."
    );

    const settings = this.suggestionPreviewSettings.model;
    const setItem = (key, value) => this.suggestionPreviewSettings.setItem(key, value);
    const labeled = (label, control) =>
      html.div({ class: "field-group" }, [
        html.span({ class: "field-label" }, [label]),
        control,
      ]);

    const pairsPerRowField = html.createDomElement("input-field-large", {
      id: "kerning-preview-pairs-per-row",
    });
    pairsPerRowField.type = "number";
    pairsPerRowField.integer = true;
    pairsPerRowField.minValue = 1;
    pairsPerRowField.maxValue = 100;
    pairsPerRowField.value = normalizePairsPerRow(settings.pairsPerRow);
    pairsPerRowField.addEventListener("change", (event) =>
      setItem("pairsPerRow", event.detail.value)
    );

    const pairDistanceField = html.createDomElement("input-field-large", {
      id: "kerning-preview-pair-distance",
    });
    pairDistanceField.integer = true;
    pairDistanceField.minValue = 0;
    pairDistanceField.value =
      settings.pairDistance ?? Math.round((this.fontController.unitsPerEm || 1000) / 2);
    pairDistanceField.addEventListener("change", (event) =>
      setItem("pairDistance", event.detail.value)
    );

    const opacitySlider = html.createDomElement("input-field-large", {
      id: "kerning-suggestion-preview-opacity",
    });
    opacitySlider.type = "slider";
    opacitySlider.label = "%";
    opacitySlider.integer = true;
    opacitySlider.minValue = 0;
    opacitySlider.maxValue = 100;
    opacitySlider.value = Math.round(settings.opacity * 100);
    opacitySlider.addEventListener("change", (event) =>
      setItem("opacity", event.detail.value / 100)
    );

    const checkmark = (id, label, checked, onChange) => {
      const element = makeCheckmark(checked, label, onChange);
      element.id = id;
      return [element, element];
    };
    const [numbersRow] = checkmark(
      "kerning-suggestion-preview-numbers",
      "Values",
      settings.showNumbers,
      (checked) => setItem("showNumbers", checked)
    );
    const [bandRow, bandToggle] = checkmark(
      "kerning-suggestion-preview-band",
      "Bands",
      settings.showBand,
      (checked) => setItem("showBand", checked)
    );
    this._suggestionPreviewBandToggle = bandToggle;

    const skipAllControl = html.createDomElement("segmented-control", {
      id: "kerning-suggestion-preview-skip-all",
      options: [
        { value: "off", label: "All pairs" },
        { value: "on", label: "Marked only" },
      ],
      value: settings.skipAll ? "on" : "off",
    });
    skipAllControl.addEventListener("change", (event) => {
      setItem("skipAll", event.detail.value === "on");
      this.sceneModel?.updateScene();
      this.renderPairTable?.();
    });

    document
      .querySelector("#kerning-suggestion-preview-section")
      .append(
        html.div({ class: "field-pair" }, [
          labeled("Pairs per line", pairsPerRowField),
          labeled("Pair spacing", pairDistanceField),
        ]),
        html.div({ class: "kerning-visual-stack" }, [
          labeled("Band opacity", opacitySlider),
          html.div({ class: "checkmark-wrap" }, [numbersRow, bandRow]),
        ]),
        html.div({ class: "kerning-skip-group" }, [
          html.span({ class: "section-label" }, ["Preview suggestions for"]),
          skipAllControl,
        ])
      );

    this._updateSuggestionPreviewControlsEnabled();

    this.suggestionPreviewSettings.addListener((event) => {
      if (
        (event.key === "pairsPerRow" || event.key === "pairDistance") &&
        this._chipMode === "pair"
      ) {
        this.sceneModel.updateScene();
      }
      this._updateSuggestionPreviewControlsEnabled();
      this.canvasController.requestUpdate();
    });
  }

  // Slotted, so document.querySelector finds them.
  autokernElement(selector) {
    return (
      document.querySelector(selector) ??
      this._autokernAccordion?.querySelector(selector) ??
      null
    );
  }

  initAutokernAccordion() {
    const sections = [
      ["stale", "stale and new glyphs", "#kerning-stale-section"],
      ["visual", "Canvas preview", "#kerning-suggestion-preview-section"],
      ["analytics", "Stats", "#kerning-analytics-section"],
    ];
    const storageKey = (key) => `fontra-kerning-accordion-open.${key}`;
    this._autokernAccordionItems = {};
    const items = sections.map(([key, label, selector]) => {
      let stored = null;
      try {
        stored = localStorage.getItem(storageKey(key));
      } catch (error) {
        stored = null;
      }
      const item = {
        id: `kerning-accordion-${key}`,
        label,
        open: stored === null ? true : stored === "true",
        content: document.querySelector(selector),
        storageKey: storageKey(key),
      };
      this._autokernAccordionItems[key] = item;
      return item;
    });
    const accordion = new Accordion();
    accordion.setAttribute("switch", "");
    accordion.items = items;
    accordion.onItemOpenClose = (item, open) => {
      try {
        setDesktopPreference(item.storageKey, String(open));
      } catch (error) {}
    };
    this._autokernAccordion = accordion;
    document.querySelector("#kerning-autokern-accordion-slot").replaceWith(accordion);
  }

  _updateSuggestionPreviewControlsEnabled() {
    if (this._suggestionPreviewBandToggle) {
      this._suggestionPreviewBandToggle.disabled =
        !this.suggestionPreviewSettings.model.enabled;
    }
  }

  initSuggestionPreviewToggle() {
    const button = document.createElement("icon-button");
    button.id = "kerning-suggestion-preview-toggle";
    button.setAttribute("data-tooltipposition", "left");
    button.setAttribute(
      "data-tooltipaction",
      "action.kerning.toggle-suggestion-preview"
    );

    const updateButton = () => {
      const enabled = this.suggestionPreviewSettings.model.enabled;
      button.src = enabled ? "eye" : "eye-closed";
      button.setAttribute(
        "data-tooltip",
        translate(`kerning.tooltip.${enabled ? "hide" : "show"}-suggestions`)
      );
    };
    updateButton();

    // IconButton's onclick has no getter, so icon and hotkey share this function.
    const toggle = () =>
      this.suggestionPreviewSettings.setItem(
        "enabled",
        !this.suggestionPreviewSettings.model.enabled
      );
    button.onclick = toggle;
    this.suggestionPreviewSettings.addListener(updateButton);

    // Font mode has nothing to preview: the corner shows cell colours by class or status.
    this._fontModeCellDisplay = "class";
    const cellDisplayButton = html.createDomElement("segmented-control", {
      id: "kerning-font-cell-display-toggle",
      options: ["class", "status"].map((value) => ({ value, label: value })),
      value: this._fontModeCellDisplay,
    });
    cellDisplayButton.style.display = "none";
    cellDisplayButton.addEventListener("change", (event) => {
      this._fontModeCellDisplay = event.detail.value;
      this.refreshFontModeClassColors();
    });
    this._fontModeCellDisplayButton = cellDisplayButton;

    document
      .querySelector("#kerning-suggestion-preview-toggle-container")
      .append(button, cellDisplayButton);
    this._suggestionPreviewToggleButton = button;

    registerAction(
      "action.kerning.toggle-suggestion-preview",
      {
        topic: "0020-action-topics.menu.view",
        titleKey: "kerning.toggle-suggestion-preview",
        // getBaseKeyFromKeyEvent gives lowercase. Text fields are ignored.
        defaultShortCuts: [{ baseKey: "p" }],
      },
      () => {
        const activeTag = document.activeElement?.tagName;
        if (
          activeTag === "TEXTAREA" ||
          activeTag === "UI-TEXT-INPUT" ||
          activeTag === "INPUT" ||
          activeTag === "SELECT"
        ) {
          return;
        }
        toggle();
      }
    );
  }

  // Saved after each run, loaded on startup; junk marks live in the project (togglePairJunk).
  initRunSection() {
    this.autokernCache = new Map();
    this.autokernCalibration = null;
    this.autokernCoveredGlyphNames = new Set();
    this.autokernGlyphMetrics = {};
    this.autokernCacheLoadRevision = 0;
    this.renderCalibration();

    const runButton = document.querySelector("#kerning-run-button");
    runButton.onclick = () =>
      this.runAutokern().catch((error) => {
        console.error(error);
        message("Autokern failed", error.message || String(error));
      });

    // Not awaited; the load re-renders the table (which waits for its inputs).
    this.loadAutokernCacheFromStorage();
  }

  // renderPairTable refreshes the stale panel too.
  initStaleSection() {
    this.initGeometryStaleListener();
    const hint = html.createDomElement("icon-button", {
      "id": "kerning-stale-hint",
      "src": "help",
      "data-tooltip": translate("kerning.tooltip.remeasure"),
      "data-tooltipposition": "left",
    });
    document.querySelector("#kerning-stale-hint-slot").replaceWith(hint);
    const rerunButton = this.autokernElement("#kerning-stale-rerun-button");
    rerunButton.addEventListener("click", () =>
      this.runStaleGlyphs().catch((error) => {
        console.error(error);
        message("Re-measure failed", error.message || String(error));
      })
    );
    const recalcButton = this.autokernElement("#kerning-stale-recalc-button");
    recalcButton?.addEventListener("click", () =>
      this.recalculateMetricsOnlyGlyphs().catch((error) => {
        console.error(error);
        message("Spacing update failed", error.message || String(error));
      })
    );
    this.renderStaleSection();
  }

  // Spacing-only changes shift each cached number exactly (recalculateMetricsOnly); changed shapes are marked stale.
  async recalculateMetricsOnlyGlyphs() {
    if (this._staleRerunInFlight || !this.autokernCache?.size) {
      return;
    }
    const current = {};
    for (const glyphName of Object.keys(this.autokernGlyphMetrics || {})) {
      const glyphInstance = await this.fontController.getGlyphInstance(glyphName, {});
      if (glyphInstance) {
        current[glyphName] = glyphMetricsRecord(glyphInstance);
      }
    }
    const { cache, recalculated, remaining } = recalculateMetricsOnly(
      this.autokernCache,
      this.autokernGlyphMetrics,
      current
    );
    this.autokernCache = cache;
    // Answered glyphs take new metrics; others keep their measured baseline.
    const remainingSet = new Set(remaining);
    for (const [glyphName, metrics] of Object.entries(current)) {
      if (!remainingSet.has(glyphName)) {
        this.autokernGlyphMetrics[glyphName] = metrics;
      }
    }
    // The only walk that finds changed shapes.
    for (const glyphName of remaining) {
      this.autokernCache = markGlyphStale(this.autokernCache, glyphName);
    }
    await this.writeAutokernCacheToStorage();
    this.renderPairTable();
    const progressEl = this.autokernElement("#kerning-stale-progress");
    if (progressEl) {
      progressEl.textContent = remaining.length
        ? `Updated ${recalculated} pairs. Still to re-measure: ${truncateGlyphList(remaining)}.`
        : `Updated ${recalculated} pairs. Nothing to re-measure.`;
    }
  }

  // Stale plus added glyphs (added ones have no entry to mark).
  staleAndNewGlyphNames() {
    if (!this.autokernCache) {
      return { stale: [], added: [], all: [] };
    }
    const staleKey = [this.autokernCache, this._autokernMarkRevision];
    if (staleKey.some((value, index) => value !== this._staleGlyphKey?.[index])) {
      this._staleGlyphKey = staleKey;
      this._staleGlyphNames = getStaleGlyphNames(this.autokernCache);
    }
    const stale = this._staleGlyphNames;
    // An empty cache means no run yet, not all-new.
    let added = [];
    if (this.autokernCache.size) {
      const fontGlyphNames = Object.keys(this.fontController.glyphMap || {});
      // Uses the last run's covered set (a space has no entry); falls back to the cache.
      added = this.autokernCoveredGlyphNames?.size
        ? fontGlyphNames
            .filter((name) => !this.autokernCoveredGlyphNames.has(name))
            .sort()
        : glyphNamesNotInCache(this.autokernCache, fontGlyphNames);
    }
    return { stale, added, all: [...new Set([...stale, ...added])].sort() };
  }

  renderStaleSection() {
    const summaryEl = this.autokernElement("#kerning-stale-summary");
    const countEl = this.autokernElement("#kerning-stale-count");
    const newCountEl = this.autokernElement("#kerning-stale-new-count");
    const rerunButton = this.autokernElement("#kerning-stale-rerun-button");
    if (!summaryEl || !countEl || !newCountEl || !rerunButton) {
      return;
    }
    const { stale, added, all } = this.staleAndNewGlyphNames();
    const hasStale = all.length > 0;
    countEl.textContent = String(stale.length);
    newCountEl.textContent = String(added.length);
    rerunButton.disabled = !hasStale || !!this._staleRerunInFlight;
    const recalcButton = this.autokernElement("#kerning-stale-recalc-button");
    if (recalcButton) {
      // Not gated on staleness: saved spacing changes may mark nothing.
      recalcButton.disabled =
        !this.autokernCache?.size ||
        !!this._staleRerunInFlight ||
        !Object.keys(this.autokernGlyphMetrics || {}).length;
    }
  }

  // Plain text: the class relationship dropdown syncs only at setup.
  initAnalyticsSection() {
    this.initAutokernAccordion();
  }

  renderAnalyticsSection(potentialCount) {
    const staleEl = this.autokernElement("#kerning-analytics-stale-count");
    const savedEl = this.autokernElement("#kerning-analytics-exceptions-count");
    const potentialEl = this.autokernElement("#kerning-analytics-potential-count");
    const hiddenEl = this.autokernElement("#kerning-analytics-hidden-count");
    if (!staleEl || !savedEl || !potentialEl || !hiddenEl || !this.kerningController) {
      return;
    }

    potentialEl.textContent = `${potentialCount} pair${potentialCount === 1 ? "" : "s"}`;
    if (this._summariesChanged === false) {
      return;
    }

    const staleCount = this.staleAndNewGlyphNames().all.length;
    staleEl.textContent = `${staleCount} glyph${staleCount === 1 ? "" : "s"}`;

    // Stored values across all sources (the cache misses manual exceptions).
    const addresses = flattenPairAddresses(this.kerningController.values);
    const savedCount = countSavedPairExceptions(
      addresses,
      (name) => this.isLeftClassed(name),
      (name) => this.isRightClassed(name)
    );
    savedEl.textContent = `${savedCount} pair${savedCount === 1 ? "" : "s"}`;

    // Counted before the tab split.
    potentialEl.textContent = `${potentialCount} pair${potentialCount === 1 ? "" : "s"}`;

    const hiddenPairCount = this.autokernCache
      ? this.pairTableData.hiddenPairCount()
      : 0;
    const hiddenClassCount = countHiddenClassRules(
      this.hiddenClassRuleIds,
      this.activeSourceIdentifier()
    );
    const hiddenCount = hiddenPairCount + hiddenClassCount;
    hiddenEl.textContent = `${hiddenCount} row${hiddenCount === 1 ? "" : "s"}`;
  }

  // "marked-and-new" mode: every glyph touching a stale pair is rasterized, both sides.
  async runStaleGlyphs() {
    if (this._staleRerunInFlight) {
      return;
    }
    const { added, all: staleGlyphNames } = this.staleAndNewGlyphNames();
    if (!staleGlyphNames.length) {
      return;
    }
    this._staleRerunInFlight = true;
    this.renderStaleSection();
    const progressEl = this.autokernElement("#kerning-stale-progress");
    if (progressEl) {
      progressEl.textContent = "";
    }
    try {
      const params = this.autokernParamsController.model;
      const renderSize = this.autokernRenderSize;
      const unitsPerEm = this.fontController.unitsPerEm;
      const verticalExtent = this.autokernVerticalExtent;
      const bias = params.reach;
      const source = this.autokernSource;

      const missingControlGlyphs = CONTROL_GLYPH_NAMES.filter(
        (name) => !this.fontController.glyphMap?.[name]
      );
      if (missingControlGlyphs.length) {
        await message(
          "Can't re-measure",
          `Autokern calibrates on l, n and o. Add ${missingControlGlyphs.join(
            ", "
          )} to the font first.`
        );
        return;
      }

      // New glyphs pair with the whole font, so every glyph is rasterized (only changed or new pairs are measured).
      const candidatePool = added.length
        ? Object.keys(this.fontController.glyphMap || {})
        : staleGlyphNames;

      const glyphsToRasterize = new Set([
        ...CONTROL_GLYPH_NAMES,
        ...staleGlyphNames,
        ...candidatePool,
      ]);
      const rasters = {};
      const envelopes = {};
      const glyphMetrics = {};
      for (const glyphName of glyphsToRasterize) {
        const glyphInstance = await this.fontController.getGlyphInstance(glyphName, {});
        if (!glyphInstance) {
          continue;
        }
        const raster = rasterizeGlyph(glyphInstance, {
          renderSize,
          unitsPerEm,
          bias,
          verticalExtent,
        });
        rasters[glyphName] = { ...raster, data: Array.from(raster.data) };
        const scale = renderSize / unitsPerEm;
        const bounds = glyphInstance.controlBounds;
        envelopes[glyphName] = {
          xMin: bounds ? scale * bounds.xMin : 0,
          xMax: bounds ? scale * bounds.xMax : 0,
          advance: scale * glyphInstance.xAdvance,
        };
        glyphMetrics[glyphName] = glyphMetricsRecord(glyphInstance);
      }
      if (CONTROL_GLYPH_NAMES.some((name) => !rasters[name])) {
        throw new Error(
          `autokern: control glyph(s) missing from font (need ${CONTROL_GLYPH_NAMES.join(", ")})`
        );
      }

      const job = {
        source,
        renderSize,
        unitsPerEm,
        params: { ...params },
        rasters,
        envelopes,
        controlGlyphNames: CONTROL_GLYPH_NAMES,
        glyphNames: candidatePool,
        mode: "marked-and-new",
        existingCache: [...this.autokernCache.entries()],
      };

      const outcome = await this.runAutokernWorker(job, {
        title: "Re-measuring changed and new glyphs",
        description: `Glyphs: ${truncateGlyphList(staleGlyphNames)}`,
      });
      // Adds to the covered set on success only, as runAutokern does.
      if (outcome === "done") {
        for (const name of candidatePool) {
          this.autokernCoveredGlyphNames.add(name);
        }
        this.autokernGlyphMetrics = { ...this.autokernGlyphMetrics, ...glyphMetrics };
        await this.writeAutokernCacheToStorage();
      }

      // Diffs the target set against current stale glyphs (failed runs leave the cache unchanged).
      const { completedGlyphs, remainingGlyphs } = diffRerunTargets(
        staleGlyphNames,
        this.staleAndNewGlyphNames().all
      );
      if (progressEl) {
        progressEl.textContent = remainingGlyphs.length
          ? `Re-measured ${completedGlyphs.length} of ${staleGlyphNames.length} glyphs. ` +
            `Still changed: ${truncateGlyphList(remainingGlyphs)}.`
          : `Re-measured all ${completedGlyphs.length} glyphs.`;
      }
    } finally {
      this._staleRerunInFlight = false;
      this.renderStaleSection();
    }
  }

  get autokernSource() {
    return this._autokernSourceIdentifier;
  }

  // Drops pairs of deleted glyphs (e.g. an undone compose-all).
  pruneCacheToFontGlyphs() {
    const glyphMap = this.fontController.glyphMap;
    // An empty map means not loaded yet.
    if (!this.autokernCache?.size || !glyphMap || !Object.keys(glyphMap).length) {
      return false;
    }
    const pruned = pruneMissingGlyphs(this.autokernCache, Object.keys(glyphMap));
    if (pruned === this.autokernCache) {
      return false;
    }
    this.autokernCache = pruned;
    this.writeAutokernCacheToStorage();
    return true;
  }

  // Project junk marks are applied after load and win. Results are dropped if revision or source changed meanwhile (isStaleAsyncResult).
  async loadAutokernCacheFromStorage() {
    const revisionAtStart = ++this.autokernCacheLoadRevision;
    const sourceIdentifierAtStart = this.autokernSource;
    const stored = await readAutokernCacheFromOPFS(
      this.projectIdentifier,
      sourceIdentifierAtStart
    );
    if (
      isStaleAsyncResult(
        revisionAtStart,
        this.autokernCacheLoadRevision,
        sourceIdentifierAtStart,
        this.autokernSource
      )
    ) {
      return;
    }
    // Missing file: reset, so the previous source's numbers are not shown. Values are rounded (old files may hold fractions).
    this.autokernCache = stored
      ? new Map(
          stored.entries.map((entry) => [
            pairKey(entry.left, entry.right),
            Number.isFinite(entry.value)
              ? { ...entry, value: Math.round(entry.value) }
              : entry,
          ])
        )
      : new Map();
    this.autokernCache = this.applyStoredJunkMarksToCache(this.autokernCache);
    this.pruneCacheToFontGlyphs();
    this.loadPreviewExclusions();
    this.autokernCalibration = stored?.calibration || null;
    this.autokernCoveredGlyphNames = new Set(stored?.coveredGlyphNames || []);
    this.autokernGlyphMetrics = stored?.glyphMetrics || {};
    this.renderCalibration();
    this.renderPairTable();
  }

  // After each run and junk toggle. Writes take many turns, so they are serialized.
  async writeAutokernCacheToStorage() {
    const write = () =>
      writeAutokernCacheToOPFS(
        this.projectIdentifier,
        this.autokernSource,
        this.autokernCache,
        this.autokernCalibration,
        this.autokernCoveredGlyphNames,
        this.autokernGlyphMetrics
      );
    const result = (this._autokernCacheWrite ?? Promise.resolve()).then(write, write);
    this._autokernCacheWrite = result;
    await result;
  }

  // One set per mode: ordinary marks exclude, skip-all marks include. Switching reads the other set.
  loadPreviewExclusions() {
    const stored =
      this.fontController.customData?.[AUTOKERN_PREVIEW_EXCLUDED_CUSTOM_DATA_KEY] || [];
    // Keyed by source; entries without a mode are ordinary marks.
    this._previewExcludedPairs = new Set(
      stored
        .filter(({ mode }) => mode !== "skip")
        .map(({ source, left, right }) => rowId(source, left, right))
    );
    this._previewIncludedPairs = new Set(
      stored
        .filter(({ mode }) => mode === "skip")
        .map(({ source, left, right }) => rowId(source, left, right))
    );
  }

  previewMarkSet() {
    if (this.suggestionPreviewSettings?.model.skipAll) {
      if (!this._previewIncludedPairs) {
        this._previewIncludedPairs = new Set();
      }
      return this._previewIncludedPairs;
    }
    if (!this._previewExcludedPairs) {
      this._previewExcludedPairs = new Set();
    }
    return this._previewExcludedPairs;
  }

  // Class names (or glyph names if unclassed), matching buildClassClassGroups, so a class-row mark covers its pairs.
  classAddressForPair(left, right) {
    const leftClass = this.kerningController?.leftPairGroupMapping?.[left];
    const rightClass = this.kerningController?.rightPairGroupMapping?.[right];
    return [leftClass ? "@" + leftClass : left, rightClass ? "@" + rightClass : right];
  }

  isPairMarkedForPreview(left, right, source = this.autokernSource) {
    const marks = this.previewMarkSet();
    if (marks.has(rowId(source, left, right))) {
      return true;
    }
    const [classLeft, classRight] = this.classAddressForPair(left, right);
    return (
      (classLeft !== left || classRight !== right) &&
      marks.has(rowId(source, classLeft, classRight))
    );
  }

  pairHasOwnMark(left, right, source = this.autokernSource) {
    return this.previewMarkSet().has(rowId(source, left, right));
  }

  // Ordinary mode: only marked pairs are out. Skip-all: all except marked ones.
  isPairExcludedFromPreview(left, right, source = this.autokernSource) {
    const marked = this.isPairMarkedForPreview(left, right, source);
    return this.suggestionPreviewSettings?.model.skipAll ? !marked : marked;
  }

  async setPairExcludedFromPreview(
    left,
    right,
    excluded,
    source = this.autokernSource
  ) {
    const marks = this.previewMarkSet();
    const key = rowId(source, left, right);
    // In skip-all mode excluding removes the mark.
    const marked = this.suggestionPreviewSettings?.model.skipAll ? !excluded : excluded;
    if (marks.has(key) === marked) {
      return;
    }
    if (marked) {
      marks.add(key);
    } else {
      marks.delete(key);
    }
    if (!excluded) {
      this._manualPreviewPairs?.delete(key);
    }
    this.sceneModel?.updateScene();
    this.renderPairTable?.();
    const changes = await this.writePreviewExclusionsToProject();
    if (changes?.hasChange) {
      this.autokernUndoStack?.pushUndoRecord({
        change: changes.change,
        rollbackChange: changes.rollbackChange,
        info: {
          label: excluded ? "Skip Pair in Preview" : "Preview Pair",
          kind: "pairValues",
        },
      });
    }
  }

  // Writes the whole list; returns the performEdit record for undo.
  async writePreviewExclusionsToProject() {
    // Ordinary marks have no mode field (backward compatible).
    const excluded = [
      ...[...(this._previewExcludedPairs || [])].map((key) => {
        const [source, left, right] = JSON.parse(key);
        return { source, left, right };
      }),
      ...[...(this._previewIncludedPairs || [])].map((key) => {
        const [source, left, right] = JSON.parse(key);
        return { source, left, right, mode: "skip" };
      }),
    ];
    return await this.fontController.performEdit(
      "Skip Pair in Preview",
      "customData",
      (root) => {
        if (excluded.length) {
          root.customData[AUTOKERN_PREVIEW_EXCLUDED_CUSTOM_DATA_KEY] = excluded;
        } else {
          delete root.customData[AUTOKERN_PREVIEW_EXCLUDED_CUSTOM_DATA_KEY];
        }
      },
      this
    );
  }

  // markPairJunk returns a new Map and creates missing entries, so marks are not lost.
  applyStoredJunkMarksToCache(cache) {
    const junkPairs =
      this.fontController.customData?.[AUTOKERN_JUNK_PAIRS_CUSTOM_DATA_KEY] || [];
    let result = cache;
    for (const { left, right } of junkPairs) {
      result = markPairJunk(result, left, right, true);
    }
    return result;
  }

  // 100 px per 1000 units per em.
  get autokernRenderSize() {
    const unitsPerEm = this.fontController.unitsPerEm || 1000;
    return Math.round((unitsPerEm / 1000) * 100);
  }

  // Shared vertical extent so rows align; a fixed fraction of unitsPerEm (real ascender/descender are not exposed).
  get autokernVerticalExtent() {
    const unitsPerEm = this.fontController.unitsPerEm || 1000;
    return { yTop: unitsPerEm * 0.8, yBottom: unitsPerEm * -0.25 };
  }

  async runAutokern() {
    const params = this.autokernParamsController.model;
    const renderSize = this.autokernRenderSize;
    const unitsPerEm = this.fontController.unitsPerEm;
    const verticalExtent = this.autokernVerticalExtent;
    // Rasters are padded by the reach bias; if calibration widens it, envelopes clip at the edge (would need re-rasterizing).
    const bias = params.reach;

    const glyphNames = Object.keys(this.fontController.glyphMap || {});

    const source = this.autokernSource;

    // Calibration needs l, n and o; missing them is normal.
    const missingControlGlyphs = CONTROL_GLYPH_NAMES.filter(
      (name) => !this.fontController.glyphMap?.[name]
    );
    if (missingControlGlyphs.length) {
      await message(
        "Can't run autokern",
        `Autokern calibrates on l, n and o. Add ${missingControlGlyphs.join(
          ", "
        )} to the font first.`
      );
      return;
    }

    const glyphsToRasterize = new Set([...CONTROL_GLYPH_NAMES, ...glyphNames]);
    const rasters = {};
    const envelopes = {};
    const glyphMetrics = {};
    for (const glyphName of glyphsToRasterize) {
      const glyphInstance = await this.fontController.getGlyphInstance(glyphName, {});
      if (!glyphInstance) {
        continue;
      }
      const raster = rasterizeGlyph(glyphInstance, {
        renderSize,
        unitsPerEm,
        bias,
        verticalExtent,
      });
      // Plain array for postMessage; the worker rebuilds the typed array.
      rasters[glyphName] = { ...raster, data: Array.from(raster.data) };

      envelopes[glyphName] = glyphEnvelope(glyphInstance, renderSize, unitsPerEm);
      glyphMetrics[glyphName] = glyphMetricsRecord(glyphInstance);
    }

    if (CONTROL_GLYPH_NAMES.some((name) => !rasters[name])) {
      throw new Error(
        `autokern: control glyph(s) missing from font (need ${CONTROL_GLYPH_NAMES.join(", ")})`
      );
    }

    const mode = "everything";
    const job = {
      source,
      renderSize,
      unitsPerEm,
      // params is a Proxy (not cloneable).
      params: { ...params },
      rasters,
      envelopes,
      controlGlyphNames: CONTROL_GLYPH_NAMES,
      glyphNames,
      mode,
      existingCache: [...this.autokernCache.entries()].filter(
        ([, entry]) => entry.junk || entry.override
      ),
    };

    const outcome = await this.runAutokernWorker(job);
    // Only finished runs update the covered set; whole-font runs replace it.
    if (outcome === "done") {
      this.autokernCoveredGlyphNames = new Set(glyphNames);
      this.autokernGlyphMetrics = glyphMetrics;
      await this.writeAutokernCacheToStorage();
      this.renderStaleSection();
    }
  }

  async runAutokernWorker(
    job,
    { title = "Running autokern", description = null } = {}
  ) {
    const worker = new Worker(
      /* webpackChunkName: "autokern-worker" */ new URL(
        "./autokern-worker.js",
        import.meta.url
      ),
      { type: "module" } // Module worker (uses ES imports).
    );

    const progressContent = document.createElement("div");
    progressContent.textContent = "Starting…";

    const dialog = await dialogSetup(title, description, [
      { title: "Cancel", resultValue: "cancel", isCancelButton: true },
    ]);
    dialog.setContent(progressContent);

    const sourceAtStart = job.source;

    let workerError = null;
    const runResult = new Promise((resolve) => {
      worker.onmessage = async (event) => {
        const data = event.data;
        if (data.type === "progress") {
          progressContent.textContent = `Measuring pairs… ${data.done} of ${data.total}`;
        } else if (data.type === "calibration") {
          this.autokernCalibration = data.calibration;
          this.renderCalibration();
        } else if (data.type === "done") {
          if (sourceAtStart !== this.autokernSource) {
            message(
              "Results discarded",
              "The source changed during the run. Switch back and run again."
            );
            resolve("rejected-source-changed");
            return;
          }
          this.autokernCache = new Map(data.cache);
          // The worker skips junk pairs, so reapply project junk.
          this.autokernCache = this.applyStoredJunkMarksToCache(this.autokernCache);
          this.autokernCalibration = data.calibration;
          this.renderPairTable();
          this.renderCalibration();
          await this.writeAutokernCacheToStorage();
          resolve("done");
        } else if (data.type === "error") {
          console.error("autokern worker error:", data.error);
          workerError = data.error;
          resolve("error");
        }
      };
      worker.onerror = (event) => {
        console.error("autokern worker error:", event);
        workerError = event.message || "The worker stopped.";
        resolve("error");
      };
    });

    worker.postMessage({ type: "run", job });

    // Closes on Cancel or worker end; race both and close the other.
    const dialogRunPromise = dialog.run();
    const outcome = await Promise.race([
      dialogRunPromise.then((result) =>
        result === "cancel" || result === null ? "cancel-clicked" : result
      ),
      runResult,
    ]);

    if (outcome === "cancel-clicked") {
      // Results arrive only at the end, so cancelling discards the run.
      worker.terminate();
      dialog.cancel();
      return "cancelled";
    }

    dialog.cancel();
    worker.terminate();
    // After the cancel: only one dialog element exists.
    if (outcome === "error") {
      await message("Autokern failed", `The results did not change. ${workerError}`);
    }
    if (outcome === "done" && this.autokernCalibration?.settled === false) {
      const line = this.autokernCalibration.measurements
        .map((value, i) => `${CONTROL_GLYPH_NAMES[i]}: ${value.toFixed(1)}`)
        .join(", ");
      await message(
        "Check the spacing of l, n and o",
        `Their self-overlaps do not agree (${line}), so kerning may be unreliable until their spacing is fixed.`
      );
    }
    return outcome;
  }

  async initPairTableSection() {
    this.kerningController = await this.fontController.getKerningController("kern");

    this.autokernAppliedPairs = new Set();

    this.resultSelection = deselectAll();

    // Class rows have no cache entry, so kept in memory.
    // shortcut: lost on reload; persist in customData (like AUTOKERN_JUNK_PAIRS_CUSTOM_DATA_KEY) if needed.
    this.hiddenClassRuleIds = new Set();

    this.autokernFiltersController = new ObservableController({
      glyphName: "",
      side: "both",
      showHidden: false,
      onlyMarked: false,
      showCurrent: true,
      showProposed: true,
      showApply: true,
      showSuggestion: true,
      // Applied in pairRowVisible; stale or unavailable suggestions are never hidden.
      hideZeroCurrentSuggestions: false,
      // Arrays for JSON. unicodeTypes omits only non-unicode.
      unicodeTypes: [
        "uppercase",
        "lowercase",
        "punctuation",
        "symbols",
        "marks",
        "numbers",
        "composed",
      ],
      relationships: ["class-class", "class-unique", "unique-unique", "exceptions"],
      tableGlyphsetId: null,
      // "left", "current" or "delta" (descending, worst first).
      sortColumn: "delta",
      sortDirection: "desc",
      showIndividualMembers: false,
    });
    this.autokernFiltersController.synchronizeWithLocalStorage(
      "fontra-kerning-pairtable-filters."
    );
    // Adds "composed" to choices saved before it existed.
    try {
      const addedKey = "fontra-kerning-types-composed-added";
      const types = this.autokernFiltersController.model.unicodeTypes || [];
      if (!localStorage.getItem(addedKey) && !types.includes("composed")) {
        this.autokernFiltersController.setItem("unicodeTypes", [...types, "composed"]);
      }
      setDesktopPreference(addedKey, "1");
    } catch {}
    if (this.autokernFiltersController.model.sortColumn === "glyph") {
      this.autokernFiltersController.setItem("sortColumn", "left");
    }
    if (this.autokernFiltersController.model.sortColumn === "state") {
      this.autokernFiltersController.setItem("sortColumn", "delta");
    }
    const filters = this.autokernFiltersController.model;

    const glyphInput = document.querySelector("#kerning-pairtable-glyph");
    glyphInput.value = filters.glyphName;
    // A glyphName URL parameter overrides the stored filter.
    const urlGlyphName = new URL(window.location).searchParams.get("glyphName");
    if (urlGlyphName) {
      glyphInput.value = urlGlyphName;
      this.autokernFiltersController.setItem("glyphName", urlGlyphName);
    }
    this._pairTableLoadStatus = document.querySelector(
      "#kerning-pairtable-load-status"
    );
    this._glyphInputElement = glyphInput;
    this._previewPairSelections = new Map();
    this._glyphFilterError = document.querySelector("#kerning-pairtable-glyph-error");
    this._previewPairsChip = document.querySelector("#kerning-preview-pairs-filter");
    this._previewPairsChipLabel = document.querySelector(
      "#kerning-preview-pairs-filter-label"
    );
    const closeButton = document.querySelector("#kerning-preview-pairs-filter-close");
    closeButton.src = "x";
    closeButton.onclick = () => this.clearPreviewPairSelection();
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !this._previewPairSelections.size) {
        return;
      }
      const tagName = event.target?.tagName?.toLowerCase();
      if (
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        tagName === "ui-text-input"
      ) {
        return;
      }
      this.clearPreviewPairSelection();
    });
    glyphInput.addEventListener("input", () => {
      this.autokernFiltersController.setItem("glyphName", glyphInput.value.trim());
    });

    const sideLabels = [
      ["both", "Either side"],
      ["left", "Left"],
      ["right", "Right"],
    ];
    const sideDropdown = html.createDomElement("multi-select-dropdown", {
      label: "Glyph on",
      labelAbove: true,
      singleChoice: true,
      items: sideLabels.map(([value, label]) => ({
        value,
        label,
        checked: filters.side === value,
        showsLabel: value === "both",
      })),
    });
    sideDropdown.addEventListener("change", (event) => {
      this.autokernFiltersController.setItem("side", event.detail.checked[0]);
    });
    document
      .querySelector("#kerning-pairtable-filter-side-slot")
      .replaceWith(sideDropdown);

    const showHiddenCheckbox = document.querySelector(
      "#kerning-pairtable-filter-hidden"
    );
    showHiddenCheckbox.checked = filters.showHidden;
    showHiddenCheckbox.addEventListener("change", () => {
      this.autokernFiltersController.setItem("showHidden", showHiddenCheckbox.checked);
    });

    const onlyMarkedCheckbox = document.querySelector(
      "#kerning-pairtable-filter-only-marked"
    );
    onlyMarkedCheckbox.label = "show marked only";
    onlyMarkedCheckbox.checked = filters.onlyMarked;
    onlyMarkedCheckbox.addEventListener("change", () => {
      this.autokernFiltersController.setItem("onlyMarked", onlyMarkedCheckbox.checked);
    });

    const hideZeroCurrentCheckbox = document.querySelector(
      "#kerning-pairtable-hide-zero-current"
    );
    // Checked shows them: inverse of the stored flag.
    hideZeroCurrentCheckbox.checked = !filters.hideZeroCurrentSuggestions;
    hideZeroCurrentCheckbox.addEventListener("change", () => {
      this.autokernFiltersController.setItem(
        "hideZeroCurrentSuggestions",
        !hideZeroCurrentCheckbox.checked
      );
    });

    this._unicodeTypesDropdown = html.createDomElement("multi-select-dropdown", {
      label: "subset",
      labelAbove: true,
      items: UNICODE_TYPE_LABELS.map(([value, label]) => ({
        value,
        label,
        checked: filters.unicodeTypes.includes(value),
      })),
    });
    this._unicodeTypesDropdown.addEventListener("change", (event) => {
      this.autokernFiltersController.setItem("unicodeTypes", event.detail.checked);
    });
    document
      .querySelector("#kerning-pairtable-filter-unicode-slot")
      .replaceWith(this._unicodeTypesDropdown);

    const relationshipLabels = [
      ["class-class", "Class-to-class"],
      ["class-unique", "Class-to-unique"],
      ["unique-unique", "Unique-to-unique"],
      ["exceptions", "Class exceptions"],
    ];
    const relationshipsDropdown = html.createDomElement("multi-select-dropdown", {
      label: "pair type",
      labelAbove: true,
      items: relationshipLabels.map(([value, label]) => ({
        value,
        label,
        checked: filters.relationships.includes(value),
      })),
    });
    relationshipsDropdown.addEventListener("change", (event) => {
      this.autokernFiltersController.setItem("relationships", event.detail.checked);
    });
    document
      .querySelector("#kerning-pairtable-filter-relationships-slot")
      .replaceWith(relationshipsDropdown);

    this.tableGlyphsetSettingsController = new ObservableController({
      projectGlyphSets: readProjectGlyphSets(this.fontController),
      myGlyphSets: getMyGlyphSets(),
      projectGlyphSetSelection: [],
      myGlyphSetSelection: [],
    });
    this.tableGlyphsetsController = new GlyphSetsController(
      this.fontController,
      this.tableGlyphsetSettingsController
    );
    this._tableGlyphsetMembers = null;

    const glyphsetSettings = this.tableGlyphsetSettingsController.model;
    const glyphsetItems = [
      { value: "", label: "All", checked: !filters.tableGlyphsetId, showsLabel: true },
    ];
    for (const info of Object.values({
      ...glyphsetSettings.projectGlyphSets,
      ...glyphsetSettings.myGlyphSets,
    })) {
      // "" already means All.
      if (info.url === THIS_FONTS_GLYPHSET) {
        continue;
      }
      glyphsetItems.push({
        value: info.url,
        label: info.name,
        checked: filters.tableGlyphsetId === info.url,
      });
    }
    const glyphsetDropdown = html.createDomElement("multi-select-dropdown", {
      label: "glyphset",
      labelAbove: true,
      singleChoice: true,
      items: glyphsetItems,
    });
    document
      .querySelector("#kerning-pairtable-filter-glyphset-slot")
      .replaceWith(glyphsetDropdown);

    const applyTableGlyphsetSelection = async (glyphsetId) => {
      if (!glyphsetId) {
        this._tableGlyphsetMembers = null;
      } else {
        const entries = await this.tableGlyphsetsController.loadGlyphSet(glyphsetId);
        // shortcut: literal glyph names, no character map lookup.
        this._tableGlyphsetMembers = new Set(entries.map((entry) => entry.glyphName));
      }
      this.renderPairTable();
    };
    if (filters.tableGlyphsetId) {
      applyTableGlyphsetSelection(filters.tableGlyphsetId);
    }
    glyphsetDropdown.addEventListener("change", (event) => {
      const glyphsetId = event.detail.checked[0] || null;
      this.autokernFiltersController.setItem("tableGlyphsetId", glyphsetId);
      applyTableGlyphsetSelection(glyphsetId);
    });

    const showMembersCheckbox = document.querySelector(
      "#kerning-pairtable-show-members"
    );
    showMembersCheckbox.checked = filters.showIndividualMembers;
    showMembersCheckbox.addEventListener("change", () => {
      this.autokernFiltersController.setItem(
        "showIndividualMembers",
        showMembersCheckbox.checked
      );
    });

    this._pairTable = html.createDomElement("data-table");
    this._pairTable.tableClassName = "kerning-pairtable-table";
    this._pairTable.look = "data";
    this._pairTable.tbodyId = "kerning-pairtable-body";
    this._pairTable.sortableClassName = "kerning-pairtable-sortable";
    this._pairTable.sortActiveClassName = "kerning-pairtable-sort-active";
    this._pairTable.sortLabelClassName = "kerning-pairtable-sort-label";
    this._pairTable.selectAllClassName = "kerning-pairtable-select-all";
    // Covers every admitted row, not just the visible window.
    this._pairTable.columns = [
      // The arrow shows on the sorting column: L by left glyph, R by right.
      {
        label: "L",
        sortKey: "left",
        sortable: true,
        selectAll: true,
        size: "draggable",
        width: 56,
      },
      {
        label: "Current",
        size: "draggable",
        width: 64,
        minWidth: 64,
        sortKey: "current",
        sortable: true,
        headerClassName: "kerning-pairtable-current-col",
      },
      // Proposed carries the delta, so it sorts by delta.
      {
        label: "Suggested",
        size: "draggable",
        width: 96,
        key: "showProposed",
        hideable: true,
        sortKey: "proposed",
        sortable: true,
        headerClassName: "kerning-pairtable-proposed-col",
      },
      { label: "R", sortKey: "right", sortable: true, size: "draggable", width: 56 },
      { label: "", headerClassName: "kerning-pairtable-apply-col", size: "stretch" },
    ];
    this._pairTable.onSort = (column) => {
      const current = this.autokernFiltersController.model;
      if (current.sortColumn === column) {
        this.autokernFiltersController.setItem(
          "sortDirection",
          current.sortDirection === "desc" ? "asc" : "desc"
        );
      } else {
        this.autokernFiltersController.setItem("sortColumn", column);
        this.autokernFiltersController.setItem(
          "sortDirection",
          column === "delta" ? "desc" : "asc"
        );
      }
    };
    this._pairTable.onSelectAllChange = (checked) => {
      const ids = this.admittedPairTableRowIds();
      this.resultSelection = checked ? { selected: new Set(ids) } : deselectAll();
      this.applyResultSelectionToDom();
      this.syncSelectAllCheckboxes();
      this.refreshResetArmState();
      this.updatePairPreview();
    };
    this._pairTable.onRowClick = (id, event) => this.selectRowFromClick(id, event);
    this._pairTable.selectedRowClassName = "kerning-pairtable-row-highlighted";
    this._pairTable.windowSize = 100;
    this._pairTable.windowStep = 25;
    this._pairTable.windowEdge = 200;
    this._pairTable.minHeight = 120;
    this._pairTable.resizable = true;
    this._pairTable.heightStorageKey = "fontra-kerning-pairtable-table-height";
    this._pairTable.columnWidthsStorageKey = "fontra-kerning-pairtable-column-widths";
    this._pairTable.copyableSelector =
      ".kerning-pairtable-glyph-name, .kerning-pairtable-class-name";
    this._pairTable.onColumnToggle = (key, visible) =>
      this.autokernFiltersController.setItem(key, visible);
    document
      .querySelector("#kerning-pairtable-table-mount")
      .appendChild(this._pairTable);

    // Two keys, one update.
    this.autokernFiltersController.addListener(() => this.schedulePairTableRefresh());

    document
      .querySelector("#kerning-pairtable-apply-selected")
      .addEventListener("click", () => this.applySelectedPairRows());

    const resetZeroButton = document.querySelector("#kerning-pairtable-reset-zero");
    this._resetZeroDefaultLabel = resetZeroButton.textContent.trim();
    this.resetArmedKey = null;
    resetZeroButton.addEventListener("click", () => this.resetSelectedPairRows());

    document
      .querySelector("#kerning-pairtable-deselect")
      .addEventListener("click", () => {
        this.resultSelection = deselectAll();
        this.applyResultSelectionToDom();
        this.syncSelectAllCheckboxes();
        this.refreshResetArmState();
        this.updatePairPreview();
      });

    this.activeResultsTab = "all";
    const tabs = document.querySelector("#kerning-pairtable-tabs");
    tabs.options = [
      { value: "all", label: "All" },
      { value: "suggestions", label: "Suggestions" },
      { value: "potential", label: "Possible exceptions" },
    ];
    tabs.value = "all";
    tabs.addEventListener("change", (event) => this.setResultsTab(event.detail.value));

    this._kerningValuesChangeMatchPattern = { kerning: null };
    // Reflows the scene every change (one class write affects many pairs); the table waits for the finished edit to keep drags smooth.
    this._kerningValuesChangeListener = (change) => {
      this.invalidatePairRows(change);
      this.scheduleSceneRebuild();
    };
    this.fontController.addChangeListener(
      this._kerningValuesChangeMatchPattern,
      this._kerningValuesChangeListener,
      true,
      true
    );
    this._kerningValuesFinalListener = () => {
      this._kerningRevision = (this._kerningRevision || 0) + 1;
      this.schedulePairTableRefresh();
    };
    this.fontController.addChangeListener(
      this._kerningValuesChangeMatchPattern,
      this._kerningValuesFinalListener
    );
    // pagehide: each view is its own page.
    window.addEventListener("pagehide", () => this.disposeKerningChangeSubscription());
    this.initComposedGlyphTracking();
    this.initFiltersAccordion();

    this.renderPairTable();
  }

  initFiltersAccordion() {
    const storageKey = "fontra-kerning-accordion-open.filters";
    let stored = null;
    try {
      stored = localStorage.getItem(storageKey);
    } catch (error) {
      stored = null;
    }
    const item = {
      id: "kerning-accordion-filters",
      label: "filters",
      open: stored === null ? true : stored === "true",
      content: document.querySelector("#kerning-pairtable-filter-body"),
    };
    const accordion = new Accordion();
    accordion.setAttribute("switch", "");
    accordion.id = "kerning-filters-accordion";
    accordion.items = [item];
    accordion.onItemOpenClose = (_, open) => {
      try {
        setDesktopPreference(storageKey, String(open));
      } catch (error) {}
    };
    document.querySelector("#kerning-filters-accordion-slot").replaceWith(accordion);
  }

  scheduleSceneRebuild() {
    if (this._sceneRebuildFrame != null) return;
    this._sceneRebuildFrame = requestAnimationFrame(() => {
      this._sceneRebuildFrame = null;
      this.sceneModel.updateScene();
    });
  }

  schedulePairTableRefresh({ rebuildScene = false } = {}) {
    if (rebuildScene) {
      this._pairTableRefreshWantsScene = true;
    }
    if (this._pairTableRefreshFrame != null) return;
    this._pairTableRefreshFrame = requestAnimationFrame(() => {
      this._pairTableRefreshFrame = null;
      const wantsScene = this._pairTableRefreshWantsScene;
      this._pairTableRefreshWantsScene = false;
      this.renderPairTable();
      if (wantsScene) {
        // setPreviewPairs ignores unchanged text, so rebuild explicitly.
        this.sceneModel.updateScene();
      }
    });
  }

  installManualKerningPreviewBehavior() {
    this._manualPreviewPairs = new Map();
    // Pairs under an active drag (_manualPreviewPairs outlives the drag).
    this._liveManualPreviewPairs = new Set();
    const tool = this.tools["kerning-tool"];
    const getEditContext = tool.getEditContext.bind(tool);
    tool.getEditContext = (...args) => {
      const result = getEditContext(...args);
      if (!result.editContext) return result;
      const pairs = tool.selectedHandles.map((handle) => {
        const { leftGlyph, rightGlyph } = tool.getGlyphNamesFromSelector(
          handle.selector
        );
        return [leftGlyph, rightGlyph];
      });
      const source = tool.getSourceIdentifier() || this.autokernSource;
      if (
        this.suggestionPreviewSettings?.model.enabled &&
        (this._chipMode === "phrase" || this._chipMode === "pair")
      ) {
        result.values = result.values.map((stored, index) => {
          const [left, right] = pairs[index];
          return (
            this.getSuggestionPreviewValue(
              left,
              right,
              this.autokernCache?.get(pairKey(left, right)),
              source
            ) ?? stored
          );
        });
      }
      const beginEdit = () => this.beginManualKerningPreviewEdit(pairs, source);
      const endEdit = () => {
        for (const [left, right] of pairs) {
          this._liveManualPreviewPairs.delete(rowId(source, left, right));
        }
        this.canvasController.requestUpdate();
      };
      const context = result.editContext;
      const editContinuous = context.editContinuous.bind(context);
      context.editContinuous = (values, label) => {
        // Rule creation can rebuild before the first value.
        this.sceneController.autoViewBox = false;
        this.sceneController.scrollAdjustBehavior = null;
        // Switch to the manual value only once the first edit value arrives.
        const manualValues = async function* () {
          for await (const value of values) {
            beginEdit();
            yield value;
          }
        };
        return Promise.resolve(editContinuous(manualValues(), label)).finally(endEdit);
      };
      const deleteValues = context.delete.bind(context);
      context.delete = (...deleteArgs) => {
        beginEdit();
        return Promise.resolve(deleteValues(...deleteArgs)).finally(endEdit);
      };
      return result;
    };
  }

  beginManualKerningPreviewEdit(pairs, source) {
    this.sceneController.autoViewBox = false;
    this.sceneController.scrollAdjustBehavior = null;
    for (const [left, right] of pairs) {
      this._manualPreviewPairs.set(
        rowId(source, left, right),
        this.autokernCache?.get(pairKey(left, right))
      );
      this._liveManualPreviewPairs?.add(rowId(source, left, right));
      // A manual kern answers the proposal; the pair stays out of the preview until restored.
      if (this.suggestionPreviewSettings?.model.enabled) {
        this.setPairExcludedFromPreview(left, right, true, source);
      }
    }
    this.canvasController.requestUpdate();
  }

  // Whole units: the kerning tool adds integer steps.
  getSuggestionPreviewValue(left, right, entry, source = this.autokernSource) {
    const key = rowId(source, left, right);
    if (this._manualPreviewPairs?.has(key)) {
      if (this._manualPreviewPairs.get(key) === entry) {
        return (
          this.kerningController.getGlyphPairValueForSource(left, right, source) ?? 0
        );
      }
      this._manualPreviewPairs.delete(key);
    }
    // After the manual block, since an active drag sets the spacing.
    if (this.isPairExcludedFromPreview(left, right, source)) {
      return undefined;
    }
    return this.effectiveSuggestion(left, right, entry, source);
  }

  installPairPreviewLayout() {
    const buildScene = this.sceneModel.buildScene.bind(this.sceneModel);
    this.sceneModel.buildScene = async (...args) => {
      const scene = await buildScene(...args);
      if (scene && this._chipMode === "pair") {
        layoutPairPreview(
          scene,
          this.suggestionPreviewSettings?.model.pairsPerRow,
          this.fontController.unitsPerEm,
          this.suggestionPreviewSettings?.model.pairDistance ?? undefined
        );
      }
      return scene;
    };
  }

  // Matched by reference, so reuse the same object.
  disposeKerningChangeSubscription() {
    if (!this._kerningValuesChangeListener) {
      return;
    }
    this.fontController.removeChangeListener(
      this._kerningValuesChangeMatchPattern,
      this._kerningValuesChangeListener,
      true
    );
    this.fontController.removeChangeListener(
      this._kerningValuesChangeMatchPattern,
      this._kerningValuesFinalListener
    );
    if (this._pairTableRefreshFrame != null) {
      cancelAnimationFrame(this._pairTableRefreshFrame);
      this._pairTableRefreshFrame = null;
    }
    this._kerningValuesChangeListener = null;
  }

  setResultsTab(tab) {
    if (!["all", "suggestions", "potential"].includes(tab)) {
      return;
    }
    this.activeResultsTab = tab;
    const tabs = document.querySelector("#kerning-pairtable-tabs");
    if (tabs && tabs.value !== tab) {
      tabs.value = tab;
    }
    this.renderPairTable();
  }

  // Via characterLinesFromString, so glyphs can be named by character.
  parseExcludedGlyphNames(text) {
    const tokens = (text || "").split(/[\s,]+/).filter((token) => token.length > 0);
    if (!tokens.length) {
      return [];
    }
    const asPhrase = tokens.map((token) => `/${token}`).join(" ");
    const characterLines = characterLinesFromString(
      asPhrase,
      this.fontController.characterMap,
      this.fontController.glyphMap,
      {},
      {},
      undefined
    );
    const names = [];
    for (const line of characterLines) {
      for (const info of line) {
        if (info.glyphName) {
          names.push(info.glyphName);
        }
      }
    }
    return names;
  }

  activeSourceIdentifier() {
    return this.autokernSource;
  }

  selectRowFromClick(id, event) {
    const additive = event.ctrlKey || event.metaKey;
    if (
      !event.shiftKey &&
      !additive &&
      this.resultSelection.selected.size === 1 &&
      this.resultSelection.selected.has(id)
    ) {
      this.resultSelection = deselectAll();
      this._selectionAnchorId = null;
    } else if (event.shiftKey && this._selectionAnchorId) {
      this.resultSelection = selectRange(
        this.resultSelection,
        this._selectionAnchorId,
        id,
        this.loadedPairTableRowIds()
      );
    } else {
      this.resultSelection = selectRow(
        this.resultSelection,
        id,
        event.ctrlKey || event.metaKey
      );
      this._selectionAnchorId = id;
    }
    this.applyResultSelectionToDom();
    this.syncSelectAllCheckboxes();
    this.refreshResetArmState();
    this.updatePairPreview();
  }

  loadedPairTableRowIds() {
    return this._pairTable?.loadedRowIds() ?? [];
  }

  // Every admitted row (loadedPairTableRowIds covers only the window).
  admittedPairTableRowIds() {
    return Array.from(this._pairTableItems || [], (row) => this.pairTableRowIdAt(row));
  }

  syncSelectAllCheckboxes() {
    // Pruned to admitted rows each render.
    const total = this._pairTableItems?.length || 0;
    const selectedCount = this.resultSelection.selected.size;
    this._pairTable?.setSelectAllState({
      checked: total > 0 && selectedCount === total,
      indeterminate: selectedCount > 0 && selectedCount < total,
    });
  }

  // Rebuilt rows need restyling.
  applyResultSelectionToDom() {
    this._pairTable?.setSelectedRows(this.resultSelection.selected);
  }

  // A changed target set disarms reset.
  refreshResetArmState() {
    const currentTargetIds = [...this.resultSelection.selected];
    const currentKey = currentTargetIds.length
      ? JSON.stringify([...currentTargetIds].sort())
      : null;
    if (this.resetArmedKey && this.resetArmedKey !== currentKey) {
      this.resetArmedKey = null;
    }
    this.updateResetButtonLabel();
  }

  updateResetButtonLabel() {
    const button = document.querySelector("#kerning-pairtable-reset-zero");
    if (!button) {
      return;
    }
    if (this.resetArmedKey) {
      const count = JSON.parse(this.resetArmedKey).length;
      button.label = `Set ${count} pair${count === 1 ? "" : "s"} to 0? Click again`;
    } else {
      button.label = this._resetZeroDefaultLabel;
    }
  }

  pairRowData(entry, classed) {
    const current =
      this.kerningController.getGlyphPairValueForSource(
        entry.left,
        entry.right,
        this.autokernSource
      ) ?? 0;
    // A stored zero is an explicit rule.
    const hasExplicitPair = explicitPairExists(
      this.kerningController,
      entry.left,
      entry.right
    );
    const hasClass = this.isLeftClassed(entry.left) || this.isRightClassed(entry.right);
    const kind = !hasClass
      ? "unique-pair"
      : hasExplicitPair
        ? "pair-exception"
        : "member-pair";
    // Members within tolerance are answered by the class (no own proposal); divergent ones keep theirs as potential overrides. Unmeasured: none.
    const measured = Number.isFinite(entry.value);
    const isCandidate =
      measured && this.isOverrideCandidate(entry.left, entry.right, entry.value);
    const answeredByClass = this.pairAnsweredByClass(entry.left, entry.right);
    const suggestion = measured
      ? (this.effectiveSuggestion(entry.left, entry.right, entry) ?? entry.value)
      : null;
    return {
      left: entry.left,
      right: entry.right,
      suggestion,
      current,
      delta: suggestion == null ? NaN : suggestion - current,
      answeredByClass,
      ownSuggestion: entry.value,
      hidden: hiddenFromCacheEntry(entry),
      stale: entry.stale,
      override: !!entry.override,
      classed,
      explicitPairExists: hasExplicitPair,
      kind,
      isCandidate,
    };
  }

  // Every render, so headers follow outside filter changes.
  updateSortHeaders() {
    const { sortColumn, sortDirection } = this.autokernFiltersController.model;
    this._pairTable?.setSortState(sortColumn, sortDirection);
  }

  isEntryClassed(entry) {
    return (
      !!this.kerningController.leftPairGroupMapping[entry.left] &&
      !!this.kerningController.rightPairGroupMapping[entry.right]
    );
  }

  isLeftClassed(glyphName) {
    return !!this.kerningController.leftPairGroupMapping[glyphName];
  }

  isRightClassed(glyphName) {
    return !!this.kerningController.rightPairGroupMapping[glyphName];
  }

  // The most specific cascade address, not the one holding the value.
  bucketForPair(left, right) {
    return `${this.isLeftClassed(left) ? "class" : "unique"}-${
      this.isRightClassed(right) ? "class" : "unique"
    }`;
  }

  // Literal values outrank class addresses; a write shadows a class cell only if it has data for the pair. Zero is literal and does not shadow.
  wouldShadowClassCell(left, right) {
    if (!this.isLeftClassed(left) && !this.isRightClassed(right)) {
      return false;
    }
    return this.kerningController.getPairValues(left, right) === undefined;
  }

  // Same specificity order as getPairsToTry.
  describeShadowedClassCell(left, right) {
    const leftClass = this.kerningController.leftPairGroupMapping[left];
    const rightClass = this.kerningController.rightPairGroupMapping[right];
    if (leftClass && rightClass) {
      return `@${leftClass} × @${rightClass}`;
    }
    return leftClass ? `@${leftClass} × ${right}` : `${left} × @${rightClass}`;
  }

  // A class member without its own pair (override candidates too, until excepted). Shared by table and canvas.
  pairAnsweredByClass(left, right) {
    if (left.startsWith("@") || right.startsWith("@")) {
      return false;
    }
    if (!this.isLeftClassed(left) && !this.isRightClassed(right)) {
      return false;
    }
    return !explicitPairExists(this.kerningController, left, right);
  }

  // Median of member measurements without outliers, not the stored class value.
  classProposalForPair(left, right) {
    const [classLeft, classRight] = this.classAddressForPair(left, right);
    return this.classProposalAt(classLeft, classRight);
  }

  classProposalAt(classLeft, classRight) {
    const table = this.pairTableData;
    table.ensureProposals(this.pairTableInput());
    return table.proposalFor(classLeft, classRight);
  }

  // Table numbers; each input change rebuilds only its dependents.
  get pairTableData() {
    this._pairTableData ??= new PairTable();
    return this._pairTableData;
  }

  pairTableInput() {
    const { kerningController } = this;
    return {
      cache: this.autokernCache,
      fontEnvelopes: this._fontEnvelopes,
      reach: this._fontEnvelopeReach,
      leftMapping: kerningController.leftPairGroupMapping,
      rightMapping: kerningController.rightPairGroupMapping,
      groupThreshold: this.autokernParamsController.model.groupThreshold,
      sourceIdentifier: this.autokernSource,
      kernData: kerningController.kernData,
    };
  }

  invalidatePairRows(change) {
    const addresses = kerningAddressesFromChange(change);
    if (addresses) {
      this._pairTableData?.markAddressesChanged(addresses);
    } else {
      this._pairTableData?.markStoredChanged();
    }
  }

  pairTableRowIdAt(row) {
    const table = this.pairTableData;
    return rowId(
      this.activeSourceIdentifier(),
      table.leftName(row),
      table.rightName(row)
    );
  }

  pairTableItemAt(row) {
    const table = this.pairTableData;
    const sortId = this.pairTableRowIdAt(row);
    if (table.isClassRow(row)) {
      const group = table.classGroupAt(row);
      const stats = this.computeFoldGroupStats(
        group,
        this.autokernParamsController.model.groupThreshold
      );
      return {
        renderKind: "class-rule",
        group,
        stats,
        median: stats.median,
        left: group.left,
        right: group.right,
        current: group.current,
        delta: stats.median == null ? NaN : stats.median - group.current,
        isCandidate: false,
        sortId,
      };
    }
    const entry = table.entryAt(row);
    const pairRow = this.pairRowData(
      entry,
      this.isLeftClassed(entry.left) || this.isRightClassed(entry.right)
    );
    return {
      renderKind: "pair",
      row: pairRow,
      left: pairRow.left,
      right: pairRow.right,
      current: pairRow.current,
      delta: pairRow.delta,
      isCandidate: pairRow.isCandidate,
      sortId,
    };
  }

  *selectedPairTableRows() {
    const table = this.pairTableData;
    const selected = table.markRows(this.resultSelection.selected);
    for (const row of this._pairTableItems || []) {
      if (selected[row]) {
        yield {
          left: table.leftName(row),
          right: table.rightName(row),
          isClassRow: table.isClassRow(row),
        };
      }
    }
  }

  // The rule's proposal where a rule answers, else the pair's measurement (same on canvas and table).
  effectiveSuggestion(left, right, entry, source = this.autokernSource) {
    if (!entry || entry.stale || !Number.isFinite(entry.value)) {
      return undefined;
    }
    if (this.pairAnsweredByClass(left, right)) {
      const proposal = this.classProposalForPair(left, right);
      return proposal === undefined ? undefined : Math.round(proposal);
    }
    return Math.round(entry.value);
  }

  // Suggestion minus the cascade value at the active source; unlike isRowAboveThreshold, which uses the stored value.
  overrideDivergence(left, right, suggestedValue) {
    const groupResolved =
      this.kerningController.getGlyphPairValueForSource(
        left,
        right,
        this.autokernSource
      ) ?? 0;
    return suggestedValue - groupResolved;
  }

  // Applying the suggestion would shadow a class cell and differs from it by at least groupThreshold.
  isOverrideCandidate(left, right, suggestedValue) {
    if (!this.wouldShadowClassCell(left, right)) {
      return false;
    }
    const groupThreshold = this.autokernParamsController.model.groupThreshold;
    return (
      Math.abs(this.overrideDivergence(left, right, suggestedValue)) >= groupThreshold
    );
  }

  // Rebuilds the active tab once its state exists. A typed glyph narrows class rows; class and pair rows share tbody, selection and builder.
  renderPairTable() {
    const tbody = document.querySelector("#kerning-pairtable-body");
    if (
      !this.autokernCache ||
      !this.kerningController ||
      !this.autokernFiltersController ||
      !tbody
    ) {
      return;
    }

    // The suggestion layer reads the cache every draw, so repaint on cache changes.
    this.canvasController.requestUpdate();

    const updateStart = performance.now();
    const table = this.pairTableData;
    table.ensure(this.pairTableInput());

    // Data-dependent only; redrawn when the data changes.
    const summaryKey = [
      this.autokernCache,
      this._autokernMarkRevision,
      this._kerningRevision,
      this.autokernCoveredGlyphNames,
      this.autokernGlyphMetrics,
      Object.keys(this.fontController.glyphMap || {}).length,
      this.hiddenClassRuleIds?.size,
      this.activeSourceIdentifier(),
      this.autokernParamsController.model.threshold,
      !!this._staleRerunInFlight,
    ];
    const summariesChanged =
      !this._summaryKey ||
      summaryKey.some((value, index) => value !== this._summaryKey[index]);
    this._summaryKey = summaryKey;
    if (summariesChanged) {
      this.renderAutokernStatus();
      // Refreshes the stale panel with every table render.
      this.renderStaleSection();
    }
    this._summariesChanged = summariesChanged;

    const filters = this.autokernFiltersController.model;
    const threshold = this.autokernParamsController.model.threshold;
    const groupThreshold = this.autokernParamsController.model.groupThreshold;
    const glyphName = filters.glyphName;
    this._glyphFilter = resolveGlyphFilter(glyphName, this.pairInputResolver());
    const previewPairs = this.previewFilterPairs();
    this._previewPairsChip.hidden = !previewPairs.length;
    this._previewPairsChipLabel.textContent = previewPairs.length
      ? `Previewing ${previewPairs.map(([l, r]) => `${l}–${r}`).join(", ")}`
      : "";
    const tab = this.activeResultsTab || "all";

    this._unicodeTypesSet = new Set(filters.unicodeTypes);
    this._relationshipsSet = new Set(filters.relationships);

    const queryKey = JSON.stringify([
      filters,
      threshold,
      groupThreshold,
      this.autokernParamsController.model.maxThreshold,
      tab,
      this.activeSourceIdentifier(),
      previewPairs,
      this._tableGlyphsetMembers ? [...this._tableGlyphsetMembers] : null,
    ]);
    // Same query keeps the scroll window; filter, sort or source changes reset it.
    if (this._pairTableQueryKey !== queryKey) {
      this._pairTableResetWindow = true;
    }
    this._pairTableQueryKey = queryKey;
    this._pairTableItems = [];
    this.updatePairTableLoadStatus();
    // Not cleared: setRows replaces rows and restores focus. With no types checked, show a message.
    if (this._unicodeTypesSet.size === 0 || this._relationshipsSet.size === 0) {
      // Drop the item list so scrolling cannot restore old rows.
      this._pairTable?.setRows([], () => null);
      const emptyRow = document.createElement("tr");
      const emptyCell = document.createElement("td");
      emptyCell.colSpan = 7;
      emptyCell.className = "kerning-pairtable-nothing-selected";
      emptyCell.textContent =
        this._unicodeTypesSet.size === 0
          ? "Pick at least one glyph type."
          : "Pick at least one pair type.";
      emptyRow.appendChild(emptyCell);
      tbody.appendChild(emptyRow);
      this.syncSelectAllCheckboxes();
      this.resultSelection = retainVisible(this.resultSelection, new Set());
      this.refreshResetArmState();
      this.updatePairPreview();
      this.renderAnalyticsSection(0);
      return;
    }
    // Keyed by row id each render, so actions can act on the whole selection.
    this._pairRowByRowId = new Map();

    this._pairTable?.setColumnVisible("showProposed", filters.showProposed);
    // Apply buttons hide with the column.
    this._pairTable?.table?.classList.toggle(
      "kerning-pairtable-hide-apply",
      filters.showProposed === false
    );
    this._pairTable?.table?.classList.toggle(
      "kerning-pairtable-hide-delta",
      filters.showSuggestion === false
    );
    if (this._pairTable) {
      this._pairTable.extraMenuItems = [
        {
          key: "showSuggestion",
          label: "Difference",
          visible: filters.showSuggestion !== false,
        },
      ];
    }

    this.updateSortHeaders();

    // Non-Unicode filters only the table.
    this.updateNonUnicodeNote();

    // "!" exposes a glyph; exposure and the members checkbox gate only member-pair rows.
    const unicodeTypes = [...this._unicodeTypesSet];
    const { rows, potentialCount } = table.filter({
      glyphFilter: this._glyphFilter,
      side: filters.side,
      typeMatches: (name) =>
        glyphTypeMatches(
          name,
          unicodeTypes,
          this.fontController.glyphMap,
          this._composedGlyphNames
        ),
      glyphset: this._tableGlyphsetMembers,
      relationships: this._relationshipsSet,
      exposedNames: this._glyphFilter.exposed || new Set(),
      previewPairs,
      showHidden: filters.showHidden,
      onlyMarked: filters.onlyMarked,
      marks: filters.onlyMarked ? this.previewMarkSet() : [],
      hiddenClassRuleIds: this.hiddenClassRuleIds,
      appliedPairs: [...this.autokernAppliedPairs].map((key) => key.split("\0")),
      showIndividualMembers: filters.showIndividualMembers,
      tab,
      ...deltaBoundsForTab(
        tab,
        threshold,
        this.autokernParamsController.model.maxThreshold
      ),
      hideZeroCurrent: filters.hideZeroCurrentSuggestions,
    });

    this.renderAnalyticsSection(potentialCount);

    // Capture highlighted pairs first: a write may filter a row out and clear its highlight.
    const highlightCountBeforePrune = this.resultSelection.selected.size;
    const pairsBeforePrune = highlightCountBeforePrune
      ? this.expandHighlightedRowsToPairs()
      : [];

    this._pairTableItems = table.sort(rows, filters.sortColumn, filters.sortDirection);
    if (highlightCountBeforePrune) {
      const admitted = new Uint8Array(table.rowCount);
      for (const row of rows) {
        admitted[row] = 1;
      }
      this.resultSelection = {
        selected: new Set(
          [...this.resultSelection.selected].filter((id) => {
            const [sourceId, left, right] = JSON.parse(id);
            return (
              sourceId === this.autokernSource && admitted[table.rowOf(left, right)]
            );
          })
        ),
      };
    }
    const highlightLostToPrune =
      highlightCountBeforePrune > 0 && this.resultSelection.selected.size === 0;
    this.renderPairTableWindow();
    this.refreshResetArmState();
    this.updatePairPreview(
      highlightLostToPrune ? { fallbackPairs: pairsBeforePrune } : {}
    );
    // Verbose-level timing log.
    console.debug(
      `pair table update: ${(performance.now() - updateStart).toFixed(1)} ms`
    );
  }

  // Always a full rebuild.
  renderPairTableWindow() {
    if (!this._pairTable || !this._pairTableItems) {
      return;
    }
    this._pairTable.setRows(
      this._pairTableItems,
      (row) => {
        const item = this.pairTableItemAt(row);
        return item.renderKind === "class-rule"
          ? this.buildClassSummaryRowElement(item.group, item.stats, item.median)
          : this.buildPairRowElement(item.row);
      },
      {
        rowId: (row) => this.pairTableRowIdAt(row),
        resetWindow: !!this._pairTableResetWindow,
      }
    );
    this._pairTableResetWindow = false;
    this.syncSelectAllCheckboxes();
    this.updatePairTableLoadStatus();
  }

  updatePairTableLoadStatus() {
    const total = this._pairTableItems?.length || 0;
    if (this._pairTableLoadStatus) {
      this._pairTableLoadStatus.textContent = `${total} of ${total} pairs`;
    }
  }

  clearPreviewPairSelection() {
    if (!this._previewPairSelections?.size) {
      return;
    }
    this._previewPairSelections.clear();
    this.renderPairTable();
    this.updatePairPreview();
  }

  previewFilterPairs() {
    return [
      ...new Map(
        [...this._previewPairSelections.values()]
          .flat()
          .map((pair) => [JSON.stringify(pair), pair])
      ).values(),
    ];
  }

  pairMatchesInputScope(left, right) {
    if (
      !pairMatchesGlyphFilter(
        left,
        right,
        this._glyphFilter,
        this.autokernFiltersController.model.side
      )
    )
      return false;
    const pairs = this.previewFilterPairs();
    return !pairs.length || pairs.some(([l, r]) => l === left && r === right);
  }

  // Components without own outline, at the default location.
  async updateComposedGlyphNames() {
    const names = new Set();
    for (const glyphName of Object.keys(this.fontController.glyphMap || {})) {
      const instance = await this.fontController.getGlyphInstance(glyphName, {});
      if (isComposedGlyph(instance?.instance ?? instance)) {
        names.add(glyphName);
      }
    }
    const previous = this._composedGlyphNames;
    this._composedGlyphNames = names;
    if (
      !previous ||
      previous.size !== names.size ||
      [...names].some((name) => !previous.has(name))
    ) {
      this.renderPairTable();
    }
  }

  async updateFontPairs() {
    const revision = (this._fontPairsRevision = (this._fontPairsRevision || 0) + 1);
    const renderSize = this.autokernRenderSize;
    const unitsPerEm = this.fontController.unitsPerEm;
    const glyphNames = Object.keys(this.fontController.glyphMap || {});
    const envelopes = {};
    for (const glyphName of glyphNames) {
      const glyphInstance = await this.fontController.getGlyphInstance(glyphName, {});
      if (revision !== this._fontPairsRevision) {
        return; // a newer rebuild has started
      }
      if (glyphInstance) {
        envelopes[glyphName] = glyphEnvelope(glyphInstance, renderSize, unitsPerEm);
      }
    }
    this._fontEnvelopes = envelopes;
    this._fontEnvelopeReach = this.autokernParamsController.model.reach;
    this.renderPairTable();
  }

  initComposedGlyphTracking() {
    this._composedGlyphNames = new Set();
    let scheduled = null;
    const schedule = () => {
      clearTimeout(scheduled);
      scheduled = setTimeout(() => {
        this.updateComposedGlyphNames();
        this.updateFontPairs();
      }, 300);
    };
    this.fontController.addChangeListener({ glyphs: null }, schedule, false);
    this.fontController.addChangeListener({ glyphMap: null }, schedule, false);
    this.updateComposedGlyphNames();
    this.updateFontPairs();
  }

  updateNonUnicodeNote() {
    if (this._unicodeTypesDropdown) {
      this._unicodeTypesDropdown.note = "";
    }
  }

  handlePreviewPairModifierClick(hitGlyph) {
    const key = `${this._chipMode}:${hitGlyph.lineIndex}:${hitGlyph.glyphIndex}`;
    if (this._previewPairSelections.has(key)) this._previewPairSelections.delete(key);
    else {
      const pairs = adjacentPairsForGlyph(this.sceneModel.positionedLines, hitGlyph);
      if (pairs.length) this._previewPairSelections.set(key, pairs);
    }
    this.renderPairTable();
  }

  // From the full class-by-class product of cache entries; classSpread treats the right side as varying.
  computeFoldGroupStats(group, groupThreshold) {
    const kernData = this.kerningController.kernData;
    const leftMembers = group.leftClassName
      ? kernData.groupsSide1[group.leftClassName] || []
      : [group.left];
    const rightMembers = group.rightClassName
      ? kernData.groupsSide2[group.rightClassName] || []
      : [group.right];
    const entries = group.entries;

    // Outliers measured against the other members, not the stored value (which would bias the median). Unmeasured members are listed, not counted.
    const measuredEntries = entries.filter((entry) => Number.isFinite(entry.value));
    const centre = medianOfValues(measuredEntries.map((entry) => entry.value));
    const samples = measuredEntries.map((entry) => ({
      value: entry.value,
      divergence: entry.value - centre,
    }));
    const rawMedian = measuredEntries.length
      ? medianDroppingOutliers(samples, groupThreshold)
      : NaN;
    const median = Number.isNaN(rawMedian) ? null : rawMedian;
    const { includedCount, excludedCount } = measuredEntries.length
      ? countMedianContributors(samples, groupThreshold)
      : { includedCount: 0, excludedCount: 0 };
    const stale = aggregateStale(entries);
    const spread = classSpread(rightMembers, measuredEntries, "right");

    return {
      leftMembers,
      rightMembers,
      entries,
      median,
      includedCount,
      excludedCount,
      stale,
      spread,
    };
  }

  // Class-summary rows share pair-row selection code. The Current cell edits in place through writePairValues (shadow check, undo, re-render);
  // the row click ignores inputs. Icons on a selected row act on the whole selection; class rows are not in _pairRowByRowId, so Apply checks them.
  rowActionTargets(row) {
    const id = rowId(this.activeSourceIdentifier(), row.left, row.right);
    const selected = this.resultSelection.selected;
    if (selected.size < 2 || !selected.has(id)) {
      return [row];
    }
    const rows = [...selected]
      .map((key) => this._pairRowByRowId?.get(key))
      .filter(Boolean);
    return rows.length ? rows : [row];
  }

  buildApplyProposalButton(row) {
    const button = tableIconButton();
    button.className =
      "kerning-pairtable-apply-indicator kerning-pairtable-apply-class";
    button.src = "check";
    button.setAttribute(
      "aria-label",
      `Apply ${row.suggestion} to ${row.left} ${row.right}`
    );
    if (row.answeredByClass) {
      button.disabled = true;
      button.setAttribute(
        "data-tooltip",
        translate("kerning.tooltip.kerned-by-class-row")
      );
      return button;
    }
    if (row.stale || !Number.isFinite(row.suggestion)) {
      button.disabled = true;
      button.setAttribute("data-tooltip", translate("kerning.tooltip.outdated"));
      return button;
    }
    button.setAttribute(
      "data-tooltip",
      translate("kerning.tooltip.apply-value", row.suggestion.toFixed(1))
    );
    button.onclick = (event) => {
      event.stopPropagation();
      // One write for the set (one undo step); stale rows skipped.
      const targets = this.rowActionTargets(row).filter(
        (target) => !target.stale && Number.isFinite(target.suggestion)
      );
      this.writePairValues(targets, (entry) => entry.value, true, true);
    };
    return button;
  }

  // Shown on hover; marked pairs stay visible.
  buildPreviewExclusionToggle(row) {
    const { left, right } = row;
    const excluded = this.isPairExcludedFromPreview(left, right);
    const marked = this.isPairMarkedForPreview(left, right);
    const skipAll = !!this.suggestionPreviewSettings?.model.skipAll;
    const button = tableIconButton();
    button.className = marked
      ? "kerning-pairtable-preview-toggle kerning-pairtable-preview-excluded"
      : "kerning-pairtable-preview-toggle";
    // Skip-all: filled circle only. Ordinary: dashed circle for excluded pairs.
    button.src = excluded && !skipAll ? "circle-dotted" : "circle-dot";
    button.setAttribute(
      "aria-label",
      excluded ? `Preview ${left} ${right}` : `Skip ${left} ${right}`
    );
    button.setAttribute(
      "data-tooltip",
      excluded
        ? translate("kerning.tooltip.not-previewed")
        : skipAll
          ? translate("kerning.tooltip.previewed")
          : translate("kerning.tooltip.previewed")
    );
    button.onclick = async (event) => {
      event.stopPropagation();
      for (const target of this.rowActionTargets(row)) {
        await this.setPairExcludedFromPreview(target.left, target.right, !excluded);
      }
    };
    return button;
  }

  // Explicit zero, for the selection if this row is selected. Not double-press armed: it acts on the row under the cursor.
  buildResetValueButton(row) {
    const button = tableIconButton();
    button.className =
      "kerning-pairtable-reset-indicator kerning-pairtable-reset-value";
    button.src = "refresh";
    button.setAttribute("aria-label", `Set ${row.left} ${row.right} to 0`);
    button.setAttribute("data-tooltip", translate("kerning.tooltip.set-to-zero"));
    button.onclick = (event) => {
      event.stopPropagation();
      this.writePairValues(this.rowActionTargets(row), () => 0, false);
    };
    return button;
  }

  buildCurrentValueEditor(current, left, right) {
    return editableCell({
      type: "number",
      step: 1,
      round: true,
      value: current,
      className: "kerning-pairtable-current-input",
      onCommit: (value) =>
        this.writePairValues([{ left, right }], () => value, true, true),
    });
  }

  buildClassSummaryRowElement(group, stats, median) {
    const tr = document.createElement("tr");
    tr.className = "kerning-pairtable-summary-row";
    const left = group.left;
    const right = group.right;
    tr.dataset.left = left;
    tr.dataset.right = right;
    tr.dataset.kind = "class-rule";

    const id = rowId(this.activeSourceIdentifier(), left, right);
    tr.dataset.rowId = id;
    tr.classList.toggle(
      "kerning-pairtable-row-highlighted",
      this.resultSelection.selected.has(id)
    );

    const leftCell = document.createElement("td");
    const leftLabel = document.createElement("span");
    leftLabel.className = "kerning-pairtable-class-name";
    leftLabel.textContent = left;
    leftCell.appendChild(leftLabel);
    tr.appendChild(leftCell);

    const currentCell = document.createElement("td");
    currentCell.className = "kerning-pairtable-current-col";
    currentCell.appendChild(this.buildCurrentValueEditor(group.current, left, right));
    currentCell.appendChild(this.buildResetValueButton({ left, right }));
    tr.appendChild(currentCell);

    const proposedCell = document.createElement("td");
    proposedCell.className = "kerning-pairtable-proposed-col";
    proposedCell.appendChild(buildValueSpan(median, stats.stale));
    const deltaText = document.createElement("span");
    deltaText.className = "data-table-additional kerning-pairtable-delta";
    deltaText.append(
      "(",
      buildValueSpan(median == null ? null : median - group.current, stats.stale),
      ")"
    );
    proposedCell.appendChild(deltaText);
    proposedCell.appendChild(this.buildPreviewExclusionToggle({ left, right }));
    tr.appendChild(proposedCell);

    const rightCell = document.createElement("td");
    const rightLabel = document.createElement("span");
    rightLabel.className = "kerning-pairtable-class-name";
    rightLabel.textContent = right;
    rightCell.appendChild(rightLabel);
    tr.appendChild(rightCell);

    const applyCell = document.createElement("td");
    applyCell.className = "kerning-pairtable-apply-col";
    const applyButton = tableIconButton();
    applyButton.className =
      "kerning-pairtable-apply-indicator kerning-pairtable-apply-class";
    applyButton.src = "check";
    applyButton.setAttribute(
      "aria-label",
      median == null
        ? `Apply to ${left} ${right}`
        : `Apply ${median.toFixed(1)} to ${left} ${right}`
    );
    if (median == null) {
      applyButton.disabled = true;
      applyButton.setAttribute(
        "data-tooltip",
        translate("kerning.tooltip.no-suggestion")
      );
    } else if (stats.stale) {
      applyButton.disabled = true;
      applyButton.setAttribute("data-tooltip", translate("kerning.tooltip.outdated"));
    } else {
      applyButton.setAttribute(
        "data-tooltip",
        translate("kerning.tooltip.apply-to-class-pair", median.toFixed(1))
      );
      applyButton.onclick = () => this.applyFoldedParentRow(group, median);
    }
    applyCell.appendChild(applyButton);
    applyCell.appendChild(actionSlotSpacer());
    tr.appendChild(applyCell);

    // Hides only this aggregate row; members use the cache's junk field.
    const hidden = this.hiddenClassRuleIds.has(id);
    tr.classList.toggle("kerning-pairtable-row-hidden", hidden);
    const hideButton = tableIconButton();
    hideButton.className =
      "kerning-pairtable-hide-indicator kerning-pairtable-hide-action";
    if (hidden) {
      hideButton.src = "eye-closed";
      hideButton.setAttribute("aria-label", `Show ${left} ${right}`);
      hideButton.setAttribute("data-tooltip", translate("kerning.tooltip.hidden"));
    } else {
      hideButton.src = "eye";
      hideButton.setAttribute("aria-label", `Hide ${left} ${right}`);
      hideButton.setAttribute(
        "data-tooltip",
        translate("kerning.tooltip.hide-class-row")
      );
    }
    hideButton.onclick = (event) => {
      event.stopPropagation();
      this.toggleClassRuleHidden(id, !hidden);
    };
    applyCell.appendChild(hideButton);

    return tr;
  }

  // Display only; stats use the full cache.
  toggleClassRuleHidden(id, hidden) {
    if (hidden) {
      this.hiddenClassRuleIds.add(id);
    } else {
      this.hiddenClassRuleIds.delete(id);
    }
    this.renderPairTable();
  }

  // [@class, @class] as in getPairsToTry; KerningEditContext writes any name, so "@ClassName" reaches the class cell.
  async applyFoldedParentRow(group, median) {
    await this.writePairValues(
      [{ left: group.left, right: group.right }],
      () => Math.round(median),
      true
    );
  }

  // Base is the first component; component-less glyphs are absent, as inheritCompositeClasses expects.
  async buildCompositeBases() {
    const compositeBases = new Map();
    for (const glyphName of Object.keys(this.fontController.glyphMap || {})) {
      const glyphInstance = await this.fontController.getGlyphInstance(glyphName, {});
      const baseName = glyphInstance?.components?.[0]?.compo?.name;
      if (baseName) {
        compositeBases.set(glyphName, baseName);
      }
    }
    return compositeBases;
  }

  async fillClass(side, name) {
    const proposal = (await this.computeDeriveProposals()).find(
      (candidate) => candidate.editSide === side && candidate.className === name
    );
    if (!proposal) {
      await message(
        "No composites to add",
        "Every composite of these glyphs is already in a class."
      );
      return;
    }
    await this.acceptDeriveProposal(proposal, name);
  }

  async computeDeriveProposals() {
    const compositeBases = await this.buildCompositeBases();

    const proposals = [];
    let proposalId = 0;

    for (const [side, existingMapping, editSide] of [
      ["left", this.kerningController.leftPairGroupMapping, "side1"],
      ["right", this.kerningController.rightPairGroupMapping, "side2"],
    ]) {
      const existingClasses = new Map(Object.entries(existingMapping));
      const inherited = inheritCompositeClasses(existingClasses, compositeBases);
      // Grouped by inherited class so one accept joins them all.
      const byClassName = new Map();
      for (const [glyphName, className] of inherited) {
        if (!className || existingClasses.get(glyphName) != null) {
          continue;
        }
        if (!byClassName.has(className)) {
          byClassName.set(className, []);
        }
        byClassName.get(className).push(glyphName);
      }
      for (const [className, members] of byClassName) {
        proposals.push({
          id: proposalId++,
          tactic: "composite",
          side,
          editSide,
          className,
          members: members.sort(),
        });
      }
    }

    return proposals;
  }

  // Writes membership via editGroupSide1/2, which drop their undo records, so this pushes one (names before and after, read first).
  async acceptDeriveProposal(proposal, className) {
    const groupMapping =
      proposal.editSide === "side1"
        ? this.kerningController.leftPairGroupMapping
        : this.kerningController.rightPairGroupMapping;
    const editFn =
      proposal.editSide === "side1"
        ? (glyphName, groupName) =>
            this.kerningController.editGroupSide1(glyphName, groupName)
        : (glyphName, groupName) =>
            this.kerningController.editGroupSide2(glyphName, groupName);

    const entries = proposal.members.map((glyphName) => ({
      glyphName,
      before: groupMapping[glyphName] || "",
      after: className,
    }));

    // A failure rolls back earlier writes; glyphs whose rollback fails get an undo record so Ctrl-Z can retry.
    const succeeded = [];
    let writeError = null;
    let failedGlyphName = null;
    for (const entry of entries) {
      try {
        await editFn(entry.glyphName, className);
        succeeded.push(entry);
      } catch (error) {
        writeError = error;
        failedGlyphName = entry.glyphName;
        break;
      }
    }

    if (writeError) {
      const rollbackFailures = [];
      for (const entry of succeeded) {
        try {
          await editFn(entry.glyphName, entry.before);
        } catch (rollbackError) {
          rollbackFailures.push({ glyphName: entry.glyphName, error: rollbackError });
        }
      }

      let stillClassed = [];
      if (rollbackFailures.length === 0) {
        message(
          "Couldn't add composites",
          `Adding ${failedGlyphName} to “${className}” failed ` +
            `(${writeError.message || String(writeError)}). Nothing was changed.`
        );
      } else {
        stillClassed = rollbackFailures.map((failure) =>
          succeeded.find((entry) => entry.glyphName === failure.glyphName)
        );
        this.autokernUndoStack.pushUndoRecord({
          info: {
            label: "Add Composites to Class",
            kind: "groupMembership",
            editSide: proposal.editSide,
            entries: stillClassed,
          },
        });
        message(
          "Couldn't add all composites",
          `Adding ${failedGlyphName} to “${className}” failed ` +
            `(${writeError.message || String(writeError)}), and ${rollbackFailures
              .map((f) => `${f.glyphName} (${f.error.message || String(f.error)})`)
              .join(", ")} ` +
            `couldn't be taken back out. Undo to remove ` +
            `${rollbackFailures.length === 1 ? "it" : "them"}.`
        );
      }

      // Class changes do not affect shapes.
      this.renderClassList();
      this.renderClassSwatchStrip();
      this.renderPairTable();
      return;
    }

    this.autokernUndoStack.pushUndoRecord({
      info: {
        label: "Add Composites to Class",
        kind: "groupMembership",
        editSide: proposal.editSide,
        entries,
      },
    });

    this.renderClassList();
    this.renderClassSwatchStrip();
    this.refreshFontModeClassColors?.();
    this.renderPairTable();
  }

  initClassPanelSection() {
    this.selectedClass = null;
    this.swatchSelection = new Set();
    this._swatchAnchorGlyphName = null;

    for (const [side, label, tooltip] of [
      ["side1", "left", translate("kerning.tooltip.class-left")],
      ["side2", "right", translate("kerning.tooltip.class-right")],
      ["both", "both", translate("kerning.tooltip.class-both")],
    ]) {
      const button = html.createDomElement("icon-button", {
        "id": `autokern-class-new-${side}`,
        label,
        "data-tooltip": tooltip,
        "data-tooltipposition": "bottom",
      });
      button.onclick = () => this.createNewClassViaDialog(side);
      document.querySelector("#autokern-class-new-controls").appendChild(button);
    }

    this._classTable = html.createDomElement("data-table");
    this._classTable.look = "select";
    this._classTable.columns = [
      { label: "Side", size: "hug" },
      { label: "Name", size: "draggable", width: 96 },
      { label: "Color", size: "hug" },
      { label: "Glyphs", size: "stretch" },
      { label: "", size: "hug" },
    ];
    this._classTable.columnWidthsStorageKey =
      "fontra-kerning-class-table-column-widths";
    this._classTable.onRowClick = (id) => {
      const entry = this._classTableEntries?.get(id);
      if (entry) {
        this.selectClass(entry.side, entry.name);
      }
    };
    this._classTable.resizable = true;
    this._classTable.minHeight = 72;
    this._classTable.heightStorageKey = "fontra-kerning-class-table-height";
    document.querySelector("#autokern-class-list").appendChild(this._classTable);

    // Read-only GlyphCells share one empty location controller.
    this._classPanelLocationController = new ObservableController({ location: {} });

    this.renderClassList();

    this.canvasController.canvas.addEventListener("contextmenu", (event) =>
      this.classPanelContextMenuHandler(event)
    );
  }

  // Classes exist only as membership, so a new class needs a name and at least one glyph.
  async createNewClassViaDialog(sides) {
    const headline =
      sides === "both"
        ? "New class on both sides"
        : sides === "side1"
          ? "New left class"
          : "New right class";
    const result = await this.promptClassNameAndMembers(headline);
    if (!result) {
      return;
    }
    const { name, members } = result;
    if (!name || !members.length) {
      return;
    }
    for (const side of sides === "both" ? ["side1", "side2"] : [sides]) {
      await this.addFontModeSelectionToClass({ side, name }, members);
    }
  }

  async promptClassNameAndMembers(headline) {
    const dialog = await dialogSetup(headline, null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: translate("dialog.okay"), isDefaultButton: true, resultValue: true },
    ]);

    const nameInput = html.createDomElement("ui-text-input");
    const membersInput = html.createDomElement("ui-text-input");
    dialog.setContent(
      scrollingDialogContent(
        dialogField("Name", nameInput),
        dialogField("Glyphs", membersInput)
      )
    );
    setTimeout(() => nameInput.focus(), 0);

    const ok = await dialog.run();
    if (!ok) {
      return null;
    }
    return {
      name: nameInput.value.trim(),
      members: this.parseExcludedGlyphNames(membersInput.value),
    };
  }

  // Via editGroupSide1/2. Not stale: classes decide where a value is written, not what is measured.
  async addGlyphsToClass(side, className, glyphNames) {
    const editFn =
      side === "side1"
        ? (glyphName) => this.kerningController.editGroupSide1(glyphName, className)
        : (glyphName) => this.kerningController.editGroupSide2(glyphName, className);
    for (const glyphName of glyphNames) {
      await editFn(glyphName);
    }
    this.renderClassList();
    if (this.selectedClass?.side === side && this.selectedClass?.name === className) {
      this.renderClassSwatchStrip();
    }
    this.renderPairTable();
  }

  // Only outline changes make measurements stale.
  initGeometryStaleListener() {
    this._geometryChangeMatchPattern = { glyphs: null };
    this._geometryChangeListener = (change) => {
      const glyphNames = glyphNamesWithGeometryChange(change);
      if (!glyphNames.length || !this.autokernCache?.size) {
        return;
      }
      // markGlyphStale always returns a new Map, so check first.
      const touched = new Set(glyphNames);
      let hasNewlyStaleRow = false;
      for (const entry of this.autokernCache.values()) {
        if ((touched.has(entry.left) || touched.has(entry.right)) && !entry.stale) {
          hasNewlyStaleRow = true;
          break;
        }
      }
      if (!hasNewlyStaleRow) {
        return;
      }
      let cache = this.autokernCache;
      for (const glyphName of glyphNames) {
        cache = markGlyphStale(cache, glyphName);
      }
      this.autokernCache = cache;
      this.writeAutokernCacheToStorage();
      this.renderPairTable();
    };
    // Final changes only: drag frames would rewrite the cache file per frame.
    this.fontController.addChangeListener(
      this._geometryChangeMatchPattern,
      this._geometryChangeListener,
      false
    );
  }

  getAllClassPanelEntries() {
    const kernData = this.kerningController.kernData;
    const entries = [];
    for (const [name, members] of Object.entries(kernData.groupsSide1 || {})) {
      entries.push({ side: "side1", name, members });
    }
    for (const [name, members] of Object.entries(kernData.groupsSide2 || {})) {
      entries.push({ side: "side2", name, members });
    }
    entries.sort((a, b) => (a.side + a.name).localeCompare(b.side + b.name));
    return entries;
  }

  renderClassList() {
    if (!this._classTable || !this.kerningController) {
      // May run before initClassPanelSection.
      return;
    }
    const entries = this.getAllClassPanelEntries();
    const idFor = (entry) => `${entry.side}:${entry.name}`;
    this._classTableEntries = new Map(entries.map((entry) => [idFor(entry), entry]));
    this._classTable.setRows(entries, (entry) => this.buildClassListRowElement(entry), {
      rowId: idFor,
    });
    this.syncClassTableSelection();
  }

  syncClassTableSelection() {
    this._classTable?.setSelectedRows(
      this.selectedClass
        ? [`${this.selectedClass.side}:${this.selectedClass.name}`]
        : []
    );
  }

  buildClassListRowElement(entry) {
    const id = `${entry.side}:${entry.name}`;

    const currentColor = this.getClassColor(entry.side, entry.name);
    const swatch = statusSwatch(currentColor || "transparent");
    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.value = currentColor || "#cccccc";
    // Out of layout, not display:none (which can block the picker).
    colorInput.style.cssText =
      "position: absolute; width: 0; height: 0; padding: 0; border: 0; opacity: 0;";
    colorInput.addEventListener("input", () => {
      swatch.style.backgroundColor = colorInput.value;
    });
    colorInput.addEventListener("change", async (event) => {
      event.stopPropagation();
      await this.setClassColor(entry.side, entry.name, colorInput.value);
    });
    swatch.addEventListener("click", (event) => {
      event.stopPropagation();
      colorInput.click();
    });

    const actions = actionsCell([
      rowAction({
        src: "link-plus",
        tooltip: translate("kerning.tooltip.add-selected-to-class", entry.name),
        reveal: "hover",
        disabled: !this.fontModeGlyphCellView?.glyphSelection?.size,
        onClick: () => this.addFontModeSelectionToClass(entry),
      }),
      rowAction({
        src: "layers-union",
        tooltip: translate("kerning.tooltip.add-composites"),
        reveal: "hover",
        onClick: () => this.fillClass(entry.side, entry.name),
      }),
      rowAction({
        src: "delete",
        tooltip: translate("kerning.tooltip.delete-class"),
        tooltipPosition: "left",
        reveal: "hover",
        onClick: () => this.confirmAndDeleteClass(entry.side, entry.name),
      }),
    ]);

    return tableRow(id, [
      tableCell(entry.side === "side1" ? "left" : "right"),
      tableCell(
        editableCell({
          value: entry.name,
          onCommit: (value) => this.renameClass(entry.side, entry.name, value),
        })
      ),
      tableCell([swatch, colorInput]),
      tableCell(classGlyphsContent(entry.members)),
      actions,
    ]);
  }

  // Deleting clears each member's entry; the group disappears when empty. Pushes an undo record (membership writes do not).
  async confirmAndDeleteClass(side, name) {
    const kernData = this.kerningController.kernData;
    const groups = side === "side1" ? kernData.groupsSide1 : kernData.groupsSide2;
    const members = groups?.[name] || [];
    const sideLabel = side === "side1" ? "left" : "right";
    const dialog = await dialogSetup(
      `Delete class “${name}”?`,
      `${members.length} glyph${members.length === 1 ? "" : "s"} ` +
        `leave${members.length === 1 ? "s" : ""} the ${sideLabel} class: ` +
        `${truncateGlyphList(members)}. You can undo this.`,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: "Delete", resultValue: "delete", isDefaultButton: true },
      ]
    );
    const result = await dialog.run();
    if (result !== "delete") {
      return;
    }
    await this.deleteClass(side, name, members);
  }

  async deleteClass(side, name, members) {
    const editFn =
      side === "side1"
        ? (glyphName, groupName) =>
            this.kerningController.editGroupSide1(glyphName, groupName)
        : (glyphName, groupName) =>
            this.kerningController.editGroupSide2(glyphName, groupName);

    const entries = members.map((glyphName) => ({
      glyphName,
      before: name,
      after: "",
    }));
    for (const entry of entries) {
      await editFn(entry.glyphName, entry.after);
    }
    this.autokernUndoStack.pushUndoRecord({
      info: {
        label: "Delete Class",
        kind: "groupMembership",
        editSide: side,
        entries,
      },
    });

    await this.fontController.performEdit(
      "Change Class Color",
      "customData",
      (root) => {
        const stored = root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY];
        if (stored?.[side]?.[name] === undefined) {
          return;
        }
        const colors = {
          side1: { ...(stored.side1 || {}) },
          side2: { ...(stored.side2 || {}) },
        };
        delete colors[side][name];
        root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY] = colors;
      },
      this
    );

    if (this.selectedClass?.side === side && this.selectedClass?.name === name) {
      this.selectedClass = null;
    }
    this.renderClassList();
    this.renderClassSwatchStrip();
    this.renderPairTable();
  }

  async renameClass(side, name, newName) {
    newName = String(newName ?? "").trim();
    const groups =
      side === "side1"
        ? this.kerningController.kernData.groupsSide1
        : this.kerningController.kernData.groupsSide2;
    if (!newName || newName === name || groups?.[newName]) {
      this.renderClassList();
      return;
    }
    await this.kerningController.renameGroup(side, name, newName);
    await this.fontController.performEdit(
      "Change Class Color",
      "customData",
      (root) => {
        const stored = root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY];
        if (stored?.[side]?.[name] === undefined) {
          return;
        }
        const colors = {
          side1: { ...(stored.side1 || {}) },
          side2: { ...(stored.side2 || {}) },
        };
        colors[side][newName] = colors[side][name];
        delete colors[side][name];
        root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY] = colors;
      },
      this
    );
    if (this.selectedClass?.side === side && this.selectedClass?.name === name) {
      this.selectedClass = { side, name: newName };
    }
    this.renderClassList();
    this.renderClassSwatchStrip();
    this.renderPairTable();
  }

  selectClass(side, name) {
    this.selectedClass = { side, name };
    // A new class: clear the strip selection.
    this.swatchSelection = new Set();
    this._swatchAnchorGlyphName = null;
    // Selection only: rows stay.
    this.syncClassTableSelection();
    this.renderClassSwatchStrip();
    this.updateFontModeAddToClassButton?.();
  }

  // Strip selection by glyph name, cleared on class switch. _swatchAnchorGlyphName starts shift ranges.
  renderClassSwatchStrip() {
    const container = document.querySelector("#autokern-class-swatch-strip");
    if (!container) {
      return;
    }
    container.textContent = "";
    if (!this.selectedClass) {
      this.swatchSelection = new Set();
      this._swatchAnchorGlyphName = null;
      return;
    }
    const members = this.getSelectedClassMembers();
    if (!this.swatchSelection) {
      this.swatchSelection = new Set();
    }
    const memberSet = new Set(members);
    for (const glyphName of [...this.swatchSelection]) {
      if (!memberSet.has(glyphName)) {
        this.swatchSelection.delete(glyphName);
      }
    }
    this.renderGlyphSwatches(container, members, true);
    container.oncontextmenu = (event) => this.handleSwatchStripContextMenu(event);
  }

  getSelectedClassMembers() {
    if (!this.selectedClass) {
      return [];
    }
    const kernData = this.kerningController.kernData;
    const groups =
      this.selectedClass.side === "side1" ? kernData.groupsSide1 : kernData.groupsSide2;
    return groups?.[this.selectedClass.name] || [];
  }

  handleSwatchClick(event, glyphName) {
    const members = this.getSelectedClassMembers();
    if (event.shiftKey && this._swatchAnchorGlyphName) {
      const from = members.indexOf(this._swatchAnchorGlyphName);
      const to = members.indexOf(glyphName);
      if (from >= 0 && to >= 0) {
        const [lo, hi] = from <= to ? [from, to] : [to, from];
        this.swatchSelection = new Set(members.slice(lo, hi + 1));
      }
    } else if (event.ctrlKey || event.metaKey) {
      if (this.swatchSelection.has(glyphName)) {
        this.swatchSelection.delete(glyphName);
      } else {
        this.swatchSelection.add(glyphName);
      }
      this._swatchAnchorGlyphName = glyphName;
    } else {
      this.swatchSelection = new Set([glyphName]);
      this._swatchAnchorGlyphName = glyphName;
    }
    this.updateSwatchSelectionState();
  }

  // Repaints in place; rebuilding would flicker (GlyphCell renders async).
  updateSwatchSelectionState() {
    const container = document.querySelector("#autokern-class-swatch-strip");
    if (!container) {
      return;
    }
    for (const cell of container.querySelectorAll("glyph-cell")) {
      cell.selected = this.swatchSelection.has(cell.glyphName);
    }
  }

  // Right-click on an unselected tile selects it first.
  handleSwatchStripContextMenu(event) {
    if (!this.selectedClass) {
      return;
    }
    const cell = event.target.closest?.("glyph-cell");
    const glyphName = cell?.glyphName;
    if (!glyphName) {
      return;
    }
    if (!this.swatchSelection.has(glyphName)) {
      this.swatchSelection = new Set([glyphName]);
      this._swatchAnchorGlyphName = glyphName;
      this.updateSwatchSelectionState();
    }
    event.preventDefault();
    const glyphNames = [...this.swatchSelection];
    const { name } = this.selectedClass;
    const title =
      glyphNames.length === 1
        ? `Remove “${glyphNames[0]}” from “${name}”`
        : `Remove ${glyphNames.length} glyphs from “${name}”`;
    showMenu(
      [
        menuItemHeading(translate("menubar.glyph")),
        {
          title,
          callback: () => this.removeGlyphsFromSelectedClass(glyphNames),
        },
        {
          title: "Filter table by these",
          callback: () => this.useGlyphsAsInput(glyphNames),
        },
      ],
      { x: event.x + 1, y: event.y - 1 }
    );
  }

  // An empty name removes the group (_editGroup treats falsy as none).
  async removeGlyphsFromSelectedClass(glyphNames) {
    if (!this.selectedClass || !glyphNames.length) {
      return;
    }
    const { side, name } = this.selectedClass;
    const editFn =
      side === "side1"
        ? (glyphName, groupName) =>
            this.kerningController.editGroupSide1(glyphName, groupName)
        : (glyphName, groupName) =>
            this.kerningController.editGroupSide2(glyphName, groupName);
    const entries = glyphNames.map((glyphName) => ({
      glyphName,
      before: name,
      after: "",
    }));
    for (const entry of entries) {
      await editFn(entry.glyphName, entry.after);
    }
    this.autokernUndoStack.pushUndoRecord({
      info: {
        label: "Remove from Class",
        kind: "groupMembership",
        editSide: side,
        entries,
      },
    });
    this.swatchSelection = new Set();
    this._swatchAnchorGlyphName = null;
    this.renderClassList();
    this.renderClassSwatchStrip();
    this.refreshFontModeClassColors?.();
    this.renderPairTable();
  }

  renderGlyphSwatches(container, glyphNames, selectable = false) {
    container.textContent = "";
    for (const glyphName of glyphNames) {
      const codePoints = this.fontController.glyphMap?.[glyphName];
      if (codePoints === undefined) {
        continue;
      }
      container.appendChild(
        this.buildSplitColorGlyphSwatch(glyphName, codePoints, selectable)
      );
    }
  }

  buildSplitColorGlyphSwatch(glyphName, codePoints, selectable = false) {
    const cell = new GlyphCell(
      this.fontController,
      glyphName,
      codePoints,
      this._classPanelLocationController,
      "location"
    );

    // Status bar off: membership only.
    cell.classList.add("no-status");
    if (selectable) {
      cell.selected = !!this.swatchSelection?.has(glyphName);
      cell.addEventListener("click", (event) =>
        this.handleSwatchClick(event, glyphName)
      );
    }
    this.applyClassColorEdges(cell);
    return cell;
  }

  // A side-1 class describes the right profile, so its bar is on the right; side 2 on the left. Borders stay visible under hover and selection.
  applyClassColorEdges(cell) {
    if (!cell._kerningClassColorDecorated) {
      cell._kerningClassColorDecorated = true;
      cell.appendStyle(`
        #glyph-cell-container { position: relative; }
        #glyph-cell-container::after {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          border-left: 3px solid var(--kerning-class-side2-color, transparent);
          border-right: 3px solid var(--kerning-class-side1-color, transparent);
          border-radius: inherit;
        }
      `);
      cell.requestUpdate();
    }

    const side1Name = this.kerningController.leftPairGroupMapping[cell.glyphName];
    const side2Name = this.kerningController.rightPairGroupMapping[cell.glyphName];
    const side1Color = side1Name ? this.getClassColor("side1", side1Name) : null;
    const side2Color = side2Name ? this.getClassColor("side2", side2Name) : null;
    cell.style.setProperty("--kerning-class-side1-color", side1Color || "transparent");
    cell.style.setProperty("--kerning-class-side2-color", side2Color || "transparent");
  }

  getClassColor(side, name) {
    const colors =
      this.fontController.customData?.[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY];
    return colors?.[side]?.[name];
  }

  async setClassColor(side, name, color) {
    await this.fontController.performEdit(
      "Change Class Color",
      "customData",
      (root) => {
        const stored = root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY] || {};
        const colors = {
          side1: { ...(stored.side1 || {}) },
          side2: { ...(stored.side2 || {}) },
        };
        colors[side][name] = color;
        root.customData[AUTOKERN_CLASS_COLORS_CUSTOM_DATA_KEY] = colors;
      },
      this
    );
    this.renderClassList();
    this.renderClassSwatchStrip();
    this.refreshFontModeClassColors();
  }

  classPanelContextMenuHandler(event) {
    const point = this.sceneController.localPoint(event);
    const glyphHit = this.sceneModel.glyphAtPoint(point);
    if (!glyphHit) {
      return;
    }
    const positionedGlyph =
      this.sceneModel.positionedLines?.[glyphHit.lineIndex]?.glyphs?.[
        glyphHit.glyphIndex
      ];
    const glyphName = positionedGlyph?.glyphName;
    if (!glyphName) {
      return;
    }
    event.preventDefault();
    const { x, y } = event;
    showMenu(
      [
        menuItemHeading(translate("menubar.glyph")),
        {
          title: "Preview class pairs…",
          callback: () => this.openShowClassDialog(glyphName),
        },
      ],
      { x: x + 1, y: y - 1 }
    );
  }

  async openShowClassDialog(sourceGlyphName) {
    const side1Name = this.kerningController.leftPairGroupMapping[sourceGlyphName];
    const side2Name = this.kerningController.rightPairGroupMapping[sourceGlyphName];
    if (!side1Name && !side2Name) {
      await message(`“${sourceGlyphName}” isn't in a class.`);
      return;
    }

    const dialog = await dialogSetup(
      `Preview ${sourceGlyphName}'s classes against…`,
      null,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: translate("dialog.okay"), isDefaultButton: true, resultValue: true },
      ]
    );

    const container = document.createElement("div");
    container.className = "autokern-show-class-dialog";

    const label = document.createElement("label");
    label.textContent = "Glyphs";
    const targetsInput = document.createElement("input");
    targetsInput.type = "text";
    container.appendChild(label);
    container.appendChild(targetsInput);

    const preview = document.createElement("div");
    preview.className = "autokern-show-class-dialog-preview";
    container.appendChild(preview);

    targetsInput.addEventListener("input", () => {
      this.renderGlyphSwatches(
        preview,
        this.parseExcludedGlyphNames(targetsInput.value)
      );
    });

    dialog.setContent(container);
    setTimeout(() => targetsInput.focus(), 0);

    const ok = await dialog.run();
    if (!ok) {
      return;
    }
    const targetGlyphNames = this.parseExcludedGlyphNames(targetsInput.value);
    if (!targetGlyphNames.length) {
      return;
    }

    this.showClassPreviewInScene(
      sourceGlyphName,
      side1Name,
      side2Name,
      targetGlyphNames
    );
  }

  // One "/left /right" line per member and target (works without characters); setChipMode replaces it later.
  showClassPreviewInScene(sourceGlyphName, side1Name, side2Name, targetGlyphNames) {
    const kernData = this.kerningController.kernData;
    const lines = [];
    if (side1Name) {
      for (const member of kernData.groupsSide1[side1Name] || []) {
        for (const target of targetGlyphNames) {
          lines.push(`/${member} /${target}`);
        }
      }
    }
    if (side2Name) {
      for (const member of kernData.groupsSide2[side2Name] || []) {
        for (const target of targetGlyphNames) {
          lines.push(`/${target} /${member}`);
        }
      }
    }
    if (!lines.length) {
      return;
    }
    this.sceneSettingsController.setItem("text", lines.join("\n"));
  }

  computeAutokernStatusCounts() {
    if (!this.autokernCache || !this.kerningController) {
      return { cached: 0, aboveThreshold: 0, junk: 0, classed: 0, flat: 0 };
    }
    const table = this.pairTableData;
    table.ensure(this.pairTableInput());
    return table.statusCounts(this.autokernParamsController.model.threshold);
  }

  renderAutokernStatus() {
    const cachedEl = document.querySelector("#kerning-status-cached");
    if (!cachedEl) {
      return;
    }
    const counts = this.computeAutokernStatusCounts();
    cachedEl.textContent = `Measured: ${counts.cached}`;
    document.querySelector("#kerning-status-threshold").textContent =
      `Over Min: ${counts.aboveThreshold}`;
    document.querySelector("#kerning-status-junk").textContent =
      `Hidden: ${counts.junk}`;
    document.querySelector("#kerning-status-coverage").textContent =
      `Kerned by class: ${counts.classed} · Glyph pairs: ${counts.flat}`;
  }

  // Source selector: decides preview, cache and apply target. Designspace navigation order.
  initAutokernStatusSection() {
    const select = html.createDomElement("multi-select-dropdown", {
      id: "kerning-status-source-select",
      label: "Source",
      singleChoice: true,
      items: this.fontController
        .getSortedSourceIdentifiers()
        .map((sourceIdentifier) => ({
          value: sourceIdentifier,
          label: this.fontController.sources[sourceIdentifier].name || sourceIdentifier,
          checked: sourceIdentifier === this.autokernSource,
        })),
    });
    document.querySelector("#kerning-status-source-slot").replaceWith(select);

    select.addEventListener("change", async (event) => {
      const sourceIdentifier = event.detail.checked[0];
      if (!sourceIdentifier || sourceIdentifier === this.autokernSource) {
        return;
      }
      this._autokernSourceIdentifier = sourceIdentifier;

      // Row ids include the source.
      this.resultSelection = deselectAll();
      this.resetArmedKey = null;
      this.applyResultSelectionToDom();
      this.refreshResetArmState();

      this.sceneSettingsController.setItem(
        "fontLocationSourceMapped",
        this.fontController.sources[sourceIdentifier].location
      );

      // Calibration is per source cache.
      this.autokernCalibration = null;
      this.renderCalibration();

      await this.loadAutokernCacheFromStorage();
    });

    this.renderAutokernStatus();
  }

  renderCalibration() {
    const body = this.autokernElement("#kerning-calibration-body");
    if (!body) {
      return;
    }
    body.textContent = "";

    if (!this.autokernCalibration) {
      const p = document.createElement("p");
      p.textContent = "Calibrates on the first run.";
      body.appendChild(p);
      return;
    }

    const { bias, measurements, widened, band } = this.autokernCalibration;

    const label = document.createElement("span");
    label.className = "section-label";
    label.textContent = "calibration";
    const group = document.createElement("div");
    group.className = "kerning-calibration-group";
    group.appendChild(label);
    body.appendChild(group);

    const format = (value) =>
      Number.isFinite(value) ? value.toFixed(3) : String(value);
    const table = document.createElement("table");
    table.className = "static-table";
    const headRow = table.insertRow();
    const valueRow = table.insertRow();
    CONTROL_GLYPH_NAMES.forEach((name, i) => {
      headRow.insertCell().textContent = name;
      valueRow.insertCell().textContent = format(measurements[i]);
    });
    headRow.insertCell().textContent = "target band";
    valueRow.insertCell().textContent = `${format(band.min)}–${format(band.max)}`;
    group.appendChild(table);

    const reachLine = document.createElement("p");
    reachLine.textContent = `Reach: ${bias} px`;
    body.appendChild(reachLine);
  }

  buildPairRowElement(row) {
    const tr = document.createElement("tr");
    tr.dataset.left = row.left;
    tr.dataset.right = row.right;
    tr.dataset.kind = row.kind;

    const id = rowId(this.activeSourceIdentifier(), row.left, row.right);
    tr.dataset.rowId = id;
    this._pairRowByRowId?.set(id, row);
    tr.classList.toggle(
      "kerning-pairtable-row-highlighted",
      this.resultSelection.selected.has(id)
    );

    const leftCell = document.createElement("td");
    const leftLabel = document.createElement("span");
    leftLabel.className = "kerning-pairtable-glyph-name";
    leftLabel.textContent = row.left;
    leftCell.appendChild(leftLabel);
    tr.appendChild(leftCell);

    const currentCell = document.createElement("td");
    currentCell.className = "kerning-pairtable-current-col";
    currentCell.appendChild(
      this.buildCurrentValueEditor(row.current, row.left, row.right)
    );
    currentCell.appendChild(this.buildResetValueButton(row));
    tr.appendChild(currentCell);

    const display = valuesForDisplay(row.current, row.suggestion, row.stale);
    const proposedCell = document.createElement("td");
    proposedCell.className = "kerning-pairtable-proposed-col";
    proposedCell.appendChild(buildValueSpan(display.proposed, display.stale));
    const deltaText = document.createElement("span");
    deltaText.className = "data-table-additional kerning-pairtable-delta";
    deltaText.append("(", buildValueSpan(display.delta, display.stale), ")");
    proposedCell.appendChild(deltaText);
    proposedCell.appendChild(this.buildPreviewExclusionToggle(row));
    tr.appendChild(proposedCell);

    const rightCell = document.createElement("td");
    const rightLabel = document.createElement("span");
    rightLabel.className = "kerning-pairtable-glyph-name";
    rightLabel.textContent = row.right;
    rightCell.appendChild(rightLabel);
    tr.appendChild(rightCell);

    // Lock (remove exception) and, on Potential, accept. Exception state from row.explicitPairExists, not the cache badge.
    const applyCell = document.createElement("td");
    applyCell.className = "kerning-pairtable-apply-col";
    const tab = this.activeResultsTab || "all";
    const hasApplicableClass =
      this.isLeftClassed(row.left) || this.isRightClassed(row.right);

    if (!(tab === "potential" && row.isCandidate)) {
      applyCell.appendChild(this.buildApplyProposalButton(row));
    }

    if (tab === "potential" && row.isCandidate) {
      const acceptButton = tableIconButton();
      acceptButton.className =
        "kerning-pairtable-apply-indicator kerning-pairtable-apply-class";
      acceptButton.src = "check";
      acceptButton.setAttribute(
        "aria-label",
        `Make ${row.left} ${row.right} an exception at ${row.suggestion}`
      );
      acceptButton.setAttribute(
        "data-tooltip",
        translate("kerning.tooltip.make-exception-at", row.suggestion)
      );
      acceptButton.onclick = () =>
        this.createPairException(row.left, row.right, row.suggestion);
      applyCell.appendChild(acceptButton);
      applyCell.appendChild(actionSlotSpacer());
    } else if (hasApplicableClass) {
      // Only pairs with a classed side.
      if (row.explicitPairExists) {
        const removeButton = tableIconButton();
        removeButton.className =
          "kerning-pairtable-exception-indicator kerning-pairtable-exception-saved";
        removeButton.src = "unlock";
        removeButton.setAttribute(
          "aria-label",
          `Remove exception ${row.left} ${row.right}`
        );
        removeButton.setAttribute(
          "data-tooltip",
          translate(
            "kerning.tooltip.remove-exception",
            this.inheritedFallbackValue(row.left, row.right)
          )
        );
        removeButton.onclick = async () => {
          for (const target of this.rowActionTargets(row)) {
            if (target.explicitPairExists) {
              await this.removePairException(target.left, target.right);
            }
          }
        };
        applyCell.appendChild(removeButton);
      } else {
        const lockButton = tableIconButton();
        lockButton.className =
          "kerning-pairtable-exception-indicator kerning-pairtable-exception-create";
        lockButton.src = "lock";
        lockButton.setAttribute(
          "aria-label",
          `Make ${row.left} ${row.right} an exception`
        );
        lockButton.setAttribute(
          "data-tooltip",
          translate("kerning.tooltip.kerned-by-class", row.current)
        );
        lockButton.onclick = async () => {
          for (const target of this.rowActionTargets(row)) {
            if (!target.explicitPairExists) {
              await this.createPairException(target.left, target.right, target.current);
            }
          }
        };
        applyCell.appendChild(lockButton);
      }
    } else {
      applyCell.appendChild(actionSlotSpacer());
    }
    tr.appendChild(applyCell);

    tr.classList.toggle("kerning-pairtable-row-hidden", !!row.hidden);
    const hideButton = tableIconButton();
    hideButton.className =
      "kerning-pairtable-hide-indicator kerning-pairtable-hide-action";
    if (row.hidden) {
      hideButton.src = "eye-closed";
      hideButton.setAttribute("aria-label", `Show ${row.left} ${row.right}`);
      hideButton.setAttribute("data-tooltip", translate("kerning.tooltip.hidden"));
    } else {
      hideButton.src = "eye";
      hideButton.setAttribute("aria-label", `Hide ${row.left} ${row.right}`);
      hideButton.setAttribute("data-tooltip", translate("kerning.tooltip.hide-row"));
    }
    hideButton.onclick = async () => {
      // The pressed row decides the state for the whole selection.
      for (const target of this.rowActionTargets(row)) {
        await this.togglePairJunk(target.left, target.right, !row.hidden);
      }
    };
    applyCell.appendChild(hideButton);

    return tr;
  }

  // In place: copying the Map is slow on a full font. False if the pair has no entry.
  updatePairEntry(left, right, fields) {
    const key = pairKey(left, right);
    const existing = this.autokernCache.get(key);
    if (!existing) {
      return false;
    }
    const table = this.pairTableData;
    table.ensureProposals(this.pairTableInput());
    const entry = { ...existing, ...fields };
    this.autokernCache.set(key, entry);
    table.replaceEntry(entry);
    this._autokernMarkRevision = (this._autokernMarkRevision || 0) + 1;
    return true;
  }

  async togglePairJunk(left, right, junk) {
    if (!this.updatePairEntry(left, right, { junk })) {
      this.autokernCache = markPairJunk(this.autokernCache, left, right, junk);
    }
    this.renderPairTable();

    // Cache for reloads, project for other machines.
    await this.writeAutokernCacheToStorage();
    await this.writeJunkMarksToProject();
  }

  async writeJunkMarksToProject() {
    const junkPairs = [...this.autokernCache.values()]
      .filter((entry) => entry.junk)
      .map((entry) => ({ left: entry.left, right: entry.right }));
    await this.fontController.performEdit(
      "Hide Pair",
      "customData",
      (root) => {
        if (junkPairs.length) {
          root.customData[AUTOKERN_JUNK_PAIRS_CUSTOM_DATA_KEY] = junkPairs;
        } else {
          delete root.customData[AUTOKERN_JUNK_PAIRS_CUSTOM_DATA_KEY];
        }
      },
      this
    );
  }

  // Read before any async write.
  getSelectedPairTableRows() {
    return [...this.resultSelection.selected].map((id) => {
      const [, left, right] = JSON.parse(id);
      return { left, right };
    });
  }

  // Stale suggestions are skipped but stay selected for Reset.
  isPairStale(left, right) {
    if (left.startsWith("@") || right.startsWith("@")) {
      return this.pairTableData.isGroupStale(left, right);
    }
    const entry = this.autokernCache.get(pairKey(left, right));
    return !!entry?.stale;
  }

  async applySelectedPairRows() {
    const applicableRows = this.getSelectedPairTableRows().filter(
      ({ left, right }) => !this.isPairStale(left, right)
    );
    // The displayed number: class members show the rule's value, so writing their own measurement would create an unoffered exception.
    await this.writePairValues(
      applicableRows,
      (entry, left, right) =>
        this.effectiveSuggestion(left, right, entry) ?? entry.value,
      true,
      true
    );
  }

  // Explicit 0 (not removing the exception); armed on the first press, committed on the second with the same set (pressReset).
  // Class rows write their median address, as applyFoldedParentRow does.
  async resetSelectedPairRows() {
    const targetIds = [...this.resultSelection.selected];
    const { commit, armedKey } = pressReset(this.resetArmedKey, targetIds);
    this.resetArmedKey = armedKey;
    this.updateResetButtonLabel();
    if (!commit) {
      if (armedKey) {
        disarmOnClickAway(
          document.querySelector("#kerning-pairtable-reset-zero"),
          () => {
            if (this.resetArmedKey === armedKey) {
              this.resetArmedKey = null;
              this.updateResetButtonLabel();
            }
          }
        );
      }
      return;
    }
    const rows = targetIds.map((id) => {
      const [, left, right] = JSON.parse(id);
      return { left, right };
    });
    await this.writePairValues(rows, () => 0, false);
  }

  // The single write path for pair-table actions, via getEditContext(...).edit(...). Undo goes on autokernUndoStack (doAutokernUndoRedo); edit calls editFinal.
  // confirmShadow: true for Apply, false for Reset (zero is deliberate). Shadowing batches get one confirmation; confirmed pairs are marked with markPairOverride.
  async writePairValues(pairs, valueFn, markApplied, confirmShadow = false) {
    if (!pairs.length) {
      return;
    }
    const sourceIdentifier = this.autokernSource;
    if (!sourceIdentifier) {
      // Only fonts without sources reach this.
      console.error("kerning view: cannot apply, no source is selected");
      return;
    }

    const pairSelectors = [];
    const values = [];
    const keys = [];
    for (const { left, right } of pairs) {
      if (left.startsWith("@") || right.startsWith("@")) {
        const median = this.classProposalAt(left, right);
        if (median === undefined) {
          continue;
        }
        pairSelectors.push({ leftName: left, rightName: right, sourceIdentifier });
        values.push(Math.round(valueFn({ value: median }, left, right)));
        keys.push(pairKey(left, right));
        continue;
      }
      const entry = this.autokernCache.get(pairKey(left, right)) ?? {
        left,
        right,
        value: null,
      };
      const value = Math.round(valueFn(entry, left, right));
      if (!Number.isFinite(value)) {
        continue;
      }
      pairSelectors.push({ leftName: left, rightName: right, sourceIdentifier });
      values.push(value);
      keys.push(pairKey(left, right));
    }
    if (!pairSelectors.length) {
      return;
    }

    const shadowingPairs = confirmShadow
      ? pairSelectors
          .filter((sel) => this.wouldShadowClassCell(sel.leftName, sel.rightName))
          .map((sel) => ({ left: sel.leftName, right: sel.rightName }))
      : [];
    if (shadowingPairs.length) {
      const proceed = await this.confirmShadowingWrite(shadowingPairs, valueFn);
      if (!proceed) {
        return;
      }
    }

    // Store zero only where removing would expose a non-zero class value.
    const { writes, deletes } = splitZeroWrites(pairSelectors, values, (selector) =>
      this.inheritedPairValue(selector.leftName, selector.rightName)
    );
    const recordChanges = (changes) => {
      if (changes?.hasChange) {
        this.autokernUndoStack.pushUndoRecord({
          change: changes.change,
          rollbackChange: changes.rollbackChange,
          info: {
            label: "Change Kerning",
            kind: "pairValues",
          },
        });
      }
    };
    if (writes.selectors.length) {
      recordChanges(
        await this.kerningController
          .getEditContext(writes.selectors)
          .edit(writes.values, "Change Kerning")
      );
    }
    const storedDeletes = deletes.filter((selector) =>
      explicitPairExists(this.kerningController, selector.leftName, selector.rightName)
    );
    if (storedDeletes.length) {
      recordChanges(
        await this.kerningController
          .getEditContext(storedDeletes)
          .delete("Change Kerning")
      );
    }

    if (markApplied) {
      for (const key of keys) {
        this.autokernAppliedPairs.add(key);
      }
    }

    if (shadowingPairs.length) {
      for (const { left, right } of shadowingPairs) {
        if (!this.updatePairEntry(left, right, { override: true })) {
          this.autokernCache = markPairOverride(this.autokernCache, left, right);
        }
      }
      await this.writeAutokernCacheToStorage();
    }

    this.renderPairTable();
  }

  // The class rule's value, or nothing; class addresses have nothing beneath.
  inheritedPairValue(left, right, source = this.autokernSource) {
    if (left.startsWith("@") || right.startsWith("@")) {
      return 0;
    }
    const [classLeft, classRight] = this.classAddressForPair(left, right);
    if (classLeft === left && classRight === right) {
      return 0;
    }
    return (
      this.kerningController.getPairValueForSource(classLeft, classRight, source) ?? 0
    );
  }

  async confirmShadowingWrite(shadowingPairs, valueFn) {
    const shown = shadowingPairs.slice(0, 6);
    const lines = shown.map(({ left, right }) => {
      const entry = this.autokernCache.get(pairKey(left, right));
      const groupValue =
        this.kerningController.getGlyphPairValueForSource(
          left,
          right,
          this.autokernSource
        ) ?? 0;
      const newValue = Math.round(valueFn(entry, left, right));
      return `  ${left} ${right}: class gives ${groupValue}, new ${newValue}`;
    });
    const extra = shadowingPairs.length - shown.length;
    const more = extra > 0 ? `\n  …and ${extra} more.` : "";
    const headline =
      shadowingPairs.length === 1
        ? "Create an exception?"
        : `Create ${shadowingPairs.length} exceptions?`;
    const dialog = await dialogSetup(
      headline,
      `These pairs are kerned by a class. Writing them adds exceptions, which ` +
        `win over the class until removed:\n${lines.join("\n")}${more}`,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        {
          title: "Create exceptions",
          resultValue: "override",
          isDefaultButton: true,
        },
      ]
    );
    return (await dialog.run()) === "override";
  }

  // Lock create/remove and candidate accept call getEditContext directly (value known). Exceptions are explicit glyph-to-glyph rules; class groups are untouched.
  async createPairException(left, right, value) {
    const sourceIdentifier = this.autokernSource;
    if (!sourceIdentifier) {
      console.error(
        "kerning view: cannot create a pair exception, no source is selected"
      );
      return;
    }
    const editContext = this.kerningController.getEditContext([
      { leftName: left, rightName: right, sourceIdentifier },
    ]);
    const changes = await editContext.edit([Math.round(value)], "Make Exception");
    if (changes?.hasChange) {
      this.autokernUndoStack.pushUndoRecord({
        change: changes.change,
        rollbackChange: changes.rollbackChange,
        info: { label: "Make Exception", kind: "pairValues" },
      });
    }
    this.renderPairTable();
  }

  async removePairException(left, right) {
    const editContext = this.kerningController.getEditContext([
      // Removes the whole per-source array.
      { leftName: left, rightName: right },
    ]);
    const changes = await editContext.delete("Remove Exception");
    if (changes?.hasChange) {
      this.autokernUndoStack.pushUndoRecord({
        change: changes.change,
        rollbackChange: changes.rollbackChange,
        info: { label: "Remove Exception", kind: "pairValues" },
      });
    }
    this.renderPairTable();
  }

  inheritedFallbackValue(left, right) {
    const pairsToTry = this.kerningController.getPairsToTry(left, right).slice(1);
    for (const [leftName, rightName] of pairsToTry) {
      const value = this.kerningController.getPairValueForSource(
        leftName,
        rightName,
        this.autokernSource
      );
      if (value != undefined) {
        return value;
      }
    }
    return 0;
  }

  setSelectedTool(toolIdentifier) {
    this.selectedToolIdentifier = toolIdentifier;
    this.sceneController.setSelectedTool(this.tools[toolIdentifier]);
    for (const button of document.querySelectorAll("[data-tool]")) {
      button.classList.toggle("selected", button.dataset.tool === toolIdentifier);
    }
  }

  // Prefixed, since the editor uses left/right keys.
  initColumnSplitters() {
    this.leftColumnSplitter = new Sidebar("kerning-left");
    this.leftColumnSplitter.attach(document.querySelector(".kerning-left"));
    this.rightColumnSplitter = new Sidebar("kerning-right");
    this.rightColumnSplitter.attach(document.querySelector(".kerning-right"));
    this.initMiddleRowSplitter();
  }

  // A local splitter: Sidebar has one set of width limits. Same mechanism: a CSS property, a root cursor class and localStorage.
  initMiddleRowSplitter() {
    const MIN_BOTTOM_HEIGHT = 140;
    const MIN_TOP_HEIGHT = 200;
    const gutter = document.querySelector("#kerning-middle-resize-gutter");
    const middleColumn = document.querySelector(".kerning-middle");
    const CHROME_HEIGHT = 24;

    const clampBottomHeight = (height) => {
      const totalHeight = middleColumn.getBoundingClientRect().height;
      const maxBottomHeight = Math.max(
        MIN_BOTTOM_HEIGHT,
        totalHeight - MIN_TOP_HEIGHT - CHROME_HEIGHT
      );
      return Math.min(Math.max(height, MIN_BOTTOM_HEIGHT), maxBottomHeight);
    };

    const applyBottomHeight = (height, saveLocalStorage = false) => {
      if (height === undefined) {
        return;
      }
      if (saveLocalStorage) {
        setDesktopPreference("fontra-kerning-middle-bottom-height", height);
      }
      document.documentElement.style.setProperty(
        "--kerning-middle-bottom-height",
        `${height}px`
      );
    };

    const storedHeight = localStorage.getItem("fontra-kerning-middle-bottom-height");
    if (storedHeight) {
      applyBottomHeight(clampBottomHeight(parseInt(storedHeight)));
    }

    this.initVerticalDragGutter({
      gutter,
      // The gutter is at the bottom row's top: dragging up grows it.
      measureInitialHeight: () => {
        middleColumn.classList.remove("animating");
        return document.querySelector("#kerning-middle-bottom").getBoundingClientRect()
          .height;
      },
      computeHeight: (initialHeight, deltaY) =>
        clampBottomHeight(initialHeight - deltaY),
      applyHeight: applyBottomHeight,
      onDragEnd: () => {
        middleColumn.classList.add("animating");
        // Repaint now, not after the ResizeObserver.
        this.canvasController?.requestUpdate();
      },
    });
  }

  initVerticalDragGutter({
    gutter,
    measureInitialHeight,
    computeHeight,
    applyHeight,
    onDragEnd,
  }) {
    let dragging = false;
    let initialHeight;
    let initialPointerCoordinateY;
    let height;

    const onPointerMove = (event) => {
      if (!dragging) {
        return;
      }
      height = computeHeight(initialHeight, event.clientY - initialPointerCoordinateY);
      applyHeight(height, false);
    };
    const onPointerUp = () => {
      applyHeight(height, true);
      dragging = false;
      initialHeight = undefined;
      initialPointerCoordinateY = undefined;
      document.documentElement.classList.remove("kerning-row-resizing");
      document.removeEventListener("pointermove", onPointerMove);
      onDragEnd?.();
    };
    gutter.addEventListener("pointerdown", (event) => {
      dragging = true;
      initialHeight = measureInitialHeight();
      initialPointerCoordinateY = event.clientY;
      document.documentElement.classList.add("kerning-row-resizing");
      document.addEventListener("pointermove", onPointerMove);
      document.addEventListener("pointerup", onPointerUp, { once: true });
    });
  }

  initToolSwitcher() {
    for (const button of document.querySelectorAll("[data-tool]")) {
      button.addEventListener("click", () => this.setSelectedTool(button.dataset.tool));
    }
    const zoomActions = {
      "zoom-out": () => this.zoomBy(Math.sqrt(2)),
      "zoom-in": () => this.zoomBy(1 / Math.sqrt(2)),
      "zoom-fit": () => this.zoomFit(),
      "toggle-fullscreen": () =>
        document.fullscreenElement
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen(),
    };
    registerActionCallbacks("action.zoom-in", zoomActions["zoom-in"]);
    registerActionCallbacks("action.zoom-out", zoomActions["zoom-out"]);
    registerActionCallbacks(
      "action.zoom-fit-selection",
      zoomActions["zoom-fit"],
      () => !!this.sceneController.getSelectionBounds()
    );
    for (const button of document.querySelectorAll("[data-zoom]")) {
      button.addEventListener("click", () => {
        zoomActions[button.dataset.zoom]();
        this.canvasController.canvas.focus();
      });
    }
    const fullscreenButton = document.querySelector("[data-zoom='toggle-fullscreen']");
    const updateFullscreenButton = () => {
      if (!document.fullscreenEnabled) {
        fullscreenButton.style.display = "none";
        return;
      }
      fullscreenButton.classList.toggle("selected", !!document.fullscreenElement);
    };
    updateFullscreenButton();
    document.addEventListener("fullscreenchange", updateFullscreenButton);
  }

  zoomBy(factor) {
    let viewBox = this.sceneSettings.viewBox;
    const center = rectCenter(
      this.sceneController.getSelectionBounds(false) || viewBox
    );
    viewBox = rectScaleAroundCenter(viewBox, factor, center);
    const adjustFactor =
      this.canvasController.getProposedViewBoxClampAdjustment(viewBox);
    if (adjustFactor !== 1) {
      if (Math.abs(adjustFactor * factor - 1) < 0.00000001) {
        return;
      }
      viewBox = rectScaleAroundCenter(viewBox, adjustFactor, center);
    }
    this.sceneSettings.viewBox = viewBox;
    this.sceneController.autoViewBox = false;
  }

  zoomFit() {
    const bounds = this.sceneController.getSelectionBounds();
    if (!bounds) {
      return;
    }
    this.sceneSettings.viewBox = rectAddMargin(bounds, 0.1);
    this.sceneController.autoViewBox = false;
  }

  initChipSection() {
    this._chipMode = "phrase";
    this._selectedPairText = null;
    // Read only in pair mode, so a stale name is harmless.
    this._selectedPairLeft = null;
    this._selectedPairRight = null;

    const chips = html.createDomElement("segmented-control", {
      id: "kerning-chip-control",
      options: [
        { value: "phrase", label: "Text" },
        { value: "pair", label: "Pairs" },
        { value: "font", label: "Font" },
      ],
      value: this._chipMode,
    });
    chips.addEventListener("change", (event) => this.setChipMode(event.detail.value));
    document.querySelector("#kerning-chip-selector").appendChild(chips);
    this._chipControl = chips;
    this.updateChipButtons();

    registerAction(
      "action.kerning.toggle-chip",
      {
        topic: "0020-action-topics.menu.view",
        titleKey: "kerning.toggle-chip",
        defaultShortCuts: [{ baseKey: "Tab" }],
      },
      () => {
        // Ignored while a text field has focus.
        const activeTag = document.activeElement?.tagName;
        if (
          activeTag === "TEXTAREA" ||
          activeTag === "UI-TEXT-INPUT" ||
          activeTag === "INPUT" ||
          activeTag === "SELECT"
        ) {
          return;
        }
        this.setChipMode(this._chipMode === "phrase" ? "pair" : "phrase");
      }
    );
    this.registerChipModeActions();
  }

  registerChipModeActions() {
    for (const [mode, baseKey] of [
      ["phrase", "1"],
      ["pair", "2"],
      ["font", "3"],
    ]) {
      registerAction(
        `action.kerning.mode.${mode}`,
        {
          topic: "0020-action-topics.menu.view",
          titleKey: `kerning.mode.${mode}`,
          defaultShortCuts: [{ baseKey, shiftKey: true }],
          allowGlobalOverride: true,
        },
        () => this.setChipMode(mode)
      );
    }
  }

  updateChipButtons() {
    if (this._chipControl && this._chipControl.value !== this._chipMode) {
      this._chipControl.value = this._chipMode;
    }
  }

  setChipMode(mode) {
    if (mode === "pair" && !this._selectedPairText) {
      return;
    }
    this._chipMode = mode;
    this.updateChipButtons();
    // Hidden, not removed, so switching back needs no redraw.
    this.showFontModeGrid(mode === "font");
    if (mode === "font") {
      return;
    }
    if (mode === "pair") {
      this.sceneSettingsController.setItem("text", this._selectedPairText);
    } else {
      // The phrase was untouched in pair mode, so reapplying restores it.
      this.applyPhraseText();
    }
  }

  // May run before start() builds the grid.
  showFontModeGrid(show) {
    const gridContainer = document.querySelector("#kerning-font-grid-container");
    const canvas = document.querySelector("#edit-canvas");
    const metricHandleContainer = document.querySelector("#metric-handle-container");
    if (!gridContainer) {
      return;
    }
    gridContainer.classList.toggle("kerning-font-grid-hidden", !show);
    document.querySelector("#kerning-toolbar").hidden = show;
    document.querySelector("#kerning-font-filters").hidden = !show;
    if (this._fontModeCellDisplayButton) {
      this._fontModeCellDisplayButton.style.display = show ? "" : "none";
      this._suggestionPreviewToggleButton.style.display = show ? "none" : "";
    }
    if (canvas) {
      canvas.style.visibility = show ? "hidden" : "";
    }
    if (metricHandleContainer) {
      metricHandleContainer.style.visibility = show ? "hidden" : "";
    }
  }

  // Font mode: a glyph grid from GlyphCellView and GlyphOrganizer, without FontOverviewController (own menu bar, undo, persistence).
  initFontModeSection() {
    this.fontModeSettingsController = new ObservableController({
      glyphSelection: new Set(),
      closedGlyphSections: new Set(),
      fontLocationSourceMapped: {},
    });

    this.fontModeGlyphCellView = new GlyphCellView(
      this.fontController,
      this.fontModeSettingsController
    );
    // One section: no header switch.
    this.fontModeGlyphCellView.accordion.appendStyle(`
      :host([switch]) .ui-accordion-item-header { display: none; }
    `);
    this.fontModeGlyphCellView.oncontextmenu = (event) =>
      this.handleFontModeContextMenu(event);

    // Adds Ctrl toggling (Shift ranges, Meta/Alt toggles); overrides handleSingleClick on this instance only.
    this.fontModeGlyphCellView.handleSingleClick = (event, glyphCell) => {
      if (event.detail > 1) {
        return;
      }
      // Right-click also calls this; the shared method would replace the selection.
      if (event.type === "contextmenu") {
        return;
      }
      const glyphName = glyphCell.glyphName;
      const view = this.fontModeGlyphCellView;
      if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        view.handleSingleClickShift(event, glyphCell);
        return;
      }
      view._firstClickedCell = glyphCell;
      view._secondClickedCell = null;
      if (event.ctrlKey || event.metaKey) {
        this.handleGlyphInputModifierClick(glyphName, event.shiftKey);
      }
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
        view.glyphSelection = view.glyphSelection.has(glyphName)
          ? difference(view.glyphSelection, [glyphName])
          : union(view.glyphSelection, [glyphName]);
      } else {
        view.glyphSelection = new Set([glyphName]);
      }
    };

    // Read and cleared by handleFontModeContextMenu.
    this.fontModeGlyphCellView.onCellContextMenu = (event, glyphCell) => {
      this._fontModeContextGlyphName = glyphCell.glyphName;
    };

    document
      .querySelector("#kerning-font-grid-container")
      .appendChild(this.fontModeGlyphCellView);

    // Slotted into the accordion's children.
    this._fontModeCellObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) {
            continue;
          }
          if (node.tagName === "GLYPH-CELL") {
            this.decorateFontModeGlyphCell(node);
          }
          node
            .querySelectorAll?.("glyph-cell")
            .forEach((cell) => this.decorateFontModeGlyphCell(cell));
        }
      }
    });
    this._fontModeCellObserver.observe(this.fontModeGlyphCellView.accordion, {
      childList: true,
      subtree: true,
    });

    this.refreshFontModeClassColors();
    // Needed for edits from other tabs.
    this.fontController.subscribeChanges(
      { kerning: null, customData: null, glyphMap: null },
      false
    );
    this.fontController.addChangeListener(
      { kerning: null, customData: null },
      (change, isExternalChange) => {
        if (isExternalChange) {
          this.kerningController?.clearCaches();
        }
        this.refreshFontModeClassColors();
        this.renderClassList();
        this.renderClassSwatchStrip();
      },
      false
    );

    this.fontModeGlyphOrganizer = new GlyphOrganizer();

    this.fontPreviewGlyphsetSettingsController = new ObservableController({
      projectGlyphSets: readProjectGlyphSets(this.fontController),
      myGlyphSets: getMyGlyphSets(),
      projectGlyphSetSelection: [],
      myGlyphSetSelection: [],
    });
    this.fontPreviewGlyphsetsController = new GlyphSetsController(
      this.fontController,
      this.fontPreviewGlyphsetSettingsController
    );
    this._fontPreviewGlyphsetMembers = null;

    const previewGlyphsetSettings = this.fontPreviewGlyphsetSettingsController.model;
    const fontPreviewGlyphsetItems = [
      { value: "", label: "All", checked: true, showsLabel: true },
    ];
    for (const info of Object.values({
      ...previewGlyphsetSettings.projectGlyphSets,
      ...previewGlyphsetSettings.myGlyphSets,
    })) {
      // "" already means All.
      if (info.url === THIS_FONTS_GLYPHSET) {
        continue;
      }
      fontPreviewGlyphsetItems.push({
        value: info.url,
        label: info.name,
        checked: false,
      });
    }
    const fontPreviewGlyphsetSelect = html.createDomElement("multi-select-dropdown", {
      id: "kerning-font-preview-glyphset-select",
      label: "Glyph set",
      singleChoice: true,
      items: fontPreviewGlyphsetItems,
    });
    document
      .querySelector("#kerning-font-preview-glyphset-slot")
      .replaceWith(fontPreviewGlyphsetSelect);
    this._fontPreviewGlyphsetSelect = fontPreviewGlyphsetSelect;

    fontPreviewGlyphsetSelect.addEventListener("change", async (event) => {
      const glyphsetId = event.detail.checked[0] || null;
      if (!glyphsetId) {
        this._fontPreviewGlyphsetMembers = null;
      } else {
        const entries =
          await this.fontPreviewGlyphsetsController.loadGlyphSet(glyphsetId);
        // shortcut: literal glyph names, as applyTableGlyphsetSelection.
        this._fontPreviewGlyphsetMembers = new Set(
          entries.map((entry) => entry.glyphName)
        );
      }
      this.updateFontModeGlyphSections();
    });

    this._fontPreviewSubsetTypes = [];
    const fontPreviewSubsetSelect = html.createDomElement("multi-select-dropdown", {
      label: "Glyph type",
      items: UNICODE_TYPE_LABELS.map(([value, label]) => ({
        value,
        label,
        checked: false,
      })),
    });
    fontPreviewSubsetSelect.addEventListener("change", (event) => {
      this._fontPreviewSubsetTypes = event.detail.checked;
      this.updateFontModeGlyphSections();
    });
    document
      .querySelector("#kerning-font-preview-subset-slot")
      .replaceWith(fontPreviewSubsetSelect);

    this.updateFontModeGlyphSections = () => {
      let itemList = glyphMapToItemList(this.fontController.glyphMap);
      if (this._fontPreviewGlyphsetMembers) {
        itemList = itemList.filter((item) =>
          this._fontPreviewGlyphsetMembers.has(item.glyphName)
        );
      }
      const types = this._fontPreviewSubsetTypes;
      if (types.length) {
        itemList = itemList.filter((item) =>
          glyphTypeMatches(
            item.glyphName,
            types,
            this.fontController.glyphMap,
            this._composedGlyphNames
          )
        );
      }
      const sorted = this.fontModeGlyphOrganizer.sortGlyphs(itemList);
      const filtered = this.fontModeGlyphOrganizer.filterGlyphs(sorted);
      const sections = this.fontModeGlyphOrganizer.groupGlyphs(filtered);
      this.fontModeGlyphCellView.setGlyphSections(sections);
    };
    this.updateFontModeGlyphSections();

    this.fontController.addChangeListener({ glyphMap: null }, () => {
      this.updateFontModeGlyphSections();
      if (this.pruneCacheToFontGlyphs()) {
        this.renderPairTable();
      }
    });

    this.initFontModeAddToClassActions();

    // No change event, so rechecked every render.
    this.fontModeSettingsController.addKeyListener("glyphSelection", (event) => {
      this.updateFontModeAddToClassButton();
      // Only none-to-some changes matter.
      if (!event.newValue?.size !== !event.oldValue?.size) {
        this.renderClassList();
      }
    });
    this.updateFontModeAddToClassButton();
  }

  decorateFontModeGlyphCell(cell) {
    const showStatus = this._fontModeCellDisplay === "status";
    cell.classList.toggle("no-status", !showStatus);
    this.applyClassColorEdges(cell);
    if (showStatus) {
      cell.style.setProperty("--kerning-class-side1-color", "transparent");
      cell.style.setProperty("--kerning-class-side2-color", "transparent");
    }
  }

  refreshFontModeClassColors() {
    this.fontModeGlyphCellView?.accordion
      .querySelectorAll("glyph-cell")
      .forEach((cell) => this.decorateFontModeGlyphCell(cell));
  }

  // The class panel may not exist yet.
  initFontModeAddToClassActions() {}

  updateFontModeAddToClassButton() {
    const button = this._fontModeAddToClassButton;
    if (!button) {
      return;
    }
    const hasGridSelection = !!this.fontModeGlyphCellView?.glyphSelection?.size;
    const hasClassSelection = !!this.selectedClass?.name;
    button.disabled = !(hasGridSelection && hasClassSelection);
  }

  // No rollback: partial results are reported. The context menu may target outside the selection.
  async addFontModeSelectionToClass(
    targetClass = this.selectedClass,
    glyphNames = null
  ) {
    if (!targetClass?.name) {
      return;
    }
    glyphNames ??= [...(this.fontModeGlyphCellView?.glyphSelection || [])];
    if (!glyphNames.length) {
      return;
    }
    const entries = await this.confirmClassMoves(
      targetClass.side,
      targetClass.name,
      glyphNames
    );
    if (!entries) {
      return;
    }
    const failed = [];
    const written = [];
    for (const entry of entries) {
      const { glyphName } = entry;
      try {
        await this.addGlyphsToClass(targetClass.side, targetClass.name, [glyphName]);
        written.push(entry);
      } catch (error) {
        failed.push({ glyphName, error });
      }
    }
    // Moves leave the old class, so undo must restore it.
    if (written.length) {
      this.autokernUndoStack.pushUndoRecord({
        info: {
          label: "Add to Class",
          kind: "groupMembership",
          editSide: targetClass.side,
          entries: written,
        },
      });
    }

    if (failed.length) {
      await message(
        "Some glyphs weren't added",
        failed
          .map(({ glyphName, error }) => `${glyphName}: ${error.message || error}`)
          .join("\n")
      );
    }
  }

  // One class per side: joining leaves the old one. Asks first; returns the writes or null if cancelled.
  async confirmClassMoves(side, className, glyphNames) {
    const kernData = this.kerningController.kernData;
    const groups =
      (side === "side1" ? kernData.groupsSide1 : kernData.groupsSide2) || {};
    const currentClass = new Map();
    for (const [name, members] of Object.entries(groups)) {
      for (const glyphName of members) {
        currentClass.set(glyphName, name);
      }
    }
    const added = glyphNames.filter(
      (glyphName) => currentClass.get(glyphName) !== className
    );
    const moves = added.filter((glyphName) => currentClass.has(glyphName));
    const sideLabel = side === "side1" ? "left" : "right";
    const buttons = [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: "Move", resultValue: true, isDefaultButton: true },
    ];
    let declined = new Set();
    if (moves.length === 1) {
      const dialog = await dialogSetup(
        "Move glyph to another class?",
        `“${moves[0]}” is in the ${sideLabel} class “${currentClass.get(moves[0])}”. Move it to “${className}”? A glyph can be in one class per side.`,
        buttons
      );
      if (!(await dialog.run())) {
        return null;
      }
    } else if (moves.length) {
      const dialog = await dialogSetup(
        `Move ${moves.length} glyphs to another class?`,
        null,
        buttons
      );
      // setContent replaces the message.
      const explanation = document.createElement("div");
      explanation.textContent = `These are in other ${sideLabel} classes. Move them to “${className}”? A glyph can be in one class per side. Turn off any you want to leave where they are.`;
      const toggles = new Map();
      const table = html.createDomElement("data-table");
      table.look = "data";
      table.columns = [
        { label: "Glyph", size: "stretch" },
        { label: "Now in", size: "stretch" },
        { label: "Move", size: "hug" },
      ];
      table.setRows(
        moves,
        (glyphName) => {
          const toggle = html.createDomElement("labeled-toggle");
          toggle.checked = true;
          toggles.set(glyphName, toggle);
          // Avoids an ellipsis on the empty label gap.
          const toggleCell = tableCell(toggle);
          toggleCell.style.textOverflow = "clip";
          return tableRow(glyphName, [
            tableCell(glyphName),
            tableCell(currentClass.get(glyphName)),
            toggleCell,
          ]);
        },
        { rowId: (glyphName) => glyphName }
      );
      dialog.setContent(scrollingDialogContent(explanation, table));
      if (!(await dialog.run())) {
        return null;
      }
      declined = new Set(moves.filter((glyphName) => !toggles.get(glyphName)?.checked));
    }
    return added
      .filter((glyphName) => !declined.has(glyphName))
      .map((glyphName) => ({
        glyphName,
        before: currentClass.get(glyphName) || "",
        after: className,
      }));
  }

  // The whole selection if it contains the clicked glyph, else that glyph (from _fontModeContextGlyphName). The selection is unchanged.
  async handleFontModeContextMenu(event) {
    event.preventDefault();
    const contextGlyphName = this._fontModeContextGlyphName;
    this._fontModeContextGlyphName = null;
    if (!contextGlyphName) {
      return;
    }
    const selection = this.fontModeGlyphCellView?.glyphSelection || new Set();
    const glyphNames = selection.has(contextGlyphName)
      ? [...selection]
      : [contextGlyphName];
    showMenu(
      [
        {
          title: "Open in editor",
          callback: () => this.openGlyphsInEditor(glyphNames),
        },
        { title: "-" },
        {
          title: "Add to selected class",
          enabled: () => !!this.selectedClass?.name,
          callback: () => this.addFontModeSelectionToClass(undefined, glyphNames),
        },
        {
          title: "Add to class…",
          callback: () => this.showFontModeAddToDialog(glyphNames),
        },
        { title: "-" },
        {
          title: "Filter table by these",
          callback: () => this.useGlyphsAsInput(glyphNames),
        },
        {
          title: "Preview their pairs",
          enabled: () => glyphNames.length > 1,
          callback: () => this.showPairsOfGlyphs(glyphNames),
        },
      ],
      { x: event.clientX, y: event.clientY }
    );
  }

  openGlyphsInEditor(glyphNames) {
    const url = new URL(window.location);
    url.hash = dumpURLFragment({
      text: glyphNames.map((name) => `/${name}`).join(" "),
      ...(glyphNames.length === 1 && {
        selectedGlyph: { lineIndex: 0, glyphIndex: 0, isEditing: true },
      }),
    });
    url.pathname = rerouteViewPath(url.pathname, "editor");
    window.open(url.toString(), `fontra.editor.${this.projectIdentifier}`);
  }

  useGlyphsAsInput(glyphNames) {
    const glyphInput = this._glyphInputElement;
    glyphInput.value = glyphNames.join(", ");
    this.autokernFiltersController.setItem("glyphName", glyphInput.value);
    this.renderPairTable();
  }

  showPairsOfGlyphs(glyphNames) {
    const pairs = glyphNames.flatMap((left) =>
      glyphNames.filter((right) => right !== left).map((right) => [left, right])
    );
    this.setPreviewPairs(pairs);
    this.setChipMode("pair");
  }

  async showFontModeAddToDialog(glyphNames) {
    const dialog = await dialogSetup("Add to class", null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: "Add", resultValue: true, isDefaultButton: true },
    ]);
    const entries = this.getAllClassPanelEntries();
    const idFor = (entry) => `${entry.side}:${entry.name}`;
    const byId = new Map(entries.map((entry) => [idFor(entry), entry]));
    let selectedId = this.selectedClass ? idFor(this.selectedClass) : null;
    if (!byId.has(selectedId)) {
      selectedId = null;
    }

    const table = html.createDomElement("data-table");
    table.look = "select";
    table.columns = [
      { label: "Side", size: "hug" },
      { label: "Name", size: "draggable", width: 96 },
      { label: "Glyphs", size: "stretch" },
    ];
    table.setRows(
      entries,
      (entry) =>
        tableRow(idFor(entry), [
          tableCell(entry.side === "side1" ? "left" : "right"),
          tableCell(entry.name),
          tableCell(classGlyphsContent(entry.members)),
        ]),
      { rowId: idFor }
    );

    const sideControl = html.createDomElement("segmented-control", {
      options: [
        { value: "side1", label: "Left" },
        { value: "side2", label: "Right" },
        { value: "both", label: "Both" },
      ],
      value: "side1",
    });
    const nameInput = html.createDomElement("ui-text-input");
    const heading = document.createElement("div");
    heading.textContent = "New class";
    const newClassFields = [
      heading,
      dialogField("Side", sideControl),
      dialogField("Name", nameInput),
    ];

    const refresh = () => {
      table.setSelectedRows(selectedId ? [selectedId] : []);
      dialog.defaultButton.classList.toggle(
        "disabled",
        !selectedId && !nameInput.value.trim()
      );
    };
    table.onRowClick = (id) => {
      selectedId = id;
      nameInput.value = "";
      refresh();
    };
    nameInput.oninput = () => {
      if (nameInput.value.trim()) {
        selectedId = null;
      }
      refresh();
    };

    dialog.setContent(
      entries.length
        ? scrollingDialogContent(table, ...newClassFields)
        : scrollingDialogContent(...newClassFields)
    );
    refresh();

    const confirmed = await dialog.run();
    const name = nameInput.value.trim();
    if (!confirmed || (!selectedId && !name)) {
      return;
    }
    const side = sideControl.value;
    const targets = selectedId
      ? [byId.get(selectedId)]
      : (side === "both" ? ["side1", "side2"] : [side]).map((oneSide) => ({
          side: oneSide,
          name,
        }));
    for (const target of targets) {
      await this.addFontModeSelectionToClass(target, glyphNames);
    }
  }

  // "/glyphname" text works without characters.
  selectPairForScene(left, right) {
    this.setPreviewPairs([[left, right]]);
    this.setChipMode("pair");
  }

  // Highlighted rows first, then the Glyph and pair inputs, then fallbackPairs (a highlight a filter removed).
  updatePairPreview({ fallbackPairs = null } = {}) {
    if (!this._glyphInputElement) return;
    const filter =
      this._glyphFilter ||
      resolveGlyphFilter(this._glyphInputElement.value, this.pairInputResolver());
    let previewPairs = this.expandHighlightedRowsToPairs();
    let truncated = false;
    if (!previewPairs.length && !filter.error) {
      const selected = this.previewFilterPairs();
      if (selected.length)
        previewPairs = selected.filter(([l, r]) =>
          pairMatchesGlyphFilter(
            l,
            r,
            filter,
            this.autokernFiltersController.model.side
          )
        );
      else if (filter.count > 1) {
        ({ pairs: previewPairs, truncated } = crossProductPairs(
          filter.left,
          filter.right
        ));
      }
    }
    if (!previewPairs.length && fallbackPairs?.length) {
      previewPairs = fallbackPairs;
    }
    this._glyphFilterError.textContent = filter.error || "";
    if (previewPairs.length) {
      // Never changes the mode; the chips do.
      this.setPreviewPairs(previewPairs);
    }
  }

  // Class rows expand to member cross-products up to a cap; truncation goes to _classSummaryTruncationCount.
  expandHighlightedRowsToPairs() {
    const pairs = [];
    let truncatedCount = 0;
    const kernData = this.kerningController?.kernData;
    for (const { left, right, isClassRow } of this.selectedPairTableRows()) {
      if (pairs.length >= 100) {
        truncatedCount++;
        break;
      }
      if (isClassRow) {
        const leftMembers = left.startsWith("@")
          ? kernData.groupsSide1[left.slice(1)] || []
          : [left];
        const rightMembers = right.startsWith("@")
          ? kernData.groupsSide2[right.slice(1)] || []
          : [right];
        const expanded = [];
        let truncated = false;
        outer: for (const leftMember of leftMembers) {
          for (const rightMember of rightMembers) {
            if (!this.pairMatchesInputScope(leftMember, rightMember)) continue;
            if (expanded.length === Math.min(50, 100 - pairs.length)) {
              truncated = true;
              break outer;
            }
            expanded.push([leftMember, rightMember]);
          }
        }
        pairs.push(...expanded);
        if (truncated) {
          truncatedCount++;
        }
      } else {
        pairs.push([left, right]);
      }
    }
    this._classSummaryTruncationCount = truncatedCount;
    return pairs;
  }

  pairInputResolver() {
    return {
      characterMap: this.fontController.characterMap,
      glyphMap: this.fontController.glyphMap,
      classMembers: (className, side) => {
        const kernData = this.kerningController?.kernData;
        if (!kernData) {
          return undefined;
        }
        return side === "left"
          ? kernData.groupsSide1?.[className]
          : kernData.groupsSide2?.[className];
      },
    };
  }

  // Starts with the phrase's first pair, or the font's first two glyphs.
  setInitialPreviewPair(phraseText) {
    if (this._selectedPairText) {
      return;
    }
    const { characterMap, glyphMap } = this.fontController;
    const pair =
      firstPairOfLines(
        characterLinesFromString(phraseText || "", characterMap, glyphMap)
      ) ||
      firstPairOfLines([Object.keys(glyphMap).map((glyphName) => ({ glyphName }))]);
    if (pair) {
      this.setPreviewPairs([pair]);
    }
  }

  // Separate lines, so preview pairs do not kern with each other.
  setPreviewPairs(pairs) {
    if (!pairs.length) {
      return;
    }
    this._selectedPairText = pairs
      .map(([left, right]) => `/${left} /${right}`)
      .join("\n");
    this._selectedPairLeft = pairs[0][0];
    this._selectedPairRight = pairs[0][1];
    if (this._chipMode === "pair") {
      this.sceneSettingsController.setItem("text", this._selectedPairText);
    }
  }

  handleGlyphInputModifierClick(glyphName, additive) {
    const glyphInput = this._glyphInputElement;
    if (!glyphInput) {
      return;
    }
    this._previewPairSelections.clear();
    let names = [];
    try {
      names = parseTokenList(glyphInput.value).map((token) => {
        if (token.kind === "class") return serializeToken(token);
        const resolved =
          resolveGlyphFilter(token.name, this.pairInputResolver()).left.values().next()
            .value || token.name;
        return serializeToken({ ...token, name: resolved });
      });
    } catch {}
    glyphInput.value = additive
      ? (names.includes(glyphName)
          ? names.filter((name) => name !== glyphName)
          : [...names, glyphName]
        ).join(", ")
      : replaceGlyphToken(glyphName);
    this.autokernFiltersController.setItem("glyphName", glyphInput.value.trim());
    this.renderPairTable();
  }

  buildCurrentKerningNumbersLayerDefinition() {
    return {
      identifier: "forkra.kerning.current-values",
      name: "Current kerning values",
      selectionFunc: glyphSelector("all"),
      userSwitchable: false,
      defaultOn: true,
      zIndex: 196,
      screenParameters: { fontSize: 11 },
      colors: { textColor: "#333333" },
      colorsDarkMode: { textColor: "#EEEEEE" },
      draw: ({ context, positionedGlyph: glyph, parameters, model }) => {
        if (this.sceneController.selectedTool?.identifier !== "kerning-tool") return;
        if (!model.positionedLines.some((line) => line.glyphs.indexOf(glyph) > 0))
          return;
        const value = glyph.kernValue ?? 0;
        context.fillStyle = parameters.textColor;
        context.font = `${parameters.fontSize}px fontra-ui-regular, sans-serif`;
        context.textAlign = "center";
        context.scale(1, -1);
        context.fillText(
          `${round(value, 1)}`,
          -value / 2,
          -(model.descender ?? 0) + 1.5 * parameters.fontSize
        );
      },
    };
  }

  buildAutokernSuggestionVisualizationLayerDefinition() {
    return {
      identifier: "forkra.kerning.autokern-suggestion",
      name: "Autokern suggestion (kerning view)",
      selectionFunc: glyphSelector("all"),
      // Not user-switchable: shown in pair mode with a cache entry.
      userSwitchable: false,
      defaultOn: true,
      zIndex: 195,
      screenParameters: { strokeWidth: 1.5, fontSize: 11 },
      colors: {
        lineColor: "#9B30FFCC",
        fillColor: "#9B30FF26",
        textColor: "#9B30FF",
      },
      colorsDarkMode: {
        lineColor: "#C77DFFCC",
        fillColor: "#C77DFF26",
        textColor: "#C77DFF",
      },
      draw: ({ context, positionedGlyph, parameters, model, controller }) => {
        const settings = this.suggestionPreviewSettings.model;
        if (!settings.enabled) {
          return;
        }
        const suggestionValue = this._previewPairValue.get(positionedGlyph);
        if (suggestionValue === undefined) {
          return;
        }

        const ascender = model.ascender ?? 0;
        const descender = model.descender ?? 0;

        if (settings.showBand) {
          context.globalAlpha = settings.opacity;
          context.strokeStyle = parameters.lineColor;
          context.lineWidth = parameters.strokeWidth;
          context.fillStyle = parameters.fillColor;
          context.fillRect(0, descender, -suggestionValue, ascender - descender);
          context.setLineDash([4, 3]);
          strokeLine(context, 0, descender, 0, ascender);
          strokeLine(context, -suggestionValue, descender, -suggestionValue, ascender);
          context.setLineDash([]);
          context.globalAlpha = 1;
        }

        if (!settings.showNumbers) {
          return;
        }

        context.globalAlpha = settings.opacity;
        context.fillStyle = parameters.textColor;
        context.textAlign = "center";
        context.font = `${parameters.fontSize}px fontra-ui-regular, sans-serif`;
        context.scale(1, -1);
        context.fillText(
          `${round(suggestionValue, 1)}`,
          -suggestionValue / 2,
          -ascender - 0.5 * parameters.fontSize
        );
        context.globalAlpha = 1;
      },
    };
  }

  // From the shaped position, replacing saved kerning with the proposal, so toggling never accumulates.
  _applySuggestionPreviewRepositioning(model) {
    const settings = this.suggestionPreviewSettings?.model;
    const cache = this.autokernCache;
    for (const line of model.positionedLines || []) {
      const glyphs = line.glyphs || [];
      let cumulative = 0;
      for (let i = 0; i < glyphs.length; i++) {
        const glyph = glyphs[i];
        if (!this._previewOriginalX.has(glyph)) {
          this._previewOriginalX.set(glyph, glyph.x);
        }
        const originalX = this._previewOriginalX.get(glyph);

        if (i > 0 && settings?.enabled && cache) {
          // undefined (no entry): shift as zero, draw nothing. Recorded so the draw need not recompute.
          const entry =
            this._chipMode === "pair" || this._chipMode === "phrase"
              ? cache.get(pairKey(glyphs[i - 1].glyphName, glyph.glyphName))
              : null;
          const entryValue = this.getSuggestionPreviewValue(
            glyphs[i - 1].glyphName,
            glyph.glyphName,
            entry
          );
          // Measures the remaining adjustment; excluded pairs are not re-spaced unless being dragged.
          const inPreview =
            !this.isPairExcludedFromPreview(glyphs[i - 1].glyphName, glyph.glyphName) ||
            !!this._liveManualPreviewPairs?.has(
              rowId(this.autokernSource, glyphs[i - 1].glyphName, glyph.glyphName)
            );
          const proposal = this.effectiveSuggestion(
            glyphs[i - 1].glyphName,
            glyph.glyphName,
            entry
          );
          const suggestionDelta =
            inPreview && proposal !== undefined
              ? proposal - (glyph.kernValue || 0)
              : undefined;
          this._previewPairValue.set(glyph, suggestionDelta);
          // Positions include the saved kern; replace it rather than add.
          if (entryValue !== undefined)
            cumulative += entryValue - (glyph.kernValue || 0);
        } else {
          this._previewPairValue.set(glyph, undefined);
        }

        glyph.x = originalX + (settings?.enabled ? cumulative : 0);
      }
    }
  }

  initToolShortcuts() {
    const topic = "0020-action-topics.menu.view";

    Object.keys(this.tools).forEach((toolIdentifier, index) => {
      registerAction(
        `actions.kerning.tools.${toolIdentifier}`,
        {
          topic,
          titleKey: `editor.${toolIdentifier}`,
          defaultShortCuts: [{ baseKey: `${index + 1}` }],
        },
        () => this.setSelectedTool(toolIdentifier)
      );
    });

    registerAction(
      "action.kerning.hold-hand-tool",
      {
        topic,
        titleKey: "kerning.hold-hand-tool",
        defaultShortCuts: [...Array(1 << 4).keys()].map((i) => ({
          baseKey: "Space",
          altKey: !!(i & 0x01),
          shiftKey: !!(i & 0x02),
          metaKey: !!(i & 0x04),
          ctrlKey: !!(i & 0x08),
        })),
      },
      (event) => this.enterTemporaryHandTool(event)
    );
  }

  getViewMenuItems() {
    return [
      { actionIdentifier: "action.zoom-in" },
      { actionIdentifier: "action.zoom-out" },
      { actionIdentifier: "action.zoom-fit-selection" },
      MenuItemDivider,
      { actionIdentifier: "action.kerning.toggle-chip" },
      { actionIdentifier: "action.kerning.mode.phrase" },
      { actionIdentifier: "action.kerning.mode.pair" },
      { actionIdentifier: "action.kerning.mode.font" },
      { actionIdentifier: "action.kerning.toggle-suggestion-preview" },
    ];
  }

  getEditMenuItems() {
    return [{ actionIdentifier: "action.undo" }, { actionIdentifier: "action.redo" }];
  }

  // Ctrl/Cmd-Z undo, with Shift redo; action info is in fontra-menus.js.
  initUndoActions() {
    registerActionCallbacks(
      "action.undo",
      () => this.callDelegateMethod("doUndoRedo", false),
      () => this.callDelegateMethod("canUndoRedo", false),
      () => this.callDelegateMethod("getUndoRedoLabel", false)
    );

    registerActionCallbacks(
      "action.redo",
      () => this.callDelegateMethod("doUndoRedo", true),
      () => this.callDelegateMethod("canUndoRedo", true),
      () => this.callDelegateMethod("getUndoRedoLabel", true)
    );
  }

  // The active tool wins if it has an undo record; while a metrics tool has one, autokern edits need the pointer or hand tool to undo (known limit).
  // Checks for a record, not just the method.
  callDelegateMethod(methodName, ...args) {
    const tool = this.tools[this.selectedToolIdentifier];
    const isRedo = args[0];
    if (tool?.[methodName] && tool.canUndoRedo?.(isRedo)) {
      return tool[methodName](...args);
    }
    return this[methodName](...args);
  }

  getUndoRedoLabel(isRedo) {
    const autokernInfo = this.autokernUndoStack.getTopUndoRedoRecord(isRedo)?.info;
    const info = autokernInfo || this.sceneController.getUndoRedoInfo(isRedo);
    return (
      (isRedo ? translate("action.redo") : translate("action.undo")) +
      (info ? " " + info.label : "")
    );
  }

  canUndoRedo(isRedo) {
    return (
      !!this.autokernUndoStack.getTopUndoRedoRecord(isRedo) ||
      !!this.sceneController.getUndoRedoInfo(isRedo)
    );
  }

  async doUndoRedo(isRedo) {
    if (this.autokernUndoStack.getTopUndoRedoRecord(isRedo)) {
      await this.doAutokernUndoRedo(isRedo);
      return;
    }
    await this.sceneController.doUndoRedo(isRedo);
  }

  // Like BaseInfoPanel.doUndoRedo: apply the rollback, then editFinal backward (redo reverses first). groupMembership restores before/after groups.
  async doAutokernUndoRedo(isRedo) {
    let undoRecord = this.autokernUndoStack.popUndoRedoRecord(isRedo);
    if (!undoRecord) {
      return;
    }

    if (undoRecord.info.kind === "groupMembership") {
      const editFn =
        undoRecord.info.editSide === "side1"
          ? (glyphName, groupName) =>
              this.kerningController.editGroupSide1(glyphName, groupName)
          : (glyphName, groupName) =>
              this.kerningController.editGroupSide2(glyphName, groupName);
      for (const entry of undoRecord.info.entries) {
        await editFn(entry.glyphName, isRedo ? entry.after : entry.before);
      }
      // Undo can change which classes exist.
      this.renderClassList();
      this.renderClassSwatchStrip();
      this.renderPairTable();
      return;
    }

    if (isRedo) {
      undoRecord = reverseUndoRecord(undoRecord);
    }
    this.fontController.applyChange(undoRecord.rollbackChange);

    const error = await this.fontController.editFinal(
      undoRecord.rollbackChange,
      undoRecord.change,
      undoRecord.info.label,
      true
    );
    // TODO handle error
    this.fontController.notifyEditListeners("editFinal", this);

    // Replays can change the preview exclusions in customData.
    this.loadPreviewExclusions();
    this.sceneModel?.updateScene();
    this.renderPairTable();
  }

  clearSelectionsOnEscape() {
    if (this.selectedClass) {
      this.selectedClass = null;
      this.renderClassList();
      this.renderClassSwatchStrip();
      this.updateFontModeAddToClassButton?.();
    }
    if (this.resultSelection?.selected?.size) {
      this.resultSelection = deselectAll();
      this._selectionAnchorId = null;
      this.applyResultSelectionToDom();
      this.syncSelectAllCheckboxes();
      this.refreshResetArmState();
      this.updatePairPreview();
    }
  }

  keyDownHandler(event) {
    if (event.key === "Escape" && !event.defaultPrevented) {
      this.clearSelectionsOnEscape();
    }
    if (event.key === "Tab") {
      const activeTag = document.activeElement?.tagName;
      if (
        activeTag === "TEXTAREA" ||
        activeTag === "UI-TEXT-INPUT" ||
        activeTag === "INPUT" ||
        activeTag === "SELECT"
      ) {
        return;
      }
    }
    const actionIdentifier = getActionIdentifierFromKeyEvent(event);
    if (actionIdentifier) {
      event.preventDefault();
      doPerformAction(actionIdentifier, event);
    }
  }

  keyUpHandler(event) {
    if (
      this._matchingKeyUpHandler &&
      // On macOS Meta can swallow the Space keyup, so Meta keyup ends the hand too (as in editor.js).
      (this._matchingKeyUpHandler.code == event.code || event.key == "Meta")
    ) {
      this._matchingKeyUpHandler.callback(event);
      delete this._matchingKeyUpHandler;
    }
  }

  enterTemporaryHandTool(event) {
    this.claimHandTool("space");
    this._matchingKeyUpHandler = {
      code: event.code,
      callback: () => this.releaseHandTool("space"),
    };
  }

  // Space and the middle button can overlap: first claim saves the tool, last release restores it.
  claimHandTool(source) {
    if (!this._handClaims.size) {
      this._toolBeforeHand = this.selectedToolIdentifier;
      this.setSelectedTool("hand-tool");
    }
    this._handClaims.add(source);
  }

  releaseHandTool(source) {
    if (!this._handClaims.delete(source) || this._handClaims.size) {
      return;
    }
    this.setSelectedTool(this._toolBeforeHand);
    delete this._toolBeforeHand;
  }

  get _handClaims() {
    return (this.__handClaims ??= new Set());
  }

  canvasMagnificationChanged(magnification) {
    this.visualizationLayers.scaleFactor = 1 / magnification;
  }

  get isThemeDark() {
    const themeValue = themeController.model.theme;
    if (themeValue === "automatic") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } else {
      return themeValue === "dark";
    }
  }
}

function dialogField(label, control) {
  const caption = document.createElement("label");
  caption.textContent = label;
  return html.div({ class: "field-group" }, [caption, control]);
}

function scrollingDialogContent(...children) {
  const content = document.createElement("div");
  content.style.cssText =
    "display: flex; flex-direction: column; gap: var(--gap-element-l); min-width: 360px;";
  for (const child of children) {
    if (child.tagName === "DATA-TABLE") {
      const scroller = document.createElement("div");
      scroller.style.cssText = "max-height: 240px; overflow: auto;";
      scroller.append(child);
      content.append(scroller);
    } else {
      content.append(child);
    }
  }
  return content;
}

// Names then count; names truncate first. Inline styles, since dialogs' shadow roots miss the view stylesheet.
function classGlyphsContent(members) {
  const names = document.createElement("span");
  names.style.cssText = "overflow: hidden; text-overflow: ellipsis; min-width: 0;";
  names.textContent = members.join(" ");
  const count = additionalText(String(members.length));
  count.style.flex = "none";
  const content = document.createElement("div");
  content.style.cssText = "display: flex; min-width: 0;";
  content.append(names, count);
  return content;
}

const GLYPH_LIST_TRUNCATE_AT = 6;
function truncateGlyphList(members) {
  if (members.length <= GLYPH_LIST_TRUNCATE_AT) {
    return members.join(" ");
  }
  return `${members.slice(0, GLYPH_LIST_TRUNCATE_AT).join(" ")}… (${members.length})`;
}

const STALE_EXPLANATION = "Outdated suggestion — re-measure";
function glyphEnvelope(glyphInstance, renderSize, unitsPerEm) {
  const scale = renderSize / unitsPerEm;
  const bounds = glyphInstance.controlBounds;
  return {
    xMin: bounds ? scale * bounds.xMin : 0,
    xMax: bounds ? scale * bounds.xMax : 0,
    advance: scale * glyphInstance.xAdvance,
  };
}

function buildValueSpan(value, unreliable) {
  const span = document.createElement("span");
  const text =
    value == null ? "–" : value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
  span.textContent = text;
  if (unreliable) {
    span.className = "kerning-pairtable-value-unreliable";
    span.setAttribute("aria-label", `${text}. ${STALE_EXPLANATION}`);
    span.setAttribute("data-tooltip", STALE_EXPLANATION);
    span.tabIndex = 0;
  }
  return span;
}

function tableIconButton() {
  const button = document.createElement("icon-button");
  button.className = "data-table-action";
  button.size = "S";
  return button;
}

function actionSlotSpacer() {
  const spacer = document.createElement("span");
  spacer.className = "kerning-pairtable-action-spacer";
  return spacer;
}

// 2px underline, lighter on hover; also fills the glyph (the context layer skips the selected glyph).
function drawGlyphUnderline({ context, positionedGlyph, parameters }) {
  const glyph = positionedGlyph.glyph;
  context.fillStyle = glyph.errors?.length
    ? parameters.errorColor
    : parameters.fillColor;
  context.fill(glyph.flattenedPath2d);
  const bottom = Math.min(0, glyph.bounds?.yMin ?? 0);
  context.fillStyle = parameters.underlineColor;
  context.fillRect(
    0,
    bottom - parameters.underlineGap - parameters.underlineThickness,
    glyph.xAdvance,
    parameters.underlineThickness
  );
}

function glyphUnderlineLayer(identifier, name, selection, underlineColor, darkColor) {
  return {
    identifier,
    name,
    selectionFunc: glyphSelector(selection),
    selectionFilter: (positionedGlyph) => !positionedGlyph.isEmpty,
    zIndex: 200,
    screenParameters: { underlineThickness: 2, underlineGap: 8 },
    colors: { underlineColor, fillColor: "#000", errorColor: "#AAA" },
    colorsDarkMode: {
      underlineColor: darkColor,
      fillColor: "#FFF",
      errorColor: "#999",
    },
    draw: drawGlyphUnderline,
  };
}

const GLYPH_UNDERLINE_LAYERS = {
  "fontra.selected.glyph": glyphUnderlineLayer(
    "fontra.selected.glyph",
    "Selected glyph",
    "selected",
    "#d9d9d9",
    "#555"
  ),
  "fontra.hovered.glyph": glyphUnderlineLayer(
    "fontra.hovered.glyph",
    "Hovered glyph",
    "hovered",
    "#ececec",
    "#444"
  ),
};

// Own localStorage prefix, separate from the editor.
function newVisualizationLayersSettings(visualizationLayers) {
  const settings = [];
  for (const definition of visualizationLayers.definitions) {
    if (!definition.userSwitchable) {
      continue;
    }
    if (!(definition.identifier in settings)) {
      settings[definition.identifier] = !!definition.defaultOn;
    }
  }
  const controller = new ObservableController(settings);
  controller.synchronizeWithLocalStorage("fontra-kerning-visualization-layers.");
  for (const [key, onOff] of Object.entries(controller.model)) {
    visualizationLayers.toggle(key, onOff);
  }
  return controller;
}
