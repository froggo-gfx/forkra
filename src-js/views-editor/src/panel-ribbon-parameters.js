import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { isScrubCancelled } from "@fontra/core/number-scrub.js";
import { checkmark } from "@fontra/core/ui-utils.js";
import { MAX_TIP_CUT_ANGLE } from "@fontra/core/serif-geometry.js";
import {
  SERIF_HALF_FIELDS,
  DEFAULT_SERIF_PRESET,
  DEFAULT_CORNER_CURVATURE,
  RIBBON_LOCK_KINDS,
  RIBBON_SOURCE_DEFAULT_KEYS,
  VALID_SERIF_AXIS_MODES,
  VALID_SERIF_SIDES,
  applySerifPreset,
  getRibbonData,
  getRibbonGlyphCase,
  getRibbonPointPreset,
  getRibbonPointPresetPick,
  getTerminalPresetFields,
  getTerminalPresetSourceKey,
  isRibbonPointPresetStale,
  setRibbonPointTotalWidth,
  DEFAULT_RIBBON_WIDTH,
  applyRibbonWidthPreset,
  applyTerminalPreset,
  normalizeTerminalPreset,
  resolveEffectiveSourceRibbonDefault,
  setRibbonCapParameters,
  setRibbonCornerParameters,
  setSourceRibbonDefaultsValues,
} from "@fontra/core/ribbon-model.js";
import { throttleCalls } from "@fontra/core/utils.ts";
import { showMenu } from "@fontra/web-components/menu-panel.js";
import { linkedPair } from "@fontra/web-components/chain-link.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/multi-select-dropdown.js";
import "@fontra/web-components/overflow-button.js";
import "@fontra/web-components/latch-button.js";
import "@fontra/web-components/overflow-popover.js";
import "@fontra/web-components/segmented-control.js";
import { Form } from "@fontra/web-components/ui-form.js";
import { PresetHeaderControl } from "./preset-header-control.js";
import {
  RIBBON_PANEL_SENDER,
  nudgePanelCapParameterStream,
  nudgePanelCornerDistanceStream,
  setPanelCornerDistributionStream,
  nudgePanelPointWidthStream,
  forcePanelSerifSide,
  nudgePanelSerifValueStream,
  resetPanelGeneratedHandle,
  resetPanelEdgePoints,
  setPanelCapParameters,
  setPanelCapStyle,
  setPanelContourSingleSided,
  setPanelCornerParameters,
  setPanelPointDistribution,
  setPanelPointDistributionStream,
  setPanelPointLinked,
  setPanelPointSideWidth,
  setPanelPointTied,
  setPanelPointTotalWidth,
  setPanelPointWidthPreset,
  setPanelPointValuesStream,
  setPanelEdgePointAngleLock,
  setPanelEdgePointAngleLockMode,
  setPanelEdgePointDetached,
  setPanelEdgePointLocked,
  setPanelSerifParameters,
  setPanelSerifLink,
  setPanelSerifParametersStream,
  setPanelTerminalPreset,
  setPanelPointPresetBond,
  refreshPanelPointPresets,
  resetPanelPointPresets,
} from "./ribbon-panel-edits.js";
import {
  collectEdgePointEditTargets,
  captureSelectionTerminalShape,
  captureSelectionWidthPreset,
  collectRibbonPanelSelection,
  collectWidthEditPoints,
  makeRibbonPanelStateSignature,
  singleGeneratedHandleTarget,
  summarizeRibbonCapSelection,
  summarizeRibbonCapStyleSelection,
  summarizeRibbonContourSelection,
  summarizeRibbonCornerSelection,
  summarizeRibbonPointWidths,
  summarizeRibbonEdgePointAngleLockSelection,
  summarizeRibbonEdgePointSelection,
  summarizeRibbonSerifSelection,
} from "./ribbon-panel-model.js";

// 20 slider positions mapped logarithmically onto [CAP_RADIUS_MIN, CAP_RADIUS_MAX].
const DEFAULT_CAP_RADIUS_RATIO = 1 / 8;
const DEFAULT_CAP_TENSION = 0.55;
const DEFAULT_CAP_ANGLE = 0;
const CAP_RADIUS_MIN = 1 / 128;
const CAP_RADIUS_MAX = 1 / 4;
export const CAP_RADIUS_POSITIONS = 20;
export const CAP_ANGLE_MIN = -85;
export const CAP_ANGLE_MAX = 85;
const DEFAULT_CAP_BALL_RATIO = 1.2;
export const CAP_BALL_MIN = 105;
export const CAP_BALL_MAX = 300;
const DEFAULT_CAP_BALL_SHAPE = 0;
export const CAP_SHAPE_MIN = 0;
export const CAP_SHAPE_MAX = 100;
// 100 puts the rounding's ends on both walls; a hard limit.
const DEFAULT_CAP_BALL_EASING = 0;
// 0 chamfer; 100 handles on the tangent crossing.
const DEFAULT_CAP_BALL_EASE_CURVATURE = 0.55;
export const CAP_BALL_EASE_CURVATURE_MAX = 100;

// Shown for unstored fields, so a captured preset stores what is on screen.
export const TERMINAL_FIELD_FALLBACKS = {
  capAngle: DEFAULT_CAP_ANGLE,
  capDistance: 0,
  capRadiusRatio: DEFAULT_CAP_RADIUS_RATIO,
  capTension: DEFAULT_CAP_TENSION,
  capBallRatio: DEFAULT_CAP_BALL_RATIO,
  capBallShape: DEFAULT_CAP_BALL_SHAPE,
  capBallEasing: DEFAULT_CAP_BALL_EASING,
  capBallEaseCurvature: DEFAULT_CAP_BALL_EASE_CURVATURE,
};
export const CAP_BALL_EASING_MAX = 100;

export function capRadiusRatioFromIndex(index) {
  const clampedIndex = Math.min(Math.max(index, 0), CAP_RADIUS_POSITIONS - 1);
  const t = clampedIndex / (CAP_RADIUS_POSITIONS - 1);
  const minLog = Math.log2(CAP_RADIUS_MIN);
  const maxLog = Math.log2(CAP_RADIUS_MAX);
  return 2 ** (minLog + t * (maxLog - minLog));
}

export function capRadiusIndexFromRatio(ratio) {
  const clampedRatio = Math.min(Math.max(ratio, CAP_RADIUS_MIN), CAP_RADIUS_MAX);
  const minLog = Math.log2(CAP_RADIUS_MIN);
  const maxLog = Math.log2(CAP_RADIUS_MAX);
  const t = (Math.log2(clampedRatio) - minLog) / (maxLog - minLog);
  return Math.round(t * (CAP_RADIUS_POSITIONS - 1));
}

// Slider to model units: radius is a 1-based log position; tension, roundness, reach and strength are percent.
function capValuesFromField(name, value) {
  if (name === "radius") {
    return { capRadiusRatio: capRadiusRatioFromIndex(Number(value) - 1) };
  }
  if (name === "tension") {
    return { capTension: Number(value) / 100 };
  }
  if (name === "angle") {
    return { capAngle: Number(value) };
  }
  if (name === "distance") {
    return { capDistance: Number(value) };
  }
  if (name === "ball") {
    return { capBallRatio: Number(value) / 100 };
  }
  if (name === "ballshape") {
    return { capBallShape: Number(value) / 100 };
  }
  if (name === "balleasing") {
    return { capBallEasing: Math.min(Math.max(Number(value) / 100, 0), 1) };
  }
  if (name === "balleasecurvature") {
    return { capBallEaseCurvature: Math.min(Math.max(Number(value) / 100, 0), 1) };
  }
  if (name === "ballside") {
    return { capBallSide: value };
  }
  return null;
}

export const SERIF_FIELD_GROUPS = [
  ["serif-group-wing", ["wingLength", "tipThickness", "wingSlope", "tipCutAngle"]],
  ["serif-group-bracket", ["reach", "tension", "concavity"]],
  ["serif-group-easing", ["easeDistance", "easeCurvature"]],
];
export const SERIF_PERCENT_FIELD_BOUNDS = {
  tension: { minValue: 0, maxValue: 100 },
  concavity: { minValue: -100, maxValue: 100 },
  easeDistance: { minValue: 0, maxValue: 100 },
  easeCurvature: { minValue: 0, maxValue: 100 },
};
export const SERIF_FIELD_DEFAULT_VALUES = {
  wingLength: 0,
  tipThickness: 0,
  wingSlope: 0,
  tipCutAngle: 0,
  reach: 0,
  tension: 56,
  concavity: 100,
  easeDistance: 0,
  easeCurvature: 56,
};
export const SERIF_CUP_FIELD_DEFAULT_VALUES = {
  cup: 0,
  cupbalance: 0,
  cuptension: 100,
};

// Width writers move by a change, so the drag stream is converted to change since the drag start. The cancel sentinel and functions ("*2") pass through.
export async function* changesFrom(valueStream, startValue) {
  const start = Number(startValue) || 0;
  for await (const value of valueStream) {
    yield isScrubCancelled(value) || typeof value === "function"
      ? value
      : Number(value) - start;
  }
}

// Flattened so the layout signature and in-place refresh treat packed fields like separate rows (otherwise every edit rebuilds and loses focus).
function formFieldsOf(item) {
  if (item?.type !== "universal-row") {
    return [item];
  }
  // Kept for its label in the layout; no key, so value refresh skips it.
  return [item, item.field1, item.field2, item.field3].filter((field) => field);
}

// Everything but values: equal signatures update inputs in place.
export function formContentsLayoutSignature(formContents) {
  return formContents
    .flatMap((item) => formFieldsOf(item))
    .map((item) =>
      [
        item.type,
        item.key ?? "",
        item.label ?? "",
        // Value/"mixed" switches and placeholders change the input, so they are layout.
        item.displayValue ?? "",
        item.placeholder ?? "",
        item.disabled ? "1" : "",
        item.minValue ?? "",
        item.maxValue ?? "",
        item.step ?? "",
        (item.options || []).map((option) => option.value).join(","),
        // Keyless button and dropdown rows cannot refresh in place (handlers close over values); their text counts as layout.
        item.element?.textContent ?? "",
        // Rows reused across builds have no own text; layoutKey distinguishes them.
        item.layoutKey ?? "",
      ].join("")
    )
    .join("");
}

function percentSummary(summary) {
  return {
    value: summary.value == null ? null : Math.round(summary.value * 100),
    mixed: summary.mixed,
  };
}

function serifHalfValueFromField(field, value) {
  if (field in SERIF_PERCENT_FIELD_BOUNDS) {
    return Number(value) / 100;
  }
  return Number(value);
}

