import { doPerformAction, registerAction } from "@fontra/core/actions.js";
import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { Backend } from "@fontra/core/backend-api.js";
import {
  ChangeCollector,
  applyChange,
  consolidateChanges,
} from "@fontra/core/changes.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { isScrubCancelled, scrubAmountSinceStart } from "@fontra/core/number-scrub.js";
import {
  filterPathByPointIndices,
  getSelectionByContour,
} from "@fontra/core/path-functions.js";
import { rectCenter, rectSize, unionRect } from "@fontra/core/rectangle.ts";
import { balancePathInPlace } from "@fontra/core/harmonization.js";
import { getRibbonData, parseRibbonPointKey } from "@fontra/core/ribbon-model.js";
import { Transform } from "@fontra/core/transform.js";
import {
  enumerate,
  mapObjectValuesAsync,
  parseSelection,
  range,
  reversed,
  zip,
} from "@fontra/core/utils.ts";
import { copyBackgroundImage, copyComponent } from "@fontra/core/var-glyph.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/input-scrub.js";
import "@fontra/web-components/icon-button.js";
import "@fontra/web-components/inline-svg.js";
import { Form } from "@fontra/web-components/ui-form.js";
import { checkmark } from "@fontra/core/ui-utils.js";
import { EditBehaviorFactory } from "./edit-behavior.js";
import {
  applyGeneratedContourRemap,
  computeGeneratedContourRemap,
  getRibbonSelectionBounds,
  makeRibbonPointTargetEntry,
} from "./ribbon-editing.js";
import { balancePanelRibbonPoints } from "./ribbon-panel-edits.js";

export default class TransformationPanel {
  static stylesForm = `
  .ui-form {
    grid-template-columns: max-content minmax(0, 1fr);
    column-gap: 8px;
  }

  .ui-form-value.universal-row {
    gap: 8px;
  }

  .ui-form-label {
    overflow-x: unset;
    display: grid;
    align-items: center;
    justify-content: start;
    height: 1.6em;
  }

  .ui-form-value.universal-row > input-field-large,
  .ui-form-value.universal-row > ui-input-scrub {
    flex: 1 1 0;
    min-width: 0;
  }

  .row-icon {
    width: 16px;
    height: 16px;
  }

  inline-svg.row-icon {
    width: 12px;
    height: 12px;
  }

  inline-svg.row-icon {
    color: var(--icon-base-basic-3);
  }

  inline-svg.row-icon svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .field-row {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
    align-items: center;
    gap: 4px;
  }

  .field-row > input-field-large {
    flex: 1 1 0;
    min-width: 0;
  }

  .origin-buttons {
    display: flex;
    gap: 6px;
    padding-left: 2px;
  }

  .origin-radio-buttons {
    display: grid;
    grid-template-columns: repeat(3, 6px);
    grid-auto-rows: 6px;
    gap: 3px;
    padding: 1.5px;
    flex: 0 0 auto;
  }

  .origin-radio-buttons > input[type="radio"] {
    appearance: none;
    box-sizing: border-box;
    background-color: var(--sl-bsb-sr-rest);
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .origin-radio-buttons > input[type="radio"]:hover {
    background-color: var(--sl-bsb-sr-hover);
  }

  .origin-radio-buttons > input[type="radio"]:checked {
    background-color: var(--sl-bsb-sr-active);
  }

  .origin-radio-buttons > input[type="radio"]:checked:hover {
    background-color: var(--sl-bsb-sr-active-hover);
  }

  .harmonize-report {
    font: var(--ui-text-label-xs);
    letter-spacing: var(--ui-tracking);
    color: var(--text-base-basic-3);
  }

`;

  constructor(editorController, contentElement) {
    this.editorController = editorController;
    this.infoForm = new Form();
    this.infoForm.appendStyle(TransformationPanel.stylesForm);
    contentElement.appendChild(html.div({ class: "card" }, [this.infoForm]));
    this.fontController = this.editorController.fontController;
    this.sceneController = this.editorController.sceneController;

    this.pathOperations = Object.fromEntries(
      [
        Backend.unionPath,
        Backend.subtractPath,
        Backend.intersectPath,
        Backend.excludePath,
      ].map((func) => [func.name, func.bind(Backend)])
    );

    this.transformParameters = {
      scaleX: 100,
      scaleY: 100,
      // Closed: Y follows X; the link survives selection changes.
      scaleLinked: true,
      rotation: 0,
      moveX: 0,
      moveY: 0,
      originX: "center",
      originY: "middle",
      originXButton: undefined,
      originYButton: undefined,
      skewX: 0,
      skewY: 0,
      customDistributionSpacing: null,
      dimensionWidth: null,
      dimensionHeight: null,
    };
    // Values at the last apply: the "before" half of the next apply's undo record.
    this._committedTransformValues = null;

    this.registerActions();

    this.sceneController.sceneSettingsController.addKeyListener(
      [
        "selectedGlyph",
        "selectedGlyphName",
        "selection",
        "fontLocationSourceMapped",
        "glyphLocation",
      ],
      (event) => {
        // A report describes one apply on one selection.
        this.setHarmonizeReport("");
        this.updateDimensions();
        // "By" amounts reset only on selection change, not on apply (reapplying is normal).
        this._resetRelativeTransformFields();
      }
    );
    this.sceneController.addCurrentGlyphChangeListener((event) => {
      this.updateDimensions();
    });
    // Each apply stores before/after field values in its undo record; undo and redo restore them.
    this.sceneController.sceneSettingsController.addKeyListener(
      "lastUndoRedoInfo",
      (event) => {
        const info = event.newValue;
        // Redo records are reversed undo records; only the selection is swapped.
        const values = (info?.isRedo ? info?.redoPanelValues : info?.undoPanelValues)
          ?.transform;
        if (values) {
          this._setRelativeTransformValues(values);
        }
      }
    );
  }

  // The seven Move/Scale/Rotate/Skew values in one place for reset, undo and restore.
  static RELATIVE_TRANSFORM_FIELDS = {
    moveX: { neutral: 0, field: "moveXField" },
    moveY: { neutral: 0, field: "moveYField" },
    rotation: { neutral: 0, field: "rotateField" },
    scaleX: { neutral: 100, field: "scaleXField" },
    scaleY: { neutral: 100, field: "scaleYField" },
    skewX: { neutral: 0, field: "skewXField" },
    skewY: { neutral: 0, field: "skewYField" },
  };

  _relativeTransformValues() {
    const values = {};
    for (const name of Object.keys(TransformationPanel.RELATIVE_TRANSFORM_FIELDS)) {
      values[name] = this.transformParameters[name];
    }
    return values;
  }

  _setRelativeTransformValues(values) {
    // The current values become the next apply's before-half.
    this._committedTransformValues = { ...values };
    for (const [name, { field }] of Object.entries(
      TransformationPanel.RELATIVE_TRANSFORM_FIELDS
    )) {
      const value = values[name];
      this.transformParameters[name] = value;
      if (this[field]) {
        this[field].value = value;
      }
    }
  }

  _transformUndoInfo() {
    const after = this._relativeTransformValues();
    // Before the first apply, undo restores neutral values.
    const before = this._committedTransformValues || this._neutralTransformValues();
    this._committedTransformValues = after;
    return {
      undoPanelValues: { transform: before },
      redoPanelValues: { transform: after },
    };
  }

  _resetRelativeTransformFields() {
    this._setRelativeTransformValues(this._neutralTransformValues());
  }

  _neutralTransformValues() {
    const neutral = {};
    for (const [name, { neutral: value }] of Object.entries(
      TransformationPanel.RELATIVE_TRANSFORM_FIELDS
    )) {
      neutral[name] = value;
    }
    return neutral;
  }

