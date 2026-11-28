import { recordChanges } from "@fontra/core/change-recorder.js";
import {
  getFontraInternalSection,
  setFontraInternalSection,
} from "@fontra/core/fontra-internal-data.js";
import { FONTRA_INTERNAL_SECTIONS } from "@fontra/core/fontra-internal-schema.js";
import { getGlyphInfoFromGlyphName } from "@fontra/core/glyph-data.js";
import {
  getMyGlyphSets,
  GlyphSetsController,
  readProjectGlyphSets,
  THIS_FONTS_GLYPHSET,
} from "@fontra/core/glyphsets-controller.js";
import * as html from "@fontra/core/html-utils.js";
import {
  applyManualReference,
  compensateComponentsForBaseShift,
  LetterspacerEngine,
  planSpacingWrite,
} from "@fontra/core/letterspacer-engine.js";
import { translate } from "@fontra/core/localization.js";
import {
  deleteSidebearingKey,
  getEffectiveMetricsKey,
} from "@fontra/core/metrics-keys.js";
import { ObservableController } from "@fontra/core/observable-object.js";
import { checkmark } from "@fontra/core/ui-utils.js";
import "@fontra/web-components/input-field-large.js";
import {
  disarmOnClickAway,
  showArmedTooltip,
} from "@fontra/web-components/armed-tooltip.js";
import "@fontra/web-components/labeled-toggle.js";
import "@fontra/web-components/multi-select-dropdown.js";
import "@fontra/web-components/overflow-popover.js";
import "@fontra/web-components/text-button.js";
import { Accordion } from "@fontra/web-components/ui-accordion.js";
import "@fontra/web-components/ui-text-input.js";
import { makeCheckmark } from "@fontra/web-components/ui-checkmark.js";
import Panel from "./panel.js";
import { translateGlyphOutline } from "./ribbon-editing.js";

const LETTERSPACER_SOURCE_FIELDS = Object.freeze({
  area: "area",
  depth: "depth",
  overshoot: "overshoot",
});

const LETTERSPACER_FONT_FIELDS = Object.freeze({
  enabled: "enabled",
  mayReplaceMetricsKeys: "mayReplaceMetricsKeys",
});

const LETTERSPACER_GLYPH_FIELDS = Object.freeze({
  referenceGlyphName: "referenceGlyphName",
});

const LETTERSPACER_DEFAULTS = {
  area: 400,
  depth: 15,
  overshoot: 0,
  referenceGlyph: "",
};