function serifHalfValuesFromField(name, value) {
  const [scope, field] = String(name).split("-");
  if (!SERIF_HALF_FIELDS.includes(field)) {
    return null;
  }
  const resolved = value == null ? null : serifHalfValueFromField(field, value);
  const values = {};
  for (const side of scope === "both" ? ["left", "right"] : [scope]) {
    values[side] = { [field]: resolved };
  }
  return values;
}

// Serif numbers a label scrub moves; shared fields drive both sides.
function serifNudgeTargets(name) {
  if (name === "cup") {
    return [{ field: "undersideCup" }];
  }
  if (name === "cuptension" || name === "cupbalance") {
    return [];
  }
  const [scope, field] = String(name).split("-");
  if (!SERIF_HALF_FIELDS.includes(field)) {
    return [];
  }
  return (scope === "both" ? ["left", "right"] : [scope]).map((side) => ({
    side,
    field,
  }));
}

// Keys are `<side>-<parameter>`, so linked and unlinked fields reach the same writer.
function cornerValuesFromField(name, value) {
  const [side, parameter] = String(name).split("-");
  if (side !== "left" && side !== "right") {
    return null;
  }
  if (parameter === "distance") {
    return { side, distance: Number(value) };
  }
  if (parameter === "curvature") {
    return { side, curvature: Number(value) / 100 };
  }
  return null;
}

function cornerValuesFromDistribution(value) {
  return { distribution: Number(value) };
}

function percentOfRatio(summary) {
  return {
    mixed: summary.mixed,
    value: summary.value == null ? null : summary.value * 100,
  };
}

const LOCK_ICONS = {
  handles: "lock-handle",
  slide: "lock-shift",
  width: "lock-width",
};

