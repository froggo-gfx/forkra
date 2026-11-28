import {
  addActionInfoListener,
  getShortCutRepresentationFromActionIdentifier,
  registerAction,
} from "@fontra/core/actions.js";
import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { makeFontAxisAccordionItems } from "@fontra/core/axis-ui.js";
import {
  applyGridPreset,
  buildCoarseGridValues,
  captureGridPreset,
  gridMatchesPreset,
  normalizeCoarseGridBase,
  normalizeCoarseGridIncrement,
  SECONDARY_GRID_MULTIPLIERS,
  snapCoarseGridSpacing,
} from "@fontra/core/coarse-grid-presets.js";
import { findNearestLocationIndex } from "@fontra/core/discrete-variation-model.js";
import {
  BACKGROUND_LAYER_SEPARATOR,
  getAxisBaseName,
  roundComponentOrigins,
} from "@fontra/core/glyph-controller.js";
import * as html from "@fontra/core/html-utils.js";
import { htmlToElement } from "@fontra/core/html-utils.js";
import {
  getRibbonData,
  roundRibbonCoordinates,
  setRibbonData,
} from "@fontra/core/ribbon-model.js";
import { translate } from "@fontra/core/localization.js";
import { ObservableController, controllerKey } from "@fontra/core/observable-object.ts";
import {
  KIND,
  SNAP_PARAMETERS,
  SNAP_PARAMETERS_DEFAULTS,
  resetSnapParameters,
  setSnapParameter,
  subscribeSnapParameters,
} from "@fontra/core/snapping.js";
import {
  checkmark,
  labeledCheckbox,
  labeledPopupSelect,
  labeledTextInput,
  setContainerFrozen,
} from "@fontra/core/ui-utils.js";
import {
  FocusKeeper,
  boolInt,
  compare,
  enumerate,
  escapeHTMLCharacters,
  deepCopyObject,
  filterObject,
  isObjectEmpty,
  modulo,
  objectsEqual,
  range,
  rgbaToCSS,
  round,
  scheduleCalls,
  throttleCalls,
  updateObject,
} from "@fontra/core/utils.ts";
import { GlyphSource, Layer, StaticGlyph } from "@fontra/core/var-glyph.js";
import {
  isLocationAtDefault,
  locationToName,
  locationToString,
  makeSparseLocation,
  mapAxesFromUserSpaceToSourceSpace,
  piecewiseLinearMap,
} from "@fontra/core/var-model.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/designspace-location.js";
import { IconButton } from "@fontra/web-components/icon-button.js";
import { InlineSVG } from "@fontra/web-components/inline-svg.js";
import "@fontra/web-components/labeled-toggle.js";
import "@fontra/web-components/latch-button.js";
import { themeColorCSS } from "@fontra/web-components/theme-support.js";
import { showMenu } from "@fontra/web-components/menu-panel.js";
import { dialog, dialogSetup, message } from "@fontra/web-components/modal-dialog.js";
import "@fontra/web-components/range-slider.js";
import "@fontra/web-components/segmented-control.js";
import "@fontra/web-components/text-button.js";
import "@fontra/web-components/ui-text-input.js";
import {
  Accordion,
  groupAccordionHeaderButtons,
  makeAccordionHeaderButton,
  makeClickableIconHeader,
  persistAccordionOpenState,
  restoreAccordionOpenState,
} from "@fontra/web-components/ui-accordion.js";

import { LABEL_TUNING, LABEL_TUNING_DEFAULTS } from "@fontra/core/canvas-labels.js";
import { NumberFormatter } from "@fontra/core/formatters.js";
import Panel from "./panel.js";
import { editRibbon } from "./ribbon-editing.js";
import { PresetHeaderControl } from "./preset-header-control.js";
import {
  isTunniControlLive,
  TUNNI_GIZMO_TUNING,
  TUNNI_GIZMO_TUNING_DEFAULTS,
  TUNNI_KINDS,
  TUNNI_SETTINGS,
} from "./tunni-gizmos.js";

const GRID_COLORS = [
  "#f7f7f7",
  "#f2f2f2",
  "#ebebeb",
  "#dbdbdb",
  "#c5c5c5",
  "#a2a2a2",
  "#7d7d7d",
  "#555555",
  "#212121",
  "#0a0a0a",
];

const TUNNI_DEBUG_CONTROLS = [
  { key: "revealRadius", label: "Reveal radius", min: 4, max: 80, step: 1, unit: "px" },
  { key: "clickRadius", label: "Click radius", min: 2, max: 40, step: 1, unit: "px" },
  {
    key: "revealDelay",
    label: "Reveal delay",
    min: 0,
    max: 1000,
    step: 10,
    unit: "ms",
  },
  { key: "fadeDuration", label: "Fade", min: 0, max: 1000, step: 10, unit: "ms" },
  { key: "hoverDuration", label: "Hover", min: 0, max: 1000, step: 10, unit: "ms" },
  {
    key: "onCurveRevealDelay",
    label: "On-curve reveal delay",
    min: 0,
    max: 2000,
    step: 10,
    unit: "ms",
  },
  {
    key: "onCurveHideDelay",
    label: "On-curve hide delay",
    min: 0,
    max: 3000,
    step: 10,
    unit: "ms",
  },
  {
    key: "onCurveFadeDuration",
    label: "On-curve fade",
    min: 0,
    max: 2000,
    step: 10,
    unit: "ms",
  },
];

const LABEL_DEBUG_CONTROLS = [
  {
    key: "valueSize",
    label: "Pill/plaque size",
    min: 6,
    max: 16,
    step: 0.5,
    unit: "px",
  },
  {
    key: "smallSize",
    label: "Pill/plaque small",
    min: 4,
    max: 14,
    step: 0.5,
    unit: "px",
  },
  {
    key: "measureSize",
    label: "Measure label",
    min: 3,
    max: 20,
    step: 0.5,
    unit: "u",
  },
  {
    key: "measureMinScreenSize",
    label: "Measure min on screen",
    min: 0,
    max: 16,
    step: 0.5,
    unit: "px",
  },
  {
    key: "measureMaxFade",
    label: "Measure max fade",
    min: 0,
    max: 100,
    step: 5,
    unit: "%",
  },
  {
    key: "measureFullFadeSize",
    label: "Measure full fade at",
    min: 0,
    max: 16,
    step: 0.5,
    unit: "px",
  },
  // On/off as a two-stop slider, reusing slider wiring.
  {
    key: "showIcons",
    label: "Plaque icons (off/on)",
    min: 0,
    max: 1,
    step: 1,
    unit: "",
  },
];

// Debug accordion body: a slider per control and a reset. Tunni and label sections share it via setupTuningControls.
function tuningControlsContent(prefix, controls) {
  return html.div({}, [
    ...controls.map((control) =>
      debugSlider(`${prefix}-${control.key}`, control.label, control)
    ),
    debugResetButton(`${prefix}-reset`),
  ]);
}

function sliderField(properties) {
  const field = html.createDomElement("input-field-large", properties);
  field.type = "slider";
  return field;
}

function debugSlider(id, label, { min, max, step, unit = "", defaultValue }) {
  const field = sliderField({
    id,
    label,
    minValue: min,
    maxValue: max,
    step,
    integer: step >= 1,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
  });
  field.note = unit;
  return field;
}

function debugCheckmark(id, label) {
  const element = checkmark(false, label, () => {});
  element.id = id;
  return element;
}

function debugResetButton(id) {
  return html.div({ class: "button-row" }, [
    html.createDomElement("text-button", { id, label: "reset to defaults", size: "S" }),
  ]);
}

const ACCORDION_OPEN_STORAGE_PREFIX = "fontra-designspace-navigation-accordion-open.";

const FONTRA_STATUS_KEY = "fontra.development.status";
const FONTRA_STATUS_DEFINITIONS_KEY = "fontra.sourceStatusFieldDefinitions";
const SPEEDPUNK_PEAK_HEIGHT_DEFAULT_UPM = 24;
const SPEEDPUNK_PEAK_HEIGHT_MIN_UPM = 1;
const SPEEDPUNK_PEAK_HEIGHT_MAX_UPM = 1000;
const SPEEDPUNK_REFERENCE_TURN_DEFAULT_DEGREES = 90;
const SPEEDPUNK_REFERENCE_TURN_MIN_DEGREES = 1;
const SPEEDPUNK_REFERENCE_TURN_MAX_DEGREES = 360;
const SPEEDPUNK_COLOR_FLAT_TURN_DEFAULT_DEGREES = 40;
const SPEEDPUNK_COLOR_TIGHT_TURN_DEFAULT_DEGREES = 140;
const SPEEDPUNK_COLOR_TURN_MIN_DEGREES = 1;
const SPEEDPUNK_COLOR_TURN_MAX_DEGREES = 360;
const SPEEDPUNK_SHARPNESS_DEFAULT = 1.3;
const SPEEDPUNK_SHARPNESS_MIN = 0.1;
const SPEEDPUNK_SHARPNESS_MAX = 4;
const SPEEDPUNK_OPACITY_DEFAULT = 0.5;
const SPEEDPUNK_OPACITY_MIN = 0;
const SPEEDPUNK_OPACITY_MAX = 1;

const LIST_HEADER_ANIMATION_STYLE = `
.clickable-icon-header {
  transition: 150ms;
}
.clickable-icon-header:hover {
  transform: scale(1.1);
}
.clickable-icon-header:active {
  transform: scale(1.2);
}
`;

// Ids looked up by the snapping debug setup.
function snappingDebugRows(controls) {
  return controls.map((control) => {
    const id = `snapping-debug-${control.path.replace(".", "-")}`;
    return control.type === "toggle"
      ? debugCheckmark(id, control.label)
      : debugSlider(id, control.label, {
          ...control,
          defaultValue: defaultSnapParameter(control.path) * (control.scale ?? 1),
        });
  });
}

function defaultSnapParameter(path) {
  if (path.startsWith("reaches.")) {
    return SNAP_PARAMETERS_DEFAULTS.reaches[path.slice("reaches.".length)];
  }
  if (path.startsWith("weights.")) {
    return SNAP_PARAMETERS_DEFAULTS.weights[path.slice("weights.".length)];
  }
  return SNAP_PARAMETERS_DEFAULTS[path];
}

const MOD_SNAP_CONTROLS = [
  { path: "snapDuringAlt", label: "Alt", type: "toggle" },
  {
    path: "altCornersSnap",
    label: "Alt: corners snap",
    type: "toggle",
  },
  {
    path: "snapDuringFixedEdgePoint",
    label: "D / S (widen / narrow)",
    type: "toggle",
  },
  { path: "snapDuringTangentEdgePoint", label: "Z (slide edge point)", type: "toggle" },
  { path: "snapDuringTensionAware", label: "X (keep tension)", type: "toggle" },
  {
    path: "snapDuringPowerTensionAware",
    label: "C (stretch)",
    type: "toggle",
  },
  { path: "snapDuringIndependentEdgePoint", label: "A (unlink sides)", type: "toggle" },
  { path: "snapDuringPointSlide", label: "V (slide along contour)", type: "toggle" },
  { path: "snapDuringHandleLength", label: "B (handle length)", type: "toggle" },
];

// One row per snapping parameter with its range. Literal labels: a tuning aid.
const SNAPPING_TUNING_CONTROLS = [
  { path: "reachPixels", label: "Reach (px)", min: 1, max: 60, step: 1 },
  // Stored 0..1, shown 0..100.
  {
    path: "noSnapPull",
    label: "Release floor",
    min: 0,
    max: 100,
    step: 1,
    scale: 100,
  },
  { path: "holdBonus", label: "Hold bonus", min: 1, max: 3, step: 0.05 },
  {
    path: "pointerWeight",
    label: "Anchor vs multi-point (0 any point, 1 anchor only)",
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    path: "pointerFalloffReaches",
    label: "Anchor preference range (reaches)",
    min: 1,
    max: 20,
    step: 0.5,
  },
  {
    path: "acquireSpeedPixels",
    label: "Acquire below speed (px/s)",
    min: 50,
    max: 3000,
    step: 25,
  },
  {
    path: "escapeSpeedPixels",
    label: "Break free above speed (px/s)",
    min: 200,
    max: 6000,
    step: 50,
  },
  {
    path: "startTravelPixels",
    label: "Free travel at drag start (px)",
    min: 0,
    max: 60,
    step: 1,
  },
  { path: "overruleMargin", label: "Overrule margin", min: 1, max: 4, step: 0.05 },
  { path: "overruleFrames", label: "Overrule frames", min: 1, max: 20, step: 1 },
  // Switches as 0/1 so one table drives persistence, reset and sync.
  {
    path: "diagonalsEnabled",
    label: "Diagonals",
    shortCutAction: "action.toggle-snap-diagonals",
    type: "toggle",
  },
  {
    path: "offCurveSources",
    label: "Snap to handle directions",
    type: "toggle",
  },
  {
    path: "curvatureEnabled",
    label: "Curve projections",
    shortCutAction: "action.realtime.snap-curvature-only",
    shortCutIsHeld: true,
    type: "toggle",
  },
  {
    path: "curvatureExtend",
    label: "Projection length (segments)",
    min: 0.25,
    max: 4,
    step: 0.25,
  },
  {
    path: "weights." + KIND.ORTHOGONAL,
    label: "Weight: upright",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "weights." + KIND.DIAGONAL,
    label: "Weight: diagonal",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "weights." + KIND.INTERSECTION,
    label: "Weight: crossing",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "weights." + KIND.OFF_CURVE,
    label: "Weight: off-curve point",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "weights." + KIND.CURVATURE,
    label: "Weight: curve projection",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    // Zero by default: offered, never wins until raised.
    path: "weights." + KIND.OWN_GENERATED,
    label: "Weight: own ribbon outline",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "weights." + KIND.OTHER,
    label: "Weight: alignment band",
    min: 0,
    max: 1.5,
    step: 0.02,
  },
  {
    path: "reaches." + KIND.ORTHOGONAL,
    label: "Reach: upright",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.DIAGONAL,
    label: "Reach: diagonal",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.INTERSECTION,
    label: "Reach: crossing",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.OFF_CURVE,
    label: "Reach: off-curve point",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.CURVATURE,
    label: "Reach: curve projection",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.OWN_GENERATED,
    label: "Reach: own ribbon outline",
    min: 0.25,
    max: 3,
    step: 0.05,
  },
  {
    path: "reaches." + KIND.OTHER,
    label: "Reach: alignment band",
    min: 0.25,
    max: 4,
    step: 0.05,
  },
];

const SNAPPING_DEBUG_CONTROLS = [...SNAPPING_TUNING_CONTROLS, ...MOD_SNAP_CONTROLS];

function snappingControlLabel({ label, shortCutAction, shortCutIsHeld }) {
  const shortCut = getShortCutRepresentationFromActionIdentifier(shortCutAction);
  return shortCut ? `${label} (${shortCutIsHeld ? "hold " : ""}${shortCut})` : label;
}

const SNAPPING_EXPOSED_PATHS = [
  "reachPixels",
  "noSnapPull",
  "diagonalsEnabled",
  "offCurveSources",
  "curvatureEnabled",
];

function readSnapParameter(path) {
  if (path.startsWith("reaches.")) {
    return SNAP_PARAMETERS.reaches[path.slice("reaches.".length)];
  }
  if (path.startsWith("weights.")) {
    return SNAP_PARAMETERS.weights[path.slice("weights.".length)];
  }
  return SNAP_PARAMETERS[path];
}

const DESIGNSPACE_PANEL_COLORS = {
  "ds-card-background-color": ["#ffffff", "#2a2a2a"],
  "ds-label-dark-color": ["#303030", "#e0e0e0"],
  "ds-popover-border-color": ["rgba(0, 0, 0, 0.05)", "rgba(255, 255, 255, 0.1)"],
  // Read by ui-accordion.js across the shadow boundary.
  "ui-accordion-switch-background-color": ["#fafafa", "#262626"],
  "ui-accordion-switch-border-color": ["#e9e9e9", "#3a3a3a"],
  "ui-accordion-switch-text-color": ["#b4b4b4", "#8e8e8e"],
  "ui-accordion-switch-hover-text-color": ["#565656", "#c0c0c0"],
};

// Gizmo vs handle editing of the generated outline; the gizmo layer's switch is the source of truth, shared with the View menu.
// Only real changes are written, and setting the value fires no change.
export function makeGizmoHandlesControl(settings) {
  const key = "fontra.ribbon.generated-tunni";
  const valueOf = (on) => (on === true ? "gizmo" : "handles");
  const control = html.createDomElement("segmented-control", {
    "data-tooltip": translate("sidebar.designspace-navigation.ribbon.mode.tooltip"),
    "data-tooltipposition": "top",
    "options": ["gizmo", "handles"].map((value) => ({
      value,
      label: translate(`sidebar.ribbon-parameters.mode.${value}`),
    })),
    "value": valueOf(settings.model[key]),
  });
  control.addEventListener("change", (event) => {
    const on = event.detail.value === "gizmo";
    if ((settings.model[key] === true) !== on) {
      settings.model[key] = on;
    }
  });
  settings.addKeyListener(key, (event) => {
    const value = valueOf(event.newValue);
    if (control.value !== value) {
      control.value = value;
    }
  });
  return control;
}