  registerActions() {
    const topic = "0070-action-topics.selection-transformations";

    for (const [direction, scaleX, scaleY] of [
      ["horizontally", -1, 1],
      ["vertically", 1, -1],
    ]) {
      const titleKey = `sidebar.selection-transformation.flip.${direction}`;
      registerAction(
        `action.selection-transformation.flip.${direction}`,
        { topic, titleKey },
        () =>
          this.transformSelection(
            () => new Transform().scale(scaleX, scaleY),
            translate(titleKey)
          )
      );
    }

    const moveActions = [
      ["align.left", alignLeft],
      ["align.center", alignCenter],
      ["align.right", alignRight],
      ["align.top", alignTop],
      ["align.middle", alignMiddle],
      ["align.bottom", alignBottom],
      ["distribute.horizontally", distributeHorizontally],
      ["distribute.vertically", distributeVertically],
    ];
    for (const [keyPart, moveDescriptor] of moveActions) {
      registerAction(
        `action.selection-transformation.${keyPart}`,
        { topic, titleKey: `sidebar.selection-transformation.${keyPart}` },
        () => this.moveObjects(moveDescriptor)
      );
    }

    const pathActions = [
      ["union", this.pathOperations.unionPath],
      ["subtract", this.pathOperations.subtractPath],
      ["intersect", this.pathOperations.intersectPath],
      ["exclude", this.pathOperations.excludePath],
    ];
    for (const [keyPart, pathOperationFunc] of pathActions) {
      registerAction(
        `action.selection-transformation.path-operations.${keyPart}`,
        {
          topic,
          titleKey: `sidebar.selection-transformation.path-operations.${keyPart}`,
        },
        () => this.doPathOperations(pathOperationFunc, keyPart)
      );
    }

    registerAction(
      "action.selection-transformation.harmonize.balance",
      { topic, titleKey: "sidebar.selection-transformation.harmonize.balance" },
      () => this.doBalance()
    );
  }

  // Each scrub is one streaming edit and undo step, recomputed from the pre-drag state each frame; typed values apply on Enter.
  // Scrubs round to 0.1. Rows with options use an icon-button whose click opens the dropdown.
  _rowIcon(src, tooltip, dropdown) {
    if (!dropdown) {
      const icon = html.createDomElement("inline-svg", {
        "class": "row-icon",
        "src": src,
        "data-tooltip": tooltip,
        "data-tooltipposition": "left",
      });
      return { auxiliaryElement: icon };
    }
    const icon = html.createDomElement("icon-button", {
      "class": "row-icon",
      "src": src,
      "data-tooltip": tooltip,
      "data-tooltipposition": "left",
    });
    icon.dropdown = dropdown;
    return { auxiliaryElement: icon };
  }

  _buildScrubXYRow({
    icon,
    tooltip,
    labels = ["X", "Y"],
    valueX,
    valueY,
    step = 0.1,
    onChangeX,
    onChangeY,
    onApply,
    makeTransformationForX,
    makeTransformationForY,
    undoLabel,
  }) {
    const fieldX = html.createDomElement("input-field-large", {
      label: labels[0],
      value: valueX,
      step,
    });
    const fieldY = html.createDomElement("input-field-large", {
      label: labels[1],
      value: valueY,
      step,
    });
    fieldX.addEventListener("change", (event) => onChangeX(event.detail.value));
    fieldY.addEventListener("change", (event) => onChangeY(event.detail.value));
    fieldX.addEventListener("apply", () => onApply());
    fieldY.addEventListener("apply", () => onApply());
    // The shape already has the start value, so each frame applies only the change since.
    fieldX.addEventListener("scrubstart", (event) =>
      this.transformSelectionStream(
        event.detail.valueStream,
        (x) => makeTransformationForX(x, event.detail.startValue),
        undoLabel
      )
    );
    fieldY.addEventListener("scrubstart", (event) =>
      this.transformSelectionStream(
        event.detail.valueStream,
        (y) => makeTransformationForY(y, event.detail.startValue),
        undoLabel
      )
    );
    return {
      fieldX,
      fieldY,
      row: {
        type: "universal-row",
        field1: this._rowIcon(icon, tooltip),
        field2: { type: "auxiliaryElement", auxiliaryElement: fieldX },
        field3: { type: "auxiliaryElement", auxiliaryElement: fieldY },
      },
    };
  }

