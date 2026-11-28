import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import {
  applyGridPreset,
  captureGridPreset,
  SECONDARY_GRID_MULTIPLIERS,
} from "@fontra/core/coarse-grid-presets.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { MAX_TIP_CUT_ANGLE } from "@fontra/core/serif-geometry.js";
import {
  DEFAULT_SERIF_PRESET,
  DEFAULT_RIBBON_WIDTH,
  RIBBON_SOURCE_DEFAULT_FALLBACKS,
  RIBBON_SOURCE_DEFAULT_KEYS,
  getRibbonData,
  getRibbonGlyphCase,
  getRibbonPointWidth,
  getSourceRibbonDefaultsValue,
  getTerminalPresetFields,
  getTerminalPresetSourceKey,
  normalizeTerminalPreset,
  setRibbonPointTotalWidth,
  setSourceRibbonDefaultsValues,
} from "@fontra/core/ribbon-model.js";
import {
  actionsCell,
  editableCell,
  rowAction,
  selectCell,
  tableCell,
  tableRow,
} from "@fontra/web-components/data-table.js";
import "@fontra/web-components/labeled-toggle.js";
import "@fontra/web-components/text-button.js";
import "@fontra/web-components/multi-select-dropdown.js";
import { linkedPair } from "@fontra/web-components/chain-link.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/segmented-control.js";
import { disarmOnClickAway } from "@fontra/web-components/armed-tooltip.js";
import { dialog, dialogSetup } from "@fontra/web-components/modal-dialog.js";
import {
  CAP_ANGLE_MAX,
  CAP_ANGLE_MIN,
  CAP_BALL_EASING_MAX,
  CAP_BALL_EASE_CURVATURE_MAX,
  CAP_BALL_MAX,
  CAP_BALL_MIN,
  CAP_RADIUS_POSITIONS,
  CAP_SHAPE_MAX,
  CAP_SHAPE_MIN,
  SERIF_FIELD_GROUPS,
  SERIF_PERCENT_FIELD_BOUNDS,
  TERMINAL_FIELD_FALLBACKS,
  capRadiusIndexFromRatio,
  capRadiusRatioFromIndex,
} from "./panel-ribbon-parameters.js";
import Panel from "./panel.js";
import { editRibbon } from "./ribbon-editing.js";
import {
  setPanelContourSingleSided,
  setPanelPointWidthPreset,
  setPanelTerminalPreset,
} from "./ribbon-panel-edits.js";
import {
  captureSelectionTerminalPreset,
  captureSelectionWidthPreset,
  collectRibbonPanelSelection,
  collectWidthEditPoints,
  summarizeRibbonContourSelection,
} from "./ribbon-panel-model.js";

// Terminal kinds with fields, in kind-picker order; Flat has none.
const TERMINAL_PRESET_KINDS = ["sharp", "round", "drop", "serif"];

const PRESETS_STYLES = `
  .preset-section > .button-row {
    margin-top: -4px;
  }

  .preset-heading-row > .control-group > .button-row {
    padding-right: 8px;
  }
`;

// Ribbon presets tab: master-wide width, terminal and grid presets. Generator settings are in the Settings tab.
const NAME_COLUMN = { size: "draggable", width: 80 };
const NUMBER_COLUMN = { size: "hug", fitText: "0000", fitField: true };
const ACTIONS_COLUMN = { label: "", size: "hug" };

function longest(texts) {
  return texts.reduce((a, b) => (b.length > a.length ? b : a), "");
}

function textKey(label, onClick) {
  return html.createDomElement("text-button", { label, size: "S", onclick: onClick });
}

export default class PresetsPanel extends Panel {
  static identifier = "presets";
  static iconPath = "doc";
  static tabLabel = "presets";