export default class DesignspaceNavigationPanel extends Panel {
  identifier = "designspace-navigation";
  iconPath = "sliders";
  tabLabel = "workspace";

  constructor(editorController) {
    super(editorController);
    this.sceneSettingsController = this.editorController.sceneSettingsController;
    this.sceneSettings = this.editorController.sceneSettingsController.model;
    this.sceneModel = this.editorController.sceneController.sceneModel;
    this.sceneController = this.editorController.sceneController;
    this.updateResetGlyphAxesButtonState = throttleCalls(
      () => this._updateResetGlyphAxesButtonState(),
      100
    );

    this._appendStyle(`
      ${themeColorCSS(DESIGNSPACE_PANEL_COLORS)}

      .ds-label--dark {
        color: var(--ds-label-dark-color);
        line-height: 14px;
      }

      .ds-stack {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .ds-row {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 24px;
      }

      .ds-grow,
      .ds-grow > * {
        flex: 1 1 0;
        min-width: 0;
        gap: 4px;
      }

      .ds-field {
        flex: 1 1 0;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .ds-row--measurement {
        align-items: stretch;
      }

      .ds-row--labels {
        gap: 4px;
      }

      .ds-row--labels latch-button {
        flex: 1 1 0;
      }

      .ds-row--labels icon-button {
        width: 24px;
        height: 24px;
      }

      .ds-popover {
        position: fixed;
        inset: auto;
        margin: 0;
        padding: 0;
        display: none;
        background-color: var(--ds-card-background-color);
        border: 1px solid var(--ds-popover-border-color);
        border-radius: 6px;
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.15);
      }

      .ds-popover:popover-open {
        display: flex;
      }

      .ds-popover-column {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 12px;
      }

      .ds-popover-column + .ds-popover-column {
        border-left: 1px solid var(--ds-popover-border-color);
      }

      .ds-popover-column ui-checkmark + ui-checkmark {
        margin-top: 6px;
      }
    `);

    this.fontController.ensureInitialized.then(() => {
      this.setup();
    });

    this.initActions();
  }

  _makeGizmoHandlesControl() {
    const control = makeGizmoHandlesControl(
      this.editorController.visualizationLayersSettings
    );
    control.setAttribute("small", "");
    control.addEventListener("click", (event) => event.stopPropagation());
    return control;
  }

  _makeVisualHeaderToggle(id) {
    const toggle = html.createDomElement("labeled-toggle", { id });
    toggle.addEventListener("click", (event) => event.stopPropagation());
    return toggle;
  }

  // Phrase heading, box and alignment; they write the scene's "text" and "align", matching the Text Entry panel.
  _buildPhraseSection() {
    // Called from Panel's constructor via super(), before this.sceneSettingsController exists; read it through this.editorController.
    const sceneSettingsController = this.editorController.sceneSettingsController;
    const textarea = html.createDomElement("ui-text-input", {
      id: "designspace-phrase-textarea",
      multiline: true,
    });
    textarea.value = sceneSettingsController.model.text ?? "";
    textarea.addEventListener("input", () => {
      sceneSettingsController.setItem("text", textarea.value, {
        senderID: this,
      });
    });
    sceneSettingsController.addKeyListener("text", (event) => {
      if (event.senderInfo?.senderID === this) {
        return;
      }
      textarea.value = event.newValue;
    });

    const align = html.createDomElement("segmented-control", {
      options: ["left", "center", "right"].map((value) => ({
        value,
        label: `Align ${value}`,
        icon: `text-align-${value}`,
      })),
      value: sceneSettingsController.model.align,
    });
    align.setAttribute("small", "");
    align.addEventListener("change", (event) => {
      sceneSettingsController.setItem("align", event.detail.value, { senderID: this });
    });
    sceneSettingsController.addKeyListener("align", (event) => {
      align.value = event.newValue;
    });

    return html.div({ class: "card" }, [
      html.div({ class: "card-heading-row" }, [
        html.div({ class: "card-heading" }, ["phrase"]),
        align,
      ]),
      textarea,
    ]);
  }

  // DISPLAY: grid and measurement labels; ids used by _setupCoarseGridControls.
  _buildDisplayCard() {
    const scrubField = (id, label, fill) => {
      const field = html.createDomElement("input-field-large", { id, label });
      field.type = fill ? "slider" : "number";
      field.integer = true;
      field.scrubOnly = fill;
      return field;
    };
    const segmented = (id) =>
      html.createDomElement("segmented-control", {
        id,
        options: [
          { value: "off", label: "Off" },
          { value: "on", label: "On" },
        ],
        value: "off",
      });

    // Grid presets work like ribbon presets (preset-header-control.js): shows the bound, last applied or matching preset;
    // Update overwrites it, Lock binds the grid (holding its controls), Back reapplies.
    const model = applicationSettingsController.model;
    const list = () => model.coarseGridPresets || [];
    const byName = (name) =>
      name == null ? null : (list().find((preset) => preset.name === name) ?? null);
    const shownPreset = () => list()[presets.lastPicked] ?? null;
    const presets = new PresetHeaderControl({
      onPick: (index) => {
        const preset = list()[index];
        if (preset) {
          applyGridPreset(model, preset);
        }
      },
      onAdd: () => {
        const preset = captureGridPreset(model, `grid ${list().length + 1}`);
        model.coarseGridPresets = [...list(), preset];
        model.coarseGridPresetPick = preset.name;
      },
      onUpdate: (index) => {
        const next = [...list()];
        if (next[index]) {
          next[index] = captureGridPreset(model, next[index].name);
          model.coarseGridPresets = next;
        }
      },
      onLock: () => {
        const shown = shownPreset();
        const bond = byName(model.coarseGridPresetBond);
        model.coarseGridPresetBond =
          bond && bond === shown ? null : (shown?.name ?? null);
      },
      onRefresh: () => {
        const preset = shownPreset();
        if (preset) {
          applyGridPreset(model, preset);
        }
      },
    });
    presets.lockButton.setAttribute(
      "data-tooltip",
      translate("sidebar.designspace-navigation.bind-grid-to-preset.tooltip")
    );
    for (const button of [
      presets.addButton,
      presets.refreshButton,
      presets.lockButton,
      presets.updateButton,
    ]) {
      button.style.width = button.style.height = "24px";
    }
    const refreshPresets = () => {
      const items = list();
      const bondIndex = items.findIndex(
        (preset) => preset.name === model.coarseGridPresetBond
      );
      const kept = items.findIndex(
        (preset) => preset.name === model.coarseGridPresetPick
      );
      const matchIndex = items.findIndex((preset) => gridMatchesPreset(model, preset));
      const shownIndex = [bondIndex, kept, matchIndex].find((index) => index >= 0);
      presets.lastPicked = shownIndex ?? null;
      const shown = items[shownIndex] ?? null;
      const differs = !!shown && !gridMatchesPreset(model, shown);
      const bound = bondIndex >= 0;
      presets.refresh({
        items: items.map((preset, index) => ({ value: index, label: preset.name })),
        canCapture: true,
        showPicked: true,
        updateEnabled: differs,
        confirmUpdate: true,
        bond: {
          locked: bound && bondIndex === shownIndex,
          lockEnabled: !!shown,
          stale: differs,
          refreshEnabled: differs,
        },
      });
      for (const control of [
        this.coarseGridCustomToggle,
        this.coarseGridBaseInput,
        this.coarseGridIncrementInput,
        this.displayCard?.querySelector("#secondary-grid-multiplier"),
      ]) {
        if (control) {
          control.disabled = bound;
        }
      }
    };
    this._refreshGridPresets = refreshPresets;
    applicationSettingsController.addKeyListener(
      [
        "coarseGridPresets",
        "coarseGridPresetBond",
        "coarseGridPresetPick",
        "coarseGridCustom",
        "coarseGridBase",
        "coarseGridIncrement",
        "coarseGridSecondaryMultiplier",
      ],
      refreshPresets
    );

    const latch = (id, src, tooltip) =>
      html.createDomElement("latch-button", {
        "id": id,
        "src": src,
        "data-tooltip": tooltip,
        "data-tooltipposition": "top",
      });
    const settingsButton = html.createDomElement("icon-button", {
      "id": "measurements-settings-button",
      "src": "settings",
      "data-tooltip": translate(
        "sidebar.designspace-navigation.choose-label-values.tooltip"
      ),
      "data-tooltipposition": "top",
    });
    settingsButton.onclick = () => this._togglePointLabelsPopover(settingsButton);

    return html.div({ class: "card" }, [
      html.div({ class: "card-heading" }, ["display"]),
      html.div({ id: "coarse-grid-content", class: "card-section" }, [
        html.div({ class: "control-row" }, [
          html.div({ class: "card-subheading" }, ["grid"]),
          presets.element,
        ]),
        html.div({ class: "ds-stack" }, [
          html.div({ class: "ds-row" }, [
            segmented("coarse-grid-toggle"),
            html.div({ class: "ds-grow" }, [
              scrubField("coarse-grid-spacing-input", "Spacing", true),
            ]),
          ]),
          html.div({ class: "ds-field" }, [
            html.div({ class: "section-label" }, ["Custom spacing"]),
            html.div({ class: "ds-row" }, [
              segmented("coarse-grid-custom-toggle"),
              html.div({ id: "coarse-grid-custom-fields", class: "ds-row ds-grow" }, [
                scrubField("coarse-grid-base-input", "Base", false),
                scrubField("coarse-grid-increment-input", "Step", false),
              ]),
            ]),
          ]),
          html.div({ id: "secondary-grid-field", class: "ds-field" }, [
            html.div({ class: "section-label" }, ["Secondary grid"]),
            html.createDomElement("segmented-control", {
              id: "secondary-grid-multiplier",
              options: [
                { value: "0", label: "off" },
                ...SECONDARY_GRID_MULTIPLIERS.map((multiplier) => ({
                  value: String(multiplier),
                  label: String(multiplier),
                })),
              ],
              value: "0",
            }),
          ]),
        ]),
      ]),
      html.div({ class: "card-section" }, [
        html.div({ class: "card-subheading" }, ["measurement"]),
        html.div({ class: "ds-row ds-row--measurement" }, [
          html.div({ class: "ds-field" }, [
            html.div({ class: "section-label" }, ["Curvature comb"]),
            segmented("measurements-speedpunk-toggle"),
          ]),
          html.div({ class: "ds-field" }, [
            html.div({ class: "section-label" }, ["Labels"]),
            html.div({ class: "ds-row ds-row--labels" }, [
              latch(
                "measurements-basic-latch",
                "point-labels",
                translate("sidebar.designspace-navigation.contour-labels.tooltip")
              ),
              latch(
                "measurements-ribbon-latch",
                "ribbon-labels",
                translate("sidebar.designspace-navigation.ribbon-labels.tooltip")
              ),
              settingsButton,
            ]),
          ]),
        ]),
      ]),
    ]);
  }

  // Each switch drives a layer's own setting, so it matches the View menu.
  _setupDisplaySwitches() {
    const settings = this.editorController.visualizationLayersSettings;
    const follow = (key, write) => {
      write(!!settings.model[key]);
      settings.addKeyListener(key, (event) => write(!!event.newValue));
    };
    for (const [id, key] of [
      ["#coarse-grid-toggle", "fontra.coarse.grid"],
      ["#measurements-speedpunk-toggle", "fontra.curvature"],
    ]) {
      const control = this.displayCard.querySelector(id);
      follow(key, (on) => (control.value = on ? "on" : "off"));
      control.addEventListener("change", () => {
        settings.model[key] = control.value === "on";
      });
    }
    for (const [id, key] of [
      ["#measurements-basic-latch", "fontra.point.labels"],
      ["#measurements-ribbon-latch", "fontra.ribbon.point-labels"],
    ]) {
      const button = this.displayCard.querySelector(id);
      follow(key, (on) => (button.on = on));
      // latch-button stops its click event; use `onclick`.
      button.onclick = () => {
        settings.model[key] = !settings.model[key];
      };
    }
  }

  _togglePointLabelsPopover(anchor) {
    if (!this._pointLabelsPopover) {
      const column = (title, keys) => {
        const element = html.div({ class: "ds-popover-column" }, [
          html.div({ class: "section-label ds-label--dark" }, [title]),
          ...Object.entries(keys).map(([label, key]) => {
            const box = checkmark(
              applicationSettingsController.model[key],
              label,
              (checked) => {
                applicationSettingsController.model[key] = checked;
                this.sceneController.canvasController.requestUpdate();
              }
            );
            applicationSettingsController.addKeyListener(key, (event) => {
              box.checked = !!event.newValue;
            });
            return box;
          }),
        ]);
        return element;
      };
      this._pointLabelsPopover = html.div({ class: "ds-popover" }, [
        column(translate("sidebar.designspace-navigation.contour-labels.tooltip"), {
          Length: "showLabelsDistance",
          Tension: "showLabelsTension",
          Angle: "showLabelsAngle",
        }),
        column(translate("sidebar.designspace-navigation.ribbon-labels.tooltip"), {
          Length: "showRibbonLabelsDistance",
          Tension: "showRibbonLabelsTension",
          Angle: "showRibbonLabelsAngle",
        }),
      ]);
      this.shadowRoot.appendChild(this._pointLabelsPopover);
    }
    const popover = this._pointLabelsPopover;
    this._pointLabelsButtonPopover ??= new html.ButtonPopover(popover, anchor);
    const rect = anchor.getBoundingClientRect();
    popover.style.left = `${rect.left}px`;
    popover.style.top = `${rect.bottom + 4}px`;
    this._pointLabelsButtonPopover.toggle();
  }

  initActions() {
    registerAction(
      "designspace-navigation.edit-all-compatible-sources",
      {
        topic: "0050-action-topics.designspace-navigation",
        defaultShortCuts: [{ baseKey: "e", commandKey: true }],
      },
      (event) => this.onEditHeaderClick(event)
    );

    {
      const topic = "0035-action-topics.menu.glyph";

      registerAction(
        "action.glyph.add-source",
        { topic },
        () => this.addSource(),
        () => !!this.sceneModel.selectedGlyph
      );

      registerAction(
        "action.glyph.delete-source",
        { topic },
        () => this.removeSource(),
        () => this.canRemoveSource()
      );

      registerAction(
        "action.glyph.edit-glyph-axes",
        { topic },
        () => this.editGlyphAxes(),
        () => !!this.sceneModel.selectedGlyph
      );
    }
  }