  async update(senderInfo) {
    if (!this.infoForm.contentElement.offsetParent) {
      // If the info form is not visible, do nothing
      return;
    }

    await this.fontController.ensureInitialized;

    const formContents = [];

    formContents.push({
      type: "header",
      level: "h1",
      label: translate("sidebar.selection-transformation.title"),
    });

    let radioButtonOrigin = html.createDomElement("div", {
      class: "origin-radio-buttons ui-form-center",
    });

    for (const keyY of ["top", "middle", "bottom"]) {
      for (const keyX of ["left", "center", "right"]) {
        const key = `${keyX}-${keyY}`;
        let radioButton = html.createDomElement("input", {
          "type": "radio",
          "value": key,
          "name": "origin",
          "v-model": "role",
          "class": "ui-form-radio-button",
          "checked":
            keyX === this.transformParameters.originX &&
            keyY === this.transformParameters.originY
              ? "checked"
              : "",
          "onclick": (event) => this._changeOrigin(keyX, keyY),
          "data-tooltip": translate(
            `sidebar.selection-transformation.origin.${keyY}.${keyX}.tooltip`
          ),
          "data-tooltipposition": "bottom",
        });
        radioButtonOrigin.appendChild(radioButton);
      }
    }

    const pickButton = html.createDomElement("icon-button", {
      "src": "focus-2",
      "data-tooltip": translate("sidebar.selection-transformation.origin.pick.tooltip"),
      "data-tooltipposition": "bottom",
    });
    pickButton.on = !!this._originPick;
    pickButton.onclick = () =>
      this._originPick ? this._stopOriginPick() : this._startOriginPick();
    this.originPickButton = pickButton;
    const clearButton = html.createDomElement("icon-button", {
      "src": "close",
      "data-tooltip": translate(
        "sidebar.selection-transformation.origin.clear.tooltip"
      ),
      "data-tooltipposition": "bottom",
    });
    clearButton.onclick = () => this._clearOrigin();

    const originField = (label, key) => {
      const field = html.createDomElement("input-field-large", {
        label,
        value: this.transformParameters[`${key}Button`],
      });
      field.type = "number";
      field.addEventListener("change", (event) => {
        this.transformParameters[key] = event.detail.value;
        this.transformParameters[`${key}Button`] = event.detail.value;
        this._checkOriginRadio(null);
      });
      return field;
    };
    this.originXField = originField("X", "originX");
    this.originYField = originField("Y", "originY");

    formContents.push({
      type: "universal-row",
      field1: this._rowIcon(
        "transform-origin",
        translate("sidebar.selection-transformation.origin")
      ),
      field2: { type: "auxiliaryElement", auxiliaryElement: radioButtonOrigin },
      field3: {
        type: "auxiliaryElement",
        auxiliaryElement: html.div({ class: "field-row" }, [
          this.originXField,
          this.originYField,
          html.div({ class: "origin-buttons" }, [pickButton, clearButton]),
        ]),
      },
    });

    const {
      row: moveRow,
      fieldX: moveXField,
      fieldY: moveYField,
    } = this._buildScrubXYRow({
      icon: "transform-move",
      tooltip: translate("sidebar.selection-transformation.move.tooltip"),
      valueX: this.transformParameters.moveX,
      valueY: this.transformParameters.moveY,
      onChangeX: (value) => (this.transformParameters.moveX = value),
      onChangeY: (value) => (this.transformParameters.moveY = value),
      onApply: () =>
        this.transformSelection(
          () =>
            new Transform().translate(
              this.transformParameters.moveX,
              this.transformParameters.moveY
            ),
          "move"
        ),
      makeTransformationForX: (x, startX) => () =>
        new Transform().translate(scrubAmountSinceStart(x, startX, "offset"), 0),
      makeTransformationForY: (y, startY) => () =>
        new Transform().translate(0, scrubAmountSinceStart(y, startY, "offset")),
      undoLabel: "move",
    });
    this.moveXField = moveXField;
    this.moveYField = moveYField;
    formContents.push(moveRow);

    const scaleYFor = (x) =>
      this.transformParameters.scaleLinked ? x : this.transformParameters.scaleY;
    // Linked: Y follows X. Reset and undo write the inner inputs via RELATIVE_TRANSFORM_FIELDS.
    const scaleInput = html.createDomElement("ui-input-scrub");
    scaleInput.leftLabel = "X";
    scaleInput.rightLabel = "Y";
    scaleInput.step = 0.1;
    scaleInput.leftValue = this.transformParameters.scaleX;
    scaleInput.rightValue = this.transformParameters.scaleY;
    scaleInput.link = this.transformParameters.scaleLinked ? "on" : "off";
    scaleInput.linkTooltip = translate("sidebar.ribbon-parameters.linked.tooltip");
    this.scaleXField = scaleInput.leftField;
    this.scaleYField = scaleInput.rightField;
    scaleInput.addEventListener("change", (event) => {
      const { value, side } = event.detail;
      if (side === "left") {
        this.transformParameters.scaleX = value;
        if (this.transformParameters.scaleLinked) {
          this.transformParameters.scaleY = value;
        }
      } else {
        this.transformParameters.scaleY = value;
      }
    });
    scaleInput.addEventListener("apply", () =>
      this.transformSelection(
        () =>
          new Transform().scale(
            this.transformParameters.scaleX / 100,
            scaleYFor(this.transformParameters.scaleX) / 100
          ),
        "scale"
      )
    );
    // The composite forwards scrubstart (one drag, one undo step); `side` picks the axis. Linked, both use X's ratio.
    scaleInput.addEventListener("scrubstart", (event) => {
      const { valueStream, startValue, side } = event.detail;
      this.transformSelectionStream(
        valueStream,
        side === "left"
          ? (x) => () => {
              const ratio = scrubAmountSinceStart(x, startValue, "ratio");
              return new Transform().scale(
                ratio,
                this.transformParameters.scaleLinked ? ratio : 1
              );
            }
          : (y) => () =>
              new Transform().scale(1, scrubAmountSinceStart(y, startValue, "ratio")),
        "scale"
      );
    });
    scaleInput.addEventListener("link-changed", (event) => {
      const linked = event.detail.linked;
      this.transformParameters.scaleLinked = linked;
      if (linked) {
        this.transformParameters.scaleY = this.transformParameters.scaleX;
      }
    });
    const scaleRow = {
      type: "universal-row",
      field1: this._rowIcon(
        "transform-scale",
        translate("sidebar.selection-transformation.scale")
      ),
      field2: { type: "auxiliaryElement", auxiliaryElement: scaleInput },
      field3: {},
    };

    const rotateField = html.createDomElement("input-field-large", {
      label: "Angle",
      value: this.transformParameters.rotation,
      step: 0.1,
    });
    const applyRotate = () =>
      this.transformSelection(
        () =>
          new Transform().rotate((this.transformParameters.rotation * Math.PI) / 180),
        "rotate"
      );
    rotateField.addEventListener(
      "change",
      (event) => (this.transformParameters.rotation = event.detail.value)
    );
    rotateField.addEventListener("apply", applyRotate);
    rotateField.addEventListener("scrubstart", (event) =>
      this.transformSelectionStream(
        event.detail.valueStream,
        (rotation) => () =>
          new Transform().rotate(
            (scrubAmountSinceStart(rotation, event.detail.startValue, "offset") *
              Math.PI) /
              180
          ),
        "rotate"
      )
    );
    this.rotateField = rotateField;
    formContents.push({
      type: "universal-row",
      field1: this._rowIcon(
        "transform-rotate",
        translate("sidebar.selection-transformation.rotate")
      ),
      field2: { type: "auxiliaryElement", auxiliaryElement: rotateField },
      field3: {},
    });

    const {
      row: skewRow,
      fieldX: skewXField,
      fieldY: skewYField,
    } = this._buildScrubXYRow({
      icon: "transform-skew",
      tooltip: translate("sidebar.selection-transformation.skew.tooltip"),
      valueX: this.transformParameters.skewX,
      valueY: this.transformParameters.skewY,
      onChangeX: (value) => (this.transformParameters.skewX = value),
      onChangeY: (value) => (this.transformParameters.skewY = value),
      onApply: () =>
        this.transformSelection(
          () =>
            new Transform().skew(
              (this.transformParameters.skewX * Math.PI) / 180,
              (this.transformParameters.skewY * Math.PI) / 180
            ),
          "skew"
        ),
      makeTransformationForX: (x, startX) => () =>
        new Transform().skew(
          (scrubAmountSinceStart(x, startX, "slant") * Math.PI) / 180,
          0
        ),
      makeTransformationForY: (y, startY) => () =>
        new Transform().skew(
          0,
          (scrubAmountSinceStart(y, startY, "slant") * Math.PI) / 180
        ),
      undoLabel: "skew",
    });
    this.skewXField = skewXField;
    this.skewYField = skewYField;
    formContents.push(skewRow);
    formContents.push(scaleRow);

    const applyDimensions = async () => {
      const glyph =
        await this.sceneController.sceneModel.getSelectedStaticGlyphController();
      const bounds = glyph?.getSelectionBounds(
        this.sceneController.selection,
        this.fontController.getBackgroundImageBoundsFunc
      );
      if (!bounds) {
        return;
      }
      const { width, height } = rectSize(bounds);
      const doScaleX = this.transformParameters.dimensionWidth != width;
      const doScaleY = this.transformParameters.dimensionHeight != height;

      if (doScaleX || doScaleY) {
        this.transformSelection((selectionBounds) => {
          const { width, height } = rectSize(selectionBounds);
          const newWidth = this.transformParameters.dimensionWidth || width;
          const newHeight = this.transformParameters.dimensionHeight || height;
          const scaleX = doScaleX ? newWidth / width : 1;
          const scaleY = doScaleY ? newHeight / height : 1;

          return new Transform().scale(scaleX, scaleY);
        }, "set dimensions");
      }
    };
    const {
      row: dimensionsRow,
      fieldX: dimensionWidthField,
      fieldY: dimensionHeightField,
    } = this._buildScrubXYRow({
      icon: "transform-dimension",
      tooltip: translate("sidebar.selection-info.dimensions.tooltip"),
      labels: ["W", "H"],
      valueX: this.transformParameters.dimensionWidth,
      valueY: this.transformParameters.dimensionHeight,
      onChangeX: (value) => (this.transformParameters.dimensionWidth = value),
      onChangeY: (value) => (this.transformParameters.dimensionHeight = value),
      onApply: applyDimensions,
      // The dragged axis uses the drag total, the other its last value; bounds from the pre-drag state.
      makeTransformationForX: (width) => (selectionBounds) => {
        const { width: curWidth, height: curHeight } = rectSize(selectionBounds);
        const scaleX = curWidth ? width / curWidth : 1;
        const targetHeight = this.transformParameters.dimensionHeight;
        const scaleY = targetHeight != null && curHeight ? targetHeight / curHeight : 1;
        return new Transform().scale(scaleX, scaleY);
      },
      makeTransformationForY: (height) => (selectionBounds) => {
        const { width: curWidth, height: curHeight } = rectSize(selectionBounds);
        const scaleY = curHeight ? height / curHeight : 1;
        const targetWidth = this.transformParameters.dimensionWidth;
        const scaleX = targetWidth != null && curWidth ? targetWidth / curWidth : 1;
        return new Transform().scale(scaleX, scaleY);
      },
      undoLabel: "set dimensions",
    });
    this.dimensionWidthField = dimensionWidthField;
    this.dimensionHeightField = dimensionHeightField;
    formContents.push(dimensionsRow);

    const segment = (
      src,
      tooltipKey,
      onclick,
      dropdown,
      action = tooltipKey.replace("sidebar.", "action.")
    ) => {
      // Text segments (G3, G2) have no icon.
      const button = html.createDomElement("icon-button", {
        ...(src ? { src } : {}),
        "data-tooltip": translate(tooltipKey),
        "data-tooltipaction": action,
        "data-tooltipposition": "top",
      });
      if (onclick) {
        button.onclick = onclick;
      }
      if (dropdown) {
        button.setAttribute("settings-card", "");
        button.dropdown = html.div(
          { class: "settings-card-body" },
          [].concat(dropdown)
        );
      }
      return button;
    };
    const tray = (buttons) =>
      html.div({ class: "selection-row-group-icons tray" }, buttons);
    const groupLabel = (key) =>
      html.span({ class: "selection-row-group-label" }, [translate(key)]);
    const pairRow = (left, right) => html.div({ class: "row-pair" }, [left, right]);
    const labeledGroup = (key, element) =>
      html.div({ class: "row-group" }, [groupLabel(key), element]);

    // Spacing lives in each distribute button's dropdown; empty means even spacing.
    const spacingCard = () => {
      const field = html.createDomElement("input-field-large", {
        value: this.transformParameters.customDistributionSpacing,
      });
      field.type = "number";
      field.addEventListener("change", (event) => {
        this.transformParameters.customDistributionSpacing = Number(event.detail.value);
      });
      const clearButton = html.createDomElement("icon-button", {
        "src": "close",
        "data-tooltip": translate(
          "sidebar.selection-transformation.distribute.clear.tooltip"
        ),
        "data-tooltipposition": "bottom",
      });
      clearButton.onclick = () => {
        this.transformParameters.customDistributionSpacing = null;
        field.value = null;
      };
      return html.div({ class: "field-group" }, [
        html.span({ class: "field-label" }, [
          translate("sidebar.selection-transformation.distribute.distance-in-units"),
        ]),
        html.div({ class: "field-row" }, [field, clearButton]),
      ]);
    };

    const K = "sidebar.selection-transformation";
    const operations = html.div({ class: "row-group", style: "padding-top: 4px;" }, [
      groupLabel(`${K}.operations`),
      pairRow(
        tray([
          segment("flip-horizontal", `${K}.flip.horizontally`, () =>
            doPerformAction("action.selection-transformation.flip.horizontally")
          ),
          segment("flip-vertical", `${K}.flip.vertically`, () =>
            doPerformAction("action.selection-transformation.flip.vertically")
          ),
        ]),
        tray([
          segment(
            "distribute-horizontally",
            `${K}.distribute.horizontally`,
            () => this.moveObjects(distributeHorizontally),
            spacingCard()
          ),
          segment(
            "distribute-vertically",
            `${K}.distribute.vertically`,
            () => this.moveObjects(distributeVertically),
            spacingCard()
          ),
        ])
      ),
      pairRow(
        tray([
          segment("align-left", `${K}.align.left`, () => this.moveObjects(alignLeft)),
          segment("align-horizontally", `${K}.align.center`, () =>
            this.moveObjects(alignCenter)
          ),
          segment("align-right", `${K}.align.right`, () =>
            this.moveObjects(alignRight)
          ),
        ]),
        tray([
          segment("align-top", `${K}.align.top`, () => this.moveObjects(alignTop)),
          segment("align-vertically", `${K}.align.middle`, () =>
            this.moveObjects(alignMiddle)
          ),
          segment("align-bottom", `${K}.align.bottom`, () =>
            this.moveObjects(alignBottom)
          ),
        ])
      ),
    ]);
    formContents.push({ type: "single-icon", element: operations });

    const P = `${K}.path-operations`;
    const booleanCard = tray([
      segment("subtract", `${P}.subtract`, () =>
        this.doPathOperations(this.pathOperations.subtractPath, "subtract")
      ),
      segment("intersect", `${P}.intersect`, () =>
        this.doPathOperations(this.pathOperations.intersectPath, "intersect")
      ),
      segment("exclude", `${P}.exclude`, () =>
        this.doPathOperations(this.pathOperations.excludePath, "exclude")
      ),
    ]);
    const pathGroup = tray([
      segment(
        "union",
        `${P}.union`,
        () => this.doPathOperations(this.pathOperations.unionPath, "union"),
        booleanCard
      ),
      segment(
        "simplify",
        `${P}.simplify.tooltip`,
        () => {
          this.sceneController.updateContextMenuState(null);
          this.sceneController.doSimplifySelectedContours();
        },
        undefined,
        "action.simplify-contour"
      ),
      segment("balance", `${K}.harmonize.balance`, () => this.doBalance()),
    ]);

    // One segment per continuity; G2's options hang off it, G3 ignores them.
    const settings = applicationSettingsController.model;
    this.harmonizeChecks = {};
    const optionCheck = (key, labelKey, tooltipKey) => {
      const row = checkmark(
        settings[key],
        translate(`${K}.harmonize.${labelKey}`),
        (checked) => (settings[key] = checked)
      );
      if (tooltipKey) {
        row.setAttribute("data-tooltip", translate(`${K}.harmonize.${tooltipKey}`));
        row.setAttribute("data-tooltipposition", "left");
      }
      this.harmonizeChecks[key] = row;
      return row;
    };
    const harmonizeOptions = [
      optionCheck(
        "harmonizePreserveCurvature",
        "preserve-curvature",
        "preserve-curvature.tooltip"
      ),
      optionCheck("harmonizeMoveOnCurve", "move-on-curve", "move-on-curve.tooltip"),
      optionCheck("harmonizeEqualize", "equalize", "equalize.tooltip"),
      optionCheck("harmonizeOtherSources", "other-sources"),
    ];
    const g3Button = segment(
      undefined,
      `${K}.harmonize.g3.tooltip`,
      () => this.doHarmonize(true),
      undefined,
      "action.harmonize-g3"
    );
    g3Button.label = "G3";
    const g2Button = segment(
      undefined,
      `${K}.harmonize.g2.tooltip`,
      () => this.doHarmonize(false),
      harmonizeOptions,
      "action.harmonize-g2"
    );
    g2Button.label = "G2";

    formContents.push({
      type: "single-icon",
      element: pairRow(
        labeledGroup(`${K}.path`, pathGroup),
        labeledGroup(`${K}.harmonize`, tray([g3Button, g2Button]))
      ),
    });

    formContents.push({
      type: "single-icon",
      element: (this.harmonizeReportElement = html.span(
        { class: "harmonize-report", title: this.harmonizeReportDetail || "" },
        [this.harmonizeReportText || ""]
      )),
    });

    this.infoForm.setFieldDescriptions(formContents);

    this.infoForm.onFieldChange = async (fieldItem, value, valueStream) => {
      // Called at drag start with the pre-drag value; later values come on valueStream.
      if (valueStream) {
        for await (const streamedValue of valueStream) {
          if (isScrubCancelled(streamedValue)) {
            return;
          }
          value = streamedValue;
        }
      }

      this.transformParameters[fieldItem.key] = value;
    };

    this.updateDimensions();
  }