  constructor(editorController) {
    super(editorController);
    this._customDeleteConfirm = null;
    this._appendStyle(PRESETS_STYLES);
    const presetTable = (columns, storageKey, columnWidthsKey = null) => {
      const table = html.createDomElement("data-table");
      table.look = "select";
      table.columns = columns;
      if (columnWidthsKey) {
        table.columnWidthsStorageKey = columnWidthsKey;
      }
      table.resizable = true;
      table.minHeight = 48;
      table.style.setProperty("--data-table-height", "110px");
      table.heightStorageKey = storageKey;
      return table;
    };
    const presetSection = (title, filters, table, buttons) =>
      html.div({ class: "card-section preset-section" }, [
        html.div({ class: "preset-heading-row control-row" }, [
          html.div({ class: "card-subheading" }, [title]),
          filters,
        ]),
        table,
        html.div({ class: "button-row" }, buttons),
      ]);

    this.widthPresetTable = presetTable(
      [
        { label: translate("sidebar.presets.column.name"), ...NAME_COLUMN },
        {
          label: translate("sidebar.presets.column.width"),
          ...NUMBER_COLUMN,
        },
        {
          label: translate("sidebar.presets.column.side"),
          size: "hug",
          fitText: longest(
            ["both", "left", "right"].map((side) =>
              translate(`sidebar.presets.side.${side}`)
            )
          ),
          fitField: "select",
        },
        ACTIONS_COLUMN,
      ],
      "fontra-ribbon-width-presets-height",
      "fontra-ribbon-width-presets-column-widths"
    );
    this._widthPresetFilter = { master: null, case: null };
    this.widthPresetFilters = this._makePresetFilterBar(this._widthPresetFilter, () =>
      this._renderWidthPresetRows()
    );
    this.widthPresetFromSelectionButton = textKey("From selection", () => {
      const captured = this._captureSelectionWidthPreset();
      if (captured) {
        this._addWidthPreset(captured);
      }
    });
    this.widthPresetsSection = presetSection(
      translate("sidebar.presets.width-presets"),
      this.widthPresetFilters.element,
      this.widthPresetTable,
      [
        textKey("New preset", () => this._addWidthPreset(null)),
        this.widthPresetFromSelectionButton,
      ]
    );
    this.terminalPresetTable = presetTable(
      [
        { label: translate("sidebar.presets.column.type"), size: "hug" },
        { label: translate("sidebar.presets.column.name"), ...NAME_COLUMN },
        ACTIONS_COLUMN,
      ],
      "fontra-ribbon-terminal-presets-height",
      "fontra-ribbon-terminal-presets-column-widths"
    );
    this._terminalPresetFilter = { master: null, case: null, type: null };
    this.terminalPresetFilters = this._makePresetFilterBar(
      this._terminalPresetFilter,
      () => this._renderTerminalPresetRows()
    );
    this.terminalPresetFromSelectionButton = textKey("From selection", () => {
      const captured = this._captureSelectionTerminalPreset();
      if (captured) {
        this._addTerminalPreset(captured);
      }
    });
    this.terminalPresetsSection = presetSection(
      translate("sidebar.presets.terminal-presets"),
      this.terminalPresetFilters.element,
      this.terminalPresetTable,
      [
        textKey("New preset", () => this._addTerminalPreset(null)),
        this.terminalPresetFromSelectionButton,
      ]
    );

    this.gridPresetTable = presetTable(
      [
        { label: translate("sidebar.presets.column.name"), ...NAME_COLUMN },
        {
          label: "Base · step",
          size: "hug",
          fitText: ["0000", "0000"],
          fitField: true,
        },
        {
          label: "Secondary",
          size: "hug",
          fitText: longest(["Off", ...SECONDARY_GRID_MULTIPLIERS.map(String)]),
          fitField: "select",
        },
        ACTIONS_COLUMN,
      ],
      "fontra-grid-presets-height",
      "fontra-grid-presets-column-widths"
    );
    const gridSection = presetSection("grid", html.div(), this.gridPresetTable, [
      textKey("New preset", () => this._addGridPreset(null)),
      textKey("From current grid", () =>
        this._addGridPreset(applicationSettingsController.model)
      ),
    ]);
    applicationSettingsController.addKeyListener("coarseGridPresets", () =>
      this._renderGridPresetRows()
    );

    // The pen width is set in the canvas corner (edit-tools-ribbon.js).
    this.contentElement.appendChild(
      html.div({ class: "panel-section--flex card-column" }, [
        html.div({ class: "card" }, [
          html.div({ class: "card-heading-row" }, [
            html.div({ class: "card-heading" }, ["presets"]),
          ]),
          this.widthPresetsSection,
          this.terminalPresetsSection,
          gridSection,
        ]),
      ])
    );
    this.fontController = this.editorController.fontController;
    this.sceneController = this.editorController.sceneController;
    this.sceneSettingsController = this.editorController.sceneSettingsController;

    this.updateBound = this.update.bind(this);
    this.sceneSettingsController.addKeyListener(
      ["fontLocationSourceMapped", "selectedGlyphName"],
      this.updateBound
    );
    // Selection changes only refresh the capture button.
    this.sceneSettingsController.addKeyListener("selection", () =>
      this._refreshFromSelectionButtons()
    );
  }

  getContentElement() {
    return html.div({ class: "panel" }, []);
  }

  async toggle(on) {
    if (on) {
      await this.update();
    }
  }

  _getEffectiveSource() {
    const location =
      this.sceneController.sceneSettings.fontLocationSourceMapped ||
      this.sceneController.sceneSettings.fontLocationSource ||
      {};
    const sourceId =
      this.fontController.fontSourcesInstancer?.getSourceIdentifierForLocation(
        location
      ) || this.fontController.defaultSourceIdentifier;
    return {
      sourceId,
      source: sourceId ? this.fontController.sources?.[sourceId] : null,
    };
  }

  _sourceDefault(key) {
    const { source } = this._getEffectiveSource();
    const fallback = RIBBON_SOURCE_DEFAULT_FALLBACKS[key];
    return source ? getSourceRibbonDefaultsValue(source, key, fallback) : fallback;
  }

  // The edited master unless a caller names another; each row writes to its own master.
  async _persistSourceDefaults(values, undoLabel, targetSourceId = null) {
    if (this.fontController.readOnly) {
      return;
    }
    const sourceId = targetSourceId ?? this._getEffectiveSource().sourceId;
    if (!sourceId || !this.fontController.sources?.[sourceId]) {
      return;
    }
    const root = { sources: this.fontController.sources };
    const changes = recordChanges(root, (root) => {
      const source = root.sources[sourceId];
      if (source) {
        setSourceRibbonDefaultsValues(source, values);
      }
    });
    if (changes.hasChange) {
      await this.fontController.postChange(
        changes.change,
        changes.rollbackChange,
        undoLabel || "Change Ribbon Presets",
        this
      );
      await this._refreshDesignspacePanel();
    }
  }