export default class RibbonParametersPanel {
  constructor(editorController, contentElement) {
    this.editorController = editorController;
    this.infoForm = new Form();
    contentElement.appendChild(html.div({ class: "card" }, [this.infoForm]));
    this.fontController = this.editorController.fontController;
    this.sceneController = this.editorController.sceneController;
    this.sceneSettingsController = this.editorController.sceneSettingsController;

    this._widthSnapshot = null;
    this._widthSnapshotKey = null;
    this._lastSignature = null;

    this.updateBound = this.update.bind(this);
    // True while a field streams a drag; blocks rebuilds (values still refresh).
    this._streamingFieldEdit = false;
    this._throttledGlyphChangeUpdate = throttleCalls(() => {
      this._forceRebuild = true;
      this.update();
    }, 100);
    // Edits that change which controls show wait for their echo; an earlier rebuild would read stale data.
    this._rebuildOnOwnEcho = false;
    this.sceneController.addCurrentGlyphChangeListener((event) => {
      // Our own async echo must not schedule a second rebuild mid-drag.
      if (event?.senderID === RIBBON_PANEL_SENDER) {
        // Let our own drags through so other fields follow (values only).
        if (this._streamingFieldEdit) {
          this._throttledGlyphChangeUpdate();
          return;
        }
        if (!this._rebuildOnOwnEcho) {
          return;
        }
        this._rebuildOnOwnEcho = false;
      }
      this._throttledGlyphChangeUpdate();
    });
    this.sceneSettingsController.addKeyListener(
      [
        "fontLocationSourceMapped",
        "selectedGlyphName",
        "selection",
        "editingLayers",
        "editLayerName",
      ],
      this.updateBound
    );

    // Built once; refreshes keep the node and rebuilds re-place it.
    this.widthChain = html.createDomElement("chain-link", {
      tooltip: translate("sidebar.ribbon-parameters.linked.tooltip"),
    });
    this.widthChain.addEventListener("change", async (event) => {
      await this._onWidthChange("linked", event.detail.linked);
      this._forceRebuild = true;
      await this.update();
    });

    // Built once, not in update(), or value refreshes would drop its fields.
    this._scrubbingFields = new Set();
    this.widthFields = {
      total: this._makeWidthField("total", "total-width"),
      distribution: this._makeWidthField("distribution", "distribution"),
      left: this._makeWidthField("left", "left-width"),
      right: this._makeWidthField("right", "right-width"),
    };
    const fieldRow = (children) =>
      html.div(
        { style: "display: flex; gap: 0.35rem; align-items: center;" },
        children
      );
    this.widthTotalRow = fieldRow([
      this.widthFields.total,
      this.widthFields.distribution,
    ]);
    this.widthSidesRow = fieldRow([
      linkedPair(this.widthFields.left, this.widthChain, this.widthFields.right),
    ]);

    const iconButton = (src, tooltipKey, onclick) => {
      const button = html.createDomElement("icon-button", {
        "src": src,
        "data-tooltip": translate(`sidebar.ribbon-parameters.${tooltipKey}.tooltip`),
        "data-tooltipposition": "top",
      });
      button.onclick = onclick;
      return button;
    };
    // A mixed toggle turns on when clicked.
    const toggleButton = (src, tooltipKey, write) => {
      const button = iconButton(src, tooltipKey, () =>
        this._runOwnEdit(() => write(!button.on))
      );
      return button;
    };
    const latchButton = (src, tooltipKey, write) => {
      const button = html.createDomElement("latch-button", {
        "src": src,
        "data-tooltip": translate(`sidebar.ribbon-parameters.${tooltipKey}.tooltip`),
        "data-tooltipposition": "top",
      });
      button.onclick = () => this._runOwnEdit(() => write(!button.on));
      return button;
    };
    this.tiedButton = latchButton("tie", "tied", (value) =>
      this._onWidthChange("tied", value)
    );
    this.detachButton = latchButton("detach", "detached", (value) =>
      this._onEdgePointChange("detached", value)
    );
    this.resetHandleButton = iconButton("reset-handle", "reset-handle", () =>
      this._singleGeneratedHandle
        ? this._resetSingleGeneratedHandle()
        : this._resetEdgePoints("handles")
    );
    this.resetSlideButton = iconButton("reset-shift", "reset-slide", () =>
      this._resetEdgePoints("slide")
    );
    this.resetAllButton = iconButton("reset-all", "reset-all", () =>
      this._resetEdgePoints("all")
    );
    const iconGroup = (labelKey, buttons, latches = false) => [
      html.span({ class: "selection-row-group-label" }, [
        translate(`sidebar.ribbon-parameters.${labelKey}`),
      ]),
      html.div(
        {
          class: latches
            ? "selection-row-group-icons latches"
            : "selection-row-group-icons tray",
        },
        buttons
      ),
    ];
    this.projectionControl = html.createDomElement("segmented-control", {
      "data-tooltip": translate("sidebar.ribbon-parameters.projection.tooltip"),
      "data-tooltipposition": "top",
      "options": ["both", "left", "right"].map((value) => ({
        value,
        label: translate(`sidebar.ribbon-parameters.projection.${value}`),
      })),
    });
    this.projectionControl.addEventListener("change", (event) =>
      this._runOwnEdit(() => this._onContourChange("single-sided", event.detail.value))
    );
    this.projectionOverflow = html.createDomElement("overflow-button", {
      "data-tooltip": translate("sidebar.ribbon-parameters.projection.options.tooltip"),
      "data-tooltipposition": "top",
    });
    this.projectionOverflow.addEventListener("change", (event) => {
      const checked = event.detail.checked;
      const settings = applicationSettingsController.model;
      settings.ribbonSideModeKeepsForm = checked.includes("keep-form");
      settings.ribbonSideModeKeepsEdits = checked.includes("keep-edits");
      this._refreshProjectionOverflow();
    });
    this._refreshProjectionOverflow();
    this.edgePointAngleControl = html.createDomElement("segmented-control", {
      options: [
        ["auto", "free"],
        ["vertical", "vertical"],
        ["horizontal", "horizontal"],
      ].map(([value, labelKey]) => ({
        value,
        label: translate(`sidebar.ribbon-parameters.force-angle.${labelKey}`),
      })),
    });
    this.edgePointAngleControl.addEventListener("change", (event) =>
      this._runOwnEdit(() => this._onWidthChange("ribanglelock", event.detail.value))
    );
    const footprintCheckRow = () =>
      checkmark(
        false,
        translate("sidebar.ribbon-parameters.edge-point-angle-lock-mode.edgePoint"),
        (checked) =>
          this._runOwnEdit(() =>
            this._onWidthChange("ribanglelockmode", checked ? "edgePoint" : "stroke")
          )
      );
    const edgePointFootprintRow = footprintCheckRow();
    this.edgePointFootprintCheck = edgePointFootprintRow;
    // One lock per point: both copies share it.
    const forceAngleControl = (onChange) => {
      const control = html.createDomElement("segmented-control", {
        options: [
          ["auto", "free"],
          ["vertical", "vertical"],
          ["horizontal", "horizontal"],
        ].map(([value, labelKey]) => ({
          value,
          label: translate(`sidebar.ribbon-parameters.force-angle.${labelKey}`),
        })),
      });
      control.addEventListener("change", (event) =>
        this._runOwnEdit(() => onChange(event.detail.value))
      );
      return control;
    };
    this.flatAngleControl = forceAngleControl((value) =>
      this._onWidthChange("ribanglelock", value)
    );
    const flatFootprintRow = footprintCheckRow();
    this.flatFootprintCheck = flatFootprintRow;
    this.flatAngleRow = html.div(
      { style: "display: flex; gap: 0.75em; align-items: center; flex-wrap: wrap;" },
      [this.flatAngleControl, flatFootprintRow]
    );
    // Free is the tilt mode (tilt 0 is the plain foot). The stored tilt survives switching to Vertical and back.
    this.serifAngleControl = forceAngleControl((value) =>
      this._onSerifChange("axismode", value === "auto" ? "tilt" : value)
    );
    this.edgePointLockButtons = Object.fromEntries(
      RIBBON_LOCK_KINDS.map((kind) => [
        kind,
        latchButton(LOCK_ICONS[kind], `locked.${kind}`, (value) =>
          this._onEdgePointChange(`locked-${kind}`, value)
        ),
      ])
    );
    const cardTitle = (labelKey) =>
      html.span({}, [translate(`sidebar.ribbon-parameters.${labelKey}`)]);
    const cardColumn = (children) =>
      html.div(
        { style: "display: flex; flex-direction: column; gap: 0.25em;" },
        children
      );
    this.edgePointOverflow = html.createDomElement("overflow-popover", {
      "data-tooltip": translate("sidebar.ribbon-parameters.edge-point-options.tooltip"),
      "data-tooltipposition": "top",
    });
    this.edgePointOverflow.content = html.div(
      {
        class: "selection-row-group-icons",
        style: "display: flex; flex-direction: column; align-items: start; gap: 0.9em;",
      },
      [
        cardColumn([cardTitle("edge-point-angle"), this.edgePointAngleControl]),
        edgePointFootprintRow,
        cardColumn([
          cardTitle("group.lock"),
          html.div(
            { style: "display: flex; gap: 0.15em;" },
            Object.values(this.edgePointLockButtons)
          ),
        ]),
      ]
    );
    this.widthPresetControl = new PresetHeaderControl({
      onPick: (index) => {
        const preset = this._widthPresetList()[index];
        if (preset) {
          this._applyWidthPreset(preset);
        }
      },
      onAdd: () => this._addWidthPreset(),
      onUpdate: (index) => this._updateWidthPreset(index),
      onLock: () => this._togglePresetBond("width"),
      onRefresh: () => this._refreshPresetBonds("width"),
      onReset: () => this._resetToDefaults("width"),
    });
    this._terminalPresetType = null;
    this.terminalPresetControl = new PresetHeaderControl({
      onPick: (value) => {
        const type = this._terminalPresetType;
        const preset = type ? this._terminalPresetByValue(type, value) : null;
        if (preset) {
          this._applyTerminalPreset(type, preset);
        }
      },
      onAdd: () => this._addTerminalPreset(this._terminalPresetType),
      onUpdate: (index) => this._updateTerminalPreset(this._terminalPresetType, index),
      onLock: () => this._togglePresetBond("terminal"),
      onRefresh: () => this._refreshPresetBonds("terminal"),
      onReset: () => this._resetToDefaults("terminal"),
    });
    // Changing kind changes the section, so the rebuild waits for the echo.
    this.terminalKindControl = html.createDomElement("segmented-control", {
      options: [
        ["butt", "flat"],
        ["sharp", "sharp"],
        ["round", "round"],
        ["drop", "drop"],
        ["serif", "serif"],
      ].map(([value, labelKey]) => ({
        value,
        label: translate(`sidebar.ribbon-parameters.cap-style.${labelKey}`),
      })),
    });
    this.terminalKindControl.addEventListener("change", (event) => {
      this._rebuildOnOwnEcho = true;
      this._runOwnEdit(() => this._onCapChange("style", event.detail.value));
    });
    this.terminalKindControl.setAttribute("small", "");

    this.capFields = {
      angle: this._makeCapField("angle", "cap-angle"),
      distance: this._makeCapField("distance", "cap-distance"),
    };
    this.sharpRow = fieldRow([this.capFields.angle, this.capFields.distance]);
    this.capFields.radius = this._makeCapField("radius", "cap-radius");
    this.capFields.tension = this._makeCapField("tension", "cap-tension");
    this.roundedRow = fieldRow([this.capFields.radius, this.capFields.tension]);
    this.capFields.ball = this._makeCapField("ball", "cap-ball");
    this.capFields.ballshape = this._makeCapField("ballshape", "cap-ball-shape");
    this.capFields.balleasing = this._makeCapField("balleasing", "cap-ball-easing");
    this.ballRow = fieldRow([this.capFields.ball, this.capFields.ballshape]);
    this.capFields.balleasecurvature = this._makeCapField(
      "balleasecurvature",
      "cap-ball-ease-curvature"
    );
    this.ballEaseRow = fieldRow([
      this.capFields.balleasing,
      this.capFields.balleasecurvature,
    ]);
    this.ballSideDropdown = html.createDomElement("multi-select-dropdown", {
      label: translate("sidebar.ribbon-parameters.cap-ball-side"),
      labelAbove: true,
      singleChoice: true,
      stretch: true,
    });
    this.ballSideDropdown.addEventListener("change", (event) => {
      const value = event.detail.item?.value;
      if (value) {
        this._runOwnEdit(() => this._onCapChange("ballside", value));
      }
    });

    // Closed: the curvature writer copies left to both sides; both distances stay editable (shared-centre rule).
    this.cornerFields = {};
    for (const side of ["left", "right"]) {
      for (const parameter of ["distance", "curvature"]) {
        this.cornerFields[`${side}-${parameter}`] = this._makeCornerField(
          side,
          parameter
        );
      }
    }
    const cornerChain = () => {
      const chain = html.createDomElement("chain-link", {
        tooltip: translate("sidebar.ribbon-parameters.linked.tooltip"),
      });
      chain.addEventListener("change", (event) =>
        this._runOwnEdit(() => this._onCornerChange("linked", event.detail.linked))
      );
      return chain;
    };
    this.cornerChains = [cornerChain(), cornerChain()];
    this.cornerDistanceRow = fieldRow([
      linkedPair(
        this.cornerFields["left-distance"],
        this.cornerChains[0],
        this.cornerFields["right-distance"]
      ),
    ]);
    this.cornerCurvatureRow = fieldRow([
      linkedPair(
        this.cornerFields["left-curvature"],
        this.cornerChains[1],
        this.cornerFields["right-curvature"]
      ),
    ]);
    this.cornerDistributionField = this._makeCompactField(
      "corner:distribution",
      "corner-distribution",
      {
        defaultValue: 0,
        scrub: (valueStream) =>
          setPanelCornerDistributionStream(
            this.sceneController,
            this._widthPoints(),
            valueStream,
            this._undo("set-corner")
          ),
        commit: (value) => this._onCornerChange("distribution", value),
      }
    );
    this.cornerDistributionRow = fieldRow([this.cornerDistributionField]);

    this.serifFields = {};
    this.serifChains = {};
    const labeledRow = (labelKey, children) =>
      html.div({ style: "display: contents;" }, [
        html.span({ class: "row-label" }, [
          translate(`sidebar.ribbon-parameters.${labelKey}`),
        ]),
        fieldRow(children),
      ]);
    const groupTitle = (labelKey) =>
      html.span({ class: "row-group-title" }, [
        translate(`sidebar.ribbon-parameters.${labelKey}`),
      ]);
    const groupBlock = (children) =>
      html.div({ style: "display: contents;" }, children);
    this.serifGroupBlocks = SERIF_FIELD_GROUPS.map(([groupKey, fields]) =>
      groupBlock([
        groupTitle(groupKey),
        ...fields.map((field) => {
          for (const side of ["left", "right"]) {
            this.serifFields[`${side}-${field}`] = this._makeSerifField(side, field);
          }
          const chain = html.createDomElement("chain-link", {
            tooltip: translate("sidebar.ribbon-parameters.linked.tooltip"),
          });
          chain.addEventListener("change", (event) =>
            this._runOwnEdit(() =>
              setPanelSerifLink(
                this.sceneController,
                this._widthPoints(),
                field,
                event.detail.linked,
                this._undo("set-serif")
              )
            )
          );
          this.serifChains[field] = chain;
          return labeledRow(`serif-field.${field}`, [
            linkedPair(
              this.serifFields[`left-${field}`],
              chain,
              this.serifFields[`right-${field}`]
            ),
          ]);
        }),
      ])
    );
    this.serifSidesOverflow = html.createDomElement("overflow-button", {
      "data-tooltip": translate("sidebar.ribbon-parameters.serif-sides.tooltip"),
      "data-tooltipposition": "left",
    });
    this.serifSidesOverflow.addEventListener("change", (event) =>
      this._onSerifSideCheck(event.detail.checked)
    );
    // Built here, not in update(), or value refreshes would drop it.
    this.serifPresetHeader = html.div(
      { class: "control-group", style: "gap: 0.2rem;" },
      [this.terminalPresetControl.element, this.serifSidesOverflow]
    );
    this.terminalTypeTitle = html.span({ class: "terminal-type-title" }, []);
    this.terminalTypeControls = html.div({ class: "control-group" }, []);
    this.terminalTypeHeader = html.div({ class: "control-row" }, [
      this.terminalTypeTitle,
      this.terminalTypeControls,
    ]);
    this.serifCupFields = {
      cup: this._makeSerifCupField("cup", "serif-underside-cup"),
      cupbalance: this._makeSerifCupField("cupbalance", "serif-underside-cup-balance"),
      cuptension: this._makeSerifCupField("cuptension", "serif-underside-cup-tension"),
    };
    this.serifCupBlock = groupBlock([
      groupTitle("serif-group-cup"),
      labeledRow("serif-underside-cup", [this.serifCupFields.cup]),
      labeledRow("serif-underside-cup-balance", [this.serifCupFields.cupbalance]),
      labeledRow("serif-underside-cup-tension", [this.serifCupFields.cuptension]),
    ]);

    // Angle locks do not apply at serif ends, so the serif sets its angle here. Tilt is live only in Free.
    this.serifAxisTiltField = this._makeSerifTiltField();
    this.serifAxisRow = groupBlock([
      groupTitle("serif-group-angle"),
      labeledRow("force-angle", [this.serifAngleControl]),
      labeledRow("serif-axis-tilt", [this.serifAxisTiltField]),
    ]);
    this.serifGrid = html.div(
      {
        style:
          "display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.35rem 0.75em; align-items: center;",
      },
      [...this.serifGroupBlocks, this.serifAxisRow, this.serifCupBlock]
    );
    this.generationIconRow = html.div({ class: "row-pair" }, [
      html.div({ class: "row-group" }, [
        ...iconGroup("group.reset", [
          this.resetHandleButton,
          this.resetSlideButton,
          this.resetAllButton,
        ]),
      ]),
      html.div({ class: "row-group" }, [
        ...iconGroup(
          "group.edgePoint",
          [this.tiedButton, this.detachButton, this.edgePointOverflow],
          true
        ),
      ]),
    ]);
    this.projectionControl.setAttribute("small", "");
    this.projectionHeader = html.div({ class: "control-group" }, [
      this.projectionControl,
      this.projectionOverflow,
    ]);
  }

  // Drags run `scrub` as one undo step; typed values run `commit`. `key` protects the field under the hand.
  // `relative` makes scrubs per point, so "+10" over a mixed selection applies per value.
  _makeCompactField(
    key,
    labelKey,
    { scrub, commit, defaultValue, label, slider, relative }
  ) {
    const field = html.createDomElement("input-field-large", {
      label: label ?? translate(`sidebar.ribbon-parameters.${labelKey}`),
      integer: true,
    });
    field.relativeEntry = !!relative;
    if (slider) {
      field.type = "slider";
    }
    field.defaultValue = defaultValue;
    field.style.flex = "1 1 0";
    field.style.minWidth = "0";
    field.addEventListener("scrubstart", (event) => {
      const { valueStream, startValue } = event.detail;
      this._scrubbingFields.add(key);
      this._runOwnEdit(async () => {
        try {
          await scrub(valueStream, startValue);
        } finally {
          // Before the closing refresh, so the field shows the settled value.
          this._scrubbingFields.delete(key);
        }
      });
    });
    field.addEventListener("change", (event) => {
      // Drag frames come through the stream instead.
      if (this._scrubbingFields.has(key) || event.detail.cancelled) {
        return;
      }
      this._runOwnEdit(() => commit(event.detail.value));
    });
    return field;
  }