  getContentElement() {
    this.accordion = new Accordion();
    this._appendStyle(`
      .interpolation-error-icon {
        display: inline-block;
        height: 1.35em;
        width: 1.35em;
        color: var(--fontra-light-red-color);
        transform: translate(0, 0.3em);
        margin-right: 0.25em;
      }
    `);

    const { updateFontAxes, fontAxesAccordionItem, hiddenFontAxesAccordionItem } =
      makeFontAxisAccordionItems(
        this.editorController.projectIdentifier,
        this.fontController,
        this.editorController.sceneSettingsController,
        this.accordion,
        () => {
          this.sceneController.scrollAdjustBehavior =
            this.getScrollAdjustBehavior("pin-glyph-center");
          this.sceneController.autoViewBox = false;
        },
        () => this._glyphSourceLocations ?? []
      );

    this._updateFontAxes = updateFontAxes;

    this.accordion.items = restoreAccordionOpenState(
      [
        fontAxesAccordionItem,
        hiddenFontAxesAccordionItem,
        {
          id: "glyph-axes-accordion-item",
          label: translate("sidebar.designspace-navigation.glyph-axes"),
          open: true,
          content: html.createDomElement(
            "designspace-location",
            { id: "glyph-axes", style: "height: 100%;", look: "slot" },
            []
          ),
          auxiliaryHeaderElement: groupAccordionHeaderButtons([
            makeAccordionHeaderButton({
              icon: "tool",
              tooltip: translate("sidebar.designspace-navigation.glyph-axes.edit"),
              onclick: (event) => this.editGlyphAxes(),
            }),
            makeAccordionHeaderButton({
              icon: "refresh",
              id: "reset-glyph-axes-button",
              tooltip: translate(
                "sidebar.designspace-navigation.glyph-axes.reset.tooltip"
              ),
              onclick: (event) => this.resetGlyphAxesToDefault(),
            }),
          ]),
        },
        {
          id: "glyph-sources-accordion-item",
          label: translate("sidebar.designspace-navigation.glyph-sources"),
          open: true,
          content: html.div(
            {
              style:
                "display: grid; grid-template-rows: 1fr auto auto; gap: 0; height: 100%;",
            },
            [
              selectLookList("sources-list"),
              html.createDomElement("add-remove-buttons", {
                style: "padding: 4px 0 0 0;",
                id: "sources-list-add-remove-buttons",
                textButtons: true,
              }),
              html.createDomElement("div", {
                id: "interpolation-error-info",
              }),
            ]
          ),
          auxiliaryHeaderElement: groupAccordionHeaderButtons([
            makeAccordionHeaderButton({
              icon: "menu-2",
              id: "glyph-sources-sort-options-button",
              tooltip: translate(
                "sidebar.designspace-navigation.glyph-sources-sort-options.tooltip"
              ),
              onclick: (event) => this.showGlyphSourcesSortOptionsMenu(event),
            }),
          ]),
        },
        {
          id: "glyph-layers-accordion-item",
          label: translate("sidebar.designspace-navigation.glyph-source-layers"),
          open: true,
          content: html.div(
            {
              style:
                "display: grid; grid-template-rows: 1fr auto; gap: 0; height: 100%;",
            },
            [
              selectLookList("layers-list", "data"),
              html.createDomElement("add-remove-buttons", {
                style: "padding: 4px 0 0 0;",
                id: "source-layers-add-remove-buttons",
                textButtons: true,
              }),
            ]
          ),
        },
      ],
      ACCORDION_OPEN_STORAGE_PREFIX
    );
    persistAccordionOpenState(this.accordion, ACCORDION_OPEN_STORAGE_PREFIX);

    // A second accordion under a "Visual" heading (ui-accordion has no headings between items).
    this.visualAccordion = new Accordion();
    this.visualAccordion.items = restoreAccordionOpenState(
      [
        this._buildGridLookAccordionItem(),
        {
          // One block per curve kind: the toggle is its curvature gizmo; the checks below its on-curve gizmo and tension label.
          id: "tunni-accordion-item",
          label: translate("sidebar.designspace-navigation.tunni"),
          open: false,
          content: html.div(
            {
              id: "tunni-content",
              style: `
              display: grid;
              grid-template-columns: repeat(2, auto);
              gap: 10px 12px;
              justify-content: start;
              align-items: center;
            `,
            },
            [
              ...Object.keys(TUNNI_KINDS).flatMap((kind) => [
                html.createDomElement("labeled-toggle", {
                  id: `tunni-${kind}-toggle`,
                  label: translate(`sidebar.designspace-navigation.tunni.${kind}`),
                  style: "grid-column: 1 / -1;",
                }),
                ...["on-curve", "label"].map((row) =>
                  debugCheckmark(
                    `tunni-${kind}-${row}`,
                    translate(`sidebar.designspace-navigation.tunni.${row}`)
                  )
                ),
              ]),
              html.createDomElement("labeled-toggle", {
                id: "tunni-labels-always-visible-toggle",
                label: translate(
                  "sidebar.designspace-navigation.tunni.labels-always-visible"
                ),
                style: "grid-column: 1 / -1;",
              }),
            ]
          ),
        },
        {
          // Ribbon SpeedPunk draws only with the generated outline hidden.
          id: "ribbon-visual-accordion-item",
          label: translate("sidebar.designspace-navigation.ribbon"),
          auxiliaryHeaderElement: this._makeGizmoHandlesControl(),
          open: false,
          content: html.div(
            {
              id: "ribbon-visual-content",
            },
            [
              html.createDomElement("labeled-toggle", {
                id: "ribbon-show-generated-toggle",
                label: translate(
                  "sidebar.designspace-navigation.ribbon.show-generated"
                ),
              }),
              html.createDomElement("labeled-toggle", {
                id: "ribbon-speedpunk-toggle",
                label: translate("sidebar.designspace-navigation.ribbon.speedpunk"),
              }),
              sliderField({
                id: "ribbon-width-input",
                defaultValue: 1.5,
                label: translate("sidebar.designspace-navigation.ribbon.width"),
                minValue: 0.5,
                maxValue: 12,
                step: 0.5,
                integer: false,
              }),
              sliderField({
                id: "ribbon-width-ungenerated-input",
                defaultValue: 3,
                label: translate(
                  "sidebar.designspace-navigation.ribbon.width-ungenerated"
                ),
                minValue: 0.5,
                maxValue: 12,
                step: 0.5,
                integer: false,
              }),
              sliderField({
                id: "ribbon-edge-points-opacity-input",
                defaultValue: 100,
                label: translate("sidebar.designspace-navigation.ribbon.edgePoints"),
                minValue: 0,
                maxValue: 100,
                integer: true,
              }),
              // Generator settings, app-wide.
              html.createDomElement("labeled-toggle", {
                id: "ribbon-remove-collapsed-toggle",
                label: translate("sidebar.ribbon-parameters.drop-dead-points"),
              }),
              html.createDomElement("labeled-toggle", {
                id: "ribbon-simplify-easing-toggle",
                label: translate("sidebar.ribbon-parameters.simplify-easing"),
              }),
              html.div({ class: "row-label", id: "ribbon-point-removal-warning" }, [
                translate("sidebar.ribbon-parameters.drop-dead-points.warning"),
              ]),
              html.createDomElement("labeled-toggle", {
                id: "ribbon-terminal-auto-turn-toggle",
                label: translate("sidebar.presets.terminal-auto-turn"),
              }),
              html.createDomElement("labeled-toggle", {
                id: "ribbon-hand-turn-angle-only-toggle",
                label: translate("sidebar.presets.hand-turn-angle-only"),
              }),
            ]
          ),
        },
        {
          id: "snapping-accordion-item",
          label: "Snapping",
          open: false,
          content: html.div({}, [
            ...snappingDebugRows(
              SNAPPING_TUNING_CONTROLS.filter((control) =>
                SNAPPING_EXPOSED_PATHS.includes(control.path)
              )
            ),
            html.div({ class: "row-group-title" }, ["Modifiers"]),
            ...snappingDebugRows(MOD_SNAP_CONTROLS),
          ]),
        },
        {
          id: "tools-settings-accordion-item",
          label: "Tools",
          open: false,
          content: html.div({}, [
            // Alt with X or C slides tension points; same setting as the scale.
            html.createDomElement("labeled-toggle", {
              id: "tension-drag-slide-both-toggle",
              label: "X / C drag, Alt: slide both tension points",
            }),
            html.createDomElement("labeled-toggle", {
              id: "simplify-masters-together-toggle",
              label: translate("action.simplify-contour.masters-together"),
            }),
            html.createDomElement("labeled-toggle", {
              id: "whole-glyph-without-selection-toggle",
              label: "Nothing selected: simplify, balance, harmonize whole glyph",
              title:
                "Simplify, balance and harmonize work on the whole glyph when nothing is selected",
            }),
          ]),
        },
      ],
      ACCORDION_OPEN_STORAGE_PREFIX
    );
    persistAccordionOpenState(this.visualAccordion, ACCORDION_OPEN_STORAGE_PREFIX);

    this.debugAccordion = new Accordion();
    this.debugAccordion.items = restoreAccordionOpenState(
      [
        {
          id: "speedpunk-accordion-item",
          label: translate("sidebar.designspace-navigation.speedpunk"),
          open: false,
          auxiliaryHeaderElement: this._makeVisualHeaderToggle(
            "speedpunk-header-toggle"
          ),
          content: html.div(
            {
              id: "speedpunk-content",
            },
            [
              sliderField({
                id: "speedpunk-peak-height-input",
                defaultValue: SPEEDPUNK_PEAK_HEIGHT_DEFAULT_UPM,
                label: translate(
                  "sidebar.designspace-navigation.speedpunk.peak-height"
                ),
                minValue: SPEEDPUNK_PEAK_HEIGHT_MIN_UPM,
                maxValue: SPEEDPUNK_PEAK_HEIGHT_MAX_UPM,
                integer: true,
              }),
              sliderField({
                id: "speedpunk-color-tight-turn-input",
                defaultValue: SPEEDPUNK_COLOR_TIGHT_TURN_DEFAULT_DEGREES,
                label: translate(
                  "sidebar.designspace-navigation.speedpunk.color-tight-turn"
                ),
                minValue: SPEEDPUNK_COLOR_TURN_MIN_DEGREES,
                maxValue: SPEEDPUNK_COLOR_TURN_MAX_DEGREES,
                integer: true,
              }),
              sliderField({
                id: "speedpunk-reference-turn-input",
                defaultValue: SPEEDPUNK_REFERENCE_TURN_DEFAULT_DEGREES,
                label: translate(
                  "sidebar.designspace-navigation.speedpunk.reference-turn"
                ),
                minValue: SPEEDPUNK_REFERENCE_TURN_MIN_DEGREES,
                maxValue: SPEEDPUNK_REFERENCE_TURN_MAX_DEGREES,
                integer: true,
              }),
              sliderField({
                id: "speedpunk-sharpness-input",
                defaultValue: SPEEDPUNK_SHARPNESS_DEFAULT,
                label: translate("sidebar.designspace-navigation.speedpunk.sharpness"),
                minValue: SPEEDPUNK_SHARPNESS_MIN,
                maxValue: SPEEDPUNK_SHARPNESS_MAX,
                step: 0.1,
                integer: false,
              }),
              sliderField({
                id: "speedpunk-color-flat-turn-input",
                defaultValue: SPEEDPUNK_COLOR_FLAT_TURN_DEFAULT_DEGREES,
                label: translate(
                  "sidebar.designspace-navigation.speedpunk.color-flat-turn"
                ),
                minValue: SPEEDPUNK_COLOR_TURN_MIN_DEGREES,
                maxValue: SPEEDPUNK_COLOR_TURN_MAX_DEGREES,
                integer: true,
              }),
              sliderField({
                id: "speedpunk-opacity-input",
                defaultValue: SPEEDPUNK_OPACITY_DEFAULT,
                label: translate("sidebar.designspace-navigation.speedpunk.opacity"),
                minValue: SPEEDPUNK_OPACITY_MIN,
                maxValue: SPEEDPUNK_OPACITY_MAX,
                step: 0.05,
                integer: false,
              }),
            ]
          ),
        },
        {
          id: "labels-debug-accordion-item",
          label: "Labels",
          open: false,
          content: tuningControlsContent("labels-debug", LABEL_DEBUG_CONTROLS),
        },
        {
          id: "tunni-debug-accordion-item",
          label: "Tunni",
          open: false,
          content: tuningControlsContent("tunni-debug", TUNNI_DEBUG_CONTROLS),
        },
        {
          id: "snapping-debug-accordion-item",
          label: "Snapping",
          open: false,
          content: html.div({}, [
            ...snappingDebugRows(
              SNAPPING_TUNING_CONTROLS.filter(
                (control) => !SNAPPING_EXPOSED_PATHS.includes(control.path)
              )
            ),
            debugResetButton("snapping-debug-reset"),
            // Fixed height so changing line counts do not reflow the sliders.
            html.div(
              {
                id: "snapping-debug-readout",
                style: `
                flex: none;
                font: var(--ui-text-label-xs);
                letter-spacing: var(--ui-tracking);
                color: var(--text-base-basic-3);
                white-space: pre;
                overflow: hidden;
                padding-top: 8px;
                border-top: 1px solid var(--line-base-basic-1);
                height: 15em;
              `,
              },
              ["no snap"]
            ),
          ]),
        },
      ],
      ACCORDION_OPEN_STORAGE_PREFIX
    );
    persistAccordionOpenState(this.debugAccordion, ACCORDION_OPEN_STORAGE_PREFIX);

    // Shown in the Debug panel (panel-debug.js).
    this.displayCard = this._buildDisplayCard();
    this.accordion.setAttribute("switch", "");

    return html.div({ class: "panel" }, [
      html.div({ class: "card-column panel-section--flex" }, [
        this._buildPhraseSection(),
        html.div({ class: "card" }, [
          html.div({ class: "card-heading" }, ["font"]),
          this.accordion,
        ]),
        this.displayCard,
        this._buildNoteCard(),
      ]),
    ]);
  }

  _buildNoteCard() {
    this.glyphNoteHeader = html.div({ class: "section-label" });
    this.glyphNoteInput = html.createDomElement("ui-text-input", { multiline: true });
    this.glyphNoteInput.addEventListener("change", () => {
      if (this._glyphNoteGlyphName) {
        saveGlyphNote(
          this._glyphNoteGlyphName,
          this.editorController.sceneController,
          this.glyphNoteInput.value
        );
      }
    });
    return html.div({ class: "card" }, [
      html.div({ class: "card-heading-row" }, [
        html.div({ class: "card-heading" }, ["note"]),
        this.glyphNoteHeader,
      ]),
      this.glyphNoteInput,
    ]);
  }

  async _updateGlyphNote() {
    const varGlyph = (await this.sceneModel.getSelectedVariableGlyphController())
      ?.glyph;
    this._glyphNoteGlyphName = varGlyph?.name;
    this.glyphNoteHeader.textContent = varGlyph
      ? varGlyph.name
      : translate("sidebar.glyph-note.no-glyph-selected");
    this.glyphNoteInput.value = varGlyph?.customData["fontra.glyph.note"] ?? "";
    this.glyphNoteInput.disabled = !varGlyph;
  }

  get glyphAxesElement() {
    return this.accordion.querySelector("#glyph-axes");
  }

  get glyphAxesAccordionItem() {
    return this.accordion.querySelector("#glyph-axes-accordion-item");
  }

  get glyphSourcesAccordionItem() {
    return this.accordion.querySelector("#glyph-sources-accordion-item");
  }

  get glyphLayersAccordionItem() {
    return this.accordion.querySelector("#glyph-layers-accordion-item");
  }

  get coarseGridContent() {
    return this.displayCard.querySelector("#coarse-grid-content");
  }

  get coarseGridSpacingInput() {
    return this.displayCard.querySelector("#coarse-grid-spacing-input");
  }

  get coarseGridCustomToggle() {
    return this.displayCard.querySelector("#coarse-grid-custom-toggle");
  }

  get coarseGridCustomFields() {
    return this.displayCard.querySelector("#coarse-grid-custom-fields");
  }

  get coarseGridBaseInput() {
    return this.displayCard.querySelector("#coarse-grid-base-input");
  }

  get coarseGridIncrementInput() {
    return this.displayCard.querySelector("#coarse-grid-increment-input");
  }

  get speedPunkHeaderToggle() {
    return this._settingsQuery("#speedpunk-header-toggle");
  }

  get speedPunkContent() {
    return this._settingsQuery("#speedpunk-content");
  }

  get speedPunkPeakHeightInput() {
    return this._settingsQuery("#speedpunk-peak-height-input");
  }

  get speedPunkReferenceTurnInput() {
    return this._settingsQuery("#speedpunk-reference-turn-input");
  }

  get speedPunkColorFlatTurnInput() {
    return this._settingsQuery("#speedpunk-color-flat-turn-input");
  }

  get speedPunkColorTightTurnInput() {
    return this._settingsQuery("#speedpunk-color-tight-turn-input");
  }

  get speedPunkSharpnessInput() {
    return this._settingsQuery("#speedpunk-sharpness-input");
  }

  get speedPunkOpacityInput() {
    return this._settingsQuery("#speedpunk-opacity-input");
  }

  _settingsQuery(selector) {
    return (
      this.visualAccordion.querySelector(selector) ??
      this.debugAccordion.querySelector(selector)
    );
  }

  _buildGridLookAccordionItem() {
    const model = applicationSettingsController.model;
    const field = (key, label, { min, max, step = 1 }) => {
      const element = sliderField({
        label,
        minValue: min,
        maxValue: max,
        step,
        integer: step >= 1,
      });
      element.value = model[key];
      element.addEventListener("change", (event) => {
        model[key] = event.detail.value;
        this.editorController.canvasController.requestUpdate();
      });
      return element;
    };
    // Ten greys, the picked one ringed; inline styles since the card lives in the Settings panel.
    const swatches = (key, label) => {
      const row = html.div({ style: "display: flex; flex-wrap: wrap;" });
      const paint = () => {
        for (const swatch of row.children) {
          swatch.style.borderColor =
            swatch.dataset.color === model[key]
              ? "var(--line-color-lime-basic-2)"
              : "transparent";
        }
      };
      for (const color of GRID_COLORS) {
        const swatch = html.div(
          {
            "data-color": color,
            "style":
              "padding: 3px; border: 1px solid transparent; border-radius: 6px; cursor: pointer;",
          },
          [
            html.div({
              style: `width: 24px; height: 24px; border-radius: 3px; background: ${color};`,
            }),
          ]
        );
        swatch.onclick = () => {
          model[key] = color;
          paint();
          this.editorController.canvasController.requestUpdate();
        };
        row.appendChild(swatch);
      }
      paint();
      return html.div({ class: "ds-field" }, [
        html.div({ class: "section-label" }, [label]),
        row,
      ]);
    };
    const size = { min: 1, max: 12 };
    return {
      id: "grid-look-accordion-item",
      label: "Grid",
      open: false,
      content: html.div({}, [
        swatches("gridFineColor", "Fine"),
        swatches("gridCoarseColor", "Coarse"),
        field("gridSize", "Size (px)", size),
        field("gridCrossArmLength", "Cross arm length (px)", size),
      ]),
    };
  }

  _setupSecondaryGridControls() {
    const model = applicationSettingsController.model;
    const control = this.displayCard.querySelector("#secondary-grid-multiplier");
    control.value = String(model.coarseGridSecondaryMultiplier || 0);
    control.addEventListener("change", (event) => {
      model.coarseGridSecondaryMultiplier = Number(event.detail.value);
      this.editorController.canvasController.requestUpdate();
    });
    applicationSettingsController.addKeyListener(
      "coarseGridSecondaryMultiplier",
      (event) => {
        const value = String(event.newValue || 0);
        if (control.value !== value) {
          control.value = value;
        }
        this.editorController.canvasController.requestUpdate();
      }
    );
  }