  async _refreshDesignspacePanel() {
    const panel = this.editorController.getSidebarPanel?.("designspace-navigation");
    if (panel?.refreshSourcesAndStatus) {
      await panel.refreshSourcesAndStatus();
    }
  }

  _sourcePresetList(sourceId, key) {
    const source = this.fontController.sources?.[sourceId];
    const list = source ? getSourceRibbonDefaultsValue(source, key, []) : [];
    return Array.isArray(list) ? list.map((item) => ({ ...item })) : [];
  }

  async _writeWidthPresets(sourceId, next) {
    this._customDeleteConfirm = null;
    await this._persistSourceDefaults(
      { [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]: next },
      translate("sidebar.ribbon-parameters.undo.set-defaults"),
      sourceId
    );
    await this.update();
  }

  async _editWidthPreset(sourceId, index, patch) {
    const next = this._sourcePresetList(
      sourceId,
      RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS
    );
    const previous = next[index];
    if (!previous) {
      return;
    }
    next[index] = { ...previous, ...patch };
    await this._writeWidthPresets(sourceId, next);
    // Edge point widths may follow the master width (mw+offset), so changing Base offers to recalculate.
    const delta = Number(next[index].width) - Number(previous.width);
    if (
      "width" in patch &&
      previous.name === "Base" &&
      previous.side === "both" &&
      sourceId === this._getEffectiveSource().sourceId &&
      Number.isFinite(delta) &&
      delta !== 0
    ) {
      const result = await dialog(
        translate("sidebar.ribbon-parameters.recalc-edge-points.title"),
        translate(
          "sidebar.ribbon-parameters.recalc-edge-points.body",
          delta,
          previous.case
        ),
        [
          {
            title: translate("sidebar.ribbon-parameters.recalc-edge-points.keep"),
            resultValue: "keep",
            isCancelButton: true,
          },
          {
            title: translate("sidebar.ribbon-parameters.recalc-edge-points.recalc"),
            resultValue: "recalc",
            isDefaultButton: true,
          },
        ]
      );
      if (result === "recalc") {
        await this._recalculateEdgePointWidths(previous.case, delta);
      }
    }
  }

  // Edit-layer ribbon selection, as the Selection panel reads it.
  _currentRibbonPanelSelection() {
    const positionedGlyph =
      this.sceneController.sceneModel?.getSelectedPositionedGlyph?.() || null;
    if (!positionedGlyph) {
      return null;
    }
    const editLayerName =
      this.sceneSettingsController.model?.editLayerName ||
      positionedGlyph.glyph?.layerName;
    const layerGlyph =
      (editLayerName &&
        positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph) ||
      positionedGlyph.glyph;
    const ribbonData = getRibbonData(layerGlyph);
    return ribbonData
      ? collectRibbonPanelSelection({
          selection: this.sceneController.selection,
          ribbonData,
        })
      : null;
  }

  _captureSelectionWidthPreset() {
    const panelSelection = this._currentRibbonPanelSelection();
    return panelSelection ? captureSelectionWidthPreset(panelSelection) : null;
  }

  _captureSelectionTerminalPreset() {
    return captureSelectionTerminalPreset(
      this._currentRibbonPanelSelection(),
      TERMINAL_FIELD_FALLBACKS
    );
  }

  _refreshFromSelectionButtons() {
    const readOnly = !!this.fontController?.readOnly;
    if (this.widthPresetFromSelectionButton) {
      this.widthPresetFromSelectionButton.disabled =
        readOnly || !this._captureSelectionWidthPreset();
    }
    if (this.terminalPresetFromSelectionButton) {
      this.terminalPresetFromSelectionButton.disabled =
        readOnly || !this._captureSelectionTerminalPreset();
    }
  }

  async _addWidthPreset(captured) {
    const sourceId =
      this._widthPresetFilter.master ?? this._getEffectiveSource().sourceId;
    if (!sourceId) {
      return;
    }
    const glyphCase =
      this._widthPresetFilter.case ??
      getRibbonGlyphCase(this.sceneController.sceneSettings?.selectedGlyphName);
    const next = this._sourcePresetList(
      sourceId,
      RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS
    );
    const count = next.filter((preset) => preset.case === glyphCase).length;
    next.push({
      name: `${translate("sidebar.ribbon-parameters.width-preset")} ${count + 1}`,
      width: captured?.width ?? DEFAULT_RIBBON_WIDTH,
      side: captured?.side ?? "both",
      case: glyphCase,
    });
    await this._writeWidthPresets(sourceId, next);
  }

  async _deleteWidthPreset(sourceId, index, rowId) {
    if (this._customDeleteConfirm !== rowId) {
      this._armDelete(rowId, () => this._renderWidthPresetRows());
      return;
    }
    const next = this._sourcePresetList(
      sourceId,
      RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS
    );
    if (!next[index]) {
      return;
    }
    next.splice(index, 1);
    await this._writeWidthPresets(sourceId, next);
  }