  // Drags move each point by the change, keeping mixed selections mixed; distribution streams a value.
  _makeWidthField(name, labelKey) {
    return this._makeCompactField(`width:${name}`, labelKey, {
      defaultValue: name === "distribution" ? 0 : undefined,
      relative: name !== "distribution",
      scrub: (valueStream, startValue) =>
        name === "distribution"
          ? setPanelPointDistributionStream(
              this.sceneController,
              this._widthPoints(),
              valueStream,
              this._undo("set-distribution")
            )
          : nudgePanelPointWidthStream(
              this.sceneController,
              this._widthPoints(),
              name,
              changesFrom(valueStream, startValue),
              this._undo("set-width")
            ),
      commit: (value) => this._onWidthChange(name, value),
    });
  }

  // The side is in the name; distance drags by change, curvature streams values.
  _makeCornerField(side, parameter) {
    const name = `${side}-${parameter}`;
    return this._makeCompactField(`corner:${name}`, `corner-${parameter}-${side}`, {
      defaultValue:
        parameter === "curvature"
          ? Math.round(DEFAULT_CORNER_CURVATURE * 100)
          : undefined,
      relative: parameter === "distance",
      scrub: (valueStream, startValue) =>
        parameter === "distance"
          ? nudgePanelCornerDistanceStream(
              this.sceneController,
              this._widthPoints(),
              side,
              changesFrom(valueStream, startValue),
              this._undo("set-corner")
            )
          : setPanelPointValuesStream(
              this.sceneController,
              this._widthPoints(),
              valueStream,
              (point, contour, value) =>
                setRibbonCornerParameters(point, cornerValuesFromField(name, value)),
              this._undo("set-corner")
            ),
      commit: (value) => this._onCornerChange(name, value),
    });
  }

  // The side is in the name; the link decides whether the other half follows. Lengths and tip cut drag by change, ratios stream values.
  _makeSerifField(side, field) {
    const name = `${side}-${field}`;
    const element = this._makeCompactField(`serif:${name}`, `serif-field.${field}`, {
      label: translate(`sidebar.ribbon-parameters.projection.${side}`),
      defaultValue: SERIF_FIELD_DEFAULT_VALUES[field],
      slider: field === "concavity",
      relative: !(field in SERIF_PERCENT_FIELD_BOUNDS),
      scrub: (valueStream, startValue) =>
        field in SERIF_PERCENT_FIELD_BOUNDS
          ? setPanelSerifParametersStream(
              this.sceneController,
              this._widthPoints(),
              valueStream,
              (value) => serifHalfValuesFromField(name, value),
              this._undo("set-serif")
            )
          : nudgePanelSerifValueStream(
              this.sceneController,
              this._widthPoints(),
              serifNudgeTargets(name),
              changesFrom(valueStream, startValue),
              this._undo("set-serif")
            ),
      commit: (value) => this._onSerifChange(name, value),
    });
    element.addEventListener("contextmenu", (event) =>
      this._showSerifForceMenu(event, side, field)
    );
    return element;
  }

  // Writing tilt also sets the tilt mode.
  _makeSerifTiltField() {
    return this._makeCompactField("serif:axistilt", "serif-axis-tilt", {
      label: "",
      defaultValue: 0,
      scrub: (valueStream) =>
        setPanelSerifParametersStream(
          this.sceneController,
          this._widthPoints(),
          valueStream,
          (value) => ({ axisMode: "tilt", axisTilt: Number(value) }),
          this._undo("set-serif")
        ),
      commit: (value) => this._onSerifChange("axistilt", value),
    });
  }

  _makeSerifCupField(name, labelKey) {
    return this._makeCompactField(`serif:${name}`, labelKey, {
      label: "",
      defaultValue: SERIF_CUP_FIELD_DEFAULT_VALUES[name],
      slider: name === "cuptension",
      relative: name === "cup",
      scrub: (valueStream, startValue) =>
        name === "cup"
          ? nudgePanelSerifValueStream(
              this.sceneController,
              this._widthPoints(),
              serifNudgeTargets("cup"),
              changesFrom(valueStream, startValue),
              this._undo("set-serif")
            )
          : setPanelSerifParametersStream(
              this.sceneController,
              this._widthPoints(),
              valueStream,
              (value) =>
                name === "cuptension"
                  ? { undersideCupTension: Number(value) / 100 }
                  : { undersideCupBalance: Number(value) / 100 },
              this._undo("set-serif")
            ),
      commit: (value) => this._onSerifChange(name, value),
    });
  }

  _showSerifForceMenu(event, side, field) {
    event.preventDefault();
    if (this._scrubbingFields.has(`serif:${side}-${field}`)) {
      return;
    }
    const other = side === "left" ? "right" : "left";
    const otherName = translate(`sidebar.ribbon-parameters.serif-force.${other}`);
    const [groupKey, groupFields] = SERIF_FIELD_GROUPS.find(([, fields]) =>
      fields.includes(field)
    );
    const force = (fields) =>
      this._runOwnEdit(() =>
        forcePanelSerifSide(
          this.sceneController,
          this._widthPoints(),
          side,
          fields,
          this._undo("set-serif")
        )
      );
    showMenu(
      [
        {
          title: translate("sidebar.ribbon-parameters.serif-force.field", otherName),
          callback: () => force([field]),
        },
        {
          title: translate(
            "sidebar.ribbon-parameters.serif-force.group",
            translate(`sidebar.ribbon-parameters.${groupKey}`),
            otherName
          ),
          callback: () => force(groupFields),
        },
        {
          title: translate("sidebar.ribbon-parameters.serif-force.all", otherName),
          callback: () => force(SERIF_HALF_FIELDS),
        },
      ],
      { x: event.clientX, y: event.clientY }
    );
  }

  _onSerifSideCheck(checked) {
    const on = { left: checked.includes("left"), right: checked.includes("right") };
    if (!on.left && !on.right) {
      for (const item of this.serifSidesOverflow.items) {
        item.checked = true;
      }
      return;
    }
    const sides = on.left && on.right ? "both" : on.left ? "left" : "right";
    this._runOwnEdit(() => this._onSerifChange("sides", sides));
  }

  _makeCapField(name, labelKey) {
    const capDefaults = {
      radius: capRadiusIndexFromRatio(DEFAULT_CAP_RADIUS_RATIO) + 1,
      tension: Math.round(DEFAULT_CAP_TENSION * 100),
      angle: DEFAULT_CAP_ANGLE,
      distance: 0,
      ball: Math.round(DEFAULT_CAP_BALL_RATIO * 100),
      ballshape: Math.round(DEFAULT_CAP_BALL_SHAPE * 100),
      balleasing: Math.round(DEFAULT_CAP_BALL_EASING * 100),
      balleasecurvature: Math.round(DEFAULT_CAP_BALL_EASE_CURVATURE * 100),
    };
    return this._makeCompactField(`cap:${name}`, labelKey, {
      defaultValue: capDefaults[name],
      slider: ["radius", "tension", "balleasing", "balleasecurvature"].includes(name),
      relative: name === "distance",
      scrub: (valueStream, startValue) =>
        name === "distance"
          ? nudgePanelCapParameterStream(
              this.sceneController,
              this._widthPoints(),
              "capDistance",
              changesFrom(valueStream, startValue),
              this._undo("set-cap")
            )
          : setPanelPointValuesStream(
              this.sceneController,
              this._widthPoints(),
              valueStream,
              (point, contour, value) =>
                setRibbonCapParameters(point, capValuesFromField(name, value)),
              this._undo("set-cap")
            ),
      commit: (value) => this._onCapChange(name, value),
    });
  }

  // Items carry indices, so Update writes the picked entry.
  _widthPresetList() {
    const list = this._resolveSourceDefault(RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS);
    return Array.isArray(list) ? list.map((preset) => ({ ...preset })) : [];
  }

  _selectionWidthPreset() {
    return this._panelSelection
      ? captureSelectionWidthPreset(this._panelSelection)
      : null;
  }