  // Stored, so the Harmonize shortcut repeats the last continuity.
  async doHarmonize(useG3) {
    const settings = applicationSettingsController.model;
    settings.harmonizeG3 = useG3;
    const options = {
      useG3,
      // Each tick is stored as it changes.
      preserveCurvature: !!settings.harmonizePreserveCurvature,
      moveOnCurve: !!settings.harmonizeMoveOnCurve,
      equalizeHandles: !!settings.harmonizeEqualize,
      applyToOtherSources: settings.harmonizeOtherSources,
    };
    const reports = await this.sceneController.doHarmonize(options);
    this.setHarmonizeReport(
      formatHarmonizeReport(reports),
      detailHarmonizeReport(reports, options)
    );
  }

  async doBalance() {
    if (this.sceneController.wholeGlyphApplies()) {
      return await this.sceneController.withWholeGlyphIfUnselected(() =>
        this.doBalance()
      );
    }
    const { point: pointSelection, ribbonPoint } = parseSelection(
      this.sceneController.selection
    );
    if (ribbonPoint?.length) {
      await balancePanelRibbonPoints(
        this.sceneController,
        ribbonPoint
          .map((item) => parseRibbonPointKey(`${item}`))
          .filter((address) => address),
        translate("sidebar.selection-transformation.harmonize.balance")
      );
      return;
    }
    if (!pointSelection?.length) {
      return;
    }
    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        const indices = pointSelection.filter(
          (pointIndex) =>
            !this.sceneController.sceneModel.isGeneratedPathContour(
              layerGlyph.path.getContourIndex(pointIndex)
            )
        );
        if (indices.length) {
          balancePathInPlace(layerGlyph.path, indices);
        }
      }
      return translate("sidebar.selection-transformation.harmonize.balance");
    });
  }

  setHarmonizeReport(text, detail = "") {
    this.harmonizeReportText = text;
    this.harmonizeReportDetail = detail;
    if (this.harmonizeReportElement) {
      this.harmonizeReportElement.innerText = text;
      this.harmonizeReportElement.title = detail;
    }
  }

  async updateDimensions() {
    const glyph =
      await this.sceneController.sceneModel.getSelectedStaticGlyphController();

    const settings = this.sceneController.sceneSettings;
    const bounds =
      glyph &&
      settings.selectedGlyph?.isEditing &&
      settings.selectedGlyphName &&
      settings.selection?.size
        ? glyph.getSelectionBounds(
            this.sceneController.selection,
            this.fontController.getBackgroundImageBoundsFunc
          )
        : null;

    const { width: rawWidth, height: rawHeight } = bounds
      ? rectSize(bounds)
      : { width: null, height: null };
    const width = rawWidth == null ? null : Math.round(rawWidth * 10) / 10;
    const height = rawHeight == null ? null : Math.round(rawHeight * 10) / 10;
    if (this.dimensionWidthField) {
      this.dimensionWidthField.value = width;
    }
    if (this.dimensionHeightField) {
      this.dimensionHeightField.value = height;
    }
    this.transformParameters.dimensionWidth = width;
    this.transformParameters.dimensionHeight = height;
  }

  async doPathOperations(pathOperationFunc, key) {
    if (!this.sceneController.sceneSettings.selectedGlyph?.isEditing) {
      return;
    }

    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();

    if (!positionedGlyph) {
      return;
    }

    const undoLabel = translate(
      `sidebar.selection-transformation.path-operations.${key}`
    );
    const doUnion = pathOperationFunc === this.pathOperations.unionPath;
    let { point: pointIndices } = parseSelection(this.sceneController.selection);
    pointIndices = pointIndices || [];

    if (!pointIndices.length && !doUnion) {
      return;
    }

    const selectedContourIndicesMap = getSelectionByContour(
      positionedGlyph.glyph.path,
      pointIndices
    );
    const selectedContourIndices = [...selectedContourIndicesMap.keys()];

    if (
      !doUnion &&
      selectedContourIndices.length === positionedGlyph.glyph.path.numContours
    ) {
      // All contours are selected and we're not doing remove overlap: this will
      // result in an empty path or in the same path depending on the operator.
      return;
    }

    const isContourSelected =
      pointIndices.length || !doUnion
        ? (i) => selectedContourIndicesMap.has(i)
        : (i) => true;

    const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
      positionedGlyph.varGlyph.glyph.layers
    );

    if (!positionedGlyph.glyph.layerName) {
      const newLayerName =
        this.fontController.fontSourcesInstancer.getSourceIdentifierForLocation(
          this.sceneController.sceneSettings.fontLocationSourceMapped
        );
      if (newLayerName) {
        editLayerGlyphs[newLayerName] = positionedGlyph.glyph.instance;
      }
    }

    // Generated contours are only re-indexed around the result.
    const generatedIndices = (layerGlyph) =>
      new Set(
        (getRibbonData(layerGlyph)?.generated || []).map(
          ({ pathContourIndex }) => pathContourIndex
        )
      );

    const layerPaths = await mapObjectValuesAsync(
      editLayerGlyphs,
      async (layerGlyph) => {
        const path = layerGlyph.path;
        const generated = generatedIndices(layerGlyph);
        const selectedContoursPath = new VarPackedPath();
        const unselectedContoursPath = new VarPackedPath();

        for (const contourIndex of range(path.numContours)) {
          if (generated.has(contourIndex)) {
            continue;
          }
          if (isContourSelected(contourIndex)) {
            selectedContoursPath.appendContour(path.getContour(contourIndex));
          } else {
            unselectedContoursPath.appendContour(path.getContour(contourIndex));
          }
        }
        if (doUnion) {
          return await pathOperationFunc(selectedContoursPath);
        } else {
          return await pathOperationFunc(unselectedContoursPath, selectedContoursPath);
        }
      }
    );

    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        for (const [layerName, layerPath] of Object.entries(layerPaths)) {
          // Consumed contours are deleted and the result appended; generated contours only move.
          const layerGlyph = glyph.layers[layerName].glyph;
          const generated = generatedIndices(layerGlyph);
          const consumed = [...range(layerGlyph.path.numContours)].filter(
            (contourIndex) =>
              !generated.has(contourIndex) &&
              (!doUnion || !pointIndices.length || isContourSelected(contourIndex))
          );
          const structuralEdit = (path) => {
            for (const contourIndex of reversed(consumed)) {
              path.deleteContour(contourIndex);
            }
            path.appendPath(layerPath);
          };
          const remap = computeGeneratedContourRemap(layerGlyph, structuralEdit);
          structuralEdit(layerGlyph.path);
          applyGeneratedContourRemap(layerGlyph, remap);
        }
        this.sceneController.selection = new Set(); // Record the cleared redo selection.
        return undoLabel.toLowerCase();
      },
      undefined,
      true
    );
  }

  async transformSelection(transformationForLayer, undoLabel) {
    let {
      point: pointIndices,
      component: componentIndices,
      anchor: anchorIndices,
      backgroundImage: backgroundImageIndices,
      ribbonPoint: ribbonPointKeys,
    } = parseSelection(this.sceneController.selection);

    pointIndices = pointIndices || [];
    componentIndices = componentIndices || [];
    anchorIndices = anchorIndices || [];
    backgroundImageIndices = backgroundImageIndices || [];
    ribbonPointKeys = ribbonPointKeys || [];
    if (
      !pointIndices.length &&
      !componentIndices.length &&
      !anchorIndices.length &&
      !backgroundImageIndices.length &&
      !ribbonPointKeys.length
    ) {
      return false;
    }

    const glyphController =
      await this.sceneController.sceneModel.getSelectedStaticGlyphController();
    const staticGlyphControllers =
      await this.sceneController.getStaticGlyphControllers();

    await this.sceneController.editGlyph((sendIncrementalChange, glyph) => {
      const editingLayers = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      const editLayerName = this.sceneController.sceneSettings.editLayerName;
      const referenceRibbonData = getRibbonData(
        editingLayers[editLayerName] || Object.values(editingLayers)[0]
      );
      const layerInfo = Object.entries(editingLayers).map(([layerName, layerGlyph]) => {
        const ribbonEntry = makeRibbonPointTargetEntry(
          layerGlyph,
          this.sceneController.selection,
          "default",
          referenceRibbonData
        );
        const behaviorFactory = new EditBehaviorFactory(
          layerGlyph,
          this.sceneController.selection,
          this.sceneController.selectedTool.scalingEditBehavior,
          { targetEntries: ribbonEntry ? [ribbonEntry] : [] }
        );
        return {
          layerName,
          changePath: ["layers", layerName, "glyph"],
          layerGlyph: layerGlyph,
          selectionBounds: unionRect(
            ...[
              (staticGlyphControllers[layerName] || glyphController).getSelectionBounds(
                this.sceneController.selection,
                this.fontController.getBackgroundImageBoundsFunc
              ),
              getRibbonSelectionBounds(layerGlyph, this.sceneController.selection),
            ].filter((bounds) => bounds)
          ),
          editBehavior: behaviorFactory.getTransformBehavior("default"),
        };
      });

      const editChanges = [];
      const rollbackChanges = [];
      for (const {
        changePath,
        editBehavior,
        selectionBounds,
        layerGlyph,
      } of layerInfo) {
        const pinPoint = getPinPoint(
          selectionBounds,
          this.transformParameters.originX,
          this.transformParameters.originY
        );

        const pinnedTransformation = new Transform()
          .translate(pinPoint.x, pinPoint.y)
          .transform(transformationForLayer(selectionBounds))
          .translate(-pinPoint.x, -pinPoint.y);

        const editChange =
          editBehavior.makeChangeForTransformation(pinnedTransformation);

        applyChange(layerGlyph, editChange);
        editChanges.push(consolidateChanges(editChange, changePath));
        rollbackChanges.push(
          consolidateChanges(editBehavior.rollbackChange, changePath)
        );
      }

      let changes = ChangeCollector.fromChanges(
        consolidateChanges(editChanges),
        consolidateChanges(rollbackChanges)
      );

      return {
        changes: changes,
        undoLabel: undoLabel,
        broadcast: true,
        undoInfo: this._transformUndoInfo(),
      };
    });
    return true;
  }

  // One editGlyph edit per drag (one undo step); each frame plays rollbackChange first. makeTransformationForLayer gets the running total.
  async transformSelectionStream(valueStream, makeTransformationForLayer, undoLabel) {
    let {
      point: pointIndices,
      component: componentIndices,
      anchor: anchorIndices,
      backgroundImage: backgroundImageIndices,
      ribbonPoint: ribbonPointKeys,
    } = parseSelection(this.sceneController.selection);

    pointIndices = pointIndices || [];
    componentIndices = componentIndices || [];
    anchorIndices = anchorIndices || [];
    backgroundImageIndices = backgroundImageIndices || [];
    ribbonPointKeys = ribbonPointKeys || [];
    if (
      !pointIndices.length &&
      !componentIndices.length &&
      !anchorIndices.length &&
      !backgroundImageIndices.length &&
      !ribbonPointKeys.length
    ) {
      // Drain the stream so callers settle even with nothing selected.
      for await (const _ of valueStream) {
      }
      return false;
    }

    const glyphController =
      await this.sceneController.sceneModel.getSelectedStaticGlyphController();
    const staticGlyphControllers =
      await this.sceneController.getStaticGlyphControllers();

    // Set only when a change commits, so callers reset fields only after a real apply.
    let committed = false;

    await this.sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const editingLayers = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      const editLayerName = this.sceneController.sceneSettings.editLayerName;
      const referenceRibbonData = getRibbonData(
        editingLayers[editLayerName] || Object.values(editingLayers)[0]
      );
      // Built once from the pre-drag glyph.
      const layerInfo = Object.entries(editingLayers).map(([layerName, layerGlyph]) => {
        const ribbonEntry = makeRibbonPointTargetEntry(
          layerGlyph,
          this.sceneController.selection,
          "default",
          referenceRibbonData
        );
        const behaviorFactory = new EditBehaviorFactory(
          layerGlyph,
          this.sceneController.selection,
          this.sceneController.selectedTool.scalingEditBehavior,
          { targetEntries: ribbonEntry ? [ribbonEntry] : [] }
        );
        return {
          layerName,
          changePath: ["layers", layerName, "glyph"],
          layerGlyph: layerGlyph,
          selectionBounds: unionRect(
            ...[
              (staticGlyphControllers[layerName] || glyphController).getSelectionBounds(
                this.sceneController.selection,
                this.fontController.getBackgroundImageBoundsFunc
              ),
              getRibbonSelectionBounds(layerGlyph, this.sceneController.selection),
            ].filter((bounds) => bounds)
          ),
          editBehavior: behaviorFactory.getTransformBehavior("default"),
        };
      });

      const applyValue = (value) => {
        const editChanges = [];
        const rollbackChanges = [];
        for (const {
          changePath,
          editBehavior,
          selectionBounds,
          layerGlyph,
        } of layerInfo) {
          // Restore the pre-drag state first (idempotent).
          applyChange(layerGlyph, editBehavior.rollbackChange);

          const pinPoint = getPinPoint(
            selectionBounds,
            this.transformParameters.originX,
            this.transformParameters.originY
          );
          const pinnedTransformation = new Transform()
            .translate(pinPoint.x, pinPoint.y)
            .transform(makeTransformationForLayer(value)(selectionBounds))
            .translate(-pinPoint.x, -pinPoint.y);

          const editChange =
            editBehavior.makeChangeForTransformation(pinnedTransformation);
          applyChange(layerGlyph, editChange);
          editChanges.push(consolidateChanges(editChange, changePath));
          rollbackChanges.push(
            consolidateChanges(editBehavior.rollbackChange, changePath)
          );
        }
        return ChangeCollector.fromChanges(
          consolidateChanges(editChanges),
          consolidateChanges(rollbackChanges)
        );
      };

      const THROTTLE_MS = 32;
      let lastValue = null;
      let lastApplied = null;
      let lastCollector = null;
      let lastTime = 0;
      let cancelled = false;
      for await (const value of valueStream) {
        if (isScrubCancelled(value)) {
          cancelled = true;
          break;
        }
        lastValue = value;
        const now = Date.now();
        if (now - lastTime < THROTTLE_MS) {
          continue;
        }
        lastTime = now;
        lastCollector = applyValue(value);
        lastApplied = value;
        await sendIncrementalChange(lastCollector.change, true);
      }

      // Abandoned: restore and record nothing.
      if (cancelled) {
        if (lastCollector) {
          for (const { editBehavior, layerGlyph } of layerInfo) {
            applyChange(layerGlyph, editBehavior.rollbackChange);
          }
          await sendIncrementalChange(lastCollector.rollbackChange);
        }
        return;
      }
      if (lastValue === null) {
        return;
      }
      // Throttling may skip the last frame.
      if (lastApplied !== lastValue || !lastCollector) {
        lastCollector = applyValue(lastValue);
      }
      await sendIncrementalChange(lastCollector.change);
      committed = true;
      return {
        changes: lastCollector,
        undoLabel,
        broadcast: true,
        undoInfo: this._transformUndoInfo(),
      };
    });
    return committed;
  }

  _changeOrigin(keyX, keyY) {
    this._stopOriginPick();
    this.transformParameters.originX = keyX;
    this.transformParameters.originY = keyY;
    this.transformParameters.originXButton = undefined;
    this.transformParameters.originYButton = undefined;
    if (this.originXField) {
      this.originXField.value = null;
      this.originYField.value = null;
    }
  }

  _clearOrigin() {
    this._changeOrigin("center", "middle");
    this._checkOriginRadio("center-middle");
  }

  _checkOriginRadio(key) {
    for (const radioButton of this.infoForm.shadowRoot.querySelectorAll(
      ".ui-form-radio-button"
    )) {
      radioButton.checked = radioButton.value === key;
    }
  }

  // Pick mode: capture-phase listeners keep the click from reaching any tool.
  _startOriginPick() {
    const canvas = this.editorController.canvasController?.canvas;
    if (!canvas || this._originPick) {
      return;
    }
    const onPointerDown = (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const point = this.sceneController.selectedGlyphPoint(event);
      canvas.addEventListener("pointerup", swallow, { capture: true, once: true });
      this._stopOriginPick();
      if (point) {
        this._setTypedOrigin(point.x, point.y);
      }
    };
    const swallow = (event) => event.stopImmediatePropagation();
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        this._stopOriginPick();
      }
    };
    canvas.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("keydown", onKeyDown, { capture: true });
    const previousCursor = canvas.style.cursor;
    canvas.style.cursor = "crosshair";
    this._originPick = () => {
      canvas.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      canvas.style.cursor = previousCursor;
    };
    if (this.originPickButton) {
      this.originPickButton.on = true;
    }
  }

  _stopOriginPick() {
    this._originPick?.();
    this._originPick = null;
    if (this.originPickButton) {
      this.originPickButton.on = false;
    }
  }

  _setTypedOrigin(x, y) {
    x = Math.round(x);
    y = Math.round(y);
    this.transformParameters.originX = x;
    this.transformParameters.originY = y;
    this.transformParameters.originXButton = x;
    this.transformParameters.originYButton = y;
    if (this.originXField) {
      this.originXField.value = x;
      this.originYField.value = y;
    }
    this._checkOriginRadio(null);
  }

  _splitSelection(layerGlyphController, selection) {
    let {
      point: pointIndices,
      component: componentIndices,
      anchor: anchorIndices,
      backgroundImage: backgroundImageIndices,
      ribbonPoint: ribbonPointKeys,
    } = parseSelection(selection);
    pointIndices = pointIndices || [];

    const points = [];
    const contours = [];
    const components = componentIndices || [];
    const anchors = anchorIndices || [];
    const backgroundImages = backgroundImageIndices || [];
    // Each selected ribbon on-curve is a movable object keyed ribbonPoint/<contourId>/<pointId>, moved by the ribbon target entry.
    const ribbonPoints = (ribbonPointKeys || []).map(
      (remainder) => `ribbonPoint/${remainder}`
    );

    if (!pointIndices.length) {
      return {
        points,
        contours,
        components,
        anchors,
        backgroundImages,
        ribbonPoints,
      };
    }

    const path = layerGlyphController.instance.path;
    const pathSelection = filterPathByPointIndices(
      layerGlyphController.instance.path,
      pointIndices
    );
    const selectionByContour = getSelectionByContour(path, pointIndices);

    let contourIndex = 0;
    for (const pointIndex of pointIndices) {
      while (path.contourInfo[contourIndex].endPoint < pointIndex) {
        contourIndex++;
      }

      let pathSelectionContourIndex;
      for (const [j, [cIndex, contourSelection]] of enumerate(selectionByContour)) {
        if (contourIndex === cIndex) {
          pathSelectionContourIndex = j;
          break;
        }
      }

      if (pathSelection.contourInfo[pathSelectionContourIndex].isClosed) {
        const contourStartIndex = !contourIndex
          ? 0
          : layerGlyphController.instance.path.contourInfo[contourIndex - 1].endPoint +
            1;
        const contourEndIndex = path.contourInfo[contourIndex].endPoint + 1;

        const contourPoints = Array.from(range(contourStartIndex, contourEndIndex));

        if (contourStartIndex === pointIndex) {
          // only add list of contours
          // if the point is the start of the contour
          contours.push(contourPoints);
        }
      } else {
        points.push(pointIndex);
      }
    }

    return { points, contours, components, anchors, backgroundImages, ribbonPoints };
  }

  _collectMovableObjects(moveDescriptor, controller) {
    const { points, contours, components, anchors, backgroundImages, ribbonPoints } =
      this._splitSelection(controller, this.sceneController.selection);

    const movableObjects = [];
    for (const pointIndex of points) {
      movableObjects.push(new MovablePoint(pointIndex));
    }
    for (const [contourIndex, pointIndices] of enumerate(contours)) {
      const individualSelection = new Set(
        pointIndices.map((pointIndex) => `point/${pointIndex}`)
      );
      movableObjects.push(new MovableObject(individualSelection));
    }
    for (const componentIndex of components) {
      const individualSelection = new Set([`component/${componentIndex}`]);
      movableObjects.push(new MovableObject(individualSelection));
    }
    for (const anchorIndex of anchors) {
      const individualSelection = new Set([`anchor/${anchorIndex}`]);
      movableObjects.push(new MovableObject(individualSelection));
    }
    for (const backgroundImageIndex of backgroundImages) {
      const individualSelection = new Set([`backgroundImage/${backgroundImageIndex}`]);
      movableObjects.push(new MovableObject(individualSelection));
    }
    for (const ribbonPointKey of ribbonPoints) {
      movableObjects.push(new MovableObject(new Set([ribbonPointKey])));
    }

    if (moveDescriptor.compareObjects) {
      movableObjects.sort((a, b) =>
        moveDescriptor.compareObjects(
          a,
          b,
          controller,
          this.fontController.getBackgroundImageBoundsFunc
        )
      );
    }

    return movableObjects;
  }

  async moveObjects(moveDescriptor) {
    const glyphController =
      await this.sceneController.sceneModel.getSelectedStaticGlyphController();
    const movableObjects = this._collectMovableObjects(moveDescriptor, glyphController);
    if (movableObjects.length <= 1) {
      return;
    }

    const staticGlyphControllers =
      await this.sceneController.getStaticGlyphControllers();
    await this.sceneController.editGlyph((sendIncrementalChange, glyph) => {
      const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );
      // Ribbon selection ids are canonical in the edit layer; other layers
      // resolve by structural ordinal.
      const editLayerName = this.sceneController.sceneSettings.editLayerName;
      const referenceRibbonData = getRibbonData(
        editLayerGlyphs[editLayerName] || Object.values(editLayerGlyphs)[0]
      );

      const editChanges = [];
      const rollbackChanges = [];
      for (const [layerName, layerGlyph] of Object.entries(editLayerGlyphs)) {
        const changePath = ["layers", layerName, "glyph"];
        const controller = staticGlyphControllers[layerName] || glyphController;

        const boundingBoxes = movableObjects.map((obj) =>
          obj.computeBounds(
            controller,
            this.fontController.getBackgroundImageBoundsFunc
          )
        );
        const deltas = moveDescriptor.computeDeltasFromBoundingBoxes(
          boundingBoxes,
          this.transformParameters.customDistributionSpacing
        );
        for (const [delta, movableObject] of zip(deltas, movableObjects)) {
          const [editChange, rollbackChange] = movableObject.makeChangesForDelta(
            delta,
            layerGlyph,
            this.sceneController,
            referenceRibbonData
          );
          applyChange(layerGlyph, editChange);
          editChanges.push(consolidateChanges(editChange, changePath));
          // Objects move cumulatively, so undo unwinds them in reverse, as the change collector would.
          rollbackChanges.unshift(consolidateChanges(rollbackChange, changePath));
        }
      }

      let changes = ChangeCollector.fromChanges(
        consolidateChanges(editChanges),
        consolidateChanges(rollbackChanges)
      );

      return {
        changes: changes,
        undoLabel: moveDescriptor.undoLabel,
        broadcast: true,
      };
    });
  }

  async toggle(on, focus) {
    if (on) {
      this.update();
    }
  }
}