  // Header filters: Current, Master, Case (All first). `state` holds master id and case (null = All).
  // Current sets both to the edited glyph's; with any filter set it clears them.
  _makePresetFilterBar(state, onChange, { withType = false } = {}) {
    const ALL = "*";
    const dropdown = (field) => {
      const element = html.createDomElement("multi-select-dropdown");
      element.singleChoice = true;
      element.style.setProperty("--multi-select-dropdown-height", "20px");
      element.addEventListener("change", (event) => {
        const [value] = [].concat(event.detail.checked);
        state[field] = value == null || value === ALL ? null : value;
        onChange();
      });
      return element;
    };
    const master = dropdown("master");
    const glyphCase = dropdown("case");
    const type = withType ? dropdown("type") : null;
    const currentFilter = () => ({
      master: this._getEffectiveSource().sourceId ?? null,
      case: getRibbonGlyphCase(this.sceneController.sceneSettings?.selectedGlyphName),
    });
    const currentToggle = html.createDomElement("labeled-toggle", {
      label: translate("sidebar.presets.filter.current"),
    });
    currentToggle.setAttribute("mirror", "");
    currentToggle.addEventListener("change", () => {
      const target = currentToggle.checked
        ? currentFilter()
        : { master: null, case: null };
      state.master = target.master;
      state.case = target.case;
      if (withType) {
        state.type = null;
      }
      onChange();
    });
    const current = html.div({ class: "button-row" }, [currentToggle]);
    // "All" shows the field name.
    const option = (value, label, picked) => ({
      value,
      label,
      checked: picked,
      showsLabel: value === ALL,
    });
    // Filters start on Current once the edited source is known.
    let seeded = false;
    const refresh = () => {
      if (!seeded) {
        const sourceId = this._getEffectiveSource()?.sourceId;
        if (sourceId) {
          seeded = true;
          state.master = sourceId;
          state.case = getRibbonGlyphCase(
            this.sceneController.sceneSettings?.selectedGlyphName
          );
        }
      }
      const target = currentFilter();
      currentToggle.checked =
        state.master === target.master && state.case === target.case && !state.type;
      const sources = Object.entries(this.fontController.sources || {});
      master.items = [
        option(ALL, translate("sidebar.presets.filter.all"), !state.master),
        ...sources.map(([id, source]) =>
          option(id, source.name || id, state.master === id)
        ),
      ];
      const pickedSource = state.master && this.fontController.sources?.[state.master];
      master.label = pickedSource
        ? pickedSource.name || state.master
        : translate("sidebar.presets.filter.master");
      glyphCase.items = [
        option(ALL, translate("sidebar.presets.filter.all"), !state.case),
        ...["uppercase", "lowercase"].map((value) =>
          option(
            value,
            translate(`sidebar.presets.case.${value}`),
            state.case === value
          )
        ),
      ];
      glyphCase.label = state.case
        ? translate(`sidebar.presets.case.${state.case}`)
        : translate("sidebar.presets.filter.case");
      if (type) {
        type.items = [
          option(ALL, translate("sidebar.presets.filter.all"), !state.type),
          ...TERMINAL_PRESET_KINDS.map((kind) =>
            option(
              kind,
              translate(`sidebar.ribbon-parameters.cap-style.${kind}`),
              state.type === kind
            )
          ),
        ];
        type.label = state.type
          ? translate(`sidebar.ribbon-parameters.cap-style.${state.type}`)
          : translate("sidebar.presets.filter.type");
      }
    };
    return {
      element: html.div({ class: "control-group" }, [
        current,
        ...(type ? [type] : []),
        master,
        glyphCase,
      ]),
      refresh,
      matches: (sourceId, presetCase, presetType) =>
        (!state.master || state.master === sourceId) &&
        (!state.case || state.case === presetCase) &&
        (!state.type || state.type === presetType),
    };
  }

  _renderWidthPresetRows() {
    this.widthPresetFilters.refresh();
    this._refreshFromSelectionButtons();
    const readOnly = !!this.fontController.readOnly;
    const captured = this._captureSelectionWidthPreset();
    const items = [];
    for (const [sourceId, source] of Object.entries(
      this.fontController.sources || {}
    )) {
      const list = this._sourcePresetList(
        sourceId,
        RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS
      );
      list.forEach((preset, index) => {
        if (this.widthPresetFilters.matches(sourceId, preset.case)) {
          items.push({
            rowId: `${sourceId}:${index}`,
            sourceId,
            source,
            preset,
            index,
          });
        }
      });
    }
    this.widthPresetTable.setRows(
      items,
      ({ rowId, sourceId, source, preset, index }) =>
        tableRow(
          rowId,
          [
            tableCell([
              editableCell({
                value: preset.name || "",
                disabled: readOnly,
                onCommit: (name) => this._editWidthPreset(sourceId, index, { name }),
              }),
            ]),
            tableCell(
              editableCell({
                type: "number",
                value: Number(preset.width) || 0,
                disabled: readOnly,
                className: "preset-width",
                onCommit: (width) => this._editWidthPreset(sourceId, index, { width }),
              }),
              { align: "right" }
            ),
            tableCell(
              selectCell({
                value: preset.side,
                disabled: readOnly,
                options: ["both", "left", "right"].map((side) => ({
                  value: side,
                  label: translate(`sidebar.presets.side.${side}`),
                })),
                onChange: (side) => this._editWidthPreset(sourceId, index, { side }),
              })
            ),
            actionsCell([
              this._presetApplyAction(readOnly, () => this._applyWidthPreset(preset)),
              this._presetUpdateAction(readOnly || !captured, () =>
                this._editWidthPreset(sourceId, index, {
                  width: captured.width,
                  side: captured.side,
                })
              ),
              this._presetDeleteAction(rowId, readOnly, () =>
                this._deleteWidthPreset(sourceId, index, rowId)
              ),
            ]),
          ],
          { title: this._presetOrigin(source, sourceId, preset) }
        ),
      { rowId: (item) => item.rowId }
    );
  }