const HT_REFERENCE_RULES = [
  { script: "*", category: "Letter", subCategory: "Uppercase", factor: 1.25, reference: "H", filter: "*" }, // prettier-ignore
  { script: "*", category: "Letter", subCategory: "Smallcaps", factor: 1.1, reference: "h.sc", filter: "*" }, // prettier-ignore
  { script: "*", category: "Letter", subCategory: "Lowercase", factor: 1.0, reference: "x", filter: "*" }, // prettier-ignore
  { script: "*", category: "Letter", subCategory: "Lowercase", factor: 0.7, reference: "m.sups", filter: ".sups" }, // prettier-ignore

  { script: "*", category: "Number", subCategory: "Decimal Digit", factor: 1.2, reference: "one", filter: "*" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "Decimal Digit", factor: 1.2, reference: "zero.osf", filter: ".osf" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "Fraction", factor: 1.3, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "*", factor: 0.8, reference: "*", filter: ".dnom" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "*", factor: 0.8, reference: "*", filter: ".numr" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "*", factor: 0.8, reference: "*", filter: ".inferior" }, // prettier-ignore
  { script: "*", category: "Number", subCategory: "*", factor: 0.8, reference: "*", filter: "superior" }, // prettier-ignore

  { script: "*", category: "Punctuation", subCategory: "Other", factor: 1.4, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Punctuation", subCategory: "Parenthesis", factor: 1.2, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Punctuation", subCategory: "Quote", factor: 1.2, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Punctuation", subCategory: "Dash", factor: 1.0, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Punctuation", subCategory: "*", factor: 1.0, reference: "*", filter: "slash" }, // prettier-ignore
  { script: "*", category: "Punctuation", subCategory: "*", factor: 1.2, reference: "*", filter: "*" }, // prettier-ignore

  { script: "*", category: "Symbol", subCategory: "Currency", factor: 1.6, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Symbol", subCategory: "*", factor: 1.5, reference: "*", filter: "*" }, // prettier-ignore
  { script: "*", category: "Mark", subCategory: "*", factor: 1.0, reference: "*", filter: "*" }, // prettier-ignore

  { script: "devanagari", category: "Letter", subCategory: "Other", factor: 1.0, reference: "devaHeight", filter: "*" }, // prettier-ignore
  { script: "devanagari", category: "Letter", subCategory: "Ligature", factor: 1.0, reference: "devaHeight", filter: "*" }, // prettier-ignore
];

function matchesRuleField(ruleValue, glyphValue) {
  if (ruleValue === "*") return true;
  if (glyphValue === undefined || glyphValue === null) return false;
  return String(ruleValue).toLowerCase() === String(glyphValue).toLowerCase();
}

function coerceNumber(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function getLetterspacerSection(entity) {
  const section = getFontraInternalSection(
    entity,
    FONTRA_INTERNAL_SECTIONS.LETTERSPACER
  );
  return isRecord(section) ? section : null;
}

function getSourceLetterspacerValues(source) {
  const section = getLetterspacerSection(source);
  return {
    area: coerceNumber(
      section?.[LETTERSPACER_SOURCE_FIELDS.area],
      LETTERSPACER_DEFAULTS.area
    ),
    depth: coerceNumber(
      section?.[LETTERSPACER_SOURCE_FIELDS.depth],
      LETTERSPACER_DEFAULTS.depth
    ),
    overshoot: coerceNumber(
      section?.[LETTERSPACER_SOURCE_FIELDS.overshoot],
      LETTERSPACER_DEFAULTS.overshoot
    ),
  };
}

function hasCompleteSourceLetterspacerValues(source) {
  const section = getLetterspacerSection(source);
  if (!section) {
    return false;
  }
  return (
    Number.isFinite(Number(section[LETTERSPACER_SOURCE_FIELDS.area])) &&
    Number.isFinite(Number(section[LETTERSPACER_SOURCE_FIELDS.depth])) &&
    Number.isFinite(Number(section[LETTERSPACER_SOURCE_FIELDS.overshoot]))
  );
}

function setSourceLetterspacerValues(source, values) {
  const section = {
    ...(getLetterspacerSection(source) || {}),
  };

  if (values.area !== undefined) {
    section[LETTERSPACER_SOURCE_FIELDS.area] = coerceNumber(
      values.area,
      LETTERSPACER_DEFAULTS.area
    );
  }
  if (values.depth !== undefined) {
    section[LETTERSPACER_SOURCE_FIELDS.depth] = coerceNumber(
      values.depth,
      LETTERSPACER_DEFAULTS.depth
    );
  }
  if (values.overshoot !== undefined) {
    section[LETTERSPACER_SOURCE_FIELDS.overshoot] = coerceNumber(
      values.overshoot,
      LETTERSPACER_DEFAULTS.overshoot
    );
  }

  setFontraInternalSection(source, FONTRA_INTERNAL_SECTIONS.LETTERSPACER, section);
}

function setFontLetterspacerEnabled(entity, enabled) {
  const section = {
    ...(getLetterspacerSection(entity) || {}),
    [LETTERSPACER_FONT_FIELDS.enabled]: !!enabled,
  };
  setFontraInternalSection(entity, FONTRA_INTERNAL_SECTIONS.LETTERSPACER, section);
}

function setFontMayReplaceMetricsKeys(entity, value) {
  const section = {
    ...(getLetterspacerSection(entity) || {}),
    [LETTERSPACER_FONT_FIELDS.mayReplaceMetricsKeys]: !!value,
  };
  setFontraInternalSection(entity, FONTRA_INTERNAL_SECTIONS.LETTERSPACER, section);
}

function setGlyphLetterspacerReference(glyph, value) {
  const section = {
    ...(getLetterspacerSection(glyph) || {}),
    [LETTERSPACER_GLYPH_FIELDS.referenceGlyphName]: String(value ?? ""),
  };
  setFontraInternalSection(glyph, FONTRA_INTERNAL_SECTIONS.LETTERSPACER, section);
}

function fontLocationOfSource(fontController, varGlyph, source) {
  const fontAxisNames = varGlyph.fontAxisNames;
  return {
    ...fontController.fontSourcesInstancer?.defaultSourceLocation,
    ...Object.fromEntries(
      Object.entries(varGlyph.getSourceLocation(source)).filter(([name]) =>
        fontAxisNames.has(name)
      )
    ),
  };
}

// The composite layer for each moved base source; composites without a source there are skipped.
function compositeLayerShifts(varGlyph, shifts) {
  const layerShifts = [];
  for (const { location, deltaX } of shifts) {
    const layerName = varGlyph.sources[varGlyph.getSourceIndex(location)]?.layerName;
    if (layerName) {
      layerShifts.push({ layerName, deltaX });
    }
  }
  return layerShifts;
}

// Subsets follow the automatic reference categories.
const DOUBLE_CHECK_REVERSE_KEY = "fontra.letterspacer.double-check-reverse";

function readDoubleCheckReverse() {
  try {
    return localStorage.getItem(DOUBLE_CHECK_REVERSE_KEY) !== "false";
  } catch (error) {
    return true;
  }
}

const BULK_SUBSETS = [
  { key: "uppercase", label: "Uppercase" },
  { key: "lowercase", label: "Lowercase" },
  { key: "smallcaps", label: "Smallcaps" },
  { key: "numbers", label: "Numbers" },
  { key: "punctuation", label: "Punctuation" },
  { key: "symbols", label: "Symbols" },
  { key: "marks", label: "Marks" },
];

export default class LetterspacerPanel extends Panel {
  identifier = "letterspacer";
  iconPath = "spacing-horizontal";

  constructor(editorController) {
    super(editorController);
    this.card = html.div({ class: "card" });
    this.contentElement.appendChild(this.card);
    this._appendStyle(LETTERSPACER_CARD_STYLES);
    this.fontController = this.editorController.fontController;
    this.sceneController = this.editorController.sceneController;
    this.sceneSettingsController = this.editorController.sceneSettingsController;
    this.handleSelectionChangeBound = this.handleSelectionChange.bind(this);

    this.sceneController.addCurrentGlyphChangeListener((event) => {
      this.clearVisualization();
      this.refreshPersistedParams();
    });

    this.refreshPersistedParamsBound = this.refreshPersistedParams.bind(this);
    this.sceneSettingsController.addKeyListener(
      [
        "fontLocationSourceMapped",
        "selectedGlyphName",
        "selection",
        "editingLayers",
        "editLayerName",
      ],
      this.refreshPersistedParamsBound
    );

    this.params = {
      area: 400,
      depth: 15,
      overshoot: 0,
      applyLSB: 1,
      applyRSB: 1,
      referenceGlyph: "",
    };

    // Metrics-keyed sides have two writers; by default keyed sides are left alone.
    this.mayReplaceMetricsKeys = false;
    this.metricsKeyHeldMessage = "";

    this.currentLSB = 0;
    this.currentRSB = 0;
    this.calculatedLSB = null;
    this.calculatedRSB = null;
    this.visualizationOpacity = 1;
    this.reverseWarningArmed = false;
    this.reverseWarningMessage = "";
    this.reverseWarningTooltip = null;
    this.debugLogging = true;
    this.algorithmEnabled = true;

    this.bulkGlyphsetId = "";
    this.bulkSubsets = Object.fromEntries(
      BULK_SUBSETS.map((subset) => [subset.key, true])
    );
    this.bulkStatus = "";
    this.bulkOpen = true;
    // Reverse over a whole source asks twice; per-user, so stored in the browser.
    this.doubleCheckReverse = readDoubleCheckReverse();
  }

  getContentElement() {
    return html.div({ class: "panel" }, []);
  }

  _buildHeader() {
    const toggle = html.createDomElement("labeled-toggle", {
      title: "Enable letterspacer",
    });
    toggle.checked = this.algorithmEnabled;
    toggle.addEventListener("change", () => this.setAlgorithmEnabled(toggle.checked));

    const settings = html.createDomElement("overflow-popover", {
      "class": "metrics-heading-icon",
      "data-tooltip": translate("sidebar.panel-settings.tooltip"),
      "data-tooltipposition": "left",
    });
    settings.setAttribute("settings-card", "");
    settings.content = this._buildSettingsCard();

    return html.div({ class: "card-heading-row" }, [
      html.span({ class: "card-heading metrics-grow" }, [
        translate("sidebar.letterspacer.title"),
      ]),
      settings,
      toggle,
    ]);
  }

  _buildSettingsCard() {
    const overrideToggle = html.createDomElement("labeled-toggle", {
      label: "override metric variables",
      title: translate("sidebar.letterspacer.may-replace-metrics-keys.tooltip"),
    });
    overrideToggle.checked = this.mayReplaceMetricsKeys;
    overrideToggle.addEventListener("change", () =>
      this._onMayReplaceMetricsKeysChange(overrideToggle.checked)
    );
    const doubleCheckToggle = html.createDomElement("labeled-toggle", {
      label: "double check on reverse",
    });
    doubleCheckToggle.checked = this.doubleCheckReverse;
    doubleCheckToggle.addEventListener("change", () => {
      this.doubleCheckReverse = doubleCheckToggle.checked;
      try {
        localStorage.setItem(DOUBLE_CHECK_REVERSE_KEY, String(this.doubleCheckReverse));
      } catch (error) {}
    });
    return html.div({ class: "settings-card" }, [
      html.div({ class: "settings-card-heading" }, ["settings"]),
      html.div({ class: "settings-card-body" }, [doubleCheckToggle, overrideToggle]),
    ]);
  }

  _buildAreaDepthOvershootFields() {
    const makeField = (key, label, scrub) => {
      const field = html.createDomElement("input-field-large", {
        value: this.params[key],
        integer: true,
      });
      field.type = scrub ? "scrub" : "number";
      field.defaultValue = LETTERSPACER_DEFAULTS[key];
      field.addEventListener("change", (event) =>
        this._onSpacingParamChange(key, event.detail.value)
      );
      return this._labeled(label, field);
    };
    return [
      makeField("area", translate("sidebar.letterspacer.area"), true),
      makeField("depth", translate("sidebar.letterspacer.depth"), true),
      makeField("overshoot", translate("sidebar.letterspacer.overshoot"), false),
    ];
  }

  async _onSpacingParamChange(key, value) {
    if (this._suppressPersist) {
      this.params[key] = value;
      return;
    }
    if (!this.algorithmEnabled) {
      return;
    }
    this.params[key] = value;
    await this.persistParam(key, value);
    this.calculatedLSB = null;
    this.calculatedRSB = null;
    this.clearVisualizationData();
    this.updateValueDisplay();
  }

  _buildReferenceField() {
    const input = html.createDomElement("ui-text-input", {});
    input.placeholder = "auto";
    input.value = this.params.referenceGlyph;
    input.addEventListener("change", () => this._onReferenceGlyphChange(input.value));
    return input;
  }

  _onReferenceGlyphChange(value) {
    if (this._suppressPersist) {
      this.params.referenceGlyph = value;
      return;
    }
    if (!this.algorithmEnabled) {
      return;
    }
    this.params.referenceGlyph = value;
    this.persistParam("referenceGlyph", value);
    this.calculatedLSB = null;
    this.calculatedRSB = null;
    this.clearVisualizationData();
    this.updateValueDisplay();
  }

  // Session state; only referenceGlyph, area, depth and overshoot persist.
  _onApplySideChange(key, checked) {
    if (this._suppressPersist) {
      this.params[key] = checked;
      return;
    }
    if (!this.algorithmEnabled) {
      return;
    }
    this.params[key] = checked;
  }

  async _onMayReplaceMetricsKeysChange(checked) {
    // Project-wide policy, stored at font level.
    this.mayReplaceMetricsKeys = checked;
    if (!this._suppressPersist) {
      await this.persistMayReplaceMetricsKeys(checked);
      await this.updateMetricsKeyHeldMessage();
      this._renderHeldMessage();
    }
  }

  _buildCalculatedTable() {
    const td = (content) => html.createDomElement("td", {}, content);
    const tr = (cells) => html.createDomElement("tr", {}, cells);
    this._currentLCell = td([""]);
    this._currentRCell = td([""]);
    this._calculatedLCell = td([""]);
    this._calculatedRCell = td([""]);
    const sideHead = (key, side) =>
      td([
        html.div({ class: "ls-side" }, [
          checkmark(!!this.params[key], "", (checked) =>
            this._onApplySideChange(key, checked)
          ),
          side,
        ]),
      ]);
    this._updateCalculatedValueCells();
    return html.createDomElement("table", { class: "static-table ls-table" }, [
      tr([td([""]), sideHead("applyLSB", "L"), sideHead("applyRSB", "R")]),
      tr([td(["Current"]), this._currentLCell, this._currentRCell]),
      tr([td(["Calculated"]), this._calculatedLCell, this._calculatedRCell]),
    ]);
  }

  _buildActionRow() {
    const button = (label, onclick) =>
      html.createDomElement("text-button", {
        label,
        size: "S",
        disabled: !this.hasCurrentMaster,
        onclick,
      });
    return html.div({ class: "ls-actions" }, [
      html.div({ class: "button-row" }, [
        button("calculate", () => this.calculateSpacing()),
        button("apply", () => this.applySpacing()),
      ]),
      button("reverse", (event) => this.reverseSpacing(event)),
    ]);
  }

  // Works on the glyphset, so it stays enabled where Calculate and Apply cannot.
  _buildBatchApply() {
    const glyphsetDropdown = html.createDomElement("multi-select-dropdown", {
      label: "glyph set",
      labelAbove: true,
      singleChoice: true,
      items: this.getBulkGlyphsetOptions().map((option) => ({
        ...option,
        checked: option.value === this.bulkGlyphsetId,
      })),
    });
    glyphsetDropdown.addEventListener("change", (event) => {
      this.bulkGlyphsetId = event.detail.checked[0] || "";
    });

    this._bulkStatusElement = html.div({ class: "field-label" }, [this.bulkStatus]);

    const content = html.div({}, [
      glyphsetDropdown,
      html.div(
        { class: "checkmark-wrap" },
        BULK_SUBSETS.map((subset) =>
          makeCheckmark(!!this.bulkSubsets[subset.key], subset.label, (checked) => {
            this.bulkSubsets[subset.key] = checked;
          })
        )
      ),
      html.div({}, [
        html.createDomElement("text-button", {
          label: "apply to set",
          size: "S",
          onclick: () => this.applySpacingToGlyphSet(),
        }),
      ]),
      this._bulkStatusElement,
    ]);

    const accordion = new Accordion();
    accordion.setAttribute("switch", "");
    accordion.items = [
      {
        label: translate("sidebar.letterspacer.bulk.title"),
        open: this.bulkOpen,
        content,
      },
    ];
    accordion.onItemOpenClose = (item, open) => {
      this.bulkOpen = open;
    };
    return accordion;
  }

  _renderHeldMessage() {
    if (this._heldMessageElement) {
      this._heldMessageElement.textContent = this.metricsKeyHeldMessage;
      this._heldMessageElement.hidden = !this.metricsKeyHeldMessage;
    }
  }

  _updateCalculatedValueCells() {
    if (this._currentLCell) {
      this._currentLCell.textContent = this.formatValue(this.currentLSB);
    }
    if (this._currentRCell) {
      this._currentRCell.textContent = this.formatValue(this.currentRSB);
    }
    if (this._calculatedLCell) {
      this._calculatedLCell.textContent = this.formatValue(this.calculatedLSB);
    }
    if (this._calculatedRCell) {
      this._calculatedRCell.textContent = this.formatValue(this.calculatedRSB);
    }
  }

  async setAlgorithmEnabled(enabled) {
    const nextValue = !!enabled;
    if (this.algorithmEnabled === nextValue) {
      return;
    }
    this.algorithmEnabled = nextValue;
    if (!this.algorithmEnabled) {
      this.calculatedLSB = null;
      this.calculatedRSB = null;
      this.clearVisualizationData();
    }
    await this.persistAlgorithmEnabled(nextValue);
    await this.refreshDesignspacePanel();
    await this.update();
  }

  async update(senderInfo) {
    if (!this.card.offsetParent) return;
    await this.fontController.ensureInitialized;

    this._suppressPersist = true;
    try {
      await this.loadAlgorithmEnabled();
      await this.loadMayReplaceMetricsKeys();
      await this.updateMetricsKeyHeldMessage();
      if (this.algorithmEnabled) {
        await this.loadPersistedParams();
        // Shows actual sidebearings; refreshed on every rebuild.
        await this.updateCurrentValues();
      }
      this.hasCurrentMaster = this.algorithmEnabled
        ? await this.hasCurrentMasterForGlyph()
        : false;

      const children = [this._buildHeader()];
      if (this.algorithmEnabled) {
        this._heldMessageElement = html.div({ class: "field-label" }, []);
        this._renderHeldMessage();
        children.push(
          html.div({ class: "card-section" }, [
            ...this._buildAreaDepthOvershootFields(),
            this._labeled("reference glyph", this._buildReferenceField()),
            html.div({ class: "field-group" }, [
              this._buildCalculatedTable(),
              this._buildActionRow(),
            ]),
            this._heldMessageElement,
          ]),
          this._buildBatchApply()
        );
      }
      this.card.classList.toggle("ls-card--off", !this.algorithmEnabled);
      this.card.replaceChildren(...children);
    } finally {
      this._suppressPersist = false;
    }

    if (this.algorithmEnabled) {
      this.updateValueDisplay();
    }
  }

  _labeled(label, control) {
    return html.div({ class: "field-group" }, [
      html.span({ class: "field-label" }, [label]),
      control,
    ]);
  }

  updateValueDisplay() {
    this._updateCalculatedValueCells();
  }

  clearVisualizationData() {
    const sceneModel =
      this.editorController.sceneController?.sceneModel ||
      this.editorController.sceneModel;
    if (sceneModel?.letterspacerVisualizationData) {
      sceneModel.letterspacerVisualizationData = null;
    }
    if (this.editorController.canvasController) {
      this.editorController.canvasController.requestUpdate();
    }
  }

  async updateCurrentValues() {
    const glyph = this.sceneController.sceneModel.getSelectedPositionedGlyph()?.glyph;
    if (!glyph) return false;

    const engine = new LetterspacerEngine(this.params, await this.getFontMetrics());
    const current = engine.currentSidebearings(glyph.flattenedPath, glyph.xAdvance);
    if (!current) return false;

    this.currentLSB = Math.round(current.lsb);
    this.currentRSB = Math.round(current.rsb);
    return true;
  }

  async applySpacing() {
    if (!this.algorithmEnabled) {
      return;
    }
    if (!(await this.hasCurrentMasterForGlyph())) {
      return;
    }
    this.visualizationOpacity = 1;
    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) return;

    const glyphName = this.getSelectedGlyphName() || positionedGlyph.glyphName;
    const varGlyph =
      await this.sceneController.sceneModel.getSelectedVariableGlyphController();
    const referenceSettings = this.getReferenceSettings(glyphName);

    // Measured before the edit (composite outlines need their components loaded; recorded edits cannot wait), per layer with its own source values.
    const measuredLayers = {};
    for (const layerName of Object.keys(
      this.sceneController.getEditingLayerFromGlyphLayers(varGlyph.glyph.layers)
    )) {
      measuredLayers[layerName] = await this.measureLayerSpacing(
        glyphName,
        varGlyph,
        layerName,
        referenceSettings
      );
    }

    let calculatedLSB = null;
    let calculatedRSB = null;
    const shifts = [];
    const editLayerName = this.sceneController.sceneSettings.editLayerName;

    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        const layerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
          glyph.layers
        );
        const replacedShared = { left: false, right: false };

        for (const [layerName, layerGlyph] of Object.entries(layerGlyphs)) {
          const measured = measuredLayers[layerName];
          if (!measured) continue;

          const { keyed, skip } = this.metricsKeySkipSides(glyph, layerGlyph);
          const applied = this.applySpacingToLayerGlyph(layerGlyph, measured, skip);
          if (applied) {
            if (calculatedLSB === null || layerName === editLayerName) {
              calculatedLSB = applied.lsb;
              calculatedRSB = applied.rsb;
            }
            if (applied.deltaX && measured.sourceLocation) {
              shifts.push({
                location: measured.sourceLocation,
                deltaX: applied.deltaX,
              });
            }
            this.replaceMetricsKeysOnLayer(
              glyph,
              layerGlyph,
              applied,
              keyed,
              replacedShared
            );
          }
        }

        // Shared keys are glyph-level: removed once.
        for (const side of ["left", "right"]) {
          if (replacedShared[side]) {
            deleteSidebearingKey(glyph, side);
          }
        }

        return "letterspacer";
      },
      undefined,
      true
    );

    await this.keepCompositesInPlace(glyphName, shifts);

    this.calculatedLSB = calculatedLSB;
    this.calculatedRSB = calculatedRSB;

    await this.updateCurrentValues();

    this.updateValueDisplay();

    if (this.editorController.sceneModel) {
      this.editorController.sceneModel.letterspacerVisualizationData =
        await this.getVisualizationData();
      if (this.editorController.canvasController) {
        this.editorController.canvasController.requestUpdate();
      }
    }

    const mappedLocation = this.sceneController.sceneSettings.fontLocationSourceMapped;
    if (mappedLocation) {
      this.sceneSettingsController.setItem(
        "fontLocationSourceMapped",
        { ...mappedLocation },
        { senderID: this }
      );
    }

    await this.refreshDesignspacePanel();
    await this.update();
  }

  // The project's glyphsets plus the font's own glyphs (default).
  getBulkGlyphsetOptions() {
    if (!this.bulkGlyphsetsController) {
      this.bulkGlyphsetSettingsController = new ObservableController({
        projectGlyphSets: readProjectGlyphSets(this.fontController),
        myGlyphSets: getMyGlyphSets(),
        projectGlyphSetSelection: [],
        myGlyphSetSelection: [],
      });
      this.bulkGlyphsetsController = new GlyphSetsController(
        this.fontController,
        this.bulkGlyphsetSettingsController
      );
    }
    const settings = this.bulkGlyphsetSettingsController.model;
    const options = [
      { value: "", label: translate("sidebar.letterspacer.bulk.this-font") },
    ];
    for (const info of Object.values({
      ...settings.projectGlyphSets,
      ...settings.myGlyphSets,
    })) {
      if (info.url === THIS_FONTS_GLYPHSET) {
        continue;
      }
      options.push({ value: info.url, label: info.name });
    }
    return options;
  }

  async getBulkGlyphNames() {
    let glyphNames;
    if (this.bulkGlyphsetId) {
      this.getBulkGlyphsetOptions();
      const entries =
        (await this.bulkGlyphsetsController.loadGlyphSet(this.bulkGlyphsetId)) || [];
      // shortcut: membership by literal glyph name, as the kerning view's glyphset filter.
      glyphNames = entries
        .map((entry) => entry.glyphName)
        .filter((glyphName) => glyphName in this.fontController.glyphMap);
    } else {
      glyphNames = Object.keys(this.fontController.glyphMap);
    }
    return glyphNames.filter((glyphName) => this.glyphIsInCheckedSubset(glyphName));
  }

  glyphIsInCheckedSubset(glyphName) {
    const subset = this.getBulkSubsetForGlyph(glyphName);
    return !!subset && !!this.bulkSubsets[subset];
  }

  // Case from the glyph name, as the automatic reference does.
  getBulkSubsetForGlyph(glyphName) {
    let glyphInfo = getGlyphInfoFromGlyphName(glyphName);
    if (!glyphInfo && glyphName.includes(".")) {
      glyphInfo = getGlyphInfoFromGlyphName(glyphName.split(".")[0]);
    }
    glyphInfo = glyphInfo || {};
    const subCategory = this.getHtSubCategory(glyphName, glyphInfo);
    switch (glyphInfo.category) {
      case "Letter":
        if (subCategory === "Smallcaps") return "smallcaps";
        if (subCategory === "Uppercase") return "uppercase";
        if (subCategory === "Lowercase") return "lowercase";
        return null;
      case "Number":
        return "numbers";
      case "Punctuation":
        return "punctuation";
      case "Symbol":
        return "symbols";
      case "Mark":
        return "marks";
      default:
        return null;
    }
  }

  // Spaces each glyph in the checked subsets at the editor's source; no undo step (stacks are per glyph).
  async applySpacingToGlyphSet() {
    if (!this.algorithmEnabled || this.fontController.readOnly) {
      return;
    }
    this.bulkStatus = translate("sidebar.letterspacer.bulk.working");
    this.updateBulkStatus();

    const glyphNames = await this.getBulkGlyphNames();
    const sourceLocation = this.sceneController.sceneSettings.fontLocationSourceMapped;

    // Measure everything before writing; composite outlines do not change while bases move.
    const font = { glyphs: {} };
    const targets = [];
    const composites = {};
    for (const glyphName of glyphNames) {
      const varGlyphController = await this.fontController.getGlyph(glyphName);
      if (!varGlyphController) {
        continue;
      }
      const sourceIndex = varGlyphController.getSourceIndex(sourceLocation);
      const layerName = varGlyphController.sources[sourceIndex]?.layerName;
      // Glyphs without a master here are skipped.
      if (!layerName || !varGlyphController.glyph.layers[layerName]) {
        continue;
      }
      const stored = getLetterspacerSection(varGlyphController.glyph)?.[
        LETTERSPACER_GLYPH_FIELDS.referenceGlyphName
      ];
      const measured = await this.measureLayerSpacing(
        glyphName,
        varGlyphController,
        layerName,
        applyManualReference(this.getAutoReferenceSettings(glyphName), stored)
      );
      if (!measured) {
        continue;
      }
      const users = await this.getCompositesUsing(glyphName);
      for (const user of users) {
        composites[user] ??= await this.fontController.getGlyph(user);
        font.glyphs[user] = composites[user].glyph;
      }
      font.glyphs[glyphName] = varGlyphController.glyph;
      targets.push({ glyphName, layerName, measured, users });
    }

    let spacedCount = 0;
    const movedComposites = new Set();
    const changes = recordChanges(font, (font) => {
      for (const target of targets) {
        const varGlyph = font.glyphs[target.glyphName];
        const layerGlyph = varGlyph.layers[target.layerName].glyph;
        const { keyed, skip } = this.metricsKeySkipSides(varGlyph, layerGlyph);
        const applied = this.applySpacingToLayerGlyph(
          layerGlyph,
          target.measured,
          skip
        );
        if (applied) {
          spacedCount++;
          const replacedShared = { left: false, right: false };
          this.replaceMetricsKeysOnLayer(
            varGlyph,
            layerGlyph,
            applied,
            keyed,
            replacedShared
          );
          for (const side of ["left", "right"]) {
            if (replacedShared[side]) {
              deleteSidebearingKey(varGlyph, side);
            }
          }
          if (applied.deltaX && target.measured.sourceLocation) {
            const shift = {
              location: target.measured.sourceLocation,
              deltaX: applied.deltaX,
            };
            for (const user of target.users) {
              for (const { layerName, deltaX } of compositeLayerShifts(
                composites[user],
                [shift]
              )) {
                const userLayerGlyph = font.glyphs[user].layers[layerName]?.glyph;
                if (
                  userLayerGlyph &&
                  compensateComponentsForBaseShift(
                    userLayerGlyph,
                    target.glyphName,
                    deltaX
                  )
                ) {
                  movedComposites.add(user);
                }
              }
            }
          }
        }
      }
    });

    if (changes.hasChange) {
      await this.fontController.editFinal(
        changes.change,
        changes.rollbackChange,
        "letterspacer: apply to glyph set",
        true
      );
      for (const target of targets) {
        await this.fontController.glyphChanged(target.glyphName, { senderID: this });
      }
      for (const user of movedComposites) {
        await this.fontController.glyphChanged(user, { senderID: this });
      }
    }

    this.bulkStatus = `${spacedCount} / ${glyphNames.length} spaced`;
    this.updateBulkStatus();
    await this.update();
  }

  updateBulkStatus() {
    if (this._bulkStatusElement) {
      this._bulkStatusElement.textContent = this.bulkStatus;
    }
  }

  // Says which keyed side was skipped and why.
  async updateMetricsKeyHeldMessage() {
    this.metricsKeyHeldMessage = "";
    if (this.mayReplaceMetricsKeys) {
      return;
    }
    const varGlyph =
      await this.sceneController.sceneModel.getSelectedVariableGlyphController();
    if (!varGlyph) {
      return;
    }
    const layerName = this.sceneController.sceneSettings.editLayerName;
    const layerGlyph = varGlyph.glyph.layers[layerName]?.glyph;
    const held = {
      left:
        !!this.params.applyLSB &&
        !!getEffectiveMetricsKey(varGlyph.glyph, layerGlyph, "left"),
      right:
        !!this.params.applyRSB &&
        !!getEffectiveMetricsKey(varGlyph.glyph, layerGlyph, "right"),
    };
    if (held.left && held.right) {
      this.metricsKeyHeldMessage = translate(
        "sidebar.letterspacer.metrics-key-held.both"
      );
    } else if (held.left) {
      this.metricsKeyHeldMessage = translate(
        "sidebar.letterspacer.metrics-key-held.left"
      );
    } else if (held.right) {
      this.metricsKeyHeldMessage = translate(
        "sidebar.letterspacer.metrics-key-held.right"
      );
    }
  }

  // Keyed sides: the key wins by default; with replacement allowed the key is deleted after.
  metricsKeySkipSides(glyph, layerGlyph) {
    const keyed = {
      left: !!getEffectiveMetricsKey(glyph, layerGlyph, "left"),
      right: !!getEffectiveMetricsKey(glyph, layerGlyph, "right"),
    };
    if (this.mayReplaceMetricsKeys) {
      return { keyed, skip: { left: false, right: false } };
    }
    return { keyed, skip: { left: keyed.left, right: keyed.right } };
  }

  // Deletes overwritten keys at the governing level; shared keys are dropped once by the caller.
  replaceMetricsKeysOnLayer(glyph, layerGlyph, wrote, keyed, replacedShared) {
    if (!this.mayReplaceMetricsKeys) {
      return;
    }
    for (const side of ["left", "right"]) {
      if (!wrote[side === "left" ? "wroteLeft" : "wroteRight"] || !keyed[side]) {
        continue;
      }
      const effective = getEffectiveMetricsKey(glyph, layerGlyph, side);
      if (effective?.level === "source") {
        deleteSidebearingKey(layerGlyph, side);
      } else if (effective) {
        replacedShared[side] = true;
      }
    }
  }

  applySpacingToLayerGlyph(
    layerGlyph,
    measured,
    skipSides = { left: false, right: false }
  ) {
    const writeLeft = !!this.params.applyLSB && !skipSides.left;
    const writeRight = !!this.params.applyRSB && !skipSides.right;
    const { deltaX, xAdvance } = planSpacingWrite({
      xMin: measured.xMin,
      xMax: measured.xMax,
      xAdvance: layerGlyph.xAdvance,
      lsb: measured.lsb,
      rsb: measured.rsb,
      writeLeft,
      writeRight,
    });

    translateGlyphOutline(layerGlyph, deltaX);
    if (xAdvance !== layerGlyph.xAdvance) {
      layerGlyph.xAdvance = xAdvance;
    }

    return {
      lsb: measured.lsb,
      rsb: measured.rsb,
      wroteLeft: writeLeft,
      wroteRight: writeRight,
      deltaX,
    };
  }

  async getCompositesUsing(glyphName) {
    const users = await this.fontController.findGlyphsThatUseGlyph(glyphName);
    return users.filter((user) => user !== glyphName);
  }

  async keepCompositesInPlace(glyphName, shifts) {
    if (!shifts.length) {
      return;
    }
    for (const user of await this.getCompositesUsing(glyphName)) {
      const varUser = await this.fontController.getGlyph(user);
      const layerShifts = varUser ? compositeLayerShifts(varUser, shifts) : [];
      if (!layerShifts.length) {
        continue;
      }
      // Keeps locked glyphs looking the same.
      await this.sceneController.editNamedGlyphAndRecordChanges(
        user,
        (glyph) => {
          for (const { layerName, deltaX } of layerShifts) {
            const layerGlyph = glyph.layers[layerName]?.glyph;
            if (layerGlyph) {
              compensateComponentsForBaseShift(layerGlyph, glyphName, deltaX);
            }
          }
          return "letterspacer: keep composite in place";
        },
        this,
        false,
        true
      );
    }
  }

  async loadPersistedParams() {
    await this.ensureLetterspacerSchema();
    const sourceId = this.getCurrentSourceIdentifier();
    const activeSourceIds = await this.getCurrentGlyphSourceIdentifiers();
    const effectiveSourceId = this.getEffectiveSourceIdentifier(
      sourceId,
      activeSourceIds
    );
    if (effectiveSourceId && this.fontController.sources[effectiveSourceId]) {
      const values = getSourceLetterspacerValues(
        this.fontController.sources[effectiveSourceId]
      );
      this.params.area = coerceNumber(
        values.area,
        this.params.area ?? LETTERSPACER_DEFAULTS.area
      );
      this.params.depth = coerceNumber(
        values.depth,
        this.params.depth ?? LETTERSPACER_DEFAULTS.depth
      );
      this.params.overshoot = coerceNumber(
        values.overshoot,
        this.params.overshoot ?? LETTERSPACER_DEFAULTS.overshoot
      );
    } else {
      this.params.overshoot = this.params.overshoot ?? LETTERSPACER_DEFAULTS.overshoot;
    }

    const referenceValue = await this.getGlyphReferenceValue();
    this.params.referenceGlyph =
      typeof referenceValue === "string"
        ? referenceValue
        : LETTERSPACER_DEFAULTS.referenceGlyph;
  }

  async loadAlgorithmEnabled() {
    const value = getLetterspacerSection(this.fontController)?.[
      LETTERSPACER_FONT_FIELDS.enabled
    ];
    if (value === undefined || value === null) {
      return;
    }
    this.algorithmEnabled = !!value;
  }

  async persistAlgorithmEnabled(enabled) {
    if (this.fontController.readOnly) {
      return;
    }
    const nextValue = !!enabled;
    const root = { customData: this.fontController.customData || {} };
    const changes = recordChanges(root, (root) => {
      setFontLetterspacerEnabled(root, nextValue);
    });
    if (changes.hasChange) {
      await this.fontController.postChange(
        changes.change,
        changes.rollbackChange,
        "edit letterspacer enabled",
        this
      );
    }
  }

  async loadMayReplaceMetricsKeys() {
    const value = getLetterspacerSection(this.fontController)?.[
      LETTERSPACER_FONT_FIELDS.mayReplaceMetricsKeys
    ];
    this.mayReplaceMetricsKeys = !!value;
  }

  async persistMayReplaceMetricsKeys(value) {
    if (this.fontController.readOnly) {
      return;
    }
    const nextValue = !!value;
    const root = { customData: this.fontController.customData || {} };
    const changes = recordChanges(root, (root) => {
      setFontMayReplaceMetricsKeys(root, nextValue);
    });
    if (changes.hasChange) {
      await this.fontController.postChange(
        changes.change,
        changes.rollbackChange,
        "edit letterspacer metrics-key policy",
        this
      );
    }
  }

  getCurrentSourceIdentifier() {
    const mappedLocation =
      this.sceneController.sceneSettings.fontLocationSourceMapped || {};
    const sourceLocation = this.sceneController.sceneSettings.fontLocationSource || {};
    const hasMappedKeys = Object.keys(mappedLocation).length > 0;
    const location = hasMappedKeys ? mappedLocation : sourceLocation;
    return (
      this.fontController.fontSourcesInstancer?.getSourceIdentifierForLocation(
        location
      ) || this.fontController.defaultSourceIdentifier
    );
  }

  async getCurrentGlyphSourceIdentifiers() {
    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    let varGlyph = positionedGlyph?.varGlyph;
    if (!varGlyph) {
      varGlyph =
        await this.sceneController.sceneModel.getSelectedVariableGlyphController();
    }
    if (!varGlyph?.sources) {
      return [];
    }
    const ids = new Set();
    for (const source of varGlyph.sources) {
      const id = source.locationBase || source.layerName;
      if (id && this.fontController.sources?.[id]) {
        ids.add(id);
      }
    }
    return [...ids];
  }

  getEffectiveSourceIdentifier(sourceId, activeSourceIds) {
    if (!sourceId) {
      return sourceId;
    }
    if (!activeSourceIds?.length || activeSourceIds.includes(sourceId)) {
      return sourceId;
    }
    return this.getNearestSourceIdentifier(sourceId, activeSourceIds) || sourceId;
  }

  getSourceLocationForId(sourceId) {
    const source = this.fontController.sources[sourceId];
    if (!source)
      return this.fontController.fontSourcesInstancer?.defaultSourceLocation || {};
    const base = this.fontController.fontSourcesInstancer?.defaultSourceLocation || {};
    return { ...base, ...source.location };
  }

  getLetterspacerValuesForSource(sourceId) {
    const source = this.fontController.sources[sourceId];
    return getSourceLetterspacerValues(source);
  }

  getNearestSourceIdentifier(targetId, candidateIds) {
    if (!candidateIds.length) return undefined;
    const axes = this.fontController.fontAxesSourceSpace || [];
    const targetLoc = this.getSourceLocationForId(targetId);
    const defaultId = this.fontController.defaultSourceIdentifier;
    let bestId = undefined;
    let bestDist = Infinity;
    for (const id of candidateIds) {
      if (id === targetId) continue;
      const loc = this.getSourceLocationForId(id);
      let sum = 0;
      for (const axis of axes) {
        const a = targetLoc[axis.name] ?? axis.defaultValue ?? 0;
        const b = loc[axis.name] ?? axis.defaultValue ?? 0;
        const d = a - b;
        sum += d * d;
      }
      const dist = Math.sqrt(sum);
      if (
        dist < bestDist - 1e-9 ||
        (Math.abs(dist - bestDist) < 1e-9 && id === defaultId)
      ) {
        bestDist = dist;
        bestId = id;
      }
    }
    if (!bestId && candidateIds.includes(defaultId)) {
      bestId = defaultId;
    }
    return bestId ?? candidateIds[0];
  }

  getMissingLetterspacerValues(sourceIds) {
    const sources = this.fontController.sources || {};
    const idsToCheck =
      Array.isArray(sourceIds) && sourceIds.length
        ? sourceIds.filter((id) => sources[id])
        : Object.keys(sources);
    const hasKeys = (source) => hasCompleteSourceLetterspacerValues(source);
    const candidateIds = idsToCheck.filter((id) => hasKeys(sources[id]));
    const missing = {};
    for (const id of idsToCheck) {
      const source = sources[id];
      if (hasKeys(source)) {
        continue;
      }
      const nearestId = this.getNearestSourceIdentifier(id, candidateIds);
      const values = nearestId
        ? this.getLetterspacerValuesForSource(nearestId)
        : { ...LETTERSPACER_DEFAULTS };
      missing[id] = values;
    }
    return missing;
  }

  async ensureLetterspacerSchema() {
    if (this.fontController.readOnly || this._ensuringSchema) {
      return;
    }
    const activeSourceIds = await this.getCurrentGlyphSourceIdentifiers();
    if (!activeSourceIds.length) {
      return;
    }
    const missing = this.getMissingLetterspacerValues(activeSourceIds);
    const missingIds = Object.keys(missing);
    if (!missingIds.length) {
      return;
    }
    this._ensuringSchema = true;
    try {
      const root = { sources: this.fontController.sources };
      const changes = recordChanges(root, (root) => {
        for (const id of missingIds) {
          const source = root.sources[id];
          if (!source) {
            continue;
          }
          setSourceLetterspacerValues(source, {
            area: missing[id].area,
            depth: missing[id].depth,
            overshoot: missing[id].overshoot,
          });
        }
      });
      if (changes.hasChange) {
        await this.fontController.postChange(
          changes.change,
          changes.rollbackChange,
          "init letterspacer schema",
          this
        );
      }
    } finally {
      this._ensuringSchema = false;
    }
  }

  async persistParam(key, value) {
    if (key === "referenceGlyph") {
      await this.persistGlyphReference(value);
      return;
    }
    if (key === "area" || key === "depth" || key === "overshoot") {
      const sourceId = this.getCurrentSourceIdentifier();
      const activeSourceIds = await this.getCurrentGlyphSourceIdentifiers();
      const effectiveSourceId = this.getEffectiveSourceIdentifier(
        sourceId,
        activeSourceIds
      );
      if (!effectiveSourceId || !this.fontController.sources[effectiveSourceId]) {
        return;
      }
      const targetSourceIds = activeSourceIds.length
        ? activeSourceIds
        : [effectiveSourceId];
      const valueToStore = coerceNumber(value, 0);

      const missing = this.getMissingLetterspacerValues(targetSourceIds);
      const root = { sources: this.fontController.sources };
      const changes = recordChanges(root, (root) => {
        for (const id of targetSourceIds) {
          const source = root.sources[id];
          if (!source) {
            continue;
          }
          // Only the edited key changes; `missing` fills apply only to sources without values.
          const existing = getSourceLetterspacerValues(source);
          const nextValues = {
            area: missing[id]?.area ?? existing.area,
            depth: missing[id]?.depth ?? existing.depth,
            overshoot: missing[id]?.overshoot ?? existing.overshoot,
          };
          if (id === effectiveSourceId) {
            nextValues[key] = valueToStore;
          }
          setSourceLetterspacerValues(source, nextValues);
        }
      });
      if (changes.hasChange) {
        await this.fontController.postChange(
          changes.change,
          changes.rollbackChange,
          `edit letterspacer ${key}`,
          this
        );
      }
    }
  }

  async getGlyphReferenceValue() {
    const varGlyph = await this.getSelectedVarGlyph();
    return getLetterspacerSection(varGlyph?.glyph)?.[
      LETTERSPACER_GLYPH_FIELDS.referenceGlyphName
    ];
  }

  async persistGlyphReference(value) {
    const glyphName =
      this.getSelectedGlyphName() ||
      this.sceneController.sceneModel?.getSelectedPositionedGlyph?.()?.glyphName;
    if (!glyphName) {
      return;
    }
    const nextValue = String(value ?? "");
    await this.sceneController.editNamedGlyphAndRecordChanges(glyphName, (glyph) => {
      const existing =
        getLetterspacerSection(glyph)?.[LETTERSPACER_GLYPH_FIELDS.referenceGlyphName];
      if (existing === nextValue) {
        return "edit letterspacer reference";
      }
      setGlyphLetterspacerReference(glyph, nextValue);
      return "edit letterspacer reference";
    });
  }

  async getSelectedVarGlyph() {
    const positionedGlyph =
      this.sceneController.sceneModel?.getSelectedPositionedGlyph?.();
    if (positionedGlyph?.varGlyph) {
      return positionedGlyph.varGlyph;
    }
    if (this.sceneController.sceneModel?.getSelectedVariableGlyphController) {
      return await this.sceneController.sceneModel.getSelectedVariableGlyphController();
    }
    return null;
  }

  async reverseSpacing(event) {
    // currentTarget is gone after the awaits.
    const button = event?.currentTarget;
    if (!this.algorithmEnabled) {
      return;
    }
    if (!(await this.hasCurrentMasterForGlyph())) {
      return;
    }
    const guardInfo = await this.getReverseGuardInfo();
    if (guardInfo.shouldGuard && this.doubleCheckReverse && !this.reverseWarningArmed) {
      this.reverseWarningArmed = true;
      this.reverseWarningMessage = guardInfo.message;
      this.showReverseWarningTooltip(button, guardInfo.message);
      disarmOnClickAway(button, () => this.disarmReverse());
      return;
    }
    this.disarmReverse();

    const measured = await this.measureSelectedGlyph();
    if (!measured) return;

    const { engine, path, refBounds, referenceSettings, glyph } = measured;
    const area = engine.areaFromCurrentSpacing(
      path,
      glyph.xAdvance,
      refBounds.minY,
      refBounds.maxY,
      referenceSettings.factor
    );
    if (area === null) return;

    this.params.area = Math.max(50, Math.min(2000, Math.round(area)));
    await this.persistParam("area", this.params.area);

    const remeasured = await this.measureSelectedGlyph();
    if (remeasured?.result.lsb != null && remeasured.result.rsb != null) {
      this.calculatedLSB = remeasured.result.lsb;
      this.calculatedRSB = remeasured.result.rsb;
    }

    await this.update();
    this.updateValueDisplay();

    if (this.editorController.sceneController?.sceneModel) {
      this.editorController.sceneModel.letterspacerVisualizationData =
        await this.getVisualizationData();
    }
    if (this.editorController.canvasController) {
      this.editorController.canvasController.requestUpdate();
    }
  }

  async getFontMetrics(
    location = this.sceneController.sceneSettings.fontLocationSourceMapped
  ) {
    const fontSource =
      this.fontController.fontSourcesInstancer?.fontSourceAtLocation?.(location);
    const lineMetrics = fontSource?.lineMetricsHorizontalLayout || {};

    return {
      upm: this.fontController.unitsPerEm,
      xHeight: lineMetrics.xHeight?.value || this.fontController.unitsPerEm * 0.5,
      italicAngle: fontSource?.italicAngle || 0,
    };
  }

  getSelectedGlyphName() {
    return (
      this.sceneController.sceneModel?.getSelectedGlyphName?.() ??
      this.sceneController.sceneSettings?.selectedGlyphName
    );
  }

  getReferenceSettings(glyphName) {
    return applyManualReference(
      this.getAutoReferenceSettings(glyphName),
      this.params.referenceGlyph
    );
  }

  getAutoReferenceSettings(glyphName) {
    if (!glyphName) {
      return { referenceGlyph: "", factor: 1 };
    }
    let glyphInfo = getGlyphInfoFromGlyphName(glyphName);
    if (!glyphInfo && glyphName.includes(".")) {
      const baseName = glyphName.split(".")[0];
      glyphInfo = getGlyphInfoFromGlyphName(baseName);
    }
    glyphInfo = glyphInfo || {};
    const category = glyphInfo.category;
    const script = glyphInfo.script;
    const subCategory = this.getHtSubCategory(glyphName, glyphInfo);

    let match = null;
    for (const rule of HT_REFERENCE_RULES) {
      if (
        !matchesRuleField(rule.script, script) ||
        !matchesRuleField(rule.category, category) ||
        !matchesRuleField(rule.subCategory, subCategory)
      ) {
        continue;
      }

      if (!match) {
        match = rule;
        continue;
      }

      if (rule.filter && rule.filter !== "*" && glyphName.includes(rule.filter)) {
        match = rule;
      }
    }

    if (!match) {
      return { referenceGlyph: glyphName, factor: 1 };
    }

    const referenceGlyph = match.reference === "*" ? glyphName : match.reference;
    return {
      referenceGlyph: referenceGlyph || glyphName,
      factor: Number(match.factor) || 1,
    };
  }

  getHtSubCategory(glyphName, glyphInfo) {
    const suffixes =
      glyphName
        ?.split(".")
        .slice(1)
        .map((item) => item.toLowerCase()) || [];
    if (
      suffixes.includes("sc") ||
      suffixes.includes("smcp") ||
      suffixes.includes("c2sc")
    ) {
      return "Smallcaps";
    }

    if (glyphInfo?.subCategory) {
      return glyphInfo.subCategory;
    }

    const caseValue = glyphInfo?.case;
    if (!caseValue) {
      return undefined;
    }

    const normalized = String(caseValue).toLowerCase();
    if (normalized === "upper") return "Uppercase";
    if (normalized === "lower") return "Lowercase";
    if (normalized === "smallcaps") return "Smallcaps";

    return undefined;
  }

  // Zone: the reference glyph here (or this glyph where the reference has none), plus overshoot.
  async getReferenceBounds(referenceGlyph, glyphName, location, ownBounds, overshoot) {
    let bounds = ownBounds;
    if (referenceGlyph && referenceGlyph !== glyphName) {
      const reference = await this.fontController.getGlyphInstance(
        referenceGlyph,
        location
      );
      bounds = reference?.bounds || ownBounds;
    }
    return { minY: bounds.yMin - overshoot, maxY: bounds.yMax + overshoot };
  }

  async computeGlyphSpacing(
    glyphName,
    glyphController,
    location,
    params,
    fontMetrics,
    referenceSettings
  ) {
    const path = glyphController.flattenedPath;
    const ownBounds = path.getBounds?.() || path.getControlBounds?.();
    if (!ownBounds) {
      return null;
    }
    const refBounds = await this.getReferenceBounds(
      referenceSettings.referenceGlyph,
      glyphName,
      location,
      ownBounds,
      (fontMetrics.xHeight * params.overshoot) / 100
    );
    const engine = new LetterspacerEngine(params, fontMetrics);
    const result = engine.computeSpacing(
      path,
      refBounds.minY,
      refBounds.maxY,
      referenceSettings.factor
    );
    return {
      engine,
      result,
      path,
      refBounds,
      referenceSettings,
      glyph: glyphController,
    };
  }

  async measureSelectedGlyph() {
    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) {
      return null;
    }
    const glyphName = this.getSelectedGlyphName() || positionedGlyph.glyphName;
    const location = this.sceneController.sceneSettings.fontLocationSourceMapped;
    return await this.computeGlyphSpacing(
      glyphName,
      positionedGlyph.glyph,
      location,
      this.params,
      await this.getFontMetrics(location),
      this.getReferenceSettings(glyphName)
    );
  }

  async measureLayerSpacing(glyphName, varGlyph, layerName, referenceSettings) {
    let sourceIndex = varGlyph.sources.findIndex(
      (source) => source.layerName === layerName
    );
    const isSourceLayer = sourceIndex >= 0;
    if (!isSourceLayer) {
      sourceIndex = varGlyph.getSourceIndex(
        this.sceneController.sceneSettings.fontLocationSourceMapped
      );
    }
    const source = varGlyph.sources[sourceIndex];
    if (!source) {
      return null;
    }
    const controller = await this.fontController.getLayerGlyphController(
      glyphName,
      layerName,
      sourceIndex
    );
    if (!controller) {
      return null;
    }
    const location = fontLocationOfSource(this.fontController, varGlyph, source);
    const measured = await this.computeGlyphSpacing(
      glyphName,
      controller,
      location,
      this.getSpacingValuesForGlyphSource(source, location),
      await this.getFontMetrics(location),
      referenceSettings
    );
    if (!measured || measured.result.lsb === null || measured.result.rsb === null) {
      return null;
    }
    const { xMin, xMax } = measured.engine.uprightBounds(measured.path);
    return {
      lsb: measured.result.lsb,
      rsb: measured.result.rsb,
      xMin,
      xMax,
      sourceLocation: isSourceLayer ? location : null,
    };
  }

  getSpacingValuesForGlyphSource(source, location) {
    const sourceId =
      source.locationBase ||
      this.fontController.fontSourcesInstancer?.getSourceIdentifierForLocation(
        location
      );
    const fontSource = this.fontController.sources?.[sourceId];
    return fontSource ? getSourceLetterspacerValues(fontSource) : this.params;
  }

  async toggle(on, focus) {
    // Selection changes come through the scene settings controller.
    if (on) {
      this.update();
      this.sceneSettingsController.addKeyListener(
        ["selection"],
        this.handleSelectionChangeBound
      );
    } else {
      this.sceneSettingsController.removeKeyListener(
        ["selection"],
        this.handleSelectionChangeBound
      );
    }
  }

  async handleSelectionChange() {
    this.clearVisualizationData();
  }

  async refreshPersistedParams() {
    if (!this.card.offsetParent) {
      return;
    }
    await this.update();
  }

  async clearVisualization() {
    if (!this.algorithmEnabled) {
      this.clearVisualizationData();
      return;
    }
    this.visualizationOpacity = 0.2;
    const sceneModel = this.editorController.sceneController?.sceneModel;
    if (sceneModel?.letterspacerVisualizationData) {
      sceneModel.letterspacerVisualizationData = {
        ...sceneModel.letterspacerVisualizationData,
        opacity: this.visualizationOpacity,
      };
    }
    if (this.editorController.canvasController) {
      this.editorController.canvasController.requestUpdate();
    }

    await this.refreshDesignspacePanel();
    await this.update();
  }

  formatValue(value) {
    if (value === null || value === undefined) return "-";
    return Math.round(value);
  }

  async updateCalculatedValues({ warnOnNoRef = false } = {}) {
    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    if (!positionedGlyph) return;

    const hasBounds = await this.updateCurrentValues();
    if (!hasBounds) return;
    if (!this.algorithmEnabled) return;

    const measured = await this.measureSelectedGlyph();
    if (!measured) return;

    this.calculatedLSB = measured.result.lsb;
    this.calculatedRSB = measured.result.rsb;
  }

  async calculateSpacing() {
    if (!this.algorithmEnabled) {
      return;
    }
    if (!(await this.hasCurrentMasterForGlyph())) {
      return;
    }
    this.visualizationOpacity = 1;
    await this.updateCalculatedValues({ warnOnNoRef: true });
    this.updateValueDisplay();
    await this.update();

    if (this.editorController.sceneController?.sceneModel) {
      this.editorController.sceneController.sceneModel.letterspacerVisualizationData =
        await this.getVisualizationData();
    }
    if (this.editorController.canvasController) {
      this.editorController.canvasController.requestUpdate();
    }
  }

  getEngine() {
    return this.engine;
  }

  async getVisualizationData() {
    if (!this.algorithmEnabled) {
      return null;
    }
    const measured = await this.measureSelectedGlyph();
    if (!measured || measured.result.lsb === null) {
      return null;
    }
    const { engine, refBounds } = measured;

    // The engine measures deslanted; this draws on the glyph.
    const onGlyph = (points) =>
      points.map((p) => ({ x: engine.slantX(p.x, p.y), y: p.y }));

    const result = {
      opacity: this.visualizationOpacity ?? 1,
      scanLines: engine.scanLines,
      leftPolygon: onGlyph(engine.leftPolygon),
      rightPolygon: onGlyph(engine.rightPolygon),
      leftSBPolygon: onGlyph(engine.leftSBPolygon),
      rightSBPolygon: onGlyph(engine.rightSBPolygon),
      leftSBLine: engine.leftSBLine,
      rightSBLine: engine.rightSBLine,
      lsb: engine.lsb,
      rsb: engine.rsb,
      leftExtreme: engine.leftExtreme,
      rightExtreme: engine.rightExtreme,
      leftDepthLimit: engine.leftDepthLimit,
      rightDepthLimit: engine.rightDepthLimit,
      leftMarginsProcessed: onGlyph(engine.leftMarginsProcessed),
      rightMarginsProcessed: onGlyph(engine.rightMarginsProcessed),
      slantX: (x, y) => engine.slantX(x, y),
      params: this.params,
      referenceBounds: { minY: refBounds.minY, maxY: refBounds.maxY },
    };

    return result;
  }

  async hasCurrentMasterForGlyph() {
    const sourceId = this.getCurrentSourceIdentifier();
    if (!sourceId) {
      return false;
    }
    const activeSourceIds = await this.getCurrentGlyphSourceIdentifiers();
    return activeSourceIds.includes(sourceId);
  }

  async refreshDesignspacePanel() {
    const panel = this.editorController.getSidebarPanel?.("designspace-navigation");
    if (panel?.refreshSourcesAndStatus) {
      await panel.refreshSourcesAndStatus();
    }
  }

  async getReverseGuardInfo() {
    const sourceId = this.getCurrentSourceIdentifier();
    const activeSourceIds = await this.getCurrentGlyphSourceIdentifiers();
    const effectiveSourceId = this.getEffectiveSourceIdentifier(
      sourceId,
      activeSourceIds
    );
    if (!effectiveSourceId) {
      return { shouldGuard: false, message: "" };
    }
    const values = this.getLetterspacerValuesForSource(effectiveSourceId);
    if (values.area === LETTERSPACER_DEFAULTS.area) {
      return { shouldGuard: false, message: "" };
    }
    const message =
      "Will apply reverse value across the whole source. Press again to continue.";
    return { shouldGuard: true, message };
  }

  showReverseWarningTooltip(anchor, message) {
    if (!anchor || !message) {
      return;
    }
    this.hideReverseWarningTooltip();
    this.reverseWarningTooltip = showArmedTooltip(anchor, message);
  }

  disarmReverse() {
    this.reverseWarningArmed = false;
    this.reverseWarningMessage = "";
    this.hideReverseWarningTooltip();
  }

  hideReverseWarningTooltip() {
    if (this.reverseWarningTooltip) {
      this.reverseWarningTooltip();
      this.reverseWarningTooltip = null;
    }
  }
}

customElements.define("panel-letterspacer", LetterspacerPanel);

const LETTERSPACER_CARD_STYLES = `
  .panel {
    height: auto;
  }

  .metrics-heading-icon {
    width: 16px;
    height: 16px;
  }

  .card.ls-card--off {
    padding-bottom: 12px;
  }

  .metrics-grow {
    flex: 1 1 auto;
  }

  .ls-table {
    table-layout: fixed;
  }

  .ls-table td:first-child {
    color: var(--text-base-basic-3);
  }

  .ls-side {
    display: flex;
    align-items: center;
    gap: 6px;
    font: var(--ui-text-label-xs);
    letter-spacing: var(--ui-tracking);
    font-feature-settings: "case" 1;
    color: var(--text-base-basic-3);
  }

  .ls-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }

`;