export function getPinPoint(bounds, originX, originY) {
  const { width, height } = rectSize(bounds);

  // default from center
  let pinPointX = bounds.xMin + width / 2;
  let pinPointY = bounds.yMin + height / 2;

  if (typeof originX === "number") {
    pinPointX = originX;
  } else if (originX === "left") {
    pinPointX = bounds.xMin;
  } else if (originX === "right") {
    pinPointX = bounds.xMax;
  }

  if (typeof originY === "number") {
    pinPointY = originY;
  } else if (originY === "top") {
    pinPointY = bounds.yMax;
  } else if (originY === "bottom") {
    pinPointY = bounds.yMin;
  }

  return { x: pinPointX, y: pinPointY };
}

// Define MovableObject classes
class MovableObject {
  constructor(selection) {
    this.selection = selection;
  }

  computeBounds(staticGlyphController, getBackgroundImageBoundsFunc) {
    return staticGlyphController.getSelectionBounds(
      this.selection,
      getBackgroundImageBoundsFunc
    );
  }

  makeChangesForDelta(delta, layerGlyph, sceneController, referenceRibbonData = null) {
    const ribbonEntry = makeRibbonPointTargetEntry(
      layerGlyph,
      this.selection,
      "default",
      referenceRibbonData
    );
    const behaviorFactory = new EditBehaviorFactory(
      layerGlyph,
      this.selection,
      sceneController.selectedTool.scalingEditBehavior,
      { targetEntries: ribbonEntry ? [ribbonEntry] : [] }
    );

    const editBehavior = behaviorFactory.getBehavior("default");
    const editChange = editBehavior.makeChangeForDelta(delta);
    return [editChange, editBehavior.rollbackChange];
  }
}