  // Applies to selected ribbon points, like the Selection tab; nothing without a selection.
  _presetApplyAction(readOnly, onClick) {
    return rowAction({
      src: "check",
      tooltip: translate("sidebar.presets.apply.tooltip"),
      tooltipPosition: "left",
      disabled: readOnly,
      onClick,
    });
  }

  _presetUpdateAction(disabled, onClick) {
    return rowAction({
      src: "update",
      tooltip: translate("sidebar.presets.update-from-selection.tooltip"),
      tooltipPosition: "left",
      disabled,
      onClick,
    });
  }

  async _applyWidthPreset(preset) {
    const panelSelection = this._currentRibbonPanelSelection();
    const points = panelSelection ? collectWidthEditPoints(panelSelection) : [];
    if (!points.length) {
      return;
    }
    const contours = panelSelection.contours || [];
    const target =
      preset.side === "left" || preset.side === "right" ? preset.side : null;
    const current = summarizeRibbonContourSelection(contours).singleSided;
    if (contours.length && (current.mixed || (current.value ?? null) !== target)) {
      const settings = applicationSettingsController.model;
      await setPanelContourSingleSided(
        this.sceneController,
        contours,
        target,
        translate("sidebar.ribbon-parameters.undo.set-single-sided"),
        {
          keepForm: settings.ribbonSideModeKeepsForm === true,
          keepEdits: settings.ribbonSideModeKeepsEdits === true,
          presetWrite: true,
        }
      );
    }
    await setPanelPointWidthPreset(
      this.sceneController,
      points,
      { name: preset.name, width: Number(preset.width), side: preset.side },
      translate("sidebar.ribbon-parameters.undo.set-total-width")
    );
  }

  async _applyTerminalPreset(type, preset) {
    const panelSelection = this._currentRibbonPanelSelection();
    const points = panelSelection ? collectWidthEditPoints(panelSelection) : [];
    if (!points.length) {
      return;
    }
    await setPanelTerminalPreset(
      this.sceneController,
      points,
      type,
      preset,
      translate("sidebar.ribbon-parameters.undo.set-cap")
    );
  }

  _presetOrigin(source, sourceId, preset) {
    return `${source.name || sourceId} · ${translate(
      `sidebar.presets.case.${preset.case}`
    )}`;
  }

  _armDelete(rowId, render) {
    this._customDeleteConfirm = rowId;
    render();
    disarmOnClickAway(
      () => this._armedTrash,
      () => {
        if (this._customDeleteConfirm === rowId) {
          this._customDeleteConfirm = null;
          render();
        }
      }
    );
  }

  _presetDeleteAction(rowId, readOnly, onClick) {
    const confirming = this._customDeleteConfirm === rowId;
    const button = rowAction({
      src: confirming ? "close" : "delete",
      tooltip: translate(
        confirming
          ? "sidebar.ribbon-parameters.custom-widths.confirm-delete.tooltip"
          : "sidebar.ribbon-parameters.custom-widths.delete.tooltip"
      ),
      tooltipPosition: "left",
      reveal: confirming ? "always" : "dim",
      disabled: readOnly,
      onClick,
    });
    if (confirming) {
      this._armedTrash = button;
    }
    return button;
  }

  _gridPresets() {
    return [...(applicationSettingsController.model.coarseGridPresets || [])];
  }

  _writeGridPresets(next) {
    this._customDeleteConfirm = null;
    applicationSettingsController.model.coarseGridPresets = next;
  }

  _addGridPreset(settings) {
    const list = this._gridPresets();
    list.push(captureGridPreset(settings, `Grid ${list.length + 1}`));
    this._writeGridPresets(list);
  }

  // Renaming keeps the grid's bond and pick (both by name).
  _editGridPreset(index, patch) {
    const list = this._gridPresets();
    if (list[index]) {
      const model = applicationSettingsController.model;
      if (patch.name != null) {
        for (const key of ["coarseGridPresetBond", "coarseGridPresetPick"]) {
          if (model[key] === list[index].name) {
            model[key] = patch.name;
          }
        }
      }
      list[index] = { ...list[index], ...patch };
      this._writeGridPresets(list);
    }
  }

  _deleteGridPreset(index, rowId) {
    if (this._customDeleteConfirm !== rowId) {
      this._armDelete(rowId, () => this._renderGridPresetRows());
      return;
    }
    const list = this._gridPresets();
    list.splice(index, 1);
    this._writeGridPresets(list);
  }