  _readCoarseGridSettingsFromApp() {
    const model = applicationSettingsController.model;
    const custom = !!model.coarseGridCustom;
    const base = normalizeCoarseGridBase(model.coarseGridBase);
    const increment = normalizeCoarseGridIncrement(model.coarseGridIncrement);
    const values = buildCoarseGridValues({ custom, base, increment });
    const spacing = snapCoarseGridSpacing(model.coarseGridDefaultSpacing, values);
    return { custom, base, increment, spacing };
  }

  _persistCoarseGridSettings() {
    const settings = this._coarseGridSettings;
    const model = applicationSettingsController.model;
    this._isPersistingCoarseGridSettings = true;
    try {
      model.coarseGridCustom = !!settings.custom;
      model.coarseGridBase = normalizeCoarseGridBase(settings.base);
      model.coarseGridIncrement = normalizeCoarseGridIncrement(settings.increment);
      model.coarseGridDefaultSpacing = settings.spacing;
    } finally {
      this._isPersistingCoarseGridSettings = false;
    }
  }

  _updateCoarseGridCustomFieldsVisibility() {
    const fields = this.coarseGridCustomFields;
    if (fields) {
      fields.style.display = this._coarseGridSettings.custom ? "flex" : "none";
    }
  }

  _syncCoarseGridControls() {
    const settings = this._coarseGridSettings;
    const values = buildCoarseGridValues(settings);
    const spacing = snapCoarseGridSpacing(settings.spacing, values);

    this._isApplyingCoarseGridSettings = true;
    try {
      const spacingInput = this.coarseGridSpacingInput;
      if (spacingInput) {
        spacingInput.values = values;
        spacingInput.minValue = values[0];
        spacingInput.maxValue = values[values.length - 1];
        spacingInput.defaultValue = values[Math.min(1, values.length - 1)];
        spacingInput.value = spacing;
      }
      if (this.coarseGridCustomToggle) {
        this.coarseGridCustomToggle.value = settings.custom ? "on" : "off";
      }
      if (this.coarseGridBaseInput) {
        this.coarseGridBaseInput.value = settings.base;
      }
      if (this.coarseGridIncrementInput) {
        this.coarseGridIncrementInput.value = settings.increment;
      }
      this._updateCoarseGridCustomFieldsVisibility();
      window.coarseGridValues = values;
      this.sceneSettingsController.setItem("coarseGridSpacing", spacing, {
        senderID: this,
      });
      this._coarseGridSettings = { ...settings, spacing };
    } finally {
      this._isApplyingCoarseGridSettings = false;
    }
  }

  _setupCoarseGridControls() {
    this._coarseGridSettings = this._readCoarseGridSettingsFromApp();
    this._syncCoarseGridControls();
    this._persistCoarseGridSettings();

    const spacingInput = this.coarseGridSpacingInput;
    if (spacingInput) {
      // Scrubs freely; the grid takes the nearest allowed spacing.
      spacingInput.addEventListener("change", (event) => {
        const spacing = snapCoarseGridSpacing(
          event.detail.value,
          buildCoarseGridValues(this._coarseGridSettings)
        );
        spacingInput.value = spacing;
        this._coarseGridSettings = { ...this._coarseGridSettings, spacing };
        this.sceneSettingsController.setItem("coarseGridSpacing", spacing, {
          senderID: this,
        });
        this._persistCoarseGridSettings();
      });
    }

    const customToggle = this.coarseGridCustomToggle;
    if (customToggle) {
      customToggle.addEventListener("change", (event) => {
        const custom = event.detail.value === "on";
        const values = buildCoarseGridValues({
          ...this._coarseGridSettings,
          custom,
        });
        const spacing = snapCoarseGridSpacing(
          this.sceneSettings.coarseGridSpacing,
          values
        );
        this._coarseGridSettings = {
          ...this._coarseGridSettings,
          custom,
          spacing,
        };
        this._syncCoarseGridControls();
        this._persistCoarseGridSettings();
        this.editorController.canvasController.requestUpdate();
      });
    }

    const onPresetInput = () => {
      const base = normalizeCoarseGridBase(Number(this.coarseGridBaseInput?.value));
      const increment = normalizeCoarseGridIncrement(
        Number(this.coarseGridIncrementInput?.value)
      );
      const values = buildCoarseGridValues({
        ...this._coarseGridSettings,
        base,
        increment,
      });
      const spacing = snapCoarseGridSpacing(
        this.sceneSettings.coarseGridSpacing,
        values
      );
      this._coarseGridSettings = {
        ...this._coarseGridSettings,
        base,
        increment,
        spacing,
      };
      this._syncCoarseGridControls();
      this._persistCoarseGridSettings();
    };
    if (this.coarseGridBaseInput) {
      this.coarseGridBaseInput.addEventListener("change", onPresetInput);
    }
    if (this.coarseGridIncrementInput) {
      this.coarseGridIncrementInput.addEventListener("change", onPresetInput);
    }

    this._setupSecondaryGridControls();
    this._refreshGridPresets();

    // Presets panel writes settings directly and the controls follow; the panel's own writes are skipped.
    applicationSettingsController.addKeyListener(
      ["coarseGridCustom", "coarseGridBase", "coarseGridIncrement"],
      () => {
        if (this._isPersistingCoarseGridSettings) {
          return;
        }
        this._coarseGridSettings = {
          ...this._readCoarseGridSettingsFromApp(),
          spacing: this.sceneSettings.coarseGridSpacing,
        };
        this._syncCoarseGridControls();
        this._persistCoarseGridSettings();
        this.editorController.canvasController.requestUpdate();
      }
    );

    this.sceneSettingsController.addKeyListener("coarseGridSpacing", (event) => {
      if (this._isApplyingCoarseGridSettings || event.senderInfo?.senderID === this) {
        return;
      }
      const values = buildCoarseGridValues(this._coarseGridSettings);
      const spacing = snapCoarseGridSpacing(event.newValue, values);
      this._coarseGridSettings = { ...this._coarseGridSettings, spacing };
      if (this.coarseGridSpacingInput) {
        this.coarseGridSpacingInput.value = spacing;
      }
      if (spacing !== event.newValue) {
        this.sceneSettingsController.setItem("coarseGridSpacing", spacing, {
          senderID: this,
        });
      }
      this._persistCoarseGridSettings();
    });
  }

  // The header toggle drives fontra.point.labels and freezes the checkboxes, which bind to the label settings and follow outside writes.

  _normalizeSpeedPunkPeakHeightUpm(value) {
    if (!Number.isFinite(value)) return SPEEDPUNK_PEAK_HEIGHT_DEFAULT_UPM;
    return Math.max(
      SPEEDPUNK_PEAK_HEIGHT_MIN_UPM,
      Math.min(SPEEDPUNK_PEAK_HEIGHT_MAX_UPM, Math.round(value))
    );
  }

  _normalizeSpeedPunkReferenceTurnDegrees(value) {
    if (!Number.isFinite(value)) return SPEEDPUNK_REFERENCE_TURN_DEFAULT_DEGREES;
    return Math.max(
      SPEEDPUNK_REFERENCE_TURN_MIN_DEGREES,
      Math.min(SPEEDPUNK_REFERENCE_TURN_MAX_DEGREES, Math.round(value))
    );
  }

  _normalizeSpeedPunkColorTurnDegrees(value, fallback) {
    if (!Number.isFinite(value)) return fallback;
    return Math.max(
      SPEEDPUNK_COLOR_TURN_MIN_DEGREES,
      Math.min(SPEEDPUNK_COLOR_TURN_MAX_DEGREES, Math.round(value))
    );
  }

  _normalizeSpeedPunkSharpness(value) {
    if (!Number.isFinite(value)) return SPEEDPUNK_SHARPNESS_DEFAULT;
    return Math.max(SPEEDPUNK_SHARPNESS_MIN, Math.min(SPEEDPUNK_SHARPNESS_MAX, value));
  }

  _normalizeSpeedPunkOpacity(value) {
    if (!Number.isFinite(value)) return SPEEDPUNK_OPACITY_DEFAULT;
    return Math.max(SPEEDPUNK_OPACITY_MIN, Math.min(SPEEDPUNK_OPACITY_MAX, value));
  }

  _readSpeedPunkSettingsFromApp() {
    const model = applicationSettingsController.model;
    return {
      peakHeightUpm: this._normalizeSpeedPunkPeakHeightUpm(
        model.speedPunkPeakHeightUpm
      ),
      referenceTurnDegrees: this._normalizeSpeedPunkReferenceTurnDegrees(
        model.speedPunkReferenceTurnDegrees
      ),
      colorFlatTurnDegrees: this._normalizeSpeedPunkColorTurnDegrees(
        model.speedPunkColorFlatTurnDegrees,
        SPEEDPUNK_COLOR_FLAT_TURN_DEFAULT_DEGREES
      ),
      colorTightTurnDegrees: this._normalizeSpeedPunkColorTurnDegrees(
        model.speedPunkColorTightTurnDegrees,
        SPEEDPUNK_COLOR_TIGHT_TURN_DEFAULT_DEGREES
      ),
      sharpness: this._normalizeSpeedPunkSharpness(model.speedPunkSharpness),
      opacity: this._normalizeSpeedPunkOpacity(model.speedPunkOpacity),
    };
  }

  _persistSpeedPunkSettings() {
    const settings = this._speedPunkSettings;
    const model = applicationSettingsController.model;
    model.speedPunkPeakHeightUpm = settings.peakHeightUpm;
    model.speedPunkReferenceTurnDegrees = settings.referenceTurnDegrees;
    model.speedPunkColorFlatTurnDegrees = settings.colorFlatTurnDegrees;
    model.speedPunkColorTightTurnDegrees = settings.colorTightTurnDegrees;
    model.speedPunkSharpness = settings.sharpness;
    model.speedPunkOpacity = settings.opacity;
  }

  _updateSpeedPunkControlsEnabled() {
    const enabled =
      !!this.editorController.visualizationLayersSettings.model["fontra.curvature"];
    setContainerFrozen(this.speedPunkContent, !enabled);
  }

  _syncSpeedPunkControls() {
    const settings = this._speedPunkSettings;
    if (this.speedPunkPeakHeightInput) {
      this.speedPunkPeakHeightInput.value = settings.peakHeightUpm;
    }
    if (this.speedPunkReferenceTurnInput) {
      this.speedPunkReferenceTurnInput.value = settings.referenceTurnDegrees;
    }
    if (this.speedPunkColorFlatTurnInput) {
      this.speedPunkColorFlatTurnInput.value = settings.colorFlatTurnDegrees;
    }
    if (this.speedPunkColorTightTurnInput) {
      this.speedPunkColorTightTurnInput.value = settings.colorTightTurnDegrees;
    }
    if (this.speedPunkSharpnessInput) {
      this.speedPunkSharpnessInput.value = settings.sharpness;
    }
    if (this.speedPunkOpacityInput) {
      this.speedPunkOpacityInput.value = settings.opacity;
    }
    this.sceneSettingsController.setItem(
      "speedPunkPeakHeightUpm",
      settings.peakHeightUpm,
      { senderID: this }
    );
    this.sceneSettingsController.setItem(
      "speedPunkReferenceTurnDegrees",
      settings.referenceTurnDegrees,
      { senderID: this }
    );
    this.sceneSettingsController.setItem(
      "speedPunkColorFlatTurnDegrees",
      settings.colorFlatTurnDegrees,
      { senderID: this }
    );
    this.sceneSettingsController.setItem(
      "speedPunkColorTightTurnDegrees",
      settings.colorTightTurnDegrees,
      { senderID: this }
    );
    this.sceneSettingsController.setItem("speedPunkSharpness", settings.sharpness, {
      senderID: this,
    });
    this.sceneSettingsController.setItem("speedPunkOpacity", settings.opacity, {
      senderID: this,
    });
    this._updateSpeedPunkControlsEnabled();
  }

  // Controls bind to their layer's switch. The toggle is the kind's main switch: off freezes the checks below. Generated toggles read on only in gizmo mode.
  _setupTunniControls() {
    const settings = this.editorController.visualizationLayersSettings;
    const find = (id) => this._settingsQuery(`#${id}`);
    for (const kind of Object.keys(TUNNI_KINDS)) {
      const keys = TUNNI_KINDS[kind];
      const toggle = find(`tunni-${kind}-toggle`);
      const checks = [
        [find(`tunni-${kind}-on-curve`), keys.onCurve],
        [find(`tunni-${kind}-label`), keys.labels],
      ];
      const sync = () => {
        const main = isTunniControlLive(settings.model, kind, "curvature");
        toggle.checked = main;
        for (const [check, key] of checks) {
          check.checked = settings.model[key] === true;
          check.disabled = !main;
        }
      };
      toggle.addEventListener("change", () => {
        settings.model[keys.curvature] = !!toggle.checked;
      });
      for (const [check, key] of checks) {
        check.addEventListener("change", () => {
          settings.model[key] = !!check.checked;
        });
      }
      settings.addKeyListener(
        [keys.curvature, keys.onCurve, keys.labels, TUNNI_SETTINGS.generatedMode],
        sync
      );
      sync();
    }
  }

  _setupTunniLabelsAlwaysVisibleToggle() {
    const toggle = this._settingsQuery("#tunni-labels-always-visible-toggle");
    const key = "tunniLabelsAlwaysVisible";
    toggle.checked = !!applicationSettingsController.model[key];
    toggle.addEventListener("change", () => {
      applicationSettingsController.model[key] = !!toggle.checked;
      this.sceneController.canvasController.requestUpdate();
    });
    applicationSettingsController.addKeyListener(key, (event) => {
      toggle.checked = !!event.newValue;
    });
  }

  _setupRibbonVisualControls() {
    const settings = applicationSettingsController;
    const redraw = () => this.sceneController.canvasController.requestUpdate();
    const bind = (id, key, fromEvent) => {
      const element = this._settingsQuery(`#${id}`);
      const sync = () => {
        if (element.localName === "labeled-toggle") {
          element.checked = !!settings.model[key];
        } else {
          element.value = settings.model[key];
        }
      };
      sync();
      element.addEventListener("change", (event) => {
        settings.model[key] = fromEvent(event, element);
      });
      settings.addKeyListener(key, () => {
        sync();
        redraw();
      });
    };
    const fromToggle = (_event, element) => !!element.checked;
    const fromNumber = (event) =>
      Math.min(12, Math.max(0.5, Number(event.detail.value)));
    bind("ribbon-show-generated-toggle", "ribbonShowGeneratedGeometry", fromToggle);
    bind("ribbon-speedpunk-toggle", "ribbonSpeedPunk", fromToggle);
    bind("ribbon-width-input", "ribbonCenterlineWidth", fromNumber);
    bind(
      "ribbon-width-ungenerated-input",
      "ribbonCenterlineWidthUngenerated",
      fromNumber
    );
    bind("ribbon-edge-points-opacity-input", "ribbonEdgePointsOpacity", (event) =>
      Math.min(100, Math.max(0, Math.round(Number(event.detail.value) || 0)))
    );
    bind("tension-drag-slide-both-toggle", "slideBothTensionPoints", fromToggle);
    bind("ribbon-hand-turn-angle-only-toggle", "ribbonHandTurnKeepsLength", fromToggle);
    bind(
      "whole-glyph-without-selection-toggle",
      "pathOperationsWholeGlyphWithoutSelection",
      fromToggle
    );
    // Missing means "together".
    const together = this._settingsQuery("#simplify-masters-together-toggle");
    together.checked = settings.model.simplifyMastersTogether !== false;
    together.addEventListener("change", () => {
      settings.model.simplifyMastersTogether = together.checked;
    });
    settings.addKeyListener("simplifyMastersTogether", (event) => {
      together.checked = event.newValue !== false;
    });

    // The stored outline updates only on the next ribbon edit.
    const warning = this._settingsQuery("#ribbon-point-removal-warning");
    const showWarning = () => {
      warning.hidden = !(
        settings.model.ribbonRemoveCollapsedPoints ||
        settings.model.ribbonSimplifyEasing
      );
    };
    showWarning();
    bind("ribbon-remove-collapsed-toggle", "ribbonRemoveCollapsedPoints", fromToggle);
    bind("ribbon-simplify-easing-toggle", "ribbonSimplifyEasing", fromToggle);
    bind("ribbon-terminal-auto-turn-toggle", "ribbonTerminalAutoTurn", fromToggle);
    settings.addKeyListener(
      ["ribbonRemoveCollapsedPoints", "ribbonSimplifyEasing", "ribbonTerminalAutoTurn"],
      () => {
        showWarning();
        this._regenerateOpenRibbonGlyph();
      }
    );
  }