// Bounds are the point's own coordinate: an off-curve selection expands to its segment, giving shared-segment handles zero deltas.
class MovablePoint extends MovableObject {
  constructor(pointIndex) {
    super(new Set([`point/${pointIndex}`]));
    this.pointIndex = pointIndex;
  }

  computeBounds(staticGlyphController) {
    const point = staticGlyphController.instance.path.getPoint(this.pointIndex);
    if (!point) {
      return undefined;
    }
    return { xMin: point.x, yMin: point.y, xMax: point.x, yMax: point.y };
  }
}

// Define moveDescriptor objects
const alignLeft = {
  undoLabel: "align left", // TODO: maybe use translate("sidebar.selection-transformation.align.left")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const xMins = boundingBoxes.map((bounds) => bounds.xMin);
    const left = Math.min(...xMins);
    return xMins.map((xMin) => ({
      x: left - xMin,
      y: 0,
    }));
  },
};

const alignCenter = {
  undoLabel: "align center", // TODO: maybe use translate("sidebar.selection-transformation.align.center")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const xMaxes = boundingBoxes.map((bounds) => bounds.xMax);
    const xMins = boundingBoxes.map((bounds) => bounds.xMin);
    const left = Math.min(...xMins);
    const right = Math.max(...xMaxes);
    return boundingBoxes.map((bounds) => ({
      x: left - bounds.xMin + (right - left) / 2 - (bounds.xMax - bounds.xMin) / 2,
      y: 0,
    }));
  },
};