  _renderGridPresetRows() {
    const model = applicationSettingsController.model;
    const number = (value, onCommit) =>
      editableCell({ type: "number", value: Number(value) || 0, onCommit });
    this.gridPresetTable.setRows(
      this._gridPresets().map((preset, index) => ({ preset, index })),
      ({ preset, index }) => {
        const rowId = `grid:${index}`;
        return tableRow(rowId, [
          tableCell(
            editableCell({
              value: preset.name || "",
              onCommit: (name) => this._editGridPreset(index, { name }),
            })
          ),
          tableCell(
            html.div({ class: "data-table-fields" }, [
              number(preset.base, (base) => this._editGridPreset(index, { base })),
              number(preset.increment, (increment) =>
                this._editGridPreset(index, { increment })
              ),
            ])
          ),
          tableCell(
            selectCell({
              value: String(preset.secondary || 0),
              options: [
                { value: "0", label: "Off" },
                ...SECONDARY_GRID_MULTIPLIERS.map((multiplier) => ({
                  value: String(multiplier),
                  label: String(multiplier),
                })),
              ],
              onChange: (secondary) =>
                this._editGridPreset(index, { secondary: Number(secondary) }),
            })
          ),
          actionsCell([
            rowAction({
              src: "check",
              tooltip: translate("sidebar.presets.apply-grid.tooltip"),
              tooltipPosition: "left",
              onClick: () => applyGridPreset(model, preset),
            }),
            rowAction({
              src: "update",
              tooltip: translate("sidebar.presets.overwrite-grid.tooltip"),
              tooltipPosition: "left",
              onClick: () =>
                this._editGridPreset(index, captureGridPreset(model, preset.name)),
            }),
            this._presetDeleteAction(rowId, false, () =>
              this._deleteGridPreset(index, rowId)
            ),
          ]),
        ]);
      },
      { rowId: (item) => `grid:${item.index}` }
    );
  }

  // Through the model's normalizer, so presets share one shape.
  _terminalPresetList(sourceId, type) {
    return this._sourcePresetList(sourceId, getTerminalPresetSourceKey(type)).map(
      (preset) => normalizeTerminalPreset(type, preset)
    );
  }

  async _writeTerminalPresets(sourceId, type, next) {
    this._customDeleteConfirm = null;
    await this._persistSourceDefaults(
      { [getTerminalPresetSourceKey(type)]: next },
      translate("sidebar.ribbon-parameters.undo.set-defaults"),
      sourceId
    );
    await this.update();
  }

  async _editTerminalPreset(sourceId, type, index, patch) {
    const next = this._terminalPresetList(sourceId, type);
    if (!next[index]) {
      return;
    }
    next[index] = normalizeTerminalPreset(type, { ...next[index], ...patch });
    await this._writeTerminalPresets(sourceId, type, next);
  }

  async _addTerminalPreset(captured) {
    const type = captured?.type ?? this._terminalPresetFilter.type ?? "serif";
    const sourceId =
      this._terminalPresetFilter.master ?? this._getEffectiveSource().sourceId;
    if (!sourceId) {
      return;
    }
    const glyphCase =
      this._terminalPresetFilter.case ??
      getRibbonGlyphCase(this.sceneController.sceneSettings?.selectedGlyphName);
    const shape =
      captured?.shape ??
      (type === "serif"
        ? DEFAULT_SERIF_PRESET
        : Object.fromEntries(
            getTerminalPresetFields(type).map((field) => [
              field,
              TERMINAL_FIELD_FALLBACKS[field],
            ])
          ));
    const next = this._terminalPresetList(sourceId, type);
    const count = next.filter((preset) => preset.case === glyphCase).length;
    next.push(
      normalizeTerminalPreset(type, {
        ...shape,
        name: `${translate("sidebar.ribbon-parameters.width-preset")} ${count + 1}`,
        case: glyphCase,
      })
    );
    await this._writeTerminalPresets(sourceId, type, next);
  }