  async _regenerateOpenRibbonGlyph() {
    const glyphName = this.sceneController.sceneSettings?.selectedGlyphName;
    if (!glyphName || this.fontController.readOnly) {
      return;
    }
    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        for (const layer of Object.values(glyph.layers || {})) {
          if (getRibbonData(layer.glyph)) {
            editRibbon(layer.glyph, () => {});
          }
        }
        return translate("sidebar.ribbon-parameters.undo.set-defaults");
      },
      this,
      false
    );
  }

  _setupTunniDebugControls() {
    this._setupTuningControls({
      prefix: "tunni-debug",
      controls: TUNNI_DEBUG_CONTROLS,
      tuning: TUNNI_GIZMO_TUNING,
      defaults: TUNNI_GIZMO_TUNING_DEFAULTS,
      settingsKey: "tunniGizmoTuning",
    });
  }

  _setupLabelDebugControls() {
    this._setupTuningControls({
      prefix: "labels-debug",
      controls: LABEL_DEBUG_CONTROLS,
      tuning: LABEL_TUNING,
      defaults: LABEL_TUNING_DEFAULTS,
      settingsKey: "labelTuning",
    });
  }

  // Live tuning object, sliders and stored setting: applied at start, written through on change, canvas redrawn.
  _setupTuningControls({ prefix, controls, tuning, defaults, settingsKey }) {
    const stored = applicationSettingsController.model[settingsKey] || {};
    for (const control of controls) {
      if (Number.isFinite(stored[control.key])) {
        tuning[control.key] = stored[control.key];
      }
    }
    const sync = () => {
      for (const control of controls) {
        const field = this._settingsQuery(`#${prefix}-${control.key}`);
        if (field) {
          field.value = tuning[control.key];
        }
      }
    };
    const persist = () => {
      applicationSettingsController.model[settingsKey] = { ...tuning };
      this.sceneController.canvasController.requestUpdate();
    };
    for (const control of controls) {
      this._settingsQuery(`#${prefix}-${control.key}`)?.addEventListener(
        "change",
        (event) => {
          tuning[control.key] = Number(event.detail.value);
          sync();
          persist();
        }
      );
    }
    this._settingsQuery(`#${prefix}-reset`)?.addEventListener("click", () => {
      Object.assign(tuning, defaults);
      sync();
      persist();
    });
    sync();
  }

  _setupSnappingDebugControls() {
    const stored = applicationSettingsController.model.snapDebugParameters || {};
    for (const [path, value] of Object.entries(stored)) {
      if (Number.isFinite(value)) {
        setSnapParameter(path, value);
      }
    }

    const persist = () => {
      const values = {};
      for (const control of SNAPPING_DEBUG_CONTROLS) {
        values[control.path] = readSnapParameter(control.path);
      }
      applicationSettingsController.model.snapDebugParameters = values;
    };

    const syncOne = (control) => {
      const id = control.path.replace(".", "-");
      const input = this._settingsQuery(`#snapping-debug-${id}`);
      const value = readSnapParameter(control.path);
      if (input) {
        if (control.type === "toggle") {
          input.checked = !!value;
        } else {
          // Rounded to the step (0.55 * 100 = 55.00000000000001).
          input.value = control.scale
            ? Math.round((value * control.scale) / control.step) * control.step
            : value;
          // Shows the resulting pixels beside each per-kind reach multiple.
          if (control.path.startsWith("reaches.")) {
            input.note = `${Math.round(value * SNAP_PARAMETERS.reachPixels)}px`;
          }
        }
      }
    };

    const refreshShortCutLabels = () => {
      for (const control of SNAPPING_DEBUG_CONTROLS) {
        if (control.shortCutAction) {
          const id = control.path.replace(".", "-");
          this._settingsQuery(`#snapping-debug-${id}`).label =
            snappingControlLabel(control);
        }
      }
    };
    refreshShortCutLabels();
    addActionInfoListener(refreshShortCutLabels);

    for (const control of SNAPPING_DEBUG_CONTROLS) {
      syncOne(control);
      const id = control.path.replace(".", "-");
      const input = this._settingsQuery(`#snapping-debug-${id}`);
      if (!input) {
        continue;
      }
      // "change" fires on every drag move, so the canvas follows.
      input.addEventListener("change", (event) => {
        setSnapParameter(
          control.path,
          control.type === "toggle"
            ? input.checked
              ? 1
              : 0
            : Number(event.detail.value) / (control.scale ?? 1)
        );
        // All rows: the master reach changes every pixel figure.
        SNAPPING_DEBUG_CONTROLS.forEach(syncOne);
        persist();
        this.editorController.canvasController.requestUpdate();
      });
    }

    const resetButton = this._settingsQuery("#snapping-debug-reset");
    resetButton?.addEventListener("click", () => {
      resetSnapParameters();
      SNAPPING_DEBUG_CONTROLS.forEach(syncOne);
      persist();
      this.editorController.canvasController.requestUpdate();
    });

    // Two writers (panel and keys): outside writes re-sync and persist.
    subscribeSnapParameters(() => {
      SNAPPING_DEBUG_CONTROLS.forEach(syncOne);
      persist();
    });

    this._startSnappingDebugReadout();
  }

  // Polls the live gesture per frame while open.
  _startSnappingDebugReadout() {
    const element = this._settingsQuery("#snapping-debug-readout");
    if (!element) {
      return;
    }
    // Stops when not visible.
    let frame = null;
    const tick = () => {
      const text = this._formatSnappingReadout();
      if (element.textContent !== text) {
        element.textContent = text;
      }
      frame = requestAnimationFrame(tick);
    };
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && frame === null) {
        frame = requestAnimationFrame(tick);
      } else if (!entry.isIntersecting && frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
    }).observe(element);
  }

  _formatSnappingReadout() {
    const readout = this.sceneController?.sceneModel?.snapDebugReadout;
    if (!readout) {
      return "no snap";
    }
    const lines = [
      `candidates ${readout.candidateCount}`,
      `freedom    ${readout.freedom}`,
      `winner     ${readout.winningKind || "-"}`,
      `target     ${readout.target || "-"}`,
      `source     ${readout.source || "-"}`,
      `pull       ${readout.winningPull.toFixed(3)}`,
      "",
    ];
    const byKind = Object.entries(readout.byKind).sort((a, b) => b[1] - a[1]);
    for (const [kind, pull] of byKind) {
      lines.push(`${kind.padEnd(28)} ${pull.toFixed(3)}`);
    }
    return lines.join("\n");
  }

  _setupSpeedPunkControls() {
    this._speedPunkSettings = this._readSpeedPunkSettingsFromApp();
    this._syncSpeedPunkControls();
    this._persistSpeedPunkSettings();

    // "change" fires on every scrub move.
    const bindNumberInput = (field, normalize, appKey, sceneKey) => {
      if (!field) return;
      field.addEventListener("change", (event) => {
        const value = normalize(event.detail.value);
        this._speedPunkSettings = {
          ...this._speedPunkSettings,
          [appKey]: value,
        };
        field.value = value;
        this.sceneSettingsController.setItem(sceneKey, value, { senderID: this });
        this._persistSpeedPunkSettings();
      });
    };

    bindNumberInput(
      this.speedPunkPeakHeightInput,
      (value) => this._normalizeSpeedPunkPeakHeightUpm(value),
      "peakHeightUpm",
      "speedPunkPeakHeightUpm"
    );
    bindNumberInput(
      this.speedPunkReferenceTurnInput,
      (value) => this._normalizeSpeedPunkReferenceTurnDegrees(value),
      "referenceTurnDegrees",
      "speedPunkReferenceTurnDegrees"
    );
    bindNumberInput(
      this.speedPunkColorFlatTurnInput,
      (value) =>
        this._normalizeSpeedPunkColorTurnDegrees(
          value,
          SPEEDPUNK_COLOR_FLAT_TURN_DEFAULT_DEGREES
        ),
      "colorFlatTurnDegrees",
      "speedPunkColorFlatTurnDegrees"
    );
    bindNumberInput(
      this.speedPunkColorTightTurnInput,
      (value) =>
        this._normalizeSpeedPunkColorTurnDegrees(
          value,
          SPEEDPUNK_COLOR_TIGHT_TURN_DEFAULT_DEGREES
        ),
      "colorTightTurnDegrees",
      "speedPunkColorTightTurnDegrees"
    );
    bindNumberInput(
      this.speedPunkSharpnessInput,
      (value) => this._normalizeSpeedPunkSharpness(value),
      "sharpness",
      "speedPunkSharpness"
    );
    bindNumberInput(
      this.speedPunkOpacityInput,
      (value) => this._normalizeSpeedPunkOpacity(value),
      "opacity",
      "speedPunkOpacity"
    );

    const toggle = this.speedPunkHeaderToggle;
    if (toggle) {
      const visualizationSettings = this.editorController.visualizationLayersSettings;
      toggle.checked = !!visualizationSettings.model["fontra.curvature"];
      this._updateSpeedPunkControlsEnabled();
      toggle.addEventListener("change", () => {
        visualizationSettings.model["fontra.curvature"] = !!toggle.checked;
        this._updateSpeedPunkControlsEnabled();
      });
      visualizationSettings.addKeyListener("fontra.curvature", (event) => {
        toggle.checked = !!event.newValue;
        this._updateSpeedPunkControlsEnabled();
      });
    }
  }

  setup() {
    this._updateFontAxes();

    const updateGlyphNote = throttleCalls(() => this._updateGlyphNote(), 100);
    this.sceneSettingsController.addKeyListener(
      ["selectedGlyphName", "selection"],
      updateGlyphNote
    );
    this.sceneController.addCurrentGlyphChangeListener(updateGlyphNote);
    updateGlyphNote();
    this.glyphAxesElement.values = this.sceneSettings.glyphLocation;

    this.glyphAxesElement.addEventListener(
      "locationChanged",
      scheduleCalls((event) => {
        this.sceneController.scrollAdjustBehavior =
          this.getScrollAdjustBehavior("pin-glyph-center");
        this.sceneController.autoViewBox = false;
        this.sceneSettingsController.setItem(
          "glyphLocation",
          { ...this.glyphAxesElement.values },
          { senderID: this }
        );
      })
    );

    this.sceneSettingsController.addKeyListener(
      ["selectedGlyph", "selectedGlyphName"],
      async (event) => {
        await this._updateGlyphAxes();
        await this._updateSources();
        await this._updateInterpolationErrorInfo();
        await this._updateSourceLayersList();
      }
    );

    this.sceneController.addCurrentGlyphChangeListener(
      scheduleCalls(async (event) => {
        await this._updateGlyphAxes();
        await this._updateSources();
        await this._updateInterpolationErrorInfo();
        await this._updateSourceLayersList();
      }, 100)
    );

    this.sceneSettingsController.addKeyListener(
      ["fontLocationSourceMapped", "glyphLocation"],
      async (event) => {
        await this.updateSourceListSelectionFromLocation();
        await this._updateRemoveSourceButtonState();
        await this._updateEditingStatus();
        await this._updateSourceLayersList();

        this.updateResetGlyphAxesButtonState();
        this.updateInterpolationContributions();
        this._updateInterpolationErrorInfo();
        if (event.senderInfo?.senderID === this) {
          // Sent by us, ignore
          return;
        }
        if (event.key === "glyphLocation") {
          this.glyphAxesElement.values = event.newValue;
        } else {
          // Handled by axis-ui.js
        }
      },
      true
    );

    this.sceneSettingsController.addKeyListener(
      ["backgroundLayers", "editingLayers"],
      (event) => {
        this._updateSourceItems();
        this._updateSourceLayersItems();
      }
    );

    this.sceneController.addEventListener("glyphEditCannotEditReadOnly", () => {
      // This happens also when the user tries to change the development status
      // or the "on/off" source selector, in which case we must refresh the UI.
      this._updateAxes();
      this._updateSources();
    });

    this.sceneController.addEventListener("glyphEditCannotEditLocked", () => {
      // See the event handler for glyphEditCannotEditReadOnly above
      this._updateAxes();
      this._updateSources();
    });

    this._setupCoarseGridControls();
    this._setupDisplaySwitches();
    this._setupTunniControls();
    this._setupTunniLabelsAlwaysVisibleToggle();
    this._setupTunniDebugControls();
    this._setupLabelDebugControls();
    this._setupRibbonVisualControls();
    this._setupSpeedPunkControls();
    this._setupSnappingDebugControls();

    const columnDescriptions = this._setupSourceListColumnDescriptions();

    this.sourcesList = this.accordion.querySelector("#sources-list");
    this.sourcesList.appendStyle(LIST_HEADER_ANIMATION_STYLE);
    this.sourcesList.appendStyle(`
      .bold {
        font-weight: bold;
      }

      .header-cell.visible .clickable-icon-header {
        width: 14px !important;
        height: 14px !important;
        margin: 0 1px !important;
      }
    `);
    this.sourcesList.showHeader = true;
    this.sourcesList.disabledRowProperty = "isFontSource";
    this.sourcesList.columnDescriptions = columnDescriptions;
    this.sourcesList.settingsStorageKey = "designspace-glyph-sources";

    this.addRemoveSourceButtons = this.accordion.querySelector(
      "#sources-list-add-remove-buttons"
    );
    this.addRemoveSourceButtons.addButtonCallback = () => this.addSource();
    this.addRemoveSourceButtons.removeButtonCallback = () => this.removeSource();

    this.addRemoveSourceLayerButtons = this.accordion.querySelector(
      "#source-layers-add-remove-buttons"
    );
    this.addRemoveSourceLayerButtons.addButtonCallback = () => this.addSourceLayer();
    this.addRemoveSourceLayerButtons.removeButtonCallback = () =>
      this.removeSourceLayer();

    this.sourcesList.addEventListener("listSelectionChanged", async (event) => {
      this.sceneController.scrollAdjustBehavior =
        this.getScrollAdjustBehavior("pin-glyph-center");
      const selectedItem = this.sourcesList.getSelectedItem();
      const sourceIndex = selectedItem?.active ? selectedItem?.sourceIndex : undefined;

      const varGlyphController =
        await this.sceneModel.getSelectedVariableGlyphController();

      if (sourceIndex != undefined) {
        await this.sceneController.setLocationFromSourceIndex(sourceIndex);
        if (varGlyphController) {
          this.sceneSettings.editLayerName =
            varGlyphController.sources[sourceIndex]?.layerName;
        } else {
          this.sceneSettings.editLayerName = null;
        }
      } else {
        this.sceneSettings.editLayerName = null;
        if (selectedItem) {
          if (!varGlyphController) {
            this.sceneSettings.fontLocationSourceMapped = {};
            this.sceneSettings.glyphLocation = {};
          } else {
            const { fontLocation, glyphLocation } = varGlyphController.splitLocation(
              selectedItem.denseLocation
            );
            this.sceneSettings.fontLocationSourceMapped = fontLocation;
            this.sceneSettings.glyphLocation = glyphLocation;
          }
        }
      }
      this._updateRemoveSourceButtonState();
      this._updateEditingStatus();
      this._updateSourceLayersList();
    });

    this.sourcesList.addEventListener("rowDoubleClicked", async (event) => {
      const sourceItem = this.sourcesList.items[event.detail.doubleClickedRowIndex];
      const sourceIndex = sourceItem.sourceIndex;
      if (sourceIndex != undefined) {
        this.editSourceProperties(sourceIndex);
      } else {
        const glyphController =
          await this.sceneModel.getSelectedVariableGlyphController();
        const sourceIdentifier = sourceItem.layerName;
        const fontSource = this.fontController.sources[sourceIdentifier];
        await this.addSourceFromInterpolation(
          glyphController,
          "",
          sourceIdentifier,
          fontSource.location,
          sourceIdentifier,
          {}
        );
      }
    });

    this.sourceLayersList = this.accordion.querySelector("#layers-list");
    this.sourceLayersList.appendStyle(LIST_HEADER_ANIMATION_STYLE);
    this.sourceLayersList.showHeader = true;
    this.sourceLayersList.columnDescriptions = [
      { title: "layer name", key: "shortName", width: "151px" },
      {
        title: makeClickableIconHeader("eye", (event) => {
          const addLayers = !this.sourceLayersList.items.some((item) => item.visible);
          const newBackgroundLayers = { ...this.sceneSettings.backgroundLayers };
          for (const item of this.sourceLayersList.items) {
            if (addLayers) {
              newBackgroundLayers[item.fullName] = item.locationString;
            } else {
              delete newBackgroundLayers[item.fullName];
            }
          }
          this.sceneSettings.backgroundLayers = newBackgroundLayers;
        }),
        key: "visible",
        cellFactory: makeIconCellFactory(["eye-closed", "eye"]),
        width: "16px",
      },
    ];
    this.sourceLayersList.addEventListener("listSelectionChanged", (event) => {
      const sourceItem = this.sourcesList.getSelectedItem();
      const layerItem = this.sourceLayersList.getSelectedItem();
      if (layerItem) {
        this.sceneSettings.editLayerName = layerItem.fullName;
        this.sceneSettings.editingLayers = {
          [layerItem.fullName]: sourceItem.locationString,
        };
      }
      this._updateRemoveSourceLayerButtonState();
    });

    this.fontController.addChangeListener(
      { axes: null, sources: null, glyphMap: null },
      (change, isExternalChange) => {
        this._updateAxes();
        this._updateSources();
      }
    );

    this.fontController.addChangeListener(
      { customData: null },
      (change, isExternalChange) => {
        // the statusFieldDefinitions may have changed, better update the col defs, too
        this.sourcesList.columnDescriptions = this._setupSourceListColumnDescriptions();
        this._updateSources();
      }
    );

    this._updateAxes();
    this._updateSources();
  }

  getScrollAdjustBehavior(defaultBehavior) {
    if (this.sceneController.selectedTool?.getScrollAdjustBehavior) {
      return this.sceneController.selectedTool.getScrollAdjustBehavior();
    }
    return defaultBehavior;
  }

  async updateSourceListSelectionFromLocation() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();

    const locationString = varGlyphController?.getSparseLocationStringForSourceLocation(
      {
        ...this.sceneSettings.fontLocationSourceMapped,
        ...this.sceneSettings.glyphLocation,
      }
    );

    const sourceItem =
      locationString !== undefined
        ? this.sourcesList.items.find((item) => item.locationString === locationString)
        : undefined;
    this.sourcesList.setSelectedItem(sourceItem);

    if (sourceItem && sourceItem.active && !sourceItem.isFontSource) {
      // We are at a true glyph source
      const layerNames = varGlyphController.getSourceLayerNamesForSourceIndex(
        sourceItem.sourceIndex
      );
      if (
        !layerNames.some(
          ({ fullName }) => fullName === this.sceneSettings.editLayerName
        )
      ) {
        // editLayerName does not belong to this source
        this.sceneSettings.editLayerName = null;
      }
    } else {
      // We are either at a font source, or at no source at all
      // (In other words: we are *not* at a true glyph source)
      this.sceneSettings.editLayerName = null;
    }
  }

  _setupSourceListColumnDescriptions() {
    const columnDescriptions = [
      {
        title: " ",
        key: "active",
        cellFactory: makeIconCellFactory(["circle-dotted", "circle-dot"], true),
        width: "16px",
      },
      {
        title: " ",
        key: "interpolationStatus",
        cellFactory: interpolationErrorCell,
        width: "16px",
      },
      {
        key: "formattedName",
        title: translate("sidebar.designspace-navigation.glyph-sources.name"),
        width: 124,
        minWidth: 40,
      },
      {
        title: makeClickableIconHeader("eye", (event) =>
          this.onVisibilityHeaderClick(event)
        ),
        key: "visible",
        cellFactory: makeIconCellFactory(["eye-closed", "eye"]),
        width: "20px",
        cellPadding: "0 2px",
      },
      {
        title: makeClickableIconHeader("pencil", (event) =>
          this.onEditHeaderClick(event)
        ),
        key: "editing",
        cellFactory: makeIconCellFactory(["", "pencil"], false, (item, key) => {
          const selectedItem = this.sourcesList.getSelectedItem();
          const discreteLocationKey =
            selectedItem?.interpolationStatus?.discreteLocationKey;
          const newValue =
            item === selectedItem ||
            (!selectedItem ||
            item?.interpolationStatus?.error ||
            selectedItem?.interpolationStatus?.error ||
            item?.interpolationStatus?.discreteLocationKey !== discreteLocationKey
              ? false
              : !item[key]);
          return { newValue, selectItem: !selectedItem };
        }),
        width: "20px",
        cellPadding: "0 2px",
      },
    ];

    const statusFieldDefinitions =
      this.fontController.customData[FONTRA_STATUS_DEFINITIONS_KEY];

    if (statusFieldDefinitions) {
      this.defaultStatusValue = statusFieldDefinitions.find(
        (statusDef) => statusDef.isDefault
      )?.value;
      columnDescriptions.push({
        title: translate("sidebar.designspace-navigation.glyph-sources.status"),
        key: "status",
        cellFactory: statusListCell,
        width: "47px",
        statusFieldDefinitions: statusFieldDefinitions,
        menuItems: statusFieldDefinitions.map((statusDef) => {
          return {
            title: statusDef.label,
            statusDef: statusDef,
          };
        }),
      });
    }

    columnDescriptions.push({
      title: " ",
      key: "interpolationContribution",
      cellFactory: interpolationContributionCell,
      width: "16px",
    });
    return columnDescriptions;
  }

  sourceListGetSourceItem(sourceIndex) {
    if (sourceIndex == undefined) {
      return undefined;
    }
    return this.sourcesList.items.find((item) => item.sourceIndex == sourceIndex);
  }

  sourceListSetSelectedSource(sourceIndex) {
    if (sourceIndex != undefined) {
      this.sourcesList.setSelectedItem(this.sourceListGetSourceItem(sourceIndex));
    } else {
      this.sourcesList.setSelectedItemIndex(undefined);
    }
  }

  showGlyphSourcesSortOptionsMenu(event) {
    const sortOptions = [
      [
        "sidebar.designspace-navigation.glyph-sources-sort-options.by-axis-value",
        "by-axis-value",
      ],
      [
        "sidebar.designspace-navigation.glyph-sources-sort-options.by-source-name",
        "by-source-name",
      ],
      [
        "sidebar.designspace-navigation.glyph-sources-sort-options.no-sorting",
        "no-sorting",
      ],
    ];
    const menuItems = sortOptions.map(([title, value]) => ({
      title: translate(title),
      callback: () => {
        applicationSettingsController.model.glyphSourcesSortOptions = value;
        this._updateSources();
      },
      checked: applicationSettingsController.model.glyphSourcesSortOptions === value,
    }));

    const button = this.accordion.querySelector("#glyph-sources-sort-options-button");
    const buttonRect = button.getBoundingClientRect();
    showMenu(menuItems, { x: buttonRect.left, y: buttonRect.bottom });
  }

  resetGlyphAxesToDefault(event) {
    this.sceneSettings.glyphLocation = {};
  }

  _updateResetGlyphAxesButtonState() {
    const button = this.accordion.querySelector("#reset-glyph-axes-button");
    button.disabled = isLocationAtDefault(
      this.sceneSettings.glyphLocation,
      this.glyphAxesElement.axes
    );
  }

  async onVisibilityHeaderClick(event) {
    let backgroundLayers;
    if (Object.keys(this.sceneSettings.backgroundLayers).length) {
      backgroundLayers = {};
    } else {
      const varGlyphController =
        await this.sceneModel.getSelectedVariableGlyphController();
      backgroundLayers = {};
      for (const item of this.sourcesList.items) {
        backgroundLayers[item.layerName] = item.locationString;
      }
    }
    this.sceneSettings.backgroundLayers = backgroundLayers;
  }

  onEditHeaderClick(event) {
    const items = this.sourcesList.items.filter(
      (item) => !item.interpolationStatus?.error
    );
    const selectedItem = this.sourcesList.getSelectedItem();
    const discreteLocationKey = selectedItem?.interpolationStatus?.discreteLocationKey;
    const onOff = selectedItem?.interpolationStatus?.error
      ? false
      : selectedItem &&
        !items.every(
          (item) =>
            item.editing ||
            item.interpolationStatus?.discreteLocationKey !== discreteLocationKey
        );

    const editingLayers = {};
    for (const item of items) {
      const editing =
        (onOff &&
          item.interpolationStatus?.discreteLocationKey === discreteLocationKey) ||
        item === selectedItem;
      if (editing) {
        editingLayers[item.layerName] = item.locationString;
      }
    }
    this.sceneSettings.editingLayers = editingLayers;
  }

  async updateInterpolationContributions() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    if (!varGlyphController) {
      return;
    }
    const interpolationContributions = varGlyphController.getInterpolationContributions(
      {
        ...this.sceneSettings.fontLocationSourceMapped,
        ...this.sceneSettings.glyphLocation,
      }
    );
    for (const [index, sourceItem] of enumerate(this.sourcesList.items)) {
      sourceItem.interpolationContribution =
        interpolationContributions[sourceItem.sourceIndex];
    }
  }

  async _updateAxes() {
    await this._updateFontAxes();
    await this._updateGlyphAxes();
  }

  async _updateGlyphAxes() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();

    const glyphAxes = varGlyphController ? foldNLIAxes(varGlyphController.axes) : [];
    // Slot at a glyph source; sources store only non-default axes.
    const glyphAxisDefaults = Object.fromEntries(
      glyphAxes.map((axis) => [axis.name, axis.defaultValue])
    );
    const sourceLocations = (varGlyphController?.sources || []).map((source) => ({
      ...glyphAxisDefaults,
      ...source.location,
    }));
    this.glyphAxesElement.axisStops = Object.fromEntries(
      glyphAxes.map((axis) => [
        axis.name,
        sourceLocations
          .map((location) => location[axis.name])
          .filter((value) => value != null),
      ])
    );
    this.glyphAxesElement.axes = glyphAxes;
    this.glyphAxesAccordionItem.hidden = !varGlyphController;

    // Glyph sources need not sit on a font source.
    this._glyphSourceLocations = (varGlyphController?.sources || []).map((source) =>
      varGlyphController.getSourceLocation(source)
    );
    this._updateFontAxes();

    this._updateResetGlyphAxesButtonState();
  }

  async _updateSources() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    const sources = varGlyphController?.sources || [];
    const sourceInterpolationStatus =
      varGlyphController?.sourceInterpolationStatus || [];
    const interpolationContributions =
      varGlyphController?.getInterpolationContributions({
        ...this.sceneSettings.fontLocationSourceMapped,
        ...this.sceneSettings.glyphLocation,
      }) || [];
    const backgroundLayers = { ...this.sceneSettings.backgroundLayers };
    const editingLayers = { ...this.sceneSettings.editingLayers };

    const defaultLocationString = varGlyphController?.getSparseDefaultLocationString();

    const seenSourceLocations = new Set();
    const sourceItems = [];
    for (const [index, source] of enumerate(sources)) {
      const locationString =
        varGlyphController.getSparseLocationStringForSource(source);
      seenSourceLocations.add(locationString);
      const layerName = source.layerName;
      const status = source.customData[FONTRA_STATUS_KEY];
      const isDefaultSource = locationString === defaultLocationString;
      const sourceName = varGlyphController.getSourceName(source);
      const sourceController = new ObservableController({
        name: sourceName,
        formattedName: isDefaultSource
          ? html.div({ class: "bold" }, [sourceName])
          : sourceName,
        layerName,
        active: !source.inactive,
        visible: backgroundLayers[layerName] === locationString,
        editing: editingLayers[layerName] === locationString,
        status: status !== undefined ? status : this.defaultStatusValue,
        sourceIndex: index,
        locationString,
        denseLocation: varGlyphController.getDenseSourceLocationForSource(source),
        isDefaultSource,
        interpolationStatus: sourceInterpolationStatus[index],
        interpolationContribution: interpolationContributions[index],
      });
      sourceController.addKeyListener("active", async (event) => {
        await this.sceneController.editGlyphAndRecordChanges((glyph) => {
          this.sceneController.scrollAdjustBehavior =
            this.getScrollAdjustBehavior("pin-glyph-center");

          if (
            !event.newValue &&
            glyph.sources.filter((source) => !source.inactive).length < 2
          ) {
            return; // Don't deactivate the last active source or bad things will happen
          }

          glyph.sources[index].inactive = !event.newValue;

          return translate(
            event.newValue
              ? "sidebar.designspace-navigation.source.activate"
              : "sidebar.designspace-navigation.source.deactivate",
            sourceName
          );
        });
      });
      sourceController.addKeyListener("visible", async (event) => {
        const locationString = event.newValue
          ? varGlyphController.getSparseLocationStringForSource(source)
          : undefined;
        this.sceneSettings.backgroundLayers = updateObject(
          this.sceneSettings.backgroundLayers,
          layerName,
          locationString
        );
      });
      sourceController.addKeyListener("editing", async (event) => {
        const locationString = event.newValue
          ? varGlyphController.getSparseLocationStringForSource(source)
          : undefined;
        this.sceneSettings.editingLayers = updateObject(
          this.sceneSettings.editingLayers,
          layerName,
          locationString
        );
        await this._pruneEditingLayers();
      });
      sourceController.addKeyListener("status", async (event) => {
        await this.sceneController.editGlyphAndRecordChanges((glyph) => {
          const editingLayerNames = new Set(this.sceneController.editingLayerNames);
          let count = 0;
          for (const [i, source] of enumerate(glyph.sources)) {
            if (editingLayerNames.has(source.layerName)) {
              source.customData[FONTRA_STATUS_KEY] = event.newValue;
              count++;
            }
          }
          return `set status ${count > 1 ? "(multiple)" : sourceName}`;
        });
      });
      sourceItems.push(sourceController.model);
    }

    const defaultLocation = varGlyphController?.getDenseDefaultSourceLocation();
    for (const [sourceIdentifier, fontSource] of Object.entries(
      this.fontController.sources
    )) {
      const location = { ...defaultLocation, ...fontSource.location };
      const locationString = locationToString(
        makeSparseLocation(location, this.fontController.fontAxesSourceSpace)
      );
      if (seenSourceLocations.has(locationString)) {
        continue;
      }
      const sourceController = new ObservableController({
        name: fontSource.name,
        formattedName: html.div({ class: "font-source" }, [fontSource.name]),
        layerName: sourceIdentifier, // pseudo/virtual layer name
        locationString,
        denseLocation: location,
        isFontSource: true,
        visible: backgroundLayers[sourceIdentifier] === locationString,
      });
      sourceController.addKeyListener("visible", async (event) => {
        this.sceneSettings.backgroundLayers = updateObject(
          this.sceneSettings.backgroundLayers,
          sourceIdentifier,
          event.newValue ? locationString : undefined
        );
      });
      sourceItems.push(sourceController.model);
    }

    if (varGlyphController) {
      const sortStrategy =
        applicationSettingsController.model.glyphSourcesSortOptions || "by-axis-value";

      let sortFunc = null;

      switch (sortStrategy) {
        case "by-axis-value":
          sortFunc = getSourceCompareFunc("denseLocation", [
            ...varGlyphController.fontAxisNames,
            ...varGlyphController.axes.map((axis) => axis.name),
          ]);
          break;
        case "by-source-name":
          sortFunc = (a, b) => {
            return compare(
              varGlyphController.getSourceName(a),
              varGlyphController.getSourceName(b)
            );
          };
          break;
      }

      if (sortFunc) {
        sourceItems.sort(sortFunc);
      }
    }

    this.sourcesList.setItems(sourceItems, false, true);

    await this.updateSourceListSelectionFromLocation();

    this.glyphSourcesAccordionItem.hidden = !varGlyphController;

    this._updateSourceLayersList();
    this._updateRemoveSourceButtonState();
    this._updateEditingStatus();
  }

  _updateSourceItems() {
    const backgroundLayers = this.sceneSettings.backgroundLayers;
    const editingLayers = this.sceneSettings.editingLayers;
    for (const sourceItem of this.sourcesList.items) {
      sourceItem.visible =
        backgroundLayers[sourceItem.layerName] === sourceItem.locationString;
      sourceItem.editing =
        editingLayers[sourceItem.layerName] === sourceItem.locationString;
    }
  }

  _updateSourceLayersItems() {
    const backgroundLayers = this.sceneSettings.backgroundLayers;
    for (const item of this.sourceLayersList.items) {
      item.visible = backgroundLayers[item.fullName] === item.locationString;
    }
  }

  async _updateSourceLayersList() {
    const sourceIndex = this.sourcesList.getSelectedItem()?.sourceIndex;
    const haveLayers =
      this.sceneModel.selectedGlyph?.isEditing && sourceIndex != undefined;
    const layersContent = this.glyphLayersAccordionItem.querySelector(
      ".ui-accordion-item-content"
    );
    layersContent.style.opacity = haveLayers ? "" : "0.4";
    layersContent.style.pointerEvents = haveLayers ? "" : "none";

    if (!haveLayers) {
      this.sourceLayersList.setItems([]);
      return;
    }

    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();

    const source = varGlyphController.glyph.sources[sourceIndex];

    if (!source) {
      // This unfortunately happens when the sources list hasn't been updated yet.
      this.sourceLayersList.setItems([]);
      return;
    }

    const locationString = varGlyphController.getSparseLocationStringForSource(source);
    const layerNames =
      varGlyphController.getSourceLayerNamesForSourceIndex(sourceIndex);

    const sourceLayerItems = layerNames.map((layer) => {
      const item = new ObservableController({
        fullName: layer.fullName,
        shortName: layer.shortName || "foreground",
        visible: !!this.sceneSettings.backgroundLayers[layer.fullName],
        isMainLayer: !layer.shortName,
        locationString: locationString,
      });
      item.addKeyListener("visible", async (event) => {
        const newBackgroundLayers = { ...this.sceneSettings.backgroundLayers };
        if (event.newValue) {
          newBackgroundLayers[layer.fullName] = locationString;
        } else {
          delete newBackgroundLayers[layer.fullName];
        }
        this.sceneSettings.backgroundLayers = newBackgroundLayers;
      });
      return item.model;
    });

    sourceLayerItems.sort((a, b) => {
      let av = !a.isMainLayer;
      let bv = !b.isMainLayer;
      if (av == bv) {
        av = a.shortName;
        bv = b.shortName;
      }
      return (av > bv) - (av < bv);
    });

    this.sourceLayersList.setItems(sourceLayerItems);

    // TODO: keep track of the bg layer short name so we can switch sources/glyphs
    // while staying in the "same" bg layer
    const itemMatch = this.sourceLayersList.items.find(
      (item) => item.fullName === this.sceneSettings.editLayerName
    );
    if (itemMatch) {
      this.sourceLayersList.setSelectedItem(itemMatch);
    } else {
      this.selectMainSourceLayer();
    }

    this._updateRemoveSourceLayerButtonState();
  }

  selectMainSourceLayer() {
    this.sourceLayersList.setSelectedItem(
      this.sourceLayersList.items.find((item) => item.isMainLayer)
    );
  }

  async goToNearestSource(allowSparseSource = true) {
    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();
    if (!glyphController) {
      this.sceneController.scrollAdjustBehavior =
        this.getScrollAdjustBehavior("pin-glyph-center");

      const defaultLocation =
        this.fontController.fontSourcesInstancer.defaultSourceLocation;
      const targetLocation = {
        ...defaultLocation,
        ...this.sceneSettings.fontLocationSourceMapped,
      };
      const sourceIdentifiers =
        this.fontController.getSortedSourceIdentifiers(!allowSparseSource);
      if (sourceIdentifiers.length) {
        const locations = sourceIdentifiers.map((sourceIdentifier) => ({
          ...defaultLocation,
          ...this.fontController.sources[sourceIdentifier].location,
        }));
        const index = findNearestLocationIndex(targetLocation, locations);
        this.sceneSettings.fontLocationSourceMapped = locations[index];
      }
      return;
    }
    const targetLocation = {
      ...glyphController.getDenseDefaultSourceLocation(),
      ...glyphController.expandNLIAxes({
        ...this.sceneSettings.fontLocationSourceMapped,
        ...this.sceneSettings.glyphLocation,
      }),
    };

    const locations = this.sourcesList.items.map((item) => item.denseLocation);
    const index = findNearestLocationIndex(targetLocation, locations);
    this.sourcesList.setSelectedItemIndex(index, true);
  }

  async doSelectPreviousNextSource(selectPrevious) {
    const delta = selectPrevious ? -1 : 1;
    let itemIndex = this.sourcesList.getSelectedItemIndex();
    if (itemIndex != undefined) {
      const newItemIndex = modulo(itemIndex + delta, this.sourcesList.items.length);
      this.sourcesList.setSelectedItemIndex(newItemIndex, true);
    } else {
      const sourceIdentifier =
        this.fontController.fontSourcesInstancer.getSourceIdentifierForLocation(
          this.sceneSettings.fontLocationSourceMapped
        );
      if (sourceIdentifier) {
        const sourceIdentifiers = this.fontController.getSortedSourceIdentifiers();
        const newIndex = modulo(
          sourceIdentifiers.indexOf(sourceIdentifier) + delta,
          sourceIdentifiers.length
        );
        const newSourceIdentifier = sourceIdentifiers[newIndex];

        this.sceneController.scrollAdjustBehavior =
          this.getScrollAdjustBehavior("pin-glyph-center");

        this.sceneSettings.fontLocationSourceMapped =
          this.fontController.sources[newSourceIdentifier].location;
      } else {
        this.goToNearestSource();
      }
    }
  }

  doSelectPreviousNextSourceLayer(selectPrevious) {
    if (this.sourceLayersList.items.length < 2) {
      return;
    }

    const index = this.sourceLayersList.getSelectedItemIndex() || 0;
    const newIndex = modulo(
      index + (selectPrevious ? -1 : 1),
      this.sourceLayersList.items.length
    );
    this.sourceLayersList.setSelectedItemIndex(newIndex, true);
  }

  _updateRemoveSourceButtonState() {
    this.addRemoveSourceButtons.disableRemoveButton = !this.canRemoveSource();
  }

  _updateRemoveSourceLayerButtonState() {
    const selectedItem = this.sourceLayersList.getSelectedItem();
    this.addRemoveSourceLayerButtons.disableRemoveButton =
      !selectedItem || selectedItem.isMainLayer;
  }

  async _updateEditingStatus() {
    if (!this.sourcesList.items.length) {
      return;
    }

    const selectedItem = this.sourcesList.getSelectedItem();

    // if no selected item:
    // - set all item.editing = false
    // else if the selected item is not editing and no bg layer is editing
    // - make *only* selected item editing
    // else if the selected item has an interpolation error
    // - make *only* selected item editing

    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();

    if (
      !selectedItem ||
      selectedItem.isFontSource ||
      !selectedItem.active ||
      !varGlyphController?.sources[selectedItem.sourceIndex]
    ) {
      this.sceneSettings.editingLayers = {};
    } else {
      const sourceLayers = varGlyphController.getSourceLayerNamesForSourceIndex(
        selectedItem.sourceIndex
      );

      const bgLayerIsEditing = sourceLayers.some(
        (layer) =>
          layer.shortName &&
          this.sceneSettings.editingLayers.hasOwnProperty(layer.fullName)
      );

      if (
        !bgLayerIsEditing &&
        (!selectedItem.editing || selectedItem.interpolationStatus?.error)
      ) {
        this.sceneSettings.editingLayers = {
          [selectedItem.layerName]: selectedItem.locationString,
        };
      }
    }
  }

  async _pruneEditingLayers() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    if (!varGlyphController) {
      return;
    }
    const layers = varGlyphController.layers;
    const editingLayers = { ...this.sceneSettings.editingLayers };
    for (const layerName of Object.keys(editingLayers)) {
      if (!(layerName in layers)) {
        delete editingLayers[layerName];
      }
    }
    this.sceneSettings.editingLayers = editingLayers;
  }

  canRemoveSource() {
    const sourceItem = this.sourcesList.getSelectedItem();
    const numActiveSources = this.sourcesList.items.reduce(
      (total, item) => total + (item.active ? 1 : 0),
      0
    );

    return (
      sourceItem &&
      !sourceItem.isFontSource &&
      (!sourceItem.active || numActiveSources > 1)
    );
  }

  async removeSource() {
    if (!this.canRemoveSource()) {
      return;
    }

    const sourceItem = this.sourcesList.getSelectedItem();
    const sourceIndex = sourceItem.sourceIndex;

    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();
    const glyph = glyphController.glyph;
    const source = glyph.sources[sourceIndex];
    const dialog = await dialogSetup(
      translate("sidebar.designspace-navigation.dialog.delete-source.title"),
      null,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: translate("dialog.delete"), isDefaultButton: true, result: "ok" },
      ]
    );

    const canDeleteLayer =
      1 ===
      glyph.sources.reduce(
        (count, src) => count + (src.layerName === source.layerName ? 1 : 0),
        0
      );
    const sourceLayerNames =
      glyphController.getSourceLayerNamesForSourceIndex(sourceIndex);

    const sourceLayerNamesString = sourceLayerNames
      .map((item) => `“${item.shortName || "foreground"}”`)
      .join(", ");

    const deleteLayerCheckBox = checkmark(
      canDeleteLayer,
      translate(
        "sidebar.designspace-navigation.warning.delete-associated-layer",
        sourceLayerNamesString
      ),
      () => {},
      { disabled: !canDeleteLayer }
    );

    const dialogContent = html.div({}, [
      html.div({ class: "message" }, [
        translate(
          "sidebar.designspace-navigation.warning.delete-source",
          `“${glyphController.getSourceName(source)}”`
        ),
      ]),
      html.br(),
      deleteLayerCheckBox,
    ]);
    dialog.setContent(dialogContent);

    if (!(await dialog.run())) {
      return;
    }

    const layer = glyph.layers[source.layerName];
    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      glyph.sources.splice(sourceIndex, 1);
      let layerMessage = "";
      if (layer !== undefined && deleteLayerCheckBox.checked) {
        for (const { fullName } of sourceLayerNames) {
          delete glyph.layers[fullName];
        }
        layerMessage = translate("sidebar.designspace-navigation.undo.and-layer");
      }
      return translate(
        "sidebar.designspace-navigation.undo.delete-source",
        layerMessage
      );
    });
    this.sourcesList.setSelectedItemIndex(undefined, true);
  }

  async addSource() {
    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();

    const location = glyphController.expandNLIAxes({
      ...this.sceneSettings.fontLocationSourceMapped,
      ...this.sceneSettings.glyphLocation,
    });

    const suggestedLocationBase =
      this.fontController.fontSourcesInstancer.getSourceIdentifierForLocation(
        this.sceneSettings.fontLocationSourceMapped
      );

    const {
      location: newLocation,
      filteredLocation,
      sourceName,
      layerName,
      layerNames,
      locationBase,
    } = await this._sourcePropertiesRunDialog(
      translate("sidebar.designspace-navigation.dialog.add-source.title"),
      translate("sidebar.designspace-navigation.dialog.add-source.ok-button-title"),
      glyphController,
      "",
      "",
      location,
      suggestedLocationBase
    );
    if (!newLocation) {
      return;
    }

    await this.addSourceFromInterpolation(
      glyphController,
      locationBase && isObjectEmpty(filteredLocation) ? "" : sourceName,
      layerName,
      newLocation,
      locationBase,
      filteredLocation,
      !layerNames.includes(layerName)
    );

    this.navigateToLocation(newLocation);
  }

  async navigateToLocation(location) {
    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();
    const { fontLocation, glyphLocation } = glyphController.splitLocation(location);
    this.sceneSettings.fontLocationSourceMapped = fontLocation;
    this.sceneSettings.glyphLocation = glyphLocation;
  }

  async addSourceFromInterpolation(
    glyphController,
    sourceName,
    layerName,
    instanceLocation,
    locationBase,
    additionalLocation,
    doAddLayer = true
  ) {
    const getGlyphFunc = this.fontController.getGlyph.bind(this.fontController);

    let { instance } = await glyphController.instantiate(
      instanceLocation,
      getGlyphFunc
    );
    instance = instance.copy();
    // Round coordinates and component positions
    instance.path = instance.path.roundCoordinates();
    roundComponentOrigins(instance.components);
    // Ribbons from the variation model are unrounded; round with the path.
    const ribbonData = getRibbonData(instance);
    if (ribbonData) {
      // getRibbonData returns a cached normalization; round a copy.
      setRibbonData(instance, roundRibbonCoordinates(deepCopyObject(ribbonData)));
    }

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      glyph.sources.push(
        GlyphSource.fromObject({
          name: sourceName,
          layerName: layerName,
          location: additionalLocation,
          locationBase: locationBase,
        })
      );
      if (doAddLayer) {
        glyph.layers[layerName] = Layer.fromObject({ glyph: instance });
      }
      return translate("sidebar.designspace-navigation.dialog.add-source.title");
    });
  }

  async editSourceProperties(sourceIndex) {
    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();
    const glyph = glyphController.glyph;

    const source = glyph.sources[sourceIndex];

    const {
      location: newLocation,
      filteredLocation,
      sourceName,
      layerName,
      layerNames,
      locationBase,
    } = await this._sourcePropertiesRunDialog(
      translate("sidebar.designspace-navigation.dialog.source-properties.title"),
      translate(
        "sidebar.designspace-navigation.dialog.source-properties.ok-button-title"
      ),
      glyphController,
      source.name,
      source.layerName,
      glyphController.getSourceLocation(source),
      source.locationBase
    );
    if (!newLocation) {
      return;
    }

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      const source = glyph.sources[sourceIndex];
      if (!objectsEqual(source.location, newLocation)) {
        source.location = filteredLocation;
      }
      if (sourceName !== source.name) {
        source.name = sourceName;
      }

      source.locationBase = locationBase;

      const oldLayerName = source.layerName;

      if (layerName !== oldLayerName) {
        const sourceLayerNames =
          glyphController.getSourceLayerNamesForSourceIndex(sourceIndex);

        source.layerName = layerName;

        if (!layerNames.includes(layerName)) {
          // Rename the layer(s)
          for (const { fullName } of sourceLayerNames) {
            if (fullName.startsWith(oldLayerName) && glyph.layers[fullName]) {
              const newLayerName = fullName.replace(oldLayerName, layerName);
              glyph.layers[newLayerName] = glyph.layers[fullName];
              delete glyph.layers[fullName];
            }
          }

          // The layer may be used by multiple sources.
          // Make sure they use the new name, too.
          for (const source of glyph.sources) {
            if (source.layerName === oldLayerName) {
              source.layerName = layerName;
            }
          }
        }
      }
      return translate("sidebar.designspace-navigation.source-properties.undo");
    });

    this.navigateToLocation(newLocation);
  }

  async _sourcePropertiesRunDialog(
    title,
    okButtonTitle,
    glyphController,
    sourceName,
    layerName,
    location,
    locationBase
  ) {
    const glyph = glyphController.glyph;
    const validateInput = () => {
      const warnings = [];
      const editedSourceName =
        nameController.model.sourceName || nameController.model.suggestedSourceName;
      if (!editedSourceName.length) {
        warnings.push(`⚠️ ${translate("sources.warning.empty-source-name")}`);
      } else if (
        editedSourceName !== sourceName &&
        glyph.sources.some((source) => source.name === editedSourceName)
      ) {
        warnings.push(`⚠️ ${translate("sources.warning.unique-source-name")}`);
      }
      const locStr = locationToString(
        makeSparseLocation(locationController.model, locationAxes)
      );
      if (sourceLocations.has(locStr)) {
        warnings.push(`⚠️ ${translate("sources.warning.unique-location")}`);
      }
      warningElement.innerText = warnings.length ? warnings.join("\n") : "";
      dialog.defaultButton.classList.toggle("disabled", warnings.length);
    };

    const { glyphLocation } = glyphController.splitLocation(location);
    const hasGlyphLocation = !isLocationAtDefault(glyphLocation, glyph.axes);
    const fontSourceName = this.fontController.sources[locationBase]?.name;

    const locationAxes = this._sourcePropertiesLocationAxes(glyph);
    const locationController = new ObservableController({ ...location });
    const layerNames = Object.keys(glyph.layers);

    const suggestedSourceName =
      fontSourceName && !hasGlyphLocation
        ? fontSourceName
        : locationToName(makeSparseLocation(location, locationAxes));
    const suggestedLayerName =
      locationBase && !hasGlyphLocation
        ? locationBase
        : sourceName || suggestedSourceName;

    const nameController = new ObservableController({
      sourceName: sourceName || (locationBase ? "" : suggestedSourceName),
      layerName: (locationBase ? layerName === locationBase : layerName === sourceName)
        ? ""
        : layerName,
      suggestedSourceName,
      suggestedLayerName,
      locationBase: locationBase || "",
    });

    nameController.addKeyListener("sourceName", (event) => {
      const glyphLocation = filterObject(locationController.model, (name, value) =>
        glyphAxisNames.has(name)
      );
      const hasGlyphLocation = !isLocationAtDefault(glyphLocation, glyph.axes);

      nameController.model.suggestedLayerName =
        event.newValue ||
        (hasGlyphLocation ? "" : nameController.model.locationBase) ||
        nameController.model.suggestedSourceName;
      validateInput();
    });

    const glyphAxisNames = getGlyphAxisNamesSet(glyph);

    nameController.addKeyListener("locationBase", (event) => {
      if (!event.newValue) {
        return;
      }
      const sourceIdentifier = event.newValue;
      const fontSource = this.fontController.sources[sourceIdentifier];
      const sourceLocation = fontSource.location;
      const glyphLocation = filterObject(locationController.model, (name, value) =>
        glyphAxisNames.has(name)
      );
      const newLocation = {
        ...this.fontController.fontSourcesInstancer.defaultSourceLocation,
        ...sourceLocation,
        ...glyphLocation,
      };
      for (const [name, value] of Object.entries(newLocation)) {
        locationController.setItem(name, value, { sentByLocationBase: true });
      }
      nameController.model.sourceName = "";

      const suggestedSourceName = locationToName(
        makeSparseLocation(locationController.model, locationAxes)
      );

      const hasGlyphLocation = !isLocationAtDefault(glyphLocation, glyph.axes);

      nameController.model.suggestedSourceName = hasGlyphLocation
        ? suggestedSourceName
        : fontSource.name;
      nameController.model.suggestedLayerName = hasGlyphLocation
        ? suggestedSourceName
        : sourceIdentifier;
    });

    locationController.addListener((event) => {
      const isGlyphAxisChange = glyphAxisNames.has(event.key);
      if (!event.senderInfo?.sentByLocationBase && !isGlyphAxisChange) {
        nameController.model.locationBase = "";
      }

      if (!nameController.model.locationBase || isGlyphAxisChange) {
        const suggestedSourceName = locationToName(
          makeSparseLocation(locationController.model, locationAxes)
        );
        if (
          nameController.model.sourceName == nameController.model.suggestedSourceName
        ) {
          nameController.model.sourceName = suggestedSourceName;
        }
        if (
          nameController.model.layerName == nameController.model.suggestedSourceName
        ) {
          nameController.model.layerName = suggestedSourceName;
        }
        nameController.model.suggestedSourceName = suggestedSourceName;
        nameController.model.suggestedLayerName =
          nameController.model.sourceName || suggestedSourceName;
      }

      validateInput();
    });

    const sourceLocations = new Set(
      glyph.sources.map((source) =>
        locationToString(
          makeSparseLocation(glyphController.getSourceLocation(source), locationAxes)
        )
      )
    );
    // layerName === "" if we're adding a new source, and layerName !== "" if we're editing
    // an existing source.
    // If we are editing an existing source, remove our original source location from the set,
    // as that's obviously an allowed location.
    if (layerName) {
      sourceLocations.delete(
        locationToString(makeSparseLocation(location, locationAxes))
      );
    }

    const fontSourceMenuItems = [
      { value: "", label: "None" },
      ...this.fontController.getSortedSourceIdentifiers().map((sourceIdentifier) => ({
        value: sourceIdentifier,
        label: this.fontController.sources[sourceIdentifier]?.name,
      })),
    ];

    const { contentElement, warningElement } = this._sourcePropertiesContentElement(
      locationAxes,
      nameController,
      locationController,
      layerNames,
      sourceLocations,
      fontSourceMenuItems
    );

    const dialog = await dialogSetup(title, null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: okButtonTitle, isDefaultButton: true, disabled: !sourceName.length },
    ]);
    dialog.setContent(contentElement);

    setTimeout(
      () => contentElement.querySelector("#source-name-text-input")?.focus(),
      0
    );

    validateInput();

    if (!(await dialog.run())) {
      // User cancelled
      return {};
    }

    const newLocation = makeSparseLocation(locationController.model, locationAxes);

    sourceName =
      nameController.model.sourceName || nameController.model.suggestedSourceName;

    layerName =
      nameController.model.layerName || nameController.model.suggestedLayerName;

    locationBase = nameController.model.locationBase || null;

    const filteredLocation = stripLocation(
      newLocation,
      locationBase,
      this.fontController.sources
    );

    if (
      sourceName === this.fontController.sources[locationBase]?.name &&
      isObjectEmpty(filteredLocation)
    ) {
      sourceName = "";
    }

    return {
      location: newLocation,
      filteredLocation,
      sourceName,
      layerName,
      layerNames,
      locationBase,
    };
  }

  _sourcePropertiesLocationAxes(glyph) {
    const glyphAxisNames = getGlyphAxisNamesSet(glyph);
    const fontAxes = mapAxesFromUserSpaceToSourceSpace(
      // Don't include font axes that also exist as glyph axes
      this.fontController.fontAxes.filter((axis) => !glyphAxisNames.has(axis.name))
    );
    return [
      ...fontAxes,
      ...(fontAxes.length && glyph.axes.length ? [{ isDivider: true }] : []),
      ...glyph.axes,
    ];
  }

  _sourcePropertiesContentElement(
    locationAxes,
    nameController,
    locationController,
    layerNames,
    sourceLocations,
    fontSourceMenuItems
  ) {
    const locationElement = html.createDomElement("designspace-location", {
      style: `grid-column: 1 / -1;
        min-height: 0;
        overflow: auto;
        height: 100%;
      `,
    });
    const warningElement = html.div({
      id: "warning-text",
      style: `grid-column: 1 / -1; min-height: 1.5em;`,
    });
    locationElement.axes = locationAxes;
    locationElement.controller = locationController;

    const contentElement = html.div(
      {
        style: `overflow: hidden;
          white-space: nowrap;
          display: grid;
          gap: 0.5em;
          grid-template-columns: max-content auto;
          align-items: center;
          height: 100%;
          min-height: 0;
        `,
      },
      [
        ...labeledPopupSelect(
          "Location Base:",
          nameController,
          "locationBase",
          fontSourceMenuItems
        ),
        ...labeledTextInput(
          translate(
            "sidebar.designspace-navigation.dialog.add-source.label.source-name"
          ),
          nameController,
          "sourceName",
          {
            placeholderKey: "suggestedSourceName",
            id: "source-name-text-input",
          }
        ),
        ...labeledTextInput(
          translate("sidebar.designspace-navigation.dialog.add-source.label.layer"),
          nameController,
          "layerName",
          {
            placeholderKey: "suggestedLayerName",
            choices: layerNames,
          }
        ),
        html.br(),
        locationElement,
        warningElement,
      ]
    );
    return { contentElement, warningElement };
  }

  async addSourceLayer() {
    const validateInput = () => {
      const warnings = [];
      if (
        inputController.model.sourceLayerName &&
        this.sourceLayersList.items.some(
          (item) => item.shortName === inputController.model.sourceLayerName
        )
      ) {
        warnings.push(
          `⚠️ ${translate("sidebar.designspace-navigation.source-layer-name-must-be-unique")}`
        );
      }

      warningElement.innerText = warnings.length ? warnings.join("\n") : "";
      dialog.defaultButton.classList.toggle(
        "disabled",
        warnings.length || !inputController.model.sourceLayerName
      );
    };

    const glyphController = await this.sceneModel.getSelectedVariableGlyphController();
    const glyph = glyphController.glyph;

    const selectedSourceItem = this.sourcesList.getSelectedItem();
    if (!selectedSourceItem) {
      return;
    }

    const dialog = await dialogSetup("Add layer for source", null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: translate("dialog.okay"), isDefaultButton: true, result: "ok" },
    ]);

    const inputController = new ObservableController({ copyCurrentLayer: false });

    const warningElement = html.div({
      id: "warning-text",
      style: `grid-column: 1 / -1; min-height: 1.5em;`,
    });

    const contentElement = html.div(
      {
        style: `overflow: hidden;
          white-space: nowrap;
          display: grid;
          gap: 0.5em;
          grid-template-columns: max-content auto;
          align-items: center;
        `,
      },
      [
        ...labeledTextInput("name", inputController, "sourceLayerName", {
          id: "source-layer-name-text-input",
        }),
        html.div(), // gridfiller
        labeledCheckbox(
          translate("sidebar.designspace-navigation.copy-current-layer"),
          inputController,
          "copyCurrentLayer",
          {}
        ),
        warningElement,
      ]
    );

    validateInput();

    inputController.addListener((event) => validateInput());

    dialog.setContent(contentElement);

    setTimeout(
      () => contentElement.querySelector("#source-layer-name-text-input")?.focus(),
      0
    );

    const result = await dialog.run();
    if (!result) {
      return;
    }

    const newLayerName = `${selectedSourceItem.layerName}${BACKGROUND_LAYER_SEPARATOR}${inputController.model.sourceLayerName}`;
    if (glyph.layers[newLayerName]) {
      console.log("layer already exists");
      return;
    }

    const currentLayerGlyph = (await this.sceneModel.getSelectedStaticGlyphController())
      ?.instance;

    const newLayer = Layer.fromObject({
      glyph: StaticGlyph.fromObject(
        inputController.model.copyCurrentLayer && currentLayerGlyph
          ? currentLayerGlyph
          : {
              xAdvance: glyph.layers[selectedSourceItem.layerName].glyph.xAdvance,
            }
      ),
    });

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      glyph.layers[newLayerName] = newLayer;
      return "add source layer";
    });

    this.sceneSettings.editLayerName = newLayerName;
    this.sceneSettings.editingLayers = {
      [newLayerName]: selectedSourceItem.locationString,
    };
  }

  async removeSourceLayer() {
    const selectedLayerItem = this.sourceLayersList.getSelectedItem();
    if (!selectedLayerItem || selectedLayerItem.isMainLayer) {
      return;
    }

    const layerName = selectedLayerItem.fullName;

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      delete glyph.layers[layerName];
      return "remove source layer";
    });

    this.selectMainSourceLayer();
  }

  async editGlyphAxes() {
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    if (!varGlyphController) {
      return;
    }
    const dialog = await dialogSetup(
      translate("sidebar.designspace-navigation.glyph-axes.edit"),
      null,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: translate("dialog.okay"), isDefaultButton: true, result: "ok" },
      ]
    );

    const columnDescriptions = [
      {
        key: "name",
        title: translate("axes.names.name"),
        width: "8em",
        editable: true,
      },
      {
        key: "minValue",
        title: translate("axes.range.minimum"),
        width: "5em",
        align: "right",
        editable: true,
        formatter: NumberFormatter,
      },
      {
        key: "defaultValue",
        title: translate("axes.range.default"),
        width: "5em",
        align: "right",
        editable: true,
        formatter: NumberFormatter,
      },
      {
        key: "maxValue",
        title: translate("axes.range.maxium"),
        width: "5em",
        align: "right",
        editable: true,
        formatter: NumberFormatter,
      },
    ];

    const axisList = html.createDomElement("ui-list");
    axisList.columnDescriptions = columnDescriptions;
    axisList.showHeader = true;
    axisList.minHeight = "3em";
    const axisItems = varGlyphController.axes.map((axis) => {
      return { ...axis };
    });
    axisList.setItems(axisItems);

    const addRemoveAxisButtons = html.createDomElement("add-remove-buttons", {
      id: "axis-list-add-remove-buttons",
    });
    addRemoveAxisButtons.disableRemoveButton = true;

    addRemoveAxisButtons.addButtonCallback = (event) => {
      const index = axisItems.length;
      axisItems.push({
        name: "UntitledAxis",
        minValue: 0,
        defaultValue: 0,
        maxValue: 100,
      });
      axisList.setItems(axisItems);
      axisList.editCell(index, "name");
    };

    addRemoveAxisButtons.removeButtonCallback = (event) => {
      const index = axisList.getSelectedItemIndex();
      if (index !== undefined) {
        axisItems.splice(index, 1);
        axisList.setItems(axisItems);
      }
    };

    axisList.addEventListener("listSelectionChanged", (event) => {
      addRemoveAxisButtons.disableRemoveButton =
        axisList.getSelectedItemIndex() === undefined;
    });

    const contentElement = html.div({ style: "display: grid; grid-gap: 0.5em;" }, [
      axisList,
      addRemoveAxisButtons,
    ]);

    dialog.setContent(contentElement);
    if (!(await dialog.run())) {
      return;
    }

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      // This doesn't work yet:
      // glyph.axes = axisItems;
      // Work around like this:
      glyph.axes.splice(0, glyph.axes.length, ...axisItems);
      return translate("sidebar.designspace-navigation.glyph-axes.edit");
    });
  }

  async _updateInterpolationErrorInfo() {
    const infoElement = this.accordion.querySelector("#interpolation-error-info");
    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    const glyphController = await this.sceneModel.getSelectedStaticGlyphController();

    const modelErrors = varGlyphController?.model.getModelErrors() || [];
    const instantiateErrors = glyphController?.errors || [];

    infoElement.innerText = "";

    if (!instantiateErrors.length && !modelErrors.length) {
      return;
    }

    const errors = instantiateErrors.length ? instantiateErrors : modelErrors;

    for (const error of errors) {
      let icon = "bug";
      switch (error.type) {
        case "model-warning":
          icon = "alert-triangle";
          break;
        case "model-error":
          icon = "alert-circle";
      }
      const nestedGlyphs =
        error.glyphs?.length > 1
          ? error.glyphs
              .slice(1)
              .map((gn) => "→\u00A0" + gn)
              .join(" ") + ": "
          : "";
      const msg = `${nestedGlyphs}${error.message}`;
      infoElement.appendChild(
        html.createDomElement("inline-svg", {
          class: "interpolation-error-icon",
          src: icon,
        })
      );
      infoElement.append(msg);
      infoElement.appendChild(html.br());
    }
  }
}