const alignRight = {
  undoLabel: "align right", // TODO: maybe use translate("sidebar.selection-transformation.align.right")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const xMaxes = boundingBoxes.map((bounds) => bounds.xMax);
    const right = Math.max(...xMaxes);
    return xMaxes.map((xMax) => ({
      x: right - xMax,
      y: 0,
    }));
  },
};

const alignTop = {
  undoLabel: "align top", // TODO: maybe use translate("sidebar.selection-transformation.align.top")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const yMaxes = boundingBoxes.map((bounds) => bounds.yMax);
    const top = Math.max(...yMaxes);
    return yMaxes.map((yMax) => ({
      x: 0,
      y: top - yMax,
    }));
  },
};

const alignMiddle = {
  undoLabel: "align middle", // TODO: maybe use translate("sidebar.selection-transformation.align.middle")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const yMaxes = boundingBoxes.map((bounds) => bounds.yMax);
    const yMins = boundingBoxes.map((bounds) => bounds.yMin);
    const bottom = Math.min(...yMins);
    const top = Math.max(...yMaxes);
    return boundingBoxes.map((bounds) => ({
      x: 0,
      y: top - bounds.yMax + (bounds.yMax - bounds.yMin) / 2 - (top - bottom) / 2,
    }));
  },
};

const alignBottom = {
  undoLabel: "align bottom", // TODO: maybe use translate("sidebar.selection-transformation.align.bottom")
  computeDeltasFromBoundingBoxes: (boundingBoxes) => {
    const yMins = boundingBoxes.map((bounds) => bounds.yMin);
    const bottom = Math.min(...yMins);
    return yMins.map((yMin) => ({
      x: 0,
      y: bottom - yMin,
    }));
  },
};