  // Projection first, so the preset's total is final.
  async _applyWidthPreset(preset) {
    const points = this._widthPoints();
    const contours = this._panelSelection?.contours || [];
    if (!points.length) {
      return;
    }
    const settings = applicationSettingsController.model;
    await this._runOwnEdit(async () => {
      const current = summarizeRibbonContourSelection(contours).singleSided;
      const target =
        preset.side === "left" || preset.side === "right" ? preset.side : null;
      if (contours.length && (current.mixed || (current.value ?? null) !== target)) {
        await setPanelContourSingleSided(
          this.sceneController,
          contours,
          target,
          this._undo("set-single-sided"),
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
        this._undo("set-total-width")
      );
    });
  }

  _canCaptureWidthPreset() {
    return !this.fontController.readOnly && this._selectionWidthPreset() !== null;
  }

  _refreshWidthPresetControls() {
    const glyphCase = getRibbonGlyphCase(this.getSelectedGlyphName());
    const list = this._widthPresetList();
    const bond = this._presetBondSummary("width");
    this._widthBound = bond.any;
    const items = list
      .map((preset, index) => ({ preset, index }))
      .filter(({ preset }) => preset?.case === glyphCase)
      .map(({ preset, index }) => ({
        value: index,
        label: `${preset.name || ""} · ${preset.width}${
          preset.side === "both" ? "" : ` ${preset.side === "left" ? "L" : "R"}`
        }`,
        name: preset.name || "",
      }));
    const captured = this._selectionWidthPreset();
    this._followSelectionPreset(this.widthPresetControl, items, bond.pick, (value) => {
      const preset = list[value];
      return (
        !!captured &&
        Number(preset.width) === Number(captured.width) &&
        (preset.side ?? "both") === captured.side
      );
    });
    this.widthPresetControl.refresh({
      items,
      glyphCase,
      canCapture: this._canCaptureWidthPreset(),
      showPicked: true,
      updateEnabled: (() => {
        const shown = list[this.widthPresetControl.lastPicked];
        return (
          !!shown &&
          !!captured &&
          (Number(shown.width) !== Number(captured.width) ||
            (shown.side ?? "both") !== captured.side)
        );
      })(),
      confirmUpdate: true,
      bond: this._presetBondState("width", bond),
    });
  }

  // Shown preset: the one all selected points are bound to or were given; else the last picked for this selection; else one matching the values; else none.
  _followSelectionPreset(control, items, bondName, matches) {
    // "Same selection" means sharing a point with the last: drags reselect edge points and handles.
    const keys = new Set(
      this._widthPoints().map((entry) => `${entry.contourId}/${entry.pointId}`)
    );
    const previous = control._selectionKeys ?? new Set();
    const sameSelection = [...keys].some((key) => previous.has(key));
    control._selectionKeys = keys;
    const byBond = bondName ? items.find((item) => item.name === bondName) : null;
    const kept = sameSelection
      ? items.find((item) => item.value === control.lastPicked)
      : null;
    const byMatch = items.find((item) => matches(item.value));
    control.lastPicked = (byBond ?? kept ?? byMatch)?.value ?? null;
  }

  _presetByName(kind, name) {
    if (!name) {
      return null;
    }
    const glyphCase = getRibbonGlyphCase(this.getSelectedGlyphName());
    if (kind === "width") {
      return (
        this._widthPresetList().find(
          (preset) => preset.case === glyphCase && preset.name === name
        ) ?? null
      );
    }
    const type = this._terminalPresetType;
    if (!type) {
      return null;
    }
    return (
      this._terminalPresetList(type).find(
        (preset) => preset.case === glyphCase && preset.name === name
      ) ?? null
    );
  }

  _presetBondSummary(kind) {
    const points = this._widthPoints();
    const names = points.map((entry) => {
      const name = getRibbonPointPreset(entry.point, kind);
      return this._presetByName(kind, name) ? name : null;
    });
    const distinct = new Set(names);
    const stale = points.some((entry, index) => {
      const preset = this._presetByName(kind, names[index]);
      return (
        !!preset && isRibbonPointPresetStale(entry.point, kind, preset, entry.contour)
      );
    });
    const picks = points.map((entry, index) =>
      this._pointPresetName(kind, entry, names[index])
    );
    const distinctPicks = new Set(picks);
    return {
      points,
      name: distinct.size === 1 ? names[0] : null,
      mixed: distinct.size > 1,
      any: names.some(Boolean),
      stale,
      pick: distinctPicks.size === 1 ? picks[0] : null,
      picksMixed: distinctPicks.size > 1,
    };
  }

  _pointPresetName(kind, entry, bondName = getRibbonPointPreset(entry.point, kind)) {
    const name = bondName ?? getRibbonPointPresetPick(entry.point, kind);
    return this._presetByName(kind, name) ? name : null;
  }

  _presetBondState(kind, bond) {
    const control =
      kind === "width" ? this.widthPresetControl : this.terminalPresetControl;
    const picked = this._pickedPresetName(kind, control.lastPicked);
    const active = this._presetByName(kind, picked);
    const differs = bond.points.some((entry) => {
      const preset =
        this._presetByName(kind, this._pointPresetName(kind, entry)) ?? active;
      return (
        !!preset && isRibbonPointPresetStale(entry.point, kind, preset, entry.contour)
      );
    });
    return {
      locked: bond.mixed ? "mixed" : !!bond.name && bond.name === picked,
      lockEnabled:
        !this.fontController.readOnly && !!bond.points.length && (!!picked || bond.any),
      stale: differs,
      refreshEnabled: !this.fontController.readOnly && differs,
      resetEnabled: !this.fontController.readOnly && !!bond.points.length,
    };
  }

  _pickedPresetName(kind, picked) {
    if (picked == null || picked === -1) {
      return null;
    }
    if (kind === "width") {
      return this._widthPresetList()[picked]?.name ?? null;
    }
    const type = this._terminalPresetType;
    return type ? (this._terminalPresetByValue(type, picked)?.name ?? null) : null;
  }

  // Values are kept, so a differing preset shows stale.
  async _togglePresetBond(kind) {
    const bond = this._presetBondSummary(kind);
    const control =
      kind === "width" ? this.widthPresetControl : this.terminalPresetControl;
    const picked = this._pickedPresetName(kind, control.lastPicked);
    const name = bond.name && bond.name === picked ? null : picked;
    if (!bond.points.length || (!name && !bond.any)) {
      return;
    }
    await this._runOwnEdit(() =>
      setPanelPointPresetBond(
        this.sceneController,
        bond.points,
        kind,
        name,
        this._undo("set-preset-bond")
      )
    );
  }

  async _resetToDefaults(kind) {
    const points = this._widthPoints();
    if (!points.length) {
      return;
    }
    const type = this._terminalPresetType;
    const serifDefault =
      this._presetByName("terminal", DEFAULT_SERIF_PRESET.name) ?? DEFAULT_SERIF_PRESET;
    await this._runOwnEdit(() =>
      resetPanelPointPresets(
        this.sceneController,
        points,
        kind,
        (point, { defaultWidth }) =>
          kind === "width"
            ? setRibbonPointTotalWidth(
                point,
                defaultWidth,
                defaultWidth ?? DEFAULT_RIBBON_WIDTH
              )
            : applyTerminalPreset(
                point,
                type,
                type === "serif" ? serifDefault : TERMINAL_FIELD_FALLBACKS
              ),
        this._undo("reset-preset")
      )
    );
  }

  async _refreshPresetBonds(kind) {
    const points = this._widthPoints();
    if (!points.length) {
      return;
    }
    const bond = this._presetBondSummary(kind);
    const control =
      kind === "width" ? this.widthPresetControl : this.terminalPresetControl;
    const type = this._terminalPresetType;
    if (!bond.mixed && !bond.picksMixed) {
      const preset = this._presetByName(
        kind,
        bond.pick ?? this._pickedPresetName(kind, control.lastPicked)
      );
      if (preset) {
        await (kind === "width"
          ? this._applyWidthPreset(preset)
          : this._applyTerminalPreset(type, preset));
      }
      return;
    }
    await this._runOwnEdit(async () => {
      if (kind === "width") {
        await this._refreshBoundProjectionSides(points);
      }
      await refreshPanelPointPresets(
        this.sceneController,
        points,
        kind,
        (name) => this._presetByName(kind, name),
        (point, preset, { defaultWidth }) =>
          kind === "width"
            ? applyRibbonWidthPreset(point, defaultWidth, preset)
            : applyTerminalPreset(point, type, preset),
        this._undo("refresh-preset")
      );
    });
  }

  // Side first, so the preset's width is final.
  async _refreshBoundProjectionSides(points) {
    const sidesByContour = new Map();
    for (const entry of points) {
      const preset = this._presetByName("width", this._pointPresetName("width", entry));
      if (!preset) {
        continue;
      }
      const side =
        preset.side === "left" || preset.side === "right" ? preset.side : null;
      const record = sidesByContour.get(entry.contourId) ?? {
        contour: entry.contour,
        sides: new Set(),
      };
      record.sides.add(side);
      sidesByContour.set(entry.contourId, record);
    }
    const contoursBySide = new Map();
    for (const [contourId, { contour, sides }] of sidesByContour) {
      const [side] = sides;
      if (sides.size !== 1 || (contour?.singleSided ?? null) === side) {
        continue;
      }
      contoursBySide.set(side, [...(contoursBySide.get(side) ?? []), { contourId }]);
    }
    const settings = applicationSettingsController.model;
    for (const [side, contours] of contoursBySide) {
      await setPanelContourSingleSided(
        this.sceneController,
        contours,
        side,
        this._undo("set-single-sided"),
        {
          keepForm: settings.ribbonSideModeKeepsForm === true,
          keepEdits: settings.ribbonSideModeKeepsEdits === true,
          presetWrite: true,
        }
      );
    }
  }

  _nextPresetName(list, glyphCase) {
    const count = list.filter((preset) => preset?.case === glyphCase).length;
    return `${translate("sidebar.ribbon-parameters.width-preset")} ${count + 1}`;
  }

  async _addWidthPreset() {
    const captured = this._selectionWidthPreset();
    if (!captured) {
      return;
    }
    const glyphCase = getRibbonGlyphCase(this.getSelectedGlyphName());
    const list = this._widthPresetList();
    list.push({
      name: this._nextPresetName(list, glyphCase),
      width: captured.width,
      side: captured.side,
      case: glyphCase,
    });
    this.widthPresetControl.lastPicked = list.length - 1;
    await this._persistSourceDefaultValues({
      [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]: list,
    });
    this._forceRebuild = true;
    await this.update();
  }

  async _updateWidthPreset(index) {
    const captured = this._selectionWidthPreset();
    const list = this._widthPresetList();
    if (!captured || index == null || !list[index]) {
      return;
    }
    list[index] = { ...list[index], width: captured.width, side: captured.side };
    await this._persistSourceDefaultValues({
      [RIBBON_SOURCE_DEFAULT_KEYS.WIDTH_PRESETS]: list,
    });
    this._forceRebuild = true;
    await this.update();
  }

  _terminalPresetList(type) {
    const key = getTerminalPresetSourceKey(type);
    const list = key ? this._resolveSourceDefault(key) : null;
    return Array.isArray(list)
      ? list.map((preset) => normalizeTerminalPreset(type, preset))
      : [];
  }

  _terminalPresetItems(type) {
    const glyphCase = getRibbonGlyphCase(this.getSelectedGlyphName());
    return [
      ...this._terminalPresetList(type)
        .map((preset, index) => ({ preset, index }))
        .filter(({ preset }) => preset?.case === glyphCase)
        .map(({ preset, index }) => ({
          value: index,
          label: preset.name || "",
          name: preset.name || "",
        })),
    ];
  }

  _terminalPresetByValue(type, value) {
    return this._terminalPresetList(type)[value] ?? null;
  }

  _selectionTerminalPreset(type) {
    return captureSelectionTerminalShape(
      this._panelSelection,
      type,
      TERMINAL_FIELD_FALLBACKS
    );
  }

  _refreshTerminalPresetControl(type) {
    const captured = this.fontController.readOnly
      ? null
      : this._selectionTerminalPreset(type);
    const bond = this._presetBondSummary("terminal");
    const shapeOf = (preset) =>
      type === "serif"
        ? JSON.stringify(applySerifPreset(preset))
        : JSON.stringify(
            (getTerminalPresetFields(type) || []).map((field) =>
              Number(preset?.[field])
            )
          );
    this._followSelectionPreset(
      this.terminalPresetControl,
      this._terminalPresetItems(type),
      bond.pick,
      (value) => {
        const preset = this._terminalPresetByValue(type, value);
        return !!preset && !!captured && shapeOf(preset) === shapeOf(captured);
      }
    );
    if (type !== "serif") {
      this.terminalPresetControl.refresh({
        items: this._terminalPresetItems(type),
        glyphCase: getRibbonGlyphCase(this.getSelectedGlyphName()),
        canCapture: captured !== null,
        showPicked: true,
        bond: this._presetBondState("terminal", bond),
      });
      return;
    }
    const picked = this.terminalPresetControl.lastPicked;
    const preset = picked != null ? this._terminalPresetByValue(type, picked) : null;
    this.terminalPresetControl.refresh({
      items: this._terminalPresetItems(type),
      glyphCase: getRibbonGlyphCase(this.getSelectedGlyphName()),
      canCapture: captured !== null,
      showPicked: true,
      updateEnabled: !!(preset && captured && shapeOf(captured) !== shapeOf(preset)),
      confirmUpdate: true,
      bond: this._presetBondState("terminal", bond),
    });
  }

  async _applyTerminalPreset(type, preset) {
    const points = this._widthPoints();
    if (!points.length) {
      return;
    }
    await this._runOwnEdit(() =>
      setPanelTerminalPreset(
        this.sceneController,
        points,
        type,
        preset,
        this._undo("set-cap")
      )
    );
  }

  async _addTerminalPreset(type) {
    const shape = type ? this._selectionTerminalPreset(type) : null;
    if (!shape) {
      return;
    }
    const glyphCase = getRibbonGlyphCase(this.getSelectedGlyphName());
    const list = this._terminalPresetList(type);
    list.push(
      normalizeTerminalPreset(type, {
        name: this._nextPresetName(list, glyphCase),
        case: glyphCase,
        ...shape,
      })
    );
    this.terminalPresetControl.lastPicked = list.length - 1;
    await this._persistSourceDefaultValues({
      [getTerminalPresetSourceKey(type)]: list,
    });
    this._forceRebuild = true;
    await this.update();
  }

  async _updateTerminalPreset(type, index) {
    const shape = type ? this._selectionTerminalPreset(type) : null;
    const list = type ? this._terminalPresetList(type) : [];
    if (!shape || index == null || !list[index]) {
      return;
    }
    list[index] = normalizeTerminalPreset(type, { ...list[index], ...shape });
    await this._persistSourceDefaultValues({
      [getTerminalPresetSourceKey(type)]: list,
    });
    this._forceRebuild = true;
    await this.update();
  }

  _refreshProjectionOverflow() {
    const settings = applicationSettingsController.model;
    const keepForm = settings.ribbonSideModeKeepsForm === true;
    this.projectionOverflow.items = [
      {
        value: "keep-form",
        label: translate("sidebar.ribbon-parameters.sides.keep-form"),
        checked: keepForm,
      },
      {
        value: "keep-edits",
        label: translate("sidebar.ribbon-parameters.sides.keep-edits"),
        checked: settings.ribbonSideModeKeepsEdits === true,
        disabled: !keepForm,
      },
    ];
  }

  // Non-field panel edits run in this bracket: values refresh during it, the panel rebuilds after.
  async _runOwnEdit(run) {
    this._streamingFieldEdit = true;
    try {
      await run();
    } finally {
      this._streamingFieldEdit = false;
      this._forceRebuild = true;
      await this.update();
    }
  }

  async toggle(on) {
    if (on) {
      await this.update();
    }
  }

  _getPositionedGlyph() {
    return this.sceneController.sceneModel?.getSelectedPositionedGlyph?.() || null;
  }

  _getEditLayerGlyph(positionedGlyph) {
    if (!positionedGlyph) {
      return null;
    }
    const editLayerName =
      this.sceneSettingsController.model?.editLayerName ||
      positionedGlyph.glyph?.layerName;
    const layerGlyph =
      editLayerName && positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph;
    return layerGlyph || positionedGlyph.glyph || null;
  }

  _getEditLayerRibbonData(positionedGlyph) {
    return getRibbonData(this._getEditLayerGlyph(positionedGlyph));
  }

  getSelectedGlyphName() {
    return this.sceneController.sceneSettings?.selectedGlyphName;
  }

  async update() {
    if (!this.infoForm.contentElement.offsetParent) {
      return;
    }
    await this.fontController.ensureInitialized;

    const positionedGlyph = this._getPositionedGlyph();
    const ribbonData = this._getEditLayerRibbonData(positionedGlyph);
    const glyphName = this.getSelectedGlyphName();
    const panelSelection = collectRibbonPanelSelection({
      selection: this.sceneController.selection,
      ribbonData,
    });
    this._panelSelection = panelSelection;

    const signature = makeRibbonPanelStateSignature({
      glyphName,
      editingLayerNames: this.sceneController.editingLayerNames,
      selection: this.sceneController.selection,
      panelSelection: ribbonData ? panelSelection : null,
    });
    if (signature === this._lastSignature && !this._forceRebuild) {
      return;
    }
    this._lastSignature = signature;
    this._forceRebuild = false;

    const formContents = [
      {
        type: "header",
        level: "h1",
        label: translate("sidebar.ribbon-parameters.title"),
        auxiliaryElement: this.projectionHeader,
      },
    ];
    const widthPoints = collectWidthEditPoints(panelSelection);
    // Edge points default to both sides of each resolved point.
    const { edgePoints: edgePointTargets, derived: edgePointsDerived } =
      collectEdgePointEditTargets(panelSelection);
    this._edge_pointTargets = edgePointTargets;
    this._edge_pointsDerived = edgePointsDerived;
    this._singleGeneratedHandle = singleGeneratedHandleTarget(panelSelection);
    // Always shown to keep the layout; inputs grey out without a ribbon point.
    this._buildPointWidthSection(formContents, widthPoints);
    if (widthPoints.length) {
      this._buildCapSection(formContents, widthPoints);
      this._buildCornerSection(formContents, widthPoints);
    }
    formContents.push({ type: "spacer" });

    this._applyFormContents(formContents);
    this.infoForm.onFieldChange = (fieldItem, value, valueStream) =>
      this._onFieldChange(fieldItem, value, valueStream);
    this._scrollToRibbonOnNewSelection(widthPoints.length || edgePointTargets.length);
  }

  // Scroll to the end only on a new selection.
  _scrollToRibbonOnNewSelection(hasRibbon) {
    const key = [...(this.sceneController.selection || [])].sort().join(",");
    if (key === this._lastScrolledSelection) {
      return;
    }
    this._lastScrolledSelection = key;
    if (!hasRibbon) {
      return;
    }
    requestAnimationFrame(() => {
      const area = this.infoForm.closest(".panel-section--scrollable");
      if (area) {
        area.scrollTop = area.scrollHeight;
      }
    });
  }

  // Rebuilding loses focus and drags; value-only changes update inputs in place.
  _applyFormContents(formContents) {
    const layout = formContentsLayoutSignature(formContents);
    if (layout === this._lastFormLayout) {
      for (const item of formContents.flatMap((row) => formFieldsOf(row))) {
        if (item.key == null || !this.infoForm.hasKey(item.key)) {
          continue;
        }
        // Skip the input just used, or it fights the next keystroke.
        if (item.key === this._activeFieldKey) {
          continue;
        }
        this.infoForm.setValue(item.key, item.value);
      }
      return;
    }
    if (this._streamingFieldEdit) {
      return;
    }
    this._lastFormLayout = layout;
    this.infoForm.setFieldDescriptions(formContents);
  }

  _resolveSourceDefault(key) {
    const location =
      this.sceneController.sceneSettings.fontLocationSourceMapped ||
      this.sceneController.sceneSettings.fontLocationSource ||
      {};
    return resolveEffectiveSourceRibbonDefault(this.fontController, location, key);
  }

  _buildPointWidthSection(formContents, widthPoints) {
    const summary = summarizeRibbonPointWidths(widthPoints);
    formContents.push({ type: "divider" });
    this._refreshWidthPresetControls();
    formContents.push({
      type: "header",
      level: "h2",
      label: translate("sidebar.ribbon-parameters.generation"),
      auxiliaryElement: this.widthPresetControl.element,
    });
    // Single-sided: per-side values grey out (still stored).
    const none = !widthPoints.length;
    const sidesGate = {
      disabled: none || summary.singleSided,
      blank: summary.singleSided,
    };
    // Closed chain: Right greys, the writer carries Left by its share (typing only, not drags).
    const linkedClosed = !summary.linked.mixed && summary.linked.value === true;
    this.widthChain.linked = summary.linked.mixed ? null : summary.linked.value;
    this.widthChain.disabled = none || summary.singleSided;
    // Declared minimum, or drags keep counting below it. Mixed fields drag from zero by the change.
    this._refreshWidthField("total", summary.total, { disabled: none, minValue: 0 });
    this._refreshWidthField("distribution", summary.distribution, {
      ...sidesGate,
      minValue: -100,
      maxValue: 100,
      round: true,
    });
    this._refreshWidthField("left", summary.left, { ...sidesGate, minValue: 0 });
    this._refreshWidthField("right", summary.right, {
      ...sidesGate,
      disabled: sidesGate.disabled || linkedClosed,
      minValue: 0,
    });
    formContents.push({
      type: "single-icon",
      element: this.widthTotalRow,
      layoutKey: "widthTotalRow",
    });
    formContents.push({
      type: "single-icon",
      element: this.widthSidesRow,
      layoutKey: "widthSidesRow",
    });

    const edgePoints = this._edge_pointTargets || [];
    const edgePointSummary = summarizeRibbonEdgePointSelection(edgePoints);
    const setToggle = (button, reduced, disabled = false) => {
      button.mixed = !disabled && reduced.mixed;
      button.on = !disabled && !reduced.mixed && reduced.value === true;
      button.disabled = disabled;
    };
    const contours = this._panelSelection?.contours || [];
    const sides = summarizeRibbonContourSelection(contours).singleSided;
    this.projectionControl.value = sides.mixed ? undefined : (sides.value ?? "both");
    this.projectionControl.disabled = !contours.length;
    this.projectionOverflow.disabled = !contours.length;
    this._refreshProjectionOverflow();
    const handleOnly = !!this._singleGeneratedHandle;
    this.resetHandleButton.setAttribute(
      "data-tooltip",
      translate(
        handleOnly
          ? "sidebar.ribbon-parameters.reset-this-handle.tooltip"
          : "sidebar.ribbon-parameters.reset-handle.tooltip"
      )
    );
    this.resetHandleButton.disabled = !handleOnly && !edgePoints.length;
    this.resetSlideButton.disabled = handleOnly || !edgePoints.length;
    this.resetAllButton.disabled = handleOnly || !edgePoints.length;
    setToggle(this.tiedButton, summary.tied, !summary.tied.canTie);
    setToggle(this.detachButton, edgePointSummary.detached, !edgePoints.length);
    this._refreshEdgePointOverflow(widthPoints, edgePoints, edgePointSummary);
    formContents.push({
      type: "single-icon",
      element: this.generationIconRow,
      layoutKey: "generationIconRow",
    });
  }

  _refreshEdgePointOverflow(widthPoints, edgePoints, edgePointSummary) {
    const setToggle = (button, reduced, disabled) => {
      button.mixed = !disabled && reduced.mixed;
      button.on = !disabled && !reduced.mixed && reduced.value === true;
      button.disabled = disabled;
    };
    const edgePointAngleLock = summarizeRibbonEdgePointAngleLockSelection(widthPoints);
    this.edgePointAngleControl.value = edgePointAngleLock.mixed
      ? undefined
      : (edgePointAngleLock.value ?? "auto");
    this.edgePointAngleControl.disabled = !edgePointAngleLock.canEdit;
    const lockMode = edgePointAngleLock.mode;
    this.edgePointFootprintCheck.checked =
      !lockMode.mixed && lockMode.value === "edgePoint";
    this.edgePointFootprintCheck.indeterminate = lockMode.mixed;
    this.edgePointFootprintCheck.disabled = !lockMode.canEdit;
    for (const kind of RIBBON_LOCK_KINDS) {
      setToggle(
        this.edgePointLockButtons[kind],
        edgePointSummary.locked[kind],
        !edgePoints.length
      );
    }
    this.edgePointOverflow.disabled = !edgePoints.length && !edgePointAngleLock.canEdit;
  }

  // Only when every selected point is an open endpoint; never beside Corner rounding.
  _buildCapSection(formContents, widthPoints) {
    const cap = summarizeRibbonCapSelection(widthPoints);
    const capStyle = summarizeRibbonCapStyleSelection(widthPoints);
    this._terminalBound = false;
    if (!capStyle.canEdit) {
      return;
    }
    const styleValue = capStyle.mixed ? null : (capStyle.value ?? "butt");
    // A new kind starts with nothing picked, so Update cannot write one kind's shape over another's.
    const presetType = ["sharp", "round", "drop", "serif"].includes(styleValue)
      ? styleValue
      : null;
    if (presetType !== this._terminalPresetType) {
      this._terminalPresetType = presetType;
      this.terminalPresetControl.lastPicked = null;
    }
    this._terminalBound = this._presetBondSummary("terminal").any;
    if (presetType) {
      this._refreshTerminalPresetControl(presetType);
    }
    formContents.push({ type: "divider" });
    formContents.push({
      type: "header",
      level: "h2",
      label: translate("sidebar.ribbon-parameters.caps"),
      spaceAbove: 4,
      auxiliaryElement: this.terminalKindControl,
      layoutKey: "terminalKind",
    });
    this.terminalKindControl.value = styleValue ?? undefined;
    this.terminalKindControl.disabled = !!this._terminalBound;
    if (presetType) {
      const labelKey = {
        sharp: "sharp",
        round: "round",
        drop: "drop",
        serif: "serif",
      }[presetType];
      this.terminalTypeTitle.textContent = translate(
        `sidebar.ribbon-parameters.cap-style.${labelKey}`
      );
      if (presetType === "serif") {
        this.serifPresetHeader.prepend(this.terminalPresetControl.element);
        this.terminalTypeControls.replaceChildren(this.serifPresetHeader);
      } else {
        this.terminalTypeControls.replaceChildren(this.terminalPresetControl.element);
      }
      formContents.push({
        type: "single-icon",
        element: this.terminalTypeHeader,
        layoutKey: `terminalType-${presetType}`,
      });
    }
    // Flat has no fields, but its angle lock shows here.
    if (styleValue === "butt") {
      const lock = summarizeRibbonEdgePointAngleLockSelection(widthPoints);
      this.flatAngleControl.value = lock.mixed ? undefined : (lock.value ?? "auto");
      this.flatAngleControl.disabled = !lock.canEdit || !!this._terminalBound;
      this.flatFootprintCheck.checked =
        !lock.mode.mixed && lock.mode.value === "edgePoint";
      this.flatFootprintCheck.indeterminate = !!lock.mode.mixed;
      this.flatFootprintCheck.disabled = !lock.mode.canEdit || !!this._terminalBound;
      formContents.push({
        type: "single-icon",
        element: this.flatAngleRow,
        layoutKey: "flatAngleRow",
      });
    }
    if (styleValue === "round") {
      this._refreshCompactField(
        this.capFields.radius,
        "cap:radius",
        {
          value:
            capRadiusIndexFromRatio(
              cap.capRadiusRatio.value ?? DEFAULT_CAP_RADIUS_RATIO
            ) + 1,
          mixed: cap.capRadiusRatio.mixed,
        },
        { minValue: 1, maxValue: CAP_RADIUS_POSITIONS }
      );
      this._refreshCompactField(
        this.capFields.tension,
        "cap:tension",
        {
          value: Math.round((cap.capTension.value ?? DEFAULT_CAP_TENSION) * 100),
          mixed: cap.capTension.mixed,
        },
        { minValue: 0, maxValue: 100 }
      );
      formContents.push({
        type: "single-icon",
        element: this.roundedRow,
        layoutKey: "roundedRow",
      });
    } else if (styleValue === "sharp") {
      this._refreshCompactField(
        this.capFields.angle,
        "cap:angle",
        {
          value: Math.round(cap.capAngle.value ?? DEFAULT_CAP_ANGLE),
          mixed: cap.capAngle.mixed,
        },
        { minValue: CAP_ANGLE_MIN, maxValue: CAP_ANGLE_MAX }
      );
      this._refreshCompactField(
        this.capFields.distance,
        "cap:distance",
        cap.capDistance
      );
      formContents.push({
        type: "single-icon",
        element: this.sharpRow,
        layoutKey: "sharpRow",
      });
    } else if (styleValue === "drop") {
      const percentOf = (summary, fallback) => ({
        value: Math.round((summary.value ?? fallback) * 100),
        mixed: summary.mixed,
      });
      this._refreshCompactField(
        this.capFields.ball,
        "cap:ball",
        percentOf(cap.capBallRatio, DEFAULT_CAP_BALL_RATIO),
        { minValue: CAP_BALL_MIN, maxValue: CAP_BALL_MAX }
      );
      this._refreshCompactField(
        this.capFields.ballshape,
        "cap:ballshape",
        percentOf(cap.capBallShape, DEFAULT_CAP_BALL_SHAPE),
        { minValue: CAP_SHAPE_MIN, maxValue: CAP_SHAPE_MAX }
      );
      this._refreshCompactField(
        this.capFields.balleasing,
        "cap:balleasing",
        percentOf(cap.capBallEasing, DEFAULT_CAP_BALL_EASING),
        { minValue: 0, maxValue: CAP_BALL_EASING_MAX }
      );
      this._refreshCompactField(
        this.capFields.balleasecurvature,
        "cap:balleasecurvature",
        percentOf(cap.capBallEaseCurvature, DEFAULT_CAP_BALL_EASE_CURVATURE),
        { minValue: 0, maxValue: CAP_BALL_EASE_CURVATURE_MAX }
      );
      formContents.push({
        type: "single-icon",
        element: this.ballRow,
        layoutKey: "ballRow",
      });
      formContents.push({
        type: "single-icon",
        element: this.ballEaseRow,
        layoutKey: "ballEaseRow",
      });
      const ballSide = cap.capBallSide.mixed ? null : (cap.capBallSide.value ?? "auto");
      this.ballSideDropdown.items = ["auto", "left", "right"].map((value) => ({
        value,
        label: translate(`sidebar.ribbon-parameters.cap-ball-side.${value}`),
        checked: value === ballSide,
      }));
      this.ballSideDropdown.disabled = !capStyle.canEdit || !!this._terminalBound;
      formContents.push({
        type: "single-icon",
        element: this.ballSideDropdown,
        layoutKey: "ballSideDropdown",
      });
    } else if (styleValue === "serif") {
      this._buildSerifSection(
        formContents,
        widthPoints,
        capStyle.canEdit && !this._terminalBound
      );
    }
  }

  // Corner rounding: distance in font units, curvature in percent; linked shows one pair.
  _buildCornerSection(formContents, widthPoints) {
    const corner = summarizeRibbonCornerSelection(widthPoints);
    if (!corner.canEdit) {
      return;
    }
    formContents.push({ type: "divider" });
    formContents.push({
      type: "header",
      level: "h2",
      label: translate("sidebar.ribbon-parameters.corner-rounding"),
    });
    const asPercent = (summary) => ({
      value: summary.value == null ? null : Math.round(summary.value * 100),
      mixed: summary.mixed,
    });
    const linked = !corner.linked.mixed && corner.linked.value === true;
    for (const chain of this.cornerChains) {
      chain.linked = corner.linked.mixed ? null : corner.linked.value;
    }
    for (const side of ["left", "right"]) {
      this._refreshCompactField(
        this.cornerFields[`${side}-distance`],
        `corner:${side}-distance`,
        {
          ...corner[side].distance,
          value:
            corner[side].distance.value == null
              ? null
              : Math.round(corner[side].distance.value),
        },
        { minValue: 0 }
      );
      this._refreshCompactField(
        this.cornerFields[`${side}-curvature`],
        `corner:${side}-curvature`,
        asPercent(corner[side].curvature),
        { disabled: side === "right" && linked, minValue: 0, maxValue: 100 }
      );
    }
    this._refreshCompactField(
      this.cornerDistributionField,
      "corner:distribution",
      corner.distribution,
      { disabled: !linked, minValue: -100, maxValue: 100, round: true }
    );
    formContents.push({
      type: "single-icon",
      element: this.cornerDistanceRow,
      layoutKey: "cornerDistanceRow",
    });
    formContents.push({
      type: "single-icon",
      element: this.cornerDistributionRow,
      layoutKey: "cornerDistributionRow",
    });
    formContents.push({
      type: "single-icon",
      element: this.cornerCurvatureRow,
      layoutKey: "cornerCurvatureRow",
    });
  }

  // Serifs: nine numbers per half plus the terminal's axis and cup. Lengths in font units; tension, concavity and ease curvature are percent stored as ratios.
  // An off side generates nothing.
  _buildSerifSection(formContents, widthPoints, canEdit) {
    const serif = summarizeRibbonSerifSelection(widthPoints);
    const sides = serif.sides.mixed ? null : (serif.sides.value ?? "both");
    const on = { left: sides !== "right", right: sides !== "left" };
    this.serifSidesOverflow.items = ["left", "right"].map((side) => ({
      value: side,
      label: translate(`sidebar.ribbon-parameters.serif-side.${side}`),
      checked: sides != null && on[side],
    }));
    this.serifSidesOverflow.disabled = !canEdit;
    // Lengths stop at zero except the signed wing slope and tip height. Declared limits stop drags from counting past them.
    const boundsOf = (field) =>
      SERIF_PERCENT_FIELD_BOUNDS[field] ??
      (field === "wingSlope" || field === "tipThickness"
        ? {}
        : field === "tipCutAngle"
          ? { minValue: -MAX_TIP_CUT_ANGLE, maxValue: MAX_TIP_CUT_ANGLE }
          : { minValue: 0 });
    for (const [groupIndex, [, fields]] of SERIF_FIELD_GROUPS.entries()) {
      for (const field of fields) {
        const link = serif.links[field];
        const linked = !link.mixed && link.value === true;
        this.serifChains[field].linked = link.mixed ? null : link.value;
        this.serifChains[field].disabled = !canEdit;
        for (const side of ["left", "right"]) {
          const summary = serif[side][field];
          this._refreshCompactField(
            this.serifFields[`${side}-${field}`],
            `serif:${side}-${field}`,
            field in SERIF_PERCENT_FIELD_BOUNDS ? percentSummary(summary) : summary,
            {
              disabled:
                !canEdit ||
                (sides != null && !on[side]) ||
                (side === "right" && linked),
              ...boundsOf(field),
            }
          );
        }
      }
    }

    const axisMode = serif.axisMode.mixed
      ? null
      : (serif.axisMode.value ?? "perpendicular");
    const free = axisMode === "perpendicular" || axisMode === "tilt";
    this.serifAngleControl.value =
      axisMode === "vertical" || axisMode === "horizontal"
        ? axisMode
        : free
          ? "auto"
          : undefined;
    this.serifAngleControl.disabled = !canEdit;
    // ±40 is a field bound; past about 38 degrees the shape steps.
    this._refreshCompactField(
      this.serifAxisTiltField,
      "serif:axistilt",
      serif.axisTilt,
      {
        disabled: !canEdit || !free,
        minValue: -40,
        maxValue: 40,
      }
    );
    // One cup per terminal; per-half cups would break in the middle.
    this._refreshCompactField(
      this.serifCupFields.cup,
      "serif:cup",
      serif.undersideCup,
      {
        disabled: !canEdit,
        minValue: 0,
      }
    );
    this._refreshCompactField(
      this.serifCupFields.cupbalance,
      "serif:cupbalance",
      percentSummary(serif.undersideCupBalance),
      { disabled: !canEdit, minValue: -100, maxValue: 100 }
    );
    this._refreshCompactField(
      this.serifCupFields.cuptension,
      "serif:cuptension",
      percentSummary(serif.undersideCupTension),
      { disabled: !canEdit, minValue: 0, maxValue: 100 }
    );
    formContents.push({
      type: "single-icon",
      element: this.serifGrid,
      layoutKey: "serifGrid",
    });
  }

  async _persistSourceDefaultValues(values) {
    if (this.fontController.readOnly) {
      return;
    }
    const location =
      this.sceneController.sceneSettings.fontLocationSourceMapped ||
      this.sceneController.sceneSettings.fontLocationSource ||
      {};
    const sourceId =
      this.fontController.fontSourcesInstancer?.getSourceIdentifierForLocation(
        location
      ) || this.fontController.defaultSourceIdentifier;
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
        translate("sidebar.ribbon-parameters.undo.set-defaults"),
        this
      );
    }
  }

  _refreshWidthField(name, summary, options = {}) {
    this._refreshCompactField(this.widthFields[name], `width:${name}`, summary, {
      ...options,
      disabled: !!options.disabled || !!this._widthBound,
    });
  }

  // The field under the hand already shows its value.
  _refreshCompactField(
    field,
    key,
    summary,
    { disabled = false, blank = false, minValue, maxValue, round = false } = {}
  ) {
    field.disabled =
      disabled ||
      (!!this._terminalBound && (key.startsWith("cap:") || key.startsWith("serif:")));
    field.minValue = summary.mixed ? undefined : minValue;
    field.maxValue = summary.mixed ? undefined : maxValue;
    if (this._scrubbingFields.has(key)) {
      return;
    }
    const value =
      blank || summary.mixed || summary.value == null ? null : summary.value;
    field.value = value != null && round ? Math.round(value) : value;
    field.mixed = !blank && summary.mixed;
  }

  async _onFieldChange(fieldItem, value, valueStream) {
    const [group, name] = String(fieldItem.key).split(":");
    this._streamingFieldEdit = true;
    // Skipped by the closing refresh, which would interrupt arrow increments.
    this._activeFieldKey = fieldItem.key;
    try {
      const finalValue = await this._resolveStreamValue(value, valueStream);
      if (isScrubCancelled(finalValue)) {
        return;
      }
      if (group === "width") {
        await this._onWidthChange(name, finalValue);
      } else if (group === "contour") {
        await this._onContourChange(name, finalValue);
      } else if (group === "cap") {
        await this._onCapChange(name, finalValue);
      } else if (group === "corner") {
        await this._onCornerChange(name, finalValue);
      } else if (group === "edgePoint") {
        await this._onEdgePointChange(name, finalValue);
      }
    } finally {
      this._streamingFieldEdit = false;
      // Finished drags take the settled (possibly bounded) value; typed or arrow changes do not write back.
      if (valueStream) {
        this._activeFieldKey = null;
      }
      this._forceRebuild = true;
      await this.update();
      this._activeFieldKey = null;
    }
  }

  // Applies only the final value: one undo record per drag.
  async _resolveStreamValue(value, valueStream) {
    if (!valueStream) {
      return value;
    }
    let last = value;
    for await (const v of valueStream) {
      if (isScrubCancelled(v)) {
        return v;
      }
      last = v;
    }
    return last;
  }

  _widthPoints() {
    return collectWidthEditPoints(this._panelSelection);
  }

  async _onWidthChange(name, value) {
    if (name === "ribanglelock") {
      if (!["auto", "horizontal", "vertical"].includes(value)) {
        return;
      }
      await setPanelEdgePointAngleLock(
        this.sceneController,
        this._widthPoints(),
        value === "auto" ? null : value,
        this._undo("set-edge-point-angle-lock")
      );
      return;
    }
    if (name === "ribanglelockmode") {
      if (!["stroke", "edgePoint"].includes(value)) {
        return;
      }
      await setPanelEdgePointAngleLockMode(
        this.sceneController,
        this._widthPoints(),
        value,
        this._undo("set-edge-point-angle-lock-mode")
      );
      return;
    }
    const points = this._widthPoints();
    const sc = this.sceneController;
    if (name === "linked") {
      await setPanelPointLinked(sc, points, value === true, this._undo("set-linked"));
    } else if (name === "tied") {
      await setPanelPointTied(sc, points, value === true, this._undo("set-tied"));
    } else if (name === "total") {
      await setPanelPointTotalWidth(sc, points, value, this._undo("set-total-width"));
    } else if (name === "left") {
      await setPanelPointSideWidth(sc, points, "left", value, this._undo("set-width"));
    } else if (name === "right") {
      await setPanelPointSideWidth(sc, points, "right", value, this._undo("set-width"));
    } else if (name === "distribution") {
      await setPanelPointDistribution(
        sc,
        points,
        value,
        this._undo("set-distribution")
      );
    }
  }

  async _onContourChange(name, value) {
    const contours = this._panelSelection.contours;
    const sc = this.sceneController;
    if (name === "single-sided") {
      await setPanelContourSingleSided(
        sc,
        contours,
        value === "both" ? null : value,
        this._undo("set-single-sided"),
        {
          keepForm:
            applicationSettingsController.model.ribbonSideModeKeepsForm === true,
          keepEdits:
            applicationSettingsController.model.ribbonSideModeKeepsEdits === true,
        }
      );
    }
  }

  async _onCapChange(name, value) {
    if (name === "style") {
      if (!["butt", "sharp", "round", "drop", "serif"].includes(value)) {
        return;
      }
      const presetValues = {
        capRadiusRatio: capRadiusRatioFromIndex(0),
        capTension: 0,
        capAngle: 0,
        capDistance: 0,
        capBallRatio: CAP_BALL_MIN / 100,
        capBallShape: 0,
        capBallEasing: 0,
        capBallEaseCurvature: DEFAULT_CAP_BALL_EASE_CURVATURE,
      };
      await setPanelCapStyle(
        this.sceneController,
        this._widthPoints(),
        value,
        this._undo("set-cap"),
        presetValues
      );
      return;
    }
    const values = capValuesFromField(name, value);
    if (!values) {
      return;
    }
    await setPanelCapParameters(
      this.sceneController,
      this._widthPoints(),
      values,
      this._undo("set-cap")
    );
  }

  async _onSerifChange(name, value) {
    const apply = (values) =>
      setPanelSerifParameters(
        this.sceneController,
        this._widthPoints(),
        values,
        this._undo("set-serif")
      );

    // Switching a side off keeps its numbers.
    if (name === "sides") {
      if (!VALID_SERIF_SIDES.has(value)) {
        return;
      }
      await apply({ sides: value });
      return;
    }
    if (name === "axismode") {
      if (!VALID_SERIF_AXIS_MODES.has(value)) {
        return;
      }
      await apply({ axisMode: value });
      return;
    }
    if (name === "axistilt") {
      await apply({ axisMode: "tilt", axisTilt: Number(value) });
      return;
    }
    if (name === "cup") {
      await apply({ undersideCup: value == null ? null : Number(value) });
      return;
    }
    if (name === "cuptension") {
      await apply({
        undersideCupTension: value == null ? null : Number(value) / 100,
      });
      return;
    }
    if (name === "cupbalance") {
      await apply({
        undersideCupBalance: value == null ? null : Number(value) / 100,
      });
      return;
    }
    const values = serifHalfValuesFromField(name, value);
    if (values) {
      await apply(values);
    }
  }

  async _onCornerChange(name, value) {
    const values =
      name === "linked"
        ? { linked: value === true }
        : name === "distribution"
          ? cornerValuesFromDistribution(value)
          : cornerValuesFromField(name, value);
    if (!values) {
      return;
    }
    await setPanelCornerParameters(
      this.sceneController,
      this._widthPoints(),
      values,
      this._undo("set-corner")
    );
  }

  async _onEdgePointChange(name, value) {
    if (name.startsWith("locked-")) {
      const kind = name.slice("locked-".length);
      await setPanelEdgePointLocked(
        this.sceneController,
        this._edge_pointTargets,
        kind,
        value === true,
        this._undo(`set-edge-point-locked-${kind}`)
      );
    } else if (name === "detached") {
      await setPanelEdgePointDetached(
        this.sceneController,
        this._edge_pointTargets,
        value === true,
        this._undo("set-edge-point-detached")
      );
    }
  }

  async _resetSingleGeneratedHandle() {
    if (!this._singleGeneratedHandle) {
      return;
    }
    await resetPanelGeneratedHandle(
      this.sceneController,
      this._singleGeneratedHandle,
      this._undo("reset-this-handle")
    );
    this._forceRebuild = true;
    await this.update();
  }

  async _resetEdgePoints(part) {
    await resetPanelEdgePoints(
      this.sceneController,
      this._edge_pointTargets,
      { part },
      this._undo(
        { handles: "reset-handles", slide: "reset-slide", all: "reset-edge-points" }[
          part
        ]
      )
    );
    this._forceRebuild = true;
    await this.update();
  }

  _undo(key) {
    return translate(`sidebar.ribbon-parameters.undo.${key}`);
  }
}