function foldNLIAxes(axes) {
  // Fold NLI axes into single axes
  const axisInfo = {};
  for (const axis of axes || []) {
    const baseName = getAxisBaseName(axis.name);
    if (axisInfo[baseName]) {
      continue;
    }
    axisInfo[baseName] = { ...axis, name: baseName };
  }
  return Object.values(axisInfo);
}

function getGlyphAxisNamesSet(glyph) {
  return new Set(glyph.axes.map((axis) => axis.name));
}

function stripLocation(location, locationBase, fontSources) {
  const baseLocation = fontSources[locationBase]?.location || {};
  return locationBase
    ? filterObject(location, (name, value) => baseLocation[name] !== value)
    : location;
}

function selectLookList(id, look = "select") {
  const list = html.createDomElement("ui-list", { id });
  list.setAttribute("look", look);
  return list;
}

function makeIconCellFactory(
  iconPaths,
  triggerOnDoubleClick = false,
  switchValue = null
) {
  return (item, colDesc) => {
    const focus = new FocusKeeper();
    const value = item[colDesc.key];
    if (value == undefined) {
      return html.div();
    }
    const clickSymbol = triggerOnDoubleClick ? "ondblclick" : "onclick";
    const iconElement = html.createDomElement("inline-svg", {
      src: iconPaths[boolInt(value)],
      style: "width: 1.2em; height: 1.2em;",
      onmousedown: focus.save,
      ondblclick: (event) => {
        event.stopImmediatePropagation();
      },
      [clickSymbol]: (event) => {
        const { newValue, selectItem } = switchValue
          ? switchValue(item, colDesc.key)
          : { newValue: !item[colDesc.key] };
        item[colDesc.key] = newValue;
        iconElement.src = iconPaths[boolInt(newValue)];
        if (!selectItem) {
          event.stopImmediatePropagation();
        }
        focus.restore();
      },
    });
    item[controllerKey].addKeyListener(colDesc.key, (event) => {
      iconElement.src = iconPaths[boolInt(event.newValue)];
    });
    return iconElement;
  };
}