  // Edits a preset in a dialog built from Terminal section controls; OK writes the working copy, Cancel drops it.
  async _editTerminalPresetDialog(sourceId, type, index) {
    const preset = this._terminalPresetList(sourceId, type)[index];
    if (!preset) {
      return;
    }
    const working = structuredClone(preset);
    const presetDialog = await dialogSetup(
      translate("sidebar.presets.edit-preset", preset.name || ""),
      null,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: translate("dialog.okay"), isDefaultButton: true, resultValue: true },
      ]
    );
    presetDialog.setContent(this._buildTerminalPresetEditor(type, working));
    if (!(await presetDialog.run())) {
      return;
    }
    const next = this._terminalPresetList(sourceId, type);
    if (!next[index]) {
      return;
    }
    next[index] = normalizeTerminalPreset(type, {
      ...working,
      name: next[index].name,
      case: next[index].case,
    });
    await this._writeTerminalPresets(sourceId, type, next);
  }

  _buildTerminalPresetEditor(type, working) {
    const label = (key) => translate(`sidebar.ribbon-parameters.${key}`);
    const field = (
      labelKey,
      value,
      bounds,
      onValue,
      { toDisplay = Math.round, fromDisplay = (v) => v } = {}
    ) => {
      const element = html.createDomElement("input-field-large", {
        label: label(labelKey),
        integer: true,
      });
      element.minValue = bounds.minValue;
      element.maxValue = bounds.maxValue;
      element.value = toDisplay(Number(value) || 0);
      element.style.flex = "1 1 0";
      element.style.minWidth = "0";
      // Every report is the current value (abandoned drags report the start).
      element.addEventListener("change", (event) =>
        onValue(fromDisplay(Number(event.detail.value)))
      );
      element._toDisplay = toDisplay;
      return element;
    };
    const percent = {
      toDisplay: (v) => Math.round(v * 100),
      fromDisplay: (v) => v / 100,
    };
    const row = (children) =>
      html.div(
        { style: "display: flex; gap: 0.35rem; align-items: center;" },
        children
      );
    const group = (labelKey, rows) =>
      html.div({ style: "display: flex; flex-direction: column; gap: 0.35rem;" }, [
        html.span({ style: "opacity: 0.7;" }, [label(labelKey)]),
        ...rows,
      ]);
    const set = (key) => (value) => (working[key] = value);
    const container = (children) =>
      html.div(
        {
          style:
            "display: flex; flex-direction: column; gap: 0.75rem; min-width: 22em;",
        },
        children
      );

    if (type === "sharp") {
      return container([
        row([
          field(
            "cap-angle",
            working.capAngle,
            { minValue: CAP_ANGLE_MIN, maxValue: CAP_ANGLE_MAX },
            set("capAngle")
          ),
          field(
            "cap-distance",
            working.capDistance,
            { minValue: 0 },
            set("capDistance")
          ),
        ]),
      ]);
    }
    if (type === "round") {
      return container([
        row([
          field(
            "cap-radius",
            working.capRadiusRatio,
            { minValue: 1, maxValue: CAP_RADIUS_POSITIONS },
            set("capRadiusRatio"),
            {
              toDisplay: (v) => capRadiusIndexFromRatio(v) + 1,
              fromDisplay: (v) => capRadiusRatioFromIndex(v - 1),
            }
          ),
          field(
            "cap-tension",
            working.capTension,
            { minValue: 0, maxValue: 100 },
            set("capTension"),
            percent
          ),
        ]),
      ]);
    }
    if (type === "drop") {
      return container([
        row([
          field(
            "cap-ball",
            working.capBallRatio,
            { minValue: CAP_BALL_MIN, maxValue: CAP_BALL_MAX },
            set("capBallRatio"),
            percent
          ),
          field(
            "cap-ball-shape",
            working.capBallShape,
            { minValue: CAP_SHAPE_MIN, maxValue: CAP_SHAPE_MAX },
            set("capBallShape"),
            percent
          ),
        ]),
        row([
          field(
            "cap-ball-easing",
            working.capBallEasing,
            { minValue: 0, maxValue: CAP_BALL_EASING_MAX },
            set("capBallEasing"),
            percent
          ),
          field(
            "cap-ball-ease-curvature",
            working.capBallEaseCurvature,
            { minValue: 0, maxValue: CAP_BALL_EASE_CURVATURE_MAX },
            set("capBallEaseCurvature"),
            percent
          ),
        ]),
      ]);
    }

    const halfBounds = (halfField) =>
      SERIF_PERCENT_FIELD_BOUNDS[halfField] ??
      (halfField === "wingSlope"
        ? {}
        : halfField === "tipCutAngle"
          ? { minValue: -MAX_TIP_CUT_ANGLE, maxValue: MAX_TIP_CUT_ANGLE }
          : { minValue: 0 });
    const halfGroups = SERIF_FIELD_GROUPS.map(([groupKey, fields]) =>
      group(
        groupKey,
        fields.map((halfField) => {
          const conversion = halfField in SERIF_PERCENT_FIELD_BOUNDS ? percent : {};
          const right = field(
            `serif-field.${halfField}`,
            working.right[halfField],
            halfBounds(halfField),
            (value) => (working.right[halfField] = value),
            conversion
          );
          const left = field(
            `serif-field.${halfField}`,
            working.left[halfField],
            halfBounds(halfField),
            (value) => {
              working.left[halfField] = value;
              if (working.links[halfField]) {
                working.right[halfField] = value;
                right.value = right._toDisplay(value);
              }
            },
            conversion
          );
          const chain = html.createDomElement("chain-link", {
            tooltip: label("linked.tooltip"),
          });
          chain.linked = working.links[halfField];
          right.disabled = working.links[halfField];
          chain.addEventListener("change", (event) => {
            working.links[halfField] = event.detail.linked;
            right.disabled = event.detail.linked;
            if (event.detail.linked) {
              working.right[halfField] = working.left[halfField];
              right.value = right._toDisplay(working.left[halfField]);
            }
          });
          return row([linkedPair(left, chain, right)]);
        })
      )
    );
    const cup = group("serif-group-cup", [
      row([
        field(
          "serif-underside-cup",
          working.undersideCup,
          { minValue: 0 },
          set("undersideCup")
        ),
        field(
          "serif-underside-cup-balance",
          working.undersideCupBalance,
          { minValue: -100, maxValue: 100 },
          set("undersideCupBalance"),
          percent
        ),
        field(
          "serif-underside-cup-tension",
          working.undersideCupTension,
          { minValue: 0, maxValue: 100 },
          set("undersideCupTension"),
          percent
        ),
      ]),
    ]);
    const free = working.axisMode === "perpendicular" || working.axisMode === "tilt";
    const tilt = field(
      "serif-axis-tilt",
      working.axisTilt,
      { minValue: -40, maxValue: 40 },
      (value) => {
        working.axisMode = "tilt";
        working.axisTilt = value;
      }
    );
    tilt.disabled = !free;
    const axisControl = html.createDomElement("segmented-control", {
      options: [
        ["tilt", "free"],
        ["vertical", "vertical"],
        ["horizontal", "horizontal"],
      ].map(([value, key]) => ({ value, label: label(`force-angle.${key}`) })),
    });
    axisControl.value = free
      ? "tilt"
      : ["vertical", "horizontal"].includes(working.axisMode)
        ? working.axisMode
        : undefined;
    axisControl.addEventListener("change", (event) => {
      working.axisMode = event.detail.value;
      tilt.disabled = event.detail.value !== "tilt";
    });
    const angle = group("serif-group-angle", [row([axisControl]), row([tilt])]);
    return container([...halfGroups, cup, angle]);
  }

  async _deleteTerminalPreset(sourceId, type, index, rowId) {
    if (this._customDeleteConfirm !== rowId) {
      this._armDelete(rowId, () => this._renderTerminalPresetRows());
      return;
    }
    const next = this._terminalPresetList(sourceId, type);
    if (!next[index]) {
      return;
    }
    next.splice(index, 1);
    await this._writeTerminalPresets(sourceId, type, next);
  }

  _renderTerminalPresetRows() {
    this.terminalPresetFilters.refresh();
    const readOnly = !!this.fontController.readOnly;
    const captured = this._captureSelectionTerminalPreset();
    const items = [];
    for (const [sourceId, source] of Object.entries(
      this.fontController.sources || {}
    )) {
      for (const type of TERMINAL_PRESET_KINDS) {
        this._terminalPresetList(sourceId, type).forEach((preset, index) => {
          if (this.terminalPresetFilters.matches(sourceId, preset.case, type)) {
            items.push({
              rowId: `${sourceId}:${type}:${index}`,
              sourceId,
              source,
              type,
              preset,
              index,
            });
          }
        });
      }
    }
    this.terminalPresetTable.setRows(
      items,
      ({ rowId, sourceId, source, type, preset, index }) =>
        tableRow(
          rowId,
          [
            tableCell(translate(`sidebar.ribbon-parameters.cap-style.${type}`)),
            tableCell([
              editableCell({
                value: preset.name || "",
                disabled: readOnly,
                onCommit: (name) =>
                  this._editTerminalPreset(sourceId, type, index, { name }),
              }),
            ]),
            actionsCell([
              this._presetApplyAction(readOnly, () =>
                this._applyTerminalPreset(type, preset)
              ),
              rowAction({
                src: "pencil",
                tooltip: translate("sidebar.presets.edit.tooltip"),
                tooltipPosition: "left",
                disabled: readOnly,
                onClick: () => this._editTerminalPresetDialog(sourceId, type, index),
              }),
              this._presetUpdateAction(readOnly || captured?.type !== type, () =>
                this._editTerminalPreset(sourceId, type, index, captured.shape)
              ),
              this._presetDeleteAction(rowId, readOnly, () =>
                this._deleteTerminalPreset(sourceId, type, index, rowId)
              ),
            ]),
          ],
          { title: this._presetOrigin(source, sourceId, preset) }
        ),
      { rowId: (item) => item.rowId }
    );
  }

  // Shifts every edge point of every ribbon glyph in the case by `delta`, keeping offsets relative to the master width.
  async _recalculateEdgePointWidths(glyphCase, delta) {
    const { sourceId } = this._getEffectiveSource();
    const fontSource = this.fontController.sources?.[sourceId];
    if (!fontSource) {
      return;
    }
    const location = fontSource.location || {};
    for (const glyphName of Object.keys(this.fontController.glyphMap || {})) {
      if (getRibbonGlyphCase(glyphName) !== glyphCase) {
        continue;
      }
      let varGlyphController;
      try {
        varGlyphController = await this.fontController.getGlyph(glyphName);
      } catch (error) {
        continue;
      }
      if (!varGlyphController) {
        continue;
      }
      let sourceIndex;
      try {
        sourceIndex = varGlyphController.getSourceIndex(location);
      } catch (error) {
        sourceIndex = undefined;
      }
      if (sourceIndex === undefined || sourceIndex === null) {
        continue;
      }
      const layerName = varGlyphController.sources[sourceIndex]?.layerName;
      const layerGlyph = layerName && varGlyphController.layers?.[layerName]?.glyph;
      if (!layerGlyph || !getRibbonData(layerGlyph)) {
        continue;
      }
      await this.sceneController.editNamedGlyphAndRecordChanges(
        glyphName,
        (glyph) => {
          const target = glyph.layers[layerName]?.glyph;
          if (target && getRibbonData(target)) {
            editRibbon(target, (working) => {
              for (const contour of working.contours) {
                contour.defaultWidth = Math.max(
                  0,
                  (contour.defaultWidth ?? DEFAULT_RIBBON_WIDTH) + delta
                );
                for (const point of contour.points) {
                  if (point.type || !point.width) {
                    continue;
                  }
                  const total = getRibbonPointWidth(point, contour.defaultWidth);
                  setRibbonPointTotalWidth(
                    point,
                    contour.defaultWidth,
                    Math.max(0, total + delta)
                  );
                }
              }
            });
          }
          return translate("sidebar.ribbon-parameters.recalc-edge-points.undo");
        },
        this,
        false
      );
    }
  }

  async update() {
    if (!this.contentElement.offsetParent) {
      return;
    }
    await this.fontController.ensureInitialized;

    this._renderWidthPresetRows();
    this._renderTerminalPresetRows();
    this._renderGridPresetRows();
  }
}

customElements.define("panel-presets", PresetsPanel);