class DistributeObjectsDescriptor {
  constructor(direction, directionVar) {
    this.undoLabel = `distribute ${direction}`;
    this.minProperty = `${directionVar}Min`;
    this.maxProperty = `${directionVar}Max`;
    this.deltaProperty = directionVar;
  }

  computeDeltasFromBoundingBoxes(boundingBoxes, customDistributionSpacing) {
    let effectiveExtent = 0;
    for (const bounds of boundingBoxes) {
      effectiveExtent += bounds[this.maxProperty] - bounds[this.minProperty];
    }
    const mins = boundingBoxes.map((bounds) => bounds[this.minProperty]);
    const maxes = boundingBoxes.map((bounds) => bounds[this.maxProperty]);
    const minimum = Math.min(...mins);
    const maximum = Math.max(...maxes);

    const distributionSpacing =
      customDistributionSpacing === null
        ? (maximum - minimum - effectiveExtent) / (boundingBoxes.length - 1)
        : customDistributionSpacing;

    let next = minimum;
    let deltas = [];
    for (const bounds of boundingBoxes) {
      const extent = bounds[this.maxProperty] - bounds[this.minProperty];
      const delta = { x: 0, y: 0 };
      delta[this.deltaProperty] = next - bounds[this.minProperty];
      deltas.push(delta);
      next += extent + distributionSpacing;
    }
    return deltas;
  }

  compareObjects(a, b, glyphController, getBackgroundImageBoundsFunc) {
    return (
      rectCenter(a.computeBounds(glyphController, getBackgroundImageBoundsFunc))[
        this.deltaProperty
      ] -
      rectCenter(b.computeBounds(glyphController, getBackgroundImageBoundsFunc))[
        this.deltaProperty
      ]
    );
  }
}

const distributeHorizontally = new DistributeObjectsDescriptor("horizontally", "x");
const distributeVertically = new DistributeObjectsDescriptor("vertically", "y");

function summarizeHarmonizeReport(report) {
  // Group by status, then reason, e.g. "2 skipped (not a smooth point)".
  const byStatus = new Map();
  for (const { status, reason } of report) {
    if (!byStatus.has(status)) {
      byStatus.set(status, { total: 0, reasons: new Map() });
    }
    const entry = byStatus.get(status);
    entry.total += 1;
    if (reason) {
      entry.reasons.set(reason, (entry.reasons.get(reason) || 0) + 1);
    }
  }

  const parts = [];
  for (const status of ["harmonized", "partial", "skipped"]) {
    const entry = byStatus.get(status);
    if (!entry) {
      continue;
    }
    let part = translate(
      `sidebar.selection-transformation.harmonize.status.${status}`,
      entry.total
    );
    if (entry.reasons.size) {
      const reasons = [...entry.reasons]
        .sort((a, b) => b[1] - a[1])
        .map(([reason, count]) =>
          entry.reasons.size === 1 && count === entry.total
            ? translate(`sidebar.selection-transformation.harmonize.reason.${reason}`)
            : `${count} ${translate(
                `sidebar.selection-transformation.harmonize.reason.${reason}`
              )}`
        );
      part += ` (${reasons.join(", ")})`;
    }
    parts.push(part);
  }
  return parts.join(" · ");
}

function detailHarmonizeReport(reports, options) {
  // Names what was asked; under G3 the ticks are not read.
  const onOff = (value) => (value ? "on" : "off");
  const lines = [
    (options.useG3
      ? "G3"
      : `G2 · Smallest change ${onOff(options.preserveCurvature)}` +
        ` · Slide point first ${onOff(options.moveOnCurve)}`) +
      ` · All edited masters ${onOff(options.applyToOtherSources)}`,
  ];
  for (const [layerName, report] of reports) {
    lines.push(`${layerName}:`);
    for (const entry of report) {
      const reason = entry.reason ? ` — ${entry.reason}` : "";
      const sweeps = entry.iterations ? `, ${entry.iterations} passes` : "";
      const reduced = entry.tensionReduced ? ", handle shortened" : "";
      // Names the construction used: G3 falls back to G2, and with equalization the handle-length solve competes too.
      const by = entry.construction ? ` (${entry.construction})` : "";
      lines.push(
        `  Point ${entry.pointIndex}, contour ${entry.contourIndex}: ` +
          `${entry.status}${by}${reason}${sweeps}${reduced}`
      );
    }
  }
  return lines.join("\n");
}

function formatHarmonizeReport(reports) {
  const rows = [...reports];
  if (!rows.length) {
    return translate("sidebar.selection-transformation.harmonize.nothing-to-do");
  }
  if (rows.length === 1) {
    return summarizeHarmonizeReport(rows[0][1]);
  }
  return rows
    .map(([layerName, report]) => `${layerName}: ${summarizeHarmonizeReport(report)}`)
    .join(" · ");
}