function interpolationErrorCell(item, colDesc) {
  const value = item[colDesc.key];
  return value?.error
    ? html.createDomElement("inline-svg", {
        src: value.isModelError ? "alert-circle" : "bug",
        style: "width: 1.2em; height: 1.2em; color: var(--fontra-light-red-color);",
        onclick: (event) => {
          event.stopImmediatePropagation();
          message(
            translate("sources.warning.interpolation-incompatibility"),
            escapeHTMLCharacters(value.error)
          );
        },
      })
    : "";
}

const interpolationContributionIconSources = [...range(1, 6)].map(
  (index) => `antenna-bars-${index}`
);

function interpolationContributionCell(item, colDesc) {
  const iconElement = html.createDomElement("inline-svg", {
    src: "",
    style: "width: 1.2em; height: 1.2em;",
  });

  function updateFromItem() {
    const rawValue = item[colDesc.key];
    if (rawValue != null) {
      let index;
      index = Math.min(Math.round(Math.sqrt(Math.abs(rawValue)) * 4), 4);
      if (index === 0 && Math.abs(rawValue) > 0.00001) {
        // Ensure non-zero has one "bar"
        index = 1;
      }
      iconElement.src = interpolationContributionIconSources[index];
      iconElement.style.color = rawValue < 0 ? "#F36" : null;
      iconElement.style.transform = rawValue < 0 ? "scale(-1, 1)" : null;
    } else {
      iconElement.src = "";
    }
  }

  const controller = item[controllerKey];
  controller.addKeyListener(colDesc.key, (event) => {
    updateFromItem();
  });

  updateFromItem();

  return iconElement;
}

function statusListCell(item, colDesc) {
  const value = item[colDesc.key];
  let color;
  for (const statusDef of colDesc.statusFieldDefinitions) {
    if (value === statusDef.value) {
      color = statusDef.color;
    }
  }
  const onclick = (event) => {
    const cell = event.target;
    const cellRect = cell.getBoundingClientRect();
    const menuItems = colDesc.menuItems.map((menuItem) => {
      return {
        ...menuItem,
        checked: menuItem.statusDef.value === item[colDesc.key],
        callback: () => {
          item[colDesc.key] = menuItem.statusDef.value;
          cell.style = cellColorStyle(menuItem.statusDef.color);
        },
      };
    });
    showMenu(menuItems, { x: cellRect.left, y: cellRect.bottom });
  };
  const props = {
    class: "status-cell",
    onclick: onclick,
  };
  if (color) {
    props["style"] = cellColorStyle(color);
    return html.div(props);
  } else {
    props["style"] = "width: 100%;";
    return html.div(props, [value === undefined ? "" : value]);
  }
}

function cellColorStyle(color) {
  return `background-color: ${rgbaToCSS(color)}; width: 100%;`;
}

async function saveGlyphNote(glyphName, sceneController, newNote) {
  await sceneController.editNamedGlyphAndRecordChanges(glyphName, (glyph) => {
    const oldNote = glyph.customData["fontra.glyph.note"];
    glyph.customData["fontra.glyph.note"] = newNote;
    return translate(
      oldNote
        ? newNote
          ? "sidebar.glyph-note.undo.edit"
          : "sidebar.glyph-note.undo.delete"
        : "sidebar.glyph-note.undo.add"
    );
  });
}

function getSourceCompareFunc(locationProperty, axisNames) {
  return (a, b) => {
    const locA = a[locationProperty];
    const locB = b[locationProperty];
    for (const axisName of axisNames) {
      const valueA = locA[axisName];
      const valueB = locB[axisName];
      if (valueA !== valueB) {
        return valueA < valueB ? -1 : 0;
      }
    }
    return 0;
  };
}

customElements.define("panel-designspace-navigation", DesignspaceNavigationPanel);
